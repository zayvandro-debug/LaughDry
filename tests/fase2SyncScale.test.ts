/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyDailyStatsDelta,
  buildDailyStatsDocId,
  computePaymentDailyStatsDelta,
  emptyDailyStatsRecord,
  isOrderEligibleForArchive,
  mergeActiveWindowOrders,
  mergeRecordsByUpdatedAt,
} from '../src/domain/syncMerge';
import { Order, OrderStatus } from '../src/types';

function makeOrder(overrides: Partial<Order> = {}): Order {
  return {
    id: 'ord-1',
    invoiceNumber: 'CB1-261219-0001',
    customerId: 'c-1',
    customerName: 'Budi',
    customerPhone: '08123456789',
    branchId: 'br-1',
    items: [{ id: 'i1', serviceId: 's1', serviceName: 'Kiloan', price: 8000, quantity: 3, subtotal: 24000 }],
    totalAmount: 24000,
    total: 24000,
    paymentMethod: 'Cash',
    paymentStatus: 'Lunas',
    paidAmount: 24000,
    remainingAmount: 0,
    status: OrderStatus.ANTRI,
    notes: '',
    createdAt: '2026-12-19T08:00:00.000Z',
    updatedAt: '2026-12-19T08:00:00.000Z',
    estimatedCompletion: '2026-12-21T08:00:00.000Z',
    pointsEarned: 2,
    ...overrides,
  };
}

test('mergeRecordsByUpdatedAt keeps pending local saves even when remote is newer', () => {
  const remote = [makeOrder({ id: 'ord-1', notes: 'REMOTE', updatedAt: '2026-12-19T12:00:00.000Z' })];
  const local = [makeOrder({ id: 'ord-1', notes: 'LOCAL_PENDING', updatedAt: '2026-12-19T10:00:00.000Z' })];
  const merged = mergeRecordsByUpdatedAt(remote, local, new Set(['ord-1']));
  assert.equal(merged.length, 1);
  assert.equal(merged[0].notes, 'LOCAL_PENDING');
});

test('mergeRecordsByUpdatedAt picks newer updatedAt and drops pending deletes', () => {
  const remote = [
    makeOrder({ id: 'ord-1', notes: 'REMOTE_NEW', updatedAt: '2026-12-19T14:00:00.000Z' }),
    makeOrder({ id: 'ord-2', notes: 'TO_DELETE', updatedAt: '2026-12-19T14:00:00.000Z' }),
  ];
  const local = [
    makeOrder({ id: 'ord-1', notes: 'LOCAL_OLD', updatedAt: '2026-12-19T09:00:00.000Z' }),
    makeOrder({ id: 'ord-3', notes: 'LOCAL_NEWER', updatedAt: '2026-12-19T15:00:00.000Z' }),
  ];
  const merged = mergeRecordsByUpdatedAt(remote, local, new Set(), new Set(['ord-2']));
  const byId = new Map(merged.map((o) => [o.id, o]));
  assert.equal(byId.size, 2);
  assert.equal(byId.get('ord-1')?.notes, 'REMOTE_NEW');
  assert.equal(byId.has('ord-2'), false);
  assert.equal(byId.get('ord-3')?.notes, 'LOCAL_NEWER');
});

test('mergeActiveWindowOrders preserves already-paged completed orders while syncing active window', () => {
  const currentLocal = [
    makeOrder({ id: 'ord-active-old', status: OrderStatus.DICUCI }),
    makeOrder({ id: 'ord-done-paged', status: OrderStatus.SELESAI }),
    makeOrder({ id: 'ord-local-pending', status: OrderStatus.ANTRI, notes: 'UNSYNCED' }),
  ];
  const activeRemote = [
    makeOrder({ id: 'ord-active-new', status: OrderStatus.DIKEMAS }),
  ];
  const merged = mergeActiveWindowOrders(activeRemote, currentLocal, new Set(['ord-local-pending']));
  const ids = merged.map((o) => o.id).sort();
  assert.deepEqual(ids, ['ord-active-new', 'ord-done-paged', 'ord-local-pending']);
});

test('daily_stats doc id and delta calculations keep integer IDR per payment method', () => {
  const meta = buildDailyStatsDocId('br-main', '2026-12-19T01:00:00.000Z', 'Asia/Jakarta');
  assert.equal(meta.id, 'br-main_20261219');
  assert.equal(meta.dateIso, '2026-12-19');

  let stat = emptyDailyStatsRecord('br-main', meta.dateKey);
  stat = applyDailyStatsDelta(stat, { orderCount: 1 });
  stat = applyDailyStatsDelta(stat, computePaymentDailyStatsDelta('QRIS', 50000));
  stat = applyDailyStatsDelta(stat, computePaymentDailyStatsDelta('Cash', 30000));
  stat = applyDailyStatsDelta(stat, computePaymentDailyStatsDelta('Cash', -10000));
  stat = applyDailyStatsDelta(stat, { expenseTotal: 15000, voidCount: 1 });

  assert.equal(stat.orderCount, 1);
  assert.equal(stat.voidCount, 1);
  assert.equal(stat.revenueQris, 50000);
  assert.equal(stat.revenueCash, 20000);
  assert.equal(stat.revenueTotal, 70000);
  assert.equal(stat.refundTotal, 10000);
  assert.equal(stat.expenseTotal, 15000);
});

test('isOrderEligibleForArchive only selects terminal orders older than cutoff days', () => {
  const nowMs = Date.parse('2026-12-19T00:00:00.000Z');
  const oldDone = {
    status: OrderStatus.SELESAI,
    completedAt: '2026-10-01T00:00:00.000Z',
    updatedAt: '2026-10-01T00:00:00.000Z',
    createdAt: '2026-09-29T00:00:00.000Z',
  };
  const recentDone = {
    status: OrderStatus.SELESAI,
    completedAt: '2026-12-10T00:00:00.000Z',
    updatedAt: '2026-12-10T00:00:00.000Z',
    createdAt: '2026-12-08T00:00:00.000Z',
  };
  const oldActive = {
    status: OrderStatus.SIAP_DIAMBIL,
    updatedAt: '2026-09-01T00:00:00.000Z',
    createdAt: '2026-09-01T00:00:00.000Z',
  };

  assert.equal(isOrderEligibleForArchive(oldDone, 30, nowMs), true);
  assert.equal(isOrderEligibleForArchive(recentDone, 30, nowMs), false);
  assert.equal(isOrderEligibleForArchive(oldActive, 30, nowMs), false);
});
