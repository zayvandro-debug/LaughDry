/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { DEFAULT_TIMEZONE, formatDateKeysInTimezone } from './invoice';
import { toIntRupiah } from './pricing';
import { Order, OrderStatus, PaymentMethod } from '../types';

export interface DailyStatsRecord {
  id: string; // `${branchId}_${YYYYMMDD}`
  branchId: string;
  dateKey: string; // `YYYYMMDD`
  dateIso: string; // `YYYY-MM-DD`
  revenueTotal: number;
  revenueCash: number;
  revenueQris: number;
  revenueTransfer: number;
  revenueDeposit: number;
  refundTotal: number;
  orderCount: number;
  voidCount: number;
  expenseTotal: number;
  updatedAt: string;
}

export interface TimestampedRecord {
  id: string;
  updatedAt?: string;
  createdAt?: string;
  lastActive?: string;
  timestamp?: string;
  date?: string;
  paidAt?: string;
  checkIn?: string;
  schemaVersion?: number;
}

export function extractRecordTimestampMs(item: TimestampedRecord | null | undefined): number {
  if (!item) return 0;
  const candidate =
    item.updatedAt ||
    item.lastActive ||
    item.paidAt ||
    item.timestamp ||
    item.date ||
    item.checkIn ||
    item.createdAt;
  if (!candidate) return 0;
  const parsed = Date.parse(candidate);
  return Number.isFinite(parsed) ? parsed : 0;
}

/**
 * Per-document merge favoring pending local writes, then newer updatedAt timestamp,
 * then higher schemaVersion. Never clobbers unsynced local mutations.
 */
export function mergeRecordsByUpdatedAt<T extends TimestampedRecord>(
  remoteList: T[],
  localList: T[],
  pendingSaveIds: ReadonlySet<string> = new Set(),
  pendingDeleteIds: ReadonlySet<string> = new Set()
): T[] {
  const map = new Map<string, T>();

  for (const r of remoteList) {
    if (!r?.id || pendingDeleteIds.has(r.id)) continue;
    map.set(r.id, r);
  }

  for (const l of localList) {
    if (!l?.id || pendingDeleteIds.has(l.id)) continue;

    // Pending local save always wins until flushed to server
    if (pendingSaveIds.has(l.id)) {
      map.set(l.id, l);
      continue;
    }

    const remote = map.get(l.id);
    if (!remote) {
      map.set(l.id, l);
      continue;
    }

    const localTs = extractRecordTimestampMs(l);
    const remoteTs = extractRecordTimestampMs(remote);
    if (localTs > remoteTs) {
      map.set(l.id, l);
    } else if (localTs === remoteTs && (l.schemaVersion || 0) > (remote.schemaVersion || 0)) {
      map.set(l.id, l);
    }
  }

  return Array.from(map.values());
}

/**
 * Merge a partial active-order listener snapshot into the current in-memory store:
 * - Active orders (status not in terminal statuses) are synced with the snapshot.
 * - Already-loaded terminal (Selesai/Dibatalkan/Dihapus) orders are preserved unless
 *   explicitly updated inside pending ids.
 */
export function safeTimestampMs(value?: string | number | Date | null): number {
  if (value === null || value === undefined || value === '') return 0;
  if (typeof value === 'number') return Number.isFinite(value) ? value : 0;
  if (value instanceof Date) {
    const ms = value.getTime();
    return Number.isFinite(ms) ? ms : 0;
  }
  const parsed = Date.parse(String(value));
  return Number.isFinite(parsed) ? parsed : 0;
}

export function normalizeOrderStatus(status?: OrderStatus | string | null): OrderStatus | string {
  const raw = String(status || '').trim();
  const lower = raw.toLowerCase();
  if (lower === 'selesai') return OrderStatus.SELESAI;
  if (lower === 'dibatalkan' || lower === 'batal') return OrderStatus.DIBATALKAN;
  if (lower === 'dihapus' || lower === 'hapus') return OrderStatus.DIHAPUS;
  if (lower === 'antri') return OrderStatus.ANTRI;
  if (lower === 'dicuci') return OrderStatus.DICUCI;
  if (lower === 'disetrika/dilipat') return OrderStatus.DISETRIKA_DILIPAT;
  if (lower === 'dikemas') return OrderStatus.DIKEMAS;
  if (lower === 'siap diambil') return OrderStatus.SIAP_DIAMBIL;
  if (lower === 'diserahkan (belum lunas)') return OrderStatus.DISERAHKAN_BELUM_LUNAS;
  if (lower === 'pending_void') return OrderStatus.PENDING_VOID;
  return raw;
}

export function isTerminalOrderStatus(status?: OrderStatus | string | null): boolean {
  const normalized = normalizeOrderStatus(status);
  return (
    normalized === OrderStatus.SELESAI ||
    normalized === OrderStatus.DIBATALKAN ||
    normalized === OrderStatus.DIHAPUS
  );
}

export function mergeActiveWindowOrders(
  activeRemote: Order[],
  currentLocal: Order[],
  pendingSaveIds: ReadonlySet<string> = new Set(),
  pendingDeleteIds: ReadonlySet<string> = new Set()
): Order[] {
  const localTerminal = currentLocal.filter(
    (o) => isTerminalOrderStatus(o.status) && !pendingDeleteIds.has(o.id)
  );
  const localActiveOrPending = currentLocal.filter(
    (o) =>
      (!isTerminalOrderStatus(o.status) || pendingSaveIds.has(o.id)) &&
      !pendingDeleteIds.has(o.id)
  );

  // Merge active orders by updatedAt while keeping pending local saves
  const mergedActive = mergeRecordsByUpdatedAt(
    activeRemote,
    localActiveOrPending.filter((o) => pendingSaveIds.has(o.id)),
    pendingSaveIds,
    pendingDeleteIds
  );

  // Deduplicate against terminal list: keep whichever copy has the newer updatedAt
  const mergedMap = new Map<string, Order>();
  for (const t of localTerminal) {
    mergedMap.set(t.id, t);
  }
  for (const a of mergedActive) {
    const existingTerminal = mergedMap.get(a.id);
    if (existingTerminal) {
      const terminalTs = safeTimestampMs(existingTerminal.updatedAt || existingTerminal.completedAt || existingTerminal.createdAt);
      const activeTs = safeTimestampMs(a.updatedAt || a.createdAt);
      if (terminalTs >= activeTs) {
        continue;
      }
    }
    mergedMap.set(a.id, a);
  }

  return Array.from(mergedMap.values()).sort(
    (a, b) => safeTimestampMs(b.createdAt || b.updatedAt) - safeTimestampMs(a.createdAt || a.updatedAt)
  );
}

export function buildDailyStatsDocId(
  branchId: string,
  dateInput: Date | string,
  timezone: string = DEFAULT_TIMEZONE
): { id: string; dateKey: string; dateIso: string } {
  const safeBranch = (branchId || 'br-1').replace(/[^a-zA-Z0-9_-]/g, '_');
  const { yyyymmdd } = formatDateKeysInTimezone(dateInput, timezone);
  const dateIso = `${yyyymmdd.slice(0, 4)}-${yyyymmdd.slice(4, 6)}-${yyyymmdd.slice(6, 8)}`;
  return {
    id: `${safeBranch}_${yyyymmdd}`,
    dateKey: yyyymmdd,
    dateIso,
  };
}

export function emptyDailyStatsRecord(
  branchId: string,
  dateKey: string,
  nowIso: string = new Date().toISOString()
): DailyStatsRecord {
  const safeBranch = (branchId || 'br-1').replace(/[^a-zA-Z0-9_-]/g, '_');
  const dateIso = `${dateKey.slice(0, 4)}-${dateKey.slice(4, 6)}-${dateKey.slice(6, 8)}`;
  return {
    id: `${safeBranch}_${dateKey}`,
    branchId: branchId || 'br-1',
    dateKey,
    dateIso,
    revenueTotal: 0,
    revenueCash: 0,
    revenueQris: 0,
    revenueTransfer: 0,
    revenueDeposit: 0,
    refundTotal: 0,
    orderCount: 0,
    voidCount: 0,
    expenseTotal: 0,
    updatedAt: nowIso,
  };
}

export function computePaymentDailyStatsDelta(
  method: PaymentMethod | string,
  signedAmount: number
): Partial<DailyStatsRecord> {
  const amt = toIntRupiah(signedAmount);
  const normalized = String(method || 'Cash').toLowerCase();
  const delta: Partial<DailyStatsRecord> = {
    revenueTotal: amt,
    refundTotal: amt < 0 ? Math.abs(amt) : 0,
    revenueCash: 0,
    revenueQris: 0,
    revenueTransfer: 0,
    revenueDeposit: 0,
  };
  if (normalized === 'qris') delta.revenueQris = amt;
  else if (normalized === 'transfer') delta.revenueTransfer = amt;
  else if (normalized === 'deposit') delta.revenueDeposit = amt;
  else delta.revenueCash = amt;
  return delta;
}

export function applyDailyStatsDelta(
  base: DailyStatsRecord,
  delta: Partial<DailyStatsRecord>,
  nowIso: string = new Date().toISOString()
): DailyStatsRecord {
  return {
    ...base,
    revenueTotal: toIntRupiah(base.revenueTotal + (delta.revenueTotal || 0)),
    revenueCash: toIntRupiah(base.revenueCash + (delta.revenueCash || 0)),
    revenueQris: toIntRupiah(base.revenueQris + (delta.revenueQris || 0)),
    revenueTransfer: toIntRupiah(base.revenueTransfer + (delta.revenueTransfer || 0)),
    revenueDeposit: toIntRupiah(base.revenueDeposit + (delta.revenueDeposit || 0)),
    refundTotal: Math.max(0, toIntRupiah(base.refundTotal + (delta.refundTotal || 0))),
    orderCount: Math.max(0, Math.round(base.orderCount + (delta.orderCount || 0))),
    voidCount: Math.max(0, Math.round(base.voidCount + (delta.voidCount || 0))),
    expenseTotal: Math.max(0, toIntRupiah(base.expenseTotal + (delta.expenseTotal || 0))),
    updatedAt: nowIso,
  };
}

export function isOrderEligibleForArchive(
  order: Pick<Order, 'status' | 'completedAt' | 'updatedAt' | 'createdAt'>,
  olderThanDays: number,
  nowMs: number = Date.now()
): boolean {
  if (!isTerminalOrderStatus(order.status)) return false;
  const days = Math.max(1, Math.floor(olderThanDays));
  const cutoffMs = nowMs - days * 24 * 60 * 60 * 1000;
  const refStr = order.completedAt || order.updatedAt || order.createdAt;
  const refMs = Date.parse(refStr || '');
  return Number.isFinite(refMs) && refMs <= cutoffMs;
}
