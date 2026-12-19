/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import {
  User,
  Branch,
  Service,
  Customer,
  Order,
  OrderStatus,
  Expense,
  DepositMutation,
  LoyaltyPointMutation,
  AuditLog,
  WhatsAppTemplate,
  SystemSettings,
  SettingsVersion,
  AttendanceRecord,
} from '../types';
import { LaundryService } from '../services/laundryService';
import { db, auth, setFirebaseQuotaExceeded, collection, doc, onSnapshot, waitForAuthReady } from '../lib/firebase';
import { sanitizeUserListForStorage } from '../utils/rbac';
import {
  isBase64DataUrl,
  migrateInlineSettingsMedia,
  sanitizeSettingsForFirestore,
} from '../services/storageService';
import {
  buildTokenTrackingUrl,
  deleteTrackingSnapshot,
  generateTrackingToken,
  isValidTrackingToken,
  publishTrackingSnapshot,
} from '../services/trackingService';

// Let's seed with rich initial data that demonstrates the platform's features instantly.
const INITIAL_USERS: User[] = [
  { id: 'usr-1', name: 'Owner', role: 'owner', email: '', username: 'owner', branchId: 'br-1' }
];

const INITIAL_BRANCHES: Branch[] = [
  { id: 'br-1', name: 'Cabang Utama', address: 'Jl. Utama Laundry No. 1', phone: '081234567890', latitude: -6.273, longitude: 106.726 }
];

const INITIAL_SERVICES: Service[] = [
  { id: 'srv-1', name: 'Cuci Setrika', category: 'kiloan', price: 8000, unit: 'kg', estimateHours: 48, isActive: true, workflowSteps: ['Antri', 'Dicuci', 'Disetrika/Dilipat', 'Dikemas', 'Siap Diambil', 'Selesai'], promiseName: 'Reguler', promiseDurationText: '2 Hari' },
  { id: 'srv-2', name: 'Cuci Setrika', category: 'kiloan', price: 15000, unit: 'kg', estimateHours: 6, isActive: true, workflowSteps: ['Antri', 'Dicuci', 'Disetrika/Dilipat', 'Dikemas', 'Siap Diambil', 'Selesai'], promiseName: 'Express', promiseDurationText: '6 Jam' },
  { id: 'srv-5', name: 'Jas / Tuxedo', category: 'satuan', price: 45000, unit: 'pcs', estimateHours: 72, isActive: true, workflowSteps: ['Antri', 'Dicuci', 'Disetrika/Dilipat', 'Dikemas', 'Siap Diambil', 'Selesai'], promiseName: 'Reguler', promiseDurationText: '3 Hari' },
  { id: 'srv-6', name: 'Bed Cover Large', category: 'satuan', price: 35000, unit: 'pcs', estimateHours: 48, isActive: true, workflowSteps: ['Antri', 'Dicuci', 'Disetrika/Dilipat', 'Dikemas', 'Siap Diambil', 'Selesai'], promiseName: 'Reguler', promiseDurationText: '2 Hari' },
  { id: 'srv-8', name: 'Premium Shoes Wash', category: 'satuan', price: 50000, unit: 'pcs', estimateHours: 96, isActive: true, workflowSteps: ['Antri', 'Dicuci', 'Disetrika/Dilipat', 'Dikemas', 'Siap Diambil', 'Selesai'], promiseName: 'Reguler', promiseDurationText: '4 Hari' }
];

const INITIAL_CUSTOMERS: Customer[] = [];

const INITIAL_ORDERS: Order[] = [];

const INITIAL_EXPENSES: Expense[] = [];

const INITIAL_DEPOSITS: DepositMutation[] = [];

const INITIAL_LOYALTY: LoyaltyPointMutation[] = [];

const INITIAL_AUDIT: AuditLog[] = [];

const INITIAL_TEMPLATES: WhatsAppTemplate[] = [
  {
    id: 'tmpl-1',
    name: 'Nota Layanan Baru',
    category: 'nota_layanan',
    body: `Halo Kak *{{customer_name}}*, terima kasih telah memesan layanan di *Laundry Kita*! 😊
Berikut rincian nota Anda:
📌 No. Nota: *{{invoice_number}}*
🧺 Layanan: *{{services_list}}*
⚖️ Berat / Jumlah: *{{total_quantity}}*
🌸 Pilihan Aroma: *{{perfume}}*
💰 Total Biaya: *{{total_amount}}*
💳 Pembayaran: *{{payment_method}}* ({{payment_status}})
🕒 Estimasi Selesai: *{{estimated_completion}}*

Pantau cucian Kakak secara real-time langsung melalui tautan di bawah ini:
🔗 {{tracking_url}}

Hormat kami,
*Laundry Kita*`
  },
  {
    id: 'tmpl-2',
    name: 'Laundry Siap Diambil',
    category: 'siap_diambil',
    body: `Kabar gembira Kak *{{customer_name}}*! 🎉

Cucian ceria Kakak untuk nota *{{invoice_number}}* telah SELESAI diproses dengan standar kebersihan paripurna kami.
Sudah rapi, wangi, higienis, aroma *{{perfume}}* dan dikemas dengan aman. ✨

Silakan datang mengambilnya di outlet kami:
📍 *{{branch_name}}*
🏢 Alamat: {{branch_address}}
📱 Sisa Tagihan: *{{payment_due}}*

Terima kasih telah mempercayakan laundry Kakak bersama kami!
🔥 *Jangan lupa tunjukkan link tracking atau halaman invoice untuk pengambilan ya!*`
  },
  {
    id: 'tmpl-3',
    name: 'Promo Bulanan Spesial',
    category: 'promo',
    body: `Halo Sahabat Setia *Laundry Kita*! 🌟

Jangan biarkan pakaian kotor menumpuk di musim hujan ini! Dapatkan *Cahback 20% Deposit / Potongan Rp 15.000* untuk laundry satuan khusus bed cover, jas mewah, dan sepatu premium!

💳 Saldo Deposit Anda saat ini: *{{deposit_balance}}*
⭐ Loyalty Coins Anda saat ini: *{{loyalty_points}}* Coins

Pakai kode promo: *BERSIHMANTAP* saat transaksi di kasir kesayangan Kakak!
Promo berlaku hingga akhir bulan ini.`
  }
];

const INITIAL_ATTENDANCE: AttendanceRecord[] = [];

const INITIAL_SETTINGS: SystemSettings = {
  logoUrl: '',
  pointsMultiplier: 10000, // 1 point per 10,000 IDR
  pointsValue: 100, // 1 point = 100 IDR discount
  bluetoothPrinterAddress: 'CC:3F:1D:9B:D2:4E (Thermal POS-58)',
  branchPhone: '0812-3456-7890',
  vercelTrackingUrl: 'https://laughdry-steel.vercel.app',
  accentColor: '#3b82f6', // Default brand blue
  showNotesInReceipt: true,
  showPointsInReceipt: true,
  showBranchPhone: true,
  showEstimatedCompletion: true,
  showCustomerPhoneInReceipt: true,
  showCashierNameInReceipt: true,
  showTermsInReceipt: true,
  showLogoInReceipt: true,
  showHeaderLogoInReceipt: true,
  receiptFontSize: 'medium',
  receiptAlignment: 'center',
  customReceiptHeader: 'LAUGHDRY EXPRESS\nLAUNDRY KILOAN & SATUAN BINTARO',
  customReceiptHeaderLogoImg: '',
  customReceiptFooter: 'TERIMA KASIH ATAS KUNJUNGAN ANDA!\nSIMPAN STRUK INI SEBAGAI PENJAMIN',
  receiptElements: [
    { id: 'outlet_name', label: 'Nama Outlet / Cabang', fontSize: 13, alignment: 'center', isBold: true, isVisible: true, showPrefix: true, isItalic: false, isVisibleInti: true, spacing: 4 },
    { id: 'invoice_number', label: 'Nomor Nota Transaksi', fontSize: 11, alignment: 'left', isBold: false, isVisible: true, showPrefix: true, isItalic: false, isVisibleInti: true, spacing: 4 },
    { id: 'customer_name', label: 'Nama Lengkap Pelanggan', fontSize: 13, alignment: 'left', isBold: true, isVisible: true, showPrefix: true, isItalic: false, isVisibleInti: true, spacing: 4 },
    { id: 'customer_phone', label: 'Nomor HP Pelanggan', fontSize: 9, alignment: 'left', isBold: false, isVisible: true, showPrefix: true, isItalic: false, isVisibleInti: false, spacing: 4 },
    { id: 'order_date', label: 'Tanggal Transaksi', fontSize: 10, alignment: 'left', isBold: false, isVisible: true, showPrefix: true, isItalic: false, isVisibleInti: true, spacing: 4 },
    { id: 'cashier_info', label: 'Informasi Kasir', fontSize: 9, alignment: 'left', isBold: false, isVisible: true, showPrefix: true, isItalic: false, isVisibleInti: false, spacing: 4 },
    { id: 'order_status', label: 'Status Pembayaran', fontSize: 9, alignment: 'left', isBold: false, isVisible: true, showPrefix: true, isItalic: false, isVisibleInti: false, spacing: 4 },
    { id: 'estimated_time', label: 'Estimasi Ambil Cucian', fontSize: 9, alignment: 'left', isBold: false, isVisible: true, showPrefix: true, isItalic: false, isVisibleInti: false, spacing: 4 },
    { id: 'perfume_fragrance', label: 'Aroma Parfum Terpilih', fontSize: 10, alignment: 'left', isBold: false, isVisible: true, showPrefix: true, isItalic: false, isVisibleInti: false, spacing: 4 },
    { id: 'item_list', label: 'Daftar Cucian & Harga', fontSize: 10, alignment: 'left', isBold: false, isVisible: true, showPrefix: true, isItalic: false, isVisibleInti: true, spacing: 4 },
    { id: 'total_charge', label: 'Total Tagihan Biaya', fontSize: 12, alignment: 'right', isBold: true, isVisible: true, showPrefix: true, isItalic: false, isVisibleInti: true, spacing: 4 },
    { id: 'member_points', label: 'Poin Member', fontSize: 10, alignment: 'left', isBold: false, isVisible: true, showPrefix: true, isItalic: false, isVisibleInti: false, spacing: 4 },
    { id: 'footer_terms', label: 'Catatan & Ucapan Terima Kasih', fontSize: 9, alignment: 'center', isBold: false, isVisible: true, showPrefix: true, isItalic: false, isVisibleInti: false, spacing: 4 },
    { id: 'whatsapp_template', label: 'Pesan WA Template / CRM', fontSize: 9, alignment: 'left', isBold: false, isVisible: true, showPrefix: true, isItalic: true, isVisibleInti: false, spacing: 4 }
  ],
  qrisType: 'static',
  qrisMerchantId: 'ID1020304050607',
  qrisStaticQrUrl: ''
};

const INITIAL_SETTINGS_HISTORY: SettingsVersion[] = [
  {
    id: 'ver-1',
    timestamp: '2026-06-01T08:00:00Z',
    description: 'Konfigurasi Awal Default Sektor 9',
    settings: { ...INITIAL_SETTINGS }
  },
  {
    id: 'ver-2',
    timestamp: '2026-06-03T14:20:00Z',
    description: 'Nota Promo Idul Adha (Teks Footer Kustom)',
    settings: {
      ...INITIAL_SETTINGS,
      customReceiptPromo: 'DISKON RAMADHAN 15% - KODE: BERKAH',
      customReceiptFooter: 'KASIH INFO KELUARGA YA KAK!\nSIMPAN SEBAGAI KUPON DI NEXT ORDER'
    }
  }
];

export class LaughDryDatabase {
  private static loadKey<T>(key: string, defaultValue: T): T {
    const data = localStorage.getItem(`laughdry_${key}`);
    return data ? JSON.parse(data) : defaultValue;
  }

  private static saveKey<T>(key: string, value: T): void {
    localStorage.setItem(`laughdry_${key}`, JSON.stringify(value));
  }

  /**
   * [PERF] Lightweight change detection: hanya bandingkan id + updatedAt/createdAt
   * untuk menghindari JSON.stringify seluruh array yang mahal saat data besar.
   */
  private static hasListChanged<T extends { id: string; updatedAt?: string; createdAt?: string }>(
    oldList: T[],
    newList: T[]
  ): boolean {
    if (oldList.length !== newList.length) return true;
    const oldMap = new Map(oldList.map(i => [i.id, i.updatedAt || i.createdAt || '']));
    for (const item of newList) {
      const oldTs = oldMap.get(item.id);
      if (oldTs === undefined || oldTs !== (item.updatedAt || item.createdAt || '')) return true;
    }
    return false;
  }

  private static getEffectiveTenantOwnerUid(): string {
    if (typeof localStorage === 'undefined') return '';
    const sharedDbId = localStorage.getItem('laughdry_shared_database_id')?.trim() || '';
    return sharedDbId || auth.currentUser?.uid || localStorage.getItem('laughdry_firebase_uid') || '';
  }

  private static syncOrderTrackingSnapshot(order: Order): void {
    const ownerUid = this.getEffectiveTenantOwnerUid();
    if (!ownerUid || ownerUid.startsWith('offline_')) return;

    const settings = this.getSettings();
    const branch = this.getBranches().find((b) => b.id === order.branchId);
    const outletName =
      settings.customReceiptHeaderName ||
      (settings.customReceiptHeader ? settings.customReceiptHeader.split('\n')[0] : 'LaughDry');
    const logoCandidate =
      !isBase64DataUrl(settings.customReceiptHeaderLogoImg) && settings.customReceiptHeaderLogoImg
        ? settings.customReceiptHeaderLogoImg
        : !isBase64DataUrl(settings.logoUrl)
        ? settings.logoUrl
        : '';

    publishTrackingSnapshot(ownerUid, order, {
      outletName,
      branchName: branch?.name || 'Cabang Utama',
      branchAddress: branch?.address || '',
      outletPhone: settings.branchPhone || branch?.phone || '',
      logoUrl: logoCandidate,
    }).catch((err) => {
      console.warn(`[saveOrders] Gagal publish tracking snapshot untuk ${order.invoiceNumber}:`, err);
    });
  }

  /**
   * Buat tracking URL aman berbasis token kriptografis (?t=TOKEN) tanpa membocorkan
   * nomor HP pelanggan maupun UID Owner di parameter URL.
   */
  public static getTrackingUrl(phoneOrOrder?: string | Order, invoiceNumber?: string): string {
    const settings = this.getSettings();
    const baseUrl = settings.vercelTrackingUrl?.trim() || '';
    if (!baseUrl) return '';

    let matchedOrder: Order | undefined;
    if (phoneOrOrder && typeof phoneOrOrder === 'object') {
      matchedOrder = phoneOrOrder;
    } else {
      const orders = this.getOrders();
      if (invoiceNumber) {
        matchedOrder = orders.find((o) => o.invoiceNumber === invoiceNumber);
      }
      if (!matchedOrder && typeof phoneOrOrder === 'string' && phoneOrOrder.trim()) {
        const clean = phoneOrOrder.replace(/\D/g, '');
        matchedOrder = orders.find((o) => o.customerPhone && o.customerPhone.replace(/\D/g, '') === clean);
      }
    }

    if (matchedOrder && isValidTrackingToken(matchedOrder.trackingToken)) {
      return buildTokenTrackingUrl(matchedOrder.trackingToken!, baseUrl);
    }

    return baseUrl;
  }

  // Validation layer to verify database integrity during Firebase raw synchronization
  public static isValidUser(u: any): boolean {
    return !!(u && typeof u === 'object' && u.id && u.name && u.role && u.email && u.username && u.branchId);
  }
  public static isValidBranch(b: any): boolean {
    return !!(b && typeof b === 'object' && b.id && b.name && b.address && b.phone);
  }
  public static isValidService(s: any): boolean {
    return !!(s && typeof s === 'object' && s.id && s.name && s.category && typeof s.price === 'number' && s.unit);
  }
  public static isValidCustomer(c: any): boolean {
    return !!(c && typeof c === 'object' && c.id && c.name && c.phone);
  }
  public static isValidOrder(o: any): boolean {
    const hasItems = Array.isArray(o.items) || Array.isArray(o.services);
    return !!(o && typeof o === 'object' && o.id && o.invoiceNumber && o.customerId && o.customerName && hasItems && typeof o.totalAmount === 'number' && o.status);
  }
  public static isValidExpense(e: any): boolean {
    return !!(e && typeof e === 'object' && e.id && e.description && e.category && typeof e.amount === 'number' && e.branchId);
  }
  public static isValidSettings(s: any): boolean {
    return !!(s && typeof s === 'object' && typeof s.pointsMultiplier === 'number' && typeof s.pointsValue === 'number' && s.bluetoothPrinterAddress);
  }
  public static isValidPerfume(p: any): boolean {
    return !!(p && typeof p === 'object' && p.id && p.name && (p.isActive === true || p.isActive === false));
  }
  public static isValidAttendance(a: any): boolean {
    return !!(a && typeof a === 'object' && a.id && a.userId && a.userName && a.branchId && a.checkIn && a.status);
  }

  public static isFirebaseQuotaExceeded(): boolean {
    if (typeof localStorage === 'undefined') return false;
    const quotaTS = localStorage.getItem('laughdry_firebase_quota_exceeded_timestamp');
    if (quotaTS) {
      const elapsed = Date.now() - parseInt(quotaTS, 10);
      if (elapsed < 10800000) { // 3 hours
        return true;
      } else {
        localStorage.removeItem('laughdry_firebase_quota_exceeded_timestamp');
      }
    }
    return false;
  }

  // Firestore Synchronization static helper
  public static async syncFromFirestore(): Promise<void> {
    if (this.isFirebaseQuotaExceeded()) {
      console.log('Firebase quota is currently exceeded, skipping syncFromFirestore.');
      return;
    }
    if (import.meta.env.DEV && localStorage.getItem('laughdry_firebase_disabled') === 'true') {
      console.log('Firebase is disabled (DEV), skipping syncFromFirestore.');
      return;
    }
    const isClient = typeof window !== 'undefined';
    const queryParams = isClient ? new URLSearchParams(window.location.search) : null;
    const TRACKING_HOSTNAME = 'laughdry-steel.vercel.app';
    const currentHostname = isClient ? window.location.hostname : '';

    // Portal pelanggan publik (?t=TOKEN atau domain tracking) HANYA menggunakan /tracking/{token},
    // tidak pernah menyinkronkan koleksi privat orders/customers dari users_db.
    const isCustomerOnlyMode = isClient && (
      currentHostname === TRACKING_HOSTNAME ||
      Boolean(queryParams?.get('t'))
    );

    if (isCustomerOnlyMode && !auth.currentUser) {
      return;
    }

    const uid = auth.currentUser?.uid || localStorage.getItem('laughdry_firebase_uid');
    if (!uid || uid.startsWith('offline_')) {
      console.log('No authenticated user, skipping syncFromFirestore.');
      return;
    }
    if (auth.currentUser?.uid) {
      localStorage.setItem('laughdry_firebase_uid', auth.currentUser.uid);
    }

    const sharedDbId = localStorage.getItem('laughdry_shared_database_id')?.trim() || '';
    const tenantOwnerUid = sharedDbId || uid;
    const activeRole = typeof sessionStorage !== 'undefined' ? sessionStorage.getItem('laughdry_active_role') : null;
    const isLikelyOwner = activeRole !== 'karyawan' && Boolean(auth.currentUser);

    try {
      localStorage.setItem('laughdry_skip_demo_seeds', 'true');

      // 0. Users (Owner & Kasir - always sanitized without plaintext passwords)
      try {
        const firestoreUsers = await LaundryService.getFirestoreUsers();
        const validUsers = sanitizeUserListForStorage(firestoreUsers.filter(u => this.isValidUser(u)));
        if (validUsers.length > 0) {
          this.saveKey('users', validUsers);
        } else {
          const localUsers = sanitizeUserListForStorage(this.getUsers().filter(u => this.isValidUser(u)));
          const finalUsers = localUsers.length > 0 ? localUsers : INITIAL_USERS;
          this.saveKey('users', finalUsers);
          try {
            for (const u of finalUsers) {
              await LaundryService.saveFirestoreUser(u);
            }
          } catch (e) {
            console.warn("Could not save initial users to Firestore:", e);
          }
        }
      } catch (err) {
        console.warn("Failed syncing users step:", err);
      }

      // 1. Branches
      try {
        const firestoreBranches = await LaundryService.getBranches();
        const validBranches = firestoreBranches.filter(b => this.isValidBranch(b));
        if (validBranches.length > 0) {
          this.saveKey('branches', validBranches);
        } else {
          const localBranches = this.getBranches().filter(b => this.isValidBranch(b));
          const finalBranches = localBranches.length > 0 ? localBranches : INITIAL_BRANCHES;
          this.saveKey('branches', finalBranches);
          try {
            for (const b of finalBranches) {
              await LaundryService.saveBranch(b);
            }
          } catch (e) {
            console.warn("Could not save initial branches to Firestore:", e);
          }
        }
      } catch (err) {
        console.warn("Failed syncing branches step:", err);
      }

      // 2. Services
      try {
        const firestoreServices = await LaundryService.getServices();
        const validServices = firestoreServices.filter(s => this.isValidService(s));
        if (validServices.length > 0) {
          this.saveKey('services', validServices);
        } else {
          const localServices = this.getServices().filter(s => this.isValidService(s));
          const finalServices = localServices.length > 0 ? localServices : INITIAL_SERVICES;
          this.saveKey('services', finalServices);
          try {
            for (const s of finalServices) {
              await LaundryService.saveService(s);
            }
          } catch (e) {
            console.warn("Could not save initial services to Firestore:", e);
          }
        }
      } catch (err) {
        console.warn("Failed syncing services step:", err);
      }

      // 3. Customers
      try {
        const customers = await LaundryService.getCustomers();
        const validCustomers = customers.filter(c => this.isValidCustomer(c));
        this.saveKey('customers', validCustomers);
      } catch (err) {
        console.warn("Failed syncing customers step:", err);
      }

      // 4. Orders
      try {
        const orders = await LaundryService.getOrders();
        const validOrders = orders.filter(o => this.isValidOrder(o));
        this.saveKey('orders', validOrders);
      } catch (err) {
        console.warn("Failed syncing orders step:", err);
      }

      // 5. Expenses
      try {
        const expenses = await LaundryService.getExpenses();
        const validExpenses = expenses.filter(e => this.isValidExpense(e));
        this.saveKey('expenses', validExpenses);
      } catch (err) {
        console.warn("Failed syncing expenses step:", err);
      }

      // 6. Settings (never persist raw base64 data URLs to Firestore; auto-migrate legacy ones for owner)
      try {
        const firestoreSettings = await LaundryService.getSettings();
        const localSettings = this.loadKey<SystemSettings | null>('settings', null);

        if (firestoreSettings && this.isValidSettings(firestoreSettings)) {
          let mergedSettings: SystemSettings = { ...INITIAL_SETTINGS, ...firestoreSettings };
          if (isLikelyOwner) {
            const mig = await migrateInlineSettingsMedia(tenantOwnerUid, mergedSettings);
            if (mig.updated) {
              mergedSettings = mig.settings;
              await LaundryService.saveSettings(mergedSettings);
            }
          } else {
            mergedSettings = sanitizeSettingsForFirestore(mergedSettings);
          }
          this.saveKey('settings', mergedSettings);
        } else {
          let finalSettings: SystemSettings = (localSettings && this.isValidSettings(localSettings))
            ? { ...INITIAL_SETTINGS, ...localSettings }
            : { ...INITIAL_SETTINGS };
          if (isLikelyOwner) {
            const mig = await migrateInlineSettingsMedia(tenantOwnerUid, finalSettings);
            finalSettings = sanitizeSettingsForFirestore(mig.settings);
            this.saveKey('settings', finalSettings);
            try {
              await LaundryService.saveSettings(finalSettings);
            } catch (e) {
              console.warn("Could not save initial settings to Firestore:", e);
            }
          } else {
            this.saveKey('settings', sanitizeSettingsForFirestore(finalSettings));
          }
        }
      } catch (err) {
        console.warn("Failed syncing settings step:", err);
      }

      // 7. Attendance
      try {
        const attendance = await LaundryService.getAttendanceRecords();
        const validAttendance = attendance.filter(a => this.isValidAttendance(a));
        this.saveKey('attendance', validAttendance);
      } catch (err) {
        console.warn("Failed syncing attendance step:", err);
      }

      // 8. Perfumes (parfume collection)
      try {
        const firestorePerfumes = await LaundryService.getPerfumes();
        const validPerfumes = firestorePerfumes.filter(p => this.isValidPerfume(p));
        if (validPerfumes.length > 0) {
          this.saveKey('perfumes', validPerfumes);
        } else {
          const localPerfumes = this.getPerfumes().filter(p => this.isValidPerfume(p));
          const finalPerfumes = localPerfumes.length > 0 ? localPerfumes : [
            { id: 'pf-1', name: 'Floral', description: 'Keharuman bunga akasia anggun yang indah', isActive: true, icon: '🌸' },
            { id: 'pf-2', name: 'Fresh', description: 'Wangi relaksasi segar pantai tropis', isActive: true, icon: '🥥' },
            { id: 'pf-3', name: 'Sweet', description: 'Aroma manis kental buah-buahan', isActive: true, icon: '🍓' },
            { id: 'pf-4', name: 'Woody', description: 'Keharuman maskulin alami yang menenangkan', isActive: true, icon: '🪵' }
          ];
          this.saveKey('perfumes', finalPerfumes);
          try {
            for (const p of finalPerfumes) {
              await LaundryService.savePerfume(p);
            }
          } catch (e) {
            console.warn("Could not save initial perfumes to Firestore:", e);
          }
        }
      } catch (err) {
        console.warn("Failed syncing perfumes step:", err);
      }

      // 9. Templates
      try {
        const firestoreTemplates = await LaundryService.getTemplates();
        if (firestoreTemplates.length > 0) {
          this.saveKey('templates', firestoreTemplates);
        } else {
          // If Firestore has no templates, sync the local ones up to Firestore
          const localTemplates = this.getTemplates();
          await LaundryService.saveTemplates(localTemplates);
        }
      } catch (e) {
        console.warn("Failed syncing templates:", e);
      }

      // 10. Audit logs (read by owner)
      if (isLikelyOwner) {
        try {
          const firestoreLogs = await LaundryService.getAuditLogs();
          if (firestoreLogs.length > 0) {
            const localLogs = this.getAuditLogs();
            const map = new Map(localLogs.map((l) => [l.id, l]));
            firestoreLogs.forEach((l) => map.set(l.id, l));
            const merged = Array.from(map.values()).sort(
              (a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime()
            );
            this.saveKey('audit_logs', merged);
          }
        } catch (e) {
          console.warn("Failed syncing audit logs:", e);
        }
      }

      window.dispatchEvent(new CustomEvent('laughdry_db_synced'));
    } catch (e) {
      console.error("Gagal sinkronasi awal Firestore:", e);
    }
  }

  // State elements
  public static getPerfumes(): any[] {
    return this.loadKey('perfumes', [
      { id: 'pf-1', name: 'Floral', description: 'Keharuman melati & kelopak bunga mawar anggun yang indah', isActive: true, icon: '🌸' },
      { id: 'pf-2', name: 'Fresh', description: 'Wangi relaksasi kelapa muda segar pantai tropis', isActive: true, icon: '🥥' },
      { id: 'pf-3', name: 'Sweet', description: 'Aroma manis kental buah stroberi segar kesukaan anak-anak', isActive: true, icon: '🍓' },
      { id: 'pf-4', name: 'Woody', description: 'Keharuman maskulin batang kayu alami yang menenangkan', isActive: true, icon: '🪵' }
    ]);
  }

  public static savePerfumes(data: any[]) {
    const previous = this.getPerfumes();
    this.saveKey('perfumes', data);
    
    // Differential Sync using QueueSync for network recovery
    data.forEach(item => {
      const prevItem = previous.find(p => p.id === item.id);
      if (!prevItem || JSON.stringify(prevItem) !== JSON.stringify(item)) {
        this.queueSync('parfume' as any, 'save', item.id, item);
      }
    });
    previous.forEach(prevItem => {
      const exists = data.some(d => d.id === prevItem.id);
      if (!exists) {
        this.queueSync('parfume' as any, 'delete', prevItem.id, null);
      }
    });
  }

  public static getUsers(): User[] {
    return sanitizeUserListForStorage(this.loadKey('users', INITIAL_USERS));
  }
  public static saveUsers(data: User[]) {
    const cleanData = sanitizeUserListForStorage(data);
    const previous = this.getUsers();
    this.saveKey('users', cleanData);

    // Differential Sync using QueueSync for network recovery
    cleanData.forEach(item => {
      const prevItem = previous.find(p => p.id === item.id);
      if (!prevItem || JSON.stringify(prevItem) !== JSON.stringify(item)) {
        this.queueSync('user', 'save', item.id, item);
      }
    });
    previous.forEach(prevItem => {
      const exists = cleanData.some(d => d.id === prevItem.id);
      if (!exists) {
        this.queueSync('user', 'delete', prevItem.id, null);
      }
    });
  }

  // Save helper that tries to execute Firestore write, or queues it if offline or failed
  public static async queueSync(
    type: 'order' | 'customer' | 'expense' | 'attendance' | 'branch' | 'service' | 'settings' | 'user' | 'parfume',
    action: 'save' | 'delete',
    payloadId: string,
    payload: any
  ): Promise<void> {
    if (import.meta.env.DEV && localStorage.getItem('laughdry_firebase_disabled') === 'true') {
      return;
    }

    // [FIX RACE CONDITION] Tunggu Firebase Auth selesai restore session sebelum cek uid.
    // Tanpa ini, auth.currentUser masih null saat page baru load meskipun user sudah login,
    // menyebabkan semua write di-skip dan data tidak tersimpan ke Firestore.
    await waitForAuthReady();

    // [FIX] Cek auth.currentUser langsung, bukan hanya localStorage
    const uid = auth.currentUser?.uid || localStorage.getItem('laughdry_firebase_uid');
    if (!uid || uid === 'default') {
      const pending = this.getPendingSyncs();
      const filtered = pending.filter(item => !(item.type === type && item.payloadId === payloadId && item.action === action));
      const newItem = {
        id: `sync-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`,
        type,
        action,
        payloadId,
        payload,
        timestamp: Date.now()
      };
      this.saveKey('pending_syncs', [...filtered, newItem]);
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('laughdry_sync_queue_updated'));
      }
      return;
    }
    try {
      if (navigator.onLine) {
        await this.executeSync(type, action, payloadId, payload);
        return; // Synchronized successfully
      }
    } catch (err) {
      console.warn(`Direct write failed for ${type} ${payloadId}, queuing for offline sync...`, err);
    }
    
    const pending = this.getPendingSyncs();
    const filtered = pending.filter(item => !(item.type === type && item.payloadId === payloadId && item.action === action));
    
    const newItem = {
      id: `sync-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`,
      type,
      action,
      payloadId,
      payload,
      timestamp: Date.now()
    };
    
    this.saveKey('pending_syncs', [...filtered, newItem]);
    
    // Fire off custom event for notification or ui update
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('laughdry_sync_queue_updated'));
    }
  }

  private static async executeSync(
    type: string,
    action: 'save' | 'delete',
    payloadId: string,
    payload: any
  ): Promise<void> {
    if (action === 'delete') {
      if (type === 'order') await LaundryService.deleteOrder(payloadId);
      else if (type === 'customer') await LaundryService.deleteCustomer(payloadId);
      else if (type === 'expense') await LaundryService.deleteExpense(payloadId);
      else if (type === 'branch') await LaundryService.deleteBranch(payloadId);
      else if (type === 'service') await LaundryService.deleteService(payloadId);
      else if (type === 'user') await LaundryService.deleteFirestoreUser(payloadId);
      else if (type === 'parfume') await LaundryService.deletePerfume(payloadId);
    } else {
      if (type === 'order') await LaundryService.addOrder(payload);
      else if (type === 'customer') await LaundryService.saveCustomer(payload);
      else if (type === 'expense') await LaundryService.saveExpense(payload);
      else if (type === 'branch') await LaundryService.saveBranch(payload);
      else if (type === 'service') await LaundryService.saveService(payload);
      else if (type === 'attendance') await LaundryService.saveAttendanceRecord(payload);
      else if (type === 'settings') await LaundryService.saveSettings(payload);
      else if (type === 'user') await LaundryService.saveFirestoreUser(payload);
      else if (type === 'parfume') await LaundryService.savePerfume(payload);
    }
  }

  private static isSyncingPending = false;

  public static async processPendingSyncs(): Promise<number> {
    if (import.meta.env.DEV && localStorage.getItem('laughdry_firebase_disabled') === 'true') {
      return 0;
    }
    // [FIX] Cek auth.currentUser langsung agar pending syncs diproses segera setelah login
    const uid = auth.currentUser?.uid || localStorage.getItem('laughdry_firebase_uid');
    if (!uid) {
      return 0;
    }
    if (this.isSyncingPending) return 0;
    const pending = this.getPendingSyncs();
    if (pending.length === 0) return 0;
    
    if (!navigator.onLine) {
      return 0;
    }
    
    this.isSyncingPending = true;
    const remaining: any[] = [];
    let successCount = 0;
    
    for (const item of pending) {
      try {
        await this.executeSync(item.type, item.action, item.payloadId, item.payload);
        successCount++;
      } catch (err: any) {
        console.error(`Failed to sync pending ${item.type} (${item.payloadId})`, err);
        remaining.push(item);

        const errMsg = (err?.message || '').toLowerCase();
        if (errMsg.includes('quota') || errMsg.includes('resource-exhausted') || errMsg.includes('exhausted') || errMsg.includes('limit exceeded')) {
          setFirebaseQuotaExceeded();
          
          // Break immediately and push all remaining unattempted items back into the queue
          const currentIndex = pending.indexOf(item);
          if (currentIndex !== -1) {
            for (let i = currentIndex + 1; i < pending.length; i++) {
              remaining.push(pending[i]);
            }
          }
          break;
        }
      }
    }
    
    this.saveKey('pending_syncs', remaining);
    this.isSyncingPending = false;
    
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('laughdry_sync_queue_updated'));
    }
    
    return successCount;
  }
  
  public static getPendingSyncs(): any[] {
    return this.loadKey('pending_syncs', []);
  }

  public static getBranches(): Branch[] { return this.loadKey('branches', INITIAL_BRANCHES); }
  public static saveBranches(data: Branch[]) { 
    const previous = this.getBranches();
    this.saveKey('branches', data); 
    
    // Differential Sync using QueueSync for network recovery
    data.forEach(item => {
      const prevItem = previous.find(p => p.id === item.id);
      if (!prevItem || JSON.stringify(prevItem) !== JSON.stringify(item)) {
        this.queueSync('branch', 'save', item.id, item);
      }
    });
    previous.forEach(prevItem => {
      const exists = data.some(d => d.id === prevItem.id);
      if (!exists) {
        this.queueSync('branch', 'delete', prevItem.id, null);
      }
    });
  }

  public static getServices(): Service[] { return this.loadKey('services', INITIAL_SERVICES); }
  public static saveServices(data: Service[]) { 
    const previous = this.getServices();
    this.saveKey('services', data); 
    
    // Differential Sync using QueueSync for network recovery
    data.forEach(item => {
      const prevItem = previous.find(p => p.id === item.id);
      if (!prevItem || JSON.stringify(prevItem) !== JSON.stringify(item)) {
        this.queueSync('service', 'save', item.id, item);
      }
    });
    previous.forEach(prevItem => {
      const exists = data.some(d => d.id === prevItem.id);
      if (!exists) {
        this.queueSync('service', 'delete', prevItem.id, null);
      }
    });
  }

  public static getCustomers(): Customer[] { return this.loadKey('customers', INITIAL_CUSTOMERS); }
  public static saveCustomers(data: Customer[]) { 
    const previous = this.getCustomers();
    // Ensure all loyaltyPoints are valid numeric values before saving to Database
    const validatedData = data.map(c => {
      const parsedPoints = Number(c.loyaltyPoints);
      return {
        ...c,
        loyaltyPoints: isNaN(parsedPoints) ? 0 : parsedPoints
      };
    });
    this.saveKey('customers', validatedData); 
    
    // Auto-update phone & name on existing orders if customer info has changed!
    // PERBAIKAN: Memperbarui nomor telepon pelanggan secara global pada semua riwayat transaksi aktif saat admin mengedit data pelanggan di CRM
    let ordersUpdated = false;
    const currentOrders = this.getOrders();
    const updatedOrders = currentOrders.map(order => {
      const matchCustomer = data.find(c => c.id === order.customerId);
      if (matchCustomer) {
        const isTransactionActive = order.status !== OrderStatus.SELESAI && order.status !== OrderStatus.DIBATALKAN && order.status !== OrderStatus.DIHAPUS;
        if (isTransactionActive && order.customerPhone !== matchCustomer.phone) {
          ordersUpdated = true;
          return {
            ...order,
            customerPhone: matchCustomer.phone,
            customerName: matchCustomer.name,
            updatedAt: new Date().toISOString()
          };
        } else if (order.customerName !== matchCustomer.name || order.customerPhone !== matchCustomer.phone) {
          // Tetap lakukan sinkronisasi standar untuk data name/phone non-aktif jika ada perubahan demi konsistensi data
          ordersUpdated = true;
          return {
            ...order,
            customerPhone: matchCustomer.phone,
            customerName: matchCustomer.name,
            updatedAt: new Date().toISOString()
          };
        }
      }
      return order;
    });

    if (ordersUpdated) {
      // Save updated orders so they synchronise automatically to Firestore too!
      this.saveOrders(updatedOrders);
      // Dispatch custom event to notify React components to reload orders list
      window.dispatchEvent(new Event('laughdry_orders_updated'));
    }
    
    // Differential Sync using QueueSync for network recovery
    data.forEach(item => {
      const prevItem = previous.find(p => p.id === item.id);
      if (!prevItem || JSON.stringify(prevItem) !== JSON.stringify(item)) {
        this.queueSync('customer', 'save', item.id, item);
      }
    });
    previous.forEach(prevItem => {
      const exists = data.some(d => d.id === prevItem.id);
      if (!exists) {
        this.queueSync('customer', 'delete', prevItem.id, null);
      }
    });
  }

  public static getOrders(): Order[] { return this.loadKey('orders', INITIAL_ORDERS); }
  public static saveOrders(data: Order[]) { 
    const previous = this.getOrders();
    const normalizedData = data.map((item) =>
      isValidTrackingToken(item.trackingToken)
        ? item
        : { ...item, trackingToken: generateTrackingToken() }
    );
    this.saveKey('orders', normalizedData); 
    
    // Dispatch event so UI components re-render immediately with new local data
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('laughdry_orders_updated'));
    }

    normalizedData.forEach(item => {
      const prevItem = previous.find(p => p.id === item.id);
      if (!prevItem || JSON.stringify(prevItem) !== JSON.stringify(item)) {
        const itemForSync = (item as any).items && !(item as any).services 
          ? { ...item, services: (item as any).items }
          : item;
        this.queueSync('order', 'save', item.id, itemForSync).catch(err => {
          console.warn(`[saveOrders] queueSync gagal untuk order ${item.id}:`, err);
        });
        this.syncOrderTrackingSnapshot(item);
      }
    });
    previous.forEach(prevItem => {
      const exists = normalizedData.some(d => d.id === prevItem.id);
      if (!exists) {
        this.queueSync('order', 'delete', prevItem.id, null).catch(err => {
          console.warn(`[saveOrders] queueSync delete gagal untuk order ${prevItem.id}:`, err);
        });
        if (isValidTrackingToken(prevItem.trackingToken)) {
          deleteTrackingSnapshot(prevItem.trackingToken);
        }
      }
    });
  }

  public static getExpenses(): Expense[] { return this.loadKey('expenses', INITIAL_EXPENSES); }
  public static saveExpenses(data: Expense[]) { 
    const previous = this.getExpenses();
    this.saveKey('expenses', data); 
    
    // Differential Sync using QueueSync for network recovery
    data.forEach(item => {
      const prevItem = previous.find(p => p.id === item.id);
      if (!prevItem || JSON.stringify(prevItem) !== JSON.stringify(item)) {
        this.queueSync('expense', 'save', item.id, item);
      }
    });
    previous.forEach(prevItem => {
      const exists = data.some(d => d.id === prevItem.id);
      if (!exists) {
        this.queueSync('expense', 'delete', prevItem.id, null);
      }
    });
  }

  public static getDeposits(): DepositMutation[] { return this.loadKey('deposits', INITIAL_DEPOSITS); }
  public static saveDeposits(data: DepositMutation[]) { this.saveKey('deposits', data); }

  public static getLoyalty(): LoyaltyPointMutation[] { return this.loadKey('loyalty', INITIAL_LOYALTY); }
  public static saveLoyalty(data: LoyaltyPointMutation[]) { this.saveKey('loyalty', data); }

  public static getAuditLogs(): AuditLog[] { return this.loadKey('audit_logs', INITIAL_AUDIT); }
  public static saveAuditLogs(data: AuditLog[]) { 
    this.saveKey('audit_logs', data); 
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('laughdry_audit_updated', { detail: data }));
      window.dispatchEvent(new CustomEvent('laughdry_data_changed'));
    }
  }

  public static getTemplates(): WhatsAppTemplate[] { return this.loadKey('templates', INITIAL_TEMPLATES); }
  public static saveTemplates(data: WhatsAppTemplate[]) { 
    this.saveKey('templates', data); 
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('laughdry_templates_updated', { detail: data }));
      window.dispatchEvent(new CustomEvent('laughdry_data_changed'));
    }
    // Direct write to Firestore for instant synchronisation across devices
    if (!(import.meta.env.DEV && localStorage.getItem('laughdry_firebase_disabled') === 'true')) {
      const uid = localStorage.getItem('laughdry_firebase_uid') || auth.currentUser?.uid;
      if (uid && uid !== 'default') {
        LaundryService.saveTemplates(data).catch(e => {
          console.error("Gagal menyimpan templates ke Firestore:", e);
        });
      }
    }
  }

  public static getAttendance(): AttendanceRecord[] { 
    const list = this.loadKey<AttendanceRecord[]>('attendance', INITIAL_ATTENDANCE); 
    return list.sort((a, b) => new Date(b.checkIn).getTime() - new Date(a.checkIn).getTime());
  }
  public static saveAttendance(data: AttendanceRecord[]) { 
    const previous = this.getAttendance();
    this.saveKey('attendance', data); 
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('laughdry_attendance_updated', { detail: data }));
      window.dispatchEvent(new CustomEvent('laughdry_data_changed'));
    }
    
    // Differential Sync using QueueSync for network recovery
    data.forEach(item => {
      const prevItem = previous.find(p => p.id === item.id);
      if (!prevItem || JSON.stringify(prevItem) !== JSON.stringify(item)) {
        this.queueSync('attendance', 'save', item.id, item);
      }
    });
  }

  public static getSettings(): SystemSettings {
    const settings = this.loadKey<SystemSettings>('settings', { ...INITIAL_SETTINGS });

    if (settings.logoUrl && settings.logoUrl.includes('unsplash')) {
      settings.logoUrl = '';
    }
    if (settings.customReceiptHeaderLogoImg && settings.customReceiptHeaderLogoImg.includes('unsplash')) {
      settings.customReceiptHeaderLogoImg = '';
    }

    const hasNewEl = settings.receiptElements && settings.receiptElements.some(el => el.id === 'cashier_info');
    if (!settings.receiptElements || settings.receiptElements.length === 0 || !hasNewEl) {
      settings.receiptElements = INITIAL_SETTINGS.receiptElements;
      this.saveKey('settings', settings);
    } else if (settings.receiptElements && !settings.receiptElements.some(el => el.id === 'whatsapp_template')) {
      const waEl = INITIAL_SETTINGS.receiptElements?.find(el => el.id === 'whatsapp_template');
      if (waEl) {
        settings.receiptElements.push(waEl);
        this.saveKey('settings', settings);
      }
    }
    return settings;
  }
  public static saveSettings(data: SystemSettings) {
    const clean = sanitizeSettingsForFirestore(data);
    this.saveKey('settings', clean);
    this.queueSync('settings', 'save', 'system', clean);
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('laughdry_settings_updated', { detail: clean }));
      window.dispatchEvent(new CustomEvent('laughdry_data_changed'));
    }
  }

  public static getSettingsHistory(): SettingsVersion[] {
    return this.loadKey('settings_history', INITIAL_SETTINGS_HISTORY);
  }
  public static saveSettingsHistory(data: SettingsVersion[]) {
    this.saveKey('settings_history', data);
  }

  // Transaction Wrappers
  public static logActivity(userId: string, userName: string, role: string, action: string, details: string) {
    const logs = this.getAuditLogs();
    const newLog: AuditLog = {
      id: `log-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      userId: userId || auth.currentUser?.uid || 'system',
      userName: userName || 'Operator',
      role: role || 'karyawan',
      action,
      details,
      timestamp: new Date().toISOString()
    };
    this.saveAuditLogs([newLog, ...logs]);

    if (!(import.meta.env.DEV && typeof localStorage !== 'undefined' && localStorage.getItem('laughdry_firebase_disabled') === 'true')) {
      if (auth.currentUser && !this.isFirebaseQuotaExceeded()) {
        LaundryService.saveAuditLog(newLog).catch((err) => {
          console.warn('[audit_logs] Gagal menulis audit log ke Firestore:', err);
        });
      }
    }
  }

  // Backup Sim
  public static generateBackupJSONString(): string {
    const backupContents = {
      users: this.getUsers(),
      branches: this.getBranches(),
      services: this.getServices(),
      customers: this.getCustomers(),
      orders: this.getOrders(),
      expenses: this.getExpenses(),
      deposits: this.getDeposits(),
      loyalty: this.getLoyalty(),
      audit_logs: this.getAuditLogs(),
      templates: this.getTemplates(),
      settings: this.getSettings(),
      version: "2026.1",
      timestamp: new Date().toISOString()
    };
    return JSON.stringify(backupContents, null, 2);
  }

  public static restoreBackup(jsonString: string): boolean {
    try {
      const data = JSON.parse(jsonString);
      if (data.users && data.branches && data.services && data.orders) {
        this.saveUsers(data.users);
        this.saveBranches(data.branches);
        this.saveServices(data.services);
        this.saveCustomers(data.customers || []);
        this.saveOrders(data.orders);
        this.saveExpenses(data.expenses || []);
        this.saveDeposits(data.deposits || []);
        this.saveLoyalty(data.loyalty || []);
        this.saveAuditLogs(data.audit_logs || []);
        if (data.templates) this.saveTemplates(data.templates);
        if (data.settings) this.saveSettings(data.settings);
        return true;
      }
      return false;
    } catch {
      return false;
    }
  }

  public static resetToSeed() {
    localStorage.removeItem('laughdry_users');
    localStorage.removeItem('laughdry_branches');
    localStorage.removeItem('laughdry_services');
    localStorage.removeItem('laughdry_customers');
    localStorage.removeItem('laughdry_orders');
    localStorage.removeItem('laughdry_expenses');
    localStorage.removeItem('laughdry_deposits');
    localStorage.removeItem('laughdry_loyalty');
    localStorage.removeItem('laughdry_audit_logs');
    localStorage.removeItem('laughdry_templates');
    localStorage.removeItem('laughdry_settings');
    localStorage.removeItem('laughdry_attendance');
    localStorage.removeItem('laughdry_archived_orders');
    localStorage.removeItem('laughdry_perfumes');
  }

  public static getArchivedOrders(): Order[] {
    return this.loadKey<Order[]>('archived_orders', []);
  }

  public static saveArchivedOrders(orders: Order[]): void {
    this.saveKey('archived_orders', orders);
    this.debouncedDispatch('laughdry_archived_orders_updated');
  }

  public static archiveCompletedOrders(olderThanDays: number = 30): { archivedCount: number; remainingCount: number } {
    const orders = this.getOrders();
    const cutoffDate = new Date();
    cutoffDate.setDate(cutoffDate.getDate() - olderThanDays);
    const cutoffTime = cutoffDate.getTime();

    const toArchive: Order[] = [];
    const toKeep: Order[] = [];

    orders.forEach(o => {
      const isCompletedOrCancelled = o.status === OrderStatus.SELESAI || o.status === OrderStatus.DIBATALKAN || o.status === OrderStatus.DIHAPUS;
      const orderDateStr = o.completedAt || o.updatedAt || o.createdAt;
      const orderTime = new Date(orderDateStr).getTime();

      if (isCompletedOrCancelled && !isNaN(orderTime) && orderTime <= cutoffTime) {
        toArchive.push(o);
      } else {
        toKeep.push(o);
      }
    });

    if (toArchive.length > 0) {
      const existingArchived = this.getArchivedOrders();
      const existingIds = new Set(existingArchived.map(a => a.id));
      const newArchived = [...existingArchived, ...toArchive.filter(a => !existingIds.has(a.id))];
      this.saveArchivedOrders(newArchived);
      this.saveOrders(toKeep);
      this.logActivity('usr-1', 'Owner', 'owner', 'DATA_ARCHIVE', `Mengarsipkan ${toArchive.length} pesanan selesai/batal yang berusia > ${olderThanDays} hari.`);
    }

    return { archivedCount: toArchive.length, remainingCount: toKeep.length };
  }

  public static restoreArchivedOrder(orderId: string): boolean {
    const archived = this.getArchivedOrders();
    const orderIndex = archived.findIndex(o => o.id === orderId);
    if (orderIndex === -1) return false;

    const [orderToRestore] = archived.splice(orderIndex, 1);
    this.saveArchivedOrders(archived);

    const orders = this.getOrders();
    this.saveOrders([orderToRestore, ...orders]);
    this.logActivity('usr-1', 'Owner', 'owner', 'ORDER_RESTORE', `Memulihkan pesanan [${orderToRestore.invoiceNumber}] dari arsip ke daftar aktif.`);
    return true;
  }

  public static cleanOldAuditLogs(olderThanDays: number = 30): number {
    const logs = this.getAuditLogs();
    const cutoffDate = new Date();
    cutoffDate.setDate(cutoffDate.getDate() - olderThanDays);
    const cutoffTime = cutoffDate.getTime();

    const initialCount = logs.length;
    const keptLogs = logs.filter(l => {
      const logTime = new Date(l.timestamp).getTime();
      return isNaN(logTime) || logTime > cutoffTime;
    });

    const deletedCount = initialCount - keptLogs.length;
    if (deletedCount > 0) {
      this.saveAuditLogs(keptLogs);
      this.logActivity('usr-1', 'Owner', 'owner', 'AUDIT_CLEANUP', `Membersihkan ${deletedCount} catatan log aktivitas yang berusia > ${olderThanDays} hari.`);
    }
    return deletedCount;
  }

  public static cleanOldAttendance(olderThanDays: number = 60): number {
    const attendance = this.getAttendance();
    const cutoffDate = new Date();
    cutoffDate.setDate(cutoffDate.getDate() - olderThanDays);
    const cutoffTime = cutoffDate.getTime();

    const initialCount = attendance.length;
    const kept = attendance.filter(a => {
      const attTime = new Date(a.checkIn).getTime();
      return isNaN(attTime) || attTime > cutoffTime;
    });

    const deletedCount = initialCount - kept.length;
    if (deletedCount > 0) {
      this.saveAttendance(kept);
      this.logActivity('usr-1', 'Owner', 'owner', 'ATTENDANCE_CLEANUP', `Membersihkan ${deletedCount} riwayat absensi yang berusia > ${olderThanDays} hari.`);
    }
    return deletedCount;
  }

  public static getStorageMetrics(): {
    activeOrders: number;
    archivedOrders: number;
    customers: number;
    expenses: number;
    auditLogs: number;
    attendance: number;
    storageUsedKb: number;
  } {
    let totalChars = 0;
    try {
      for (let i = 0; i < localStorage.length; i++) {
        const key = localStorage.key(i);
        if (key && (key.startsWith('laughdry_') || key.startsWith('ld_'))) {
          const val = localStorage.getItem(key) || '';
          totalChars += key.length + val.length;
        }
      }
    } catch (e) {}

    return {
      activeOrders: this.getOrders().length,
      archivedOrders: this.getArchivedOrders().length,
      customers: this.getCustomers().length,
      expenses: this.getExpenses().length,
      auditLogs: this.getAuditLogs().length,
      attendance: this.getAttendance().length,
      storageUsedKb: Math.round((totalChars * 2) / 1024)
    };
  }

  public static exportArchivedOrdersJSON(): string {
    const archived = this.getArchivedOrders();
    const exportData = {
      type: "laughdry_archived_orders",
      version: "2026.1",
      exportedAt: new Date().toISOString(),
      count: archived.length,
      orders: archived
    };
    return JSON.stringify(exportData, null, 2);
  }

  public static importArchivedOrdersJSON(
    jsonString: string,
    mode: 'merge' | 'replace' = 'merge'
  ): { success: boolean; importedCount: number; updatedCount: number; totalCount: number; message: string } {
    try {
      if (!jsonString || !jsonString.trim()) {
        return { success: false, importedCount: 0, updatedCount: 0, totalCount: 0, message: "File JSON kosong." };
      }

      let parsed: any;
      try {
        parsed = JSON.parse(jsonString);
      } catch (err: any) {
        return { success: false, importedCount: 0, updatedCount: 0, totalCount: 0, message: "Format file bukan JSON yang valid." };
      }

      let incomingOrders: Order[] = [];
      if (Array.isArray(parsed)) {
        incomingOrders = parsed;
      } else if (parsed && Array.isArray(parsed.orders)) {
        incomingOrders = parsed.orders;
      } else if (parsed && Array.isArray(parsed.archivedOrders)) {
        incomingOrders = parsed.archivedOrders;
      } else {
        return { success: false, importedCount: 0, updatedCount: 0, totalCount: 0, message: "Struktur data JSON tidak mengandung daftar pesanan arsip ('orders' atau array)." };
      }

      const validOrders = incomingOrders.filter(o => o && typeof o === 'object' && (o.id || o.invoiceNumber));

      if (validOrders.length === 0) {
        return { success: false, importedCount: 0, updatedCount: 0, totalCount: 0, message: "Tidak ditemukan data pesanan valid di dalam file JSON." };
      }

      const currentArchived = mode === 'replace' ? [] : [...this.getArchivedOrders()];
      let importedCount = 0;
      let updatedCount = 0;

      validOrders.forEach(incoming => {
        const orderId = incoming.id || `ord-arch-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`;
        const invoiceNumber = incoming.invoiceNumber || `INV-${Date.now().toString().slice(-6)}`;
        
        const normalizedOrder: Order = {
          ...incoming,
          id: orderId,
          invoiceNumber,
          customerName: incoming.customerName || 'Pelanggan Arsip',
          customerPhone: incoming.customerPhone || '',
          branchId: incoming.branchId || 'br-1',
          items: Array.isArray(incoming.items) ? incoming.items : [],
          totalAmount: Number(incoming.totalAmount) || 0,
          paymentMethod: incoming.paymentMethod || 'Cash',
          paymentStatus: incoming.paymentStatus || 'Lunas',
          status: incoming.status || OrderStatus.SELESAI,
          notes: incoming.notes || '',
          createdAt: incoming.createdAt || new Date().toISOString(),
          updatedAt: incoming.updatedAt || new Date().toISOString()
        };

        const existingIdx = currentArchived.findIndex(o => o.id === normalizedOrder.id || o.invoiceNumber === normalizedOrder.invoiceNumber);
        if (existingIdx !== -1) {
          currentArchived[existingIdx] = normalizedOrder;
          updatedCount++;
        } else {
          currentArchived.push(normalizedOrder);
          importedCount++;
        }
      });

      this.saveArchivedOrders(currentArchived);
      this.logActivity(
        'usr-1',
        'Owner',
        'owner',
        'IMPORT_ARCHIVED_ORDERS',
        `Mengimpor backup arsip JSON: ${importedCount} pesanan baru ditambahkan, ${updatedCount} diperbarui. Total arsip: ${currentArchived.length}.`
      );

      return {
        success: true,
        importedCount,
        updatedCount,
        totalCount: currentArchived.length,
        message: `Berhasil mengimpor arsip! ${importedCount} pesanan baru ditambahkan, ${updatedCount} diperbarui (Total sekarang: ${currentArchived.length} pesanan arsip).`
      };
    } catch (err: any) {
      return {
        success: false,
        importedCount: 0,
        updatedCount: 0,
        totalCount: 0,
        message: `Terjadi kendala saat membaca data arsip: ${err.message || err}`
      };
    }
  }

  public static async executeFactoryReset(): Promise<void> {
    // 1. Collect all laughdry keys
    const keysToRemove: string[] = [];
    try {
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (k && (k.startsWith('laughdry_') || k.startsWith('ld_'))) {
          keysToRemove.push(k);
        }
      }
      keysToRemove.forEach(k => localStorage.removeItem(k));
    } catch (e) {}

    // 2. Clear remote Firestore if active
    if (!(import.meta.env.DEV && localStorage.getItem('laughdry_firebase_disabled') === 'true')) {
      try {
        await this.purgeAllDatabaseData();
      } catch (e) {
        console.warn("Factory reset Firestore notice:", e);
      }
    }

    // 3. Reset storage cleanly to baseline (0 orders, 0 customers, 0 expenses)
    this.resetToSeed();
    this.saveKey('users', INITIAL_USERS);
    this.saveKey('branches', INITIAL_BRANCHES);
    this.saveKey('services', INITIAL_SERVICES);
    this.saveKey('customers', []);
    this.saveKey('orders', []);
    this.saveKey('archived_orders', []);
    this.saveKey('expenses', []);
    this.saveKey('deposits', []);
    this.saveKey('loyalty', []);
    this.saveKey('attendance', []);
    this.saveKey('audit_logs', []);
    this.saveKey('templates', INITIAL_TEMPLATES);
    this.saveKey('settings', INITIAL_SETTINGS);

    // 4. Dispatch synchronization events
    this.debouncedDispatch('laughdry_db_synced');
    this.debouncedDispatch('laughdry_orders_updated');
    this.debouncedDispatch('laughdry_archived_orders_updated');
    this.debouncedDispatch('laughdry_data_changed');
  }

  public static async purgeAllDatabaseData(): Promise<void> {
    this.resetToSeed();
    this.saveKey('users', INITIAL_USERS);
    this.saveKey('branches', INITIAL_BRANCHES);
    this.saveKey('services', INITIAL_SERVICES);
    this.saveKey('customers', []);
    this.saveKey('orders', []);
    this.saveKey('expenses', []);
    this.saveKey('deposits', []);
    this.saveKey('loyalty', []);
    this.saveKey('attendance', []);
    this.saveKey('audit_logs', []);
    this.saveKey('settings', INITIAL_SETTINGS);
    if (import.meta.env.DEV && localStorage.getItem('laughdry_firebase_disabled') === 'true') {
      return;
    }
    try {
      localStorage.setItem('laughdry_skip_demo_seeds', 'true');
      
      // 1. Fetch and delete all orders
      const orders = await LaundryService.getOrders();
      for (const o of orders) {
        try { await LaundryService.deleteOrder(o.id); } catch (e) {}
      }
      
      // 2. Fetch and delete all customers
      const customers = await LaundryService.getCustomers();
      for (const c of customers) {
        try { await LaundryService.deleteCustomer(c.id); } catch (e) {}
      }
      
      // 3. Fetch and delete all expenses
      const expenses = await LaundryService.getExpenses();
      for (const e of expenses) {
        try { await LaundryService.deleteExpense(e.id); } catch (err) {}
      }
      
      // 4. Fetch and delete all attendance records
      const attendance = await LaundryService.getAttendanceRecords();
      for (const a of attendance) {
        try { await LaundryService.deleteAttendanceRecord(a.id); } catch (err) {}
      }
      
      // 5. Delete non-primary branches
      const branches = await LaundryService.getBranches();
      for (const b of branches) {
        if (b.id !== 'br-1') {
          try { await LaundryService.deleteBranch(b.id); } catch (e) {}
        }
      }
      
      // 6. Delete custom services
      const services = await LaundryService.getServices();
      const standardServiceIds = ['srv-1', 'srv-2', 'srv-5', 'srv-6', 'srv-8'];
      for (const s of services) {
        if (!standardServiceIds.includes(s.id)) {
          try { await LaundryService.deleteService(s.id); } catch (e) {}
        }
      }

      // 6.5. Delete custom users
      const usersToPurge = await LaundryService.getFirestoreUsers();
      for (const u of usersToPurge) {
        if (u.id !== 'usr-1') {
          try { await LaundryService.deleteFirestoreUser(u.id); } catch (e) {}
        }
      }

      // 7. Clear all local storage
      this.resetToSeed();
      
      // 8. Save clean defaults
      this.saveKey('users', INITIAL_USERS);
      this.saveKey('branches', INITIAL_BRANCHES);
      this.saveKey('services', INITIAL_SERVICES);
      this.saveKey('customers', []);
      this.saveKey('orders', []);
      this.saveKey('expenses', []);
      this.saveKey('deposits', []);
      this.saveKey('loyalty', []);
      this.saveKey('attendance', []);
      this.saveKey('audit_logs', []);
      
      await LaundryService.saveSettings(INITIAL_SETTINGS);
      this.saveKey('settings', INITIAL_SETTINGS);

    } catch (err) {
      console.error("Gagal melakukan pembersihan database:", err);
      throw err;
    }
  }

  private static unsubscribes: (() => void)[] = [];

  private static _dispatchDebounceTimer: ReturnType<typeof setTimeout> | null = null;

  /**
   * [PERF] Debounce event dispatch: gabungkan banyak event yang terjadi bersamaan
   * dalam 1 siklus menjadi 1 dispatch, mengurangi re-render React berlebihan.
   */
  private static debouncedDispatch(eventName: string, delay = 80): void {
    if (typeof window === 'undefined') return;
    window.dispatchEvent(new CustomEvent(eventName));
  }

  private static safeOnSnapshot(query: any, onNext: (snapshot: any) => void, onError: (error: any) => void): () => void {
    if (this.isFirebaseQuotaExceeded()) {
      return () => {};
    }
    try {
      return onSnapshot(query, onNext, (error) => {
        const errMsg = (error?.message || '').toLowerCase();
        if (errMsg.includes('quota') || errMsg.includes('resource-exhausted') || errMsg.includes('exhausted') || errMsg.includes('limit exceeded')) {
          setFirebaseQuotaExceeded();
        }
        onError(error);
      });
    } catch (e: any) {
      onError(e);
      return () => {};
    }
  }

  private static handleRealtimeError(error: any, moduleName: string) {
    console.error(`Realtime listener error - ${moduleName}:`, error);
    const errMsg = (error?.message || '').toLowerCase();
    if (errMsg.includes('quota') || errMsg.includes('resource-exhausted') || errMsg.includes('exhausted') || errMsg.includes('limit exceeded')) {
      setFirebaseQuotaExceeded();
      console.warn(`Stopping all realtime listeners due to Firebase daily quota exhaustion detected in ${moduleName}.`);
      this.stopRealtimeListeners();
      window.dispatchEvent(new CustomEvent('laughdry_data_changed'));
    }
  }

  public static startRealtimeListeners(): void {
    if (this.isFirebaseQuotaExceeded()) {
      console.warn("Firebase quota is currently exceeded, skipping startRealtimeListeners.");
      return;
    }
    if (import.meta.env.DEV && localStorage.getItem('laughdry_firebase_disabled') === 'true') {
      console.log('Firebase is disabled (DEV), skipping startRealtimeListeners.');
      return;
    }
    if (this.unsubscribes.length > 0) {
      return;
    }
    if (!auth.currentUser) {
      return;
    }
    const sharedDbId = localStorage.getItem('laughdry_shared_database_id')?.trim() || '';
    const uid = sharedDbId || auth.currentUser.uid;
    if (!uid || uid.startsWith('offline_')) {
      console.warn("Unauthenticated. Skipping realtime listeners.");
      return;
    }
    const parent = `users_db/${uid}`;

    try {
      // 1. Listen to orders
      const unsubOrders = this.safeOnSnapshot(collection(db, parent, 'orders'), (snapshot) => {
        const list: Order[] = [];
        snapshot.forEach(doc => {
          list.push(doc.data() as Order);
        });
        const mockOrderIds = ['ord-1001', 'ord-1002', 'ord-1003', 'ord-1004', 'ord-1005'];
        const firestoreOrders = list.filter(o => !mockOrderIds.includes(o.id));
        
        // [FIX] Merge Firestore orders dengan local orders yang belum tersync.
        // Jangan replace seluruh list — itu akan menghapus order baru yang disimpan lokal
        // tapi belum sempat ditulis ke Firestore (race condition antara queueSync async
        // dan realtime snapshot yang datang lebih cepat dari write selesai).
        const currentLocal = this.loadKey<Order[]>('orders', []);
        const firestoreIds = new Set(firestoreOrders.map(o => o.id));
        // Simpan order lokal yang belum ada di Firestore (pending write)
        const pendingSyncIds = new Set(
          this.getPendingSyncs()
            .filter(s => s.type === 'order' && s.action === 'save')
            .map(s => s.payloadId)
        );
        const localOnlyOrders = currentLocal.filter(o => 
          !firestoreIds.has(o.id) && !mockOrderIds.includes(o.id)
        );
        // Gabung: Firestore orders (source of truth) + local-only orders (belum tersync)
        const mergedList = [...firestoreOrders, ...localOnlyOrders];
        
        if (this.hasListChanged(currentLocal, mergedList)) {
          this.saveKey('orders', mergedList);
          window.dispatchEvent(new CustomEvent('laughdry_orders_updated'));
          window.dispatchEvent(new CustomEvent('laughdry_data_changed'));
          window.dispatchEvent(new CustomEvent('laughdry_db_synced'));
        }
      }, (error) => {
        this.handleRealtimeError(error, "orders");
      });
      this.unsubscribes.push(unsubOrders);

      // 2. Listen to customers
      const unsubCustomers = this.safeOnSnapshot(collection(db, parent, 'customers'), (snapshot) => {
        const list: Customer[] = [];
        snapshot.forEach(doc => {
          list.push(doc.data() as Customer);
        });
        const mockCustomerIds = ['cust-1', 'cust-2', 'cust-3', 'cust-4', 'cust-5', 'cust-6', 'cust-7'];
        const cleanList = list.filter(c => !mockCustomerIds.includes(c.id));

        const currentLocal = this.loadKey<Customer[]>('customers', []);
        if (this.hasListChanged(currentLocal, cleanList)) {
          this.saveKey('customers', cleanList);
          window.dispatchEvent(new CustomEvent('laughdry_data_changed'));
          window.dispatchEvent(new CustomEvent('laughdry_db_synced'));
        }
      }, (error) => {
        this.handleRealtimeError(error, "customers");
      });
      this.unsubscribes.push(unsubCustomers);

      // 3. Listen to expenses
      const unsubExpenses = this.safeOnSnapshot(collection(db, parent, 'expenses'), (snapshot) => {
        const list: Expense[] = [];
        snapshot.forEach(doc => {
          list.push(doc.data() as Expense);
        });
        const mockExpenseIds = ['exp-1', 'exp-2', 'exp-3', 'exp-4', 'exp-5', 'exp-6', 'exp-7'];
        const cleanList = list.filter(e => !mockExpenseIds.includes(e.id));

        const currentLocal = this.loadKey<Expense[]>('expenses', []);
        if (JSON.stringify(currentLocal) !== JSON.stringify(cleanList)) {
          this.saveKey('expenses', cleanList);
          window.dispatchEvent(new CustomEvent('laughdry_data_changed'));
          window.dispatchEvent(new CustomEvent('laughdry_db_synced'));
        }
      }, (error) => {
        this.handleRealtimeError(error, "expenses");
      });
      this.unsubscribes.push(unsubExpenses);

      // 4. Listen to branches
      const unsubBranches = this.safeOnSnapshot(collection(db, parent, 'branches'), (snapshot) => {
        const list: Branch[] = [];
        snapshot.forEach(doc => {
          list.push(doc.data() as Branch);
        });
        const currentLocal = this.loadKey<Branch[]>('branches', []);
        if (JSON.stringify(currentLocal) !== JSON.stringify(list)) {
          this.saveKey('branches', list);
          window.dispatchEvent(new CustomEvent('laughdry_data_changed'));
          window.dispatchEvent(new CustomEvent('laughdry_db_synced'));
        }
      }, (error) => {
        this.handleRealtimeError(error, "branches");
      });
      this.unsubscribes.push(unsubBranches);

      // 5. Listen to services
      const unsubServices = this.safeOnSnapshot(collection(db, parent, 'services'), (snapshot) => {
        const list: Service[] = [];
        snapshot.forEach(doc => {
          list.push(doc.data() as Service);
        });
        const currentLocal = this.loadKey<Service[]>('services', []);
        if (JSON.stringify(currentLocal) !== JSON.stringify(list)) {
          this.saveKey('services', list);
          window.dispatchEvent(new CustomEvent('laughdry_data_changed'));
          window.dispatchEvent(new CustomEvent('laughdry_db_synced'));
        }
      }, (error) => {
        this.handleRealtimeError(error, "services");
      });
      this.unsubscribes.push(unsubServices);

      // 6. Listen to users (strictly stripped of any legacy password fields)
      const unsubUsers = this.safeOnSnapshot(collection(db, parent, 'users'), (snapshot) => {
        const list: User[] = [];
        snapshot.forEach(docSnap => {
          list.push(docSnap.data() as User);
        });
        const cleanList = sanitizeUserListForStorage(list);
        const currentLocal = this.loadKey<User[]>('users', []);
        if (JSON.stringify(currentLocal) !== JSON.stringify(cleanList)) {
          this.saveKey('users', cleanList);
          window.dispatchEvent(new CustomEvent('laughdry_data_changed'));
          window.dispatchEvent(new CustomEvent('laughdry_db_synced'));
        }
      }, (error) => {
        this.handleRealtimeError(error, "users");
      });
      this.unsubscribes.push(unsubUsers);

      // 7. Listen to attendance
      const unsubAttendance = this.safeOnSnapshot(collection(db, parent, 'attendance'), (snapshot) => {
        const list: AttendanceRecord[] = [];
        snapshot.forEach(doc => {
          list.push(doc.data() as AttendanceRecord);
        });
        // Always sort descending by checkIn date in real-time
        list.sort((a, b) => new Date(b.checkIn).getTime() - new Date(a.checkIn).getTime());
        const currentLocal = this.loadKey<AttendanceRecord[]>('attendance', []);
        if (JSON.stringify(currentLocal) !== JSON.stringify(list)) {
          this.saveKey('attendance', list);
          window.dispatchEvent(new CustomEvent('laughdry_data_changed'));
          window.dispatchEvent(new CustomEvent('laughdry_db_synced'));
        }
      }, (error) => {
        this.handleRealtimeError(error, "attendance");
      });
      this.unsubscribes.push(unsubAttendance);

      // 8. Listen to settings
      const unsubSettings = this.safeOnSnapshot(doc(db, parent, 'settings', 'system'), (snapshot) => {
        if (snapshot.exists()) {
          const s = snapshot.data() as SystemSettings;
          const currentLocal = this.loadKey<SystemSettings | null>('settings', null);
          if (JSON.stringify(currentLocal) !== JSON.stringify(s)) {
            this.saveKey('settings', s);
            window.dispatchEvent(new CustomEvent('laughdry_settings_updated', { detail: s }));
            window.dispatchEvent(new CustomEvent('laughdry_data_changed'));
            window.dispatchEvent(new CustomEvent('laughdry_db_synced'));
          }
        }
      }, (error) => {
        this.handleRealtimeError(error, "settings");
      });
      this.unsubscribes.push(unsubSettings);

      // 9. Listen to perfumes (parfume collection)
      const unsubPerfumes = this.safeOnSnapshot(collection(db, parent, 'parfume'), (snapshot) => {
        const list: any[] = [];
        snapshot.forEach(doc => {
          list.push(doc.data());
        });
        const currentLocal = this.loadKey<any[]>('perfumes', []);
        if (JSON.stringify(currentLocal) !== JSON.stringify(list)) {
          this.saveKey('perfumes', list);
          window.dispatchEvent(new CustomEvent('laughdry_perfumes_updated'));
          window.dispatchEvent(new CustomEvent('laughdry_data_changed'));
          window.dispatchEvent(new CustomEvent('laughdry_db_synced'));
        }
      }, (error) => {
        this.handleRealtimeError(error, "perfumes");
      });
      this.unsubscribes.push(unsubPerfumes);

      // 10. Listen to templates
      const unsubTemplates = this.safeOnSnapshot(collection(db, parent, 'templates'), (snapshot) => {
        const list: WhatsAppTemplate[] = [];
        snapshot.forEach(doc => {
          list.push(doc.data() as WhatsAppTemplate);
        });
        const currentLocal = this.loadKey<WhatsAppTemplate[]>('templates', []);
        if (list.length > 0 && JSON.stringify(currentLocal) !== JSON.stringify(list)) {
          this.saveKey('templates', list);
          window.dispatchEvent(new CustomEvent('laughdry_templates_updated'));
          window.dispatchEvent(new CustomEvent('laughdry_data_changed'));
          window.dispatchEvent(new CustomEvent('laughdry_db_synced'));
        }
      }, (error) => {
        this.handleRealtimeError(error, "templates");
      });
      this.unsubscribes.push(unsubTemplates);

    } catch (e) {
      console.error("Error starting realtime listeners:", e);
    }
  }

  public static stopRealtimeListeners(): void {
    this.unsubscribes.forEach(unsub => {
      try {
        unsub();
      } catch (e) {}
    });
    this.unsubscribes = [];
  }
}
