/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import {
  collection,
  doc,
  getDoc,
  getDocs,
  runTransaction,
  serverTimestamp,
  setDoc,
  where,
  query,
} from 'firebase/firestore';
import {
  auth,
  db,
  isFirebaseQuotaExceeded,
  isOfflineOrQuota,
  sanitizeFirestoreData,
} from '../lib/firebase';
import {
  AuditLog,
  Branch,
  Customer,
  DepositMutation,
  LoyaltyPointMutation,
  Order,
  OrderStatus,
  PaymentKind,
  PaymentMethod,
  PaymentRecord,
  User,
} from '../types';
import {
  buildCounterDocId,
  DEFAULT_TIMEZONE,
  formatDateKeysInTimezone,
  formatOfficialInvoiceNumber,
  formatOfflineTempInvoiceNumber,
  getBranchCode,
  getOrCreateDeviceCode4,
  isOfflineProvisionalInvoice,
  nextLocalOfflineSeq,
  sanitizeInvoiceDocId,
} from '../domain/invoice';
import { deriveOrderPaymentState, toIntRupiah } from '../domain/pricing';
import { calcOrderPointsReversal } from '../domain/loyalty';
import { buildLegacyBackfillPayments, CURRENT_SCHEMA_VERSION } from '../domain/migration';
import {
  buildDailyStatsDocId,
  computePaymentDailyStatsDelta,
  DailyStatsRecord,
  applyDailyStatsDelta,
  emptyDailyStatsRecord,
} from '../domain/syncMerge';

function getTenantOwnerUid(): string {
  const shared =
    typeof localStorage !== 'undefined'
      ? localStorage.getItem('laughdry_shared_database_id')?.trim()
      : '';
  return (
    shared ||
    auth.currentUser?.uid ||
    (typeof localStorage !== 'undefined'
      ? localStorage.getItem('laughdry_firebase_uid')?.trim()
      : '') ||
    ''
  );
}

function getTenantBasePath(): string | null {
  const ownerUid = getTenantOwnerUid();
  if (!ownerUid || ownerUid === 'default' || ownerUid.startsWith('offline_')) {
    return null;
  }
  return `users_db/${ownerUid}`;
}

function canUseOnlineFirestore(): boolean {
  return Boolean(auth.currentUser && !isOfflineOrQuota() && !isFirebaseQuotaExceeded() && getTenantBasePath());
}

export function generateFinancialId(prefix: string): string {
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().replace(/-/g, '').slice(0, 12)
      : Math.random().toString(36).slice(2, 14);
  return `${prefix}-${Date.now()}-${rand}`;
}

export function buildJsonDiff(
  before: Record<string, any> | null,
  after: Record<string, any> | null
): Record<string, { before: any; after: any }> {
  const diff: Record<string, { before: any; after: any }> = {};
  const keys = new Set([...Object.keys(before || {}), ...Object.keys(after || {})]);
  for (const k of keys) {
    const bv = before ? before[k] : undefined;
    const av = after ? after[k] : undefined;
    if (JSON.stringify(bv) !== JSON.stringify(av)) {
      diff[k] = { before: bv ?? null, after: av ?? null };
    }
  }
  return diff;
}

export class FinancialLedgerService {
  /**
   * Generate an atomic daily per-branch official invoice number using Firestore runTransaction
   * on users_db/{owner}/counters/{branchId_YYYYMMDD}.
   * Falls back to an unambiguous offline provisional number when offline.
   */
  static async generateInvoiceNumber(
    branch?: Branch | null,
    outletTimezone?: string
  ): Promise<{ invoiceNumber: string; isProvisional: boolean }> {
    const safeBranch: Branch = branch || {
      id: 'br-1',
      name: 'Cabang Utama',
      address: '',
      phone: '',
    };
    const tz = safeBranch.timezone || outletTimezone || DEFAULT_TIMEZONE;
    const branchCode = getBranchCode(safeBranch);
    const { yyyymmdd, yymmdd } = formatDateKeysInTimezone(new Date(), tz);
    const counterId = buildCounterDocId(safeBranch.id, yyyymmdd);

    if (!canUseOnlineFirestore()) {
      const device4 = getOrCreateDeviceCode4();
      const seq = nextLocalOfflineSeq(counterId);
      return {
        invoiceNumber: formatOfflineTempInvoiceNumber(branchCode, yymmdd, device4, seq),
        isProvisional: true,
      };
    }

    const base = getTenantBasePath()!;
    const counterRef = doc(db, base, 'counters', counterId);

    try {
      const seq = await runTransaction(db, async (tx) => {
        const snap = await tx.get(counterRef);
        const currentSeq = snap.exists()
          ? Math.max(0, Math.floor(Number(snap.data()?.seq ?? snap.data()?.lastSeq ?? 0) || 0))
          : 0;
        const nextSeq = currentSeq + 1;
        tx.set(
          counterRef,
          {
            id: counterId,
            branchId: safeBranch.id,
            branchCode,
            dateKey: yyyymmdd,
            timezone: tz,
            seq: nextSeq,
            updatedAt: new Date().toISOString(),
          },
          { merge: true }
        );
        return nextSeq;
      });
      return {
        invoiceNumber: formatOfficialInvoiceNumber(branchCode, yymmdd, seq),
        isProvisional: false,
      };
    } catch (err) {
      console.warn('[FinancialLedger] Gagal mengambil counter online, beralih ke nomor sementara offline:', err);
      const device4 = getOrCreateDeviceCode4();
      const seq = nextLocalOfflineSeq(counterId);
      return {
        invoiceNumber: formatOfflineTempInvoiceNumber(branchCode, yymmdd, device4, seq),
        isProvisional: true,
      };
    }
  }

  /**
   * Claim an official invoice number for an order originally printed offline,
   * preserving provisionalInvoiceNumber without overwriting the printed receipt label.
   */
  static async claimOfficialInvoice(
    order: Order,
    branch?: Branch | null,
    outletTimezone?: string
  ): Promise<Order | null> {
    if (!canUseOnlineFirestore()) return null;
    if (!isOfflineProvisionalInvoice(order.invoiceNumber) || order.officialInvoiceClaimed) return null;

    const base = getTenantBasePath()!;
    const safeBranch: Branch = branch || {
      id: order.branchId || 'br-1',
      name: 'Cabang Utama',
      address: '',
      phone: '',
    };
    const tz = safeBranch.timezone || outletTimezone || DEFAULT_TIMEZONE;
    const branchCode = getBranchCode(safeBranch);
    const { yyyymmdd, yymmdd } = formatDateKeysInTimezone(order.createdAt || new Date(), tz);
    const counterId = buildCounterDocId(safeBranch.id, yyyymmdd);
    const counterRef = doc(db, base, 'counters', counterId);
    const orderRef = doc(db, base, 'orders', order.id);

    const updatedOrder = await runTransaction(db, async (tx) => {
      const [counterSnap, orderSnap] = await Promise.all([tx.get(counterRef), tx.get(orderRef)]);
      if (!orderSnap.exists()) return null;
      const existing = orderSnap.data() as Order;
      if (existing.officialInvoiceClaimed) return existing;

      const currentSeq = counterSnap.exists()
        ? Math.max(0, Math.floor(Number(counterSnap.data()?.seq ?? counterSnap.data()?.lastSeq ?? 0) || 0))
        : 0;
      const nextSeq = currentSeq + 1;
      const officialInv = formatOfficialInvoiceNumber(branchCode, yymmdd, nextSeq);
      const invDocId = sanitizeInvoiceDocId(officialInv);
      const invIndexRef = doc(db, base, 'invoice_index', invDocId);

      const invSnap = await tx.get(invIndexRef);
      if (invSnap.exists()) {
        throw new Error(`Nomor nota duplikat terdeteksi: ${officialInv}`);
      }

      const nowIso = new Date().toISOString();
      tx.set(counterRef, {
        id: counterId,
        branchId: safeBranch.id,
        branchCode,
        dateKey: yyyymmdd,
        timezone: tz,
        seq: nextSeq,
        updatedAt: nowIso,
      });
      tx.set(invIndexRef, {
        invoiceNumber: officialInv,
        orderId: order.id,
        branchId: safeBranch.id,
        provisionalInvoiceNumber: order.invoiceNumber,
        createdAt: nowIso,
      });
      const patch = sanitizeFirestoreData({
        ...existing,
        invoiceNumber: officialInv,
        provisionalInvoiceNumber: existing.provisionalInvoiceNumber || existing.invoiceNumber,
        officialInvoiceClaimed: true,
        updatedAt: nowIso,
      });
      tx.set(orderRef, patch);
      return patch as Order;
    });

    return updatedOrder;
  }

  /**
   * Persist a new Order atomically with its invoice_index lock and optional initial payment entry.
   */
  static async createOrderAtomic(
    order: Order,
    initialPayment?: Omit<PaymentRecord, 'id' | 'serverPaidAt'> | null
  ): Promise<void> {
    if (!canUseOnlineFirestore()) return;
    const base = getTenantBasePath()!;
    const orderRef = doc(db, base, 'orders', order.id);
    const invIndexRef = doc(db, base, 'invoice_index', sanitizeInvoiceDocId(order.invoiceNumber));
    const paymentId = initialPayment && toIntRupiah(initialPayment.amount) > 0
      ? generateFinancialId('pay')
      : null;

    await runTransaction(db, async (tx) => {
      const branchId = order.branchId || 'br-1';
      const orderStatMeta = buildDailyStatsDocId(branchId, order.createdAt || new Date());
      const orderStatRef = doc(db, base, 'daily_stats', orderStatMeta.id);

      const hasInitPay = Boolean(initialPayment && paymentId);
      const payStatMeta = hasInitPay
        ? buildDailyStatsDocId(branchId, initialPayment!.paidAt || order.createdAt || new Date())
        : null;
      const payStatRef =
        payStatMeta && payStatMeta.id !== orderStatMeta.id
          ? doc(db, base, 'daily_stats', payStatMeta.id)
          : null;

      // Firestore requires all reads before writes
      const [orderSnap, invSnap, orderStatSnap, payStatSnap] = await Promise.all([
        tx.get(orderRef),
        tx.get(invIndexRef),
        tx.get(orderStatRef),
        payStatRef ? tx.get(payStatRef) : Promise.resolve(null),
      ]);

      // Idempotency guard: if this order was already persisted (e.g. retry after dropped connection),
      // do not overwrite it or double-count orderCount / revenue in daily_stats.
      if (orderSnap.exists()) {
        return;
      }

      if (invSnap.exists() && invSnap.data()?.orderId !== order.id) {
        throw new Error(`Nomor nota ${order.invoiceNumber} sudah digunakan oleh transaksi lain.`);
      }

      const nowIso = new Date().toISOString();
      tx.set(invIndexRef, {
        invoiceNumber: order.invoiceNumber,
        orderId: order.id,
        branchId,
        createdAt: nowIso,
      });

      const orderPayload = sanitizeFirestoreData({
        ...order,
        schemaVersion: CURRENT_SCHEMA_VERSION,
        updatedAt: nowIso,
      });
      tx.set(orderRef, orderPayload);

      let nextOrderStat = orderStatSnap.exists()
        ? (orderStatSnap.data() as DailyStatsRecord)
        : emptyDailyStatsRecord(branchId, orderStatMeta.dateKey, nowIso);
      nextOrderStat = applyDailyStatsDelta(nextOrderStat, { orderCount: 1 }, nowIso);

      if (initialPayment && paymentId) {
        const payRef = doc(db, base, 'payments', paymentId);
        const intAmt = toIntRupiah(initialPayment.amount);
        tx.set(
          payRef,
          sanitizeFirestoreData({
            ...initialPayment,
            id: paymentId,
            amount: intAmt,
            serverPaidAt: serverTimestamp(),
          })
        );
        const payDelta = computePaymentDailyStatsDelta(initialPayment.method, intAmt);
        if (payStatRef && payStatMeta) {
          const basePayStat = payStatSnap?.exists()
            ? (payStatSnap.data() as DailyStatsRecord)
            : emptyDailyStatsRecord(branchId, payStatMeta.dateKey, nowIso);
          tx.set(
            payStatRef,
            sanitizeFirestoreData(applyDailyStatsDelta(basePayStat, payDelta, nowIso))
          );
        } else {
          nextOrderStat = applyDailyStatsDelta(nextOrderStat, payDelta, nowIso);
        }
      }

      tx.set(orderStatRef, sanitizeFirestoreData(nextOrderStat));
    });
  }

  /**
   * Record a payment (full, dp, settlement, refund, adjustment) in the append-only payments ledger
   * and atomically recompute Order.paidAmount / remainingAmount / paymentStatus cache.
   */
  static async recordPayment(params: {
    orderId: string;
    invoiceNumber: string;
    branchId: string;
    amount: number; // integer IDR (negative = refund)
    method: PaymentMethod;
    kind: PaymentKind;
    cashierId: string;
    cashierName?: string;
    shiftId?: string;
    reference?: string;
    proofUrl?: string;
    needsReconciliation?: boolean;
    note?: string;
    paidAt?: string;
  }): Promise<PaymentRecord> {
    const payment: PaymentRecord = {
      id: generateFinancialId('pay'),
      orderId: params.orderId,
      invoiceNumber: params.invoiceNumber,
      branchId: params.branchId || 'br-1',
      amount: toIntRupiah(params.amount),
      method: params.method,
      kind: params.kind,
      paidAt: params.paidAt || new Date().toISOString(),
      cashierId: params.cashierId || auth.currentUser?.uid || 'unknown',
      cashierName: params.cashierName || '',
      shiftId: params.shiftId || '',
      reference: params.reference?.trim() || '',
      proofUrl: params.proofUrl || '',
      needsReconciliation: Boolean(params.needsReconciliation),
      note: params.note?.trim() || '',
    };

    if (!canUseOnlineFirestore()) return payment;
    const base = getTenantBasePath()!;
    const payRef = doc(db, base, 'payments', payment.id);
    const orderRef = doc(db, base, 'orders', payment.orderId);

    await runTransaction(db, async (tx) => {
      const statMeta = buildDailyStatsDocId(payment.branchId, payment.paidAt);
      const statRef = doc(db, base, 'daily_stats', statMeta.id);

      // Reads before writes — authoritative state fetched inside transaction to prevent races
      const [orderSnap, statSnap] = await Promise.all([tx.get(orderRef), tx.get(statRef)]);

      let orderUpdatePayload: Record<string, any> | null = null;
      const nowIso = new Date().toISOString();

      if (orderSnap.exists()) {
        const order = orderSnap.data() as Order;
        const orderTotal = Math.max(0, toIntRupiah(order.total ?? order.totalAmount));
        const currentPaid = Math.max(0, toIntRupiah(order.paidAmount));
        const currentRemaining = Math.max(0, orderTotal - currentPaid);

        if (payment.amount === 0) {
          throw new Error('Nominal pembayaran harus lebih dari Rp 0.');
        }

        if (payment.amount > 0 && orderTotal > 0 && payment.amount > currentRemaining) {
          throw new Error(
            currentRemaining <= 0
              ? `Transaksi ${order.invoiceNumber} sudah lunas.`
              : `Nominal pembayaran (Rp ${payment.amount.toLocaleString('id-ID')}) melebihi sisa tagihan (Rp ${currentRemaining.toLocaleString('id-ID')}).`
          );
        }

        if (payment.amount < 0 && Math.abs(payment.amount) > currentPaid) {
          throw new Error(
            `Nominal refund (Rp ${Math.abs(payment.amount).toLocaleString('id-ID')}) melebihi total pembayaran tercatat (Rp ${currentPaid.toLocaleString('id-ID')}).`
          );
        }

        const nextPaid = Math.max(0, Math.min(orderTotal > 0 ? orderTotal : Number.MAX_SAFE_INTEGER, currentPaid + payment.amount));
        const nextRemaining = Math.max(0, orderTotal - nextPaid);
        const derived = deriveOrderPaymentState(orderTotal, [
          {
            amount: nextPaid,
            method: payment.method,
            kind: 'settlement',
            paidAt: payment.paidAt,
          },
        ]);

        orderUpdatePayload = sanitizeFirestoreData({
          ...order,
          paidAmount: nextPaid,
          remainingAmount: nextRemaining,
          paymentStatus: derived.paymentStatus,
          paymentMethod: payment.amount > 0 ? payment.method : order.paymentMethod,
          paymentDate: payment.amount > 0 ? payment.paidAt : order.paymentDate,
          ...(payment.reference ? { qrisReference: payment.reference } : {}),
          ...(payment.proofUrl ? { qrisProofUrl: payment.proofUrl } : {}),
          needsReconciliation: Boolean(payment.needsReconciliation || order.needsReconciliation),
          updatedAt: nowIso,
        });
      }

      tx.set(
        payRef,
        sanitizeFirestoreData({
          ...payment,
          serverPaidAt: serverTimestamp(),
        })
      );

      const currentStat = statSnap.exists()
        ? (statSnap.data() as DailyStatsRecord)
        : emptyDailyStatsRecord(payment.branchId, statMeta.dateKey, nowIso);
      const nextStat = applyDailyStatsDelta(
        currentStat,
        computePaymentDailyStatsDelta(payment.method, payment.amount),
        nowIso
      );
      tx.set(statRef, sanitizeFirestoreData(nextStat));

      if (orderUpdatePayload) {
        tx.set(orderRef, orderUpdatePayload);
      }
    });

    return payment;
  }

  /**
   * Append a deposit mutation and atomically update customer.depositBalance inside runTransaction.
   */
  static async applyDepositMutation(params: {
    customerId: string;
    customerName: string;
    type: DepositMutation['type'];
    amount: number; // positive integer; subtracted for 'use', added for 'top_up'/'refund'
    branchId?: string;
    orderId?: string;
    invoiceReference?: string;
    cashierId?: string;
    note?: string;
  }): Promise<DepositMutation | null> {
    const intAmount = Math.max(0, toIntRupiah(params.amount));
    if (intAmount <= 0 || !params.customerId) return null;

    const mutation: DepositMutation = {
      id: generateFinancialId('dep'),
      customerId: params.customerId,
      customerName: params.customerName,
      type: params.type,
      amount: intAmount,
      balanceAfter: 0,
      date: new Date().toISOString(),
      branchId: params.branchId || 'br-1',
      orderId: params.orderId || '',
      invoiceReference: params.invoiceReference || '',
      cashierId: params.cashierId || auth.currentUser?.uid || 'unknown',
      note: params.note || '',
    };

    if (!canUseOnlineFirestore()) return mutation;
    const base = getTenantBasePath()!;
    const custRef = doc(db, base, 'customers', params.customerId);
    const mutRef = doc(db, base, 'deposit_mutations', mutation.id);

    await runTransaction(db, async (tx) => {
      const custSnap = await tx.get(custRef);
      if (!custSnap.exists()) {
        throw new Error('Data pelanggan tidak ditemukan di Firestore.');
      }
      const customer = custSnap.data() as Customer;
      const curBalance = Math.max(0, toIntRupiah(customer.depositBalance));
      const delta = params.type === 'use' ? -intAmount : intAmount;
      const nextBalance = curBalance + delta;
      if (nextBalance < 0) {
        throw new Error(`Saldo deposit tidak mencukupi (tersedia Rp ${curBalance.toLocaleString('id-ID')}).`);
      }
      mutation.balanceAfter = nextBalance;
      tx.set(mutRef, sanitizeFirestoreData(mutation));
      tx.set(
        custRef,
        sanitizeFirestoreData({
          ...customer,
          depositBalance: nextBalance,
          lastActive: mutation.date,
        })
      );
    });

    return mutation;
  }

  /**
   * Append a loyalty mutation and atomically update customer.loyaltyPoints inside runTransaction.
   */
  static async applyLoyaltyMutation(params: {
    customerId: string;
    customerName: string;
    type: LoyaltyPointMutation['type'];
    points: number; // positive integer magnitude
    branchId?: string;
    orderId?: string;
    invoiceReference?: string;
    cashierId?: string;
    note?: string;
  }): Promise<LoyaltyPointMutation | null> {
    const intPts = Math.max(0, Math.floor(Number(params.points) || 0));
    if (intPts <= 0 || !params.customerId) return null;

    const mutation: LoyaltyPointMutation = {
      id: generateFinancialId('loy'),
      customerId: params.customerId,
      customerName: params.customerName,
      type: params.type,
      points: intPts,
      pointsAfter: 0,
      date: new Date().toISOString(),
      branchId: params.branchId || 'br-1',
      orderId: params.orderId || '',
      invoiceReference: params.invoiceReference || '',
      cashierId: params.cashierId || auth.currentUser?.uid || 'unknown',
      note: params.note || '',
    };

    if (!canUseOnlineFirestore()) return mutation;
    const base = getTenantBasePath()!;
    const custRef = doc(db, base, 'customers', params.customerId);
    const mutRef = doc(db, base, 'loyalty_mutations', mutation.id);

    await runTransaction(db, async (tx) => {
      const custSnap = await tx.get(custRef);
      if (!custSnap.exists()) return;
      const customer = custSnap.data() as Customer;
      const curPts = Math.max(0, Math.floor(Number(customer.loyaltyPoints) || 0));
      const isSubtract = params.type === 'redeem' || params.type === 'reversal';
      const nextPts = Math.max(0, curPts + (isSubtract ? -intPts : intPts));
      mutation.pointsAfter = nextPts;
      tx.set(mutRef, sanitizeFirestoreData(mutation));
      tx.set(
        custRef,
        sanitizeFirestoreData({
          ...customer,
          loyaltyPoints: nextPts,
          lastActive: mutation.date,
        })
      );
    });

    return mutation;
  }

  /**
   * Owner approves a pending void request:
   * - marks order Dibatalkan
   * - writes negative refund payment entries for net paid amounts
   * - restores deposit (if paid via Deposit) and reverses earned/redeemed loyalty points
   * - records immutable audit log with before/after snapshot
   */
  static async approveVoidAtomic(
    order: Order,
    ownerUser: User,
    existingPaymentsForOrder: PaymentRecord[]
  ): Promise<{ updatedOrder: Order; refundPayments: PaymentRecord[] }> {
    const nowIso = new Date().toISOString();
    const paidSum = existingPaymentsForOrder.reduce((s, p) => s + toIntRupiah(p.amount), 0);
    const netPaid = Math.max(0, paidSum > 0 ? paidSum : toIntRupiah(order.paidAmount || 0));
    const refundPayments: PaymentRecord[] = [];

    // Compute refund by method to keep cash-basis ledger balanced
    if (netPaid > 0) {
      const byMethod = new Map<PaymentMethod, number>();
      if (existingPaymentsForOrder.length > 0) {
        for (const p of existingPaymentsForOrder) {
          byMethod.set(p.method, (byMethod.get(p.method) || 0) + toIntRupiah(p.amount));
        }
      } else {
        byMethod.set(order.paymentMethod || 'Cash', netPaid);
      }

      for (const [method, amount] of byMethod.entries()) {
        if (amount <= 0) continue;
        refundPayments.push({
          id: generateFinancialId('ref'),
          orderId: order.id,
          invoiceNumber: order.invoiceNumber,
          branchId: order.branchId || 'br-1',
          amount: -Math.round(amount),
          method,
          kind: 'refund',
          paidAt: nowIso,
          cashierId: auth.currentUser?.uid || ownerUser.id,
          cashierName: ownerUser.name,
          note: `Refund otomatis pembatalan disetujui Owner. Alasan: ${order.voidReason || order.deleteReason || '-'}`,
        });
      }
    }

    let finalUpdatedOrder: Order = {
      ...order,
      status: OrderStatus.DIBATALKAN,
      paidAmount: 0,
      remainingAmount: toIntRupiah(order.total ?? order.totalAmount),
      paymentStatus: 'Belum Lunas',
      voidApprovedAt: nowIso,
      voidApprovedBy: ownerUser.name,
      deletedReason: order.voidReason || order.deleteReason,
      deletedBy: order.voidRequestedByName || ownerUser.name,
      deletedAt: nowIso,
      updatedAt: nowIso,
    } as Order;

    if (canUseOnlineFirestore()) {
      const base = getTenantBasePath()!;
      const orderRef = doc(db, base, 'orders', order.id);
      const auditRef = doc(db, base, 'audit_logs', generateFinancialId('aud'));
      const custRef = order.customerId ? doc(db, base, 'customers', order.customerId) : null;

      await runTransaction(db, async (tx) => {
        const branchId = order.branchId || 'br-1';
        const statMeta = buildDailyStatsDocId(branchId, nowIso);
        const statRef = doc(db, base, 'daily_stats', statMeta.id);

        // Reads before writes — read authoritative order doc inside tx to prevent double void/refund!
        const [orderSnap, custSnap, statSnap] = await Promise.all([
          tx.get(orderRef),
          custRef ? tx.get(custRef) : Promise.resolve(null),
          tx.get(statRef),
        ]);

        if (!orderSnap.exists()) {
          throw new Error('Transaksi tidak ditemukan di database cloud.');
        }

        const liveOrder = orderSnap.data() as Order;
        if (liveOrder.status === OrderStatus.DIBATALKAN || Boolean(liveOrder.voidApprovedAt)) {
          throw new Error(`Transaksi ${liveOrder.invoiceNumber || order.invoiceNumber} sudah dibatalkan/di-void sebelumnya.`);
        }

        const txUpdatedOrder: Order = {
          ...liveOrder,
          status: OrderStatus.DIBATALKAN,
          paidAmount: 0,
          remainingAmount: toIntRupiah(liveOrder.total ?? liveOrder.totalAmount),
          paymentStatus: 'Belum Lunas',
          voidApprovedAt: nowIso,
          voidApprovedBy: ownerUser.name,
          deletedReason: liveOrder.voidReason || liveOrder.deleteReason || order.voidReason || order.deleteReason,
          deletedBy: liveOrder.voidRequestedByName || ownerUser.name,
          deletedAt: nowIso,
          updatedAt: nowIso,
        } as Order;
        finalUpdatedOrder = txUpdatedOrder;

        tx.set(orderRef, sanitizeFirestoreData(txUpdatedOrder));

        let nextStat = statSnap.exists()
          ? (statSnap.data() as DailyStatsRecord)
          : emptyDailyStatsRecord(branchId, statMeta.dateKey, nowIso);
        nextStat = applyDailyStatsDelta(nextStat, { voidCount: 1 }, nowIso);

        let depositRefundTotal = 0;
        for (const rp of refundPayments) {
          tx.set(
            doc(db, base, 'payments', rp.id),
            sanitizeFirestoreData({ ...rp, serverPaidAt: serverTimestamp() })
          );
          nextStat = applyDailyStatsDelta(
            nextStat,
            computePaymentDailyStatsDelta(rp.method, rp.amount),
            nowIso
          );
          if (rp.method === 'Deposit') {
            depositRefundTotal += Math.abs(rp.amount);
          }
        }
        tx.set(statRef, sanitizeFirestoreData(nextStat));

        if (custRef && custSnap && custSnap.exists()) {
          const customer = custSnap.data() as Customer;
          let nextDeposit = Math.max(0, toIntRupiah(customer.depositBalance));
          let nextPoints = Math.max(0, Math.floor(Number(customer.loyaltyPoints) || 0));

          if (depositRefundTotal > 0) {
            nextDeposit += depositRefundTotal;
            const depMut: DepositMutation = {
              id: generateFinancialId('dep'),
              customerId: customer.id,
              customerName: customer.name,
              type: 'refund',
              amount: depositRefundTotal,
              balanceAfter: nextDeposit,
              date: nowIso,
              orderId: order.id,
              invoiceReference: order.invoiceNumber,
              branchId: order.branchId || 'br-1',
              cashierId: auth.currentUser?.uid || ownerUser.id,
              note: `Pengembalian deposit void ${order.invoiceNumber}`,
            };
            tx.set(doc(db, base, 'deposit_mutations', depMut.id), sanitizeFirestoreData(depMut));
          }

          const reversal = calcOrderPointsReversal(liveOrder);
          if (reversal.earnedToDeduct > 0) {
            nextPoints = Math.max(0, nextPoints - reversal.earnedToDeduct);
            const revMut: LoyaltyPointMutation = {
              id: generateFinancialId('loy'),
              customerId: customer.id,
              customerName: customer.name,
              type: 'reversal',
              points: reversal.earnedToDeduct,
              pointsAfter: nextPoints,
              date: nowIso,
              orderId: order.id,
              invoiceReference: order.invoiceNumber,
              branchId: order.branchId || 'br-1',
              cashierId: auth.currentUser?.uid || ownerUser.id,
              note: `Tarik kembali poin perolehan void ${order.invoiceNumber}`,
            };
            tx.set(doc(db, base, 'loyalty_mutations', revMut.id), sanitizeFirestoreData(revMut));
          }

          if (reversal.redeemedToRestore > 0) {
            nextPoints += reversal.redeemedToRestore;
            const restoreMut: LoyaltyPointMutation = {
              id: generateFinancialId('loy'),
              customerId: customer.id,
              customerName: customer.name,
              type: 'restore',
              points: reversal.redeemedToRestore,
              pointsAfter: nextPoints,
              date: nowIso,
              orderId: order.id,
              invoiceReference: order.invoiceNumber,
              branchId: order.branchId || 'br-1',
              cashierId: auth.currentUser?.uid || ownerUser.id,
              note: `Pengembalian poin redeem void ${order.invoiceNumber}`,
            };
            tx.set(doc(db, base, 'loyalty_mutations', restoreMut.id), sanitizeFirestoreData(restoreMut));
          }

          tx.set(
            custRef,
            sanitizeFirestoreData({
              ...customer,
              depositBalance: nextDeposit,
              loyaltyPoints: nextPoints,
              lastActive: nowIso,
            })
          );
        }

        const auditEntry: AuditLog = {
          id: auditRef.id,
          userId: auth.currentUser?.uid || ownerUser.id,
          userName: ownerUser.name,
          role: 'owner',
          action: 'VOID_APPROVED',
          details: `Menyetujui pembatalan/void ${liveOrder.invoiceNumber || order.invoiceNumber}. Refund: Rp ${netPaid.toLocaleString('id-ID')}. Alasan: ${liveOrder.voidReason || order.voidReason || '-'}`,
          timestamp: nowIso,
          branchId: liveOrder.branchId || order.branchId || 'br-1',
          targetId: order.id,
          reason: (liveOrder.voidReason || order.voidReason || '').slice(0, 500),
          before: JSON.stringify({ status: liveOrder.voidPreviousStatus || liveOrder.status, paidAmount: netPaid, paymentStatus: liveOrder.paymentStatus }),
          after: JSON.stringify({ status: OrderStatus.DIBATALKAN, paidAmount: 0, paymentStatus: 'Belum Lunas' }),
        };
        tx.set(auditRef, sanitizeFirestoreData(auditEntry));
      });
    }

    return { updatedOrder: finalUpdatedOrder, refundPayments };
  }

  static async getPayments(branchId?: string): Promise<PaymentRecord[]> {
    if (!canUseOnlineFirestore()) return [];
    const base = getTenantBasePath()!;
    const colRef = collection(db, base, 'payments');
    const q = branchId ? query(colRef, where('branchId', '==', branchId)) : colRef;
    const snap = await getDocs(q);
    const list: PaymentRecord[] = [];
    snap.forEach((d) => list.push(d.data() as PaymentRecord));
    list.sort((a, b) => new Date(b.paidAt).getTime() - new Date(a.paidAt).getTime());
    return list;
  }

  static async getDepositMutations(): Promise<DepositMutation[]> {
    if (!canUseOnlineFirestore()) return [];
    const base = getTenantBasePath()!;
    const snap = await getDocs(collection(db, base, 'deposit_mutations'));
    const list: DepositMutation[] = [];
    snap.forEach((d) => list.push(d.data() as DepositMutation));
    list.sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());
    return list;
  }

  static async getLoyaltyMutations(): Promise<LoyaltyPointMutation[]> {
    if (!canUseOnlineFirestore()) return [];
    const base = getTenantBasePath()!;
    const snap = await getDocs(collection(db, base, 'loyalty_mutations'));
    const list: LoyaltyPointMutation[] = [];
    snap.forEach((d) => list.push(d.data() as LoyaltyPointMutation));
    list.sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());
    return list;
  }

  static async backfillLegacyPaymentsToFirestore(orders: Order[], existingPayments: PaymentRecord[]): Promise<PaymentRecord[]> {
    const missing = buildLegacyBackfillPayments(orders, existingPayments);
    if (!canUseOnlineFirestore() || missing.length === 0) return missing;
    const base = getTenantBasePath()!;
    for (const p of missing) {
      const ref = doc(db, base, 'payments', p.id);
      const snap = await getDoc(ref);
      if (!snap.exists()) {
        await setDoc(ref, sanitizeFirestoreData({ ...p, serverPaidAt: serverTimestamp() }));
      }
    }
    return missing;
  }
}
