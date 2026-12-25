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
  PaymentRecord,
} from '../types';
import { LaundryService } from '../services/laundryService';
import { FinancialLedgerService } from '../services/financialLedgerService';
import { ArchiveService, ArchivedOrder } from '../services/archiveService';
import { SyncMonitorService, isQuotaErrorMessage } from '../services/syncMonitorService';
import {
  mergeActiveWindowOrders,
  mergeRecordsByUpdatedAt,
  safeTimestampMs,
} from '../domain/syncMerge';
import { buildLegacyBackfillPayments, CURRENT_SCHEMA_VERSION, migrateOrderToV2 } from '../domain/migration';
import { toIntRupiah } from '../domain/pricing';
import {
  db,
  auth,
  setFirebaseQuotaExceeded,
  collection,
  doc,
  onSnapshot,
  query,
  where,
  orderBy,
  limit,
  waitForAuthReady,
  type QueryDocumentSnapshot,
} from '../lib/firebase';
import { sanitizeUserListForStorage } from '../utils/rbac';
import {
  isBase64DataUrl,
  migrateInlineSettingsMedia,
  sanitizeSettingsForFirestore,
} from '../services/storageService';
import {
  buildInvoiceTrackingUrl,
  buildTokenTrackingUrl,
  deleteTrackingSnapshot,
  generateTrackingToken,
  isValidTrackingToken,
  normalizePhoneForTracking,
  publishPhoneTrackingHistory,
  publishTrackingSnapshot,
  sanitizeTrackingInvoiceId,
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
🏷️ Diskon: {{discount_info}}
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
  schemaVersion: CURRENT_SCHEMA_VERSION,
  timezone: 'Asia/Jakarta',
  logoUrl: '',
  pointsMultiplier: 10000, // 1 point per 10,000 IDR
  pointsValue: 100, // 1 point = 100 IDR discount
  loyaltyStampsPerFreeWash: 10,
  loyaltyFreeKg: 3,
  carrierBagDiscountPercent: 5,
  minKiloanBillingKg: 3,
  bluetoothPrinterAddress: 'CC:3F:1D:9B:D2:4E (Thermal POS-58)',
  paperSize: 58,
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
    { id: 'discount_info', label: 'Informasi Diskon', fontSize: 10, alignment: 'left', isBold: false, isVisible: true, showPrefix: true, isItalic: false, isVisibleInti: true, spacing: 4 },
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

const IN_MEMORY_COLLECTION_KEYS = new Set<string>([
  'orders',
  'customers',
  'expenses',
  'attendance',
  'audit_logs',
  'archived_orders',
]);

export class LaughDryDatabase {
  // In-memory store backed by Firestore persistentLocalCache (never mirrors full collections into localStorage)
  private static memoryStore = new Map<string, any>();
  private static completedCursor: QueryDocumentSnapshot | null = null;
  private static completedHasMore = true;
  private static completedLoading = false;
  private static archivedCursor: QueryDocumentSnapshot | null = null;
  private static archivedHasMore = true;
  private static archivedLoading = false;

  private static loadKey<T>(key: string, defaultValue: T): T {
    if (IN_MEMORY_COLLECTION_KEYS.has(key)) {
      if (this.memoryStore.has(key)) {
        return this.memoryStore.get(key) as T;
      }
      // One-time read from legacy localStorage key if present before cleanup
      if (typeof localStorage !== 'undefined') {
        const legacyRaw = localStorage.getItem(`laughdry_${key}`);
        if (legacyRaw) {
          try {
            const parsed = JSON.parse(legacyRaw);
            this.memoryStore.set(key, parsed);
            return parsed as T;
          } catch {
            // ignore corrupted legacy entry
          }
        }
      }
      return defaultValue;
    }
    if (typeof localStorage === 'undefined') return defaultValue;
    const data = localStorage.getItem(`laughdry_${key}`);
    return data ? JSON.parse(data) : defaultValue;
  }

  private static saveKey<T>(key: string, value: T): void {
    if (IN_MEMORY_COLLECTION_KEYS.has(key)) {
      this.memoryStore.set(key, value);
      return;
    }
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(`laughdry_${key}`, JSON.stringify(value));
  }

  private static clearLegacyCollectionLocalStorage(): void {
    if (typeof localStorage === 'undefined') return;
    IN_MEMORY_COLLECTION_KEYS.forEach((key) => {
      try {
        localStorage.removeItem(`laughdry_${key}`);
      } catch {
        // ignore
      }
    });
  }

  private static getPendingIdsForType(type: string): {
    saveIds: Set<string>;
    deleteIds: Set<string>;
  } {
    const saveIds = new Set<string>();
    const deleteIds = new Set<string>();
    for (const p of this.getPendingSyncs()) {
      if (p.type !== type || !p.payloadId) continue;
      if (p.action === 'delete') {
        // Ignore legacy/accidental order deletes that were not explicitly triggered by deleteOrdersByIds
        if (type === 'order' && !p.explicitDelete) continue;
        deleteIds.add(p.payloadId);
      } else {
        saveIds.add(p.payloadId);
      }
    }
    return { saveIds, deleteIds };
  }

  public static getCompletedPaginationState(): { hasMore: boolean; isLoading: boolean } {
    return { hasMore: this.completedHasMore, isLoading: this.completedLoading };
  }

  public static getArchivedPaginationState(): { hasMore: boolean; isLoading: boolean } {
    return { hasMore: this.archivedHasMore, isLoading: this.archivedLoading };
  }

  private static isAuthoritativeCashierSession(): boolean {
    const authEmail = auth.currentUser?.email?.toLowerCase().trim() || '';
    if (authEmail.endsWith('@staff.laughdry.app')) return true;
    if (typeof sessionStorage === 'undefined') return false;
    const sessionRole = sessionStorage.getItem('laughdry_session_role');
    if (sessionRole === 'owner') return false;
    if (sessionRole === 'karyawan') return true;
    return sessionStorage.getItem('laughdry_active_role') === 'karyawan';
  }

  private static resolveActivePermissions(): string[] {
    if (typeof sessionStorage !== 'undefined') {
      const raw = sessionStorage.getItem('laughdry_active_permissions');
      if (raw) {
        try {
          const parsed = JSON.parse(raw);
          if (Array.isArray(parsed)) return parsed.map(String);
        } catch {
          // ignore malformed sessionStorage value
        }
      }
    }
    const users = this.loadKey<User[]>('users', []);
    const matched = users.find((u) => u.authUid && u.authUid === auth.currentUser?.uid);
    return Array.isArray(matched?.permissions) ? matched!.permissions : [];
  }

  private static hasCrossBranchAccess(): boolean {
    if (!this.isAuthoritativeCashierSession()) return true;
    if (typeof sessionStorage !== 'undefined' && sessionStorage.getItem('laughdry_active_cross_branch') === 'true') {
      return true;
    }
    const perms = this.resolveActivePermissions();
    if (perms.includes('cross_branch') || perms.includes('all')) return true;
    const users = this.loadKey<User[]>('users', []);
    const matched = users.find((u) => u.authUid && u.authUid === auth.currentUser?.uid);
    return Boolean(matched?.allowCrossBranch || matched?.permissions?.includes('cross_branch') || matched?.permissions?.includes('all'));
  }

  private static hasActivePermission(perm: string): boolean {
    if (!this.isAuthoritativeCashierSession()) return true;
    const perms = this.resolveActivePermissions();
    return perms.includes('all') || perms.includes(perm);
  }

  private static resolveActiveBranchScope(): string | undefined {
    if (!this.isAuthoritativeCashierSession()) return undefined;
    if (this.hasCrossBranchAccess()) return undefined;
    const savedBranchId = typeof sessionStorage !== 'undefined'
      ? sessionStorage.getItem('laughdry_active_branch_id')?.trim()
      : '';
    if (savedBranchId) return savedBranchId;
    const users = this.loadKey<User[]>('users', []);
    const matched = users.find((u) => u.authUid && u.authUid === auth.currentUser?.uid);
    return matched?.branchId?.trim() || undefined;
  }

  private static isBranchScopeMissingForCashier(branchScope?: string): boolean {
    return this.isAuthoritativeCashierSession() && !this.hasCrossBranchAccess() && !branchScope;
  }

  public static async loadMoreCompletedOrders(pageSize: number = 50): Promise<{
    loadedCount: number;
    hasMore: boolean;
  }> {
    if (this.completedLoading || !this.completedHasMore || this.isFirebaseQuotaExceeded()) {
      return { loadedCount: 0, hasMore: this.completedHasMore };
    }
    const branchId = this.resolveActiveBranchScope();
    if (this.isBranchScopeMissingForCashier(branchId)) {
      return { loadedCount: 0, hasMore: false };
    }
    this.completedLoading = true;
    try {
      const page = await LaundryService.getCompletedOrdersPage({
        branchId,
        pageSize,
        cursor: this.completedCursor,
      });
      this.completedCursor = page.lastDoc;
      this.completedHasMore = page.hasMore;

      if (page.orders.length > 0) {
        const current = this.getOrders();
        const { saveIds, deleteIds } = this.getPendingIdsForType('order');
        const migrated = page.orders.map((o) => migrateOrderToV2(o)).filter((o) => this.isValidOrder(o));
        const merged = mergeRecordsByUpdatedAt(migrated, current, saveIds, deleteIds);
        merged.sort((a, b) => safeTimestampMs(b.createdAt || b.updatedAt) - safeTimestampMs(a.createdAt || a.updatedAt));
        this.saveKey('orders', merged);
        if (typeof window !== 'undefined') {
          window.dispatchEvent(new CustomEvent('laughdry_orders_updated'));
          window.dispatchEvent(new CustomEvent('laughdry_data_changed'));
        }
      }
      return { loadedCount: page.orders.length, hasMore: page.hasMore };
    } finally {
      this.completedLoading = false;
    }
  }

  public static async loadAllCompletedOrders(maxPages: number = 15, pageSize: number = 200): Promise<{
    loadedCount: number;
    hasMore: boolean;
  }> {
    let totalLoaded = 0;
    let hasMore = this.completedHasMore;
    for (let i = 0; i < maxPages && hasMore; i++) {
      const res = await this.loadMoreCompletedOrders(pageSize);
      totalLoaded += res.loadedCount;
      hasMore = res.hasMore;
      if (res.loadedCount === 0) break;
    }
    return { loadedCount: totalLoaded, hasMore };
  }

  public static async loadCompletedOrders(maxLimit: number = 500): Promise<Order[]> {
    if (this.isFirebaseQuotaExceeded()) {
      return this.getOrders().filter(
        (o) => o.status === OrderStatus.SELESAI || o.status === OrderStatus.DIBATALKAN
      );
    }
    const branchId = this.resolveActiveBranchScope();
    if (this.isBranchScopeMissingForCashier(branchId)) {
      return [];
    }
    try {
      const completedRemote = await LaundryService.getCompletedOrders(branchId, maxLimit);
      const validCompleted = completedRemote
        .map((o) => migrateOrderToV2(o))
        .filter((o) => this.isValidOrder(o));
      if (validCompleted.length > 0) {
        const current = this.getOrders();
        const { saveIds, deleteIds } = this.getPendingIdsForType('order');
        const merged = mergeRecordsByUpdatedAt(validCompleted, current, saveIds, deleteIds);
        merged.sort((a, b) => safeTimestampMs(b.createdAt || b.updatedAt) - safeTimestampMs(a.createdAt || a.updatedAt));
        if (this.hasListChanged(current, merged)) {
          this.saveKey('orders', merged);
          if (typeof window !== 'undefined') {
            window.dispatchEvent(new CustomEvent('laughdry_orders_updated'));
            window.dispatchEvent(new CustomEvent('laughdry_data_changed'));
          }
        }
      }
      return validCompleted;
    } catch (err) {
      SyncMonitorService.recordError('sync.completedOrders', err);
      return this.getOrders().filter(
        (o) => o.status === OrderStatus.SELESAI || o.status === OrderStatus.DIBATALKAN
      );
    }
  }

  public static async loadDeletedOrders(maxLimit: number = 200): Promise<Order[]> {
    if (this.isFirebaseQuotaExceeded()) {
      return this.getOrders().filter((o) => o.status === OrderStatus.DIHAPUS);
    }
    const branchId = this.resolveActiveBranchScope();
    if (this.isBranchScopeMissingForCashier(branchId)) {
      return [];
    }
    try {
      const deletedRemote = await LaundryService.getDeletedOrders(branchId, maxLimit);
      const validDeleted = deletedRemote
        .map((o) => migrateOrderToV2(o))
        .filter((o) => this.isValidOrder(o));
      if (validDeleted.length > 0) {
        const current = this.getOrders();
        const { saveIds, deleteIds } = this.getPendingIdsForType('order');
        const merged = mergeRecordsByUpdatedAt(validDeleted, current, saveIds, deleteIds);
        merged.sort((a, b) => safeTimestampMs(b.createdAt || b.updatedAt) - safeTimestampMs(a.createdAt || a.updatedAt));
        if (this.hasListChanged(current, merged)) {
          this.saveKey('orders', merged);
          if (typeof window !== 'undefined') {
            window.dispatchEvent(new CustomEvent('laughdry_orders_updated'));
            window.dispatchEvent(new CustomEvent('laughdry_data_changed'));
          }
        }
      }
      return validDeleted;
    } catch (err) {
      SyncMonitorService.recordError('sync.deletedOrders', err);
      return this.getOrders().filter((o) => o.status === OrderStatus.DIHAPUS);
    }
  }

  public static async loadArchivedOrdersPage(reset: boolean = false, pageSize: number = 50): Promise<{
    loadedCount: number;
    hasMore: boolean;
  }> {
    if (this.archivedLoading || this.isFirebaseQuotaExceeded()) {
      return { loadedCount: 0, hasMore: this.archivedHasMore };
    }
    if (reset) {
      this.archivedCursor = null;
      this.archivedHasMore = true;
    } else if (!this.archivedHasMore) {
      return { loadedCount: 0, hasMore: false };
    }
    const branchId = this.resolveActiveBranchScope();
    if (this.isBranchScopeMissingForCashier(branchId)) {
      return { loadedCount: 0, hasMore: false };
    }
    this.archivedLoading = true;
    try {
      const page = await ArchiveService.getArchivedOrdersPage({
        branchId,
        pageSize,
        cursor: this.archivedCursor,
      });
      this.archivedCursor = page.lastDoc;
      this.archivedHasMore = page.hasMore;
      const existing = reset ? [] : this.getArchivedOrders();
      const merged = mergeRecordsByUpdatedAt(page.orders as Order[], existing);
      merged.sort((a, b) =>
        safeTimestampMs((b as ArchivedOrder).archivedAt || b.updatedAt || b.createdAt) -
        safeTimestampMs((a as ArchivedOrder).archivedAt || a.updatedAt || a.createdAt)
      );
      this.saveKey('archived_orders', merged);
      this.debouncedDispatch('laughdry_archived_orders_updated');
      return { loadedCount: page.orders.length, hasMore: page.hasMore };
    } finally {
      this.archivedLoading = false;
    }
  }

  /**
   * [PERF] Lightweight change detection: bandingkan id + updatedAt/createdAt + status/completedAt/paymentStatus
   * agar perubahan status tanpa pembaruan updatedAt tetap memicu refresh UI.
   */
  private static hasListChanged<T extends { id: string; updatedAt?: string; createdAt?: string; status?: string; completedAt?: string; paymentStatus?: string; deletedAt?: string }>(
    oldList: T[],
    newList: T[]
  ): boolean {
    if (oldList.length !== newList.length) return true;
    const signature = (i: T) =>
      `${i.updatedAt || i.createdAt || ''}|${i.status || ''}|${i.completedAt || ''}|${i.paymentStatus || ''}|${i.deletedAt || ''}`;
    const oldMap = new Map(oldList.map(i => [i.id, signature(i)]));
    for (const item of newList) {
      const oldSig = oldMap.get(item.id);
      if (oldSig === undefined || oldSig !== signature(item)) return true;
    }
    return false;
  }

  private static getEffectiveTenantOwnerUid(): string {
    if (typeof localStorage === 'undefined') return '';
    const sharedDbId = localStorage.getItem('laughdry_shared_database_id')?.trim() || '';
    return sharedDbId || auth.currentUser?.uid || localStorage.getItem('laughdry_firebase_uid') || '';
  }

  public static syncOrderTrackingSnapshot(order: Order): void {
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

    const normPhone = normalizePhoneForTracking(order.customerPhone);
    const customers = this.getCustomers();
    const matchedCustomer = customers.find(
      (c) => (order.customerId && c.id === order.customerId) || (normPhone && normalizePhoneForTracking(c.phone) === normPhone)
    );
    const loyaltyPoints = Math.max(0, Math.floor(Number(matchedCustomer?.loyaltyPoints) || 0));
    const loyaltyStampsPerFreeWash =
      typeof settings.loyaltyStampsPerFreeWash === 'number' && settings.loyaltyStampsPerFreeWash >= 1
        ? Math.floor(settings.loyaltyStampsPerFreeWash)
        : 10;

    publishTrackingSnapshot(ownerUid, order, {
      outletName,
      branchName: branch?.name || 'Cabang Utama',
      branchAddress: branch?.address || '',
      outletPhone: settings.branchPhone || branch?.phone || '',
      logoUrl: logoCandidate,
      loyaltyPoints,
      loyaltyStampsPerFreeWash,
    }).catch((err) => {
      console.warn(`[saveOrders] Gagal publish tracking snapshot untuk ${order.invoiceNumber}:`, err);
    });

    if (normPhone) {
      const existingOrders = this.getOrders().filter(
        (o) =>
          (normalizePhoneForTracking(o.customerPhone) === normPhone ||
            (order.customerId && o.customerId === order.customerId)) &&
          o.status !== OrderStatus.DIHAPUS
      );
      // Merge current order in case it was just created (e.g. before kasir clicks "Selesai")
      const orderMap = new Map<string, Order>();
      existingOrders.forEach((o) => orderMap.set(o.id, o));
      if (order.status !== OrderStatus.DIHAPUS) {
        orderMap.set(order.id, order);
      } else {
        orderMap.delete(order.id);
      }
      const customerOrders = Array.from(orderMap.values());

      publishPhoneTrackingHistory(ownerUid, order.customerPhone, customerOrders, {
        customerName: matchedCustomer?.name || order.customerName,
        loyaltyPoints,
        loyaltyStampsPerFreeWash,
        outletName,
        branchName: branch?.name || 'Cabang Utama',
        branchAddress: branch?.address || '',
        outletPhone: settings.branchPhone || branch?.phone || '',
        logoUrl: logoCandidate,
      }).catch((err) => {
        console.warn(`[saveOrders] Gagal publish tracking_by_phone untuk ${order.invoiceNumber}:`, err);
      });
    }
  }

  public static syncCustomerPhoneTrackingHistory(customer: Customer): void {
    const ownerUid = this.getEffectiveTenantOwnerUid();
    if (!ownerUid || ownerUid.startsWith('offline_')) return;
    const normPhone = normalizePhoneForTracking(customer.phone);
    if (!normPhone) return;

    const settings = this.getSettings();
    const branches = this.getBranches();
    const customerOrders = this.getOrders()
      .filter(
        (o) =>
          (normalizePhoneForTracking(o.customerPhone) === normPhone || (customer.id && o.customerId === customer.id)) &&
          o.status !== OrderStatus.DIHAPUS
      )
      .sort((a, b) => safeTimestampMs(b.createdAt || b.updatedAt) - safeTimestampMs(a.createdAt || a.updatedAt));
    const branch = branches.find((b) => b.id === customerOrders[0]?.branchId) || branches[0];
    const outletName =
      settings.customReceiptHeaderName ||
      (settings.customReceiptHeader ? settings.customReceiptHeader.split('\n')[0] : 'LaughDry');
    const logoCandidate =
      !isBase64DataUrl(settings.customReceiptHeaderLogoImg) && settings.customReceiptHeaderLogoImg
        ? settings.customReceiptHeaderLogoImg
        : !isBase64DataUrl(settings.logoUrl)
        ? settings.logoUrl
        : '';
    const loyaltyPoints = Math.max(0, Math.floor(Number(customer.loyaltyPoints) || 0));
    const loyaltyStampsPerFreeWash =
      typeof settings.loyaltyStampsPerFreeWash === 'number' && settings.loyaltyStampsPerFreeWash >= 1
        ? Math.floor(settings.loyaltyStampsPerFreeWash)
        : 10;

    publishPhoneTrackingHistory(ownerUid, customer.phone, customerOrders, {
      customerName: customer.name,
      loyaltyPoints,
      loyaltyStampsPerFreeWash,
      outletName,
      branchName: branch?.name || 'Cabang Utama',
      branchAddress: branch?.address || '',
      outletPhone: settings.branchPhone || branch?.phone || '',
      logoUrl: logoCandidate,
    }).catch((err) => {
      console.warn(`[tracking_by_phone] Gagal sinkron riwayat pelanggan ${customer.id}:`, err);
    });

    // Keep the customer's most recent order tracking links synced with updated loyalty points
    customerOrders.slice(0, 3).forEach((ord) => {
      const ordBranch = branches.find((b) => b.id === ord.branchId) || branch;
      publishTrackingSnapshot(ownerUid, ord, {
        outletName,
        branchName: ordBranch?.name || 'Cabang Utama',
        branchAddress: ordBranch?.address || '',
        outletPhone: settings.branchPhone || ordBranch?.phone || '',
        logoUrl: logoCandidate,
        loyaltyPoints,
        loyaltyStampsPerFreeWash,
      }).catch(() => {
        // ignore individual snapshot refresh failures
      });
    });
  }

  /**
   * One-time backfill per tenant so BOTH phone-number lookups (/tracking_by_phone/{phoneKey})
   * AND existing tracking links (/tracking/{token} & /tracking_by_invoice/{invoiceDocId})
   * carry phoneKey, loyaltyPoints, and loyaltyStampsPerFreeWash.
   */
  public static async backfillPhoneTrackingHistory(ownerUid: string): Promise<void> {
    if (!ownerUid || ownerUid.startsWith('offline_') || typeof localStorage === 'undefined') return;
    const flagKey = `laughdry_phone_tracking_backfilled_v2_${ownerUid}`;
    if (localStorage.getItem(flagKey) === 'true') return;

    const settings = this.getSettings();
    const branches = this.getBranches();
    const customers = this.getCustomers();
    const orders = this.getOrders().filter((o) => o.status !== OrderStatus.DIHAPUS);
    const outletName =
      settings.customReceiptHeaderName ||
      (settings.customReceiptHeader ? settings.customReceiptHeader.split('\n')[0] : 'LaughDry');
    const logoCandidate =
      !isBase64DataUrl(settings.customReceiptHeaderLogoImg) && settings.customReceiptHeaderLogoImg
        ? settings.customReceiptHeaderLogoImg
        : !isBase64DataUrl(settings.logoUrl)
        ? settings.logoUrl
        : '';
    const stampsTarget =
      typeof settings.loyaltyStampsPerFreeWash === 'number' && settings.loyaltyStampsPerFreeWash >= 1
        ? Math.floor(settings.loyaltyStampsPerFreeWash)
        : 10;

    // Group orders by normalized phone
    const byPhone = new Map<string, { rawPhone: string; name: string; points: number; orders: Order[] }>();
    const pointsByCustomerId = new Map<string, number>();
    customers.forEach((c) => {
      const pts = Math.max(0, Math.floor(Number(c.loyaltyPoints) || 0));
      if (c.id) pointsByCustomerId.set(c.id, pts);
      const norm = normalizePhoneForTracking(c.phone);
      if (!norm) return;
      byPhone.set(norm, {
        rawPhone: c.phone,
        name: c.name,
        points: pts,
        orders: [],
      });
    });
    orders.forEach((o) => {
      const norm = normalizePhoneForTracking(o.customerPhone);
      if (!norm) return;
      const existing = byPhone.get(norm);
      if (existing) {
        existing.orders.push(o);
      } else {
        byPhone.set(norm, {
          rawPhone: o.customerPhone,
          name: o.customerName,
          points: (o.customerId && pointsByCustomerId.get(o.customerId)) || 0,
          orders: [o],
        });
      }
    });

    const entries = Array.from(byPhone.values());
    let hadError = false;
    const chunkSize = 5;

    // 1) Backfill /tracking_by_phone/{phoneKey}
    for (let i = 0; i < entries.length; i += chunkSize) {
      const chunk = entries.slice(i, i + chunkSize);
      await Promise.all(
        chunk.map(async (entry) => {
          const branch = branches.find((b) => b.id === entry.orders[0]?.branchId) || branches[0];
          const ctx = {
            customerName: entry.name,
            loyaltyPoints: entry.points,
            loyaltyStampsPerFreeWash: stampsTarget,
            outletName,
            branchName: branch?.name || 'Cabang Utama',
            branchAddress: branch?.address || '',
            outletPhone: settings.branchPhone || branch?.phone || '',
            logoUrl: logoCandidate,
          };
          try {
            await publishPhoneTrackingHistory(ownerUid, entry.rawPhone, entry.orders, ctx);
          } catch (err) {
            hadError = true;
            console.warn('[backfillPhoneTrackingHistory] gagal sinkron 1 pelanggan:', err);
          }
        })
      );
    }

    // 2) Backfill existing /tracking/{token} and /tracking_by_invoice/{invoiceDocId} so old links immediately carry phoneKey & points
    const recentOrders = [...orders]
      .sort((a, b) => safeTimestampMs(b.createdAt || b.updatedAt) - safeTimestampMs(a.createdAt || a.updatedAt))
      .slice(0, 150);
    const claimedInvoiceIds = new Set<string>();
    const invoiceSkipByOrderId = new Map<string, boolean>();
    recentOrders.forEach((ord) => {
      const invId = sanitizeTrackingInvoiceId(ord.invoiceNumber);
      if (!invId) {
        invoiceSkipByOrderId.set(ord.id, true);
      } else if (claimedInvoiceIds.has(invId)) {
        invoiceSkipByOrderId.set(ord.id, true);
      } else {
        claimedInvoiceIds.add(invId);
        invoiceSkipByOrderId.set(ord.id, false);
      }
    });

    for (let i = 0; i < recentOrders.length; i += chunkSize) {
      const chunk = recentOrders.slice(i, i + chunkSize);
      await Promise.all(
        chunk.map(async (ord) => {
          const norm = normalizePhoneForTracking(ord.customerPhone);
          const phoneEntry = norm ? byPhone.get(norm) : undefined;
          const pts = phoneEntry?.points ?? (ord.customerId ? pointsByCustomerId.get(ord.customerId) || 0 : 0);
          const branch = branches.find((b) => b.id === ord.branchId) || branches[0];
          const skipInvoiceIndex = invoiceSkipByOrderId.get(ord.id) === true;
          try {
            await publishTrackingSnapshot(
              ownerUid,
              ord,
              {
                outletName,
                branchName: branch?.name || 'Cabang Utama',
                branchAddress: branch?.address || '',
                outletPhone: settings.branchPhone || branch?.phone || '',
                logoUrl: logoCandidate,
                loyaltyPoints: pts,
                loyaltyStampsPerFreeWash: stampsTarget,
              },
              { skipInvoiceIndex }
            );
          } catch (err) {
            hadError = true;
            console.warn(`[backfillPhoneTrackingHistory] gagal sinkron snapshot ${ord.invoiceNumber}:`, err);
          }
        })
      );
    }

    if (!hadError) {
      localStorage.setItem(flagKey, 'true');
    }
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

    const fallbackInvoice = (matchedOrder?.invoiceNumber || invoiceNumber || '').trim();
    if (fallbackInvoice) {
      return buildInvoiceTrackingUrl(fallbackInvoice, baseUrl);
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
    if (!o || typeof o !== 'object') return false;
    // After migrateOrderToV2, accept any order that has id + (invoiceNumber or customerName) + status
    // so legacy/partial historical documents are never silently dropped.
    return !!(o.id && (o.invoiceNumber || o.customerName) && o.status);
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
    const isCashierSession = this.isAuthoritativeCashierSession();
    const isLikelyOwner = !isCashierSession && Boolean(auth.currentUser);

    SyncMonitorService.setSyncing(true);
    try {
      localStorage.setItem('laughdry_skip_demo_seeds', 'true');

      // WAJIB: Flush antrean lokal SEBELUM sinkronisasi agar pending write tidak pernah tertimpa!
      try {
        await this.processPendingSyncs();
      } catch (flushErr) {
        SyncMonitorService.recordError('sync.flushPendingBeforeSync', flushErr);
      }

      // 0. Users (Owner & Kasir - always sanitized without plaintext passwords)
      try {
        const firestoreUsers = await LaundryService.getFirestoreUsers();
        const validUsers = sanitizeUserListForStorage(firestoreUsers.filter(u => this.isValidUser(u)));
        if (validUsers.length > 0) {
          this.saveKey('users', validUsers);
        } else if (isLikelyOwner) {
          const localUsers = sanitizeUserListForStorage(this.getUsers().filter(u => this.isValidUser(u)));
          const finalUsers = localUsers.length > 0 ? localUsers : INITIAL_USERS;
          this.saveKey('users', finalUsers);
          try {
            for (const u of finalUsers) {
              await LaundryService.saveFirestoreUser(u);
            }
          } catch (e) {
            SyncMonitorService.recordError('sync.users.seed', e);
          }
        }
      } catch (err) {
        SyncMonitorService.recordError('sync.users', err);
      }

      // 1. Branches
      try {
        const firestoreBranches = await LaundryService.getBranches();
        const validBranches = firestoreBranches.filter(b => this.isValidBranch(b));
        if (validBranches.length > 0) {
          this.saveKey('branches', validBranches);
        } else if (isLikelyOwner) {
          const localBranches = this.getBranches().filter(b => this.isValidBranch(b));
          const finalBranches = localBranches.length > 0 ? localBranches : INITIAL_BRANCHES;
          this.saveKey('branches', finalBranches);
          try {
            for (const b of finalBranches) {
              await LaundryService.saveBranch(b);
            }
          } catch (e) {
            SyncMonitorService.recordError('sync.branches.seed', e);
          }
        }
      } catch (err) {
        SyncMonitorService.recordError('sync.branches', err);
      }

      // 2. Services
      try {
        const firestoreServices = await LaundryService.getServices();
        const validServices = firestoreServices.filter(s => this.isValidService(s));
        if (validServices.length > 0) {
          this.saveKey('services', validServices);
        } else if (isLikelyOwner) {
          const localServices = this.getServices().filter(s => this.isValidService(s));
          const finalServices = localServices.length > 0 ? localServices : INITIAL_SERVICES;
          this.saveKey('services', finalServices);
          try {
            for (const s of finalServices) {
              await LaundryService.saveService(s);
            }
          } catch (e) {
            SyncMonitorService.recordError('sync.services.seed', e);
          }
        }
      } catch (err) {
        SyncMonitorService.recordError('sync.services', err);
      }

      // 3. Customers (merge per-document by updatedAt/lastActive; never lose pending writes)
      try {
        const customers = await LaundryService.getCustomers();
        const validCustomers = customers.filter(c => this.isValidCustomer(c));
        const { saveIds, deleteIds } = this.getPendingIdsForType('customer');
        const mergedCustomers = mergeRecordsByUpdatedAt(
          validCustomers,
          this.getCustomers(),
          saveIds,
          deleteIds
        );
        this.saveKey('customers', mergedCustomers);
      } catch (err) {
        SyncMonitorService.recordError('sync.customers', err);
      }

      // 4. Orders — Query berjendela: order aktif + halaman pertama riwayat selesai (limit 50)
      const branchScope = this.resolveActiveBranchScope();
      const missingBranchScope = this.isBranchScopeMissingForCashier(branchScope);
      const canReadExpenses =
        !isCashierSession ||
        this.hasActivePermission('manage_expenses') ||
        this.hasActivePermission('view_reports');

      let syncedOrders: Order[] = [];
      if (!missingBranchScope) {
        try {
          const [activeOrders, completedCreatedPage, completedFinishedPage, deletedOrders] = await Promise.all([
            LaundryService.getActiveOrders(branchScope),
            LaundryService.getCompletedOrdersPage({ branchId: branchScope, pageSize: 200, orderByField: 'createdAt' }),
            LaundryService.getCompletedOrdersPage({ branchId: branchScope, pageSize: 200, orderByField: 'completedAt' }).catch((err) => {
              SyncMonitorService.recordError('sync.completedOrdersByCompletedAt', err);
              return { orders: [] as Order[], lastDoc: null, hasMore: false, usedFallback: false };
            }),
            LaundryService.getDeletedOrders(branchScope, 200).catch((err) => {
              SyncMonitorService.recordError('sync.deletedOrders', err);
              return [] as Order[];
            }),
          ]);
          // Align cursor with doc #200 of the createdAt page (never mismatched with a smaller 50-row page)
          this.completedCursor = completedCreatedPage.lastDoc;
          this.completedHasMore = completedCreatedPage.usedFallback || completedFinishedPage.usedFallback
            ? false
            : completedCreatedPage.hasMore;

          const remoteCombined = [
            ...activeOrders,
            ...completedCreatedPage.orders,
            ...completedFinishedPage.orders,
            ...deletedOrders,
          ]
            .map(o => migrateOrderToV2(o))
            .filter(o => this.isValidOrder(o));

          const { saveIds, deleteIds } = this.getPendingIdsForType('order');
          const mergedOrders = mergeRecordsByUpdatedAt(
            remoteCombined,
            this.getOrders(),
            saveIds,
            deleteIds
          ).sort((a, b) => safeTimestampMs(b.createdAt || b.updatedAt) - safeTimestampMs(a.createdAt || a.updatedAt));

          syncedOrders = mergedOrders;
          this.saveKey('orders', mergedOrders);
        } catch (err) {
          SyncMonitorService.recordError('sync.orders', err);
        }
      }

      // 4b. Financial ledgers (payments branch-scoped, deposit_mutations, loyalty_mutations)
      if (!missingBranchScope) {
        try {
          const firestorePayments = await FinancialLedgerService.getPayments(branchScope);
          const localPayments = this.getPayments();
          const pMap = new Map<string, PaymentRecord>();
          localPayments.forEach(p => pMap.set(p.id, p));
          firestorePayments.forEach(p => pMap.set(p.id, p));
          let mergedPayments = Array.from(pMap.values());
          const backfilled = buildLegacyBackfillPayments(syncedOrders, mergedPayments);
          if (backfilled.length > 0) {
            mergedPayments = [...backfilled, ...mergedPayments];
          }
          mergedPayments.sort((a, b) => new Date(b.paidAt).getTime() - new Date(a.paidAt).getTime());
          this.saveKey('payments', mergedPayments);
        } catch (err) {
          SyncMonitorService.recordError('sync.payments', err);
        }
      }
      try {
        const depMuts = await FinancialLedgerService.getDepositMutations();
        if (depMuts.length > 0) this.saveKey('deposits', depMuts);
      } catch (err) {
        SyncMonitorService.recordError('sync.deposits', err);
      }
      try {
        const loyMuts = await FinancialLedgerService.getLoyaltyMutations();
        if (loyMuts.length > 0) this.saveKey('loyalty', loyMuts);
      } catch (err) {
        SyncMonitorService.recordError('sync.loyalty', err);
      }

      // 5. Expenses (branch-scoped & restricted to manage_expenses / view_reports)
      if (canReadExpenses && !missingBranchScope) {
        try {
          const expenses = await LaundryService.getExpenses(branchScope);
          const validExpenses = expenses.filter(e => this.isValidExpense(e));
          const { saveIds, deleteIds } = this.getPendingIdsForType('expense');
          const mergedExpenses = mergeRecordsByUpdatedAt(
            validExpenses,
            this.getExpenses(),
            saveIds,
            deleteIds
          );
          this.saveKey('expenses', mergedExpenses);
        } catch (err) {
          SyncMonitorService.recordError('sync.expenses', err);
        }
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

      // 7. Attendance (branch-scoped for cashiers)
      if (!missingBranchScope) {
        try {
          const attendance = await LaundryService.getAttendanceRecords(branchScope);
          const validAttendance = attendance.filter(a => this.isValidAttendance(a));
          this.saveKey('attendance', validAttendance);
        } catch (err) {
          console.warn("Failed syncing attendance step:", err);
        }
      }

      // 8. Perfumes (parfume collection)
      try {
        const firestorePerfumes = await LaundryService.getPerfumes();
        const validPerfumes = firestorePerfumes.filter(p => this.isValidPerfume(p));
        if (validPerfumes.length > 0) {
          this.saveKey('perfumes', validPerfumes);
        } else if (isLikelyOwner) {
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
        } else if (isLikelyOwner) {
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

      // 11. Backfill satu kali riwayat tracking berbasis hash nomor HP + poin loyalitas
      if (isLikelyOwner && tenantOwnerUid && !tenantOwnerUid.startsWith('offline_')) {
        this.backfillPhoneTrackingHistory(tenantOwnerUid).catch((err) => {
          console.warn('Backfill tracking_by_phone deferred:', err);
        });
      }

      // Bersihkan salinan lama koleksi penuh dari localStorage setelah cache Firestore terhidrasi
      if (this.getPendingSyncs().length === 0) {
        this.clearLegacyCollectionLocalStorage();
      }
      window.dispatchEvent(new CustomEvent('laughdry_db_synced'));
    } catch (e) {
      SyncMonitorService.recordError('syncFromFirestore', e);
      console.error("Gagal sinkronasi awal Firestore:", e);
    } finally {
      SyncMonitorService.setSyncing(false);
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
    const prevMap = new Map<string, any>();
    previous.forEach((p) => { if (p?.id) prevMap.set(p.id, p); });

    const mergedMap = new Map<string, any>(prevMap);
    const changedItems: any[] = [];
    data.forEach(item => {
      if (!item?.id) return;
      const prevItem = prevMap.get(item.id);
      mergedMap.set(item.id, item);
      if (!prevItem || JSON.stringify(prevItem) !== JSON.stringify(item)) {
        changedItems.push(item);
      }
    });

    this.saveKey('perfumes', Array.from(mergedMap.values()));
    changedItems.forEach(item => {
      this.queueSync('parfume' as any, 'save', item.id, item);
    });
  }

  public static deletePerfumeById(id: string) {
    if (!id) return;
    const previous = this.getPerfumes();
    const remaining = previous.filter(p => p.id !== id);
    if (remaining.length === previous.length) return;
    this.saveKey('perfumes', remaining);
    this.queueSync('parfume' as any, 'delete', id, null, { explicitDelete: true });
  }

  public static getUsers(): User[] {
    return sanitizeUserListForStorage(this.loadKey('users', INITIAL_USERS));
  }
  public static saveUsers(data: User[]) {
    const cleanData = sanitizeUserListForStorage(data);
    const previous = this.getUsers();
    const prevMap = new Map<string, User>();
    previous.forEach((p) => { if (p?.id) prevMap.set(p.id, p); });

    const mergedMap = new Map<string, User>(prevMap);
    const changedItems: User[] = [];
    cleanData.forEach(item => {
      if (!item?.id) return;
      const prevItem = prevMap.get(item.id);
      mergedMap.set(item.id, item);
      if (!prevItem || JSON.stringify(prevItem) !== JSON.stringify(item)) {
        changedItems.push(item);
      }
    });

    this.saveKey('users', Array.from(mergedMap.values()));
    changedItems.forEach(item => {
      this.queueSync('user', 'save', item.id, item);
    });
  }

  public static deleteUserById(id: string) {
    if (!id || id === 'usr-1') return;
    const previous = this.getUsers();
    const remaining = previous.filter(u => u.id !== id);
    if (remaining.length === previous.length) return;
    this.saveKey('users', remaining);
    this.queueSync('user', 'delete', id, null, { explicitDelete: true });
  }

  private static isPermissionDeniedError(err: any): boolean {
    const code = String(err?.code || '').toLowerCase();
    const msg = String(err?.message || '').toLowerCase();
    return (
      code === 'permission-denied' ||
      msg.includes('permission-denied') ||
      msg.includes('missing or insufficient permissions')
    );
  }

  private static getCurrentTenantOwnerUid(): string {
    const shared = typeof localStorage !== 'undefined' ? localStorage.getItem('laughdry_shared_database_id')?.trim() : '';
    if (shared) return shared;
    return auth.currentUser?.uid || (typeof localStorage !== 'undefined' ? localStorage.getItem('laughdry_firebase_uid')?.trim() : '') || '';
  }

  private static isPendingSyncAllowedForCurrentSession(item: any): boolean {
    if (!item || !item.type) return false;
    const currentOwnerUid = this.getCurrentTenantOwnerUid();
    if (item.ownerUid && currentOwnerUid && item.ownerUid !== currentOwnerUid) {
      return false;
    }
    const isCashier = this.isAuthoritativeCashierSession();
    if (!isCashier) return true;

    // Owner-only collections must not be flushed by a cashier session
    if (['branch', 'service', 'settings', 'user', 'parfume'].includes(item.type)) {
      return false;
    }

    const branchScope = this.resolveActiveBranchScope();
    const itemBranchId = item.branchId || item.payload?.branchId || '';

    if (item.type === 'order') {
      if (item.action === 'delete') return false;
      if (!this.hasActivePermission('create_order')) return false;
      if (branchScope && itemBranchId && itemBranchId !== branchScope) return false;
      return true;
    }

    if (item.type === 'expense') {
      if (!this.hasActivePermission('manage_expenses')) return false;
      if (branchScope && itemBranchId && itemBranchId !== branchScope) return false;
      return true;
    }

    if (item.type === 'attendance') {
      if (branchScope && itemBranchId && itemBranchId !== branchScope) return false;
      return true;
    }

    return true;
  }

  private static enqueuePendingItem(
    type: string,
    action: 'save' | 'delete',
    payloadId: string,
    payload: any,
    options?: { explicitDelete?: boolean }
  ): void {
    const pending = this.getPendingSyncs();
    const filtered = pending.filter(item => !(item.type === type && item.payloadId === payloadId && item.action === action));
    const newItem = {
      id: `sync-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`,
      type,
      action,
      payloadId,
      payload,
      ownerUid: this.getCurrentTenantOwnerUid(),
      branchId: payload?.branchId || this.resolveActiveBranchScope() || undefined,
      actorRole: this.isAuthoritativeCashierSession() ? 'karyawan' : 'owner',
      timestamp: Date.now(),
      ...(options?.explicitDelete ? { explicitDelete: true } : {}),
    };
    const nextPending = [...filtered, newItem];
    this.saveKey('pending_syncs', nextPending);
    SyncMonitorService.setPendingQueueCount(nextPending.length);
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('laughdry_sync_queue_updated'));
    }
  }

  private static recordBlockedSync(item: any, reason: string): void {
    const existing = this.loadKey<any[]>('blocked_syncs', []);
    const filtered = existing.filter(
      (b) => !(b.type === item.type && b.payloadId === item.payloadId && b.action === item.action)
    );
    const updated = [
      ...filtered,
      {
        ...item,
        blockedAt: new Date().toISOString(),
        blockedReason: reason.slice(0, 300),
      },
    ].slice(-50);
    this.saveKey('blocked_syncs', updated);
  }

  public static requeueBlockedSyncsForOwner(): number {
    if (this.isAuthoritativeCashierSession()) return 0;
    const blocked = this.loadKey<any[]>('blocked_syncs', []);
    if (blocked.length === 0) return 0;
    const currentOwnerUid = this.getCurrentTenantOwnerUid();
    const toRetry: any[] = [];
    const stillBlocked: any[] = [];
    let droppedLegacyOrderDeletes = false;
    for (const item of blocked) {
      // Never auto-requeue legacy/accidental order hard-deletes when Owner logs in
      if (item.type === 'order' && item.action === 'delete' && !item.explicitDelete) {
        droppedLegacyOrderDeletes = true;
        continue;
      }
      if (!item.ownerUid || !currentOwnerUid || item.ownerUid === currentOwnerUid) {
        const { blockedAt: _a, blockedReason: _r, ...clean } = item;
        toRetry.push(clean);
      } else {
        stillBlocked.push(item);
      }
    }
    if (toRetry.length > 0 || droppedLegacyOrderDeletes) {
      const pending = this.getPendingSyncs();
      this.saveKey('pending_syncs', [...pending, ...toRetry]);
      this.saveKey('blocked_syncs', stillBlocked);
      SyncMonitorService.setPendingQueueCount(pending.length + toRetry.length);
    }
    return toRetry.length;
  }

  // Save helper that tries to execute Firestore write, or queues it if offline or failed
  public static async queueSync(
    type: 'order' | 'customer' | 'expense' | 'attendance' | 'branch' | 'service' | 'settings' | 'user' | 'parfume',
    action: 'save' | 'delete',
    payloadId: string,
    payload: any,
    options?: { explicitDelete?: boolean }
  ): Promise<void> {
    if (import.meta.env.DEV && localStorage.getItem('laughdry_firebase_disabled') === 'true') {
      return;
    }

    await waitForAuthReady();

    const uid = auth.currentUser?.uid || localStorage.getItem('laughdry_firebase_uid');
    if (!uid || uid === 'default') {
      this.enqueuePendingItem(type, action, payloadId, payload, options);
      return;
    }

    const candidateItem = {
      type,
      action,
      payloadId,
      payload,
      ownerUid: this.getCurrentTenantOwnerUid(),
      branchId: payload?.branchId || this.resolveActiveBranchScope() || undefined,
      ...(options?.explicitDelete ? { explicitDelete: true } : {}),
    };

    if (!this.isPendingSyncAllowedForCurrentSession(candidateItem)) {
      console.warn(`[queueSync] Menunda ${type} (${payloadId}) karena sesi saat ini tidak memiliki izin.`);
      return;
    }

    try {
      if (navigator.onLine) {
        await this.executeSync(type, action, payloadId, payload);
        return; // Synchronized successfully
      }
    } catch (err: any) {
      if (this.isPermissionDeniedError(err)) {
        console.warn(`[queueSync] Akses ditolak untuk ${type} (${payloadId}), dipindahkan ke karantina sinkronisasi agar tidak berulang.`);
        this.recordBlockedSync(
          { ...candidateItem, actorRole: this.isAuthoritativeCashierSession() ? 'karyawan' : 'owner', timestamp: Date.now() },
          err?.message || 'permission-denied'
        );
        return;
      }
      console.warn(`Direct write failed for ${type} ${payloadId}, queuing for offline sync...`, err);
    }

    this.enqueuePendingItem(type, action, payloadId, payload, options);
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
      // Discard stale/accidental order hard-deletes that were queued implicitly by old saveOrders()
      if (item.type === 'order' && item.action === 'delete' && !item.explicitDelete) {
        console.warn(`[processPendingSyncs] Membatalkan antrean hapus otomatis lama untuk order (${item.payloadId}) demi keamanan data.`);
        continue;
      }
      // Skip items belonging to a different owner/branch or requiring owner privileges
      // without deleting them so they can still sync when the authorized user signs in.
      if (!this.isPendingSyncAllowedForCurrentSession(item)) {
        remaining.push(item);
        continue;
      }

      try {
        await this.executeSync(item.type, item.action, item.payloadId, item.payload);
        successCount++;
      } catch (err: any) {
        if (this.isPermissionDeniedError(err)) {
          console.warn(
            `[processPendingSyncs] Item ${item.type} (${item.payloadId}) ditolak izin (permission-denied), dipindahkan ke karantina agar tidak mengulang terus.`
          );
          this.recordBlockedSync(item, err?.message || 'permission-denied');
          continue;
        }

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
    SyncMonitorService.setPendingQueueCount(remaining.length);
    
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
    const prevMap = new Map<string, Branch>();
    previous.forEach((p) => { if (p?.id) prevMap.set(p.id, p); });

    const mergedMap = new Map<string, Branch>(prevMap);
    const changedItems: Branch[] = [];
    data.forEach(item => {
      if (!item?.id) return;
      const prevItem = prevMap.get(item.id);
      mergedMap.set(item.id, item);
      if (!prevItem || JSON.stringify(prevItem) !== JSON.stringify(item)) {
        changedItems.push(item);
      }
    });

    this.saveKey('branches', Array.from(mergedMap.values())); 
    changedItems.forEach(item => {
      this.queueSync('branch', 'save', item.id, item);
    });
  }

  public static deleteBranchById(id: string) {
    if (!id) return;
    const previous = this.getBranches();
    const remaining = previous.filter(b => b.id !== id);
    if (remaining.length === previous.length) return;
    this.saveKey('branches', remaining);
    this.queueSync('branch', 'delete', id, null, { explicitDelete: true });
  }

  public static getServices(): Service[] { return this.loadKey('services', INITIAL_SERVICES); }
  public static saveServices(data: Service[]) { 
    const previous = this.getServices();
    const prevMap = new Map<string, Service>();
    previous.forEach((p) => { if (p?.id) prevMap.set(p.id, p); });

    const mergedMap = new Map<string, Service>(prevMap);
    const changedItems: Service[] = [];
    data.forEach(item => {
      if (!item?.id) return;
      const prevItem = prevMap.get(item.id);
      mergedMap.set(item.id, item);
      if (!prevItem || JSON.stringify(prevItem) !== JSON.stringify(item)) {
        changedItems.push(item);
      }
    });

    this.saveKey('services', Array.from(mergedMap.values())); 
    changedItems.forEach(item => {
      this.queueSync('service', 'save', item.id, item);
    });
  }

  public static deleteServiceById(id: string) {
    if (!id) return;
    const previous = this.getServices();
    const remaining = previous.filter(s => s.id !== id);
    if (remaining.length === previous.length) return;
    this.saveKey('services', remaining);
    this.queueSync('service', 'delete', id, null, { explicitDelete: true });
  }

  public static getCustomers(): Customer[] { return this.loadKey('customers', INITIAL_CUSTOMERS); }
  public static saveCustomers(data: Customer[]) { 
    const previous = this.getCustomers();
    const prevMap = new Map<string, Customer>();
    previous.forEach((p) => { if (p?.id) prevMap.set(p.id, p); });

    // Ensure all loyaltyPoints and depositBalance are valid numeric values before saving
    const validatedData = data
      .filter((c) => c && c.id)
      .map(c => {
        const parsedPoints = Number(c.loyaltyPoints);
        const parsedDeposit = Number(c.depositBalance);
        return {
          ...c,
          name: c.name || '',
          phone: c.phone || '',
          loyaltyPoints: Number.isFinite(parsedPoints) ? parsedPoints : 0,
          depositBalance: Number.isFinite(parsedDeposit) ? Math.round(parsedDeposit) : 0,
        };
      });

    // Upsert/merge ONLY — never silently delete customers missing from a stale React snapshot
    const mergedMap = new Map<string, Customer>(prevMap);
    const changedItems: Customer[] = [];
    validatedData.forEach(item => {
      const prevItem = prevMap.get(item.id);
      mergedMap.set(item.id, item);
      if (!prevItem || JSON.stringify(prevItem) !== JSON.stringify(item)) {
        changedItems.push(item);
      }
    });

    this.saveKey('customers', Array.from(mergedMap.values())); 
    
    // Auto-update phone & name ONLY on accessible active orders so cashiers never trigger cross-branch permission errors
    const isCashierSession = this.isAuthoritativeCashierSession();
    const canCascadeOrders = !isCashierSession || this.hasActivePermission('create_order');
    const cashierBranchScope = this.resolveActiveBranchScope();

    let ordersUpdated = false;
    const currentOrders = this.getOrders();
    const updatedOrders = canCascadeOrders
      ? currentOrders.map(order => {
          if (order.status === OrderStatus.DIBATALKAN || order.status === OrderStatus.DIHAPUS) {
            return order;
          }
          if (cashierBranchScope && order.branchId && order.branchId !== cashierBranchScope) {
            return order;
          }
          const matchCustomer = validatedData.find(c => c.id === order.customerId);
          if (matchCustomer) {
            const isTransactionActive = order.status !== OrderStatus.SELESAI;
            if (isTransactionActive && (order.customerPhone !== matchCustomer.phone || order.customerName !== matchCustomer.name)) {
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
        })
      : currentOrders;

    if (ordersUpdated) {
      this.saveOrders(updatedOrders);
      window.dispatchEvent(new Event('laughdry_orders_updated'));
    }
    
    changedItems.forEach(item => {
      this.queueSync('customer', 'save', item.id, item);
      this.syncCustomerPhoneTrackingHistory(item);
    });
  }

  public static deleteCustomerById(id: string) {
    if (!id) return;
    const previous = this.getCustomers();
    const remaining = previous.filter(c => c.id !== id);
    if (remaining.length === previous.length) return;
    this.saveKey('customers', remaining);
    this.queueSync('customer', 'delete', id, null, { explicitDelete: true });
  }

  public static getOrders(): Order[] { return this.loadKey('orders', INITIAL_ORDERS); }
  public static saveOrders(data: Order[]) {
    const previous = this.getOrders();
    const prevMap = new Map<string, Order>();
    previous.forEach((p) => {
      if (p && p.id) prevMap.set(p.id, p);
    });

    const normalizedIncoming = data.map((item) =>
      isValidTrackingToken(item.trackingToken)
        ? item
        : { ...item, trackingToken: generateTrackingToken() }
    );

    // Upsert/merge ONLY — never wipe or hard-delete orders missing from a stale React state snapshot!
    const mergedMap = new Map<string, Order>(prevMap);
    const changedItems: Order[] = [];
    normalizedIncoming.forEach((item) => {
      if (!item || !item.id) return;
      const prevItem = prevMap.get(item.id);
      mergedMap.set(item.id, item);
      if (!prevItem || JSON.stringify(prevItem) !== JSON.stringify(item)) {
        changedItems.push(item);
      }
    });

    const mergedList = Array.from(mergedMap.values()).sort(
      (a, b) => safeTimestampMs(b.createdAt || b.updatedAt) - safeTimestampMs(a.createdAt || a.updatedAt)
    );
    this.saveKey('orders', mergedList);

    // Dispatch event so UI components re-render immediately with new local data
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('laughdry_orders_updated'));
    }

    changedItems.forEach((item) => {
      const itemForSync = (item as any).items && !(item as any).services
        ? { ...item, services: (item as any).items }
        : item;
      this.queueSync('order', 'save', item.id, itemForSync).catch((err) => {
        console.warn(`[saveOrders] queueSync gagal untuk order ${item.id}:`, err);
      });
      this.syncOrderTrackingSnapshot(item);
    });
  }

  /**
   * Explicit hard-delete helper for Owner-only bulk cleanup actions.
   * Separated from saveOrders() so stale UI arrays can never trigger accidental Firestore deletes.
   */
  public static deleteOrdersByIds(orderIds: string[]): void {
    const idSet = new Set(orderIds.filter(Boolean));
    if (idSet.size === 0) return;

    const previous = this.getOrders();
    const removed = previous.filter((o) => idSet.has(o.id));
    const remaining = previous.filter((o) => !idSet.has(o.id));
    this.saveKey('orders', remaining);

    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('laughdry_orders_updated'));
    }

    const ownerUid = this.getEffectiveTenantOwnerUid();
    removed.forEach((prevItem) => {
      this.queueSync('order', 'delete', prevItem.id, null, { explicitDelete: true }).catch((err) => {
        console.warn(`[deleteOrdersByIds] queueSync delete gagal untuk order ${prevItem.id}:`, err);
      });
      if (isValidTrackingToken(prevItem.trackingToken) || prevItem.invoiceNumber) {
        deleteTrackingSnapshot(prevItem.trackingToken, prevItem.invoiceNumber, ownerUid);
      }
    });
  }

  public static getExpenses(): Expense[] { return this.loadKey('expenses', INITIAL_EXPENSES); }
  public static saveExpenses(data: Expense[]) { 
    const previous = this.getExpenses();
    const prevMap = new Map<string, Expense>();
    previous.forEach((p) => { if (p?.id) prevMap.set(p.id, p); });

    const mergedMap = new Map<string, Expense>(prevMap);
    const changedItems: Expense[] = [];
    data.forEach(item => {
      if (!item?.id) return;
      const prevItem = prevMap.get(item.id);
      mergedMap.set(item.id, item);
      if (!prevItem || JSON.stringify(prevItem) !== JSON.stringify(item)) {
        changedItems.push(item);
      }
    });

    this.saveKey('expenses', Array.from(mergedMap.values())); 
    changedItems.forEach(item => {
      this.queueSync('expense', 'save', item.id, item);
    });
  }

  public static deleteExpenseById(id: string) {
    if (!id) return;
    const previous = this.getExpenses();
    const remaining = previous.filter(e => e.id !== id);
    if (remaining.length === previous.length) return;
    this.saveKey('expenses', remaining);
    this.queueSync('expense', 'delete', id, null, { explicitDelete: true });
  }

  public static getDeposits(): DepositMutation[] { return this.loadKey('deposits', INITIAL_DEPOSITS); }
  public static saveDeposits(data: DepositMutation[]) { this.saveKey('deposits', data); }

  public static applyLocalDepositSnapshot(mutation: DepositMutation): void {
    const customers = this.getCustomers().map((c) =>
      c.id === mutation.customerId
        ? { ...c, depositBalance: toIntRupiah(mutation.balanceAfter), lastActive: mutation.date }
        : c
    );
    this.saveKey('customers', customers);
    const deposits = [mutation, ...this.getDeposits().filter((d) => d.id !== mutation.id)];
    this.saveKey('deposits', deposits);
  }

  public static getLoyalty(): LoyaltyPointMutation[] { return this.loadKey('loyalty', INITIAL_LOYALTY); }
  public static saveLoyalty(data: LoyaltyPointMutation[]) { this.saveKey('loyalty', data); }

  public static getPayments(): PaymentRecord[] {
    return this.loadKey<PaymentRecord[]>('payments', []);
  }
  public static savePayments(data: PaymentRecord[]) {
    const sorted = [...(data || [])].sort(
      (a, b) => new Date(b.paidAt || 0).getTime() - new Date(a.paidAt || 0).getTime()
    );
    this.saveKey('payments', sorted);
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('laughdry_payments_updated'));
      window.dispatchEvent(new CustomEvent('laughdry_data_changed'));
    }
  }
  public static appendPayment(payment: PaymentRecord) {
    const existing = this.getPayments();
    if (existing.some((p) => p.id === payment.id)) return;
    this.savePayments([payment, ...existing]);
  }
  public static getOrderPayments(orderId: string): PaymentRecord[] {
    return this.getPayments().filter((p) => p.orderId === orderId);
  }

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
    settings.paperSize = Number(settings.paperSize) === 80 ? 80 : 58;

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
    } else {
      let migrated = false;
      if (!settings.receiptElements.some(el => el.id === 'discount_info')) {
        const discountEl = INITIAL_SETTINGS.receiptElements?.find(el => el.id === 'discount_info');
        if (discountEl) {
          const totalIdx = settings.receiptElements.findIndex(el => el.id === 'total_charge');
          if (totalIdx >= 0) {
            settings.receiptElements.splice(totalIdx, 0, { ...discountEl });
          } else {
            settings.receiptElements.push({ ...discountEl });
          }
          migrated = true;
        }
      }
      if (!settings.receiptElements.some(el => el.id === 'whatsapp_template')) {
        const waEl = INITIAL_SETTINGS.receiptElements?.find(el => el.id === 'whatsapp_template');
        if (waEl) {
          settings.receiptElements.push({ ...waEl });
          migrated = true;
        }
      }
      if (migrated) {
        this.saveKey('settings', settings);
      }
    }
    return settings;
  }
  public static saveSettings(data: SystemSettings, options?: { skipQueueSync?: boolean }) {
    const clean = sanitizeSettingsForFirestore({
      ...data,
      updatedAt: new Date().toISOString(),
    } as SystemSettings);
    this.saveKey('settings', clean);
    if (!options?.skipQueueSync) {
      this.queueSync('settings', 'save', 'system', clean);
    }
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
  public static logActivity(
    userId: string,
    userName: string,
    role: string,
    action: string,
    details: string,
    meta?: { reason?: string; before?: string; after?: string }
  ) {
    const logs = this.getAuditLogs();
    const resolvedUid = auth.currentUser?.uid || userId || 'system';
    const newLog: AuditLog = {
      id: `log-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      userId: resolvedUid,
      userName: (userName || 'Operator').slice(0, 120),
      role: (role || 'karyawan').slice(0, 60),
      action: (action || 'UNKNOWN').slice(0, 100),
      details: (details || '').slice(0, 1000),
      timestamp: new Date().toISOString(),
      ...(meta?.reason ? { reason: meta.reason.slice(0, 500) } : {}),
      ...(meta?.before ? { before: meta.before.slice(0, 4000) } : {}),
      ...(meta?.after ? { after: meta.after.slice(0, 4000) } : {}),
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

  public static async archiveCompletedOrdersToFirestore(
    olderThanDays: number = 30,
    branchId?: string
  ): Promise<{ archivedCount: number; remainingCount: number }> {
    const res = await ArchiveService.archiveOrdersOlderThan(olderThanDays, branchId);
    if (res.archivedCount > 0) {
      const archivedSet = new Set(res.archivedIds);
      const remaining = this.getOrders().filter((o) => !archivedSet.has(o.id));
      this.saveKey('orders', remaining);
      this.debouncedDispatch('laughdry_orders_updated');
      await this.loadArchivedOrdersPage(true, 50);
      this.logActivity(
        auth.currentUser?.uid || 'usr-1',
        'Owner',
        'owner',
        'DATA_ARCHIVE',
        `Mengarsipkan ${res.archivedCount} pesanan selesai/batal berusia > ${olderThanDays} hari ke koleksi Firestore orders_archive.`
      );
      return { archivedCount: res.archivedCount, remainingCount: remaining.length };
    }
    return { archivedCount: 0, remainingCount: this.getOrders().length };
  }

  public static async restoreArchivedOrderFromFirestore(orderId: string): Promise<boolean> {
    const restored = await ArchiveService.restoreArchivedOrder(orderId);
    if (!restored) return false;
    const archived = this.getArchivedOrders().filter((o) => o.id !== orderId);
    this.saveArchivedOrders(archived);
    const currentOrders = this.getOrders().filter((o) => o.id !== orderId);
    this.saveKey('orders', [restored, ...currentOrders]);
    this.debouncedDispatch('laughdry_orders_updated');
    this.logActivity(
      auth.currentUser?.uid || 'usr-1',
      'Owner',
      'owner',
      'ORDER_RESTORE',
      `Memulihkan pesanan [${restored.invoiceNumber}] dari orders_archive ke orders aktif.`
    );
    return true;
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
      this.saveKey('orders', toKeep);
      this.debouncedDispatch('laughdry_orders_updated');
      ArchiveService.archiveOrdersOlderThan(olderThanDays).catch((err) => {
        SyncMonitorService.recordError('archive.background', err);
      });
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
    ArchiveService.restoreArchivedOrder(orderId).catch((err) => {
      SyncMonitorService.recordError('archive.restore', err);
    });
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
        if (isQuotaErrorMessage(error)) {
          setFirebaseQuotaExceeded(error?.message);
        }
        onError(error);
      });
    } catch (e: any) {
      onError(e);
      return () => {};
    }
  }

  private static handleRealtimeError(error: any, moduleName: string) {
    SyncMonitorService.recordError(`listener.${moduleName}`, error);
    if (isQuotaErrorMessage(error)) {
      setFirebaseQuotaExceeded(error?.message, moduleName);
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

    // Determine authoritative branch scope & permissions for cashiers
    const isCashierSession = this.isAuthoritativeCashierSession();
    const cashierBranchScope = this.resolveActiveBranchScope() || '';
    const missingBranchScope = this.isBranchScopeMissingForCashier(cashierBranchScope);
    const canReadExpenses =
      !isCashierSession ||
      this.hasActivePermission('manage_expenses') ||
      this.hasActivePermission('view_reports');

    const branchScopedQuery = (colName: string) => {
      const colRef = collection(db, parent, colName);
      return cashierBranchScope ? query(colRef, where('branchId', '==', cashierBranchScope)) : colRef;
    };

    try {
      // 1. Windowed listener: HANYA pesanan aktif (bukan Selesai/Dibatalkan/Dihapus)
      // Riwayat selesai dimuat lewat pagination (limit 50 + cursor), bukan diunduh semua!
      if (!missingBranchScope) {
        const terminalStatuses = [OrderStatus.SELESAI, OrderStatus.DIBATALKAN, OrderStatus.DIHAPUS];
        const activeOrdersQuery = cashierBranchScope
          ? query(
              collection(db, parent, 'orders'),
              where('branchId', '==', cashierBranchScope),
              where('status', 'not-in', terminalStatuses)
            )
          : query(
              collection(db, parent, 'orders'),
              where('status', 'not-in', terminalStatuses)
            );

        const unsubOrders = this.safeOnSnapshot(activeOrdersQuery, (snapshot) => {
          const list: Order[] = [];
          snapshot.forEach((docSnap: any) => {
            list.push(migrateOrderToV2(docSnap.data() as Order));
          });
          const mockOrderIds = ['ord-1001', 'ord-1002', 'ord-1003', 'ord-1004', 'ord-1005'];
          const activeRemote = list.filter(o => !mockOrderIds.includes(o.id));
          const currentLocal = this.loadKey<Order[]>('orders', []);
          const { saveIds, deleteIds } = this.getPendingIdsForType('order');
          const mergedList = mergeActiveWindowOrders(activeRemote, currentLocal, saveIds, deleteIds);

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

        const mockOrderIds = ['ord-1001', 'ord-1002', 'ord-1003', 'ord-1004', 'ord-1005'];

        const handleOrderWindowSnapshot = (snapshot: any) => {
          const list: Order[] = [];
          snapshot.forEach((docSnap: any) => {
            list.push(migrateOrderToV2(docSnap.data() as Order));
          });
          const validRemote = list.filter(o => !mockOrderIds.includes(o.id) && this.isValidOrder(o));
          const currentLocal = this.loadKey<Order[]>('orders', []);
          const { saveIds, deleteIds } = this.getPendingIdsForType('order');
          const mergedList = mergeRecordsByUpdatedAt(validRemote, currentLocal, saveIds, deleteIds)
            .sort((a, b) => safeTimestampMs(b.createdAt || b.updatedAt) - safeTimestampMs(a.createdAt || a.updatedAt));

          if (this.hasListChanged(currentLocal, mergedList)) {
            this.saveKey('orders', mergedList);
            window.dispatchEvent(new CustomEvent('laughdry_orders_updated'));
            window.dispatchEvent(new CustomEvent('laughdry_data_changed'));
            window.dispatchEvent(new CustomEvent('laughdry_db_synced'));
          }
        };

        const isIndexError = (error: any): boolean => {
          const code = String(error?.code || '').toLowerCase();
          const msg = String(error?.message || '').toLowerCase();
          return code === 'failed-precondition' || msg.includes('index');
        };

        // 1b. Realtime listener khusus Riwayat Transaksi Dihapus (ordered newest-first, fallback unordered tanpa memotong data baru)
        const deletedOrdersOrderedQuery = cashierBranchScope
          ? query(
              collection(db, parent, 'orders'),
              where('branchId', '==', cashierBranchScope),
              where('status', '==', OrderStatus.DIHAPUS),
              orderBy('createdAt', 'desc'),
              limit(200)
            )
          : query(
              collection(db, parent, 'orders'),
              where('status', '==', OrderStatus.DIHAPUS),
              orderBy('createdAt', 'desc'),
              limit(200)
            );
        const deletedOrdersFallbackQuery = cashierBranchScope
          ? query(
              collection(db, parent, 'orders'),
              where('branchId', '==', cashierBranchScope),
              where('status', '==', OrderStatus.DIHAPUS)
            )
          : query(
              collection(db, parent, 'orders'),
              where('status', '==', OrderStatus.DIHAPUS)
            );
        const unsubDeletedOrders = this.safeOnSnapshot(deletedOrdersOrderedQuery, handleOrderWindowSnapshot, (error) => {
          if (isIndexError(error)) {
            console.warn('[realtime deleted_orders] Index belum tersedia, beralih ke listener tanpa orderBy.');
            const fallbackUnsub = this.safeOnSnapshot(deletedOrdersFallbackQuery, handleOrderWindowSnapshot, (fallbackErr) => {
              this.handleRealtimeError(fallbackErr, "deleted_orders");
            });
            this.unsubscribes.push(fallbackUnsub);
            return;
          }
          this.handleRealtimeError(error, "deleted_orders");
        });
        this.unsubscribes.push(unsubDeletedOrders);

        // 1c. Realtime listener khusus Transaksi Selesai & Dibatalkan (urut completedAt desc agar order lama yang baru selesai tetap masuk realtime)
        const completedOrdersOrderedQuery = cashierBranchScope
          ? query(
              collection(db, parent, 'orders'),
              where('branchId', '==', cashierBranchScope),
              where('status', 'in', [OrderStatus.SELESAI, OrderStatus.DIBATALKAN]),
              orderBy('completedAt', 'desc'),
              limit(300)
            )
          : query(
              collection(db, parent, 'orders'),
              where('status', 'in', [OrderStatus.SELESAI, OrderStatus.DIBATALKAN]),
              orderBy('completedAt', 'desc'),
              limit(300)
            );
        const completedOrdersFallbackQuery = cashierBranchScope
          ? query(
              collection(db, parent, 'orders'),
              where('branchId', '==', cashierBranchScope),
              where('status', 'in', [OrderStatus.SELESAI, OrderStatus.DIBATALKAN])
            )
          : query(
              collection(db, parent, 'orders'),
              where('status', 'in', [OrderStatus.SELESAI, OrderStatus.DIBATALKAN])
            );
        const unsubCompletedOrders = this.safeOnSnapshot(completedOrdersOrderedQuery, handleOrderWindowSnapshot, (error) => {
          if (isIndexError(error)) {
            console.warn('[realtime completed_orders] Index belum tersedia, beralih ke listener tanpa orderBy.');
            const fallbackUnsub = this.safeOnSnapshot(completedOrdersFallbackQuery, handleOrderWindowSnapshot, (fallbackErr) => {
              this.handleRealtimeError(fallbackErr, "completed_orders");
            });
            this.unsubscribes.push(fallbackUnsub);
            return;
          }
          this.handleRealtimeError(error, "completed_orders");
        });
        this.unsubscribes.push(unsubCompletedOrders);
      }

      // 2. Listen to customers (merge per-document, jangan timpa pending writes)
      const unsubCustomers = this.safeOnSnapshot(collection(db, parent, 'customers'), (snapshot) => {
        const list: Customer[] = [];
        snapshot.forEach((docSnap: any) => {
          list.push(docSnap.data() as Customer);
        });
        const mockCustomerIds = ['cust-1', 'cust-2', 'cust-3', 'cust-4', 'cust-5', 'cust-6', 'cust-7'];
        const cleanList = list.filter(c => !mockCustomerIds.includes(c.id));

        const currentLocal = this.loadKey<Customer[]>('customers', []);
        const { saveIds, deleteIds } = this.getPendingIdsForType('customer');
        const mergedCustomers = mergeRecordsByUpdatedAt(cleanList, currentLocal, saveIds, deleteIds);
        if (this.hasListChanged(currentLocal, mergedCustomers)) {
          this.saveKey('customers', mergedCustomers);
          window.dispatchEvent(new CustomEvent('laughdry_data_changed'));
          window.dispatchEvent(new CustomEvent('laughdry_db_synced'));
        }
      }, (error) => {
        this.handleRealtimeError(error, "customers");
      });
      this.unsubscribes.push(unsubCustomers);

      // 3. Listen to expenses (only when permitted and branch-scoped)
      if (canReadExpenses && !missingBranchScope) {
        const unsubExpenses = this.safeOnSnapshot(branchScopedQuery('expenses'), (snapshot) => {
          const list: Expense[] = [];
          snapshot.forEach((docSnap: any) => {
            list.push(docSnap.data() as Expense);
          });
          const mockExpenseIds = ['exp-1', 'exp-2', 'exp-3', 'exp-4', 'exp-5', 'exp-6', 'exp-7'];
          const cleanList = list.filter(e => !mockExpenseIds.includes(e.id));

          const currentLocal = this.loadKey<Expense[]>('expenses', []);
          const { saveIds, deleteIds } = this.getPendingIdsForType('expense');
          const mergedExpenses = mergeRecordsByUpdatedAt(cleanList, currentLocal, saveIds, deleteIds);
          if (JSON.stringify(currentLocal) !== JSON.stringify(mergedExpenses)) {
            this.saveKey('expenses', mergedExpenses);
            window.dispatchEvent(new CustomEvent('laughdry_data_changed'));
            window.dispatchEvent(new CustomEvent('laughdry_db_synced'));
          }
        }, (error) => {
          this.handleRealtimeError(error, "expenses");
        });
        this.unsubscribes.push(unsubExpenses);
      }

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

      // 7. Listen to attendance (branch-scoped for cashiers)
      if (!missingBranchScope) {
        const unsubAttendance = this.safeOnSnapshot(branchScopedQuery('attendance'), (snapshot) => {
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
      }

      // 8. Listen to settings (always merge defaults so receiptElements stay synchronized across Owner & Kasir)
      const unsubSettings = this.safeOnSnapshot(doc(db, parent, 'settings', 'system'), (snapshot) => {
        if (snapshot.exists()) {
          const rawRemote = snapshot.data() as SystemSettings;
          const mergedSettings: SystemSettings = { ...INITIAL_SETTINGS, ...rawRemote };
          const currentLocal = this.loadKey<SystemSettings | null>('settings', null);
          if (JSON.stringify(currentLocal) !== JSON.stringify(mergedSettings)) {
            this.saveKey('settings', mergedSettings);
            const normalized = this.getSettings();
            window.dispatchEvent(new CustomEvent('laughdry_settings_updated', { detail: normalized }));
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

      // 11. Listen to payments ledger (append-only financial truth, branch-scoped for cashiers)
      if (!missingBranchScope) {
        const unsubPayments = this.safeOnSnapshot(branchScopedQuery('payments'), (snapshot) => {
          const list: PaymentRecord[] = [];
          snapshot.forEach(d => list.push(d.data() as PaymentRecord));
          list.sort((a, b) => new Date(b.paidAt || 0).getTime() - new Date(a.paidAt || 0).getTime());
          const currentLocal = this.loadKey<PaymentRecord[]>('payments', []);
          const pMap = new Map<string, PaymentRecord>();
          currentLocal.forEach(p => { if (p.id.startsWith('pay-legacy-')) pMap.set(p.id, p); });
          list.forEach(p => pMap.set(p.id, p));
          const merged = Array.from(pMap.values()).sort((a, b) => new Date(b.paidAt || 0).getTime() - new Date(a.paidAt || 0).getTime());
          if (JSON.stringify(currentLocal) !== JSON.stringify(merged)) {
            this.saveKey('payments', merged);
            window.dispatchEvent(new CustomEvent('laughdry_payments_updated'));
            window.dispatchEvent(new CustomEvent('laughdry_data_changed'));
          }
        }, (error) => {
          this.handleRealtimeError(error, "payments");
        });
        this.unsubscribes.push(unsubPayments);
      }

      // 12. Listen to deposit_mutations ledger
      const unsubDepMuts = this.safeOnSnapshot(collection(db, parent, 'deposit_mutations'), (snapshot) => {
        const list: DepositMutation[] = [];
        snapshot.forEach(d => list.push(d.data() as DepositMutation));
        list.sort((a, b) => new Date(b.date || 0).getTime() - new Date(a.date || 0).getTime());
        const currentLocal = this.loadKey<DepositMutation[]>('deposits', []);
        if (list.length > 0 && JSON.stringify(currentLocal) !== JSON.stringify(list)) {
          this.saveKey('deposits', list);
          window.dispatchEvent(new CustomEvent('laughdry_data_changed'));
        }
      }, (error) => {
        this.handleRealtimeError(error, "deposit_mutations");
      });
      this.unsubscribes.push(unsubDepMuts);

      // 13. Listen to loyalty_mutations ledger
      const unsubLoyMuts = this.safeOnSnapshot(collection(db, parent, 'loyalty_mutations'), (snapshot) => {
        const list: LoyaltyPointMutation[] = [];
        snapshot.forEach(d => list.push(d.data() as LoyaltyPointMutation));
        list.sort((a, b) => new Date(b.date || 0).getTime() - new Date(a.date || 0).getTime());
        const currentLocal = this.loadKey<LoyaltyPointMutation[]>('loyalty', []);
        if (list.length > 0 && JSON.stringify(currentLocal) !== JSON.stringify(list)) {
          this.saveKey('loyalty', list);
          window.dispatchEvent(new CustomEvent('laughdry_data_changed'));
        }
      }, (error) => {
        this.handleRealtimeError(error, "loyalty_mutations");
      });
      this.unsubscribes.push(unsubLoyMuts);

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
