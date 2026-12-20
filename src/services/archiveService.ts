/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import {
  auth,
  collection,
  db,
  doc,
  getDoc,
  getDocs,
  isFirebaseQuotaExceeded,
  isOfflineOrQuota,
  limit,
  orderBy,
  query,
  sanitizeFirestoreData,
  startAfter,
  where,
  writeBatch,
  type QueryDocumentSnapshot,
} from '../lib/firebase';
import { Order, OrderStatus } from '../types';
import { isOrderEligibleForArchive } from '../domain/syncMerge';

export interface ArchivedOrder extends Order {
  archivedAt?: string;
}

function getTenantBasePath(): string | null {
  const shared =
    typeof localStorage !== 'undefined'
      ? localStorage.getItem('laughdry_shared_database_id')?.trim()
      : '';
  const ownerUid =
    shared ||
    auth.currentUser?.uid ||
    (typeof localStorage !== 'undefined'
      ? localStorage.getItem('laughdry_firebase_uid')?.trim()
      : '') ||
    '';
  if (!ownerUid || ownerUid === 'default' || ownerUid.startsWith('offline_')) {
    return null;
  }
  return `users_db/${ownerUid}`;
}

function canUseOnline(): boolean {
  return Boolean(auth.currentUser && !isOfflineOrQuota() && !isFirebaseQuotaExceeded() && getTenantBasePath());
}

export class ArchiveService {
  /**
   * Move completed/cancelled/deleted orders older than `olderThanDays`
   * from `orders` into Firestore `orders_archive` (NEVER localStorage).
   */
  static async archiveOrdersOlderThan(
    olderThanDays: number = 30,
    branchId?: string
  ): Promise<{ archivedCount: number; archivedIds: string[] }> {
    if (!canUseOnline()) {
      throw new Error('Pengarsipan ke Firestore memerlukan koneksi online dan akun Owner.');
    }
    const base = getTenantBasePath()!;
    const days = Math.max(1, Math.floor(olderThanDays));
    const cutoffMs = Date.now() - days * 24 * 60 * 60 * 1000;
    const nowIso = new Date().toISOString();

    const terminalStatuses = [
      OrderStatus.SELESAI,
      OrderStatus.DIBATALKAN,
      OrderStatus.DIHAPUS,
    ];

    const colRef = collection(db, base, 'orders');
    const q = branchId
      ? query(colRef, where('branchId', '==', branchId), where('status', 'in', terminalStatuses))
      : query(colRef, where('status', 'in', terminalStatuses));

    const snap = await getDocs(q);
    const eligible: Order[] = [];
    snap.forEach((d: any) => {
      const data = d.data() as Order;
      if (isOrderEligibleForArchive(data, days, cutoffMs + days * 24 * 60 * 60 * 1000)) {
        eligible.push(data);
      }
    });

    if (eligible.length === 0) {
      return { archivedCount: 0, archivedIds: [] };
    }

    // Move in batches of <= 200 orders (400 writes: set archive + delete order)
    const CHUNK = 200;
    const archivedIds: string[] = [];
    for (let i = 0; i < eligible.length; i += CHUNK) {
      const slice = eligible.slice(i, i + CHUNK);
      const batch = writeBatch(db);
      for (const order of slice) {
        const archivePayload: ArchivedOrder = {
          ...order,
          archivedAt: nowIso,
          updatedAt: nowIso,
        };
        batch.set(doc(db, base, 'orders_archive', order.id), sanitizeFirestoreData(archivePayload));
        batch.delete(doc(db, base, 'orders', order.id));
        archivedIds.push(order.id);
      }
      await batch.commit();
    }

    return { archivedCount: archivedIds.length, archivedIds };
  }

  /**
   * Read archived orders from Firestore using cursor pagination (limit 50 + startAfter).
   */
  static async getArchivedOrdersPage(options?: {
    branchId?: string;
    pageSize?: number;
    cursor?: QueryDocumentSnapshot | null;
  }): Promise<{
    orders: ArchivedOrder[];
    lastDoc: QueryDocumentSnapshot | null;
    hasMore: boolean;
  }> {
    if (!canUseOnline()) {
      return { orders: [], lastDoc: null, hasMore: false };
    }
    const base = getTenantBasePath()!;
    const pageSize = Math.min(Math.max(1, options?.pageSize || 50), 100);
    const colRef = collection(db, base, 'orders_archive');

    const constraints: any[] = [];
    if (options?.branchId) {
      constraints.push(where('branchId', '==', options.branchId));
    }
    constraints.push(orderBy('archivedAt', 'desc'));
    if (options?.cursor) {
      constraints.push(startAfter(options.cursor));
    }
    constraints.push(limit(pageSize));

    const snap = await getDocs(query(colRef, ...constraints));
    const orders: ArchivedOrder[] = [];
    let lastDoc: QueryDocumentSnapshot | null = null;
    snap.forEach((d: QueryDocumentSnapshot) => {
      orders.push(d.data() as ArchivedOrder);
      lastDoc = d;
    });

    return {
      orders,
      lastDoc,
      hasMore: orders.length === pageSize,
    };
  }

  /**
   * Restore a single archived order from `orders_archive` back to `orders`.
   */
  static async restoreArchivedOrder(orderId: string): Promise<Order | null> {
    if (!canUseOnline()) {
      throw new Error('Pemulihan arsip memerlukan koneksi online dan akun Owner.');
    }
    const base = getTenantBasePath()!;
    const archiveRef = doc(db, base, 'orders_archive', orderId);
    const snap = await getDoc(archiveRef);
    if (!snap.exists()) return null;

    const raw = snap.data() as ArchivedOrder;
    const { archivedAt: _removed, ...rest } = raw;
    const restored: Order = {
      ...rest,
      updatedAt: new Date().toISOString(),
    };

    const batch = writeBatch(db);
    batch.set(doc(db, base, 'orders', orderId), sanitizeFirestoreData(restored));
    batch.delete(archiveRef);
    await batch.commit();

    return restored;
  }

  /**
   * Import archived orders JSON array directly into Firestore `orders_archive` collection.
   */
  static async importOrdersToArchive(
    orders: Order[]
  ): Promise<{ importedCount: number }> {
    if (!canUseOnline()) {
      throw new Error('Impor arsip ke Firestore memerlukan koneksi online.');
    }
    if (orders.length === 0) return { importedCount: 0 };
    const base = getTenantBasePath()!;
    const nowIso = new Date().toISOString();
    const CHUNK = 400;
    let importedCount = 0;

    for (let i = 0; i < orders.length; i += CHUNK) {
      const slice = orders.slice(i, i + CHUNK);
      const batch = writeBatch(db);
      for (const o of slice) {
        if (!o.id) continue;
        const payload: ArchivedOrder = {
          ...o,
          archivedAt: (o as ArchivedOrder).archivedAt || nowIso,
          updatedAt: o.updatedAt || nowIso,
        };
        batch.set(doc(db, base, 'orders_archive', o.id), sanitizeFirestoreData(payload));
        importedCount++;
      }
      await batch.commit();
    }
    return { importedCount };
  }
}
