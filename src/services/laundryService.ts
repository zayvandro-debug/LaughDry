import { 
  db, 
  auth, 
  handleFirestoreError, 
  OperationType, 
  sanitizeFirestoreData, 
  setFirebaseQuotaExceeded,
  collection,
  doc,
  setDoc,
  getDoc,
  getDocs,
  updateDoc,
  deleteDoc,
  query,
  where,
  orderBy,
  limit,
  startAfter,
  onSnapshot,
  type QueryDocumentSnapshot
} from '../lib/firebase';
import { deleteField, serverTimestamp } from 'firebase/firestore';
import { Order, OrderStatus, Customer, Service, Expense, Branch, SystemSettings, AttendanceRecord, User, PushNotification, WhatsAppTemplate, AuditLog } from '../types';
import { sanitizeUserForStorage } from '../utils/rbac';
import { sanitizeMediaFieldForFirestore, sanitizeSettingsForFirestore } from './storageService';
import { DailyStatsService } from './dailyStatsService';
import { toIntRupiah } from '../domain/pricing';
import { normalizeOrderStatus, safeTimestampMs } from '../domain/syncMerge';

function getUserIdPath(): string {
  const sharedDbId = localStorage.getItem('laughdry_shared_database_id');
  if (sharedDbId && sharedDbId.trim() !== '') {
    return `users_db/${sharedDbId.trim()}`;
  }
  const uid = auth.currentUser?.uid || localStorage.getItem('laughdry_firebase_uid') || 'default';
  return `users_db/${uid}`;
}

function normalizeOrderForFirestore(order: Order): Record<string, any> {
  const nowIso = new Date().toISOString();
  const totalVal = Math.max(0, toIntRupiah((order as any).total ?? order.totalAmount ?? 0));
  const rawPaid = order.paidAmount !== undefined && order.paidAmount !== null
    ? Math.max(0, toIntRupiah(order.paidAmount))
    : undefined;

  let paymentStatus: 'Lunas' | 'Belum Lunas' | 'Bayar DP' =
    order.paymentStatus === 'Lunas' || order.paymentStatus === 'Bayar DP' || order.paymentStatus === 'Belum Lunas'
      ? order.paymentStatus
      : 'Belum Lunas';

  let paidAmount: number;
  let remainingAmount: number;

  if (paymentStatus === 'Belum Lunas') {
    paidAmount = 0;
    remainingAmount = totalVal;
  } else if (paymentStatus === 'Lunas') {
    if (rawPaid !== undefined && rawPaid > 0 && rawPaid < totalVal) {
      // Never forge a full payment when total increased after edit; downgrade accurately to Bayar DP
      paymentStatus = 'Bayar DP';
      paidAmount = rawPaid;
      remainingAmount = totalVal - paidAmount;
    } else {
      paidAmount = totalVal;
      remainingAmount = 0;
    }
  } else {
    paidAmount = Math.min(totalVal, rawPaid ?? 0);
    remainingAmount = totalVal - paidAmount;
    if (paidAmount === 0) {
      paymentStatus = 'Belum Lunas';
    } else if (remainingAmount === 0) {
      paymentStatus = 'Lunas';
    }
  }

  const rawItems = Array.isArray(order.items) && order.items.length > 0
    ? order.items
    : (Array.isArray((order as any).services) ? (order as any).services : []);

  const createdAtStr =
    typeof order.createdAt === 'string' && order.createdAt.trim().length > 0
      ? order.createdAt.trim().slice(0, 64)
      : nowIso;
  const updatedAtStr = nowIso.slice(0, 64);

  const normalizedStatus = String(normalizeOrderStatus(order.status || OrderStatus.ANTRI)).slice(0, 60);

  const normalized: Record<string, any> = {
    ...order,
    id: String(order.id || '').trim().slice(0, 128),
    invoiceNumber: String(order.invoiceNumber || '').trim().slice(0, 80),
    customerId: String(order.customerId || '').trim().slice(0, 128),
    customerName: String(order.customerName || '').trim().slice(0, 150),
    customerPhone: String(order.customerPhone || '').trim().slice(0, 40),
    items: rawItems.slice(0, 100),
    total: totalVal,
    totalAmount: totalVal,
    paidAmount,
    remainingAmount,
    paymentMethod: String(order.paymentMethod || 'Cash').trim().slice(0, 40),
    paymentStatus,
    status: normalizedStatus,
    createdAt: createdAtStr,
    updatedAt: updatedAtStr,
  };

  if (normalizedStatus === OrderStatus.SELESAI && !normalized.completedAt) {
    normalized.completedAt = updatedAtStr;
  }

  if (normalized.subtotal !== undefined && normalized.subtotal !== null) {
    normalized.subtotal = Math.max(0, toIntRupiah(normalized.subtotal));
  }
  if (normalized.totalDiscount !== undefined && normalized.totalDiscount !== null) {
    normalized.totalDiscount = Math.max(0, toIntRupiah(normalized.totalDiscount));
  }
  if (normalized.branchId !== undefined && normalized.branchId !== null) {
    normalized.branchId = String(normalized.branchId).trim().slice(0, 128);
  }
  if (normalized.trackingToken !== undefined && normalized.trackingToken !== null) {
    const tok = String(normalized.trackingToken).trim();
    if (!/^[a-zA-Z0-9_-]{24,64}$/.test(tok)) {
      delete normalized.trackingToken;
    } else {
      normalized.trackingToken = tok;
    }
  }
  if (normalized.handoverMethod !== undefined && normalized.handoverMethod !== null) {
    if (normalized.handoverMethod !== 'Diambil Langsung' && normalized.handoverMethod !== 'Antar-Jemput') {
      delete normalized.handoverMethod;
    }
  }
  if (normalized.feedback !== undefined && normalized.feedback !== null) {
    normalized.feedback = String(normalized.feedback).slice(0, 300);
  }
  if (normalized.rating !== undefined && normalized.rating !== null) {
    const r = Number(normalized.rating);
    if (!Number.isFinite(r) || r < 1 || r > 5) {
      delete normalized.rating;
    } else {
      normalized.rating = Math.min(5, Math.max(1, r));
    }
  }
  if (normalized.deleteReason !== undefined && normalized.deleteReason !== null) {
    normalized.deleteReason = String(normalized.deleteReason).slice(0, 500);
  }
  if (normalized.voidReason !== undefined && normalized.voidReason !== null) {
    normalized.voidReason = String(normalized.voidReason).slice(0, 500);
  }
  if (normalized.qrisReference !== undefined && normalized.qrisReference !== null) {
    normalized.qrisReference = String(normalized.qrisReference).slice(0, 100);
  }
  if (normalized.completedAt !== undefined && normalized.completedAt !== null) {
    normalized.completedAt = String(normalized.completedAt).slice(0, 64);
  }
  if (normalized.handoverAt !== undefined && normalized.handoverAt !== null) {
    normalized.handoverAt = String(normalized.handoverAt).slice(0, 64);
  }
  if (normalized.deletedAt !== undefined && normalized.deletedAt !== null) {
    normalized.deletedAt = String(normalized.deletedAt).slice(0, 64);
  }
  if (normalized.restoredAt !== undefined && normalized.restoredAt !== null) {
    normalized.restoredAt = String(normalized.restoredAt).slice(0, 64);
  }
  if (normalized.handoverBy !== undefined && normalized.handoverBy !== null) {
    normalized.handoverBy = String(normalized.handoverBy).slice(0, 150);
  }
  if (normalized.deletedBy !== undefined && normalized.deletedBy !== null) {
    normalized.deletedBy = String(normalized.deletedBy).slice(0, 150);
  }
  if (normalized.restoredBy !== undefined && normalized.restoredBy !== null) {
    normalized.restoredBy = String(normalized.restoredBy).slice(0, 150);
  }
  if (normalized.deletedFromStatus !== undefined && normalized.deletedFromStatus !== null) {
    normalized.deletedFromStatus = String(normalized.deletedFromStatus).slice(0, 60);
  }
  if (normalized.voidPreviousStatus !== undefined && normalized.voidPreviousStatus !== null) {
    normalized.voidPreviousStatus = String(normalized.voidPreviousStatus).slice(0, 60);
  }

  return sanitizeFirestoreData(normalized);
}

export class LaundryService {
  /**
   * Add a new order or update an existing one in Firestore
   */
  static async addOrder(order: Order): Promise<void> {
    const parent = getUserIdPath();
    const path = `${parent}/orders/${order.id}`;
    try {
      const sanitizedData = normalizeOrderForFirestore(order);
      if (!Array.isArray(sanitizedData.items) || sanitizedData.items.length === 0) {
        console.warn(`[LaundryService.addOrder] Melewati order ${order.id} tanpa rincian item.`);
        return;
      }
      await setDoc(doc(db, parent, 'orders', order.id), sanitizedData);
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, path);
    }
  }

  /**
   * Update order status in Firestore and log the update details
   */
  static async updateOrderStatus(orderId: string, status: OrderStatus): Promise<void> {
    const parent = getUserIdPath();
    const path = `${parent}/orders/${orderId}`;
    try {
      const nowIso = new Date().toISOString();
      const orderRef = doc(db, parent, 'orders', orderId);
      await updateDoc(orderRef, {
        status,
        updatedAt: nowIso,
        ...(status === OrderStatus.SELESAI ? { completedAt: nowIso } : {})
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, path);
    }
  }

  /**
   * Fetch orders from Firestore
   */
  static async getOrders(branchId?: string): Promise<Order[]> {
    const parent = getUserIdPath();
    const path = `${parent}/orders`;
    try {
      const colRef = collection(db, parent, 'orders');
      let snapshot;
      try {
        const q = branchId
          ? query(colRef, where('branchId', '==', branchId), orderBy('createdAt', 'desc'))
          : query(colRef, orderBy('createdAt', 'desc'));
        snapshot = await getDocs(q);
      } catch (err) {
        console.warn("getOrders with orderBy failed, falling back to unordered fetch:", err);
        snapshot = await getDocs(branchId ? query(colRef, where('branchId', '==', branchId)) : colRef);
      }
      const orders: Order[] = [];
      snapshot.forEach((doc) => {
        orders.push(doc.data() as Order);
      });
      // In-memory sort fallback to ensure stability
      orders.sort((a, b) => {
        const dateA = safeTimestampMs(a.createdAt || a.updatedAt);
        const dateB = safeTimestampMs(b.createdAt || b.updatedAt);
        return dateB - dateA;
      });
      return orders;
    } catch (error) {
      handleFirestoreError(error, OperationType.GET, path);
      return [];
    }
  }

  /**
   * Fetch ONLY active (non-terminal) orders from Firestore.
   */
  static async getActiveOrders(branchId?: string): Promise<Order[]> {
    const parent = getUserIdPath();
    const path = `${parent}/orders`;
    try {
      const colRef = collection(db, parent, 'orders');
      const terminalStatuses = [OrderStatus.SELESAI, OrderStatus.DIBATALKAN, OrderStatus.DIHAPUS];
      const q = branchId
        ? query(colRef, where('branchId', '==', branchId), where('status', 'not-in', terminalStatuses))
        : query(colRef, where('status', 'not-in', terminalStatuses));
      const snapshot = await getDocs(q);
      const orders: Order[] = [];
      snapshot.forEach((d: any) => orders.push(d.data() as Order));
      orders.sort((a, b) => safeTimestampMs(b.createdAt || b.updatedAt) - safeTimestampMs(a.createdAt || a.updatedAt));
      return orders;
    } catch (error) {
      handleFirestoreError(error, OperationType.GET, path);
      return [];
    }
  }

  /**
   * Cursor-paginated query for completed/cancelled order history.
   * Supports pageSize up to 200 so initial cursor aligns cleanly with loaded rows.
   */
  static async getCompletedOrdersPage(options?: {
    branchId?: string;
    pageSize?: number;
    cursor?: QueryDocumentSnapshot | null;
    orderByField?: 'createdAt' | 'completedAt';
  }): Promise<{
    orders: Order[];
    lastDoc: QueryDocumentSnapshot | null;
    hasMore: boolean;
    usedFallback?: boolean;
  }> {
    const parent = getUserIdPath();
    const path = `${parent}/orders`;
    const pageSize = Math.min(Math.max(1, options?.pageSize || 50), 200);
    const sortField = options?.orderByField || 'createdAt';
    try {
      const colRef = collection(db, parent, 'orders');
      let snapshot;
      try {
        const constraints: any[] = [];
        if (options?.branchId) {
          constraints.push(where('branchId', '==', options.branchId));
        }
        constraints.push(where('status', 'in', [OrderStatus.SELESAI, OrderStatus.DIBATALKAN]));
        constraints.push(orderBy(sortField, 'desc'));
        if (options?.cursor) {
          constraints.push(startAfter(options.cursor));
        }
        constraints.push(limit(pageSize));
        snapshot = await getDocs(query(colRef, ...constraints));
      } catch (err) {
        console.warn(`getCompletedOrdersPage(${sortField}) with orderBy failed, falling back to unordered fetch:`, err);
        const fallbackQ = options?.branchId
          ? query(
              colRef,
              where('branchId', '==', options.branchId),
              where('status', 'in', [OrderStatus.SELESAI, OrderStatus.DIBATALKAN])
            )
          : query(colRef, where('status', 'in', [OrderStatus.SELESAI, OrderStatus.DIBATALKAN]));
        snapshot = await getDocs(fallbackQ);
        const fallbackOrders: Order[] = [];
        snapshot.forEach((d: QueryDocumentSnapshot) => {
          fallbackOrders.push(d.data() as Order);
        });
        fallbackOrders.sort((a, b) => {
          const dateA = safeTimestampMs(a.completedAt || a.updatedAt || a.createdAt);
          const dateB = safeTimestampMs(b.completedAt || b.updatedAt || b.createdAt);
          return dateB - dateA;
        });
        // Fallback already read all matching docs, return them all so nothing is hidden.
        return {
          orders: fallbackOrders,
          lastDoc: null,
          hasMore: false,
          usedFallback: true,
        };
      }
      const orders: Order[] = [];
      let lastDoc: QueryDocumentSnapshot | null = null;
      snapshot.forEach((d: QueryDocumentSnapshot) => {
        orders.push(d.data() as Order);
        lastDoc = d;
      });
      return {
        orders,
        lastDoc,
        hasMore: orders.length === pageSize,
      };
    } catch (error) {
      handleFirestoreError(error, OperationType.GET, path);
      return { orders: [], lastDoc: null, hasMore: false };
    }
  }

  /**
   * Fetch recent completed/cancelled orders merging BOTH completedAt DESC and createdAt DESC
   * (with unordered fallback if composite index is unavailable) so older orders completed
   * recently AND orders missing completedAt/createdAt are never silently hidden.
   */
  static async getCompletedOrders(branchId?: string, maxLimit: number = 500): Promise<Order[]> {
    const parent = getUserIdPath();
    const path = `${parent}/orders`;
    const safeLimit = Math.min(Math.max(1, maxLimit), 1000);
    try {
      const colRef = collection(db, parent, 'orders');

      const fetchOrdered = async (field: 'completedAt' | 'createdAt'): Promise<{ docs: Order[]; ok: boolean }> => {
        try {
          const constraints: any[] = [];
          if (branchId) {
            constraints.push(where('branchId', '==', branchId));
          }
          constraints.push(where('status', 'in', [OrderStatus.SELESAI, OrderStatus.DIBATALKAN]));
          constraints.push(orderBy(field, 'desc'));
          constraints.push(limit(safeLimit));
          const snap = await getDocs(query(colRef, ...constraints));
          const list: Order[] = [];
          snap.forEach((d: any) => list.push(d.data() as Order));
          return { docs: list, ok: true };
        } catch (err) {
          console.warn(`getCompletedOrders(${field}) failed:`, err);
          return { docs: [], ok: false };
        }
      };

      const [byCompleted, byCreated] = await Promise.all([
        fetchOrdered('completedAt'),
        fetchOrdered('createdAt'),
      ]);

      const mergedMap = new Map<string, Order>();
      if (!byCompleted.ok || !byCreated.ok) {
        const fallbackQ = branchId
          ? query(
              colRef,
              where('branchId', '==', branchId),
              where('status', 'in', [OrderStatus.SELESAI, OrderStatus.DIBATALKAN])
            )
          : query(colRef, where('status', 'in', [OrderStatus.SELESAI, OrderStatus.DIBATALKAN]));
        const fallbackSnap = await getDocs(fallbackQ);
        fallbackSnap.forEach((d: any) => {
          const data = d.data() as Order;
          if (data?.id) mergedMap.set(data.id, data);
        });
      } else {
        for (const o of byCreated.docs) {
          if (o?.id) mergedMap.set(o.id, o);
        }
        for (const o of byCompleted.docs) {
          if (o?.id) mergedMap.set(o.id, o);
        }
      }

      const orders = Array.from(mergedMap.values());
      orders.sort((a, b) => {
        const dateA = safeTimestampMs(a.completedAt || a.updatedAt || a.createdAt);
        const dateB = safeTimestampMs(b.completedAt || b.updatedAt || b.createdAt);
        return dateB - dateA;
      });
      return orders.slice(0, safeLimit);
    } catch (error) {
      handleFirestoreError(error, OperationType.GET, path);
      return [];
    }
  }

  /**
   * Fetch deleted orders (status == 'Dihapus') so "Riwayat Transaksi Dihapus"
   * is always restored and never buried or excluded by active/completed queries.
   */
  static async getDeletedOrders(branchId?: string, maxLimit: number = 200): Promise<Order[]> {
    const parent = getUserIdPath();
    const path = `${parent}/orders`;
    const safeLimit = Math.min(Math.max(1, maxLimit), 500);
    try {
      const colRef = collection(db, parent, 'orders');
      let snapshot;
      try {
        const constraints: any[] = [];
        if (branchId) {
          constraints.push(where('branchId', '==', branchId));
        }
        constraints.push(where('status', '==', OrderStatus.DIHAPUS));
        constraints.push(orderBy('createdAt', 'desc'));
        constraints.push(limit(safeLimit));
        snapshot = await getDocs(query(colRef, ...constraints));
      } catch (err) {
        console.warn("getDeletedOrders with orderBy failed, falling back to unordered fetch:", err);
        const fallbackQ = branchId
          ? query(colRef, where('branchId', '==', branchId), where('status', '==', OrderStatus.DIHAPUS))
          : query(colRef, where('status', '==', OrderStatus.DIHAPUS));
        snapshot = await getDocs(fallbackQ);
      }
      const orders: Order[] = [];
      snapshot.forEach((d: any) => {
        orders.push(d.data() as Order);
      });
      orders.sort((a, b) => {
        const dateA = safeTimestampMs(a.deletedAt || a.updatedAt || a.createdAt);
        const dateB = safeTimestampMs(b.deletedAt || b.updatedAt || b.createdAt);
        return dateB - dateA;
      });
      return orders.slice(0, safeLimit);
    } catch (error) {
      handleFirestoreError(error, OperationType.GET, path);
      return [];
    }
  }

  /**
   * Date-range query for reports (never scans unbounded order history).
   */
  static async getOrdersByDateRange(
    startIso: string,
    endIso: string,
    branchId?: string
  ): Promise<Order[]> {
    const parent = getUserIdPath();
    const path = `${parent}/orders`;
    try {
      const colRef = collection(db, parent, 'orders');
      const constraints: any[] = [];
      if (branchId) {
        constraints.push(where('branchId', '==', branchId));
      }
      constraints.push(where('createdAt', '>=', startIso));
      constraints.push(where('createdAt', '<=', endIso));
      constraints.push(orderBy('createdAt', 'desc'));
      const snapshot = await getDocs(query(colRef, ...constraints));
      const orders: Order[] = [];
      snapshot.forEach((d: any) => orders.push(d.data() as Order));
      return orders;
    } catch (error) {
      handleFirestoreError(error, OperationType.GET, path);
      return [];
    }
  }

  /**
   * Date-range query for expenses in reports.
   */
  static async getExpensesByDateRange(
    startIso: string,
    endIso: string,
    branchId?: string
  ): Promise<Expense[]> {
    const parent = getUserIdPath();
    const path = `${parent}/expenses`;
    try {
      const colRef = collection(db, parent, 'expenses');
      const constraints: any[] = [];
      if (branchId) {
        constraints.push(where('branchId', '==', branchId));
      }
      constraints.push(where('date', '>=', startIso));
      constraints.push(where('date', '<=', endIso));
      constraints.push(orderBy('date', 'desc'));
      const snapshot = await getDocs(query(colRef, ...constraints));
      const expenses: Expense[] = [];
      snapshot.forEach((d: any) => expenses.push(d.data() as Expense));
      return expenses;
    } catch (error) {
      handleFirestoreError(error, OperationType.GET, path);
      return [];
    }
  }

  /**
   * Fetch services from Firestore
   */
  static async getServices(): Promise<Service[]> {
    const parent = getUserIdPath();
    const path = `${parent}/services`;
    try {
      const snapshot = await getDocs(collection(db, parent, 'services'));
      const services: Service[] = [];
      snapshot.forEach((doc) => {
        services.push(doc.data() as Service);
      });
      return services;
    } catch (error) {
      handleFirestoreError(error, OperationType.GET, path);
      return [];
    }
  }

  /**
   * Save a service to Firestore
   */
  static async saveService(service: Service): Promise<void> {
    const parent = getUserIdPath();
    const path = `${parent}/services/${service.id}`;
    try {
      await setDoc(doc(db, parent, 'services', service.id), sanitizeFirestoreData(service));
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, path);
    }
  }

  /**
   * Fetch customers from Firestore
   */
  static async getCustomers(): Promise<Customer[]> {
    const parent = getUserIdPath();
    const path = `${parent}/customers`;
    try {
      const snapshot = await getDocs(collection(db, parent, 'customers'));
      const customers: Customer[] = [];
      snapshot.forEach((doc) => {
        customers.push(doc.data() as Customer);
      });
      return customers;
    } catch (error) {
      handleFirestoreError(error, OperationType.GET, path);
      return [];
    }
  }

  /**
   * Save a customer to Firestore
   */
  static async saveCustomer(customer: Customer): Promise<void> {
    const parent = getUserIdPath();
    const path = `${parent}/customers/${customer.id}`;
    try {
      await setDoc(doc(db, parent, 'customers', customer.id), sanitizeFirestoreData(customer));
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, path);
    }
  }

  /**
   * Delete a customer from Firestore
   */
  static async deleteCustomer(customerId: string): Promise<void> {
    const parent = getUserIdPath();
    const path = `${parent}/customers/${customerId}`;
    try {
      await deleteDoc(doc(db, parent, 'customers', customerId));
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, path);
    }
  }

  /**
   * Delete an order from Firestore
   */
  static async deleteOrder(orderId: string): Promise<void> {
    const parent = getUserIdPath();
    const path = `${parent}/orders/${orderId}`;
    try {
      await deleteDoc(doc(db, parent, 'orders', orderId));
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, path);
    }
  }

  /**
   * Delete a service from Firestore
   */
  static async deleteService(serviceId: string): Promise<void> {
    const parent = getUserIdPath();
    const path = `${parent}/services/${serviceId}`;
    try {
      await deleteDoc(doc(db, parent, 'services', serviceId));
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, path);
    }
  }

  /**
   * Delete a branch from Firestore
   */
  static async deleteBranch(branchId: string): Promise<void> {
    const parent = getUserIdPath();
    const path = `${parent}/branches/${branchId}`;
    try {
      await deleteDoc(doc(db, parent, 'branches', branchId));
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, path);
    }
  }

  /**
   * Fetch expenses from Firestore
   */
  static async getExpenses(branchId?: string): Promise<Expense[]> {
    const parent = getUserIdPath();
    const path = `${parent}/expenses`;
    try {
      const colRef = collection(db, parent, 'expenses');
      const q = branchId ? query(colRef, where('branchId', '==', branchId)) : colRef;
      const snapshot = await getDocs(q);
      const expenses: Expense[] = [];
      snapshot.forEach((doc) => {
        expenses.push(doc.data() as Expense);
      });
      return expenses;
    } catch (error) {
      handleFirestoreError(error, OperationType.GET, path);
      return [];
    }
  }

  /**
   * Save an expense to Firestore and atomically adjust daily_stats/{branchId_YYYYMMDD}.
   */
  static async saveExpense(expense: Expense): Promise<void> {
    const parent = getUserIdPath();
    const path = `${parent}/expenses/${expense.id}`;
    try {
      const ref = doc(db, parent, 'expenses', expense.id);
      const prevSnap = await getDoc(ref);
      const prev = prevSnap.exists() ? (prevSnap.data() as Expense) : null;
      await setDoc(ref, sanitizeFirestoreData(expense));

      const newAmt = toIntRupiah(expense.amount);
      if (prev) {
        const prevAmt = toIntRupiah(prev.amount);
        if (prev.branchId === expense.branchId && prev.date === expense.date) {
          const diff = newAmt - prevAmt;
          if (diff !== 0) {
            await DailyStatsService.applyExpenseDelta(expense.branchId, expense.date, diff);
          }
        } else {
          await DailyStatsService.applyExpenseDelta(prev.branchId, prev.date, -prevAmt);
          await DailyStatsService.applyExpenseDelta(expense.branchId, expense.date, newAmt);
        }
      } else {
        await DailyStatsService.applyExpenseDelta(expense.branchId, expense.date, newAmt);
      }
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, path);
    }
  }

  /**
   * Delete an expense from Firestore and subtract it from daily_stats/{branchId_YYYYMMDD}.
   */
  static async deleteExpense(expenseId: string): Promise<void> {
    const parent = getUserIdPath();
    const path = `${parent}/expenses/${expenseId}`;
    try {
      const ref = doc(db, parent, 'expenses', expenseId);
      const prevSnap = await getDoc(ref);
      await deleteDoc(ref);
      if (prevSnap.exists()) {
        const prev = prevSnap.data() as Expense;
        await DailyStatsService.applyExpenseDelta(prev.branchId, prev.date, -toIntRupiah(prev.amount));
      }
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, path);
    }
  }

  /**
   * Fetch branches from Firestore
   */
  static async getBranches(): Promise<Branch[]> {
    const parent = getUserIdPath();
    const path = `${parent}/branches`;
    try {
      const snapshot = await getDocs(collection(db, parent, 'branches'));
      const branches: Branch[] = [];
      snapshot.forEach((doc) => {
        branches.push(doc.data() as Branch);
      });
      return branches;
    } catch (error) {
      handleFirestoreError(error, OperationType.GET, path);
      return [];
    }
  }

  /**
   * Save a branch to Firestore
   */
  static async saveBranch(branch: Branch): Promise<void> {
    const parent = getUserIdPath();
    const path = `${parent}/branches/${branch.id}`;
    try {
      await setDoc(doc(db, parent, 'branches', branch.id), sanitizeFirestoreData(branch));
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, path);
    }
  }

  /**
   * Fetch settings from Firestore
   */
  static async getSettings(): Promise<SystemSettings | null> {
    const parent = getUserIdPath();
    const path = `${parent}/settings/system`;
    try {
      const docSnap = await getDoc(doc(db, parent, 'settings', 'system'));
      if (docSnap.exists()) {
        return docSnap.data() as SystemSettings;
      }
      return null;
    } catch (error) {
      handleFirestoreError(error, OperationType.GET, path);
      return null;
    }
  }

  /**
   * Save settings to Firestore (strictly stripping inline base64 data URLs)
   */
  static async saveSettings(settings: SystemSettings): Promise<void> {
    const parent = getUserIdPath();
    const path = `${parent}/settings/system`;
    try {
      const cleanSettings = sanitizeSettingsForFirestore(settings);
      await setDoc(doc(db, parent, 'settings', 'system'), cleanSettings);
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, path);
    }
  }

  /**
   * Fetch users from Firestore
   */
  static async getFirestoreUsers(): Promise<User[]> {
    const parent = getUserIdPath();
    const path = `${parent}/users`;
    try {
      const snapshot = await getDocs(collection(db, parent, 'users'));
      const users: User[] = [];
      snapshot.forEach((docSnap) => {
        users.push(sanitizeUserForStorage(docSnap.data() as User));
      });
      return users;
    } catch (error) {
      handleFirestoreError(error, OperationType.GET, path);
      return [];
    }
  }

  /**
   * Save a user to Firestore (strictly stripped of any plaintext password field)
   */
  static async saveFirestoreUser(user: User): Promise<void> {
    const parent = getUserIdPath();
    const path = `${parent}/users/${user.id}`;
    try {
      const cleanUser = sanitizeUserForStorage(user);
      await setDoc(
        doc(db, parent, 'users', user.id),
        {
          ...sanitizeFirestoreData(cleanUser),
          password: deleteField(),
        },
        { merge: true }
      );
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, path);
    }
  }

  /**
   * Delete a user from Firestore
   */
  static async deleteFirestoreUser(userId: string): Promise<void> {
    const parent = getUserIdPath();
    const path = `${parent}/users/${userId}`;
    try {
      await deleteDoc(doc(db, parent, 'users', userId));
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, path);
    }
  }

  /**
   * Fetch all attendance records from Firestore
   */
  static async getAttendanceRecords(branchId?: string): Promise<AttendanceRecord[]> {
    const parent = getUserIdPath();
    const path = `${parent}/attendance`;
    try {
      const colRef = collection(db, parent, 'attendance');
      const q = branchId ? query(colRef, where('branchId', '==', branchId)) : colRef;
      const snapshot = await getDocs(q);
      const records: AttendanceRecord[] = [];
      snapshot.forEach((doc) => {
        records.push(doc.data() as AttendanceRecord);
      });
      // Sort by checkIn descending in memory
      records.sort((a, b) => new Date(b.checkIn).getTime() - new Date(a.checkIn).getTime());
      return records;
    } catch (error) {
      handleFirestoreError(error, OperationType.GET, path);
      return [];
    }
  }

  /**
   * Save an attendance record to Firestore (never persisting inline base64 images)
   */
  static async saveAttendanceRecord(record: AttendanceRecord): Promise<void> {
    const parent = getUserIdPath();
    const path = `${parent}/attendance/${record.id}`;
    try {
      const cleanRecord = sanitizeFirestoreData({
        ...record,
        ...(record.photoUrl !== undefined ? { photoUrl: sanitizeMediaFieldForFirestore(record.photoUrl) } : {}),
        serverRecordedAt: serverTimestamp(),
      });
      await setDoc(doc(db, parent, 'attendance', record.id), cleanRecord);
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, path);
    }
  }

  /**
   * Delete an attendance record from Firestore
   */
  static async deleteAttendanceRecord(attendanceId: string): Promise<void> {
    const parent = getUserIdPath();
    const path = `${parent}/attendance/${attendanceId}`;
    try {
      await deleteDoc(doc(db, parent, 'attendance', attendanceId));
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, path);
    }
  }

  /**
   * Generate complex reporting metrics directly from Firestore collections
   */
  static async fetchReports(): Promise<{
    totalRevenue: number;
    orderCount: number;
    completionRate: number;
    activeQueueCount: number;
    expenseSum: number;
    netProfit: number;
    revenueByCategory: { name: string; value: number }[];
    statusCounts: Record<string, number>;
  }> {
    try {
      const orders = await this.getOrders();
      const expenses = await this.getExpenses();

      const totalRevenue = orders
        .filter(o => o.paymentStatus === 'Lunas' && o.status !== OrderStatus.DIBATALKAN && o.status !== OrderStatus.DIHAPUS)
        .reduce((sum, o) => sum + o.totalAmount, 0);

      const expenseSum = expenses.reduce((sum, e) => sum + e.amount, 0);
      const orderCount = orders.filter(o => o.status !== OrderStatus.DIHAPUS).length;

      const completedOrders = orders.filter(o => o.status === OrderStatus.SELESAI).length;
      const completionRate = orderCount > 0 ? (completedOrders / orderCount) * 100 : 0;

      const activeQueueCount = orders.filter(o => 
        o.status !== OrderStatus.SELESAI && o.status !== OrderStatus.DIBATALKAN && o.status !== OrderStatus.DIHAPUS
      ).length;

      // Status aggregations
      const statusCounts: Record<string, number> = {};
      orders.forEach(o => {
        statusCounts[o.status] = (statusCounts[o.status] || 0) + 1;
      });

      // Simple category breakdown
      const kiloanRev = orders
        .filter(o => o.paymentStatus === 'Lunas' && o.status !== OrderStatus.DIBATALKAN && o.status !== OrderStatus.DIHAPUS)
        .reduce((sum, o) => {
          const kiloanItems = o.items.filter(item => item.serviceName.toLowerCase().includes('kiloan') || item.serviceName.toLowerCase().includes('kg'));
          return sum + kiloanItems.reduce((s, i) => s + i.subtotal, 0);
        }, 0);

      const satuanRev = totalRevenue - kiloanRev;

      return {
        totalRevenue,
        orderCount,
        completionRate,
        activeQueueCount,
        expenseSum,
        netProfit: totalRevenue - expenseSum,
        statusCounts,
        revenueByCategory: [
          { name: 'Kiloan', value: kiloanRev || (totalRevenue * 0.6) },
          { name: 'Satuan', value: satuanRev || (totalRevenue * 0.4) }
        ]
      };
    } catch (error) {
      console.error('Failed to fetch reports:', error);
      return {
        totalRevenue: 0,
        orderCount: 0,
        completionRate: 0,
        activeQueueCount: 0,
        expenseSum: 0,
        netProfit: 0,
        revenueByCategory: [],
        statusCounts: {}
      };
    }
  }

  /**
   * Save a push notification to Firestore (FCM simulates writing a push payload for subscribers)
   */
  static async triggerPushNotification(notif: Omit<PushNotification, "id" | "createdAt" | "isRead">): Promise<void> {
    const parent = getUserIdPath();
    const id = `notif-${Date.now()}`;
    const notification: PushNotification = {
      ...notif,
      id,
      createdAt: new Date().toISOString(),
      isRead: false
    };
    const path = `${parent}/push_notifications/${id}`;
    try {
      await setDoc(doc(db, parent, "push_notifications", id), sanitizeFirestoreData(notification));
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, path);
    }
  }

  /**
   * Fetch all push notifications
   */
  static async getPushNotifications(): Promise<PushNotification[]> {
    const parent = getUserIdPath();
    const path = `${parent}/push_notifications`;
    try {
      const snapshot = await getDocs(collection(db, parent, "push_notifications"));
      const notifs: PushNotification[] = [];
      snapshot.forEach((doc) => {
        notifs.push(doc.data() as PushNotification);
      });
      notifs.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
      return notifs;
    } catch (error) {
      handleFirestoreError(error, OperationType.GET, path);
      return [];
    }
  }

  /**
   * Listen to push notifications in real-time
   */
  static listenPushNotifications(callback: (notifications: PushNotification[]) => void): () => void {
    const parent = getUserIdPath();
    if (!auth.currentUser || parent.endsWith('/default')) {
      console.warn("Firebase Auth transitions or unauthenticated session. Delaying push notification subscription.");
      return () => {};
    }
    
    let unsubscribed = false;
    let fallbackUnsubscribe: (() => void) | null = null;
    
    const primaryQ = query(collection(db, parent, "push_notifications"), orderBy("createdAt", "desc"));
    
    const primaryUnsubscribe = onSnapshot(primaryQ, (snapshot) => {
      if (unsubscribed) return;
      const notifs: PushNotification[] = [];
      snapshot.forEach((doc) => {
        notifs.push(doc.data() as PushNotification);
      });
      callback(notifs);
    }, (error) => {
      if (unsubscribed) return;
      const errCode = (error as any)?.code || '';
      const errMsg = (error?.message || '').toLowerCase();
      if (errMsg.includes('quota') || errMsg.includes('resource-exhausted') || errMsg.includes('exhausted') || errMsg.includes('limit exceeded')) {
        setFirebaseQuotaExceeded();
      }
      if (errCode === 'permission-denied' || errMsg.includes('missing or insufficient permissions')) {
        console.warn("Push notification listener permission denied for path:", `${parent}/push_notifications`);
        return;
      }
      console.warn("Error listening to push notifications with orderBy, falling back to unordered listener:", error);
      
      // Fallback to unordered listener
      try {
        fallbackUnsubscribe = onSnapshot(collection(db, parent, "push_notifications"), (snapshot) => {
          if (unsubscribed) return;
          const notifs: PushNotification[] = [];
          snapshot.forEach((doc) => {
            notifs.push(doc.data() as PushNotification);
          });
          notifs.sort((a, b) => {
            const dateA = a.createdAt ? new Date(a.createdAt).getTime() : 0;
            const dateB = b.createdAt ? new Date(b.createdAt).getTime() : 0;
            return dateB - dateA;
          });
          callback(notifs);
        }, (err2) => {
          console.error("Critical error in fallback push notification listener:", err2);
        });
      } catch (e) {
        console.error("Failed to start fallback push notification listener:", e);
      }
    });

    return () => {
      unsubscribed = true;
      primaryUnsubscribe();
      if (fallbackUnsubscribe) {
        fallbackUnsubscribe();
      }
    };
  }

  /**
   * Mark all notifications as read
   */
  static async markNotificationsAsRead(notifications: PushNotification[]): Promise<void> {
    const parent = getUserIdPath();
    for (const notif of notifications) {
      if (!notif.isRead) {
        const path = `${parent}/push_notifications/${notif.id}`;
        try {
          await updateDoc(doc(db, parent, "push_notifications", notif.id), { isRead: true });
        } catch (error) {
          handleFirestoreError(error, OperationType.WRITE, path);
        }
      }
    }
  }

  /**
   * Fetch perfumes from Firestore (parfume collection)
   */
  static async getPerfumes(): Promise<any[]> {
    const parent = getUserIdPath();
    const path = `${parent}/parfume`;
    try {
      const snapshot = await getDocs(collection(db, parent, 'parfume'));
      const perfumes: any[] = [];
      snapshot.forEach((doc) => {
        perfumes.push(doc.data());
      });
      return perfumes;
    } catch (error) {
      handleFirestoreError(error, OperationType.GET, path);
      return [];
    }
  }

  /**
   * Save a perfume to Firestore (parfume collection)
   */
  static async savePerfume(perfume: { id: string, name: string, description?: string, isActive: boolean }): Promise<void> {
    const parent = getUserIdPath();
    const path = `${parent}/parfume/${perfume.id}`;
    try {
      await setDoc(doc(db, parent, 'parfume', perfume.id), sanitizeFirestoreData(perfume));
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, path);
    }
  }

  /**
   * Delete a perfume from Firestore (parfume collection)
   */
  static async deletePerfume(perfumeId: string): Promise<void> {
    const parent = getUserIdPath();
    const path = `${parent}/parfume/${perfumeId}`;
    try {
      await deleteDoc(doc(db, parent, 'parfume', perfumeId));
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, path);
    }
  }

  /**
   * Fetch templates from Firestore
   */
  static async getTemplates(): Promise<WhatsAppTemplate[]> {
    const parent = getUserIdPath();
    const path = `${parent}/templates`;
    try {
      const snapshot = await getDocs(collection(db, parent, 'templates'));
      const list: WhatsAppTemplate[] = [];
      snapshot.forEach((docSnap) => {
        list.push(docSnap.data() as WhatsAppTemplate);
      });
      return list;
    } catch (error) {
      handleFirestoreError(error, OperationType.GET, path);
      return [];
    }
  }

  /**
   * Save templates to Firestore
   */
  static async saveTemplates(templates: WhatsAppTemplate[]): Promise<void> {
    const parent = getUserIdPath();
    try {
      for (const tmpl of templates) {
        await setDoc(doc(db, parent, 'templates', tmpl.id), sanitizeFirestoreData(tmpl));
      }
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, `${parent}/templates`);
    }
  }

  /**
   * Write an immutable (create-only) audit log record to Firestore
   */
  static async saveAuditLog(entry: AuditLog): Promise<void> {
    const parent = getUserIdPath();
    const path = `${parent}/audit_logs/${entry.id}`;
    try {
      await setDoc(doc(db, parent, 'audit_logs', entry.id), sanitizeFirestoreData(entry));
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, path);
    }
  }

  /**
   * Fetch immutable audit logs (owner-only read)
   */
  static async getAuditLogs(): Promise<AuditLog[]> {
    const parent = getUserIdPath();
    const path = `${parent}/audit_logs`;
    try {
      const snapshot = await getDocs(collection(db, parent, 'audit_logs'));
      const logs: AuditLog[] = [];
      snapshot.forEach((docSnap) => {
        logs.push(docSnap.data() as AuditLog);
      });
      logs.sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime());
      return logs;
    } catch (error) {
      handleFirestoreError(error, OperationType.GET, path);
      return [];
    }
  }
}
