import test from 'node:test';
import assert from 'node:assert/strict';
import { Order, OrderStatus } from '../src/types';
import {
  DUPLICATE_ORDER_WINDOW_MINUTES,
  buildServicesSignature,
  findDuplicateOrders,
  formatElapsedSinceOrder,
  normalizeCustomerNameKey,
} from '../src/domain/duplicateOrderGuard';

function makeOrder(overrides: Partial<Order> = {}): Order {
  return {
    id: 'ord-1',
    invoiceNumber: 'LK-20261221-0001',
    customerId: 'cust-1',
    customerName: 'Budi Santoso',
    customerPhone: '081234567890',
    branchId: 'br-1',
    items: [
      {
        id: 'i1',
        serviceId: 'srv-kilo',
        serviceName: 'Cuci Setrika',
        price: 8000,
        quantity: 3,
        actualQty: 3,
        unit: 'kg',
        subtotal: 24000,
      },
    ],
    totalAmount: 24000,
    paymentMethod: 'Cash',
    paymentStatus: 'Belum Lunas',
    status: OrderStatus.ANTRI,
    notes: '',
    createdAt: '2026-12-21T10:00:00.000Z',
    updatedAt: '2026-12-21T10:00:00.000Z',
    estimatedCompletion: '2026-12-23T10:00:00.000Z',
    pointsEarned: 2,
    ...overrides,
  };
}

test('duplicateOrderGuard: normalizes customer names and item order signatures', () => {
  assert.equal(normalizeCustomerNameKey('  Budi   Santoso '), 'budi santoso');

  const sigA = buildServicesSignature([
    { serviceId: 'srv-1', serviceName: 'Cuci Lipat', quantity: 3 },
    { serviceId: 'srv-2', serviceName: 'Bedcover', quantity: 1 },
  ]);
  const sigB = buildServicesSignature([
    { serviceId: 'srv-2', serviceName: 'Bedcover', quantity: 1.0 },
    { serviceId: 'srv-1', serviceName: 'cuci  lipat', quantity: 3 },
  ]);
  assert.equal(sigA, sigB);
});

test('duplicateOrderGuard: detects identical order within time window and ignores non-duplicates', () => {
  const existing = [
    makeOrder({ id: 'ord-recent', invoiceNumber: 'LK-001', createdAt: '2026-12-21T10:00:00.000Z' }),
    makeOrder({ id: 'ord-old', invoiceNumber: 'LK-OLD', createdAt: '2026-12-21T09:00:00.000Z' }),
    makeOrder({ id: 'ord-deleted', invoiceNumber: 'LK-DEL', status: OrderStatus.DIHAPUS, createdAt: '2026-12-21T10:01:00.000Z' }),
    makeOrder({ id: 'ord-canceled', invoiceNumber: 'LK-CAN', status: OrderStatus.DIBATALKAN, createdAt: '2026-12-21T10:01:00.000Z' }),
    makeOrder({ id: 'ord-other-branch', invoiceNumber: 'LK-BR2', branchId: 'br-2', createdAt: '2026-12-21T10:01:00.000Z' }),
    makeOrder({ id: 'ord-other-cust', invoiceNumber: 'LK-CUST2', customerName: 'Siti Aminah', createdAt: '2026-12-21T10:01:00.000Z' }),
    makeOrder({
      id: 'ord-diff-qty',
      invoiceNumber: 'LK-QTY',
      createdAt: '2026-12-21T10:01:00.000Z',
      items: [
        {
          id: 'i1',
          serviceId: 'srv-kilo',
          serviceName: 'Cuci Setrika',
          price: 8000,
          quantity: 5,
          actualQty: 5,
          unit: 'kg',
          subtotal: 40000,
        },
      ],
    }),
  ];

  const matches = findDuplicateOrders(
    {
      customerName: '  budi santoso ',
      branchId: 'br-1',
      items: [{ serviceId: 'srv-kilo', serviceName: 'Cuci Setrika', quantity: 3, actualQty: 3 }],
      referenceTime: '2026-12-21T10:05:00.000Z',
    },
    existing,
    DUPLICATE_ORDER_WINDOW_MINUTES
  );

  assert.equal(matches.length, 1);
  assert.equal(matches[0].order.id, 'ord-recent');
  assert.equal(matches[0].elapsedMinutes, 5);
  assert.equal(formatElapsedSinceOrder(matches[0].elapsedSeconds), '5 menit yang lalu');
  assert.equal(formatElapsedSinceOrder(5), 'Baru saja');
  assert.equal(formatElapsedSinceOrder(40), '40 detik yang lalu');

  // Editing the same order ID must not trigger duplicate warning
  const selfMatches = findDuplicateOrders(
    {
      customerName: 'Budi Santoso',
      branchId: 'br-1',
      items: [{ serviceId: 'srv-kilo', serviceName: 'Cuci Setrika', quantity: 3, actualQty: 3 }],
      referenceTime: '2026-12-21T10:02:00.000Z',
      excludeOrderId: 'ord-recent',
    },
    existing,
    DUPLICATE_ORDER_WINDOW_MINUTES
  );
  assert.equal(selfMatches.length, 0);
});
