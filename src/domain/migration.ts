/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import type { Order, OrderDiscount, OrderItem, PaymentRecord, SystemSettings } from '../types';
import { OrderStatus } from '../types';
import { calcItemSubtotal, computeItemQuantities, DEFAULT_MIN_KILOAN_BILLING_KG, formatDiscountSummaryText, toIntRupiah } from './pricing';
import { normalizeOrderStatus } from './syncMerge';

export const CURRENT_SCHEMA_VERSION = 2;

/**
 * Idempotent migration of a legacy Order record to schema v2.
 * Preserves existing totals while adding subtotal, discounts[], actualQty/billedQty,
 * and integer-IDR paidAmount/remainingAmount cache fields.
 */
export function migrateOrderToV2(
  raw: Order,
  settings?: Partial<SystemSettings>
): Order {
  const minKiloanKg =
    settings?.minKiloanBillingKg && settings.minKiloanBillingKg > 0
      ? settings.minKiloanBillingKg
      : DEFAULT_MIN_KILOAN_BILLING_KG;

  const rawItems = Array.isArray(raw.items) && raw.items.length > 0
    ? raw.items
    : (Array.isArray((raw as any).services) ? (raw as any).services : []);
  const items: OrderItem[] = rawItems.map((it: OrderItem) => {
    const intPrice = Math.max(0, toIntRupiah(it.price));
    const { actualQty, billedQty } = computeItemQuantities(it, minKiloanKg);
    const subtotal = it.subtotal !== undefined ? Math.max(0, toIntRupiah(it.subtotal)) : calcItemSubtotal(intPrice, billedQty);
    return {
      ...it,
      price: intPrice,
      quantity: actualQty,
      actualQty,
      billedQty,
      subtotal,
    };
  });

  const computedSubtotal = items.reduce((s, it) => s + it.subtotal, 0);
  const totalAmount = Math.max(0, toIntRupiah(raw.total ?? raw.totalAmount ?? computedSubtotal));
  const subtotal = raw.subtotal !== undefined ? Math.max(totalAmount, toIntRupiah(raw.subtotal)) : Math.max(totalAmount, computedSubtotal);

  let discounts: OrderDiscount[] = Array.isArray(raw.discounts) ? [...raw.discounts] : [];
  if (discounts.length === 0 && subtotal > totalAmount) {
    discounts = [
      {
        type: 'manual',
        label: 'Diskon / Penyesuaian (Data Lama)',
        amount: subtotal - totalAmount,
      },
    ];
  }

  const totalDiscount = discounts.reduce((s, d) => s + Math.max(0, toIntRupiah(d.amount)), 0);

  let paidAmount = raw.paidAmount !== undefined ? Math.max(0, toIntRupiah(raw.paidAmount)) : 0;
  if (raw.paidAmount === undefined) {
    if (raw.paymentStatus === 'Lunas') {
      paidAmount = totalAmount;
    } else if (raw.paymentStatus === 'Bayar DP') {
      paidAmount = Math.min(totalAmount, Math.max(0, toIntRupiah(raw.downPaymentAmount || 0)));
    } else {
      paidAmount = 0;
    }
  }
  if (paidAmount > totalAmount) paidAmount = totalAmount;
  const remainingAmount = Math.max(0, totalAmount - paidAmount);

  const normalizedStatus = normalizeOrderStatus(raw.status) as OrderStatus;
  const normalizedCustomerName = String(raw.customerName || '').trim() || 'Pelanggan';
  const normalizedCompletedAt =
    raw.completedAt ||
    (normalizedStatus === OrderStatus.SELESAI ? (raw.updatedAt || raw.createdAt || undefined) : undefined);

  return {
    ...raw,
    schemaVersion: CURRENT_SCHEMA_VERSION,
    status: normalizedStatus || OrderStatus.ANTRI,
    customerName: normalizedCustomerName,
    ...(normalizedCompletedAt ? { completedAt: normalizedCompletedAt } : {}),
    items,
    subtotal,
    discounts,
    totalDiscount,
    total: totalAmount,
    totalAmount,
    discountNote: raw.discountNote || formatDiscountSummaryText(discounts),
    paidAmount,
    remainingAmount,
  };
}

/**
 * Derive missing legacy payment ledger entries idempotently for historical orders
 * that were paid before Fase 1 introduced users_db/{owner}/payments.
 */
export function buildLegacyBackfillPayments(
  orders: Order[],
  existingPayments: PaymentRecord[]
): PaymentRecord[] {
  const existingOrderIds = new Set((existingPayments || []).map((p) => p.orderId));
  const created: PaymentRecord[] = [];

  for (const order of orders || []) {
    if (existingOrderIds.has(order.id)) continue;
    const paid =
      order.paidAmount !== undefined
        ? Math.max(0, toIntRupiah(order.paidAmount))
        : order.paymentStatus === 'Lunas'
        ? Math.max(0, toIntRupiah(order.totalAmount))
        : order.paymentStatus === 'Bayar DP'
        ? Math.max(0, toIntRupiah(order.downPaymentAmount || 0))
        : 0;

    if (paid <= 0) continue;

    created.push({
      id: `pay-legacy-${order.id}`,
      orderId: order.id,
      invoiceNumber: order.invoiceNumber,
      branchId: order.branchId || 'br-1',
      amount: paid,
      method: order.paymentMethod || 'Cash',
      kind: paid >= toIntRupiah(order.totalAmount) ? 'full' : 'dp',
      paidAt: order.paymentDate || order.createdAt || new Date().toISOString(),
      cashierId: order.cashierId || 'legacy',
      cashierName: order.cashierName || order.inputCashierName || 'Data Lama',
      note: 'Migrasi otomatis dari riwayat order lama (idempoten)',
    });
  }

  return created;
}
