/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

export interface User {
  id: string;
  name: string;
  role: 'owner' | 'karyawan';
  email: string;
  username: string;
  branchId: string;
  permissions?: string[];
  avatar?: string;
  icon?: string;
  authUid?: string;
  authEmail?: string;
  migratedToAuth?: boolean;
  needsPasswordActivation?: boolean;
  allowCrossBranch?: boolean;
}

export interface Branch {
  id: string;
  code?: string;
  name: string;
  address: string;
  phone: string;
  timezone?: string;
  latitude?: number;
  longitude?: number;
}

export interface Service {
  id: string;
  name: string;
  category: 'kiloan' | 'satuan' | 'antar_jemput' | 'antar jemput';
  price: number;
  unit: string; // 'kg' for kiloan, 'pcs' for satuan, 'trip'/'km' for antar jemput
  estimateHours: number; // Janji penyelesaian (contoh: 48 jam untuk reguler, 6 jam ekspres)
  isActive: boolean;
  workflowSteps?: string[]; // Custom workflow steps, e.g. ['Antri', 'Dicuci', 'Disetrika/Dilipat', 'Dikemas', 'Siap Diambil', 'Selesai']
  promiseName?: string; // e.g. 'Reguler' or 'Cepat'
  promiseDurationText?: string; // e.g. '4 hari' or '12 jam'
}

export interface Customer {
  id: string;
  name: string;
  phone: string; // Used for Link Tracking WhatsApp
  address: string;
  depositBalance: number;
  loyaltyPoints: number;
  createdAt: string;
  lastActive: string;
}

export enum OrderStatus {
  ANTRI = 'Antri',
  DICUCI = 'Dicuci',
  DISETRIKA_DILIPAT = 'Disetrika/Dilipat',
  DIKEMAS = 'Dikemas',
  SIAP_DIAMBIL = 'Siap Diambil',
  DISERAHKAN_BELUM_LUNAS = 'Diserahkan (Belum Lunas)',
  SELESAI = 'Selesai',
  PENDING_VOID = 'pending_void',
  DIBATALKAN = 'Dibatalkan',
  DIHAPUS = 'Dihapus',
}

export type PaymentMethod = 'Cash' | 'QRIS' | 'Transfer' | 'Deposit';
export type PaymentKind = 'full' | 'dp' | 'settlement' | 'refund' | 'adjustment';
export type OrderDiscountType = 'manual' | 'carrier_bag' | 'loyalty' | 'promo';

export interface OrderDiscount {
  type: OrderDiscountType;
  label: string;
  amount: number; // integer IDR >= 0
  ratePercent?: number;
  note?: string;
}

export interface PaymentRecord {
  id: string;
  orderId: string;
  invoiceNumber?: string;
  branchId: string;
  amount: number; // integer IDR, negative for refund
  method: PaymentMethod;
  kind: PaymentKind;
  paidAt: string; // ISO string for UI sorting & offline compatibility
  serverPaidAt?: unknown; // Firestore serverTimestamp() when written online
  cashierId: string;
  cashierName?: string;
  shiftId?: string;
  reference?: string;
  proofUrl?: string;
  needsReconciliation?: boolean;
  note?: string;
}

export interface OrderItem {
  id: string;
  serviceId: string;
  serviceName: string;
  price: number;
  quantity: number; // actual weight (kg) or pcs (kept for backward compatibility)
  actualQty?: number;
  billedQty?: number;
  unit?: string;
  category?: string;
  subtotal: number;
}

export interface Order {
  id: string;
  schemaVersion?: number;
  invoiceNumber: string;
  provisionalInvoiceNumber?: string;
  officialInvoiceClaimed?: boolean;
  customerId: string;
  customerName: string;
  customerPhone: string;
  branchId: string;
  items: OrderItem[];
  subtotal?: number;
  discounts?: OrderDiscount[];
  totalDiscount?: number;
  discountNote?: string;
  total?: number;
  totalAmount: number;
  paymentMethod: PaymentMethod;
  paymentStatus: 'Lunas' | 'Belum Lunas' | 'Bayar DP';
  paidAmount?: number;
  remainingAmount?: number;
  downPaymentAmount?: number;
  qrisReference?: string;
  qrisProofUrl?: string;
  needsReconciliation?: boolean;
  status: OrderStatus;
  notes: string;
  clothesCount?: number;
  rating?: number;
  feedback?: string;
  createdAt: string; // timestamp ISO
  updatedAt: string; // timestamp ISO
  estimatedCompletion: string; // timestamp ISO
  completedAt?: string; // timestamp ISO
  paymentDate?: string; // timestamp ISO
  pointsEarned: number;
  pointsRedeemed?: number;
  perfume?: string;
  cashierId?: string;
  cashierName?: string;
  inputCashierName?: string;
  cuciCashierName?: string;
  setrikaCashierName?: string;
  packingCashierName?: string;
  isImported?: boolean;
  handoverMethod?: 'Diambil Langsung' | 'Antar-Jemput';
  itemHandedOver?: boolean;
  handoverAt?: string;
  handoverBy?: string;
  deleteReason?: string;
  deletedAt?: string;
  deletedBy?: string;
  deletedFromStatus?: string;
  restoredAt?: string;
  restoredBy?: string;
  voidRequestedAt?: string;
  voidRequestedBy?: string;
  voidRequestedByName?: string;
  voidReason?: string;
  voidPreviousStatus?: string;
  voidApprovedAt?: string;
  voidApprovedBy?: string;
  voidRejectedReason?: string;
  voidRejectedAt?: string;
  lastCorrectedAt?: string;
  lastCorrectedBy?: string;
  duplicateOverrideReason?: string;
  duplicateOfInvoice?: string;
  lastCorrectionReason?: string;
  trackingToken?: string;
}

export type ExpenseCategory =
  | 'Gaji'
  | 'Listrik'
  | 'Air'
  | 'Sewa'
  | 'Perlengkapan'
  | 'Detergen/Softener'
  | 'Transportasi'
  | 'Maintenance'
  | 'Gas'
  | 'Lainnya';

export interface Expense {
  id: string;
  description: string;
  category: ExpenseCategory;
  amount: number;
  branchId: string;
  date: string; // ISO string
  recordedBy: string; // User ID / name
  paymentMethod?: 'Cash' | 'QRIS' | string;
}

export interface DepositMutation {
  id: string;
  customerId: string;
  customerName: string;
  type: 'top_up' | 'use' | 'refund' | 'adjustment';
  amount: number;
  balanceAfter: number;
  date: string;
  invoiceReference?: string; // If used for paying an invoice
  orderId?: string;
  branchId?: string;
  cashierId?: string;
  note?: string;
}

export interface LoyaltyPointMutation {
  id: string;
  customerId: string;
  customerName: string;
  type: 'add' | 'redeem' | 'restore' | 'reversal' | 'adjustment';
  points: number;
  pointsAfter: number;
  date: string;
  invoiceReference?: string;
  orderId?: string;
  branchId?: string;
  cashierId?: string;
  note?: string;
}

export interface AuditLog {
  id: string;
  userId: string;
  userName: string;
  role: string;
  action: string;
  details: string;
  timestamp: string;
  branchId?: string;
  targetId?: string;
  reason?: string;
  before?: string;
  after?: string;
}

export interface WhatsAppTemplate {
  id: string;
  name: string;
  category: 'nota_layanan' | 'siap_diambil' | 'promo';
  body: string;
}

export interface SystemSettings {
  schemaVersion?: number;
  timezone?: string; // Default: Asia/Jakarta
  logoUrl: string;
  pointsMultiplier: number; // e.g., 1 point per 10,000 IDR spent
  pointsValue: number; // e.g., 1 point = 100 IDR discount contribution
  loyaltyStampsPerFreeWash?: number; // Default: 10
  loyaltyFreeKg?: number; // Default: 3
  carrierBagDiscountPercent?: number; // Default: 5
  minKiloanBillingKg?: number; // Default: 3
  bluetoothPrinterAddress: string;
  paperSize?: 58 | 80;
  branchName?: string;
  branchAddress?: string;
  branchPhone?: string;
  showNotesInReceipt?: boolean;
  showPointsInReceipt?: boolean;
  showBranchPhone?: boolean;
  showEstimatedCompletion?: boolean;
  showCustomerPhoneInReceipt?: boolean;
  showCashierNameInReceipt?: boolean;
  showTermsInReceipt?: boolean;
  showLogoInReceipt?: boolean;
  showHeaderLogoInReceipt?: boolean;
  receiptFontSize?: 'small' | 'medium' | 'large';
  receiptAlignment?: 'left' | 'center';
  customReceiptHeader?: string;
  customReceiptHeaderName?: string;
  customReceiptFooter?: string;
  customReceiptLogo?: string;
  customReceiptLogoImg?: string;
  customReceiptHeaderLogoImg?: string;
  customReceiptPromo?: string;
  receiptElements?: ReceiptElementStyle[];
  elementSpacing?: number; // spacing between elements on physical/thermal receipt in pixels
  // QRIS fields
  qrisType?: 'none' | 'static' | 'dynamic';
  qrisMerchantId?: string;
  qrisStaticQrUrl?: string;
  vercelTrackingUrl?: string;
  accentColor?: string;
  updatedAt?: string;
}

export interface SettingsVersion {
  id: string;
  timestamp: string;
  description: string;
  settings: SystemSettings;
}

export interface ReceiptElementStyle {
  id: string; // e.g., 'header', 'phone', 'invoice', 'date', 'customer', 'custPhone', 'cashier', 'status', 'estimate', 'items', 'total', 'paidState', 'points', 'notes', 'footer', 'logo'
  label: string;
  fontSize: number;
  alignment: 'left' | 'center' | 'right';
  isBold: boolean;
  isVisible: boolean;
  showPrefix?: boolean; // True by default. If false, prefix (e.g. "Cust:") is hidden
  isItalic?: boolean;   // Support italic stylized font modifier
  isVisibleInti?: boolean; // True if printed in "Print Inti" template option
  spacing?: number;     // Fine-grain, pixel-by-pixel individual element control (top spacing/margin)
}

export interface AttendanceRecord {
  id: string;
  userId: string;
  userName: string;
  branchId: string;
  checkIn: string; // ISO date-time string
  checkOut?: string; // Optional ISO date-time string
  workDuration?: number; // Minutes
  status: 'Hadir' | 'Selesai' | 'Ditolak';
  notes?: string;
  latLong?: string; // Optional coordinates for simulation realism
  photoUrl?: string; // Base64 or mock image representation of selfie photo
  startingCashDrawer?: number; // Starting cash input at check-in
  endingCashDrawerInput?: number; // Physical cash input at checkout
  expectedCashBalance?: number; // Calculated cash balance expected by system
  cashDifference?: number; // variance (endingCashDrawerInput - expectedCashBalance)
  reconciliationNotes?: string; // Reason for cash drawer differences
}

export interface PushNotification {
  id: string;
  title: string;
  body: string;
  createdAt: string; // ISO timestamp
  invoiceNumber?: string;
  amount?: number;
  cashierName?: string;
  isRead: boolean;
}



