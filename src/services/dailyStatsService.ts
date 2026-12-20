/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import {
  auth,
  collection,
  db,
  doc,
  getDocs,
  isFirebaseQuotaExceeded,
  isOfflineOrQuota,
  query,
  sanitizeFirestoreData,
  setDoc,
  where,
  writeBatch,
} from '../lib/firebase';
import { Expense, Order, OrderStatus, PaymentMethod, PaymentRecord } from '../types';
import {
  applyDailyStatsDelta,
  buildDailyStatsDocId,
  computePaymentDailyStatsDelta,
  DailyStatsRecord,
  emptyDailyStatsRecord,
} from '../domain/syncMerge';
import { DEFAULT_TIMEZONE } from '../domain/invoice';
import { toIntRupiah } from '../domain/pricing';

function getTenantBasePath(): string | null {
  const shared =
    typeof localStorage !== 'undefined'
      ? localStorage.getItem('laughdry_shared_database_id')?.trim()
      : '';
  const ownerUid =
    shared ||
    auth.currentUser?.uid ||
    (typeof localStorage !== 'undefined'
      ? localStorage.getItem('laughdry_firebase_uid')?.trim()
      : '') ||
    '';
  if (!ownerUid || ownerUid === 'default' || ownerUid.startsWith('offline_')) {
    return null;
  }
  return `users_db/${ownerUid}`;
}

function canUseOnline(): boolean {
  return Boolean(auth.currentUser && !isOfflineOrQuota() && !isFirebaseQuotaExceeded() && getTenantBasePath());
}

/**
 * Atomically update daily_stats inside an active Firestore Transaction.
 * Caller must pass a pre-fetched snapshot (Firestore requires all reads before writes).
 */
export function writeDailyStatsInTx(
  tx: { set: (ref: any, data: any) => void },
  base: string,
  branchId: string,
  dateInput: Date | string,
  existingData: DailyStatsRecord | null,
  delta: Partial<DailyStatsRecord>,
  timezone: string = DEFAULT_TIMEZONE
): void {
  const { id, dateKey } = buildDailyStatsDocId(branchId, dateInput, timezone);
  const current = existingData || emptyDailyStatsRecord(branchId, dateKey);
  const next = applyDailyStatsDelta(current, delta, new Date().toISOString());
  tx.set(doc(db, base, 'daily_stats', id), sanitizeFirestoreData(next));
}

export class DailyStatsService {
  static getDocRef(base: string, branchId: string, dateInput: Date | string, timezone: string = DEFAULT_TIMEZONE) {
    const { id } = buildDailyStatsDocId(branchId, dateInput, timezone);
    return doc(db, base, 'daily_stats', id);
  }

  /**
   * Apply an expense delta (+amount for create/increase, -amount for delete)
   * safely to daily_stats/{branchId_YYYYMMDD}.
   */
  static async applyExpenseDelta(
    branchId: string,
    dateInput: Date | string,
    signedAmount: number,
    timezone: string = DEFAULT_TIMEZONE
  ): Promise<void> {
    if (!canUseOnline()) return;
    const base = getTenantBasePath()!;
    const { id, dateKey } = buildDailyStatsDocId(branchId, dateInput, timezone);
    const ref = doc(db, base, 'daily_stats', id);
    const { runTransaction } = await import('../lib/firebase');
    await runTransaction(db, async (tx: any) => {
      const snap = await tx.get(ref);
      const current = snap.exists()
        ? (snap.data() as DailyStatsRecord)
        : emptyDailyStatsRecord(branchId, dateKey);
      const next = applyDailyStatsDelta(current, { expenseTotal: toIntRupiah(signedAmount) });
      tx.set(ref, sanitizeFirestoreData(next));
    });
  }

  /**
   * Read daily_stats documents in an inclusive date range (YYYY-MM-DD or ISO strings),
   * optionally filtered by branchId.
   */
  static async getRange(
    startDate: Date | string,
    endDate: Date | string,
    branchId?: string,
    timezone: string = DEFAULT_TIMEZONE
  ): Promise<DailyStatsRecord[]> {
    if (!canUseOnline()) return [];
    const base = getTenantBasePath()!;
    const startKey = buildDailyStatsDocId(branchId || 'br-1', startDate, timezone).dateKey;
    const endKey = buildDailyStatsDocId(branchId || 'br-1', endDate, timezone).dateKey;

    const colRef = collection(db, base, 'daily_stats');
    const q = branchId
      ? query(
          colRef,
          where('branchId', '==', branchId),
          where('dateKey', '>=', startKey),
          where('dateKey', '<=', endKey)
        )
      : query(colRef, where('dateKey', '>=', startKey), where('dateKey', '<=', endKey));

    const snap = await getDocs(q);
    const rows: DailyStatsRecord[] = [];
    snap.forEach((d: any) => rows.push(d.data() as DailyStatsRecord));
    rows.sort((a, b) => a.dateKey.localeCompare(b.dateKey));
    return rows;
  }

  /**
   * Pure aggregation builder used both for local fallback and idempotent Firestore backfill.
   */
  static buildFromSourceData(params: {
    orders: Order[];
    payments: PaymentRecord[];
    expenses: Expense[];
    timezone?: string;
  }): DailyStatsRecord[] {
    const tz = params.timezone || DEFAULT_TIMEZONE;
    const buckets = new Map<string, DailyStatsRecord>();

    const ensureBucket = (branchId: string, dateInput: string | Date): DailyStatsRecord => {
      const { id, dateKey } = buildDailyStatsDocId(branchId, dateInput, tz);
      const existing = buckets.get(id);
      if (existing) return existing;
      const created = emptyDailyStatsRecord(branchId, dateKey);
      buckets.set(id, created);
      return created;
    };

    for (const o of params.orders) {
      if (!o || o.status === OrderStatus.DIHAPUS) continue;
      const b = ensureBucket(o.branchId || 'br-1', o.createdAt || new Date());
      buckets.set(
        b.id,
        applyDailyStatsDelta(b, {
          orderCount: 1,
          voidCount: o.status === OrderStatus.DIBATALKAN ? 1 : 0,
        })
      );
    }

    const orderIdsWithPayments = new Set(params.payments.map((p) => p.orderId));

    for (const p of params.payments) {
      if (!p) continue;
      const b = ensureBucket(p.branchId || 'br-1', p.paidAt || new Date());
      buckets.set(
        b.id,
        applyDailyStatsDelta(b, computePaymentDailyStatsDelta(p.method, p.amount))
      );
    }

    // Legacy orders that have no entries in `payments` ledger yet
    for (const o of params.orders) {
      if (!o || orderIdsWithPayments.has(o.id)) continue;
      if (o.status === OrderStatus.DIBATALKAN || o.status === OrderStatus.DIHAPUS) continue;
      const paid = toIntRupiah(o.paidAmount ?? (o.paymentStatus === 'Lunas' ? o.total ?? o.totalAmount : 0));
      if (paid <= 0) continue;
      const b = ensureBucket(o.branchId || 'br-1', o.paymentDate || o.createdAt || new Date());
      buckets.set(
        b.id,
        applyDailyStatsDelta(
          b,
          computePaymentDailyStatsDelta((o.paymentMethod || 'Cash') as PaymentMethod, paid)
        )
      );
    }

    for (const e of params.expenses) {
      if (!e) continue;
      const b = ensureBucket(e.branchId || 'br-1', e.date || new Date());
      buckets.set(
        b.id,
        applyDailyStatsDelta(b, { expenseTotal: Math.max(0, toIntRupiah(e.amount)) })
      );
    }

    return Array.from(buckets.values()).sort((a, b) => a.dateKey.localeCompare(b.dateKey));
  }

  /**
   * Idempotent backfill: recalculates daily_stats from orders, payments, and expenses
   * and writes them in Firestore batches (<= 400 docs per batch).
   */
  static async backfillToFirestore(params: {
    orders: Order[];
    payments: PaymentRecord[];
    expenses: Expense[];
    timezone?: string;
  }): Promise<{ writtenCount: number; stats: DailyStatsRecord[] }> {
    const stats = this.buildFromSourceData(params);
    if (!canUseOnline() || stats.length === 0) {
      return { writtenCount: 0, stats };
    }
    const base = getTenantBasePath()!;
    const CHUNK = 400;
    let writtenCount = 0;

    for (let i = 0; i < stats.length; i += CHUNK) {
      const slice = stats.slice(i, i + CHUNK);
      const batch = writeBatch(db);
      for (const s of slice) {
        batch.set(doc(db, base, 'daily_stats', s.id), sanitizeFirestoreData(s));
      }
      await batch.commit();
      writtenCount += slice.length;
    }

    return { writtenCount, stats };
  }

  /**
   * Write a single record directly (useful for testing/admin corrections).
   */
  static async upsertDirect(stat: DailyStatsRecord): Promise<void> {
    if (!canUseOnline()) return;
    const base = getTenantBasePath()!;
    await setDoc(doc(db, base, 'daily_stats', stat.id), sanitizeFirestoreData(stat));
  }
}
