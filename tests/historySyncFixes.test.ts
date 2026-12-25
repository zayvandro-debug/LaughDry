/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import {
  isTerminalOrderStatus,
  mergeActiveWindowOrders,
  normalizeOrderStatus,
  safeTimestampMs,
} from '../src/domain/syncMerge';
import { migrateOrderToV2 } from '../src/domain/migration';
import { Order, OrderStatus } from '../src/types';

function makeOrder(overrides: Partial<Order> = {}): Order {
  return {
    id: 'ord-base',
    invoiceNumber: 'LK-001',
    customerId: 'c-1',
    customerName: 'Torik Maxsi',
    customerPhone: '081234567890',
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
    createdAt: '2026-12-10T08:00:00.000Z',
    updatedAt: '2026-12-10T08:00:00.000Z',
    estimatedCompletion: '2026-12-12T08:00:00.000Z',
    pointsEarned: 2,
    ...overrides,
  };
}

test('safeTimestampMs returns 0 for missing or invalid dates and finite ms for valid values', () => {
  assert.equal(safeTimestampMs(''), 0);
  assert.equal(safeTimestampMs(null), 0);
  assert.equal(safeTimestampMs(undefined), 0);
  assert.equal(safeTimestampMs('invalid-date'), 0);
  assert.equal(safeTimestampMs('2026-12-20T00:00:00.000Z'), Date.parse('2026-12-20T00:00:00.000Z'));
});

test('normalizeOrderStatus and isTerminalOrderStatus handle legacy casing and whitespace', () => {
  assert.equal(normalizeOrderStatus(' selesai '), OrderStatus.SELESAI);
  assert.equal(normalizeOrderStatus('SELESAI'), OrderStatus.SELESAI);
  assert.equal(normalizeOrderStatus('batal'), OrderStatus.DIBATALKAN);
  assert.equal(normalizeOrderStatus('Dihapus '), OrderStatus.DIHAPUS);
  assert.equal(isTerminalOrderStatus('selesai'), true);
  assert.equal(isTerminalOrderStatus('dibatalkan '), true);
  assert.equal(isTerminalOrderStatus('dicuci'), false);
});

test('migrateOrderToV2 normalizes legacy completed order without completedAt or customerName', () => {
  const legacy = {
    ...makeOrder({
      id: 'ord-legacy',
      customerName: '',
      status: ' selesai ' as any,
      completedAt: undefined,
      updatedAt: '2026-12-15T10:00:00.000Z',
    }),
  };
  const migrated = migrateOrderToV2(legacy);
  assert.equal(migrated.status, OrderStatus.SELESAI);
  assert.equal(migrated.customerName, 'Pelanggan');
  assert.equal(migrated.completedAt, '2026-12-15T10:00:00.000Z');
});

test('mergeActiveWindowOrders preserves completed orders with legacy status and sorts missing dates safely', () => {
  const local = [
    makeOrder({ id: 'ord-done-legacy', status: 'selesai' as any, createdAt: '' }),
    makeOrder({ id: 'ord-done-new', status: OrderStatus.SELESAI, createdAt: '2026-12-22T09:00:00.000Z' }),
  ];
  const remoteActive = [
    makeOrder({ id: 'ord-active-1', status: OrderStatus.DICUCI, createdAt: '2026-12-23T09:00:00.000Z' }),
  ];
  const merged = mergeActiveWindowOrders(remoteActive, local);
  assert.deepEqual(
    merged.map((o) => o.id),
    ['ord-active-1', 'ord-done-new', 'ord-done-legacy']
  );
});

test('financialLedgerService writes InvoiceCounter seq field matching firestore.rules', async () => {
  const fs = await import('node:fs');
  const path = await import('node:path');
  const serviceSource = fs.readFileSync(
    path.resolve(process.cwd(), 'src/services/financialLedgerService.ts'),
    'utf8'
  );
  const rulesSource = fs.readFileSync(
    path.resolve(process.cwd(), 'firestore.rules'),
    'utf8'
  );

  assert.match(rulesSource, /function isValidInvoiceCounterDoc\(data\)[\s\S]*?'seq'/);
  assert.doesNotMatch(serviceSource, /^\s*lastSeq\s*:/m);
  const seqWrites = serviceSource.match(/^\s*seq:\s*nextSeq\s*,/gm) || [];
  assert.equal(seqWrites.length, 2, 'Expected both generateInvoiceNumber and claimOfficialInvoice to write seq: nextSeq');
});

test('deleteTrackingSnapshot guards deleteDoc behind snap.exists() and ownerUid check', async () => {
  const fs = await import('node:fs');
  const path = await import('node:path');
  const trackingSource = fs.readFileSync(
    path.resolve(process.cwd(), 'src/services/trackingService.ts'),
    'utf8'
  );
  const fnMatch = trackingSource.match(/export async function deleteTrackingSnapshot[\s\S]*?\n\}/);
  assert.ok(fnMatch, 'Expected deleteTrackingSnapshot function in trackingService.ts');
  const fnBody = fnMatch[0];
  assert.match(fnBody, /await getDoc\(ref\)/);
  assert.match(fnBody, /if \(!snap\.exists\(\)\) return;/);
  assert.match(fnBody, /if \(ownerUid && docOwnerUid && docOwnerUid !== ownerUid\) return;/);
  assert.match(fnBody, /await deleteDoc\(ref\);/);
});

