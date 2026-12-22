import { Order, OrderItem, OrderStatus } from '../types';

export const DUPLICATE_ORDER_WINDOW_MINUTES = 15;
export const MIN_DUPLICATE_REASON_LENGTH = 5;

export interface DuplicateOrderCandidate {
  customerName: string;
  customerId?: string;
  branchId?: string;
  items: Array<Pick<OrderItem, 'serviceId' | 'serviceName' | 'quantity' | 'actualQty'>>;
  referenceTime?: string | Date;
  excludeOrderId?: string;
}

export interface DuplicateOrderMatch {
  order: Order;
  elapsedSeconds: number;
  elapsedMinutes: number;
}

export function normalizeCustomerNameKey(name: string): string {
  return (name || '').trim().toLowerCase().replace(/\s+/g, ' ');
}

function normalizeQtyValue(item: Pick<OrderItem, 'quantity' | 'actualQty'>): string {
  const raw = typeof item.actualQty === 'number' && !isNaN(item.actualQty)
    ? item.actualQty
    : (typeof item.quantity === 'number' && !isNaN(item.quantity) ? item.quantity : 0);
  return raw.toFixed(3);
}

export function buildServicesSignature(
  items: Array<Pick<OrderItem, 'serviceId' | 'serviceName' | 'quantity' | 'actualQty'>>
): string {
  if (!Array.isArray(items) || items.length === 0) return '';
  return items
    .map((item) => {
      const nameKey = (item.serviceName || '').trim().toLowerCase().replace(/\s+/g, ' ');
      const idKey = (item.serviceId || '').trim().toLowerCase();
      const serviceKey = idKey || nameKey;
      const qtyKey = normalizeQtyValue(item);
      return `${serviceKey}::${nameKey}::${qtyKey}`;
    })
    .sort()
    .join('|');
}

function resolveReferenceMs(referenceTime?: string | Date): number {
  if (referenceTime instanceof Date && !isNaN(referenceTime.getTime())) {
    return referenceTime.getTime();
  }
  if (typeof referenceTime === 'string' && referenceTime.trim() !== '') {
    const parsed = new Date(referenceTime).getTime();
    if (!isNaN(parsed)) return parsed;
  }
  return Date.now();
}

export function findDuplicateOrders(
  candidate: DuplicateOrderCandidate,
  existingOrders: Order[],
  windowMinutes: number = DUPLICATE_ORDER_WINDOW_MINUTES
): DuplicateOrderMatch[] {
  const targetCustomerKey = normalizeCustomerNameKey(candidate.customerName);
  const targetSignature = buildServicesSignature(candidate.items);

  if (!targetCustomerKey || !targetSignature || !Array.isArray(existingOrders) || existingOrders.length === 0) {
    return [];
  }

  const windowMs = Math.max(1, windowMinutes) * 60 * 1000;
  const refMs = resolveReferenceMs(candidate.referenceTime);
  const targetBranch = (candidate.branchId || '').trim();

  const matches: DuplicateOrderMatch[] = [];

  for (const order of existingOrders) {
    if (!order) continue;
    if (candidate.excludeOrderId && order.id === candidate.excludeOrderId) continue;
    if (order.status === OrderStatus.DIHAPUS || order.status === OrderStatus.DIBATALKAN) continue;

    if (targetBranch && order.branchId && order.branchId.trim() !== targetBranch) continue;

    const orderCustomerKey = normalizeCustomerNameKey(order.customerName);
    if (orderCustomerKey !== targetCustomerKey) continue;

    const orderSignature = buildServicesSignature(order.items || []);
    if (orderSignature !== targetSignature) continue;

    const orderCreatedMs = new Date(order.createdAt).getTime();
    if (isNaN(orderCreatedMs)) continue;

    const diffMs = Math.abs(refMs - orderCreatedMs);
    if (diffMs > windowMs) continue;

    const elapsedSeconds = Math.max(0, Math.floor(diffMs / 1000));
    matches.push({
      order,
      elapsedSeconds,
      elapsedMinutes: Math.floor(elapsedSeconds / 60),
    });
  }

  return matches.sort((a, b) => a.elapsedSeconds - b.elapsedSeconds);
}

export function formatElapsedSinceOrder(elapsedSeconds: number): string {
  const safe = Math.max(0, Math.floor(elapsedSeconds));
  if (safe < 15) return 'Baru saja';
  if (safe < 60) return `${safe} detik yang lalu`;
  const mins = Math.floor(safe / 60);
  if (mins < 60) return `${mins} menit yang lalu`;
  const hours = Math.floor(mins / 60);
  return `${hours} jam yang lalu`;
}

export function formatMatchedServicesSummary(items: OrderItem[]): string {
  if (!Array.isArray(items) || items.length === 0) return '-';
  return items
    .map((it) => {
      const qty = typeof it.actualQty === 'number' ? it.actualQty : it.quantity;
      const unit = it.unit || '';
      return `${it.serviceName} (${qty}${unit ? ` ${unit}` : ''})`;
    })
    .join(', ');
}
