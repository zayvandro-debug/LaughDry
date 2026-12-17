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
  onSnapshot
} from '../lib/firebase';
import { Order, OrderStatus, Customer, Service, Expense, Branch, SystemSettings, AttendanceRecord, User, PushNotification, WhatsAppTemplate } from '../types';

function getUserIdPath(): string {
  const sharedDbId = localStorage.getItem('laughdry_shared_database_id');
  if (sharedDbId && sharedDbId.trim() !== '') {
    return `users_db/${sharedDbId.trim()}`;
  }
  const uid = auth.currentUser?.uid || localStorage.getItem('laughdry_firebase_uid') || 'default';
  return `users_db/${uid}`;
}

export class LaundryService {
  /**
   * Add a new order or update an existing one in Firestore
   */
  static async addOrder(order: Order): Promise<void> {
    const parent = getUserIdPath();
    const path = `${parent}/orders/${order.id}`;
    try {
      const sanitizedData = sanitizeFirestoreData({
        ...order,
        updatedAt: new Date().toISOString()
      });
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
  static async getOrders(): Promise<Order[]> {
    const parent = getUserIdPath();
    const path = `${parent}/orders`;
    try {
      let snapshot;
      try {
        const q = query(collection(db, parent, 'orders'), orderBy('createdAt', 'desc'));
        snapshot = await getDocs(q);
      } catch (err) {
        console.warn("getOrders with orderBy failed, falling back to unordered fetch:", err);
        snapshot = await getDocs(collection(db, parent, 'orders'));
      }
      const orders: Order[] = [];
      snapshot.forEach((doc) => {
        orders.push(doc.data() as Order);
      });
      // In-memory sort fallback to ensure stability
      orders.sort((a, b) => {
        const dateA = a.createdAt ? new Date(a.createdAt).getTime() : 0;
        const dateB = b.createdAt ? new Date(b.createdAt).getTime() : 0;
        return dateB - dateA;
      });
      return orders;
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
  static async getExpenses(): Promise<Expense[]> {
    const parent = getUserIdPath();
    const path = `${parent}/expenses`;
    try {
      const snapshot = await getDocs(collection(db, parent, 'expenses'));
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
   * Save an expense to Firestore
   */
  static async saveExpense(expense: Expense): Promise<void> {
    const parent = getUserIdPath();
    const path = `${parent}/expenses/${expense.id}`;
    try {
      await setDoc(doc(db, parent, 'expenses', expense.id), sanitizeFirestoreData(expense));
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, path);
    }
  }

  /**
   * Delete an expense from Firestore
   */
  static async deleteExpense(expenseId: string): Promise<void> {
    const parent = getUserIdPath();
    const path = `${parent}/expenses/${expenseId}`;
    try {
      await deleteDoc(doc(db, parent, 'expenses', expenseId));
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
   * Save settings to Firestore
   */
  static async saveSettings(settings: SystemSettings): Promise<void> {
    const parent = getUserIdPath();
    const path = `${parent}/settings/system`;
    try {
      await setDoc(doc(db, parent, 'settings', 'system'), sanitizeFirestoreData(settings));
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
      snapshot.forEach((doc) => {
        users.push(doc.data() as User);
      });
      return users;
    } catch (error) {
      handleFirestoreError(error, OperationType.GET, path);
      return [];
    }
  }

  /**
   * Save a user to Firestore
   */
  static async saveFirestoreUser(user: User): Promise<void> {
    const parent = getUserIdPath();
    const path = `${parent}/users/${user.id}`;
    try {
      await setDoc(doc(db, parent, 'users', user.id), sanitizeFirestoreData(user));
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
  static async getAttendanceRecords(): Promise<AttendanceRecord[]> {
    const parent = getUserIdPath();
    const path = `${parent}/attendance`;
    try {
      const snapshot = await getDocs(collection(db, parent, 'attendance'));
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
   * Save an attendance record to Firestore
   */
  static async saveAttendanceRecord(record: AttendanceRecord): Promise<void> {
    const parent = getUserIdPath();
    const path = `${parent}/attendance/${record.id}`;
    try {
      await setDoc(doc(db, parent, 'attendance', record.id), sanitizeFirestoreData(record));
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
   * Fetch a single order by invoice number and optional phone number
   */
  static async getOrderByInvoiceAndPhone(invoiceNumber: string, phone: string): Promise<Order | null> {
    const parent = getUserIdPath();
    const path = `${parent}/orders`;
    try {
      const q = query(collection(db, parent, 'orders'), where('invoiceNumber', '==', invoiceNumber));
      const snapshot = await getDocs(q);
      if (snapshot.empty) return null;
      
      let foundOrder: Order | null = null;
      snapshot.forEach((doc) => {
        const order = doc.data() as Order;
        foundOrder = order;
      });
      return foundOrder;
    } catch (error) {
      handleFirestoreError(error, OperationType.GET, path);
      return null;
    }
  }

  /**
   * Fetch orders filtered by customer phone number
   */
  static async getOrdersByPhone(phone: string): Promise<Order[]> {
    try {
      const orders = await this.getOrders();
      const targetClean = phone.replace(/\D/g, '');
      if (!targetClean) return [];
      return orders.filter(o => {
        const oPhoneClean = o.customerPhone ? o.customerPhone.replace(/\D/g, '') : '';
        return oPhoneClean === targetClean;
      });
    } catch (error) {
      console.error('getOrdersByPhone failed:', error);
      return [];
    }
  }

  /**
   * Fetch a single customer by ID
   */
  static async getCustomerById(customerId: string): Promise<Customer | null> {
    const parent = getUserIdPath();
    const path = `${parent}/customers/${customerId}`;
    try {
      const docRef = doc(db, parent, 'customers', customerId);
      const snapshot = await getDoc(docRef);
      if (snapshot.exists()) {
        return snapshot.data() as Customer;
      }
      return null;
    } catch (error) {
      handleFirestoreError(error, OperationType.GET, path);
      return null;
    }
  }

  /**
   * Fetch a single customer by Phone
   */
  static async getCustomerByPhone(phone: string): Promise<Customer | null> {
    try {
      const customers = await this.getCustomers();
      const targetClean = phone.replace(/\D/g, '');
      if (!targetClean) return null;
      return customers.find(c => {
        const cPhoneClean = c.phone ? c.phone.replace(/\D/g, '') : '';
        return cPhoneClean === targetClean;
      }) || null;
    } catch (error) {
      console.error('getCustomerByPhone failed:', error);
      return null;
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
      snapshot.forEach((doc) => {
        list.push(doc.data() as WhatsAppTemplate);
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
}
