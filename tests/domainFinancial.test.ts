import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  calcOrderTotals,
  calcPercentDiscount,
  deriveOrderPaymentState,
  formatDiscountSummaryLines,
  formatDiscountSummaryForWhatsApp,
  toIntRupiah,
} from '../src/domain/pricing';
import {
  calcEarnedPoints,
  calcFreeWashDiscount,
  calcOrderPointsReversal,
  canRedeemFreeWash,
  formatStampProgress,
} from '../src/domain/loyalty';
import {
  buildCounterDocId,
  formatDateKeysInTimezone,
  formatOfficialInvoiceNumber,
  formatOfflineTempInvoiceNumber,
  getBranchCode,
  isOfflineProvisionalInvoice,
} from '../src/domain/invoice';
import { buildLegacyBackfillPayments, CURRENT_SCHEMA_VERSION, migrateOrderToV2 } from '../src/domain/migration';
import { Order, OrderItem, OrderStatus } from '../src/types';

const KILOAN_ITEM: OrderItem = {
  id: 'it-1',
  serviceId: 'srv-1',
  serviceName: 'Cuci Setrika Kiloan',
  category: 'kiloan',
  unit: 'kg',
  price: 8000,
  quantity: 1.8,
  subtotal: 0,
};

const SATUAN_ITEM: OrderItem = {
  id: 'it-2',
  serviceId: 'srv-2',
  serviceName: 'Jas / Tuxedo',
  category: 'satuan',
  unit: 'pcs',
  price: 45000,
  quantity: 1,
  subtotal: 0,
};

describe('Domain Pricing (Integer IDR)', () => {
  it('enforces min 3 kg billing for kiloan while preserving actualQty', () => {
    const res = calcOrderTotals([KILOAN_ITEM]);
    assert.equal(res.items[0].actualQty, 1.8);
    assert.equal(res.items[0].billedQty, 3);
    assert.equal(res.items[0].subtotal, 24000);
    assert.equal(res.subtotal, 24000);
    assert.equal(res.total, 24000);
  });

  it('bills actual weight when kiloan >= 3 kg and rounds to integer rupiah', () => {
    const res = calcOrderTotals([{ ...KILOAN_ITEM, quantity: 3.33, price: 7500 }]);
    assert.equal(res.items[0].actualQty, 3.33);
    assert.equal(res.items[0].billedQty, 3.33);
    assert.equal(res.subtotal, 24975);
    assert.equal(Number.isInteger(res.total), true);
  });

  it('applies manual nominal, manual percent, and carrier bag 5% discounts accurately', () => {
    const res = calcOrderTotals(
      [{ ...KILOAN_ITEM, quantity: 4 }, SATUAN_ITEM],
      [
        { type: 'carrier_bag', ratePercent: 5 },
        { type: 'manual', label: 'Diskon Pelanggan Tetap', amount: 5000 },
      ],
      { carrierBagDiscountPercent: 5 }
    );
    // subtotal = 32000 + 45000 = 77000; 5% = 3850; manual = 5000
    assert.equal(res.subtotal, 77000);
    assert.equal(res.discounts.length, 2);
    assert.equal(res.discounts[0].amount, 3850);
    assert.equal(res.discounts[1].amount, 5000);
    assert.equal(res.totalDiscount, 8850);
    assert.equal(res.total, 68150);
    assert.equal(formatDiscountSummaryLines(res.discounts).length, 2);
    assert.ok(formatDiscountSummaryForWhatsApp(res.discounts).includes('Carrier Bag'));
  });

  it('clamps discounts so order total never goes negative', () => {
    const res = calcOrderTotals([KILOAN_ITEM], [{ type: 'manual', amount: 999999 }]);
    assert.equal(res.totalDiscount, 24000);
    assert.equal(res.total, 0);
  });

  it('rounds percent discount and rupiah strings cleanly to integer', () => {
    assert.equal(calcPercentDiscount(33333, 5), 1667);
    assert.equal(toIntRupiah('Rp 12.500'), 12500);
    assert.equal(toIntRupiah(1000.6), 1001);
    assert.equal(Number.isInteger(calcPercentDiscount(19999, 7)), true);
  });

  it('applies loyalty free 3 kg discount and handles mixed carts', () => {
    const items = [{ ...KILOAN_ITEM, quantity: 5 }, SATUAN_ITEM];
    const free = calcFreeWashDiscount(items, { loyaltyFreeKg: 3 });
    assert.equal(free.discountAmount, 24000);
    assert.equal(free.eligibleKg, 3);
    const res = calcOrderTotals(items, [{ type: 'loyalty', amount: free.discountAmount }]);
    assert.equal(res.subtotal, 85000);
    assert.equal(res.total, 61000);
  });

  it('derives payment state from append-only ledger (unpaid, DP, settlement, refund)', () => {
    assert.equal(deriveOrderPaymentState(50000, []).paymentStatus, 'Belum Lunas');

    const dp = deriveOrderPaymentState(50000, [
      { amount: 20000, method: 'Cash', paidAt: '2026-12-19T01:00:00Z', kind: 'dp' },
    ]);
    assert.equal(dp.paymentStatus, 'Bayar DP');
    assert.equal(dp.paidAmount, 20000);
    assert.equal(dp.remainingAmount, 30000);

    const settled = deriveOrderPaymentState(50000, [
      { amount: 20000, method: 'Cash', paidAt: '2026-12-19T01:00:00Z', kind: 'dp' },
      { amount: 30000, method: 'QRIS', paidAt: '2026-12-19T03:00:00Z', kind: 'settlement', needsReconciliation: true },
    ]);
    assert.equal(settled.paymentStatus, 'Lunas');
    assert.equal(settled.paidAmount, 50000);
    assert.equal(settled.remainingAmount, 0);
    assert.equal(settled.latestMethod, 'QRIS');
    assert.equal(settled.hasReconciliationPending, true);

    const refunded = deriveOrderPaymentState(50000, [
      { amount: 50000, method: 'Cash', paidAt: '2026-12-19T01:00:00Z', kind: 'full' },
      { amount: -50000, method: 'Cash', paidAt: '2026-12-19T04:00:00Z', kind: 'refund' },
    ]);
    assert.equal(refunded.paidAmount, 0);
    assert.equal(refunded.refundAmount, 50000);
    assert.equal(refunded.paymentStatus, 'Belum Lunas');
  });
});

describe('Domain Loyalty', () => {
  it('calculates earned points from settings.pointsMultiplier', () => {
    assert.equal(calcEarnedPoints(35000, { pointsMultiplier: 10000 }), 3);
    assert.equal(calcEarnedPoints(9999, { pointsMultiplier: 10000 }), 0);
    assert.equal(calcEarnedPoints(50000, { pointsMultiplier: 25000 }), 2);
  });

  it('auto-disables free wash redemption when kiloan items are removed', () => {
    assert.equal(canRedeemFreeWash(10, [SATUAN_ITEM], { loyaltyStampsPerFreeWash: 10 }), false);
    assert.equal(calcFreeWashDiscount([SATUAN_ITEM], { loyaltyFreeKg: 3 }).discountAmount, 0);
    assert.equal(canRedeemFreeWash(10, [KILOAN_ITEM], { loyaltyStampsPerFreeWash: 10 }), true);
    assert.equal(canRedeemFreeWash(9, [KILOAN_ITEM], { loyaltyStampsPerFreeWash: 10 }), false);
  });

  it('computes points reversal cleanly on void/refund', () => {
    const rev = calcOrderPointsReversal({ pointsEarned: 5, pointsRedeemed: 10 });
    assert.equal(rev.earnedToDeduct, 5);
    assert.equal(rev.redeemedToRestore, 10);
    assert.equal(rev.netDelta, 5);
    assert.deepEqual(formatStampProgress(23, { loyaltyStampsPerFreeWash: 10 }), {
      currentStamps: 3,
      targetStamps: 10,
      availableVouchers: 2,
    });
  });
});

describe('Domain Invoice Formatting & Timezone', () => {
  it('formats official and offline provisional invoice numbers deterministically', () => {
    assert.equal(getBranchCode({ id: 'br-1', name: 'Cabang Utama' }), 'CU');
    assert.equal(getBranchCode({ id: 'br-2', code: 'bint', name: 'Bintaro' }), 'BINT');
    const keys = formatDateKeysInTimezone('2026-12-19T18:30:00.000Z', 'Asia/Jakarta');
    // 18:30 UTC == 01:30 WIB next day (2026-12-20)
    assert.equal(keys.yyyymmdd, '20261220');
    assert.equal(keys.yymmdd, '261220');
    assert.equal(buildCounterDocId('br-1', keys.yyyymmdd), 'br-1_20261220');
    assert.equal(formatOfficialInvoiceNumber('CU', keys.yymmdd, 7), 'CU-261220-0007');
    const temp = formatOfflineTempInvoiceNumber('CU', keys.yymmdd, 'AB12', 3);
    assert.equal(temp, 'CU-261220-AB12-T3');
    assert.equal(isOfflineProvisionalInvoice(temp), true);
    assert.equal(isOfflineProvisionalInvoice('CU-261220-0007'), false);
  });
});

describe('Domain Migration (Idempotent v2)', () => {
  it('migrates legacy orders and backfills payments idempotently', () => {
    const legacy: Order = {
      id: 'ord-old-1',
      invoiceNumber: 'LK-42',
      customerId: 'cust-1',
      customerName: 'Siti',
      customerPhone: '081200000000',
      branchId: 'br-1',
      items: [{ id: 'i1', serviceId: 's1', serviceName: 'Cuci Kiloan', price: 8000, quantity: 2, subtotal: 24000 }],
      totalAmount: 20000,
      paymentMethod: 'Cash',
      paymentStatus: 'Lunas',
      status: OrderStatus.SELESAI,
      notes: '',
      createdAt: '2026-11-01T01:00:00Z',
      updatedAt: '2026-11-01T01:00:00Z',
      estimatedCompletion: '2026-11-02T01:00:00Z',
      pointsEarned: 2,
    };

    const m1 = migrateOrderToV2(legacy);
    const m2 = migrateOrderToV2(m1);
    assert.equal(m1.schemaVersion, CURRENT_SCHEMA_VERSION);
    assert.equal(m1.subtotal, 24000);
    assert.equal(m1.totalDiscount, 4000);
    assert.equal(m1.paidAmount, 20000);
    assert.equal(m1.remainingAmount, 0);
    assert.equal(m1.items[0].actualQty, 2);
    assert.equal(m1.items[0].billedQty, 3);
    assert.deepEqual(m2, m1);

    const backfill1 = buildLegacyBackfillPayments([m1], []);
    assert.equal(backfill1.length, 1);
    assert.equal(backfill1[0].amount, 20000);
    const backfill2 = buildLegacyBackfillPayments([m1], backfill1);
    assert.equal(backfill2.length, 0);
  });
});
