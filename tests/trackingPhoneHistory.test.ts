/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildPhoneTrackingRecord,
  buildPublicTrackingSnapshot,
  computePhoneTrackingKey,
  isValidPhoneTrackingKey,
  looksLikePhoneNumber,
  normalizePhoneForTracking,
} from '../src/services/trackingService';
import { OrderStatus, type Order } from '../src/types';

function makeOrder(index: number, overrides: Partial<Order> = {}): Order {
  const day = String((index % 28) + 1).padStart(2, '0');
  return {
    id: `ord-${index}`,
    invoiceNumber: `LK-2612${day}-${String(index).padStart(4, '0')}`,
    customerName: 'Budi Santoso',
    customerPhone: '0812-3456-7890',
    items: [
      {
        serviceId: 'svc-1',
        serviceName: 'Cuci Setrika',
        quantity: 3,
        unit: 'kg',
        price: 8000,
        subtotal: 24000,
      },
    ],
    totalAmount: 24000,
    status: OrderStatus.SELESAI,
    paymentStatus: 'Lunas',
    paymentMethod: 'Cash',
    createdAt: new Date(Date.UTC(2026, 11, 1, 0, index, 0)).toISOString(),
    estimatedCompletion: new Date(Date.UTC(2026, 11, 3, 0, index, 0)).toISOString(),
    branchId: 'br-1',
    trackingToken: `tok_${String(index).padStart(28, 'a')}`,
    ...overrides,
  } as Order;
}

test('normalizePhoneForTracking normalizes Indonesian formats identically', () => {
  const expected = '6281234567890';
  assert.equal(normalizePhoneForTracking('0812-3456-7890'), expected);
  assert.equal(normalizePhoneForTracking('+62 812 3456 7890'), expected);
  assert.equal(normalizePhoneForTracking('6281234567890'), expected);
  assert.equal(normalizePhoneForTracking('81234567890'), expected);
  assert.equal(normalizePhoneForTracking('LK-261221-0001'), '');
  assert.equal(normalizePhoneForTracking('123'), '');
});

test('computePhoneTrackingKey returns deterministic hashed key with no raw phone', () => {
  const k1 = computePhoneTrackingKey('0812-3456-7890');
  const k2 = computePhoneTrackingKey('+62 812 3456 7890');
  const k3 = computePhoneTrackingKey('081299998888');

  assert.equal(k1, k2);
  assert.notEqual(k1, k3);
  assert.equal(isValidPhoneTrackingKey(k1), true);
  assert.equal(k1.includes('81234567890'), false);
  assert.equal(computePhoneTrackingKey(''), '');
  assert.equal(isValidPhoneTrackingKey('081234567890'), false);
});

test('looksLikePhoneNumber distinguishes phone numbers from invoices and tokens', () => {
  assert.equal(looksLikePhoneNumber('081234567890'), true);
  assert.equal(looksLikePhoneNumber('+62 812-3456-7890'), true);
  assert.equal(looksLikePhoneNumber('6281234567890'), true);
  assert.equal(looksLikePhoneNumber('LK-261221-0001'), false);
  assert.equal(looksLikePhoneNumber('a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4'), false);
  assert.equal(looksLikePhoneNumber('12345'), false);
});

test('buildPhoneTrackingRecord omits raw PII, excludes deleted, sorts newest first, and caps at 50', () => {
  const manyOrders: Order[] = [];
  for (let i = 1; i <= 55; i++) {
    manyOrders.push(makeOrder(i));
  }
  manyOrders.push(makeOrder(999, { status: OrderStatus.DIHAPUS }));

  const record = buildPhoneTrackingRecord('owner-uid-1', '081234567890', manyOrders, {
    customerName: 'Budi Santoso',
    loyaltyPoints: 14.9,
    loyaltyStampsPerFreeWash: 10,
    outletName: 'Laundry Kita',
    branchName: 'Cabang Pusat',
  });

  assert.ok(record);
  assert.equal(record.phoneKey, computePhoneTrackingKey('081234567890'));
  assert.equal(record.customerFirstName, 'Budi');
  assert.equal(record.loyaltyPoints, 14);
  assert.equal(record.loyaltyStampsPerFreeWash, 10);
  assert.equal(record.orders.length, 50);
  // Newest first (order 55 before order 54; deleted order 999 omitted)
  assert.equal(record.orders[0].orderId, 'ord-55');
  assert.equal(record.orders[1].orderId, 'ord-54');
  assert.equal(record.orders.some((o) => o.orderId === 'ord-999'), false);

  const rawJson = JSON.stringify(record);
  assert.equal(rawJson.includes('081234567890'), false);
  assert.equal(rawJson.includes('0812-3456-7890'), false);
  assert.equal('customerPhone' in (record as any), false);
  assert.equal('phone' in (record as any), false);
  assert.equal('customerAddress' in (record as any), false);
  assert.equal('address' in (record as any), false);
  assert.equal('depositBalance' in (record as any), false);
  assert.equal('email' in (record as any), false);
});

test('buildPublicTrackingSnapshot attaches phoneKey and loyalty metadata without exposing phone', () => {
  const snap = buildPublicTrackingSnapshot('owner-uid-1', makeOrder(1), {
    outletName: 'Laundry Kita',
    branchName: 'Cabang Pusat',
    loyaltyPoints: 7,
    loyaltyStampsPerFreeWash: 10,
  });

  assert.equal(snap.phoneKey, computePhoneTrackingKey('0812-3456-7890'));
  assert.equal(snap.loyaltyPoints, 7);
  assert.equal(snap.loyaltyStampsPerFreeWash, 10);
  assert.equal(JSON.stringify(snap).includes('0812-3456-7890'), false);
});
