import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  getNextStepActionLabel,
  getNextWorkflowStep,
  orderIncludesWashStage,
  resolveOrderWorkflowSteps,
  STANDARD_WORKFLOW_STEPS,
} from '../src/domain/workflow';
import { OrderItem, OrderStatus, Service } from '../src/types';

const SERVICES: Service[] = [
  {
    id: 'srv-cuci-setrika',
    name: 'Cuci Setrika Kiloan',
    promiseName: 'Reguler',
    category: 'kiloan',
    unit: 'kg',
    price: 8000,
    estimateHours: 48,
    isActive: true,
  },
  {
    id: 'srv-setrika-saja',
    name: 'Setrika Saja',
    promiseName: 'Reguler',
    category: 'kiloan',
    unit: 'kg',
    price: 5000,
    estimateHours: 24,
    isActive: true,
    workflowSteps: [
      OrderStatus.ANTRI,
      OrderStatus.DISETRIKA_DILIPAT,
      OrderStatus.DIKEMAS,
      OrderStatus.SIAP_DIAMBIL,
      OrderStatus.SELESAI,
    ],
  },
  {
    id: 'srv-setrika-kilat',
    name: 'Setrika Express',
    promiseName: 'Kilat',
    category: 'kiloan',
    unit: 'kg',
    price: 9000,
    estimateHours: 6,
    isActive: true,
    workflowSteps: [
      OrderStatus.ANTRI,
      OrderStatus.DISETRIKA_DILIPAT,
      OrderStatus.SIAP_DIAMBIL,
      OrderStatus.SELESAI,
    ],
  },
];

function makeItem(overrides: Partial<OrderItem>): OrderItem {
  return {
    id: 'it-1',
    serviceId: '',
    serviceName: 'Layanan',
    price: 5000,
    quantity: 3,
    subtotal: 15000,
    ...overrides,
  };
}

describe('Order Workflow Resolution', () => {
  it('uses standard workflow including DICUCI when service has no custom steps', () => {
    const order = {
      status: OrderStatus.ANTRI,
      items: [makeItem({ serviceId: 'srv-cuci-setrika', serviceName: 'Cuci Setrika Kiloan-Reguler' })],
    };
    const steps = resolveOrderWorkflowSteps(order, SERVICES);
    assert.deepEqual(steps, STANDARD_WORKFLOW_STEPS);
    assert.equal(orderIncludesWashStage(order, SERVICES), true);
    const next = getNextWorkflowStep(order, SERVICES);
    assert.equal(next.nextStatus, OrderStatus.DICUCI);
    assert.equal(next.includesWash, true);
    assert.equal(getNextStepActionLabel(OrderStatus.ANTRI, next.nextStatus), 'Cuci 💦');
  });

  it('skips DICUCI when matched by serviceId for Setrika Saja', () => {
    const order = {
      status: OrderStatus.ANTRI,
      items: [makeItem({ serviceId: 'srv-setrika-saja', serviceName: 'Setrika Saja-Reguler' })],
    };
    const next = getNextWorkflowStep(order, SERVICES);
    assert.equal(next.includesWash, false);
    assert.equal(next.nextStatus, OrderStatus.DISETRIKA_DILIPAT);
    assert.equal(getNextStepActionLabel(OrderStatus.ANTRI, next.nextStatus), 'Setrika/Lipat 👔');
  });

  it('matches service name with promise suffix even without serviceId', () => {
    const order = {
      status: OrderStatus.ANTRI,
      items: [makeItem({ serviceId: '', serviceName: 'Setrika Saja-Reguler' })],
    };
    assert.equal(orderIncludesWashStage(order, SERVICES), false);
    assert.equal(getNextWorkflowStep(order, SERVICES).nextStatus, OrderStatus.DISETRIKA_DILIPAT);

    const parenOrder = {
      status: OrderStatus.ANTRI,
      items: [makeItem({ serviceId: '', serviceName: 'Setrika Saja (Express)' })],
    };
    assert.equal(orderIncludesWashStage(parenOrder, SERVICES), false);
    assert.equal(getNextWorkflowStep(parenOrder, SERVICES).nextStatus, OrderStatus.DISETRIKA_DILIPAT);
  });

  it('skips DIKEMAS cleanly and transitions directly to SIAP_DIAMBIL', () => {
    const order = {
      status: OrderStatus.DISETRIKA_DILIPAT,
      items: [makeItem({ serviceId: 'srv-setrika-kilat', serviceName: 'Setrika Express (Kilat)' })],
    };
    const next = getNextWorkflowStep(order, SERVICES);
    assert.equal(next.includesWash, false);
    assert.equal(next.nextStatus, OrderStatus.SIAP_DIAMBIL);
    assert.equal(getNextStepActionLabel(order.status, next.nextStatus), 'Siap Ambil ✅');
  });

  it('unions custom workflows across multiple items without DICUCI', () => {
    const order = {
      status: OrderStatus.DISETRIKA_DILIPAT,
      items: [
        makeItem({ id: 'a', serviceId: 'srv-setrika-saja', serviceName: 'Setrika Saja' }),
        makeItem({ id: 'b', serviceId: 'srv-setrika-kilat', serviceName: 'Setrika Express' }),
      ],
    };
    const next = getNextWorkflowStep(order, SERVICES);
    assert.equal(next.includesWash, false);
    assert.ok(next.steps.includes(OrderStatus.DIKEMAS));
    assert.equal(next.nextStatus, OrderStatus.DIKEMAS);
  });

  it('includes DICUCI when a mixed order contains both wash and iron-only services', () => {
    const order = {
      status: OrderStatus.ANTRI,
      items: [
        makeItem({ id: 'a', serviceId: 'srv-setrika-saja', serviceName: 'Setrika Saja' }),
        makeItem({ id: 'b', serviceId: 'srv-cuci-setrika', serviceName: 'Cuci Setrika Kiloan' }),
      ],
    };
    const next = getNextWorkflowStep(order, SERVICES);
    assert.equal(next.includesWash, true);
    assert.equal(next.nextStatus, OrderStatus.DICUCI);
  });

  it('jumps forward to nearest custom step if order is currently in a skipped step', () => {
    const order = {
      status: OrderStatus.DICUCI,
      items: [makeItem({ serviceId: 'srv-setrika-saja', serviceName: 'Setrika Saja' })],
    };
    const next = getNextWorkflowStep(order, SERVICES);
    assert.equal(next.nextStatus, OrderStatus.DISETRIKA_DILIPAT);
  });
});
