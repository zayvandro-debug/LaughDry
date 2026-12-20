/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import type { OrderDiscount, OrderDiscountType, OrderItem, PaymentMethod, PaymentRecord, SystemSettings } from '../types';

export const DEFAULT_MIN_KILOAN_BILLING_KG = 3;
export const DEFAULT_CARRIER_BAG_DISCOUNT_PERCENT = 5;

export interface PricingSettingsLike {
  minKiloanBillingKg?: number;
  carrierBagDiscountPercent?: number;
}

export interface DiscountInput {
  type: OrderDiscountType;
  label?: string;
  amount?: number;
  ratePercent?: number;
  note?: string;
}

export interface CalculatedOrderItem extends OrderItem {
  actualQty: number;
  billedQty: number;
  price: number;
  subtotal: number;
}

export interface CalcOrderTotalsResult {
  items: CalculatedOrderItem[];
  subtotal: number;
  discounts: OrderDiscount[];
  totalDiscount: number;
  total: number;
  discountNote: string;
}

/**
 * Convert any numeric value to a safe finite integer Rupiah (no floating point cents).
 */
export function toIntRupiah(value: number | string | null | undefined): number {
  if (typeof value === 'string') {
    const cleaned = value.trim().replace(/[^\d.,-]/g, '');
    // Handle Indonesian thousands format (e.g., "12.500" or "1.250.000")
    const normalized = /^-?\d{1,3}(\.\d{3})+$/.test(cleaned)
      ? cleaned.replace(/\./g, '')
      : cleaned.replace(/,/g, '');
    const num = Number(normalized);
    if (!Number.isFinite(num)) return 0;
    return Math.round(num);
  }
  const num = Number(value);
  if (!Number.isFinite(num)) return 0;
  return Math.round(num);
}

/**
 * Keep quantity (kg/pcs) rounded to 2 decimal places for kiloan accuracy without floating noise.
 */
export function roundQty(value: number | string | null | undefined): number {
  const num = typeof value === 'string' ? Number(value.replace(',', '.')) : Number(value);
  if (!Number.isFinite(num) || num <= 0) return 0;
  return Math.round(num * 100) / 100;
}

export function isKiloanItem(item: Pick<OrderItem, 'serviceName' | 'unit' | 'category'>): boolean {
  if (item.category === 'kiloan') return true;
  if (item.unit && item.unit.toLowerCase() === 'kg') return true;
  const name = (item.serviceName || '').toLowerCase();
  return name.includes('kilo') || name.includes(' kg') || name.endsWith('(kg)');
}

/**
 * Compute separate actualQty and billedQty for an order line item.
 * Kiloan items enforce minimum billing weight (default 3 kg) while preserving actual weight.
 */
export function computeItemQuantities(
  item: Pick<OrderItem, 'quantity' | 'actualQty' | 'billedQty' | 'serviceName' | 'unit' | 'category'>,
  minKiloanKg = DEFAULT_MIN_KILOAN_BILLING_KG
): { actualQty: number; billedQty: number } {
  const rawActual = item.actualQty !== undefined ? item.actualQty : item.quantity;
  const actualQty = roundQty(rawActual);
  if (actualQty <= 0) {
    return { actualQty: 0, billedQty: 0 };
  }
  const kiloan = isKiloanItem(item);
  const safeMin = minKiloanKg > 0 ? minKiloanKg : DEFAULT_MIN_KILOAN_BILLING_KG;
  const billedQty = kiloan ? Math.max(safeMin, actualQty) : actualQty;
  return { actualQty, billedQty: roundQty(billedQty) };
}

export function calcItemSubtotal(price: number, billedQty: number): number {
  const intPrice = Math.max(0, toIntRupiah(price));
  const cleanQty = Math.max(0, roundQty(billedQty));
  return Math.round(intPrice * cleanQty);
}

/**
 * Calculate percent discount as integer Rupiah, clamped between 0 and baseAmount.
 */
export function calcPercentDiscount(baseAmount: number, percent: number): number {
  const safeBase = Math.max(0, toIntRupiah(baseAmount));
  const safePct = Number.isFinite(percent) ? Math.max(0, Math.min(100, percent)) : 0;
  if (safeBase === 0 || safePct === 0) return 0;
  return Math.min(safeBase, Math.round((safeBase * safePct) / 100));
}

function defaultDiscountLabel(type: OrderDiscountType, ratePercent?: number): string {
  switch (type) {
    case 'carrier_bag':
      return ratePercent && ratePercent > 0 ? `Diskon Carrier Bag (${ratePercent}%)` : 'Diskon Carrier Bag';
    case 'loyalty':
      return 'Diskon Poin Loyalitas (Gratis 3 kg)';
    case 'promo':
      return 'Diskon Promo';
    case 'manual':
    default:
      return ratePercent && ratePercent > 0 ? `Diskon Manual (${ratePercent}%)` : 'Diskon Manual';
  }
}

/**
 * Format discount details into concise lines for thermal receipts & WhatsApp invoices.
 */
export function formatDiscountSummaryLines(discounts: OrderDiscount[]): string[] {
  return (discounts || [])
    .filter((d) => toIntRupiah(d.amount) > 0)
    .map((d) => {
      const label = (d.label || defaultDiscountLabel(d.type, d.ratePercent)).trim();
      const note = d.note && d.note.trim() ? ` (${d.note.trim()})` : '';
      return `${label}${note}: -Rp ${toIntRupiah(d.amount).toLocaleString('id-ID')}`;
    });
}

export function formatDiscountSummaryText(discounts: OrderDiscount[]): string {
  const lines = formatDiscountSummaryLines(discounts);
  return lines.join('; ');
}

export function formatDiscountSummaryForWhatsApp(discounts: OrderDiscount[]): string {
  const lines = formatDiscountSummaryLines(discounts);
  if (lines.length === 0) return 'Tidak ada diskon';
  return lines.map((l) => `• ${l}`).join('\n');
}

/**
 * Authoritative pure pricing calculator for LaughDry POS orders.
 * Enforces integer IDR arithmetic, kiloan min billing weight separation,
 * and caps combined discounts so total never drops below 0.
 */
export function calcOrderTotals(
  rawItems: OrderItem[],
  rawDiscounts: DiscountInput[] = [],
  settings?: PricingSettingsLike | Partial<SystemSettings>
): CalcOrderTotalsResult {
  const minKiloanKg =
    settings?.minKiloanBillingKg && settings.minKiloanBillingKg > 0
      ? settings.minKiloanBillingKg
      : DEFAULT_MIN_KILOAN_BILLING_KG;

  const carrierBagPct =
    settings?.carrierBagDiscountPercent !== undefined && settings.carrierBagDiscountPercent >= 0
      ? settings.carrierBagDiscountPercent
      : DEFAULT_CARRIER_BAG_DISCOUNT_PERCENT;

  const items: CalculatedOrderItem[] = (rawItems || []).map((it) => {
    const intPrice = Math.max(0, toIntRupiah(it.price));
    const { actualQty, billedQty } = computeItemQuantities(it, minKiloanKg);
    const subtotal = calcItemSubtotal(intPrice, billedQty);
    return {
      ...it,
      price: intPrice,
      quantity: actualQty,
      actualQty,
      billedQty,
      subtotal,
    };
  });

  const subtotal = items.reduce((sum, it) => sum + it.subtotal, 0);

  let remainingCap = subtotal;
  const discounts: OrderDiscount[] = [];

  for (const input of rawDiscounts || []) {
    if (!input || remainingCap <= 0) continue;

    let rawAmt = 0;
    let effectiveRate = input.ratePercent;

    if (input.type === 'carrier_bag') {
      const pct = input.ratePercent !== undefined ? input.ratePercent : carrierBagPct;
      effectiveRate = pct;
      rawAmt = input.amount !== undefined ? toIntRupiah(input.amount) : calcPercentDiscount(subtotal, pct);
    } else if (input.ratePercent !== undefined && input.amount === undefined) {
      rawAmt = calcPercentDiscount(subtotal, input.ratePercent);
    } else {
      rawAmt = toIntRupiah(input.amount);
    }

    if (rawAmt <= 0) continue;
    const clampedAmt = Math.min(remainingCap, rawAmt);
    remainingCap -= clampedAmt;

    const cleanLabel = (input.label || defaultDiscountLabel(input.type, effectiveRate)).trim();
    const cleanNote = input.note ? input.note.trim().slice(0, 160) : undefined;

    discounts.push({
      type: input.type,
      label: cleanLabel,
      amount: clampedAmt,
      ...(effectiveRate !== undefined && effectiveRate > 0 ? { ratePercent: effectiveRate } : {}),
      ...(cleanNote ? { note: cleanNote } : {}),
    });
  }

  const totalDiscount = discounts.reduce((sum, d) => sum + d.amount, 0);
  const total = Math.max(0, subtotal - totalDiscount);

  return {
    items,
    subtotal,
    discounts,
    totalDiscount,
    total,
    discountNote: formatDiscountSummaryText(discounts),
  };
}

export interface DerivedPaymentState {
  paidAmount: number;
  grossPaidAmount: number;
  refundAmount: number;
  remainingAmount: number;
  paymentStatus: 'Lunas' | 'Belum Lunas' | 'Bayar DP';
  latestMethod?: PaymentMethod;
  hasReconciliationPending: boolean;
}

/**
 * Derive authoritative Order payment state strictly from the append-only payments ledger.
 */
export function deriveOrderPaymentState(
  orderTotal: number,
  payments: Array<Pick<PaymentRecord, 'amount' | 'method' | 'paidAt' | 'needsReconciliation' | 'kind'>>
): DerivedPaymentState {
  const safeTotal = Math.max(0, toIntRupiah(orderTotal));
  const sorted = [...(payments || [])].sort((a, b) => {
    const ta = a.paidAt ? new Date(a.paidAt).getTime() : 0;
    const tb = b.paidAt ? new Date(b.paidAt).getTime() : 0;
    return ta - tb;
  });

  let netPaid = 0;
  let grossPaid = 0;
  let refundAmount = 0;
  let latestMethod: PaymentMethod | undefined;
  let hasReconciliationPending = false;

  for (const p of sorted) {
    const amt = toIntRupiah(p.amount);
    netPaid += amt;
    if (amt > 0) {
      grossPaid += amt;
      latestMethod = p.method;
    } else if (amt < 0) {
      refundAmount += Math.abs(amt);
    }
    if (p.needsReconciliation) {
      hasReconciliationPending = true;
    }
  }

  const clampedPaid = Math.max(0, netPaid);
  const remainingAmount = Math.max(0, safeTotal - clampedPaid);

  let paymentStatus: 'Lunas' | 'Belum Lunas' | 'Bayar DP' = 'Belum Lunas';
  if (safeTotal === 0 && clampedPaid === 0 && sorted.length === 0) {
    paymentStatus = 'Belum Lunas';
  } else if (remainingAmount === 0 && (clampedPaid > 0 || safeTotal === 0)) {
    paymentStatus = 'Lunas';
  } else if (clampedPaid > 0 && remainingAmount > 0) {
    paymentStatus = 'Bayar DP';
  }

  return {
    paidAmount: clampedPaid,
    grossPaidAmount: grossPaid,
    refundAmount,
    remainingAmount,
    paymentStatus,
    latestMethod,
    hasReconciliationPending,
  };
}
