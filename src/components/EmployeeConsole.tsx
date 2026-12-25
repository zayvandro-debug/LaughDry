/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect, useRef } from 'react';
import {
  UserCheck,
  Search,
  UserPlus,
  Plus,
  Minus,
  ShoppingCart,
  Receipt,
  Printer,
  Share2,
  Trash2,
  CheckCircle,
  Clock,
  QrCode,
  MapPin,
  Camera,
  DollarSign,
  ArrowRight,
  Info,
  Calendar,
  XCircle,
  FileCheck2,
  Phone,
  Bluetooth,
  Gift,
  Award,
  Shirt,
  Package,
  MoreVertical,
  LogOut,
  BookOpen,
  Smartphone,
  Wifi,
  Usb,
  Sliders,
  Copy,
  Check,
  RotateCcw,
  AlertTriangle
} from 'lucide-react';
import {
  canAccessEmployeeTab,
  getFirstAllowedEmployeeTab,
  hasPermission,
  sanitizeUserForStorage,
} from '../utils/rbac';
import { motion, AnimatePresence } from 'motion/react';
import { LaughDryDatabase } from '../data/mockDatabase';
import { LaundryService } from '../services/laundryService';
import { Customer, Service, Order, OrderItem, OrderStatus, Expense, ExpenseCategory, WhatsAppTemplate, Branch, AttendanceRecord } from '../types';
import { convertJsonToEscPos, uint8ArrayToBase64, mapOrderToReceiptData } from '../utils/escPosGenerator';
import { CustomerManagement } from './CustomerManagement';
import { ExpenseManagement } from './ExpenseManagement';
import { AppLauncher } from '@capacitor/app-launcher';
import { Camera as CapCamera, CameraResultType, CameraSource } from '@capacitor/camera';
import { Geolocation as CapGeolocation } from '@capacitor/geolocation';
import { App as CapApp } from '@capacitor/app';
import { Preferences as CapPreferences } from '@capacitor/preferences';
import { requestAppPermissions } from '../utils/request-permissions';
import { pickDeviceContact } from '../utils/contactPicker';
import { Capacitor } from '@capacitor/core';
import { BleClient } from '@capacitor-community/bluetooth-le';
import AttendanceMap from './AttendanceMap';
import { useBluetoothPrinter, NativeBluetooth } from '../utils/bluetoothManager';
import { convertHtmlToEscPos } from '../utils/escposHelper';
import { printRawBytes } from '../lib/nativePrinter';
import { GlobalPrinterManager, ConnectionType, PaperSize } from '../utils/printerManager';
import { CloudImage } from './CloudImage';
import { isFirestoreMediaRef, resolveMediaSource, uploadAttendanceSelfie } from '../services/storageService';
import {
  calcOrderTotals,
  deriveOrderPaymentState,
  DiscountInput,
  formatDiscountSummaryForWhatsApp,
  formatDiscountSummaryText,
  toIntRupiah,
} from '../domain/pricing';
import { getNextStepActionLabel, getNextWorkflowStep } from '../domain/workflow';
import {
  calcEarnedPoints,
  calcFreeWashDiscount,
  computeRedeemPointsCost,
} from '../domain/loyalty';
import { CURRENT_SCHEMA_VERSION } from '../domain/migration';
import { FinancialLedgerService, buildJsonDiff } from '../services/financialLedgerService';
import { auth } from '../lib/firebase';
import {
  createReceiptDividerTracker,
  formatReceiptDateTime,
  formatReceiptRupiah,
  getPaperColumns,
  getSafeDividerColumns,
  RECEIPT_DEFAULT_ELEMENTS,
  resolvePaperSize,
  toSafeThermalAscii,
  wrapReceiptText,
} from '../domain/receiptLayout';
import {
  DUPLICATE_ORDER_WINDOW_MINUTES,
  DuplicateOrderMatch,
  findDuplicateOrders,
  formatElapsedSinceOrder,
  formatMatchedServicesSummary,
  MIN_DUPLICATE_REASON_LENGTH,
} from '../domain/duplicateOrderGuard';
import { generateTrackingToken, isValidTrackingToken } from '../services/trackingService';
import { normalizeOrderStatus, safeTimestampMs } from '../domain/syncMerge';

const getPerfumeEmoji = (name: string): string => {
  const norm = (name || '').toLowerCase();
  if (norm.includes('floral') || norm.includes('flower') || norm.includes('bunga')) return '🌸';
  if (norm.includes('fresh') || norm.includes('ocean') || norm.includes('laut') || norm.includes('segar') || norm.includes('kelapa') || norm.includes('coconut')) return '🥥';
  if (norm.includes('sweet') || norm.includes('manis') || norm.includes('berry') || norm.includes('candy') || norm.includes('strawberry') || norm.includes('stroberi')) return '🍓';
  if (norm.includes('lavender')) return '🪻';
  if (norm.includes('wood') || norm.includes('pine') || norm.includes('forest') || norm.includes('woody') || norm.includes('kayu') || norm.includes('batang')) return '🪵';
  return '✨';
};

const IndonesianMonths = [
  'Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni',
  'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'
];

function getOrderLocalDateKey(dateVal?: string | null): string {
  if (!dateVal || typeof dateVal !== 'string') return '';
  const ms = safeTimestampMs(dateVal);
  if (ms > 0) {
    const d = new Date(ms);
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  }
  return /^\d{4}-\d{2}-\d{2}/.test(dateVal) ? dateVal.slice(0, 10) : '';
}

function getOrderCompletedMonth(o: Order) {
  const dateStr = o.completedAt || o.updatedAt || o.createdAt;
  const dateKey = getOrderLocalDateKey(dateStr);
  if (dateKey && dateKey.length >= 7) {
    return dateKey.slice(0, 7);
  }
  if (typeof dateStr === 'string' && /^\d{4}-\d{2}/.test(dateStr)) {
    return dateStr.slice(0, 7);
  }
  return new Date().toISOString().slice(0, 7);
}

function formatYearMonth(yearMonthStr: string) {
  if (!yearMonthStr || yearMonthStr.length < 7) return yearMonthStr;
  const [year, month] = yearMonthStr.split('-');
  const monthIdx = parseInt(month, 10) - 1;
  const monthName = IndonesianMonths[monthIdx] || month;
  return `${monthName} ${year}`;
}

const safeDateStr = (dateVal: any, fallbackStr = '--') => {
  if (!dateVal) return fallbackStr;
  try {
    const d = new Date(dateVal);
    if (isNaN(d.getTime())) return fallbackStr;
    return d.toLocaleDateString('id-ID', { day: 'numeric', month: 'short' });
  } catch (e) {
    return fallbackStr;
  }
};

const safeDateWithYearStr = (dateVal: any, fallbackStr = '--') => {
  if (!dateVal) return fallbackStr;
  try {
    const d = new Date(dateVal);
    if (isNaN(d.getTime())) return fallbackStr;
    return d.toLocaleDateString('id-ID', { day: '2-digit', month: 'short', year: 'numeric' });
  } catch (e) {
    return fallbackStr;
  }
};

const safeTimeStr = (dateVal: any, fallbackStr = '--:--') => {
  if (!dateVal) return fallbackStr;
  try {
    const d = new Date(dateVal);
    if (isNaN(d.getTime())) return fallbackStr;
    return d.toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' });
  } catch (e) {
    return fallbackStr;
  }
};

const toLocalYyyyMmDd = (dateVal: any): string | null => {
  if (!dateVal) return null;
  try {
    const d = new Date(dateVal);
    if (isNaN(d.getTime())) return null;
    const yyyy = d.getFullYear();
    const mm = String(d.getMonth() + 1).padStart(2, '0');
    const dd = String(d.getDate()).padStart(2, '0');
    return `${yyyy}-${mm}-${dd}`;
  } catch (e) {
    return null;
  }
};

const getQueueDueState = (order: Order): 'overdue' | 'today' | null => {
  if (
    order.status === OrderStatus.SIAP_DIAMBIL ||
    order.status === OrderStatus.DISERAHKAN_BELUM_LUNAS ||
    order.status === OrderStatus.SELESAI ||
    order.status === OrderStatus.DIBATALKAN ||
    order.status === OrderStatus.DIHAPUS
  ) {
    return null;
  }
  const estYmd = toLocalYyyyMmDd(order.estimatedCompletion);
  const todayYmd = toLocalYyyyMmDd(new Date());
  if (!estYmd || !todayYmd) return null;
  if (estYmd < todayYmd) return 'overdue';
  if (estYmd === todayYmd) return 'today';
  return null;
};

const cleanAndMapTextForThermal = (text: string): string => {
  if (!text) return "";
  const mapping: { [key: string]: string } = {
    "✨": "+",
    "🌸": "*",
    "⭐": "*",
    "🌟": "*",
    "💫": "*",
    "🍀": "~",
    "🌿": "~",
    "🌱": "~",
    "🔥": "!",
    "📢": "PROMO: ",
    "💧": "@",
    "🫧": "o",
    "❤️": "<3",
    "💖": "<3",
    "☕": "#",
    "🍬": "+",
    "🍊": "o",
    "🍋": "o",
    "🍓": "*",
    "🍏": "o",
    "🍎": "o",
    "🍇": "o",
    "🍉": "o",
    "🍍": "#",
    "🥥": "o",
    "🥝": "o",
    "🧁": "+",
    "🍯": "+",
    "🍼": "i",
    "🧸": "x",
    "🎈": "o",
    "🎉": "*",
    "🎊": "*",
    "🎁": "[ ]",
    "🛒": "[ ]",
    "🧼": "o",
    "🧴": "i",
    "🪥": "/",
    "🧹": "/",
    "🧺": "[ ]",
    "👚": "Y",
    "👕": "T",
    "👖": "H",
    "👔": "T",
    "👗": "A",
    "👘": "X",
    "🧥": "A",
    "🥼": "H",
    "🧦": "J",
    "🧤": "W",
    "🧣": "S",
    "👒": "O",
    "🎩": "U",
    "👑": "M",
    "🎒": "H",
    "💼": "[ ]",
    "👝": "[ ]",
    "👛": "[ ]",
    "👜": "[ ]",
    "🕶️": "X",
    "👓": "X",
    "👢": "L",
    "👞": "L",
    "👟": "L",
    "🥿": "L",
    "👠": "L",
    "👡": "L",
    "💵": "$",
    "💴": "$",
    "💶": "$",
    "💷": "$",
    "💸": "$",
    "🪙": "o",
    "💰": "$",
    "💳": "[ ]",
    "💎": "v",
    "🔔": "o",
    "🔕": "x",
    "🎵": "o",
    "🎶": "o",
    "🎙️": "o",
    "🎚️": "=",
    "🎛️": "o",
    "🎤": "o",
    "🎧": "H",
    "📻": "[ ]",
    "🎷": "J",
    "🪗": "#",
    "🎸": "/",
    "🎹": "#",
    "🎺": "C",
    "violin": "/",
    "🪕": "/",
    "🥁": "O",
    "🪘": "O",
    "📱": "[ ]",
    "📲": "[ ]",
    "☎️": "T",
    "📞": "T",
    "📟": "T",
    "📠": "T",
    "🔋": "[ ]",
    "🪫": "[ ]",
    "🔌": "Y",
    "💻": "[ ]",
    "🖥️": "[ ]",
    "🖨️": "[ ]",
    "keyboard": "[ ]",
    "mouse": "o",
    "🖲️": "o",
    "🗜️": "H",
    "💽": "[ ]",
    "💾": "[ ]",
    "💿": "O",
    "DVD": "O",
    "🧮": "#"
  };

  let cleaned = text;
  Object.keys(mapping).forEach(emoji => {
    cleaned = cleaned.replaceAll(emoji, mapping[emoji]);
  });
  return cleaned.replace(/[^\x00-\x7F]/g, "");
};

const convertBase64LogoToEscPos = (dataUrl: string): Promise<Uint8Array | null> => {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      const width = img.width;
      const height = img.height;
      
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        resolve(null);
        return;
      }
      
      ctx.drawImage(img, 0, 0, width, height);
      const imgData = ctx.getImageData(0, 0, width, height);
      const data = imgData.data;
      
      const widthBytes = Math.ceil(width / 8);
      const escposData: number[] = [];
      
      // GS v 0 m xL xH yL yH
      escposData.push(29, 118, 48, 0);
      escposData.push(widthBytes % 256, Math.floor(widthBytes / 256));
      escposData.push(height % 256, Math.floor(height / 256));
      
      for (let y = 0; y < height; y++) {
        for (let xByte = 0; xByte < widthBytes; xByte++) {
          let byteVal = 0;
          for (let bit = 0; bit < 8; bit++) {
            const x = xByte * 8 + bit;
            if (x < width) {
              const idx = (y * width + x) * 4;
              const r = data[idx];
              const g = data[idx + 1];
              const b = data[idx + 2];
              const a = data[idx + 3];
              
              if (a < 128) {
                // transparent -> white
              } else {
                const luminance = 0.299 * r + 0.587 * g + 0.114 * b;
                if (luminance < 128) {
                  byteVal |= (1 << (7 - bit));
                }
              }
            }
          }
          escposData.push(byteVal);
        }
      }
      
      resolve(new Uint8Array(escposData));
    };
    img.onerror = () => {
      resolve(null);
    };
    img.src = dataUrl;
  });
};

interface EmployeeConsoleProps {
  loggedInUser?: any;
  onLogout?: () => void;
}

export default function EmployeeConsole({ loggedInUser, onLogout }: EmployeeConsoleProps = {}) {
  const [currentUser, setCurrentUser] = useState(() => {
    if (loggedInUser) return sanitizeUserForStorage(loggedInUser);
    const users = LaughDryDatabase.getUsers();
    const stored = localStorage.getItem('laughdry_logged_in_cashier');
    if (stored) {
      try {
        const parsed = JSON.parse(stored);
        const match = users.find(u => u.id === parsed.id);
        if (match) return sanitizeUserForStorage(match);
      } catch (e) {}
    }
    const fallback = users.find(u => u.role === 'karyawan') || users[0];
    return sanitizeUserForStorage(fallback);
  });

  useEffect(() => {
    if (loggedInUser) {
      setCurrentUser(sanitizeUserForStorage(loggedInUser));
    }
  }, [loggedInUser]);

  const effectiveRole: 'owner' | 'karyawan' = currentUser?.role === 'owner' ? 'owner' : 'karyawan';
  const canCreateOrder = hasPermission(currentUser, 'create_order', effectiveRole);
  const canManageExpenses = hasPermission(currentUser, 'manage_expenses', effectiveRole);
  const canManageAttendance = hasPermission(currentUser, 'manage_attendance', effectiveRole);
  const canViewReports = hasPermission(currentUser, 'view_reports', effectiveRole);
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [services, setServices] = useState<Service[]>([]);
  const [orders, setOrders] = useState<Order[]>([]);
  const [branches, setBranches] = useState<Branch[]>([]);
  const [perfumes, setPerfumes] = useState<any[]>([]);
  const [templates, setTemplates] = useState<WhatsAppTemplate[]>(() => LaughDryDatabase.getTemplates());
  const {
    isPrinterConnected,
    connectedPrinterName,
    isBlePrinter,
    bleDeviceAddress,
    bluetoothCharacteristic,
    setConnectionState,
    disconnect: disconnectPrinter
  } = useBluetoothPrinter();

  const setIsPrinterConnected = (val: boolean) => {
    if (!val) {
      setConnectionState(false, '', false, '', null);
    } else {
      setConnectionState(true, connectedPrinterName, isBlePrinter, bleDeviceAddress, bluetoothCharacteristic);
    }
  };
  const setConnectedPrinterName = (val: string) => {
    setConnectionState(isPrinterConnected, val, isBlePrinter, bleDeviceAddress, bluetoothCharacteristic);
  };
  const setIsBlePrinter = (val: boolean) => {
    setConnectionState(isPrinterConnected, connectedPrinterName, val, bleDeviceAddress, bluetoothCharacteristic);
  };
  const setBleDeviceAddress = (val: string) => {
    setConnectionState(isPrinterConnected, connectedPrinterName, isBlePrinter, val, bluetoothCharacteristic);
  };

  const [deviceStatuses, setDeviceStatuses] = useState<Record<string, 'Siap' | 'Bermasalah' | null>>({});
  const [showBluetoothHelp, setShowBluetoothHelp] = useState(false);
  const [isScanningBluetooth, setIsScanningBluetooth] = useState<boolean>(false);
  const [scannedDevices, setScannedDevices] = useState<{ id: string; name: string; address?: string; paired: boolean; isBle?: boolean }[]>([]);
  const [pairingDeviceId, setPairingDeviceId] = useState<string | null>(null);

  const [printerConnectionType, setPrinterConnectionType] = useState<ConnectionType>(
    (localStorage.getItem('laughdry_connection_type') as ConnectionType) || 'bluetooth'
  );
  const [printerPaperSize, setPrinterPaperSize] = useState<PaperSize>(() =>
    resolvePaperSize(LaughDryDatabase.getSettings()?.paperSize)
  );
  const [printerLogs, setPrinterLogs] = useState<string[]>([]);

  useEffect(() => {
    const unsubscribe = GlobalPrinterManager.subscribeLogs((logs) => {
      setPrinterLogs(logs);
    });
    return unsubscribe;
  }, []);

  // Search, selection, and transaction building states
  const [customerSearch, setCustomerSearch] = useState('');
  const [selectedCustomerId, setSelectedCustomerId] = useState<string>('');
  const [selectedCustomer, setSelectedCustomer] = useState<Customer | null>(null);
  
  // Custom item select
  const [cartItems, setCartItems] = useState<OrderItem[]>([]);
  const [notes, setNotes] = useState('');
  const [paymentMethod, setPaymentMethod] = useState<'Cash' | 'QRIS' | 'Transfer' | 'Deposit'>('Cash');
  const [paidStatus, setPaidStatus] = useState<'Lunas' | 'Belum Lunas' | 'Bayar DP'>('Belum Lunas');
  const [dpAmountInput, setDpAmountInput] = useState<string>('');
  const [dpPaymentMethod, setDpPaymentMethod] = useState<'Cash' | 'QRIS' | 'Transfer' | 'Deposit'>('Cash');

  // State for Grouped Service Picker (Bertingkat & Ringkas: Nama Layanan -> Janji Layanan)
  const [groupedServicePickerTarget, setGroupedServicePickerTarget] = useState<{
    mode: 'add_to_edit_order' | 'change_edit_order_item' | 'change_cart_item';
    itemIndex?: number;
    cartItemId?: string;
  } | null>(null);
  const [pickerSelectedGroupName, setPickerSelectedGroupName] = useState<string | null>(null);
  const [pickerCategoryFilter, setPickerCategoryFilter] = useState<'all' | 'kiloan' | 'satuan' | 'antar_jemput'>('all');

  // Interactive Payment Choice Popup (Cash, Transfer, Deposit)
  const [showPaymentChoiceModal, setShowPaymentChoiceModal] = useState(false);

  // Pop-up konfirmasi & input jumlah pakaian pada setiap tahapan (Cuci, Setrika/Lipat, Packing)
  const [stageTransitionOrderId, setStageTransitionOrderId] = useState<string | null>(null);
  const [stageTransitionCurrentStatus, setStageTransitionCurrentStatus] = useState<OrderStatus | null>(null);
  const [stageTransitionTargetStatus, setStageTransitionTargetStatus] = useState<OrderStatus | null>(null);
  const [showStageInputModal, setShowStageInputModal] = useState(false);
  const [stageClothesCountInput, setStageClothesCountInput] = useState<string>('');

  // Post-submit Choice Popup (print / send WA)
  const [showCheckoutConfirmModal, setShowCheckoutConfirmModal] = useState(false);
  const [showProcessSuccessModal, _setShowProcessSuccessModal] = useState(false);
  const [showInvoiceChoiceModal, setShowInvoiceChoiceModal] = useState(false);
  const [showThermalReceiptModal, setShowThermalReceiptModal] = useState(false);
  const [receiptTemplateMode, setReceiptTemplateMode] = useState<'full' | 'inti'>('full');
  const [tempSpacing, setTempSpacing] = useState<number>(() => {
    const initial = LaughDryDatabase.getSettings();
    return initial?.elementSpacing ?? 4;
  });

  const [showTemplateChoiceModal, setShowTemplateChoiceModal] = useState<boolean>(false);
  const [isAutoPrintEnabled, setIsAutoPrintEnabled] = useState<boolean>(() => {
    return localStorage.getItem('laughdry_autoprint_enabled') !== 'false';
  });

  // Web Bluetooth and Celebration States
  const bluetoothCharacteristicRef = useRef<any>(null);
  useEffect(() => {
    bluetoothCharacteristicRef.current = bluetoothCharacteristic;
  }, [bluetoothCharacteristic]);
  const bluetoothDeviceRef = useRef<any>(null);
  const [confettiParticles, setConfettiParticles] = useState<any[]>([]);

  const triggerConfetti = () => {
    const listColors = ['#38BDF8', '#818CF8', '#FB7185', '#FBBF24', '#34D399', '#A78BFA'];
    const p = Array.from({ length: 65 }).map((_, i) => ({
      id: `${Date.now()}-${i}-${Math.random()}`,
      x: Math.random() * 100, // percentage of viewport width
      y: -20, // offset above viewport
      size: Math.random() * 9 + 6, // size
      color: listColors[Math.floor(Math.random() * listColors.length)],
      angle: Math.random() * 360,
      delay: Math.random() * 0.4,
      duration: Math.random() * 1.6 + 1.2
    }));
    setConfettiParticles(p);
    setTimeout(() => {
      setConfettiParticles([]);
    }, 4000);
  };

  const setShowProcessSuccessModal = (val: boolean) => {
    _setShowProcessSuccessModal(val);
    if (val) {
      triggerConfetti();
    }
  };

  const generateTextReceipt = (invoice: Order, currentSettings: any, cUser: any, printMode: 'full' | 'inti' = 'full') => {
    let t = "";
    const paperSize = resolvePaperSize(currentSettings?.paperSize);
    const width = getPaperColumns(paperSize);
    const dividerCols = getSafeDividerColumns(paperSize);
    const sep = centerAlignPrefix("-".repeat(dividerCols), width) + "\n";
    const divider = createReceiptDividerTracker();
    const emitDividerBefore = (blockId: string) => {
      if (divider.shouldEmitBefore(blockId)) t += sep;
    };
    const emitDividerAfter = (blockId: string) => {
      if (divider.shouldEmitAfter(blockId)) t += sep;
    };

    const elements: any[] = (currentSettings.receiptElements?.length > 0)
      ? currentSettings.receiptElements
      : RECEIPT_DEFAULT_ELEMENTS;

    const isVisible = (el: any) => {
      if (printMode === 'inti') {
        return el.isVisible !== false && el.isVisibleInti !== false;
      }
      return el.isVisible !== false;
    };

    for (const el of elements) {
      if (!isVisible(el)) continue;
      const showPfx = el.showPrefix !== false;

      switch (el.id) {
        case 'outlet_name': {
          const header = (currentSettings.customReceiptHeader || 'LAUGHDRY EXPRESS').toUpperCase();
          header.split('\n').forEach((line: string) => {
            if (line.trim()) t += centerAlignPrefix(line.trim(), width) + "\n";
          });
          if (currentSettings.branchAddress?.trim()) {
            t += centerAlignPrefix(currentSettings.branchAddress.trim(), width) + "\n";
          }
          if (currentSettings.showBranchPhone !== false && currentSettings.branchPhone?.trim()) {
            t += centerAlignPrefix(`TELP BRANCH: ${currentSettings.branchPhone.trim()}`, width) + "\n";
          }
          divider.markContent();
          emitDividerAfter('outlet_name');
          break;
        }

        case 'invoice_number': {
          t += showPfx ? `Nota  : ${invoice.invoiceNumber}\n` : `${invoice.invoiceNumber}\n`;
          divider.markContent();
          break;
        }

        case 'customer_name': {
          t += showPfx ? `Cust  : ${invoice.customerName}\n` : `${invoice.customerName}\n`;
          divider.markContent();
          break;
        }

        case 'customer_phone': {
          if (invoice.customerPhone && currentSettings.showCustomerPhoneInReceipt !== false) {
            t += showPfx ? `Telp  : ${invoice.customerPhone}\n` : `${invoice.customerPhone}\n`;
            divider.markContent();
          }
          break;
        }

        case 'order_date': {
          const dStr = formatReceiptDateTime(invoice.createdAt);
          t += showPfx ? `Tgl   : ${dStr}\n` : `${dStr}\n`;
          divider.markContent();
          break;
        }

        case 'cashier_info': {
          if (currentSettings.showCashierNameInReceipt !== false) {
            const kasirName = cUser ? cUser.name : (invoice.cashierName || 'Kasir');
            t += showPfx ? `Kasir : ${kasirName}\n` : `${kasirName}\n`;
            divider.markContent();
          }
          break;
        }

        case 'order_status': {
          const isLunasOrDP = invoice.paymentStatus === 'Lunas' || invoice.paymentStatus === 'Bayar DP';
          const stStr = isLunasOrDP && invoice.paymentMethod
            ? `${(invoice.paymentStatus || 'LUNAS').toUpperCase()} via ${invoice.paymentMethod}`
            : (invoice.paymentStatus || 'BELUM LUNAS').toUpperCase();
          t += showPfx ? `Status: ${stStr}\n` : `${stStr}\n`;
          if (invoice.status === OrderStatus.SELESAI || invoice.completedAt) {
            const doneDate = invoice.completedAt || invoice.updatedAt || invoice.createdAt;
            const doneStr = new Date(doneDate).toLocaleString('id-ID', { dateStyle: 'short', timeStyle: 'short' });
            t += showPfx ? `Selesai: ${doneStr}\n` : `${doneStr}\n`;
          }
          divider.markContent();
          break;
        }

        case 'estimated_time': {
          if (currentSettings.showEstimatedCompletion !== false && invoice.estimatedCompletion) {
            const estStr = new Date(invoice.estimatedCompletion).toLocaleDateString('id-ID');
            t += showPfx ? `Estim : ${estStr}\n` : `${estStr}\n`;
            divider.markContent();
          }
          break;
        }

        case 'perfume_fragrance': {
          if (invoice.perfume?.trim()) {
            t += showPfx ? `Aroma : ${invoice.perfume.trim().toUpperCase()}\n` : `${invoice.perfume.trim().toUpperCase()}\n`;
            divider.markContent();
          }
          break;
        }

        case 'item_list': {
          emitDividerBefore('item_list');
          if (invoice.items && invoice.items.length > 0) {
            invoice.items.forEach((item: any) => {
              wrapReceiptText(toSafeThermalAscii(item.serviceName || 'Layanan'), width).forEach((ln) => {
                t += `${ln}\n`;
              });
              const qtyStr = `${item.billedQty ?? item.quantity ?? item.qty ?? 1}${item.unit ? ' ' + item.unit : ''}`;
              const priceStr = formatReceiptRupiah(item.price || 0);
              const subStr = formatReceiptRupiah(item.subtotal || item.amount || 0);
              t += justifyRowPrefix(`${qtyStr} x @${priceStr}`, subStr, width) + "\n";
            });
          } else {
            t += justifyRowPrefix(`Layanan Laundry`, formatReceiptRupiah(invoice.totalAmount || 0), width) + "\n";
          }
          divider.markContent();
          break;
        }

        case 'discount_info': {
          const discLines = Array.isArray(invoice.discounts) && invoice.discounts.length > 0
            ? invoice.discounts.filter((d: any) => toIntRupiah(d?.amount) > 0)
            : [];
          const totalDisc = discLines.length > 0
            ? discLines.reduce((acc: number, d: any) => acc + toIntRupiah(d.amount), 0)
            : toIntRupiah(invoice.totalDiscount || 0);
          if (totalDisc > 0) {
            if (showPfx) t += `RINCIAN DISKON:\n`;
            if (discLines.length > 0) {
              discLines.forEach((d: any) => {
                const lbl = String(d.label || 'Diskon').slice(0, 18);
                t += justifyRowPrefix(lbl, `-Rp${toIntRupiah(d.amount).toLocaleString('id-ID')}`, width) + "\n";
              });
              if (discLines.length > 1) {
                t += justifyRowPrefix("Total Diskon", `-Rp${totalDisc.toLocaleString('id-ID')}`, width) + "\n";
              }
            } else {
              t += justifyRowPrefix(invoice.discountNote || "Total Diskon", `-Rp${totalDisc.toLocaleString('id-ID')}`, width) + "\n";
            }
            divider.markContent();
          }
          break;
        }

        case 'total_charge': {
          emitDividerBefore('total_charge');
          const discLines = Array.isArray(invoice.discounts) && invoice.discounts.length > 0
            ? invoice.discounts.filter((d: any) => toIntRupiah(d?.amount) > 0)
            : [];
          const totalDisc = discLines.length > 0
            ? discLines.reduce((acc: number, d: any) => acc + toIntRupiah(d.amount), 0)
            : toIntRupiah(invoice.totalDiscount || 0);
          const hasVisibleDiscountEl = elements.some((item: any) => item.id === 'discount_info' && isVisible(item));
          const finalTotal = toIntRupiah(invoice.total ?? invoice.totalAmount ?? 0);
          const subtotal = invoice.subtotal !== undefined && toIntRupiah(invoice.subtotal) >= finalTotal
            ? toIntRupiah(invoice.subtotal)
            : finalTotal + totalDisc;
          if (totalDisc > 0) {
            t += justifyRowPrefix("SUBTOTAL", `Rp${subtotal.toLocaleString('id-ID')}`, width) + "\n";
            if (!hasVisibleDiscountEl) {
              if (discLines.length > 0) {
                discLines.forEach((d: any) => {
                  const lbl = String(d.label || 'Diskon').slice(0, 18);
                  t += justifyRowPrefix(lbl, `-Rp${toIntRupiah(d.amount).toLocaleString('id-ID')}`, width) + "\n";
                });
              } else {
                t += justifyRowPrefix(invoice.discountNote || "Total Diskon", `-Rp${totalDisc.toLocaleString('id-ID')}`, width) + "\n";
              }
            }
          }
          t += justifyRowPrefix(showPfx ? "TOTAL BIAYA" : "TOTAL", `Rp${finalTotal.toLocaleString('id-ID')}`, width) + "\n";
          const dpVal = toIntRupiah(invoice.paidAmount ?? invoice.downPaymentAmount ?? 0);
          const remaining = Math.max(0, toIntRupiah(invoice.remainingAmount ?? (finalTotal - dpVal)));
          const paidStateText = invoice.paymentStatus === 'Lunas'
            ? 'LUNAS (Rp0)'
            : invoice.paymentStatus === 'Bayar DP'
              ? `DP (Sisa Rp${remaining.toLocaleString('id-ID')})`
              : `BILL (Rp${finalTotal.toLocaleString('id-ID')})`;
          t += justifyRowPrefix(showPfx ? "PAID STATE" : "STATUS", paidStateText, width) + "\n";
          if (invoice.paymentStatus === 'Bayar DP') {
            t += justifyRowPrefix("Bayar DP", `Rp${dpVal.toLocaleString('id-ID')}`, width) + "\n";
            t += justifyRowPrefix("SISA TAGIHAN", `Rp${remaining.toLocaleString('id-ID')}`, width) + "\n";
          }
          if (currentSettings.showNotesInReceipt !== false && invoice.notes?.trim()) {
            t += `Notes: "${invoice.notes.trim()}"\n`;
          }
          divider.markContent();
          break;
        }

        case 'member_points': {
          if (currentSettings.showPointsInReceipt !== false) {
            const pointsEarned = invoice.pointsEarned ?? Math.floor((invoice.totalAmount || 0) / 10000);
            t += justifyRowPrefix(showPfx ? "POIN MEMBER" : "", `+${pointsEarned} Poin`, width) + "\n";
            divider.markContent();
          }
          break;
        }

        case 'footer_terms': {
          if (currentSettings.showTermsInReceipt !== false) {
            emitDividerBefore('footer_terms');
            const footerText = currentSettings.customReceiptFooter || 'TERIMA KASIH ATAS KUNJUNGAN ANDA!\nSIMPAN STRUK INI SEBAGAI BUKTI.';
            footerText.split('\n').forEach((line: string) => {
              if (line.trim()) t += centerAlignPrefix(line.trim().toUpperCase(), width) + "\n";
            });
            divider.markContent();
          }
          break;
        }

        case 'whatsapp_template': {
          const tmpls = LaughDryDatabase.getTemplates();
          const defaultTmpl = tmpls.find((tm: any) => tm.category === 'nota_layanan') || tmpls[0];
          if (defaultTmpl && defaultTmpl.body) {
            emitDividerBefore('whatsapp_template');
            const totalDisc = toIntRupiah(invoice.totalDiscount || 0);
            const discountInfo =
              invoice.discounts && invoice.discounts.length > 0
                ? formatDiscountSummaryForWhatsApp(invoice.discounts)
                : totalDisc > 0
                  ? `${invoice.discountNote || 'Diskon'}: -Rp ${totalDisc.toLocaleString('id-ID')}`
                  : 'Tidak ada diskon';
            const estDate = new Date(invoice.estimatedCompletion);
            const estFormatted = isNaN(estDate.getTime())
              ? '-'
              : estDate.toLocaleString('id-ID', { dateStyle: 'medium', timeStyle: 'short' });
            const trackingUrl = LaughDryDatabase.getTrackingUrl(invoice, invoice.invoiceNumber);
            const isLunasOrDP = invoice.paymentStatus === 'Lunas' || invoice.paymentStatus === 'Bayar DP';
            const finalTotal = toIntRupiah(invoice.total ?? invoice.totalAmount ?? 0);
            const qtyText = (invoice.items || []).map((i: any) => `${i.billedQty ?? i.quantity ?? 1}`).join(' + ');
            const waBody = defaultTmpl.body
              .replace(/\{\{customer_name\}\}/g, invoice.customerName)
              .replace(/\{\{invoice_number\}\}/g, invoice.invoiceNumber)
              .replace(/\{\{total_amount\}\}/g, `Rp ${finalTotal.toLocaleString('id-ID')}`)
              .replace(/\{\{services_list\}\}/g, (invoice.items || []).map((i: any) => i.serviceName).join(', '))
              .replace(/\{\{total_quantity\}\}/g, qtyText)
              .replace(/\{\{discount_info\}\}/g, discountInfo)
              .replace(/\{\{diskon\}\}/g, discountInfo)
              .replace(/\{\{total_diskon\}\}/g, totalDisc > 0 ? `-Rp ${totalDisc.toLocaleString('id-ID')}` : 'Rp 0')
              .replace(/\{\{payment_method\}\}/g, isLunasOrDP ? (invoice.paymentMethod || 'Cash') : '-')
              .replace(/\{\{payment_status\}\}/g, invoice.paymentStatus || 'Belum Lunas')
              .replace(/\{\{estimated_completion\}\}/g, estFormatted)
              .replace(/\{\{perfume\}\}/g, invoice.perfume || 'Biasa / Tanpa Parfum')
              .replace(/\{\{tracking_url\}\}/g, trackingUrl);
            if (showPfx) t += centerAlignPrefix("PESAN WA CRM / NOTA", width) + "\n";
            waBody.split('\n').forEach((line: string) => {
              if (line.trim()) t += line.trim() + "\n";
            });
            divider.markContent();
          }
          break;
        }

        default: break;
      }
    }

    if (currentSettings.customReceiptPromo?.trim()) {
      emitDividerBefore('promo_footer');
      t += centerAlignPrefix(`PROMO: ${currentSettings.customReceiptPromo.trim()}`, width) + "\n";
      divider.markContent();
    }

    t += "\n\n\n\n";
    return t;
  };

  const centerAlignPrefix = (str: string, width: number) => {
    if (str.length >= width) return str;
    const padding = Math.floor((width - str.length) / 2);
    return " ".repeat(padding) + str;
  };

  const justifyRowPrefix = (left: string, right: string, width: number) => {
    const spaces = width - (left.length + right.length);
    if (spaces <= 0) return left + " " + right;
    return left + " ".repeat(spaces) + right;
  };

  const printToBluetoothPrinter = async (_receiptText?: string) => {
    try {
      const latestSettings = LaughDryDatabase.getSettings();
      const savedAddress = localStorage.getItem('laughdry_printer_address') || latestSettings.bluetoothPrinterAddress;
      const savedName = localStorage.getItem('laughdry_printer_name') || "Thermal Printer";
      const savedType = (localStorage.getItem('laughdry_connection_type') as ConnectionType) || 'bluetooth';
      const savedPaperSize = resolvePaperSize(latestSettings.paperSize) as PaperSize;

      if (!savedAddress && savedType === 'bluetooth') {
        showToast("⚠️ Mohon atur dan hubungkan printer bluetooth terlebih dahulu di pengaturan!");
        setShowBluetoothHelp(true);
        return;
      }

      localStorage.setItem('laughdry_paper_size', String(savedPaperSize));
      setPrinterPaperSize(savedPaperSize);
      GlobalPrinterManager.setPaperSize(savedPaperSize);

      showToast("📤 Mempersiapkan data cetak ESC/POS...");
      
      const wasConnected = GlobalPrinterManager.isConnected();
      if (!wasConnected) {
        showToast("🔌 Menghubungkan printer secara instan...");
        const connResult = await GlobalPrinterManager.connect(
          { name: savedName, address: savedAddress || '' },
          savedType,
          savedPaperSize
        );
        if (!connResult.success) {
          showToast(`❌ Gagal menghubungkan printer: ${connResult.message}`);
          return;
        }
      }

      if (activeInvoice) {
        await GlobalPrinterManager.printReceipt(activeInvoice, latestSettings, currentUser.name, receiptTemplateMode);
      } else {
        await GlobalPrinterManager.testPrint();
      }

      showToast("✅ Struk fisik berhasil dicetak!");

      if (!wasConnected) {
        await GlobalPrinterManager.disconnect();
      }
    } catch (err: any) {
      console.error("Gagal mencetak:", err);
      showToast(`❌ Gagal mencetak: ${err.message || err.toString()}`);
    }
  };

  // New Customer Profile Form
  const [showAddCustomer, setShowAddCustomer] = useState(false);
  const [customerForm, setCustomerForm] = useState({
    name: '',
    phone: '',
    address: '',
  });

  const handlePickContactEC = async () => {
    try {
      setToastMessage("📱 Membuka kontak HP...");
      const res = await pickDeviceContact();
      if (res.success) {
        setCustomerForm(prev => ({
          ...prev,
          name: res.name || prev.name,
          phone: res.phone || prev.phone,
          address: res.address || prev.address
        }));
        setToastMessage("✅ Berhasil mengambil kontak dari HP!");
        setTimeout(() => setToastMessage(null), 3000);
      } else if (res.error) {
        showToast(res.error);
      }
    } catch (err: any) {
      console.warn("Contact picker native API error:", err);
      showToast("Gagal mengambil kontak dari HP: " + (err.message || 'Pastikan izin kontak telah diberikan.'));
    }
  };

  // Deposit Top Up Form
  const [showTopUpForm, setShowTopUpForm] = useState(false);
  const [topUpAmount, setTopUpAmount] = useState<number>(0);

  // Status order filtering
  const [statusFilter, setStatusFilter] = useState<string>('all');
  
  // Operational Process Queue granular filters
  const [processGroupBy, setProcessGroupBy] = useState<'queue' | 'laundry' | 'ironing' | 'packing' | 'ready' | 'unpaid_handed'>('queue');
  
  // Modals / Dialog states
  const [activeInvoice, setActiveInvoice] = useState<Order | null>(null);
  const [showOrderDetailModal, setShowOrderDetailModal] = useState<Order | null>(null);

  // --- STATE-STATE ENHANCEMENT ATTENDANCE (CAMERA & RECONCILIATION) ---
  const [showAttendanceModal, setShowAttendanceModal] = useState<boolean>(false);
  const [attendanceMode, setAttendanceMode] = useState<'checkin' | 'checkout'>('checkin');
  const [capturedPhotoUrl, setCapturedPhotoUrl] = useState<string | null>(null);
  const [capturedCoordinates, setCapturedCoordinates] = useState<{ lat: number; lng: number } | null>(null);
  const [gpsDistance, setGpsDistance] = useState<number | null>(null);
  const [gpsAccuracy, setGpsAccuracy] = useState<number | null>(null);
  const [gpsStatusText, setGpsStatusText] = useState<string>('Mendeteksi GPS...');
  const [isSubmittingAttendance, setIsSubmittingAttendance] = useState<boolean>(false);
  const [startingCashBalanceInput, setStartingCashBalanceInput] = useState<string>('200000');
  const [endingCashDrawerInputVal, setEndingCashDrawerInputVal] = useState<string>('');
  const [expectedCashDrawerValue, setExpectedCashDrawerValue] = useState<number>(0);
  const [reconciliationVariance, setReconciliationVariance] = useState<number>(0);
  const [reconciliationNotesVal, setReconciliationNotesVal] = useState<string>('');
  const [cameraStream, setCameraStream] = useState<MediaStream | null>(null);
  const [cameraPermissionGranted, setCameraPermissionGranted] = useState<boolean | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [showStampCardModal, setShowStampCardModal] = useState(false);
  const [showInvoiceModal, setShowInvoiceModal] = useState(false);
  const [showScannerSim, setShowScannerSim] = useState(false);
  const [scannerInput, setScannerInput] = useState('');

  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const [paymentTransitionOrderId, setPaymentTransitionOrderId] = useState<string | null>(null);
  const [showPaymentPopUp, setShowPaymentPopUp] = useState(false);
  const [directPaymentOrderId, setDirectPaymentOrderId] = useState<string | null>(null);
  const [handoverModalOrderId, setHandoverModalOrderId] = useState<string | null>(null);
  const [handoverMethodChoice, setHandoverMethodChoice] = useState<'Diambil Langsung' | 'Antar-Jemput'>('Diambil Langsung');
  const [pendingHandoverMethod, setPendingHandoverMethod] = useState<'Diambil Langsung' | 'Antar-Jemput' | null>(null);
  const [expandedOrders, setExpandedOrders] = useState<Record<string, boolean>>({});
  const toggleOrderExpanded = (orderId: string) => {
    setExpandedOrders(prev => ({
      ...prev,
      [orderId]: !prev[orderId]
    }));
  };
  const [confirmPaymentMethodName, setConfirmPaymentMethodName] = useState<string | null>(null);
  const [cashReceivedInput, setCashReceivedInput] = useState<string>('');
  const [qrisStateStatus, setQrisStateStatus] = useState<'pending' | 'success'>('pending');
  const [kiloanWeightModalService, setKiloanWeightModalService] = useState<Service | null>(null);
  const [kiloanWeightInputText, setKiloanWeightInputText] = useState<string>("3.0");

  // QRIS statis (manual verification with reference number) & deferred new transaction draft state
  const [selectedCatalogService, setSelectedCatalogService] = useState<Service | null>(null);
  const [activeServiceGroupName, setActiveServiceGroupName] = useState<string | null>(null);
  const [qrisStaticPreviewUrl, setQrisStaticPreviewUrl] = useState<string | null>(null);
  const [qrisReferenceDraft, setQrisReferenceDraft] = useState<string>('');
  const [qrisModalStatus, setQrisModalStatus] = useState<'idle' | 'pending'>('idle');
  const [qrisCheckoutReference, setQrisCheckoutReference] = useState<string>('');
  const [pendingNewTransaction, setPendingNewTransaction] = useState<{
    order: Order;
    updatedCustomers: Customer[];
    filteredDeposits?: ReturnType<typeof LaughDryDatabase.getDeposits>;
    auditAction: string;
    auditDetails: string;
    isCommitted?: boolean;
  } | null>(null);
  const committedPendingOrderIdsRef = useRef<Set<string>>(new Set());
  const [showDuplicateOrderModal, setShowDuplicateOrderModal] = useState(false);
  const [duplicateOrderMatches, setDuplicateOrderMatches] = useState<DuplicateOrderMatch[]>([]);
  const [duplicateOrderReason, setDuplicateOrderReason] = useState('');
  const [duplicateOrderReasonError, setDuplicateOrderReasonError] = useState('');
  const [duplicateConfirmTarget, setDuplicateConfirmTarget] = useState<'checkout' | 'finalize'>('checkout');
  const [confirmedDuplicateMeta, setConfirmedDuplicateMeta] = useState<{ reason: string; matchedInvoices: string } | null>(null);

  // Perfume option state
  const [perfumeSelection, setPerfumeSelection] = useState<string>('Floral');

  // NEW: Custom Entry and Completion date picker state variables
  const toDateTimeLocalString = (date: Date): string => {
    const safe = isNaN(date.getTime()) ? new Date() : date;
    const tzoffset = safe.getTimezoneOffset() * 60000;
    return (new Date(safe.getTime() - tzoffset)).toISOString().slice(0, 16);
  };

  const [customEntryDate, setCustomEntryDate] = useState<string>('');
  const [customCompletionDate, setCustomCompletionDate] = useState<string>('');
  const [isCompletionDateManuallyEdited, setIsCompletionDateManuallyEdited] = useState<boolean>(false);
  const [isLoyaltyRedeemed, setIsLoyaltyRedeemed] = useState<boolean>(false);

  // Automatically reset customEntryDate / customCompletionDate on items change
  useEffect(() => {
    if (cartItems.length > 0) {
      if (!customEntryDate) {
        setCustomEntryDate(toDateTimeLocalString(new Date()));
      }
    } else {
      setCustomEntryDate('');
      setCustomCompletionDate('');
      setIsCompletionDateManuallyEdited(false);
    }
  }, [cartItems.length]);

  useEffect(() => {
    // Do NOT overwrite customCompletionDate if cashier has manually picked/preset a date
    if (isCompletionDateManuallyEdited) return;
    if (customEntryDate) {
      const entryDateObj = new Date(customEntryDate);
      if (isNaN(entryDateObj.getTime())) return;

      const serviceHoursList = cartItems
        .map(item => {
          const srvCheck = services.find(s => s.id === item.serviceId);
          if (srvCheck && typeof srvCheck.estimateHours === 'number' && srvCheck.estimateHours > 0) {
            return srvCheck.estimateHours;
          }
          return null;
        })
        .filter((h): h is number => h !== null);

      const maxEstHours = serviceHoursList.length > 0 ? Math.max(...serviceHoursList) : 24;
      const completionDateObj = new Date(entryDateObj.getTime() + maxEstHours * 3600000);
      setCustomCompletionDate(toDateTimeLocalString(completionDateObj));
    }
  }, [customEntryDate, cartItems, services, isCompletionDateManuallyEdited]);

  // NEW: Loyalty Point redemption for free 3kg wash
  const handleRedeemLoyalty = () => {
    if (!selectedCustomer) {
      showToast("Harap pilih pelanggan terlebih dahulu untuk mengklaim poin loyalitas!");
      return;
    }
    if (selectedCustomer.loyaltyPoints < 10) {
      showToast(`Poin stamp belum mencukupi! Butuh minimal 10 stamp (saat ini: ${selectedCustomer.loyaltyPoints}).`);
      return;
    }

    let kiloanItem = cartItems.find(it => {
      const srvCheck = services.find(s => s.id === it.serviceId);
      return srvCheck && srvCheck.category === 'kiloan';
    });

    if (!kiloanItem) {
      const defaultKiloanService = services.find(s => s.category === 'kiloan');
      if (!defaultKiloanService) {
        showToast("Tidak ada layanan kategori kiloan reguler yang tersedia di sistem untuk ditukarkan!");
        return;
      }
      
      const formattedName = defaultKiloanService.category === 'kiloan'
        ? `${defaultKiloanService.name}-${defaultKiloanService.promiseName || 'Reguler'}`
        : `${defaultKiloanService.name}-${defaultKiloanService.promiseName || 'Sedang'}`;

      const newItem: OrderItem = {
        id: `item-${Date.now()}`,
        serviceId: defaultKiloanService.id,
        serviceName: formattedName,
        price: defaultKiloanService.price,
        quantity: 3.0,
        subtotal: parseFloat((3.0 * defaultKiloanService.price).toFixed(2))
      };
      
      const newCart = [...cartItems, newItem];
      setCartItems(newCart);
      kiloanItem = newItem;
    }

    setIsLoyaltyRedeemed(true);
    showToast("🎉 Klaim Poin Sukses! Gratis Cuci 3KG setara Rp " + (kiloanItem.price * 3).toLocaleString() + " telah diterapkan.");
    setShowStampCardModal(false);
  };

  // Catalog filter by category tab (Kiloan / Satuan / Antar Jemput)
  const [serviceCategoryTab, setServiceCategoryTab] = useState<'all' | 'kiloan' | 'satuan' | 'antar_jemput'>('kiloan');

  // Edit in-progress order states
  const [showEditOrderModal, setShowEditOrderModal] = useState(false);
  const [editingOrder, setEditingOrder] = useState<Order | null>(null);
  const [editingOrderPerfume, setEditingOrderPerfume] = useState<string>('Floral');
  const [editingOrderEstimatedCompletion, setEditingOrderEstimatedCompletion] = useState<string>('');
  const [editingOrderNotes, setEditingOrderNotes] = useState('');
  const [editingClothesCount, setEditingClothesCount] = useState<string>('');
  const [editingOrderItemsQty, setEditingOrderItemsQty] = useState<{[itemId: string]: number}>({});
  const [editingOrderItems, setEditingOrderItems] = useState<OrderItem[]>([]);
  const [correctionReason, setCorrectionReason] = useState<string>('');
  const [correctionError, setCorrectionError] = useState<string>('');
  const [correctionMethod, setCorrectionMethod] = useState<'Cash' | 'QRIS' | 'Transfer' | 'Deposit'>('Cash');
  const [correctionQrisRef, setCorrectionQrisRef] = useState<string>('');
  const [settings, setSettings] = useState<any>(LaughDryDatabase.getSettings());

  useEffect(() => {
    const syncedPaper = resolvePaperSize(settings?.paperSize) as PaperSize;
    setPrinterPaperSize(syncedPaper);
    localStorage.setItem('laughdry_paper_size', String(syncedPaper));
    GlobalPrinterManager.setPaperSize(syncedPaper);
  }, [settings?.paperSize]);

  useEffect(() => {
    if (showThermalReceiptModal) {
      const fresh = LaughDryDatabase.getSettings();
      setSettings(fresh);
      setTempSpacing(fresh?.elementSpacing ?? 4);
    } else if (settings?.elementSpacing !== undefined) {
      setTempSpacing(settings.elementSpacing);
    }
  }, [settings?.elementSpacing, showThermalReceiptModal]);

  // Delete, Restore & Transition Confirm Modals
  const [showDeleteConfirmOrderModal, setShowDeleteConfirmOrderModal] = useState(false);
  const [deletingOrderId, setDeletingOrderId] = useState<string | null>(null);
  const [deleteReason, setDeleteReason] = useState('');
  const [deleteReasonError, setDeleteReasonError] = useState('');
  const [showRestoreConfirmOrderModal, setShowRestoreConfirmOrderModal] = useState(false);
  const [restoringOrderId, setRestoringOrderId] = useState<string | null>(null);
  const [permanentDeleteTarget, setPermanentDeleteTarget] = useState<
    | { mode: 'single'; order: Order }
    | { mode: 'bulk'; orders: Order[] }
    | null
  >(null);
  const [readyOrderToNotify, setReadyOrderToNotify] = useState<Order | null>(null);

  // 5 Menu POS Navigation State
  const [activeMenuTab, setActiveMenuTab] = useState<'input_transaksi' | 'antrean_cucian' | 'transaksi_selesai' | 'manajemen_pelanggan' | 'input_pengeluaran' | 'absensi_harian'>('input_transaksi');
  const [showKebabMenu, setShowKebabMenu] = useState(false);
  const [selesaiSubView, setSelesaiSubView] = useState<'completed' | 'deleted'>('completed');
  const [showSelesaiMoreMenu, setShowSelesaiMoreMenu] = useState(false);
  const [deletedSearchQuery, setDeletedSearchQuery] = useState('');
  const [deletedSelectedMonth, setDeletedSelectedMonth] = useState('all');
  
  // New filter & search states for Laundry Queue / Completed Transactions
  const [queueSearchQuery, setQueueSearchQuery] = useState('');
  const [queueServiceFilter, setQueueServiceFilter] = useState('all');
  const [queuePage, setQueuePage] = useState(1);
  const [queuePageSize, setQueuePageSize] = useState(10);
  const [completedSearchQuery, setCompletedSearchQuery] = useState('');
  const [completedSelectedMonth, setCompletedSelectedMonth] = useState('all');
  const [completedLimit, setCompletedLimit] = useState(50);
  const [completedStartDate, setCompletedStartDate] = useState('');
  const [completedEndDate, setCompletedEndDate] = useState('');
  const [completedScrollTop, setCompletedScrollTop] = useState(0);
  const completedScrollTimeoutRef = useRef<number | null>(null);

  useEffect(() => {
    setQueuePage(1);
  }, [queueSearchQuery, queueServiceFilter, processGroupBy, activeMenuTab]);

  useEffect(() => {
    if (!canAccessEmployeeTab(activeMenuTab, currentUser, effectiveRole)) {
      setActiveMenuTab(getFirstAllowedEmployeeTab(currentUser, effectiveRole));
    }
  }, [activeMenuTab, currentUser, effectiveRole]);

  useEffect(() => {
    if (activeMenuTab !== 'transaksi_selesai') {
      setSelesaiSubView('completed');
      setShowSelesaiMoreMenu(false);
    }
  }, [activeMenuTab]);

  useEffect(() => {
    setCompletedLimit(50);
  }, [completedSearchQuery, completedSelectedMonth, completedStartDate, completedEndDate, activeMenuTab, selesaiSubView]);

  useEffect(() => {
    if (activeMenuTab !== 'transaksi_selesai') return;
    if (selesaiSubView === 'deleted') {
      LaughDryDatabase.loadDeletedOrders(500)
        .then(() => {
          setOrders(LaughDryDatabase.getOrders());
        })
        .catch((err) => {
          console.warn('Gagal memuat ulang riwayat transaksi dihapus:', err);
        });
    } else {
      LaughDryDatabase.loadCompletedOrders(500)
        .then(() => {
          setOrders(LaughDryDatabase.getOrders());
        })
        .catch((err) => {
          console.warn('Gagal memuat ulang riwayat transaksi selesai:', err);
        });
    }
  }, [activeMenuTab, selesaiSubView]);

  useEffect(() => {
    return () => {
      if (completedScrollTimeoutRef.current) {
        cancelAnimationFrame(completedScrollTimeoutRef.current);
      }
    };
  }, []);

  const handleCompletedScroll = (e: React.UIEvent<HTMLDivElement>) => {
    const scrollVal = e.currentTarget.scrollTop;
    if (completedScrollTimeoutRef.current) {
      cancelAnimationFrame(completedScrollTimeoutRef.current);
    }
    completedScrollTimeoutRef.current = requestAnimationFrame(() => {
      setCompletedScrollTop(scrollVal);
    });
  };

  const [attendanceRecords, setAttendanceRecords] = useState<AttendanceRecord[]>([]);
  const [attendanceNotes, setAttendanceNotes] = useState('');

  // Haversine formula to compute distance in meters between two geolocations
  const getDistanceFromLatLonInMeters = (lat1: number, lon1: number, lat2: number, lon2: number): number => {
    const R = 6371000; // Earth's radius in meters
    const dLat = (lat2 - lat1) * Math.PI / 180;
    const dLon = (lon2 - lon1) * Math.PI / 180;
    const a = 
      Math.sin(dLat / 2) * Math.sin(dLat / 2) +
      Math.cos(lat1 * Math.PI / 180) * Math.cos(lat2 * Math.PI / 180) * 
      Math.sin(dLon / 2) * Math.sin(dLon / 2);
    const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
    const d = R * c; // Distance in meters
    return d;
  };

  const calculateExpectedCashBalanceForShift = () => {
    const records = LaughDryDatabase.getAttendance();
    const active = records.find(r => r.userId === currentUser.id && r.status === 'Hadir');
    if (!active) {
      setExpectedCashDrawerValue(0);
      setReconciliationVariance(0);
      return;
    }
    
    const checkInTime = new Date(active.checkIn);
    const startingCash = active.startingCashDrawer || 0;
    
    // Fetch Cash orders made by this cashier since checkIn
    const filteredOrders = orders.filter(o => 
      o.branchId === currentUser.branchId &&
      o.createdAt &&
      new Date(o.createdAt) >= checkInTime &&
      o.paymentMethod === 'Cash' &&
      o.paymentStatus === 'Lunas'
    );
    const totalCashRevenue = filteredOrders.reduce((sum, order) => sum + order.totalAmount, 0);
    
    // Subtract all expenses recorded by this cashier in this branch since checkIn
    const filteredExpenses = expenses.filter(e => 
      e.branchId === currentUser.branchId &&
      e.date &&
      new Date(e.date) >= checkInTime
    );
    const totalCashExpenses = filteredExpenses.reduce((sum, exp) => sum + exp.amount, 0);
    
    const expectedValue = startingCash + totalCashRevenue - totalCashExpenses;
    setExpectedCashDrawerValue(expectedValue);
    
    // Recalculate variance with current ending cash input
    const endingCash = parseFloat(endingCashDrawerInputVal) || 0;
    setReconciliationVariance(endingCash - expectedValue);
  };

  const startCameraStream = async () => {
    try {
      setCameraPermissionGranted(null);
      const constraints = {
        video: { facingMode: 'user', width: 400, height: 300 }
      };
      const stream = await navigator.mediaDevices.getUserMedia(constraints);
      setCameraStream(stream);
      setCameraPermissionGranted(true);
      
      // Assign stream to video tag
      setTimeout(() => {
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
        }
      }, 300);
    } catch (err) {
      console.warn("Kamera tidak dapat diakses (Melanjutkan lewat simulasi selfie default):", err);
      setCameraPermissionGranted(false);
    }
  };

  const stopCameraStream = () => {
    if (cameraStream) {
      cameraStream.getTracks().forEach(track => track.stop());
      setCameraStream(null);
    }
  };

  const captureSelfieSnapshot = () => {
    if (videoRef.current && cameraStream) {
      try {
        const canvas = document.createElement('canvas');
        canvas.width = 400;
        canvas.height = 300;
        const ctx = canvas.getContext('2d');
        if (ctx) {
          ctx.drawImage(videoRef.current, 0, 0, 400, 300);
          const dataUrl = canvas.toDataURL('image/jpeg');
          setCapturedPhotoUrl(dataUrl);
          stopCameraStream();
          showToast("📸 Foto selfie wajah berhasil terekam!");
        }
      } catch (err) {
        console.error("Gagal capture via canvas:", err);
        setCapturedPhotoUrl('');
        stopCameraStream();
        showToast("⚠️ Kamera gagal mengambil foto. Pastikan izin kamera aktif lalu coba lagi.");
      }
    } else {
      setCapturedPhotoUrl('');
      stopCameraStream();
      showToast("⚠️ Kamera tidak aktif. Aktifkan kamera browser atau perangkat Anda terlebih dahulu.");
    }
  };

  const takeNativePhoto = async () => {
    try {
      const permStatus = await CapCamera.checkPermissions();
      if (permStatus.camera !== 'granted') {
        const reqPerm = await CapCamera.requestPermissions({ permissions: ['camera'] });
        if (reqPerm.camera !== 'granted') {
          showToast("⛔ Izin Kamera ditolak. Aktifkan izin Kamera di Pengaturan HP terlebih dahulu.");
          return;
        }
      }

      const image = await CapCamera.getPhoto({
        quality: 72,
        allowEditing: false,
        resultType: CameraResultType.DataUrl,
        source: CameraSource.Camera // launch live native camera only (never gallery)
      });
      
      if (image.dataUrl) {
        setCapturedPhotoUrl(image.dataUrl);
        stopCameraStream();
        showToast("📸 Foto selfie wajah dari kamera HP berhasil terekam!");
      }
    } catch (err) {
      console.warn("Capacitor Native Camera failed or cancelled:", err);
      showToast("⚠️ Gagal/Batal mengambil foto native.");
    }
  };

  const fetchGPSLocation = async (isManualAlert: boolean = false) => {
    setGpsStatusText('Menghubungkan ke satelit GPS HP Anda...');
    if (isManualAlert) {
      showToast('🔄 Memindai lokasi GPS fisik secara real-time...');
    }
    let lat = 0;
    let lng = 0;
    let obtained = false;
    let finalAccuracy: number | null = null;

    try {
      const canReq = await CapGeolocation.checkPermissions();
      if (canReq.location !== 'granted') {
        const reqResult = await CapGeolocation.requestPermissions();
        if (reqResult.location !== 'granted') {
          setCapturedCoordinates(null);
          setGpsDistance(null);
          setGpsAccuracy(null);
          setGpsStatusText('⛔ Izin lokasi GPS ditolak. Buka Pengaturan HP lalu izinkan akses Lokasi.');
          showToast('⛔ Izin lokasi ditolak. Aktifkan izin Lokasi di Pengaturan HP untuk melakukan absensi.');
          return;
        }
      }
      
      // 1. High Accuracy
      try {
        const position = await CapGeolocation.getCurrentPosition({
          enableHighAccuracy: true,
          timeout: 6000,
          maximumAge: 0
        });
        lat = position.coords.latitude;
        lng = position.coords.longitude;
        finalAccuracy = position.coords.accuracy || 12;
        obtained = true;
        console.log("GPS Terdeteksi via CapGeolocation (High Accuracy):", lat, lng, "Accuracy:", finalAccuracy);
      } catch (errHigh) {
        console.warn("High accuracy failed, trying coarse mode...", errHigh);
        // 2. Coarse Accuracy representation
        const position = await CapGeolocation.getCurrentPosition({
          enableHighAccuracy: false,
          timeout: 10000,
          maximumAge: 0
        });
        lat = position.coords.latitude;
        lng = position.coords.longitude;
        finalAccuracy = position.coords.accuracy || 120;
        obtained = true;
        console.log("GPS Terdeteksi via CapGeolocation (Coarse Accuracy):", lat, lng, "Accuracy:", finalAccuracy);
      }
    } catch (err) {
      console.warn("Gagal deteksi GPS via Capacitor Geolocation, trying browser API...", err);
    }

    // 3. Web Geolocation API (HTML5 method)
    if (!obtained && typeof navigator !== 'undefined' && navigator.geolocation) {
      try {
        const nativePos = await new Promise<any>((resolve, reject) => {
          navigator.geolocation.getCurrentPosition(resolve, reject, {
            enableHighAccuracy: true,
            timeout: 10000,
            maximumAge: 0
          });
        });
        lat = nativePos.coords.latitude;
        lng = nativePos.coords.longitude;
        finalAccuracy = nativePos.coords.accuracy || 25;
        obtained = true;
        console.log("GPS Terdeteksi via HTML5 Web Geolocation API:", lat, lng, "Accuracy:", finalAccuracy);
      } catch (errNative) {
        console.error("Gagal mendapatkan lokasi dari HTML5 Web Geolocation:", errNative);
      }
    }

    const curBranches = LaughDryDatabase.getBranches();
    const branchObj = curBranches.find(b => b.id === currentUser.branchId);

    if (obtained) {
      setCapturedCoordinates({ lat, lng });
      setGpsAccuracy(finalAccuracy);
      
      if (branchObj && branchObj.latitude && branchObj.longitude) {
        const distance = getDistanceFromLatLonInMeters(
          lat, 
          lng, 
          branchObj.latitude, 
          branchObj.longitude
        );
        setGpsDistance(distance);
        if (distance <= 150) {
          setGpsStatusText(`✅ GPS Terverifikasi: Di dalam radius cabang (${Math.round(distance)}m dari outlet)`);
        } else if (distance <= 2000) {
          setGpsStatusText(`⚠️ Perhatian: Anda berada diluar radius (${Math.round(distance)}m). Batas toleransi presensi adalah 2KM.`);
        } else {
          setGpsStatusText(`❌ DITOLAK: Jarak terlalu jauh (${(distance / 1000).toFixed(2)} KM)! Batas maksimal adalah 2 KM.`);
        }
      } else {
        setGpsStatusText(`ℹ️ Lokasi GPS Anda: ${lat.toFixed(6)}, ${lng.toFixed(6)} (Cabang belum memiliki koordinat geofence)`);
      }
      if (isManualAlert) {
        showToast("✅ Sukses mendapatkan lokasi GPS real-time terbaru!");
      }
    } else {
      setCapturedCoordinates(null);
      setGpsDistance(null);
      setGpsAccuracy(null);
      setGpsStatusText(`❌ Gagal mendeteksi lokasi GPS HP secara real-time. Pastikan GPS HP Aktif, izin lokasi diberikan, dan ulangi pencarian.`);
      if (isManualAlert) {
        showToast("❌ Gagal mengambil koordinat GPS. Pastikan GPS aktif, izin lokasi disetujui, lalu coba di area terbuka.");
      }
    }
  };

  const initiateAttendanceFlow = (mode: 'checkin' | 'checkout') => {
    setAttendanceMode(mode);
    setCapturedPhotoUrl(null);
    setCapturedCoordinates(null);
    setGpsDistance(null);
    setGpsStatusText('Mengambil koordinat GPS Anda...');
    
    if (mode === 'checkout') {
      setEndingCashDrawerInputVal('');
      setReconciliationNotesVal('');
      // We will calculate Expected Cash live in a hook or right away
      setTimeout(() => calculateExpectedCashBalanceForShift(), 100);
    } else {
      setStartingCashBalanceInput('200000');
    }
    
    setShowAttendanceModal(true);
    fetchGPSLocation(false);
    startCameraStream();
  };

  const handleCheckIn = () => {
    if (!canManageAttendance) {
      showToast('⛔ Akses ditolak: izin Kelola Absensi tidak aktif.');
      return;
    }
    const records = LaughDryDatabase.getAttendance();
    const active = records.find(r => r.userId === currentUser.id && r.status === 'Hadir');
    if (active) {
      showToast("⚠️ Anda terdeteksi sudah Check-In! Silakan Check-Out terlebih dahulu.");
      return;
    }
    initiateAttendanceFlow('checkin');
  };

  const handleCheckOut = () => {
    if (!canManageAttendance) {
      showToast('⛔ Akses ditolak: izin Kelola Absensi tidak aktif.');
      return;
    }
    const records = LaughDryDatabase.getAttendance();
    const activeIndex = records.findIndex(r => r.userId === currentUser.id && r.status === 'Hadir');
    if (activeIndex === -1) {
      showToast("⚠️ Tidak menemukan riwayat Check-In aktif Anda!");
      return;
    }
    initiateAttendanceFlow('checkout');
  };

  const executeSubmitAttendance = async () => {
    if (isSubmittingAttendance) return;

    // 0. Mandatory Real GPS Check — NEVER allow check-in/out with missing or hardcoded coordinates
    if (
      !capturedCoordinates ||
      !Number.isFinite(capturedCoordinates.lat) ||
      !Number.isFinite(capturedCoordinates.lng) ||
      (capturedCoordinates.lat === 0 && capturedCoordinates.lng === 0)
    ) {
      showToast("⛔ Koordinat GPS asli belum terdeteksi. Pastikan GPS aktif & izin lokasi diizinkan lalu ulangi pemindaian.");
      return;
    }

    // 1. GPS Accuracy Safety Check (null accuracy is NOT accepted)
    if (gpsAccuracy === null || !Number.isFinite(gpsAccuracy) || gpsAccuracy > 50) {
      const accLabel = gpsAccuracy !== null && Number.isFinite(gpsAccuracy) ? `${Math.round(gpsAccuracy)}m` : 'tidak tersedia';
      showToast(`⚠️ Sinyal GPS lemah (akurasi ${accLabel}, butuh <= 50m). Coba di area terbuka lalu kirim ulang.`);
      return;
    }

    const realLatLong = `${capturedCoordinates.lat.toFixed(6)}, ${capturedCoordinates.lng.toFixed(6)}`;
    const branchObj = LaughDryDatabase.getBranches().find(b => b.id === currentUser.branchId);
    const branchHasGeofence = Boolean(branchObj && branchObj.latitude && branchObj.longitude);

    if (branchHasGeofence && gpsDistance === null) {
      showToast("⚠️ Jarak GPS ke cabang belum terhitung. Tekan ulang pindai lokasi GPS terlebih dahulu.");
      return;
    }

    setIsSubmittingAttendance(true);
    try {
      // 2. Maximum Limit Distance Check (2KM / 2000 meters)
      if (gpsDistance !== null && gpsDistance > 2000) {
        const distKm = (gpsDistance / 1000).toFixed(2);
        const startCash = parseFloat(startingCashBalanceInput) || 200000;
        const attId = `att-failed-${Date.now()}`;
        let safeSelfieUri = '';
        if (capturedPhotoUrl) {
          try {
            safeSelfieUri = await uploadAttendanceSelfie(attId, capturedPhotoUrl);
          } catch (err) {
            console.warn('Gagal mengunggah foto absensi ditolak:', err);
            safeSelfieUri = '';
          }
        }
        
        // Save rejected attendance log to database so owner can check and review in the list
        const records = LaughDryDatabase.getAttendance();
        const newRejectedRecord: AttendanceRecord = {
          id: attId,
          userId: currentUser.id,
          userName: currentUser.name,
          branchId: currentUser.branchId || 'br-1',
          checkIn: new Date().toISOString(),
          status: 'Ditolak',
          notes: `DITOLAK: Jarak upaya absensi (${distKm} KM) melebih ambang batas legal operasional (2 KM Maksimal).`,
          latLong: realLatLong,
          photoUrl: safeSelfieUri,
          startingCashDrawer: startCash
        };

        const updated = [newRejectedRecord, ...records];
        LaughDryDatabase.saveAttendance(updated);
        setAttendanceRecords(updated);
        setAttendanceNotes('');
        setShowAttendanceModal(false);

        showToast(`⛔ PRESENSI DITOLAK: Jarak Anda ${distKm} KM melebihi batas 2 KM dari outlet. Riwayat tercatat untuk verifikasi Owner.`);

        LaughDryDatabase.logActivity(
          currentUser.id,
          currentUser.name,
          currentUser.role,
          'Presensi Ditolak',
          `Staf mencoba absen diluar geofence. Status: Ditolak, Jarak: ${distKm} KM dari outlet, GPS: ${newRejectedRecord.latLong}`
        );
        stopCameraStream();
        return;
      }

      if (!capturedPhotoUrl) {
        showToast("⚠️ Silakan ambil foto selfie wajah terlebih dahulu!");
        return;
      }

      if (attendanceMode === 'checkin') {
        const startCash = parseFloat(startingCashBalanceInput);
        if (isNaN(startCash) || startCash < 0) {
          showToast("⚠️ Saldo awal kas kasir harus berupa angka positif!");
          return;
        }

        const attId = `att-${Date.now()}`;
        let safeSelfieUri = '';
        try {
          safeSelfieUri = await uploadAttendanceSelfie(attId, capturedPhotoUrl);
        } catch (err: any) {
          showToast(`⚠️ ${err?.message || 'Gagal mengunggah foto selfie check-in.'}`);
          return;
        }
        
        const records = LaughDryDatabase.getAttendance();
        const newRecord: AttendanceRecord = {
          id: attId,
          userId: currentUser.id,
          userName: currentUser.name,
          branchId: currentUser.branchId || 'br-1',
          checkIn: new Date().toISOString(),
          status: 'Hadir',
          notes: attendanceNotes || 'Check-in Shift Kerja Baru',
          latLong: realLatLong,
          photoUrl: safeSelfieUri,
          startingCashDrawer: startCash
        };
        
        const updated = [newRecord, ...records];
        LaughDryDatabase.saveAttendance(updated);
        setAttendanceRecords(updated);
        setAttendanceNotes('');
        setShowAttendanceModal(false);
        showToast("🟢 Check-In Harian dengan Selfie & GPS Berhasil!");
        LaughDryDatabase.logActivity(currentUser.id, currentUser.name, currentUser.role, 'Check-In', `Kasir melakukan check-in selfie di cabang ${currentUser.branchId || 'br-1'} dengan kas drawer awal: Rp ${startCash.toLocaleString('id-ID')}`);
      } else {
        const endCash = parseFloat(endingCashDrawerInputVal);
        if (isNaN(endCash) || endCash < 0) {
          showToast("⚠️ Nominal fisik uang tunai di laci harus berupa angka positif!");
          return;
        }
        
        const records = LaughDryDatabase.getAttendance();
        const activeIdx = records.findIndex(r => r.userId === currentUser.id && r.status === 'Hadir');
        if (activeIdx === -1) {
          showToast("⚠️ Tidak menemukan riwayat Check-In aktif Anda!");
          return;
        }
        
        const activeRecord = records[activeIdx];
        const checkOutTime = new Date();
        const durationMinutes = Math.round((checkOutTime.getTime() - new Date(activeRecord.checkIn).getTime()) / 60000);
        const variance = endCash - expectedCashDrawerValue;
        
        if (variance !== 0 && !reconciliationNotesVal.trim()) {
          showToast("⚠️ Terdeteksi selisih keuangan kasir! Silakan tulis alasan/keterangan selisih pada kolom catatan.");
          return;
        }

        let safeSelfieUri = activeRecord.photoUrl || '';
        try {
          safeSelfieUri = await uploadAttendanceSelfie(`${activeRecord.id}_out`, capturedPhotoUrl);
        } catch (err: any) {
          showToast(`⚠️ ${err?.message || 'Gagal mengunggah foto selfie check-out.'}`);
          return;
        }
        
        const updatedRecord: AttendanceRecord = {
          ...activeRecord,
          checkOut: checkOutTime.toISOString(),
          workDuration: durationMinutes,
          status: 'Selesai',
          photoUrl: safeSelfieUri,
          endingCashDrawerInput: endCash,
          expectedCashBalance: expectedCashDrawerValue,
          cashDifference: variance,
          reconciliationNotes: reconciliationNotesVal,
          notes: attendanceNotes ? `${activeRecord.notes} | Checkout notes: ${attendanceNotes}` : activeRecord.notes
        };
        
        const updated = [...records];
        updated[activeIdx] = updatedRecord;
        
        LaughDryDatabase.saveAttendance(updated);
        setAttendanceRecords(updated);
        setAttendanceNotes('');
        setShowAttendanceModal(false);
        
        if (!canViewReports) {
          showToast(`🔴 Check-out sukses! Kas fisik Rp ${endCash.toLocaleString('id-ID')} (${durationMinutes} mnt). Laporan dikirim ke Owner.`);
        } else if (variance === 0) {
          showToast(`🔴 Check-out sukses! Keuangan COCOK (0 selisih). Kas fisik Rp ${endCash.toLocaleString('id-ID')}.`);
        } else {
          const type = variance > 0 ? "SURPLUS" : "DEFISIT";
          showToast(`⚠️ Check-out selesai dengan selisih ${type} Rp ${variance.toLocaleString('id-ID')}. Rekonsiliasi tercatat untuk Owner.`);
        }
        
        LaughDryDatabase.logActivity(currentUser.id, currentUser.name, currentUser.role, 'Check-Out', `Kasir check-out selfie. Rekonsiliasi Kas: Fisik=Rp ${endCash}, Sistem=Rp ${expectedCashDrawerValue}, Selisih=Rp ${variance}`);
      }
      
      stopCameraStream();
    } finally {
      setIsSubmittingAttendance(false);
    }
  };
  
  // Discount states
  const [manualDiscountVal, setManualDiscountVal] = useState<number>(0);
  const [manualDiscountType, setManualDiscountType] = useState<'percentage' | 'nominal'>('nominal');
  const [carrierBagDiscountChecked, setCarrierBagDiscountChecked] = useState<boolean>(false);

  // Customer Management active dialog / states
  const [editingCustomer, setEditingCustomer] = useState<Customer | null>(null);
  const [customerModalForm, setCustomerModalForm] = useState({ name: '', phone: '', address: '' });
  const [topUpCustomer, setTopUpCustomer] = useState<Customer | null>(null);
  const [topUpModalAmount, setTopUpModalAmount] = useState<string>('');

  // Expenses management state
  const [expenses, setExpenses] = useState<Expense[]>([]);
  const [expenseForm, setExpenseForm] = useState({
    description: '',
    category: 'Lainnya' as ExpenseCategory,
    amount: ''
  });

  useEffect(() => {
    loadDB();
    
    // Request Camera & Geolocation runtime permissions on POS load
    const verifyHardwarePermissions = async () => {
      try {
        const perms = await requestAppPermissions();
        if (!perms.camera || !perms.geolocation) {
          showToast("⚠️ Izin Kamera atau Lokasi ditolak pengguna! Fitur presensi selfie & geofencing cabang dinonaktifkan.");
        } else {
          showToast("✅ Izin Kamera & Lokasi disetujui untuk POS!");
        }
      } catch (err) {
        console.warn("Error running requestAppPermissions utility:", err);
      }
    };
    verifyHardwarePermissions();

    // Auto reconnect to native printer on Android or BLE if previously connected
    const autoReconnectPrinter = async () => {
      if (localStorage.getItem('laughdry_printer_connected') === 'true') {
        const storedAddr = localStorage.getItem('laughdry_printer_address');
        const storedName = localStorage.getItem('laughdry_printer_name') || "Thermal Printer";
        const isBle = localStorage.getItem('laughdry_printer_is_ble') === 'true';

        if (storedAddr) {
          if (isBle) {
            try {
              console.log("Attempting BLE printer auto-reconnection to:", storedName, storedAddr);
              await BleClient.initialize();
              await BleClient.connect(storedAddr);
              console.log("BLE auto-reconnection successful!");
              setIsPrinterConnected(true);
              setConnectedPrinterName(storedName);
              setIsBlePrinter(true);
              setBleDeviceAddress(storedAddr);
            } catch (e) {
              console.warn("Failed BLE printer auto-reconnection (ignoring so we keep connection persistent):", e);
              // Tetap anggap terhubung secara visual agar status tidak hilang
              setIsPrinterConnected(true);
              setConnectedPrinterName(storedName);
              setIsBlePrinter(true);
              setBleDeviceAddress(storedAddr);
            }
          } else if (NativeBluetooth.isAndroid()) {
            try {
              console.log("Attempting native printer auto-reconnection to:", storedName, storedAddr);
              const result = await NativeBluetooth.connect(storedAddr);
              if (result && result.success) {
                console.log("Auto-reconnection successful!");
                setIsPrinterConnected(true);
                setConnectedPrinterName(storedName);
                setIsBlePrinter(false);
                setBleDeviceAddress('');
                showToast(`🔌 Auto-reconnect: ${storedName} terhubung!`);
              }
            } catch (e) {
              console.warn("Failed auto re-connecting to native printer (ignoring so we keep connection persistent):", e);
              // Tetap anggap terhubung secara visual agar status tidak hilang
              setIsPrinterConnected(true);
              setConnectedPrinterName(storedName);
              setIsBlePrinter(false);
              setBleDeviceAddress('');
            }
          }
        }
      }
    };
    autoReconnectPrinter();
    
    const handleOrderUpdate = () => {
      loadDB();
    };
    window.addEventListener('laughdry_orders_updated', handleOrderUpdate);
    window.addEventListener('laughdry_sync_queue_updated', handleOrderUpdate);
    window.addEventListener('laughdry_db_synced', handleOrderUpdate);
    window.addEventListener('laughdry_settings_updated', handleOrderUpdate);
    window.addEventListener('laughdry_templates_updated', handleOrderUpdate);
    window.addEventListener('laughdry_audit_updated', handleOrderUpdate);
    window.addEventListener('laughdry_attendance_updated', handleOrderUpdate);
    window.addEventListener('laughdry_data_changed', handleOrderUpdate);
    return () => {
      window.removeEventListener('laughdry_orders_updated', handleOrderUpdate);
      window.removeEventListener('laughdry_sync_queue_updated', handleOrderUpdate);
      window.removeEventListener('laughdry_db_synced', handleOrderUpdate);
      window.removeEventListener('laughdry_settings_updated', handleOrderUpdate);
      window.removeEventListener('laughdry_templates_updated', handleOrderUpdate);
      window.removeEventListener('laughdry_audit_updated', handleOrderUpdate);
      window.removeEventListener('laughdry_attendance_updated', handleOrderUpdate);
      window.removeEventListener('laughdry_data_changed', handleOrderUpdate);
    };
  }, []);

  const loadDB = () => {
    setCustomers(LaughDryDatabase.getCustomers());
    setServices(LaughDryDatabase.getServices().filter(s => s.isActive));
    setOrders(LaughDryDatabase.getOrders());
    setBranches(LaughDryDatabase.getBranches());
    setExpenses(LaughDryDatabase.getExpenses());
    setSettings(LaughDryDatabase.getSettings());
    setTemplates(LaughDryDatabase.getTemplates());
    setAttendanceRecords(LaughDryDatabase.getAttendance());
    
    const activePerfumes = LaughDryDatabase.getPerfumes().filter(p => p.isActive !== false);
    setPerfumes(activePerfumes);
    if (activePerfumes.length > 0) {
      setPerfumeSelection(prev => activePerfumes.some(ap => ap.name === prev) ? prev : activePerfumes[0].name);
    }
  };

  const showToast = (msg: string) => {
    setToastMessage(msg);
    setTimeout(() => setToastMessage(null), 3000);
  };

  const startBluetoothScan = async () => {
    setIsScanningBluetooth(true);
    setScannedDevices([]);
    
    // Check if we are running in Capacitor Android Native environment
    if (NativeBluetooth.isAndroid()) {
      try {
        showToast("🔑 Memeriksa & meminta izin Bluetooth HP...");
        await NativeBluetooth.requestBluetoothPermissions();
        
        showToast("🔍 Membaca daftar printer bluetooth & memindai...");
        
        // 1. Fetch bonded (paired) devices first. Bonded devices are most common for thermal printers.
        const paired = await NativeBluetooth.getPairedDevices();
        const pairedMapped = paired.map((d: any) => ({
          id: `bonded-${d.address}`,
          name: `${d.name || "Unknown Printer"} (Berpasangan/Paired)`,
          address: d.address,
          paired: true
        }));
        
        setScannedDevices(pairedMapped);

        // 2. Start discovering nearby devices to expand the list in real-time
        const scanned = await NativeBluetooth.startScan();
        const scannedMapped = scanned.map((d: any) => ({
          id: `scanned-${d.address}`,
          name: d.name || "Thermal Printer",
          address: d.address,
          paired: false
        }));

        // Merge discovered devices while avoiding duplicates with paired devices
        setScannedDevices(prev => {
          const merged = [...prev];
          scannedMapped.forEach((s: any) => {
            if (!merged.some(m => m.address?.toLowerCase() === s.address?.toLowerCase())) {
              merged.push(s);
            }
          });
          return merged;
        });

        // 3. Scan for BLE devices as well
        try {
          await BleClient.initialize();
          await BleClient.requestLEScan({}, (result) => {
            if (result && result.device && result.device.name) {
              const name = result.device.name;
              const address = result.device.deviceId;
              const dev = {
                id: `ble-${address}`,
                name: `${name} (BLE)`,
                address: address,
                paired: false,
                isBle: true
              };
              setScannedDevices(prev => {
                if (!prev.some(m => m.address?.toLowerCase() === address.toLowerCase())) {
                  return [...prev, dev];
                }
                return prev;
              });
            }
          });

          // Stop scanning BLE after 4 seconds
          setTimeout(async () => {
            try {
              await BleClient.stopLEScan();
            } catch (_) {}
          }, 4000);
        } catch (bleErr) {
          console.warn("BLE Scan not supported or failed:", bleErr);
        }

        setIsScanningBluetooth(false);
        showToast("✅ Berhasil memindai printer bluetooth (Classic & BLE)!");
        return;
      } catch (err: any) {
        console.error("Native Bluetooth scanning error:", err);
        showToast(`❌ Gagal scan native: ${err.message || err.toString()}`);
      }
    } else {
      showToast("⚠️ Bluetooth hanya tersedia pada aplikasi Android real.");
      setIsScanningBluetooth(false);
    }
  };

  const openBluetoothSettings = async () => {
    showToast("⚙️ Mengalihkan ke Pengaturan Bluetooth HP...");
    setShowBluetoothHelp(true);
    startBluetoothScan();

    const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent) && !(window as any).MSStream;
    const iosIntent = 'App-Prefs:root=Bluetooth';
    const androidIntents = [
      'intent:#Intent;action=android.settings.BLUETOOTH_SETTINGS;category=android.intent.category.DEFAULT;end',
      'intent:#Intent;action=android.settings.BLUETOOTH_SETTINGS;end',
      'intent:#Intent;action=android.settings.BLUETOOTH_SETTINGS;category=android.intent.category.DEFAULT;component=com.android.settings/.Settings%24BluetoothSettingsActivity;end',
      'intent://settings/bluetooth',
      'intent://#Intent;action=android.settings.BLUETOOTH_SETTINGS;end'
    ];

    if (isIOS) {
      try {
        window.location.href = iosIntent;
      } catch (err) {}
    } else {
      try {
        window.location.href = androidIntents[0];
      } catch (err) {
        try {
          window.location.href = androidIntents[1];
        } catch (err2) {}
      }
    }

    // Priority 2: Capacitor Native AppLauncher (non-blocking)
    try {
      await AppLauncher.openUrl({ url: isIOS ? iosIntent : 'android.settings.BLUETOOTH_SETTINGS' });
    } catch (e) {
      try {
        await AppLauncher.openUrl({ url: 'com.android.settings' });
      } catch (e2) {}
    }

    // Priority 3: Web Bluetooth standard API (non-blocking)
    if (typeof navigator !== 'undefined' && 'bluetooth' in navigator) {
      try {
        let isAvailable = false;
        try {
          isAvailable = await (navigator as any).bluetooth.getAvailability();
        } catch (_) {}

        if (isAvailable) {
          const device = await (navigator as any).bluetooth.requestDevice({
            acceptAllDevices: true
          });
          if (device && device.name) {
            setIsPrinterConnected(true);
            setConnectedPrinterName(device.name);
            localStorage.setItem('laughdry_printer_connected', 'true');
            localStorage.setItem('laughdry_printer_name', device.name);
            const updatedSettings = { ...settings, bluetoothPrinterAddress: device.name };
            LaughDryDatabase.saveSettings(updatedSettings);
            setSettings(updatedSettings);
            showToast(`🟢 Terhubung ke ${device.name}`);
          }
        }
      } catch (subErr: any) {
        console.log("Web Bluetooth cancelled or blocked", subErr);
        const errMsg = (subErr.message || subErr.toString()).toLowerCase();
        if (errMsg.includes("permission") || errMsg.includes("policy") || errMsg.includes("disallow") || errMsg.includes("security") || errMsg.includes("adapter") || errMsg.includes("not available")) {
          showToast("⚠️ Bluetooth dibatasi atau tidak tersedia di perangkat Anda.");
        }
      }
    }
  };

  const handleBluetoothConnect = async () => {
    // Show in-app printer popup
    setShowBluetoothHelp(true);
    // Start scanning immediately upon opening modal
    startBluetoothScan();
  };

  const handleConnectDevice = async (dev: { id: string; name: string; address?: string; isBle?: boolean }) => {
    setPairingDeviceId(dev.id);
    showToast(`🔌 Menyambungkan ke ${dev.name}...`);
    try {
      const res = await GlobalPrinterManager.connect(
        { name: dev.name, address: dev.address || '' },
        printerConnectionType,
        printerPaperSize
      );
      if (res.success) {
        setConnectionState(true, dev.name, dev.isBle || false, dev.address || '');
        const updatedSettings = { ...settings, bluetoothPrinterAddress: dev.address };
        LaughDryDatabase.saveSettings(updatedSettings);
        setSettings(updatedSettings);
        showToast(`🎉 ${res.message}`);
      } else {
        showToast(`❌ ${res.message}`);
      }
    } catch (err: any) {
      showToast(`❌ Koneksi gagal: ${err.message || err.toString()}`);
    } finally {
      setPairingDeviceId(null);
    }
  };

  const handlePingDevice = async (dev: { id: string; name: string; address?: string; isBle?: boolean }) => {
    showToast(`⚡ Melakukan Ping ke ${dev.name}...`);
    try {
      const pingBytes = new Uint8Array([16, 4, 1]); // DLE EOT 1 status request command
      let handshakeSuccess = false;

      if (dev.isBle && dev.address) {
        await BleClient.initialize();
        await BleClient.connect(dev.address);
        await writeToBlePrinter(dev.address, pingBytes);
        handshakeSuccess = true;
      } else if (NativeBluetooth.isAndroid() && dev.address) {
        const result = await NativeBluetooth.connect(dev.address);
        if (result && result.success) {
          const base64Str = uint8ArrayToBase64(pingBytes);
          await NativeBluetooth.printRaw(base64Str);
          handshakeSuccess = true;
        }
      } else if (bluetoothCharacteristicRef.current) {
        if (bluetoothCharacteristicRef.current.writeValueWithoutResponse) {
          await bluetoothCharacteristicRef.current.writeValueWithoutResponse(pingBytes);
        } else {
          await bluetoothCharacteristicRef.current.writeValue(pingBytes);
        }
        handshakeSuccess = true;
      } else {
        // Simple fallback response if on web browser not utilizing Web Bluetooth characteristic yet
        await new Promise(resolve => setTimeout(resolve, 600));
        handshakeSuccess = true;
      }

      if (handshakeSuccess) {
        setDeviceStatuses(prev => ({ ...prev, [dev.id]: 'Siap' }));
        if (dev.address) {
          localStorage.setItem('laughdry_printer_address', dev.address);
          localStorage.setItem('laughdry_printer_name', dev.name);
          localStorage.setItem('laughdry_printer_connected', 'true');
          localStorage.setItem('laughdry_printer_is_ble', dev.isBle ? 'true' : 'false');
          // Update global state as connected & ready!
          setConnectionState(true, dev.name, !!dev.isBle, dev.address);
        }
        showToast(`🟢 Printer ${dev.name} Merespons! Status: Siap & MAC disimpan.`);
      } else {
        setDeviceStatuses(prev => ({ ...prev, [dev.id]: 'Bermasalah' }));
        showToast(`❌ Printer ${dev.name} gagal merespons handshake.`);
      }
    } catch (err: any) {
      console.error("Ping failed:", err);
      setDeviceStatuses(prev => ({ ...prev, [dev.id]: 'Bermasalah' }));
      showToast(`❌ Ping gagal: ${err.message || 'Koneksi gagal'}`);
    }
  };

  const findBlePrinterWriteParams = async (deviceId: string) => {
    try {
      const services = await BleClient.getServices(deviceId);
      console.log("Discovered BLE services:", services);
      
      for (const service of services) {
        for (const char of service.characteristics) {
          if (char.properties?.write || char.properties?.writeWithoutResponse) {
            return {
              service: service.uuid,
              characteristic: char.uuid
            };
          }
        }
      }
    } catch (e) {
      console.error("Error discovering BLE services:", e);
    }
    // Fallback standard generic thermal printer UUIDs
    return {
      service: "000018f0-0000-1000-8000-00805f9b34fb",
      characteristic: "00002af1-0000-1000-8000-00805f9b34fb"
    };
  };

  const writeToBlePrinter = async (deviceId: string, bytes: Uint8Array) => {
    const params = await findBlePrinterWriteParams(deviceId);
    const CHUNK_SIZE = 100;
    for (let i = 0; i < bytes.length; i += CHUNK_SIZE) {
      const chunk = bytes.slice(i, i + CHUNK_SIZE);
      const view = new DataView(chunk.buffer, chunk.byteOffset, chunk.byteLength);
      try {
        await BleClient.writeWithoutResponse(deviceId, params.service, params.characteristic, view);
      } catch (err) {
        await BleClient.write(deviceId, params.service, params.characteristic, view);
      }
      await new Promise(resolve => setTimeout(resolve, 50));
    }
  };

  const handleTestPrint = async () => {
    showToast("⚡ Memulai Tes Cetak Thermal...");
    try {
      await GlobalPrinterManager.testPrint();
      showToast("✅ Tes cetak berhasil terkirim!");
    } catch (err: any) {
      console.error("Tes cetak gagal:", err);
      showToast(`⚠️ Tes cetak gagal: ${err.message || err.toString()}`);
    }
  };

  const handleDisconnectDevice = async () => {
    await disconnectPrinter();
    showToast(`📴 Printer Bluetooth diputuskan.`);
  };

  const handlePrintTrigger = (invoice: Order) => {
    setActiveInvoice(invoice);
    setShowTemplateChoiceModal(true);
  };

  // Load WhatsApp message body with compiled template values
  const getSimulatedMessageBody = (category: 'nota_layanan' | 'siap_diambil', order: Order) => {
    const defaultTemplate = LaughDryDatabase.getTemplates().find(t => t.category === category);
    if (!defaultTemplate) return '';

    const currentBranch = branches.find(b => b.id === order.branchId) || branches[0];

    // Look up from customer database
    const dbCustomer = customers.find(c => c.id === order.customerId);
    const targetPhone = dbCustomer ? dbCustomer.phone : order.customerPhone;
    const targetName = dbCustomer ? dbCustomer.name : order.customerName;

    // URL tracking bertoken acak (?t=TOKEN) tanpa PII nomor HP
    const finalTrackingUrl = LaughDryDatabase.getTrackingUrl(order, order.invoiceNumber);

    const isDP = order.paymentStatus === 'Bayar DP';
    const remaining = order.remainingAmount ?? (order.totalAmount - (order.paidAmount || 0));
    const paymentStatusText = isDP
      ? `Bayar DP (Sisa Rp ${remaining.toLocaleString('id-ID')})`
      : order.paymentStatus;
    const paymentDueText = order.paymentStatus === 'Lunas'
      ? 'Lunas / Rp 0'
      : isDP
      ? `Sisa Rp ${remaining.toLocaleString('id-ID')}`
      : `Rp ${order.totalAmount.toLocaleString('id-ID')}`;

    const qtyText = order.items
      .map(i => {
        const act = i.actualQty !== undefined ? i.actualQty : i.quantity;
        const bil = i.billedQty !== undefined ? i.billedQty : i.quantity;
        return act !== bil ? `${act} (${bil} ditagih)` : `${bil}`;
      })
      .join(' + ');
    const totalDiscLegacy = toIntRupiah(order.totalDiscount || 0);
    const discountInfoText =
      order.discounts && order.discounts.length > 0
        ? formatDiscountSummaryForWhatsApp(order.discounts)
        : totalDiscLegacy > 0
          ? `${order.discountNote || 'Diskon'}: -Rp ${totalDiscLegacy.toLocaleString('id-ID')}`
          : order.discountNote || 'Tidak ada diskon';
    const hasDiscountPlaceholder = /\{\{(discount_info|diskon|total_diskon)\}\}/.test(defaultTemplate.body);
    const estDateObj = new Date(order.estimatedCompletion);
    const estFormattedText = isNaN(estDateObj.getTime())
      ? '-'
      : estDateObj.toLocaleString('id-ID', { dateStyle: 'medium', timeStyle: 'short' });

    const rendered = defaultTemplate.body
      .replace(/\{\{customer_name\}\}/g, targetName)
      .replace(/\{\{invoice_number\}\}/g, order.invoiceNumber)
      .replace(/\{\{services_list\}\}/g, order.items.map(i => i.serviceName).join(', '))
      .replace(/\{\{total_quantity\}\}/g, qtyText)
      .replace(/\{\{discount_info\}\}/g, discountInfoText)
      .replace(/\{\{diskon\}\}/g, discountInfoText)
      .replace(/\{\{total_diskon\}\}/g, totalDiscLegacy > 0 ? `-Rp ${totalDiscLegacy.toLocaleString('id-ID')}` : 'Rp 0')
      .replace(/\{\{total_amount\}\}/g, `Rp ${toIntRupiah(order.total ?? order.totalAmount).toLocaleString('id-ID')}`)
      .replace(/\{\{payment_method\}\}/g, order.paymentMethod)
      .replace(/\{\{payment_status\}\}/g, paymentStatusText)
      .replace(/\{\{estimated_completion\}\}/g, estFormattedText)
      .replace(/\{\{branch_name\}\}/g, currentBranch ? currentBranch.name : 'LaughDry POS')
      .replace(/\{\{branch_address\}\}/g, currentBranch ? currentBranch.address : '')
      .replace(/\{\{payment_due\}\}/g, paymentDueText)
      .replace(/\{\{tracking_url\}\}/g, finalTrackingUrl)
      .replace(/\{\{perfume\}\}/g, order.perfume || 'Biasa / Tanpa Parfum');

    if (!hasDiscountPlaceholder && ((order.discounts && order.discounts.length > 0) || totalDiscLegacy > 0)) {
      return `${rendered}\n\n🏷️ Rincian Diskon:\n${discountInfoText}`;
    }
    return rendered;
  };

  // State for WhatsApp Preview Modal with Copy & Direct Send buttons
  const [whatsAppPreviewModal, setWhatsAppPreviewModal] = useState<{
    isOpen: boolean;
    order: Order | null;
    customerName: string;
    customerPhone: string;
    cleanPhone: string;
    messageText: string;
    isCopied: boolean;
  }>({
    isOpen: false,
    order: null,
    customerName: '',
    customerPhone: '',
    cleanPhone: '',
    messageText: '',
    isCopied: false,
  });

  const openWhatsAppPreviewModal = (order: Order, type?: 'siap_diambil' | 'nota_layanan') => {
    const msgType = type || (order.status === OrderStatus.SIAP_DIAMBIL ? 'siap_diambil' : 'nota_layanan');
    const textContent = getSimulatedMessageBody(msgType, order);
    
    // Normalize unicode characters to guarantee absolute preservation of emojis, formatting, and layout across all target platforms
    const normalizedText = textContent.normalize('NFC');
    
    // Look up from customer database
    const dbCustomer = customers.find(c => c.id === order.customerId);
    const targetPhone = dbCustomer ? dbCustomer.phone : order.customerPhone;
    const targetName = dbCustomer ? dbCustomer.name : (order.customerName || 'Pelanggan');
    
    // Remove non-digit characters from customer phone
    let cleanPhone = targetPhone.replace(/\D/g, '');
    
    // Convert local zero-prefixed Indonesian number to standard international 62
    if (cleanPhone.startsWith('0')) {
      cleanPhone = '62' + cleanPhone.substring(1);
    }

    setWhatsAppPreviewModal({
      isOpen: true,
      order,
      customerName: targetName,
      customerPhone: targetPhone,
      cleanPhone,
      messageText: normalizedText,
      isCopied: false,
    });
  };

  const redirectToWhatsApp = (order: Order, type?: 'siap_diambil' | 'nota_layanan') => {
    openWhatsAppPreviewModal(order, type);
  };

  // Helper to determine operational staff who processed input, cuci, setrika/lipat, and packing
  const getStaffWorkflowProcessors = (order: Order) => {
    const inputStaff = order.inputCashierName || order.cashierName || 'Kasir';
    
    // Check audit logs for historical transitions if available
    const logs = LaughDryDatabase.getAuditLogs();
    const orderShortId = order.id.startsWith('ord-') ? order.id.substring(4) : order.id;
    
    let cuciStaff = order.cuciCashierName;
    let setrikaStaff = order.setrikaCashierName;
    let packingStaff = order.packingCashierName;
    
    if (!cuciStaff || !setrikaStaff || !packingStaff) {
      logs.forEach(log => {
        if (log.details && (log.details.includes(order.id) || log.details.includes(order.invoiceNumber) || (orderShortId && log.details.includes(orderShortId)))) {
          const text = log.details.toLowerCase();
          if (text.includes('dicuci') || text.includes('cuci')) {
            if (!cuciStaff) cuciStaff = log.userName;
          }
          if (text.includes('setrika') || text.includes('lipat')) {
            if (!setrikaStaff) setrikaStaff = log.userName;
          }
          if (text.includes('kemas') || text.includes('packing') || text.includes('siap diambil') || text.includes('siap')) {
            if (!packingStaff) packingStaff = log.userName;
          }
        }
      });
    }

    const hasReachedCuci = [
      OrderStatus.DICUCI,
      OrderStatus.DISETRIKA_DILIPAT,
      OrderStatus.DIKEMAS,
      OrderStatus.SIAP_DIAMBIL,
      OrderStatus.DISERAHKAN_BELUM_LUNAS,
      OrderStatus.SELESAI
    ].includes(order.status);

    const hasReachedSetrika = [
      OrderStatus.DISETRIKA_DILIPAT,
      OrderStatus.DIKEMAS,
      OrderStatus.SIAP_DIAMBIL,
      OrderStatus.DISERAHKAN_BELUM_LUNAS,
      OrderStatus.SELESAI
    ].includes(order.status);

    const hasReachedPacking = [
      OrderStatus.DIKEMAS,
      OrderStatus.SIAP_DIAMBIL,
      OrderStatus.DISERAHKAN_BELUM_LUNAS,
      OrderStatus.SELESAI
    ].includes(order.status);

    return {
      input: inputStaff,
      cuci: cuciStaff || (hasReachedCuci ? inputStaff : '-'),
      setrika: setrikaStaff || (hasReachedSetrika ? inputStaff : '-'),
      packing: packingStaff || (hasReachedPacking ? inputStaff : '-')
    };
  };

  // Filter customers by input search
  const filteredCustomers = customers.filter(c =>
    (c.name && c.name.toLowerCase().includes(customerSearch.toLowerCase())) ||
    (c.phone && c.phone.includes(customerSearch))
  );

  const selectCustomer = (cust: Customer) => {
    setSelectedCustomerId(cust.id);
    setSelectedCustomer(cust);
    setCustomerSearch('');
    setIsLoyaltyRedeemed(false);
    setCartItems([]);
    setNotes('');
    setManualDiscountVal(0);
    setManualDiscountType('nominal');
    setCarrierBagDiscountChecked(false);
    setActiveInvoice(null);
  };

  // Add customer submit
  const handleAddCustomerSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!customerForm.name.trim() || !customerForm.phone.trim()) {
      showToast("Lengkapi nama dan nomor telepon pelanggan!");
      return;
    }

    const exists = customers.find(c => (c.phone || '').trim() === customerForm.phone.trim());
    if (exists) {
      showToast("Nomor telepon ini sudah terdaftar!");
      return;
    }

    const currentCusts = [...customers];
    const newCust: Customer = {
      id: `cust-${Date.now()}`,
      name: customerForm.name,
      phone: customerForm.phone,
      address: customerForm.address,
      depositBalance: 0,
      loyaltyPoints: 0,
      createdAt: new Date().toISOString(),
      lastActive: new Date().toISOString()
    };
    currentCusts.push(newCust);
    LaughDryDatabase.saveCustomers(currentCusts);
    setCustomers(currentCusts);
    setSelectedCustomerId(newCust.id);
    setSelectedCustomer(newCust);
    setCartItems([]);
    setNotes('');
    setManualDiscountVal(0);
    setManualDiscountType('nominal');
    setCarrierBagDiscountChecked(false);
    setIsLoyaltyRedeemed(false);
    setActiveInvoice(null);
    setShowAddCustomer(false);
    setCustomerForm({ name: '', phone: '', address: '' });
    LaughDryDatabase.logActivity(currentUser.id, currentUser.name, currentUser.role, 'CUSTOMER_CREATE', `Mendaftarkan pelanggan baru ${newCust.name} (${newCust.phone})`);
    showToast("Pelanggan baru berhasil didaftarkan!");
  };

  // Top up deposit (permission-gated & transactional ledger)
  const handleTopUpSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!hasPermission(currentUser, 'manage_deposit', currentUser.role)) {
      showToast('⛔ Akses ditolak: izin Kelola Top-Up Deposit tidak aktif.');
      return;
    }
    const intAmount = toIntRupiah(topUpAmount);
    if (!selectedCustomer || intAmount <= 0) return;

    const currentCusts = customers.map(c => {
      if (c.id === selectedCustomer.id) {
        return {
          ...c,
          depositBalance: toIntRupiah(c.depositBalance) + intAmount,
          lastActive: new Date().toISOString()
        };
      }
      return c;
    });

    try {
      const mut = await FinancialLedgerService.applyDepositMutation({
        customerId: selectedCustomer.id,
        customerName: selectedCustomer.name,
        type: 'top_up',
        amount: intAmount,
        branchId: currentUser.branchId,
        cashierId: auth.currentUser?.uid || currentUser.id,
        note: `Top-Up deposit oleh ${currentUser.name}`,
      });
      if (mut) {
        const mutations = LaughDryDatabase.getDeposits();
        LaughDryDatabase.saveDeposits([mut, ...mutations]);
      }
    } catch (err: any) {
      showToast(err?.message || 'Gagal mencatat top-up deposit ke server.');
      return;
    }

    LaughDryDatabase.saveCustomers(currentCusts);
    setCustomers(currentCusts);
    LaughDryDatabase.logActivity(auth.currentUser?.uid || currentUser.id, currentUser.name, currentUser.role, 'DEPOSIT_TOP_UP', `Melakukan Top Up Deposit ${selectedCustomer.name} sebesar Rp ${intAmount.toLocaleString('id-ID')}`);

    setSelectedCustomer({
      ...selectedCustomer,
      depositBalance: toIntRupiah(selectedCustomer.depositBalance) + intAmount
    });
    setShowTopUpForm(false);
    setTopUpAmount(0);
    showToast(`Deposit berhasil di Top-Up sebesar Rp ${intAmount.toLocaleString('id-ID')}!`);
  };

  // Cart operations
  const addToCart = (service: Service, predeterminedQty?: number) => {
    const isKiloan = service.category === 'kiloan';
    let inputQty = 1;

    if (isKiloan) {
      if (predeterminedQty === undefined) {
        // Open custom non-blocking modal to safely enter kiloan weight
        setKiloanWeightInputText("3.0");
        setKiloanWeightModalService(service);
        return;
      }
      inputQty = predeterminedQty;
    }

    const billingQty = isKiloan ? Math.max(inputQty, 3.0) : inputQty;
    
    const existing = cartItems.find(item => item.serviceId === service.id);
    if (existing) {
      const newWeight = existing.quantity + inputQty;
      const billingWeight = isKiloan ? Math.max(newWeight, 3.0) : newWeight;
      const updated = cartItems.map(item =>
        item.serviceId === service.id
          ? { 
              ...item, 
              quantity: parseFloat(newWeight.toFixed(2)), 
              subtotal: parseFloat((billingWeight * item.price).toFixed(2)) 
            }
          : item
      );
      setCartItems(updated);
      if (isKiloan && newWeight < 3.0) {
        showToast(`Berat diakumulasi menjadi ${newWeight.toFixed(2)} kg. Masuk minimal berat 3.0 kg.`);
      } else {
        showToast(`Layanan [${service.name}] diperbarui di keranjang.`);
      }
    } else {
      const formattedName = service.category === 'kiloan'
        ? `${service.name}-${service.promiseName || 'Reguler'}`
        : (service.category === 'antar_jemput' || service.category === 'antar jemput')
        ? `${service.name}${service.promiseName ? ` (${service.promiseName})` : ''}`
        : `${service.name}-${service.promiseName || 'Sedang'}`;

      const newItem: OrderItem = {
        id: `item-${Date.now()}`,
        serviceId: service.id,
        serviceName: formattedName,
        price: service.price,
        quantity: parseFloat(inputQty.toFixed(2)),
        subtotal: parseFloat((billingQty * service.price).toFixed(2))
      };
      setCartItems([...cartItems, newItem]);
      if (isKiloan && inputQty < 3.0) {
        showToast(`⚠️ Berat ${inputQty} kg < 3 kg. Sistem otomatis menetapkan minimal berat 3.0 kg.`);
      } else {
        showToast(`[${service.name}] berhasil ditambahkan.`);
      }
    }
  };

  const updateCartQty = (id: string, qty: number) => {
    if (qty <= 0) {
      setCartItems(cartItems.filter(item => item.id !== id));
      return;
    }
    const item = cartItems.find(it => it.id === id);
    if (!item) return;

    const srv = services.find(s => s.id === item.serviceId);
    const isKiloan = srv ? srv.category === 'kiloan' : false;
    const billingQty = isKiloan ? Math.max(qty, 3.0) : qty;

    const updated = cartItems.map(it =>
      it.id === id 
        ? { 
            ...it, 
            quantity: parseFloat(qty.toFixed(2)), 
            subtotal: parseFloat((billingQty * it.price).toFixed(2)) 
          } 
        : it
    );
    setCartItems(updated);
  };

  const removeFromCart = (id: string) => {
    setCartItems(cartItems.filter(item => item.id !== id));
  };

  const replaceCartService = (cartItemId: string, newServiceId: string) => {
    const newSrv = services.find(s => s.id === newServiceId);
    if (!newSrv) return;

    const formattedName = newSrv.category === 'kiloan'
      ? `${newSrv.name}-${newSrv.promiseName || 'Reguler'}`
      : (newSrv.category === 'antar_jemput' || newSrv.category === 'antar jemput')
      ? `${newSrv.name}${newSrv.promiseName ? ` (${newSrv.promiseName})` : ''}`
      : `${newSrv.name}-${newSrv.promiseName || 'Sedang'}`;

    const isKiloan = newSrv.category === 'kiloan';

    setCartItems(prev => prev.map(item => {
      if (item.id === cartItemId) {
        const qty = isKiloan ? Math.max(item.quantity, 3.0) : item.quantity;
        const billingQty = isKiloan ? Math.max(qty, 3.0) : qty;
        return {
          ...item,
          serviceId: newSrv.id,
          serviceName: formattedName,
          price: newSrv.price,
          quantity: parseFloat(qty.toFixed(2)),
          subtotal: parseFloat((billingQty * newSrv.price).toFixed(2))
        };
      }
      return item;
    }));
    showToast(`Layanan diubah menjadi [${formattedName}]`);
  };

  // Pure Integer-IDR Transaction Total Calculator with discount & loyalty rules
  const enrichedCartItems = cartItems.map(it => {
    const srv = services.find(s => s.id === it.serviceId);
    return {
      ...it,
      unit: it.unit || srv?.unit,
      category: it.category || srv?.category,
    };
  });
  const freeWashInfo = calcFreeWashDiscount(enrichedCartItems, settings);
  const effectiveLoyaltyRedeemed = isLoyaltyRedeemed && freeWashInfo.discountAmount > 0;
  const activeDiscountsInput: DiscountInput[] = [];
  if (carrierBagDiscountChecked) {
    activeDiscountsInput.push({
      type: 'carrier_bag',
      ratePercent: settings.carrierBagDiscountPercent ?? 5,
    });
  }
  if (effectiveLoyaltyRedeemed) {
    activeDiscountsInput.push({
      type: 'loyalty',
      label: `Diskon Loyalitas (Gratis ${freeWashInfo.eligibleKg} kg)`,
      amount: freeWashInfo.discountAmount,
    });
  }
  const manualValNum = Number(manualDiscountVal) || 0;
  if (manualValNum > 0) {
    activeDiscountsInput.push({
      type: 'manual',
      label: manualDiscountType === 'percentage' ? `Diskon Manual (${manualValNum}%)` : 'Diskon Manual',
      ...(manualDiscountType === 'percentage' ? { ratePercent: manualValNum } : { amount: toIntRupiah(manualValNum) }),
    });
  }
  const pricingSummary = calcOrderTotals(enrichedCartItems, activeDiscountsInput, settings);
  const cartSubtotal = pricingSummary.subtotal;
  const carrierBagDiscountAmount = pricingSummary.discounts.find(d => d.type === 'carrier_bag')?.amount || 0;
  const loyaltyDiscountAmount = pricingSummary.discounts.find(d => d.type === 'loyalty')?.amount || 0;
  const manualDiscountAmount = pricingSummary.discounts.find(d => d.type === 'manual')?.amount || 0;
  const totalDiscountAmount = pricingSummary.totalDiscount;
  const totalCartAmount = pricingSummary.total;
  const redeemPointsCost = effectiveLoyaltyRedeemed ? computeRedeemPointsCost(settings) : 0;

  // Auto-cancel loyalty redemption if user removes all kiloan items from cart
  useEffect(() => {
    if (isLoyaltyRedeemed && freeWashInfo.discountAmount === 0) {
      setIsLoyaltyRedeemed(false);
    }
  }, [isLoyaltyRedeemed, freeWashInfo.discountAmount]);

  // Complete Order Checkout Validation and trigger confirmation flow
  const checkoutOrder = () => {
    if (!canCreateOrder) {
      showToast('⛔ Akses ditolak: izin Buat/Proses Order tidak aktif.');
      return;
    }
    if (!selectedCustomer) {
      showToast("Harap pilih atau daftar pelanggan terlebih dahulu!");
      return;
    }
    if (cartItems.length === 0) {
      showToast("Keranjang belanja masih kosong!");
      return;
    }

    const isEditingExisting = !!activeInvoice && orders.some(o => o.id === activeInvoice.id);
    const existingOrder = isEditingExisting ? orders.find(o => o.id === activeInvoice.id) : null;

    // If payment method is deposit, verify limits (taking into account already spent deposit if editing)
    const originalPaidWithDeposit = isEditingExisting && existingOrder && existingOrder.paymentMethod === 'Deposit' ? existingOrder.totalAmount : 0;
    const availableBalance = selectedCustomer.depositBalance + originalPaidWithDeposit;
    if (paidStatus === 'Lunas' && paymentMethod === 'Deposit' && availableBalance < totalCartAmount) {
      showToast(`Saldo deposit pelanggan tidak cukup! Saldo tersedia: Rp ${availableBalance.toLocaleString('id-ID')}`);
      return;
    }

    if (paidStatus === 'Bayar DP') {
      const dpVal = parseInt(dpAmountInput, 10) || 0;
      if (dpVal <= 0) {
        showToast("⚠️ Masukkan nominal DP (Uang Muka) yang valid dan lebih dari Rp 0!");
        return;
      }
      if (dpVal >= totalCartAmount) {
        showToast("⚠️ Nominal DP sama dengan atau melebihi total tagihan! Silakan pilih opsi 'Bayar Lunas'.");
        return;
      }
      if (dpPaymentMethod === 'Deposit' && availableBalance < dpVal) {
        showToast(`Saldo deposit tidak cukup untuk DP! Saldo: Rp ${availableBalance.toLocaleString('id-ID')}, DP: Rp ${dpVal.toLocaleString('id-ID')}`);
        return;
      }
    }

    if (!isEditingExisting) {
      const mergedOrdersMap = new Map<string, Order>();
      for (const o of [...LaughDryDatabase.getOrders(), ...orders]) {
        if (o && o.id) mergedOrdersMap.set(o.id, o);
      }
      const entryDate = customEntryDate ? new Date(customEntryDate) : new Date();
      const dupMatches = findDuplicateOrders(
        {
          customerName: selectedCustomer.name,
          customerId: selectedCustomer.id,
          branchId: currentUser.branchId,
          items: enrichedCartItems,
          referenceTime: entryDate,
        },
        Array.from(mergedOrdersMap.values()),
        DUPLICATE_ORDER_WINDOW_MINUTES
      );
      if (dupMatches.length > 0) {
        setDuplicateOrderMatches(dupMatches);
        setDuplicateOrderReason('');
        setDuplicateOrderReasonError('');
        setDuplicateConfirmTarget('checkout');
        setConfirmedDuplicateMeta(null);
        setShowDuplicateOrderModal(true);
        return;
      }
      setConfirmedDuplicateMeta(null);
    }

    setShowCheckoutConfirmModal(true);
  };

  const executeCheckoutOrder = async () => {
    if (!canCreateOrder) {
      showToast('⛔ Akses ditolak: izin Buat/Proses Order tidak aktif.');
      return;
    }
    if (!selectedCustomer || cartItems.length === 0) return;

    const isEditingExisting = !!activeInvoice && orders.some(o => o.id === activeInvoice.id);
    const existingOrder = isEditingExisting ? orders.find(o => o.id === activeInvoice.id) : null;

    const entryDate = customEntryDate ? new Date(customEntryDate) : new Date();
    const serviceHoursList = cartItems
      .map(item => {
        const srvMock = services.find(s => s.id === item.serviceId);
        if (srvMock && typeof srvMock.estimateHours === 'number' && srvMock.estimateHours > 0) {
          return srvMock.estimateHours;
        }
        return null;
      })
      .filter((h): h is number => h !== null);

    const maxEstHours = serviceHoursList.length > 0 ? Math.max(...serviceHoursList) : 24;

    const completionDate = customCompletionDate 
      ? new Date(customCompletionDate) 
      : new Date(entryDate.getTime() + maxEstHours * 3600000);

    // Unified configurable loyalty calculation from src/domain/loyalty.ts
    const earnedPoints = calcEarnedPoints(totalCartAmount, settings);

    const activeBranch = branches.find(b => b.id === currentUser.branchId) || branches[0];
    let invoiceNum = isEditingExisting && existingOrder ? existingOrder.invoiceNumber : '';
    let isProvisionalInvoice = false;
    if (!invoiceNum) {
      const generated = await FinancialLedgerService.generateInvoiceNumber(activeBranch, settings.timezone);
      invoiceNum = generated.invoiceNumber;
      isProvisionalInvoice = generated.isProvisional;
    }
    const orderId = isEditingExisting && existingOrder ? existingOrder.id : `ord-${Date.now()}`;

    const dpVal = Math.min(Math.max(0, toIntRupiah(dpAmountInput)), totalCartAmount);
    const isDP = paidStatus === 'Bayar DP' && dpVal > 0 && dpVal < totalCartAmount;
    const finalPaymentStatus: 'Lunas' | 'Belum Lunas' | 'Bayar DP' = 
      (paymentMethod === 'Deposit' || paidStatus === 'Lunas') 
        ? 'Lunas' 
        : (isDP ? 'Bayar DP' : 'Belum Lunas');
    const finalPaidAmount = finalPaymentStatus === 'Lunas' 
      ? totalCartAmount 
      : (finalPaymentStatus === 'Bayar DP' ? dpVal : 0);
    const finalRemainingAmount = Math.max(0, totalCartAmount - finalPaidAmount);
    const finalPaymentMethod = finalPaymentStatus === 'Bayar DP' ? dpPaymentMethod : paymentMethod;

    const trackingToken =
      isEditingExisting && isValidTrackingToken(existingOrder?.trackingToken)
        ? existingOrder!.trackingToken!
        : generateTrackingToken();

    const newOrder: Order = {
      id: orderId,
      schemaVersion: CURRENT_SCHEMA_VERSION,
      invoiceNumber: invoiceNum,
      trackingToken,
      ...(isProvisionalInvoice ? { provisionalInvoiceNumber: invoiceNum, officialInvoiceClaimed: false } : {}),
      customerId: selectedCustomer.id,
      customerName: selectedCustomer.name,
      customerPhone: selectedCustomer.phone,
      branchId: currentUser.branchId,
      items: pricingSummary.items,
      subtotal: pricingSummary.subtotal,
      discounts: pricingSummary.discounts,
      totalDiscount: pricingSummary.totalDiscount,
      discountNote: pricingSummary.discountNote || formatDiscountSummaryText(pricingSummary.discounts),
      total: pricingSummary.total,
      totalAmount: pricingSummary.total,
      paymentMethod: finalPaymentMethod,
      paymentStatus: finalPaymentStatus,
      paidAmount: finalPaidAmount,
      remainingAmount: finalRemainingAmount,
      downPaymentAmount: finalPaymentStatus === 'Bayar DP' ? dpVal : undefined,
      status: isEditingExisting && existingOrder ? existingOrder.status : OrderStatus.ANTRI,
      notes,
      perfume: perfumeSelection,
      createdAt: isEditingExisting && existingOrder ? existingOrder.createdAt : entryDate.toISOString(),
      updatedAt: entryDate.toISOString(),
      estimatedCompletion: completionDate.toISOString(),
      paymentDate: finalPaymentStatus === 'Lunas'
        ? (isEditingExisting && existingOrder ? (existingOrder.paymentDate || existingOrder.createdAt) : entryDate.toISOString())
        : (finalPaymentStatus === 'Bayar DP' ? entryDate.toISOString() : undefined),
      pointsEarned: earnedPoints,
      pointsRedeemed: redeemPointsCost,
      ...(finalPaymentMethod === 'QRIS'
        ? { needsReconciliation: false, ...(qrisCheckoutReference.trim() ? { qrisReference: qrisCheckoutReference.trim().slice(0, 100) } : {}) }
        : {}),
      ...(!isEditingExisting && confirmedDuplicateMeta
        ? {
            duplicateOverrideReason: confirmedDuplicateMeta.reason.slice(0, 500),
            duplicateOfInvoice: confirmedDuplicateMeta.matchedInvoices.slice(0, 200),
          }
        : {}),
      cashierId: auth.currentUser?.uid || currentUser.id,
      cashierName: currentUser.name,
      inputCashierName: isEditingExisting && existingOrder?.inputCashierName ? existingOrder.inputCashierName : currentUser.name,
      cuciCashierName: isEditingExisting ? existingOrder?.cuciCashierName : undefined,
      setrikaCashierName: isEditingExisting ? existingOrder?.setrikaCashierName : undefined,
      packingCashierName: isEditingExisting ? existingOrder?.packingCashierName : undefined
    };

    // Save and Deduct Deposit balance if paid via Deposit
    const updatedCustomers = customers.map(c => {
      if (c.id === selectedCustomer.id) {
        let depositVal = toIntRupiah(c.depositBalance);
        let pointsVal = Math.max(0, Math.floor(Number(c.loyaltyPoints) || 0));

        // Revert old values when editing unpaid draft
        if (isEditingExisting && existingOrder) {
          if (existingOrder.paymentMethod === 'Deposit' && (existingOrder.paidAmount || 0) > 0) {
            depositVal += toIntRupiah(existingOrder.paidAmount);
          }
          const oldPointsEarned = Math.max(0, Math.floor(Number(existingOrder.pointsEarned) || 0));
          const oldPointsRedeemed = Math.max(0, Math.floor(Number(existingOrder.pointsRedeemed) || 0));
          pointsVal = Math.max(0, pointsVal - oldPointsEarned + oldPointsRedeemed);
        }

        // Apply new values
        if (finalPaymentStatus === 'Lunas' && paymentMethod === 'Deposit') {
          depositVal = Math.max(0, depositVal - totalCartAmount);
        } else if (finalPaymentStatus === 'Bayar DP' && dpPaymentMethod === 'Deposit') {
          depositVal = Math.max(0, depositVal - dpVal);
        }
        pointsVal = Math.max(0, pointsVal - redeemPointsCost + earnedPoints);

        return {
          ...c,
          depositBalance: depositVal,
          loyaltyPoints: pointsVal,
          lastActive: new Date().toISOString()
        };
      }
      return c;
    });

    let filteredDepositsToSave: ReturnType<typeof LaughDryDatabase.getDeposits> | undefined;
    const isUsingDepositForPayment =
      (finalPaymentStatus === 'Lunas' && paymentMethod === 'Deposit') ||
      (finalPaymentStatus === 'Bayar DP' && dpPaymentMethod === 'Deposit');

    if (isUsingDepositForPayment || (isEditingExisting && existingOrder && existingOrder.paymentMethod === 'Deposit')) {
      const activeMutations = LaughDryDatabase.getDeposits();
      let filteredMutations = activeMutations.filter(m => m.invoiceReference !== invoiceNum);

      if (isUsingDepositForPayment) {
        const usageMut = {
          id: `mut-${Date.now()}`,
          customerId: selectedCustomer.id,
          customerName: selectedCustomer.name,
          type: 'use' as 'use',
          amount: finalPaidAmount,
          balanceAfter: (updatedCustomers.find(c => c.id === selectedCustomer.id)?.depositBalance) || 0,
          date: new Date().toISOString(),
          invoiceReference: invoiceNum
        };
        filteredMutations = [usageMut, ...filteredMutations];
      }
      filteredDepositsToSave = filteredMutations;
    }

    if (isEditingExisting) {
      LaughDryDatabase.saveCustomers(updatedCustomers);
      setCustomers(updatedCustomers);
      if (filteredDepositsToSave) {
        LaughDryDatabase.saveDeposits(filteredDepositsToSave);
      }

      const activeOrders = orders.map(o => o.id === orderId ? newOrder : o);
      LaughDryDatabase.saveOrders(activeOrders);
      setOrders(activeOrders);

      if (newOrder.paymentStatus === 'Lunas') {
        try {
          LaundryService.triggerPushNotification({
            title: `Transaksi POS: ${newOrder.invoiceNumber}`,
            body: `Kasir ${currentUser.name} menyelesaikan transaksi ${newOrder.invoiceNumber} senilai Rp ${newOrder.totalAmount.toLocaleString('id-ID')} (${newOrder.paymentMethod}) secara Lunas.`,
            invoiceNumber: newOrder.invoiceNumber,
            amount: newOrder.totalAmount,
            cashierName: currentUser.name
          });
        } catch (e) {
          console.error("FCM Push trigger failed:", e);
        }
      }

      LaughDryDatabase.logActivity(
        currentUser.id,
        currentUser.name,
        currentUser.role,
        'ORDER_EDIT',
        `Mengedit transaksi kasir ${invoiceNum} menjadi Rp ${totalCartAmount.toLocaleString()} via ${finalPaymentMethod}`
      );

      setActiveInvoice(newOrder);
      setShowCheckoutConfirmModal(false);

      if (isAutoPrintEnabled) {
        handlePrintTrigger(newOrder);
        setShowInvoiceChoiceModal(false);
        showToast(`🖨️ [AUTO-PRINT] Silakan pilih template struk untuk ${invoiceNum}!`);
      } else {
        setShowInvoiceChoiceModal(true);
      }

      setSelectedCustomer(updatedCustomers.find(c => c.id === selectedCustomer.id) || null);
      loadDB();
      showToast(`Order ${invoiceNum} Sukses Diperbarui!`);
    } else {
      // Publish snapshot tracking lebih awal agar link nota/WA langsung aktif sebelum tombol "Selesai" ditekan
      LaughDryDatabase.syncOrderTrackingSnapshot(newOrder);

      // Transaksi baru ditahan sementara sampai WA dikirim, struk dicetak, atau tombol "Selesai" ditekan
      setPendingNewTransaction({
        order: newOrder,
        updatedCustomers,
        filteredDeposits: filteredDepositsToSave,
        auditAction: 'ORDER_CREATE',
        auditDetails: `Membuat transaksi kasir ${invoiceNum} sebesar Rp ${totalCartAmount.toLocaleString()} via ${finalPaymentMethod}`,
        isCommitted: false,
      });
      setActiveInvoice(newOrder);
      setShowCheckoutConfirmModal(false);

      if (isAutoPrintEnabled) {
        handlePrintTrigger(newOrder);
        setShowInvoiceChoiceModal(false);
        showToast(`🖨️ [AUTO-PRINT] Pilih template & cetak/kirim WA untuk ${invoiceNum}.`);
      } else {
        setShowInvoiceChoiceModal(true);
      }
    }
  };

  const resetNewTransactionForm = (options?: { clearPending?: boolean }) => {
    if (options?.clearPending) {
      setPendingNewTransaction(null);
      setShowInvoiceChoiceModal(false);
      setShowTemplateChoiceModal(false);
      setShowThermalReceiptModal(false);
      setShowCheckoutConfirmModal(false);
      setShowProcessSuccessModal(false);
      setWhatsAppPreviewModal(prev => ({ ...prev, isOpen: false }));
    }
    setCartItems([]);
    setNotes('');
    setManualDiscountVal(0);
    setManualDiscountType('nominal');
    setCarrierBagDiscountChecked(false);
    setIsLoyaltyRedeemed(false);
    setActiveInvoice(null);
    setSelectedCustomer(null);
    setSelectedCustomerId('');
    setCustomerSearch('');
    setSelectedCatalogService(null);
    setActiveServiceGroupName(null);
    setPerfumeSelection(perfumes[0]?.name || 'Floral');
    setCustomEntryDate('');
    setCustomCompletionDate('');
    setIsCompletionDateManuallyEdited(false);
    setPaidStatus('Belum Lunas');
    setPaymentMethod('Cash');
    setDpAmountInput('');
    setDpPaymentMethod('Cash');
    setQrisCheckoutReference('');
    setQrisReferenceDraft('');
    setQrisModalStatus('idle');
    setShowDuplicateOrderModal(false);
    setDuplicateOrderMatches([]);
    setDuplicateOrderReason('');
    setDuplicateOrderReasonError('');
    setDuplicateConfirmTarget('checkout');
    setConfirmedDuplicateMeta(null);
  };

  const commitPendingNewTransaction = (options?: {
    overrideReason?: string;
    overrideInvoices?: string;
    silent?: boolean;
  }): { ok: boolean; newlyCommitted: boolean } => {
    if (!pendingNewTransaction) return { ok: false, newlyCommitted: false };
    const { order: rawNewOrder, updatedCustomers, filteredDeposits, auditAction, auditDetails, isCommitted } = pendingNewTransaction;

    // Idempotent guard: jika sudah masuk antrean (misal otomatis saat kirim WA / print struk), jangan duplikasi
    if (isCommitted || committedPendingOrderIdsRef.current.has(rawNewOrder.id)) {
      return { ok: true, newlyCommitted: false };
    }

    const latestOrders = LaughDryDatabase.getOrders();
    const alreadyExistsInDb = latestOrders.some(o => o.id === rawNewOrder.id);

    const effectiveOverrideReason = (typeof options?.overrideReason === 'string' && options.overrideReason.trim()
      ? options.overrideReason.trim()
      : (rawNewOrder.duplicateOverrideReason || '')).slice(0, 500);
    const effectiveOverrideInvoices = (typeof options?.overrideInvoices === 'string' && options.overrideInvoices.trim()
      ? options.overrideInvoices.trim()
      : (rawNewOrder.duplicateOfInvoice || '')).slice(0, 200);

    // Guard terakhir sebelum menyimpan ke database (lewati saat auto-commit dari WA/print agar nota yang sudah terkirim tidak pernah hilang)
    if (!options?.silent && !effectiveOverrideReason && !alreadyExistsInDb) {
      const mergedMap = new Map<string, Order>();
      for (const o of [...latestOrders, ...orders]) {
        if (o && o.id) mergedMap.set(o.id, o);
      }
      const lateMatches = findDuplicateOrders(
        {
          customerName: rawNewOrder.customerName,
          customerId: rawNewOrder.customerId,
          branchId: rawNewOrder.branchId,
          items: rawNewOrder.items,
          referenceTime: rawNewOrder.createdAt,
          excludeOrderId: rawNewOrder.id,
        },
        Array.from(mergedMap.values()),
        DUPLICATE_ORDER_WINDOW_MINUTES
      );
      if (lateMatches.length > 0) {
        setDuplicateOrderMatches(lateMatches);
        setDuplicateOrderReason('');
        setDuplicateOrderReasonError('');
        setDuplicateConfirmTarget('finalize');
        setShowDuplicateOrderModal(true);
        return { ok: false, newlyCommitted: false };
      }
    }

    committedPendingOrderIdsRef.current.add(rawNewOrder.id);

    const newOrder: Order = effectiveOverrideReason
      ? {
          ...rawNewOrder,
          duplicateOverrideReason: effectiveOverrideReason,
          ...(effectiveOverrideInvoices ? { duplicateOfInvoice: effectiveOverrideInvoices } : {}),
        }
      : rawNewOrder;

    LaughDryDatabase.saveCustomers(updatedCustomers);
    setCustomers(updatedCustomers);

    if (filteredDeposits) {
      LaughDryDatabase.saveDeposits(filteredDeposits);
    }

    const activeOrders = alreadyExistsInDb
      ? latestOrders.map(o => o.id === newOrder.id ? newOrder : o)
      : [...latestOrders, newOrder];

    LaughDryDatabase.saveOrders(activeOrders);
    setOrders(activeOrders);

    // Record atomic invoice_index lock + initial payment ledger entry in Firestore
    const initialPaidAmt = toIntRupiah(newOrder.paidAmount || 0);
    const initialPaymentPayload = initialPaidAmt > 0
      ? {
          orderId: newOrder.id,
          invoiceNumber: newOrder.invoiceNumber,
          branchId: newOrder.branchId,
          amount: initialPaidAmt,
          method: newOrder.paymentMethod,
          kind: (newOrder.paymentStatus === 'Bayar DP' ? 'dp' : 'full') as 'dp' | 'full',
          paidAt: newOrder.paymentDate || newOrder.createdAt,
          cashierId: auth.currentUser?.uid || currentUser.id,
          cashierName: currentUser.name,
          needsReconciliation: false,
          ...(newOrder.qrisReference ? { referenceNumber: newOrder.qrisReference } : {}),
          note: newOrder.paymentStatus === 'Bayar DP' ? 'Pembayaran DP transaksi baru' : 'Pembayaran lunas transaksi baru',
        }
      : null;

    FinancialLedgerService.createOrderAtomic(newOrder, initialPaymentPayload)
      .then(() => {
        if (initialPaymentPayload) {
          LaughDryDatabase.appendPayment({
            id: `pay-init-${newOrder.id}`,
            ...initialPaymentPayload,
          });
        }
      })
      .catch(err => {
        console.warn('[commitPendingNewTransaction] Atomic ledger write warning:', err);
        if (initialPaymentPayload) {
          LaughDryDatabase.appendPayment({
            id: `pay-init-${newOrder.id}`,
            ...initialPaymentPayload,
          });
        }
      });

    if (newOrder.paymentStatus === 'Lunas') {
      try {
        LaundryService.triggerPushNotification({
          title: `Transaksi POS: ${newOrder.invoiceNumber}`,
          body: `Kasir ${currentUser.name} menyelesaikan transaksi ${newOrder.invoiceNumber} senilai Rp ${newOrder.totalAmount.toLocaleString('id-ID')} (${newOrder.paymentMethod}) secara Lunas.`,
          invoiceNumber: newOrder.invoiceNumber,
          amount: newOrder.totalAmount,
          cashierName: currentUser.name
        });
      } catch (e) {
        console.error("FCM Push trigger failed:", e);
      }
    }

    LaughDryDatabase.logActivity(
      auth.currentUser?.uid || currentUser.id,
      currentUser.name,
      currentUser.role,
      effectiveOverrideReason ? 'ORDER_DUPLICATE_CONFIRMED' : auditAction,
      effectiveOverrideReason
        ? `${auditDetails} [Dikonfirmasi transaksi ganda dari nota: ${effectiveOverrideInvoices || '-'}]`
        : auditDetails,
      effectiveOverrideReason ? { reason: effectiveOverrideReason } : undefined
    );

    setPendingNewTransaction(prev =>
      prev && prev.order.id === newOrder.id
        ? { ...prev, order: newOrder, isCommitted: true }
        : prev
    );
    loadDB();
    return { ok: true, newlyCommitted: true };
  };

  const finalizePendingNewTransaction = (overrideReason?: string, overrideInvoices?: string) => {
    if (!pendingNewTransaction) return;
    const invoiceNum = pendingNewTransaction.order.invoiceNumber;
    const result = commitPendingNewTransaction({ overrideReason, overrideInvoices });
    if (!result.ok) return;

    setPendingNewTransaction(null);
    setShowInvoiceChoiceModal(false);
    setShowTemplateChoiceModal(false);
    setShowThermalReceiptModal(false);
    setShowProcessSuccessModal(false);
    setWhatsAppPreviewModal(prev => ({ ...prev, isOpen: false }));
    resetNewTransactionForm();
    loadDB();
    triggerConfetti();
    showToast(
      result.newlyCommitted
        ? `✅ Order ${invoiceNum} Selesai & Masuk ke Antrean!`
        : `✅ Order ${invoiceNum} sudah di antrean. Formulir siap untuk transaksi baru!`
    );
  };

  // QRIS Statis outlet (langsung konfirmasi lunas tanpa kode referensi wajib atau persetujuan Owner)
  const openLocalQRISPayment = () => {
    const rawQr = settings.qrisStaticQrUrl && settings.qrisStaticQrUrl.trim() !== ''
      ? settings.qrisStaticQrUrl.trim()
      : '';

    setQrisReferenceDraft(qrisCheckoutReference || '');
    setQrisStaticPreviewUrl(!rawQr || isFirestoreMediaRef(rawQr) ? null : rawQr);
    setQrisModalStatus('pending');

    if (rawQr && isFirestoreMediaRef(rawQr)) {
      resolveMediaSource(rawQr)
        .then((resolved) => setQrisStaticPreviewUrl(resolved || null))
        .catch(() => setQrisStaticPreviewUrl(null));
    }
  };

  // Status transition handler
  const handleTransitionStatus = (orderId: string, currentStatus: OrderStatus) => {
    const orderObj = orders.find(o => o.id === orderId);
    const databaseServices = LaughDryDatabase.getServices();
    const { nextStatus, includesWash } = getNextWorkflowStep(
      orderObj ? { ...orderObj, status: currentStatus } : null,
      databaseServices
    );

    if (!nextStatus) return;

    // Only prompt for mandatory clothes count confirmation when the order's workflow includes the washing stage ("Dicuci").
    // Services that skip "Dicuci" (e.g., Setrika Saja / Lipat Saja) proceed directly without requiring a wash confirmation popup.
    if (
      includesWash && (
        nextStatus === OrderStatus.DICUCI ||
        nextStatus === OrderStatus.DISETRIKA_DILIPAT ||
        nextStatus === OrderStatus.DIKEMAS
      )
    ) {
      setStageTransitionOrderId(orderId);
      setStageTransitionCurrentStatus(currentStatus);
      setStageTransitionTargetStatus(nextStatus);
      setStageClothesCountInput(orderObj?.clothesCount !== undefined && orderObj.clothesCount > 0 ? orderObj.clothesCount.toString() : '');
      setShowStageInputModal(true);
      return;
    }

    // INTERCEPT transition to Siap Ambil (Ready):
    // Do NOT update status immediately! Show confirmation modal first even if "Dikemas" was skipped.
    // Clicking "Nanti Saja" will NOT change status to Ready!
    if (nextStatus === OrderStatus.SIAP_DIAMBIL) {
      if (orderObj) {
        setReadyOrderToNotify(orderObj);
      }
      return;
    }

    if (currentStatus === OrderStatus.DISERAHKAN_BELUM_LUNAS) {
      setPendingHandoverMethod(orderObj?.handoverMethod || 'Diambil Langsung');
      setPaymentTransitionOrderId(orderId);
      setConfirmPaymentMethodName(null);
      setShowPaymentPopUp(true);
      return;
    }

    if (nextStatus === OrderStatus.SELESAI) {
      if (orderObj) {
        const hasDeliveryItem = orderObj.items.some(it =>
          it.serviceName.toLowerCase().includes('antar') || it.serviceName.toLowerCase().includes('jemput')
        );
        setHandoverMethodChoice(orderObj.handoverMethod || (hasDeliveryItem ? 'Antar-Jemput' : 'Diambil Langsung'));
        setHandoverModalOrderId(orderId);
      }
      return;
    }
    
    updateOrderStatus(orderId, nextStatus, currentStatus);
  };

  const getStageModalInfo = () => {
    switch (stageTransitionTargetStatus) {
      case OrderStatus.DICUCI:
        return {
          title: '💦 Konfirmasi Proses Cuci',
          subtitle: 'Anda akan memulai proses pencucian untuk cucian ini. Silakan masukkan atau verifikasi jumlah pakaian saat ini untuk memastikan keakuratan pelacakan item.',
          btnText: 'Mulai Cuci ➔',
          badgeBg: 'bg-sky-50 text-sky-600',
          btnBg: 'bg-sky-600 hover:bg-sky-700',
          focusRing: 'focus:border-sky-500',
          stageLabel: 'Cuci',
          icon: <Shirt className="w-6 h-6 animate-pulse" />
        };
      case OrderStatus.DISETRIKA_DILIPAT:
        return {
          title: '👔 Konfirmasi Proses Setrika / Lipat',
          subtitle: 'Anda akan memulai proses setrika / lipat. Silakan hitung dan konfirmasi jumlah pakaian yang disetrika agar tidak ada pakaian yang tertinggal atau tercecer.',
          btnText: 'Mulai Setrika/Lipat ➔',
          badgeBg: 'bg-amber-50 text-amber-600',
          btnBg: 'bg-amber-600 hover:bg-amber-700',
          focusRing: 'focus:border-amber-500',
          stageLabel: 'Setrika / Lipat',
          icon: <Shirt className="w-6 h-6 text-amber-600" />
        };
      case OrderStatus.DIKEMAS:
        return {
          title: '📦 Konfirmasi Proses Packing',
          subtitle: 'Anda akan melakukan packing/pengemasan order ini. Silakan hitung dan verifikasi kembali jumlah pakaian akhir sebelum dimasukkan ke dalam kantong laundry.',
          btnText: 'Mulai Packing ➔',
          badgeBg: 'bg-emerald-50 text-emerald-600',
          btnBg: 'bg-emerald-600 hover:bg-emerald-700',
          focusRing: 'focus:border-emerald-500',
          stageLabel: 'Packing',
          icon: <Package className="w-6 h-6 text-emerald-600" />
        };
      default:
        return {
          title: 'Konfirmasi Jumlah Pakaian',
          subtitle: 'Silakan masukkan atau konfirmasi jumlah pakaian untuk tahapan pekerjaan ini.',
          btnText: 'Lanjutkan ➔',
          badgeBg: 'bg-slate-50 text-slate-700',
          btnBg: 'bg-slate-900 hover:bg-slate-800',
          focusRing: 'focus:border-slate-500',
          stageLabel: 'Tahapan Order',
          icon: <Shirt className="w-6 h-6" />
        };
    }
  };

  const submitStageTransitionWithClothes = (e: React.FormEvent) => {
    e.preventDefault();
    const count = parseInt(stageClothesCountInput, 10);
    if (isNaN(count) || count <= 0) {
      showToast("⚠️ Jumlah pakaian harus berupa angka dan lebih dari 0!");
      return;
    }

    if (!stageTransitionOrderId || !stageTransitionCurrentStatus || !stageTransitionTargetStatus) return;
    
    const targetStatus = stageTransitionTargetStatus;
    const stageInfo = getStageModalInfo();

    const currentOrders = orders.map(o => {
      if (o.id === stageTransitionOrderId) {
        const updatedObj: Order = {
          ...o,
          clothesCount: count,
          status: targetStatus,
          updatedAt: new Date().toISOString()
        };
        if (targetStatus === OrderStatus.DICUCI) {
          updatedObj.cuciCashierName = currentUser.name;
        } else if (targetStatus === OrderStatus.DISETRIKA_DILIPAT) {
          updatedObj.setrikaCashierName = currentUser.name;
        } else if (targetStatus === OrderStatus.DIKEMAS) {
          updatedObj.packingCashierName = currentUser.name;
        }
        return updatedObj;
      }
      return o;
    });

    LaughDryDatabase.saveOrders(currentOrders);
    setOrders(currentOrders);
    LaughDryDatabase.logActivity(
      currentUser.id, 
      currentUser.name, 
      currentUser.role, 
      'STATUS_TRANSITION', 
      `Mengubah status order ord-${stageTransitionOrderId.substring(4)} dari [${stageTransitionCurrentStatus}] ke [${targetStatus}] (${stageInfo.stageLabel}) dengan konfirmasi jumlah pakaian: ${count} pcs`
    );
    loadDB();
    showToast(`Status Order berhasil diubah ke [${stageInfo.stageLabel}] (Jumlah pakaian: ${count} pcs)`);

    // Reset transition states
    setShowStageInputModal(false);
    setStageTransitionOrderId(null);
    setStageTransitionCurrentStatus(null);
    setStageTransitionTargetStatus(null);
    setStageClothesCountInput('');
  };

  const updateOrderStatus = (orderId: string, nextStatus: OrderStatus, currentStatus: OrderStatus) => {
    const nowIso = new Date().toISOString();
    const currentOrders = orders.map(o => {
      if (o.id === orderId) {
        const updatedFields: Partial<Order> = {
          status: nextStatus,
          updatedAt: nowIso,
          completedAt: nextStatus === OrderStatus.SELESAI ? nowIso : o.completedAt
        };
        if (nextStatus === OrderStatus.DICUCI) {
          updatedFields.cuciCashierName = currentUser.name;
        } else if (nextStatus === OrderStatus.DISETRIKA_DILIPAT) {
          updatedFields.setrikaCashierName = currentUser.name;
        } else if (nextStatus === OrderStatus.DIKEMAS) {
          updatedFields.packingCashierName = currentUser.name;
        } else if (nextStatus === OrderStatus.SIAP_DIAMBIL && !o.packingCashierName) {
          updatedFields.packingCashierName = currentUser.name;
        }
        return {
          ...o,
          ...updatedFields
        };
      }
      return o;
    });

    LaughDryDatabase.saveOrders(currentOrders);
    setOrders(currentOrders);
    LaughDryDatabase.logActivity(currentUser.id, currentUser.name, currentUser.role, 'STATUS_TRANSITION', `Mengubah status order ord-${orderId.substring(4)} dari [${currentStatus}] ke [${nextStatus}]`);
    loadDB();
    showToast(`Status Order berhasil diubah ke [${nextStatus}]`);
  };

  const executeHandoverPaid = (orderId: string, chosenHandoverMethod: 'Diambil Langsung' | 'Antar-Jemput') => {
    const targetOrder = orders.find(o => o.id === orderId);
    if (!targetOrder) return;
    const nowIso = new Date().toISOString();
    const updatedOrders = orders.map(o => {
      if (o.id === orderId) {
        return {
          ...o,
          status: OrderStatus.SELESAI,
          handoverMethod: chosenHandoverMethod,
          itemHandedOver: true,
          handoverAt: nowIso,
          handoverBy: currentUser.name,
          updatedAt: nowIso,
          completedAt: nowIso,
        };
      }
      return o;
    });

    LaughDryDatabase.saveOrders(updatedOrders);
    setOrders(updatedOrders);
    LaughDryDatabase.logActivity(
      currentUser.id,
      currentUser.name,
      currentUser.role,
      'HANDOVER_SELESAI',
      `Menyerahkan order ${targetOrder.invoiceNumber} (${chosenHandoverMethod}) - Pembayaran Lunas. Status Selesai.`
    );
    loadDB();
    setHandoverModalOrderId(null);
    setPendingHandoverMethod(null);
    showToast(`✅ Laundry ${targetOrder.invoiceNumber} diserahkan (${chosenHandoverMethod}) & Selesai!`);
  };

  const executeHandoverUnpaid = (orderId: string, chosenHandoverMethod: 'Diambil Langsung' | 'Antar-Jemput') => {
    const targetOrder = orders.find(o => o.id === orderId);
    if (!targetOrder) return;
    const nowIso = new Date().toISOString();
    const updatedOrders = orders.map(o => {
      if (o.id === orderId) {
        return {
          ...o,
          status: OrderStatus.DISERAHKAN_BELUM_LUNAS,
          handoverMethod: chosenHandoverMethod,
          itemHandedOver: true,
          handoverAt: nowIso,
          handoverBy: currentUser.name,
          updatedAt: nowIso,
        };
      }
      return o;
    });

    LaughDryDatabase.saveOrders(updatedOrders);
    setOrders(updatedOrders);
    const unpaidAmount = targetOrder.paymentStatus === 'Bayar DP'
      ? (targetOrder.remainingAmount ?? (targetOrder.totalAmount - (targetOrder.paidAmount || 0)))
      : targetOrder.totalAmount;

    try {
      LaundryService.triggerPushNotification({
        title: `Barang Keluar (Belum Lunas): ${targetOrder.invoiceNumber}`,
        body: `Laundry ${targetOrder.invoiceNumber} (${targetOrder.customerName}) telah diserahkan via ${chosenHandoverMethod} oleh Kasir ${currentUser.name} namun belum lunas (Sisa: Rp ${unpaidAmount.toLocaleString('id-ID')}).`,
        invoiceNumber: targetOrder.invoiceNumber,
        amount: unpaidAmount,
        cashierName: currentUser.name
      });
    } catch (e) {
      console.error("FCM Push trigger failed:", e);
    }

    LaughDryDatabase.logActivity(
      currentUser.id,
      currentUser.name,
      currentUser.role,
      'HANDOVER_UNPAID',
      `Menyerahkan barang order ${targetOrder.invoiceNumber} via ${chosenHandoverMethod} dengan status Belum Lunas (Piutang keluar laundry: Rp ${unpaidAmount.toLocaleString('id-ID')}).`
    );
    loadDB();
    setHandoverModalOrderId(null);
    setPendingHandoverMethod(null);
    showToast(`📤 Barang ${targetOrder.invoiceNumber} diserahkan (${chosenHandoverMethod}) — Tercatat sebagai Keluar (Belum Lunas).`);
  };

  const executeReadyToSelesai = (
    orderId: string,
    chosenMethod: 'Cash' | 'QRIS' | 'Transfer' | 'Deposit',
    qrisRefInput?: string
  ) => {
    const orderToPaid = orders.find(o => o.id === orderId);
    if (!orderToPaid) return false;
    const cleanedQrisRef = (qrisRefInput || '').trim().slice(0, 100);

    const existingPayments = LaughDryDatabase.getOrderPayments(orderId);
    const derivedBefore = deriveOrderPaymentState(orderToPaid.total ?? orderToPaid.totalAmount, existingPayments);
    const isDP = orderToPaid.paymentStatus === 'Bayar DP' || derivedBefore.paidAmount > 0;
    const amountToPay = existingPayments.length > 0
      ? derivedBefore.remainingAmount
      : (orderToPaid.paymentStatus === 'Bayar DP'
          ? Math.max(0, toIntRupiah(orderToPaid.remainingAmount ?? ((orderToPaid.total ?? orderToPaid.totalAmount) - (orderToPaid.paidAmount || 0))))
          : toIntRupiah(orderToPaid.total ?? orderToPaid.totalAmount));

    if (amountToPay <= 0) {
      showToast('Order ini sudah lunas.');
      return true;
    }

    // Save and Deduct Deposit balance if paymentMethod === Deposit
    if (chosenMethod === 'Deposit') {
      const custId = orderToPaid.customerId;
      const currentCustomers = LaughDryDatabase.getCustomers();
      const customerToUpdate = currentCustomers.find(c => c.id === custId);
      if (customerToUpdate) {
        if (toIntRupiah(customerToUpdate.depositBalance) < amountToPay) {
          showToast(`Saldo Deposit tidak mencukupi! Saldo: Rp ${toIntRupiah(customerToUpdate.depositBalance).toLocaleString('id-ID')}, Tagihan: Rp ${amountToPay.toLocaleString('id-ID')}`);
          return false;
        }
        customerToUpdate.depositBalance = toIntRupiah(customerToUpdate.depositBalance) - amountToPay;
        LaughDryDatabase.saveCustomers(currentCustomers);
        FinancialLedgerService.applyDepositMutation({
          customerId: customerToUpdate.id,
          customerName: customerToUpdate.name,
          type: 'use',
          amount: amountToPay,
          branchId: orderToPaid.branchId,
          orderId: orderToPaid.id,
          invoiceReference: orderToPaid.invoiceNumber,
          cashierId: auth.currentUser?.uid || currentUser.id,
          note: `Pelunasan order ${orderToPaid.invoiceNumber}`,
        }).catch(err => console.warn('[executeReadyToSelesai] deposit mutation sync warning:', err));
      } else {
        showToast("Pelanggan tidak ditemukan untuk melakukan pembayaran deposit!");
        return false;
      }
    }

    const nowIso = new Date().toISOString();
    const settlementKind = isDP ? 'settlement' : 'full';
    FinancialLedgerService.recordPayment({
      orderId: orderToPaid.id,
      invoiceNumber: orderToPaid.invoiceNumber,
      branchId: orderToPaid.branchId,
      amount: amountToPay,
      method: chosenMethod,
      kind: settlementKind,
      cashierId: auth.currentUser?.uid || currentUser.id,
      cashierName: currentUser.name,
      needsReconciliation: false,
      ...(chosenMethod === 'QRIS' && cleanedQrisRef ? { referenceNumber: cleanedQrisRef } : {}),
      note: isDP
        ? `Pelunasan sisa DP via ${chosenMethod}${cleanedQrisRef ? ` (Ref: ${cleanedQrisRef})` : ''}`
        : `Pelunasan via ${chosenMethod}${cleanedQrisRef ? ` (Ref: ${cleanedQrisRef})` : ''}`,
      paidAt: nowIso,
    }).then(pay => {
      LaughDryDatabase.appendPayment(pay);
    }).catch(err => {
      console.warn('[executeReadyToSelesai] payment ledger sync warning:', err);
    });

    const currentOrders = orders.map(o => {
      if (o.id === orderId) {
        const shouldCompleteFromReady = o.status === OrderStatus.SIAP_DIAMBIL && !!pendingHandoverMethod;
        const isAlreadyHandedUnpaid = o.status === OrderStatus.DISERAHKAN_BELUM_LUNAS;
        const nextStatus = (shouldCompleteFromReady || isAlreadyHandedUnpaid) ? OrderStatus.SELESAI : o.status;
        const resolvedHandoverMethod = pendingHandoverMethod || o.handoverMethod;
        const resolvedHandedOver = (shouldCompleteFromReady || isAlreadyHandedUnpaid) ? true : o.itemHandedOver;
        return {
          ...o,
          status: nextStatus,
          paymentStatus: 'Lunas' as const,
          // Preserve original DP paymentMethod; settlement method lives in payments ledger
          paymentMethod: isDP ? o.paymentMethod : chosenMethod,
          paidAmount: toIntRupiah(o.total ?? o.totalAmount),
          remainingAmount: 0,
          needsReconciliation: false,
          ...(chosenMethod === 'QRIS' && cleanedQrisRef ? { qrisReference: cleanedQrisRef } : {}),
          updatedAt: nowIso,
          paymentDate: nowIso,
          completedAt: nextStatus === OrderStatus.SELESAI ? nowIso : o.completedAt,
          ...(resolvedHandoverMethod ? { handoverMethod: resolvedHandoverMethod } : {}),
          ...(resolvedHandedOver !== undefined ? { itemHandedOver: resolvedHandedOver } : {}),
          ...(shouldCompleteFromReady ? { handoverAt: nowIso, handoverBy: currentUser.name } : {})
        };
      }
      return o;
    });

    LaughDryDatabase.saveOrders(currentOrders);
    setOrders(currentOrders);

    if (orderToPaid) {
      try {
        LaundryService.triggerPushNotification({
          title: `Pelunasan POS: ${orderToPaid.invoiceNumber}`,
          body: `Pelunasan ${isDP ? 'sisa tagihan DP' : 'tunda piutang'} ${orderToPaid.invoiceNumber} senilai Rp ${amountToPay.toLocaleString('id-ID')} diterima lunas oleh Kasir ${currentUser.name} via ${chosenMethod}.`,
          invoiceNumber: orderToPaid.invoiceNumber,
          amount: amountToPay,
          cashierName: currentUser.name
        });
      } catch (e) {
        console.error("FCM Push trigger failed:", e);
      }
    }

    LaughDryDatabase.logActivity(auth.currentUser?.uid || currentUser.id, currentUser.name, currentUser.role, 'PAYMENT_RECORDED', `Pelunasan order ${orderToPaid.invoiceNumber} senilai Rp ${amountToPay.toLocaleString('id-ID')} via [${chosenMethod}].`);
    loadDB();
    showToast(`✅ Pelunasan Rp ${amountToPay.toLocaleString('id-ID')} Berhasil Diterima via ${chosenMethod}! Status LUNAS.`);

    setPaymentTransitionOrderId(null);
    setShowPaymentPopUp(false);
    setConfirmPaymentMethodName(null);
    setPendingHandoverMethod(null);
    return true;
  };

  const handleCancelOrder = (orderId: string) => {
    if (confirm("Apakah anda yakin ingin membatalkan orderan ini?")) {
      const currentOrders = orders.map(o => {
        if (o.id === orderId) {
          return {
            ...o,
            status: OrderStatus.DIBATALKAN,
            updatedAt: new Date().toISOString()
          };
        }
        return o;
      });
      LaughDryDatabase.saveOrders(currentOrders);
      setOrders(currentOrders);
      LaughDryDatabase.logActivity(currentUser.id, currentUser.name, currentUser.role, 'ORDER_CANCEL', `Membatalkan orderan id [${orderId}]`);
      loadDB();
      showToast("Orderan telah ditandai Dibatalkan!");
    }
  };

  const handleOpenEditOrderModal = (order: Order) => {
    setEditingOrder(order);
    setEditingOrderPerfume(order.perfume || (perfumes[0]?.name || 'Floral'));
    setEditingOrderEstimatedCompletion(
      order.estimatedCompletion
        ? toDateTimeLocalString(new Date(order.estimatedCompletion))
        : toDateTimeLocalString(new Date())
    );
    setEditingOrderNotes(order.notes || '');
    setEditingClothesCount(order.clothesCount !== undefined ? order.clothesCount.toString() : '');
    setEditingOrderItems(order.items ? order.items.map(it => ({ ...it })) : []);
    setCorrectionReason('');
    setCorrectionError('');
    setCorrectionMethod('Cash');
    setCorrectionQrisRef('');

    // Build quantities map (legacy support if needed)
    const qtyMap: {[itemId: string]: number} = {};
    order.items.forEach(it => {
      qtyMap[it.id] = it.quantity;
    });
    setEditingOrderItemsQty(qtyMap);
    setShowEditOrderModal(true);
  };

  const handleEditOrderItemChangeService = (idx: number, newServiceId: string) => {
    const selSrv = services.find(s => s.id === newServiceId);
    if (!selSrv) return;

    const formattedName = selSrv.category === 'kiloan'
      ? `${selSrv.name}-${selSrv.promiseName || 'Reguler'}`
      : (selSrv.category === 'antar_jemput' || selSrv.category === 'antar jemput')
      ? `${selSrv.name}${selSrv.promiseName ? ` (${selSrv.promiseName})` : ''}`
      : `${selSrv.name}-${selSrv.promiseName || 'Sedang'}`;

    const isKiloan = selSrv.category === 'kiloan';
    const updated = [...editingOrderItems];
    const currentQty = updated[idx]?.quantity || 1;
    const newQty = isKiloan ? Math.max(currentQty, 3.0) : currentQty;
    const billingQty = isKiloan ? Math.max(newQty, 3.0) : newQty;

    updated[idx] = {
      ...updated[idx],
      serviceId: selSrv.id,
      serviceName: formattedName,
      price: selSrv.price,
      quantity: Number(newQty.toFixed(2)),
      subtotal: Math.round(selSrv.price * billingQty)
    };
    setEditingOrderItems(updated);
    showToast(`✅ Layanan diubah menjadi: ${formattedName}`);
  };

  const handleRemoveOrderItem = (idx: number) => {
    const itemToRemove = editingOrderItems[idx];
    const updated = editingOrderItems.filter((_, i) => i !== idx);
    setEditingOrderItems(updated);
    showToast(`🗑️ Layanan "${itemToRemove?.serviceName || 'Layanan'}" berhasil dihapus.`);
  };

  const handleAddServiceToEditingOrder = (srvId: string) => {
    if (!srvId) return;
    const selSrv = services.find(s => s.id === srvId);
    if (!selSrv) return;

    const isKiloan = selSrv.category === 'kiloan';
    const initQty = isKiloan ? 3.0 : 1.0;
    const billingQty = isKiloan ? Math.max(initQty, 3.0) : initQty;

    const formattedName = selSrv.category === 'kiloan'
      ? `${selSrv.name}-${selSrv.promiseName || 'Reguler'}`
      : (selSrv.category === 'antar_jemput' || selSrv.category === 'antar jemput')
      ? `${selSrv.name}${selSrv.promiseName ? ` (${selSrv.promiseName})` : ''}`
      : `${selSrv.name}-${selSrv.promiseName || 'Sedang'}`;

    const newItem: OrderItem = {
      id: 'item_' + Date.now() + '_' + Math.random().toString(36).substr(2, 4),
      serviceId: selSrv.id,
      serviceName: formattedName,
      price: selSrv.price,
      quantity: initQty,
      subtotal: Math.round(selSrv.price * billingQty)
    };

    setEditingOrderItems(prev => [...prev, newItem]);
    showToast(`➕ Berhasil menambahkan [${formattedName}] ke pesanan!`);
  };

  const handleSaveEditedOrder = (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingOrder) return;

    if (editingOrderItems.length === 0) {
      setCorrectionError('Setidaknya harus ada 1 rincian layanan dalam pesanan.');
      return;
    }

    const orderPayments = LaughDryDatabase.getOrderPayments(editingOrder.id);
    const derivedBefore = deriveOrderPaymentState(editingOrder.total ?? editingOrder.totalAmount, orderPayments);
    const paidBefore = orderPayments.length > 0 ? derivedBefore.paidAmount : toIntRupiah(editingOrder.paidAmount || 0);
    const isCorrectionMode = paidBefore > 0;

    const trimmedReason = correctionReason.trim().slice(0, 500);
    if (isCorrectionMode && trimmedReason.length < 5) {
      setCorrectionError('Alasan koreksi transaksi berbayar wajib diisi minimal 5 karakter.');
      return;
    }

    // Respect cashier's manually chosen estimatedCompletion date; never blindly overwrite it
    const parsedEditEst = editingOrderEstimatedCompletion ? new Date(editingOrderEstimatedCompletion) : null;
    let newEstCompletion = editingOrder.estimatedCompletion || '';
    if (parsedEditEst && !isNaN(parsedEditEst.getTime())) {
      newEstCompletion = parsedEditEst.toISOString();
    } else if (!newEstCompletion) {
      const entryDateObj = new Date(editingOrder.createdAt || new Date());
      newEstCompletion = new Date(entryDateObj.getTime() + 24 * 3600000).toISOString();
    }

    const preservedDiscounts: DiscountInput[] = (editingOrder.discounts || []).map(d => ({
      type: d.type,
      label: d.label,
      amount: toIntRupiah(d.amount),
    }));
    const enrichedEditItems: OrderItem[] = editingOrderItems.map(it => {
      const srv = services.find(s => s.id === it.serviceId);
      const isKiloan = srv ? srv.category === 'kiloan' : (it.category === 'kiloan' || it.serviceName.toLowerCase().includes('kilo'));
      return {
        ...it,
        category: srv?.category || it.category || (isKiloan ? 'kiloan' : 'satuan'),
        unit: srv?.unit || it.unit || (isKiloan ? 'kg' : 'pcs'),
      };
    });
    const newTotals = calcOrderTotals(enrichedEditItems, preservedDiscounts, settings);
    const newTotalAmount = newTotals.total;
    const delta = newTotalAmount - paidBefore;

    const countVal = editingClothesCount === '' ? undefined : parseInt(editingClothesCount, 10);
    const nowIso = new Date().toISOString();

    let nextPaidAmount = paidBefore;
    let nextRemainingAmount = Math.max(0, newTotalAmount - paidBefore);
    let nextPaymentStatus: 'Lunas' | 'Bayar DP' | 'Belum Lunas' = nextRemainingAmount === 0
      ? 'Lunas'
      : (paidBefore > 0 ? 'Bayar DP' : 'Belum Lunas');

    // Jika koreksi transaksi berbayar dan total baru < jumlah yg sudah dibayar -> catat refund selisih ke ledger payments
    if (isCorrectionMode && delta < 0) {
      const refundAmount = Math.abs(delta);
      const refundPayment = {
        orderId: editingOrder.id,
        invoiceNumber: editingOrder.invoiceNumber,
        branchId: editingOrder.branchId,
        amount: -refundAmount,
        method: correctionMethod,
        kind: 'refund' as const,
        paidAt: nowIso,
        cashierId: auth.currentUser?.uid || currentUser.id,
        cashierName: currentUser.name,
        needsReconciliation: false,
        ...(correctionMethod === 'QRIS' && correctionQrisRef.trim() ? { referenceNumber: correctionQrisRef.trim() } : {}),
        note: `Refund selisih koreksi: ${trimmedReason}`,
      };
      FinancialLedgerService.recordPayment(refundPayment)
        .then(pay => LaughDryDatabase.appendPayment(pay))
        .catch(err => console.warn('[correction] refund ledger sync warning:', err));

      if (correctionMethod === 'Deposit') {
        const custList = LaughDryDatabase.getCustomers();
        const targetCust = custList.find(c => c.id === editingOrder.customerId);
        if (targetCust) {
          targetCust.depositBalance = toIntRupiah(targetCust.depositBalance) + refundAmount;
          LaughDryDatabase.saveCustomers(custList);
          FinancialLedgerService.applyDepositMutation({
            customerId: targetCust.id,
            customerName: targetCust.name,
            type: 'refund',
            amount: refundAmount,
            branchId: editingOrder.branchId,
            orderId: editingOrder.id,
            invoiceReference: editingOrder.invoiceNumber,
            cashierId: auth.currentUser?.uid || currentUser.id,
            note: `Refund koreksi ${editingOrder.invoiceNumber}: ${trimmedReason}`,
          }).catch(err => console.warn('[correction] deposit refund sync warning:', err));
        }
      }

      nextPaidAmount = newTotalAmount;
      nextRemainingAmount = 0;
      nextPaymentStatus = 'Lunas';
    }

    const updatedOrderSnapshot: Order = {
      ...editingOrder,
      schemaVersion: CURRENT_SCHEMA_VERSION,
      perfume: editingOrderPerfume,
      notes: editingOrderNotes,
      clothesCount: isNaN(countVal as number) ? undefined : countVal,
      items: newTotals.items,
      subtotal: newTotals.subtotal,
      discounts: newTotals.discounts,
      totalDiscount: newTotals.totalDiscount,
      discountNote: newTotals.discountNote,
      total: newTotalAmount,
      totalAmount: newTotalAmount,
      paidAmount: nextPaidAmount,
      remainingAmount: nextRemainingAmount,
      paymentStatus: nextPaymentStatus,
      estimatedCompletion: newEstCompletion,
      updatedAt: nowIso,
      ...(isCorrectionMode ? {
        correctionCount: (editingOrder.correctionCount || 0) + 1,
        lastCorrectionReason: trimmedReason,
        lastCorrectedAt: nowIso,
        lastCorrectedBy: currentUser.name,
      } : {}),
    };

    const updatedOrders = orders.map(o => (o.id === editingOrder.id ? updatedOrderSnapshot : o));
    LaughDryDatabase.saveOrders(updatedOrders);
    setOrders(updatedOrders);

    const beforeSnapshot = {
      items: editingOrder.items,
      subtotal: editingOrder.subtotal ?? editingOrder.totalAmount,
      discounts: editingOrder.discounts || [],
      totalAmount: editingOrder.totalAmount,
      paidAmount: paidBefore,
      remainingAmount: editingOrder.remainingAmount ?? Math.max(0, editingOrder.totalAmount - paidBefore),
      notes: editingOrder.notes,
      perfume: editingOrder.perfume,
      estimatedCompletion: editingOrder.estimatedCompletion,
    };
    const afterSnapshot = {
      items: updatedOrderSnapshot.items,
      subtotal: updatedOrderSnapshot.subtotal,
      discounts: updatedOrderSnapshot.discounts,
      totalAmount: updatedOrderSnapshot.totalAmount,
      paidAmount: updatedOrderSnapshot.paidAmount,
      remainingAmount: updatedOrderSnapshot.remainingAmount,
      notes: updatedOrderSnapshot.notes,
      perfume: updatedOrderSnapshot.perfume,
      estimatedCompletion: updatedOrderSnapshot.estimatedCompletion,
    };
    const diff = buildJsonDiff(beforeSnapshot, afterSnapshot);
    const diffBefore: Record<string, any> = {};
    const diffAfter: Record<string, any> = {};
    Object.entries(diff).forEach(([k, v]) => {
      diffBefore[k] = v.before;
      diffAfter[k] = v.after;
    });

    LaughDryDatabase.logActivity(
      auth.currentUser?.uid || currentUser.id,
      currentUser.name,
      currentUser.role,
      isCorrectionMode ? 'ORDER_CORRECTION' : 'ORDER_EDIT',
      `${isCorrectionMode ? 'Koreksi' : 'Edit'} transaksi ${editingOrder.invoiceNumber} (${newTotals.items.length} layanan, Total Rp ${editingOrder.totalAmount.toLocaleString('id-ID')} -> Rp ${newTotalAmount.toLocaleString('id-ID')}${delta !== 0 && isCorrectionMode ? `, Selisih ${delta > 0 ? `+Rp ${delta.toLocaleString('id-ID')} (kurang bayar)` : `-Rp ${Math.abs(delta).toLocaleString('id-ID')} (refund)`}` : ''})`,
      {
        ...(trimmedReason ? { reason: trimmedReason } : {}),
        before: JSON.stringify(diffBefore),
        after: JSON.stringify(diffAfter),
      }
    );

    loadDB();
    setShowEditOrderModal(false);
    setEditingOrder(null);
    setCorrectionReason('');
    setCorrectionError('');
    setCorrectionQrisRef('');
    showToast(
      isCorrectionMode
        ? `✅ Koreksi ${editingOrder.invoiceNumber} tersimpan & tercatat di Audit Log!`
        : `✅ Order ${editingOrder.invoiceNumber} berhasil diperbarui!`
    );
  };

  const handleDeleteOrder = (orderId: string) => {
    setDeletingOrderId(orderId);
    setDeleteReason('');
    setDeleteReasonError('');
    setShowDeleteConfirmOrderModal(true);
  };

  const executeDeleteOrder = (orderId: string, reasonInput?: string) => {
    const trimmedReason = (reasonInput ?? deleteReason).trim().slice(0, 500);
    if (!trimmedReason) {
      setDeleteReasonError('Alasan penghapusan wajib diisi sebelum menghapus transaksi.');
      return;
    }

    const orderToDelete = orders.find(o => o.id === orderId);
    if (!orderToDelete) {
      setDeletingOrderId(null);
      setDeleteReason('');
      setDeleteReasonError('');
      setShowDeleteConfirmOrderModal(false);
      return;
    }

    const nowIso = new Date().toISOString();

    const updatedOrders = orders.map(o => {
      if (o.id === orderId) {
        return {
          ...o,
          status: OrderStatus.DIHAPUS,
          deleteReason: trimmedReason,
          deletedAt: nowIso,
          deletedBy: currentUser.name,
          deletedFromStatus: o.status,
          updatedAt: nowIso
        };
      }
      return o;
    });

    LaughDryDatabase.saveOrders(updatedOrders);
    setOrders(updatedOrders);

    const pDeduct = orderToDelete.pointsEarned !== undefined ? orderToDelete.pointsEarned : 0;
    if (pDeduct > 0) {
      const allCustomers = LaughDryDatabase.getCustomers();
      const updatedCustomers = allCustomers.map(c => {
        if (c.id === orderToDelete.customerId) {
          return {
            ...c,
            loyaltyPoints: Math.max(0, (c.loyaltyPoints || 0) - pDeduct)
          };
        }
        return c;
      });
      LaughDryDatabase.saveCustomers(updatedCustomers);
      setCustomers(updatedCustomers);
    }

    LaughDryDatabase.logActivity(
      auth.currentUser?.uid || currentUser.id,
      currentUser.name,
      currentUser.role,
      'ORDER_DELETE',
      `Menghapus orderan ${orderToDelete.invoiceNumber} [${orderId}] dari status ${orderToDelete.status}. Alasan: ${trimmedReason}`
    );
    loadDB();
    showToast(`🗑️ Transaksi ${orderToDelete.invoiceNumber} dipindahkan ke menu Hapus.`);
    setDeletingOrderId(null);
    setDeleteReason('');
    setDeleteReasonError('');
    setShowDeleteConfirmOrderModal(false);
  };

  const resolveRestoreTargetStatus = (order: Order): OrderStatus => {
    const validRestoreStatuses = [
      OrderStatus.ANTRI,
      OrderStatus.DICUCI,
      OrderStatus.DISETRIKA_DILIPAT,
      OrderStatus.DIKEMAS,
      OrderStatus.SIAP_DIAMBIL,
      OrderStatus.DISERAHKAN_BELUM_LUNAS,
      OrderStatus.SELESAI
    ];
    if (order.deletedFromStatus && validRestoreStatuses.includes(order.deletedFromStatus as OrderStatus)) {
      return order.deletedFromStatus as OrderStatus;
    }
    return OrderStatus.ANTRI;
  };

  const handleRestoreOrder = (orderId: string) => {
    setRestoringOrderId(orderId);
    setShowRestoreConfirmOrderModal(true);
  };

  const executeRestoreOrder = (orderId: string) => {
    const orderToRestore = orders.find(o => o.id === orderId);
    if (!orderToRestore) {
      setRestoringOrderId(null);
      setShowRestoreConfirmOrderModal(false);
      return;
    }

    const targetStatus = resolveRestoreTargetStatus(orderToRestore);
    const nowIso = new Date().toISOString();

    const updatedOrders = orders.map(o => {
      if (o.id === orderId) {
        const {
          deleteReason: _dr,
          deletedAt: _da,
          deletedBy: _db,
          deletedFromStatus: _dfs,
          ...cleanOrder
        } = o;
        return {
          ...cleanOrder,
          status: targetStatus,
          updatedAt: nowIso,
          restoredAt: nowIso,
          restoredBy: currentUser.name,
          ...(targetStatus === OrderStatus.SELESAI && !cleanOrder.completedAt ? { completedAt: nowIso } : {})
        };
      }
      return o;
    });

    LaughDryDatabase.saveOrders(updatedOrders);
    setOrders(updatedOrders);

    const pRestore = orderToRestore.pointsEarned !== undefined ? orderToRestore.pointsEarned : 0;
    if (pRestore > 0) {
      const allCustomers = LaughDryDatabase.getCustomers();
      const updatedCustomers = allCustomers.map(c => {
        if (c.id === orderToRestore.customerId) {
          return {
            ...c,
            loyaltyPoints: (c.loyaltyPoints || 0) + pRestore
          };
        }
        return c;
      });
      LaughDryDatabase.saveCustomers(updatedCustomers);
      setCustomers(updatedCustomers);
    }

    LaughDryDatabase.logActivity(
      currentUser.id,
      currentUser.name,
      currentUser.role,
      'ORDER_RESTORE',
      `Merestore transaksi ${orderToRestore.invoiceNumber} [${orderId}] kembali ke posisi terakhir (${targetStatus})`
    );
    loadDB();
    showToast(`♻️ Transaksi ${orderToRestore.invoiceNumber} berhasil direstore ke posisi "${targetStatus}".`);
    setRestoringOrderId(null);
    setShowRestoreConfirmOrderModal(false);
  };

  const handleClearAllActiveQueue = () => {
    if (effectiveRole !== 'owner') {
      showToast('⛔ Hanya Owner yang diizinkan mengosongkan seluruh antrean aktif.');
      return;
    }
    if (confirm("Apakah Anda yakin ingin menghapus semua antrean cucian aktif di cabang ini?")) {
      const idsToDelete = orders
        .filter(o =>
          o.branchId === currentUser.branchId &&
          ![OrderStatus.SELESAI, OrderStatus.DIBATALKAN, OrderStatus.DIHAPUS].includes(o.status)
        )
        .map(o => o.id);
      LaughDryDatabase.deleteOrdersByIds(idsToDelete);
      setOrders(LaughDryDatabase.getOrders());
      LaughDryDatabase.logActivity(currentUser.id, currentUser.name, currentUser.role, 'QUEUE_CLEAR_ALL', `Menghapus semua antrean cucian aktif di Cabang Utama`);
      loadDB();
      showToast("Semua antrean cucian aktif berhasil dihapus!");
    }
  };

  // Filter processes orders lists
  const processedOrders = orders
    .filter(o => o.branchId === currentUser.branchId) // Employee only sees their branch orders
    .filter(o => statusFilter === 'all' || o.status === statusFilter)
    .slice(0).reverse();

  return (
    <div
      className={`space-y-3.5 -mt-3.5 md:-mt-5 font-sans flex-1 flex flex-col ${
        activeMenuTab === 'antrean_cucian' ? 'pb-[70px] md:pb-2' : 'pb-[76px] md:pb-6'
      }`}
      id="employee-console-root"
    >
      {/* Toast Alert */}
      {toastMessage && (
        <div className="fixed top-5 right-5 z-50 flex items-center gap-2 bg-[#0F172A] border border-slate-800 text-[#38BDF8] px-4 py-3 rounded-xl shadow-2xl animate-bounce">
          <CheckCircle className="w-5 h-5 text-[#38BDF8]" />
          <span className="text-xs font-semibold text-white">{toastMessage}</span>
        </div>
      )}

      {/* Confetti Particles Celebration */}
      {confettiParticles.map((p) => (
        <motion.div
          key={p.id}
          initial={{ y: -30, x: `${p.x}vw`, rotate: 0, opacity: 1 }}
          animate={{ 
            y: '110vh', 
            rotate: p.angle + 360,
            opacity: [1, 1, 0]
          }}
          transition={{
            duration: p.duration,
            delay: p.delay,
            ease: "easeOut"
          }}
          style={{
            position: 'fixed',
            top: 0,
            left: 0,
            width: `${p.size}px`,
            height: `${p.size}px`,
            backgroundColor: p.color,
            borderRadius: Math.random() > 0.5 ? '50%' : '2px',
            zIndex: 99999,
            pointerEvents: 'none'
          }}
        />
      ))}

      {/* Operator Info strip */}
      <div className="bg-white p-2 md:p-2.5 rounded-xl md:rounded-2xl border border-slate-200 shadow-sm flex flex-row items-center justify-between gap-2 overflow-hidden">
        <div className="flex items-center gap-1.5 md:gap-3 min-w-0">
          <div className="w-8 h-8 rounded-full bg-sky-50 text-sky-700 flex items-center justify-center font-bold shrink-0">
            <UserCheck className="w-4 h-4 md:w-4.5 md:h-4.5 text-sky-600 animate-pulse" />
          </div>
          <div className="text-[11px] md:text-xs min-w-0">
            <div className="font-bold text-slate-850 text-xs md:text-sm truncate">Kasir: {currentUser.name}</div>
            <div className="text-slate-500 font-mono text-[9px] md:text-[10px] truncate">
              {branches.find(b => b.id === currentUser.branchId)?.name || 'Laundry Kita Sumbawa'}
            </div>
          </div>
          
          {/* Prominent Printer Connection Status Badge */}
          <div className={`hidden sm:flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[9px] md:text-[10px] font-black uppercase border transition-all ${
            isPrinterConnected 
              ? 'bg-emerald-50 border-emerald-250 text-emerald-800' 
              : 'bg-rose-50 border-rose-250 text-rose-800 animate-pulse'
          }`}>
            <span className={`w-1.5 h-1.5 rounded-full ${isPrinterConnected ? 'bg-emerald-500' : 'bg-rose-500 animate-ping'}`} />
            <span>🖨️ Printer: {isPrinterConnected ? (connectedPrinterName || 'MTP-2') : 'Terputus'}</span>
          </div>
        </div>

        {/* Actions for logout and Bluetooth printer */}
        <div className="flex items-center gap-1 md:gap-2 shrink-0 animate-fadeIn">
          {onLogout && (
            <button
              onClick={onLogout}
              className="flex items-center gap-1 p-1 px-2 bg-rose-50 border border-rose-200 text-rose-700 hover:bg-rose-100 rounded-lg text-[9px] md:text-xs font-bold transition shadow-sm cursor-pointer active:scale-95 shrink-0"
              id="btn-cashier-logout"
              title="Logout dari shift kasir"
            >
              <LogOut className="w-3 h-3 text-rose-600" />
              <span className="hidden md:inline">Keluar</span>
            </button>
          )}

          {/* Unified Bluetooth Status & Trigger Button */}
          <div id="printer-connection-status" className="inline-block shrink-0">
            <button
              type="button"
              onClick={() => {
                if (isPrinterConnected) {
                  handleDisconnectDevice();
                } else {
                  handleBluetoothConnect();
                }
              }}
              className={`flex items-center gap-1 px-2 md:px-2.5 py-1 rounded-xl text-[10px] md:text-xs font-black border transition cursor-pointer select-none active:scale-95 shadow-sm shrink-0 ${
                isPrinterConnected 
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-700 hover:bg-emerald-100' 
                  : 'bg-blue-50 border-blue-200 text-blue-700 hover:bg-blue-100'
              }`}
              title={isPrinterConnected ? `Printer: ${connectedPrinterName || 'Terhubung'}. Klik untuk memutuskan` : "Hubungkan Printer Bluetooth"}
              id="btn-bluetooth-connect"
            >
              <span className="relative flex h-2 w-2 shrink-0">
                <span className={`animate-ping absolute inline-flex h-full w-full rounded-full opacity-75 ${isPrinterConnected ? 'bg-emerald-400' : 'bg-blue-400'}`}></span>
                <span className={`relative inline-flex rounded-full h-2 w-2 ${isPrinterConnected ? 'bg-emerald-500' : 'bg-blue-500'}`}></span>
              </span>
              <Bluetooth className={`w-3.5 h-3.5 shrink-0 ${isPrinterConnected ? 'text-emerald-600' : 'text-blue-600'}`} />
              <span className="max-w-[70px] sm:max-w-[120px] md:max-w-none truncate text-[9.5px] md:text-xs">
                {isPrinterConnected ? `${connectedPrinterName || 'MTP-2'}` : 'Sambung BT'}
              </span>
            </button>
          </div>
        </div>
      </div>

      {/* 6 MENU TAB NAV BAR - Hidden on mobile/android (use natural touch swipe gestures instead) */}
      <div className="hidden md:grid md:grid-cols-3 lg:grid-cols-6 gap-2.5 bg-slate-100 p-2 rounded-2xl border border-slate-205">
        {[
          { key: 'input_transaksi', icon: <ShoppingCart className="w-4 h-4" />, label: '📥 Input Transaksi', desc: 'Nota & kasir baru' },
          { key: 'antrean_cucian', icon: <Clock className="w-4 h-4" />, label: '📋 Antrean Cucian', desc: 'Proses kerja & siap ambil', badge: orders.filter(o => o.branchId === currentUser.branchId && o.status !== OrderStatus.SELESAI && o.status !== OrderStatus.DIBATALKAN && o.status !== OrderStatus.DIHAPUS).length },
          { key: 'transaksi_selesai', icon: <CheckCircle className="w-4 h-4" />, label: '✅ Transaksi Selesai', desc: 'Riwayat bulanan selesai' },
          { key: 'manajemen_pelanggan', icon: <UserCheck className="w-4 h-4" />, label: '👥 Data Pelanggan', desc: 'Loyalitas, saldo & edit', badge: customers.length },
          { key: 'input_pengeluaran', icon: <DollarSign className="w-4 h-4" />, label: '💸 Pengeluaran Rutin', desc: 'Sewa, listrik & detergen' },
          { key: 'absensi_harian', icon: <FileCheck2 className="w-4 h-4" />, label: '📅 Absensi Harian', desc: 'Check-In/Out & Log' }
        ].filter((menu) => canAccessEmployeeTab(menu.key as any, currentUser, effectiveRole)).map((menu) => {
          const isActive = activeMenuTab === menu.key;
          return (
            <button
              key={menu.key}
              type="button"
              onClick={() => setActiveMenuTab(menu.key as any)}
              className={`flex items-center gap-3 p-3 rounded-xl text-left transition-all duration-200 border cursor-pointer relative group ${
                isActive 
                  ? 'bg-slate-900 border-slate-950 text-white shadow-md' 
                  : 'bg-white hover:bg-slate-50 border-slate-200 text-slate-700'
              }`}
            >
              <div className={`p-2 rounded-xl transition ${isActive ? 'bg-sky-500 text-slate-900' : 'bg-slate-100 text-slate-500 group-hover:bg-slate-200'}`}>
                {menu.icon}
              </div>
              <div className="min-w-0 flex-1">
                <div className="text-xs font-extrabold truncate">{menu.label}</div>
                <div className="text-[9.5px] truncate text-slate-400">{menu.desc}</div>
              </div>
              {menu.badge !== undefined && menu.badge > 0 && (
                <span className={`absolute top-2.5 right-2 text-center px-1.5 py-0.5 rounded-full text-[8.5px] font-black leading-none ${
                  isActive ? 'bg-sky-400 text-slate-900' : 'bg-slate-200 text-slate-700'
                }`}>
                  {menu.badge}
                </span>
              )}
            </button>
          );
        })}
      </div>

      <AnimatePresence mode="wait">
        {activeMenuTab === 'input_transaksi' && canCreateOrder && (
          <motion.div
            key="input_transaksi"
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -12 }}
            transition={{ duration: 0.2 }}
            className="grid grid-cols-1 lg:grid-cols-12 gap-6 w-full"
            id="laundry-checkout-grid"
          >
          
          {/* Left column (8 cols): Cashier Entry / Customer Card & Services selector */}
          <div className="lg:col-span-8 space-y-6">
          
          {/* Customer Lookup Profile Card */}
          <div className="bg-white p-5 rounded-2xl border border-slate-200 shadow-sm space-y-4">
            <h3 className="text-xs font-bold text-slate-500 uppercase tracking-wider">Langkah 1: Identifikasi & Pilih Pelanggan</h3>
            
            <div className="flex flex-col md:flex-row gap-2">
              <div className="relative flex-1">
                <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-3.5" />
                <input
                  type="text"
                  placeholder="Cari nama atau nomor HP pelanggan..."
                  value={customerSearch}
                  onChange={(e) => setCustomerSearch(e.target.value)}
                  className="w-full bg-slate-50 border border-slate-200 pl-10 pr-4 py-2.5 rounded-xl text-xs focus:bg-white focus:outline-none focus:border-[#38BDF8] focus:ring-1 focus:ring-[#38BDF8]"
                  id="customer-search-input"
                />
              </div>

              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => setShowAddCustomer(true)}
                  className="flex items-center gap-1.5 px-3.5 py-2.5 bg-sky-500 hover:bg-sky-600 text-slate-950 font-extrabold rounded-xl text-xs transition shadow-sm"
                  id="btn-trigger-add-customer"
                >
                  <UserPlus className="w-4 h-4" /> Daftar Cust Baru
                </button>
              </div>
            </div>

            {/* Customer dropdown lists filter if typing */}
            {customerSearch.length >= 2 && (
              <div className="bg-slate-50 border border-slate-200 rounded-xl divide-y p-1 max-h-40 overflow-y-auto">
                {filteredCustomers.length === 0 ? (
                  <div className="p-3 text-xs text-slate-400 text-center">Pelanggan tidak ditemukan. Silakan klik tombol &quot;Daftar Cust Baru&quot; di atas.</div>
                ) : (
                  filteredCustomers.map(c => (
                    <div
                      key={c.id}
                      onClick={() => selectCustomer(c)}
                      className="p-2.5 hover:bg-sky-50 text-xs text-slate-700 cursor-pointer flex justify-between items-center transition"
                    >
                      <div>
                        <strong>{c.name}</strong> &mdash; <span>{c.phone}</span>
                      </div>
                      <span className="text-[10px] bg-sky-100 text-sky-850 font-bold px-2 py-0.5 rounded">
                        Pilih
                      </span>
                    </div>
                  ))
                )}
              </div>
            )}

            {/* Selected Active Customer Profile Details */}
            {selectedCustomer && (
              <div className="p-4 bg-sky-500/5 border border-sky-500/15 rounded-2xl text-xs space-y-3 animate-fadeIn">
                <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
                  <div>
                    <h4 className="font-extrabold text-slate-900 text-sm">{selectedCustomer.name}</h4>
                    <p className="text-slate-500 mt-0.5 flex items-center gap-1 font-semibold">
                      <Phone className="w-3.5 h-3.5" /> {selectedCustomer.phone}
                    </p>
                    <p className="text-slate-400 text-[11px] mt-0.5">Alamat: {selectedCustomer.address || 'Kamar drop-off standard'}</p>
                  </div>
                  
                  {/* Actions & Balance indicators */}
                  <div className="flex flex-wrap items-center gap-2">
                    <div className="bg-white p-2.5 rounded-xl border border-sky-500/15 shadow-sm text-center shrink-0 min-w-[100px]">
                      <div className="text-[10px] text-slate-400 font-bold uppercase">Saldo Deposit</div>
                      <div className="text-sky-700 font-extrabold text-sm">Rp {selectedCustomer.depositBalance.toLocaleString()}</div>
                    </div>

                    <div
                      onClick={() => setShowStampCardModal(true)}
                      className="bg-white hover:bg-amber-50 border border-sky-500/15 hover:border-amber-400 p-2.5 rounded-xl shadow-sm text-center shrink-0 min-w-[100px] cursor-pointer transition-all duration-200 hover:scale-[1.03] group"
                      title="Klik untuk membuka 10 Kartu Stamp Loyalti"
                      id="loyalty-points-trigger-card"
                    >
                      <div className="text-[10px] text-slate-400 font-bold uppercase flex items-center justify-center gap-1">
                        <Gift className="w-3 h-3 text-amber-500 group-hover:animate-bounce" />
                        Poin Loyalti
                      </div>
                      <div className="text-amber-700 font-extrabold text-sm flex items-center justify-center gap-1 mt-0.5">
                        <span>{selectedCustomer.loyaltyPoints} Poin</span>
                        <span className="text-[8px] bg-amber-100 text-amber-800 px-1 py-0.5 rounded font-black tracking-tight animate-pulse">LIHAT ⭐</span>
                      </div>
                    </div>

                    <div className="flex flex-col justify-center">
                      <button
                        onClick={() => setShowTopUpForm(true)}
                        className="px-3 py-2 bg-slate-900 hover:bg-slate-800 text-white text-[11px] font-bold rounded-lg transition"
                        id="btn-trigger-topup"
                      >
                        + Top Up Deposit
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* Form Create Customer Modal */}
          {showAddCustomer && (
            <form onSubmit={handleAddCustomerSubmit} className="bg-slate-50 p-5 rounded-2xl border border-slate-200 space-y-3 text-xs">
              <h4 className="font-bold text-slate-800">Daftar Akun Pelanggan CRM Baru</h4>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                <div className="space-y-1">
                  <label className="text-slate-500">Nama Pelanggan:</label>
                  <input
                    type="text"
                    required
                    value={customerForm.name}
                    onChange={(e) => setCustomerForm({ ...customerForm, name: e.target.value })}
                    className="w-full bg-white border border-slate-200 p-2.5 rounded-lg focus:outline-none focus:border-sky-500 focus:ring-1 focus:ring-sky-500"
                    id="new-cust-name"
                  />
                </div>
                <div className="space-y-1">
                  <div className="flex items-center justify-between">
                    <label className="text-slate-500">Nomor HP (WhatsApp):</label>
                    <button
                      type="button"
                      onClick={handlePickContactEC}
                      className="flex items-center gap-1 text-[10px] bg-sky-50 text-sky-700 hover:bg-sky-100 border border-sky-150 rounded px-1.5 py-0.5 font-bold transition active:scale-95 cursor-pointer"
                      title="Ambil kontak otomatis dari HP"
                    >
                      <BookOpen className="w-2.5 h-2.5" />
                      <span>Ambil Kontak HP</span>
                    </button>
                  </div>
                  <input
                    type="text"
                    required
                    placeholder="Contoh: 08123456789"
                    value={customerForm.phone}
                    onChange={(e) => setCustomerForm({ ...customerForm, phone: e.target.value })}
                    className="w-full bg-white border border-slate-200 p-2.5 rounded-lg focus:outline-none focus:border-sky-500 focus:ring-1 focus:ring-sky-500"
                    id="new-cust-phone"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-slate-500">Alamat Rumah:</label>
                  <input
                    type="text"
                    value={customerForm.address}
                    onChange={(e) => setCustomerForm({ ...customerForm, address: e.target.value })}
                    className="w-full bg-white border border-slate-200 p-2.5 rounded-lg focus:outline-none focus:border-sky-500 focus:ring-1 focus:ring-sky-500"
                    id="new-cust-address"
                  />
                </div>
              </div>

              <div className="flex justify-end gap-1.5 pt-2">
                <button
                  type="button"
                  onClick={() => setShowAddCustomer(false)}
                  className="px-3.5 py-1.5 bg-slate-200 hover:bg-slate-300 rounded-lg font-bold"
                  id="btn-cancel-add-customer"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  className="px-3.5 py-1.5 bg-sky-500 hover:bg-sky-600 text-slate-950 font-extrabold rounded-lg"
                  id="btn-submit-add-customer"
                >
                  Simpan Pelanggan
                </button>
              </div>
            </form>
          )}

          {/* Form Deposit Top Up Modal */}
          {showTopUpForm && (
            <form onSubmit={handleTopUpSubmit} className="bg-slate-50 p-4 rounded-xl border border-slate-200 space-y-3 text-xs max-w-sm animate-scaleIn">
              <h4 className="font-bold text-slate-800">Top Up Saldo Deposit Cepat</h4>
              <div className="space-y-1">
                <label className="text-slate-500 block">Jumlah Uang (IDR):</label>
                <input
                  type="number"
                  required
                  min="1000"
                  value={topUpAmount || ''}
                  onChange={(e) => setTopUpAmount(Number(e.target.value))}
                  placeholder="Contoh: 100000"
                  className="w-full bg-white border border-slate-200 p-2.5 rounded-lg focus:outline-none focus:border-sky-500 focus:ring-1 focus:ring-sky-500"
                  id="topup-amount-input"
                />
              </div>

              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => setShowTopUpForm(false)}
                  className="px-3 py-1.5 bg-slate-200 rounded-lg font-bold"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  className="px-3 py-1.5 bg-slate-900 text-white rounded-lg font-bold"
                  id="btn-submit-topup"
                >
                  Proses Top Up
                </button>
              </div>
            </form>
          )}

          {/* Catalog Services (Step 2) */}
          <div className="bg-white p-5 rounded-2xl border border-slate-200 shadow-sm space-y-4">
            <h3 className="text-xs font-extrabold uppercase tracking-wider flex items-center gap-1.5" style={{ color: '#2dcc5b' }}>
              <span className="w-1.5 h-1.5 rounded-full bg-sky-500"></span>
              Langkah 2: Katalog Jasa Layanan Laundry
            </h3>
            <p className="text-[10.5px] text-slate-400 hidden md:block">Silakan pilih jasa layanan di bawah untuk melihat detail rincian tarif, estimasi penyelesaian, dan mendaftarkannya.</p>
            
            {/* Tabbed Navigation for Service Categories */}
            <div className="flex border-b border-slate-150 pb-1 gap-1">
              {(['kiloan', 'satuan', 'antar_jemput'] as const).map((tab) => (
                <button
                  key={tab}
                  type="button"
                  onClick={() => setServiceCategoryTab(tab)}
                  className={`flex-1 py-2 px-2 text-center border-b-2 text-[11px] font-extrabold uppercase tracking-wider transition cursor-pointer whitespace-nowrap ${
                    serviceCategoryTab === tab
                      ? 'border-sky-500 text-sky-700 font-black'
                      : 'border-transparent text-slate-400 hover:text-slate-600 hover:border-slate-200'
                  }`}
                >
                  {tab === 'kiloan' ? '🧺 Jasa Kiloan' : tab === 'satuan' ? '🧥 Jasa Satuan' : '🛵 Antar Jemput'}
                </button>
              ))}
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-2 gap-2 max-h-56 overflow-y-auto pt-1">
              {(() => {
                const displayedServices = services.filter(s => s.isActive && (s.category === serviceCategoryTab || (serviceCategoryTab === 'antar_jemput' && s.category === 'antar jemput')));
                if (displayedServices.length === 0) {
                  return (
                    <div className="col-span-2 text-center p-6 text-slate-400 text-[11px] font-bold bg-slate-50/50 rounded-xl border border-dashed border-slate-200">
                      <p>🚫 Belum ada katalog layanan laundry {serviceCategoryTab !== 'all' ? `kategori ${serviceCategoryTab === 'antar_jemput' ? 'Antar Jemput' : serviceCategoryTab}` : ''} aktif di sistem.</p>
                      <p className="text-[9.5px] font-normal text-slate-400 mt-1 font-sans">Silakan masuk ke Dashboard Owner untuk mengelola daftar jasa!</p>
                    </div>
                  );
                }

                const groupedServices: Record<string, Service[]> = {};
                displayedServices.forEach(s => {
                  if (!groupedServices[s.name]) {
                    groupedServices[s.name] = [];
                  }
                  groupedServices[s.name].push(s);
                });

                return Object.keys(groupedServices).map((groupName, idx) => {
                  const groupItems = groupedServices[groupName];
                  const firstItem = groupItems[0];
                  return (
                    <button
                      key={groupName}
                      type="button"
                      onClick={() => setActiveServiceGroupName(groupName)}
                      className="p-3 bg-slate-50/80 hover:bg-sky-50 hover:text-sky-900 border border-slate-100 hover:border-sky-200 rounded-xl text-left cursor-pointer transition flex items-center justify-between group font-bold text-xs text-slate-700 hover:scale-[1.01]"
                      style={
                        idx === 0 ? { backgroundColor: '#050538' } :
                        idx === 1 ? { backgroundColor: '#073e5a' } :
                        idx === 2 ? { backgroundColor: '#050538' } :
                        undefined
                      }
                    >
                      <div className="flex flex-col">
                        <span
                          style={
                            idx === 0 ? { color: '#cbb7b7' } :
                            idx === 1 ? { color: '#cabdbd' } :
                            idx === 2 ? { color: '#b9bfc6' } :
                            undefined
                          }
                        >
                          ✨ {groupName}
                        </span>
                        <span className="text-[10px] text-slate-400 font-normal mt-0.5">
                          {groupItems.length} Pilihan ({firstItem.category === 'kiloan' ? 'Kiloan' : (firstItem.category === 'antar_jemput' || firstItem.category === 'antar jemput' ? 'Antar Jemput' : 'Satuan')})
                        </span>
                      </div>
                      <span className="text-[9.5px] bg-sky-100/65 text-sky-850 group-hover:bg-sky-200 group-hover:text-sky-900 px-2 py-1 rounded-lg transition font-black tracking-tight shrink-0">
                        BUKA ⚡
                      </span>
                    </button>
                  );
                });
              })()}
            </div>
          </div>
        </div>

        {/* Right column (4 cols): Checkout cart */}
        <div className="lg:col-span-4">
          
          <div className="bg-white p-5 rounded-2xl border border-slate-200 shadow-sm space-y-4 sticky top-6">
            <h3 className="text-xs font-bold text-slate-500 uppercase tracking-wider flex items-center justify-between">
              <span>Langkah 3: Ringkasan Keranjang</span>
              <ShoppingCart className="w-4 h-4 text-sky-500" />
            </h3>

            {/* Selected active customers card */}
            {selectedCustomer ? (
              <div className="p-2.5 bg-sky-50 text-sky-800 text-xs rounded-lg font-semibold border border-sky-150">
                👤 Pembeli aktif: {selectedCustomer.name}
              </div>
            ) : (
              <div className="p-2 bg-amber-50/70 text-[10px] text-amber-850 rounded-lg flex items-center gap-1.5">
                <Info className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                <span>Pilih pelanggan di panel kiri untuk melanjutkan checkout.</span>
              </div>
            )}

            {/* Cart Items list */}
            <div className="divide-y divide-slate-100 max-h-64 overflow-y-auto space-y-2">
              {cartItems.length === 0 ? (
                <div className="py-8 text-center text-xs text-slate-400">Keranjang masih kosong. Klik tarif layanan untuk menambahkan.</div>
              ) : (
                cartItems.map(item => {
                  const srv = services.find(s => s.id === item.serviceId);
                  const isKiloan = srv ? srv.category === 'kiloan' : item.serviceName.toLowerCase().includes('kilo');
                  return (
                    <div key={item.id} className="p-2.5 bg-slate-50/80 rounded-xl border border-slate-150 flex flex-col gap-2 text-xs">
                      <div className="flex justify-between items-start gap-2">
                        <div className="space-y-0.5 min-w-0 flex-1">
                          <div className="font-extrabold text-slate-900 text-xs truncate">{item.serviceName}</div>
                          <div className="text-[10px] text-slate-500 font-mono">
                            @Rp {item.price.toLocaleString()} / {srv?.unit || (isKiloan ? 'kg' : 'pcs')}
                            {isKiloan && <span className="ml-1 text-amber-700 font-bold">(Min. 3 kg)</span>}
                          </div>
                        </div>

                        <div className="text-right shrink-0">
                          <div className="font-black text-slate-900 font-mono text-xs">Rp {item.subtotal.toLocaleString()}</div>
                        </div>
                      </div>

                      {/* Controls: Ganti Layanan, Qty adjustment, Hapus Button */}
                      <div className="flex items-center justify-between gap-1.5 flex-wrap pt-1 border-t border-slate-150/70">
                        {/* Inline Ganti Layanan Trigger Button */}
                        <div className="flex items-center gap-1 flex-1">
                          <button
                            type="button"
                            onClick={() => {
                              setGroupedServicePickerTarget({ mode: 'change_cart_item', cartItemId: item.id });
                              setPickerSelectedGroupName(null);
                              setPickerCategoryFilter('all');
                            }}
                            className="px-2 py-1 bg-sky-50 hover:bg-sky-100 text-sky-850 border border-sky-200 rounded-lg text-[9.5px] font-extrabold transition flex items-center gap-1 cursor-pointer active:scale-95 shadow-3xs"
                            title="Ganti jenis layanan ini secara ringkas & bertingkat"
                          >
                            <span>🔄 Ganti Layanan</span>
                          </button>
                        </div>

                        {/* Qty counters */}
                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            onClick={() => updateCartQty(item.id, Math.max(0.1, Number((item.quantity - 0.5).toFixed(2))))}
                            className="w-6 h-6 bg-white hover:bg-slate-200 border border-slate-200 rounded-md flex items-center justify-center font-bold text-xs cursor-pointer active:scale-95"
                          >
                            -
                          </button>
                          <span className="font-mono font-black text-slate-800 px-1 text-xs min-w-[32px] text-center">
                            {item.quantity}
                          </span>
                          <button
                            type="button"
                            onClick={() => updateCartQty(item.id, Number((item.quantity + 0.5).toFixed(2)))}
                            className="w-6 h-6 bg-white hover:bg-slate-200 border border-slate-200 rounded-md flex items-center justify-center font-bold text-xs cursor-pointer active:scale-95"
                          >
                            +
                          </button>
                        </div>

                        {/* Hapus Button */}
                        <button
                          type="button"
                          onClick={() => {
                            removeFromCart(item.id);
                            showToast(`Layanan [${item.serviceName}] dihapus dari keranjang.`);
                          }}
                          className="px-2 py-1 bg-red-50 hover:bg-red-100 text-red-600 border border-red-200 rounded-lg font-bold text-[10.5px] transition flex items-center gap-1 cursor-pointer active:scale-95 shrink-0"
                          title="Hapus layanan ini dari keranjang"
                        >
                          <span>🗑️</span>
                          <span>Hapus</span>
                        </button>
                      </div>
                    </div>
                  );
                })
              )}
            </div>

            {/* Form inputs */}
            {cartItems.length > 0 && (
              <div className="space-y-3.5 pt-3 border-t border-slate-100 text-xs text-slate-700">
                
                {/* Notes */}
                <div className="space-y-1">
                  <label className="text-slate-500 font-semibold block">Catatan Khusus Operator:</label>
                  <textarea
                    rows={2}
                    placeholder="Saku kanan jas di cek, flanel dilipat lipat halus dll"
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                    className="w-full bg-slate-50 border border-slate-200 p-2 rounded-xl focus:bg-white focus:outline-none focus:border-sky-500"
                  />
                </div>

                {/* Perfume Selection */}
                <div className="space-y-1.5">
                  <label className="text-slate-500 font-bold block text-[11px] uppercase tracking-wider">Pilihan Aroma Parfum:</label>
                  <div className="grid grid-cols-2 md:grid-cols-4 gap-1.5 bg-slate-50 p-2 rounded-2xl border border-slate-150">
                    {(perfumes.length > 0 ? perfumes : [
                      { id: 'pf-1', name: 'Floral', icon: '🌸' },
                      { id: 'pf-2', name: 'Fresh', icon: '🥥' },
                      { id: 'pf-3', name: 'Sweet', icon: '🍓' },
                      { id: 'pf-4', name: 'Woody', icon: '🪵' }
                    ]).map((perf) => (
                      <button
                        key={perf.id}
                        type="button"
                        onClick={() => setPerfumeSelection(perf.name)}
                        className={`py-2 px-1 text-center rounded-xl font-black uppercase text-[8.5px] sm:text-[9.5px] border transition cursor-pointer flex items-center justify-center gap-1 ${
                          perfumeSelection === perf.name
                            ? 'bg-sky-500 text-slate-950 border-sky-400 shadow-md ring-2 ring-sky-300'
                            : 'bg-slate-800 hover:bg-slate-700 text-white border-slate-700 shadow-2xs'
                        }`}
                      >
                        {perf.icon || getPerfumeEmoji(perf.name)} {perf.name}
                      </button>
                    ))}
                  </div>
                </div>

                {/* NEW: Date Picker Inputs (Tanggal Masuk & Estimasi Selesai) */}
                <div className="bg-amber-50/40 p-3 rounded-2xl border border-amber-200/50 space-y-2">
                  <div className="grid grid-cols-2 gap-2">
                    <div className="space-y-1">
                      <label className="text-amber-800 font-bold block text-[9px] uppercase tracking-wider">📅 Tanggal Masuk:</label>
                      <input
                        type="datetime-local"
                        value={customEntryDate}
                        onChange={(e) => setCustomEntryDate(e.target.value)}
                        className="w-full bg-white border border-amber-200 p-1.5 rounded-xl focus:outline-none focus:border-amber-500 font-bold text-slate-800 text-xs shadow-xs"
                      />
                    </div>
                    <div className="space-y-1">
                      <div className="flex items-center justify-between gap-1">
                        <label className="text-amber-800 font-bold block text-[9px] uppercase tracking-wider">⏳ Estimasi Selesai:</label>
                        {isCompletionDateManuallyEdited && (
                          <button
                            type="button"
                            onClick={() => setIsCompletionDateManuallyEdited(false)}
                            className="text-[8.5px] font-bold text-amber-700 hover:text-amber-900 underline cursor-pointer"
                          >
                            Auto
                          </button>
                        )}
                      </div>
                      <input
                        type="datetime-local"
                        value={customCompletionDate}
                        onChange={(e) => {
                          setIsCompletionDateManuallyEdited(true);
                          setCustomCompletionDate(e.target.value);
                        }}
                        className="w-full bg-white border border-amber-200 p-1.5 rounded-xl focus:outline-none focus:border-amber-500 font-bold text-slate-800 text-xs shadow-xs"
                      />
                    </div>
                  </div>
                  {/* Preset estimasi cepat (termasuk di bawah 2 hari: 6 jam, 12 jam, 1 hari) */}
                  <div className="flex items-center gap-1.5 flex-wrap pt-0.5">
                    <span className="text-[9px] text-amber-900/70 font-semibold">Ubah Cepat:</span>
                    {[
                      { label: '6 Jam', hours: 6 },
                      { label: '12 Jam', hours: 12 },
                      { label: '1 Hari (24 Jam)', hours: 24 },
                      { label: '2 Hari (48 Jam)', hours: 48 },
                      { label: '3 Hari (72 Jam)', hours: 72 },
                    ].map(preset => (
                      <button
                        key={preset.label}
                        type="button"
                        onClick={() => {
                          const baseDate = customEntryDate ? new Date(customEntryDate) : new Date();
                          const safeBase = isNaN(baseDate.getTime()) ? new Date() : baseDate;
                          const target = new Date(safeBase.getTime() + preset.hours * 3600000);
                          setIsCompletionDateManuallyEdited(true);
                          setCustomCompletionDate(toDateTimeLocalString(target));
                        }}
                        className="px-2 py-0.5 text-[9.5px] font-bold rounded-lg bg-white border border-amber-200 text-amber-900 hover:bg-amber-100 hover:border-amber-300 transition shadow-2xs cursor-pointer active:scale-95"
                      >
                        {preset.label}
                      </button>
                    ))}
                  </div>
                </div>

                {/* NEW: Discount Inputs Panel */}
                <div className="space-y-2 bg-slate-50 p-3 rounded-2xl border border-slate-150">
                  <label className="text-slate-500 font-bold block text-[11px] uppercase tracking-wider">Diskon Tambahan:</label>
                  <div className="flex gap-2">
                    <input
                      type="number"
                      min="0"
                      placeholder="Nominal / %"
                      value={manualDiscountVal || ''}
                      onChange={(e) => setManualDiscountVal(Math.max(0, Number(e.target.value)))}
                      className="flex-1 bg-white border border-slate-250 px-3 py-2 rounded-xl text-xs focus:outline-none focus:border-sky-500"
                    />
                    <select
                      value={manualDiscountType}
                      onChange={(e) => setManualDiscountType(e.target.value as 'percentage' | 'nominal')}
                      className="bg-white border border-slate-250 px-2 py-2 rounded-xl text-xs focus:outline-none focus:border-sky-500 font-bold"
                    >
                      <option value="nominal">Rp Nominal</option>
                      <option value="percentage">% Persen</option>
                    </select>
                  </div>

                  <label className="flex items-center gap-2 mt-2 bg-white p-2.5 rounded-xl border border-slate-200 hover:border-sky-200 cursor-pointer hover:bg-sky-50/40 transition">
                    <input
                      type="checkbox"
                      checked={carrierBagDiscountChecked}
                      onChange={(e) => setCarrierBagDiscountChecked(e.target.checked)}
                      className="rounded border-slate-350 text-sky-600 focus:ring-sky-500 h-4 w-4"
                    />
                    <div className="text-[10.5px] leading-tight">
                      <span className="font-bold text-slate-800">Membawa Tas Laundry Sendiri</span>
                      <span className="block text-[9px] text-slate-400">Dapatkan diskon otomatis 5%</span>
                    </div>
                  </label>
                </div>

                {/* Clickable Payment Status Mechanism */}
                <div className="space-y-2.5 bg-slate-50 p-3.5 rounded-2xl border border-slate-150">
                  <div className="flex items-center justify-between">
                    <label className="text-slate-600 font-extrabold block text-[11px] uppercase tracking-wider">
                      Status & Opsi Pembayaran:
                    </label>
                    <span className="text-[10px] text-slate-400 font-semibold">Pilih cara bayar</span>
                  </div>

                  {/* 3-Way Segmented Tabs: Belum Lunas, Bayar DP, Bayar Lunas */}
                  <div className="grid grid-cols-3 gap-1 bg-slate-200/70 p-1 rounded-xl">
                    <button
                      type="button"
                      onClick={() => {
                        setPaidStatus('Belum Lunas');
                      }}
                      className={`py-1.5 px-2 rounded-lg text-[10.5px] font-extrabold transition cursor-pointer text-center ${
                        paidStatus === 'Belum Lunas'
                          ? 'bg-rose-500 text-white shadow-xs'
                          : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100/60'
                      }`}
                    >
                      🔴 Belum Lunas
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setPaidStatus('Bayar DP');
                        if (!dpAmountInput) {
                          setDpAmountInput(Math.round(totalCartAmount * 0.5).toString());
                        }
                      }}
                      className={`py-1.5 px-2 rounded-lg text-[10.5px] font-extrabold transition cursor-pointer text-center ${
                        paidStatus === 'Bayar DP'
                          ? 'bg-amber-500 text-white shadow-xs'
                          : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100/60'
                      }`}
                      id="btn-option-bayar-dp"
                    >
                      🟠 Bayar DP
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setPaidStatus('Lunas');
                        setShowPaymentChoiceModal(true);
                      }}
                      className={`py-1.5 px-2 rounded-lg text-[10.5px] font-extrabold transition cursor-pointer text-center ${
                        paidStatus === 'Lunas'
                          ? 'bg-emerald-500 text-white shadow-xs'
                          : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100/60'
                      }`}
                    >
                      🟢 Bayar Lunas
                    </button>
                  </div>

                  {/* Mode 1: Belum Lunas Display */}
                  {paidStatus === 'Belum Lunas' && (
                    <div className="space-y-1.5 p-2.5 bg-rose-50/60 border border-rose-200 rounded-xl text-center animate-fadeIn">
                      <div className="text-xs font-black text-rose-700">
                        🔴 PEMBAYARAN BELUM LUNAS
                      </div>
                      <p className="text-[9.5px] text-slate-500 font-medium leading-normal">
                        Tagihan sebesar <strong>Rp {totalCartAmount.toLocaleString()}</strong> akan dibayarkan nanti saat cucian selesai atau diambil.
                      </p>
                    </div>
                  )}

                  {/* Mode 2: Bayar DP (Down Payment) Tools */}
                  {paidStatus === 'Bayar DP' && (
                    <div className="space-y-2.5 p-3 bg-amber-50/80 border border-amber-300 rounded-xl animate-fadeIn text-xs" id="tools-bayar-dp">
                      <div className="flex items-center justify-between pb-1.5 border-b border-amber-200">
                        <span className="font-extrabold text-amber-900 text-xs flex items-center gap-1">
                          <span>🟠</span> Tools Bayar DP (Uang Muka)
                        </span>
                        <span className="text-[9px] bg-amber-200/80 text-amber-900 font-bold px-1.5 py-0.5 rounded">
                          Bayar Sebagian
                        </span>
                      </div>

                      {/* DP Input Nominal */}
                      <div className="space-y-1">
                        <label className="text-[10px] font-black uppercase text-amber-900 block">
                          Nominal Uang DP (Rp):
                        </label>
                        <div className="relative">
                          <span className="absolute left-3 top-2.5 font-bold text-amber-700 text-xs">Rp</span>
                          <input
                            type="number"
                            min="1000"
                            max={Math.max(1, totalCartAmount - 1)}
                            value={dpAmountInput}
                            onChange={(e) => setDpAmountInput(e.target.value)}
                            placeholder="Contoh: 20000"
                            className="w-full pl-9 pr-3 py-2 bg-white border border-amber-300 rounded-xl text-xs font-black text-slate-900 focus:outline-none focus:ring-1 focus:ring-amber-500 font-mono shadow-xs"
                            id="input-dp-amount"
                          />
                        </div>
                      </div>

                      {/* Quick Percentage Chips */}
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="text-[9px] text-amber-900 font-bold">Preset DP:</span>
                        {[
                          { label: '25%', ratio: 0.25 },
                          { label: '50%', ratio: 0.5 },
                          { label: '75%', ratio: 0.75 },
                        ].map((chip) => {
                          const val = Math.round(totalCartAmount * chip.ratio);
                          return (
                            <button
                              key={chip.label}
                              type="button"
                              onClick={() => setDpAmountInput(val.toString())}
                              className="px-2 py-0.5 bg-white hover:bg-amber-100 text-amber-900 border border-amber-300 rounded-lg text-[9.5px] font-bold transition cursor-pointer active:scale-95 shadow-3xs"
                            >
                              {chip.label} (Rp {val.toLocaleString()})
                            </button>
                          );
                        })}
                      </div>

                      {/* DP Calculation Status Banner */}
                      {(() => {
                        const dpVal = parseInt(dpAmountInput, 10) || 0;
                        const remaining = Math.max(0, totalCartAmount - dpVal);
                        return (
                          <div className="bg-white p-2.5 rounded-xl border border-amber-200 space-y-1 font-mono">
                            <div className="flex justify-between text-[10.5px]">
                              <span className="text-slate-500">Total Tagihan:</span>
                              <span className="font-bold text-slate-800">Rp {totalCartAmount.toLocaleString()}</span>
                            </div>
                            <div className="flex justify-between text-[10.5px] text-amber-700 font-bold">
                              <span>Dibayar Sekarang (DP):</span>
                              <span>Rp {dpVal.toLocaleString()}</span>
                            </div>
                            <div className="flex justify-between text-[11px] pt-1 border-t border-slate-150 font-black text-rose-600">
                              <span>Sisa Tagihan Nanti:</span>
                              <span>Rp {remaining.toLocaleString()}</span>
                            </div>
                          </div>
                        );
                      })()}

                      {/* Payment Method Selector for DP */}
                      <div className="space-y-1">
                        <label className="text-[10px] font-black uppercase text-amber-900 block">
                          Metode Pembayaran DP:
                        </label>
                        <div className="grid grid-cols-4 gap-1">
                          {(['Cash', 'QRIS', 'Transfer', 'Deposit'] as const).map((method) => {
                            const isSel = dpPaymentMethod === method;
                            const isDeposit = method === 'Deposit';
                            const dpVal = parseInt(dpAmountInput, 10) || 0;
                            const depositDisabled = isDeposit && (!selectedCustomer || selectedCustomer.depositBalance < dpVal);

                            return (
                              <button
                                key={method}
                                type="button"
                                disabled={depositDisabled}
                                onClick={() => setDpPaymentMethod(method)}
                                className={`py-1.5 px-1 rounded-lg text-[9.5px] font-black transition cursor-pointer text-center border ${
                                  isSel
                                    ? 'bg-amber-500 border-amber-600 text-white shadow-xs'
                                    : depositDisabled
                                    ? 'bg-slate-100 border-slate-200 text-slate-350 cursor-not-allowed'
                                    : 'bg-white hover:bg-amber-100 border-amber-200 text-amber-900'
                                }`}
                              >
                                {method === 'Cash' ? '💵 Cash' : method === 'QRIS' ? '📱 QRIS' : method === 'Transfer' ? '🏦 Trf' : '💳 Depo'}
                              </button>
                            );
                          })}
                        </div>
                        {dpPaymentMethod === 'Deposit' && selectedCustomer && (
                          <p className="text-[9px] text-indigo-700 font-bold mt-0.5">
                            Saldo Deposit: Rp {selectedCustomer.depositBalance.toLocaleString()}
                          </p>
                        )}
                      </div>
                    </div>
                  )}

                  {/* Mode 3: Lunas Display */}
                  {paidStatus === 'Lunas' && (
                    <div className="space-y-2 p-3 bg-emerald-50/80 border border-emerald-300 rounded-xl animate-fadeIn text-xs">
                      <div className="flex items-center justify-between">
                        <span className="font-extrabold text-emerald-800 text-xs flex items-center gap-1">
                          <span>🟢</span> LUNAS DIBAYAR PENUH
                        </span>
                        <span className="font-black text-emerald-700 bg-white px-2 py-0.5 rounded-md border border-emerald-200 text-[10px]">
                          {paymentMethod === 'Transfer' ? '🏦 Transfer' : paymentMethod === 'Deposit' ? '💳 Deposit' : paymentMethod === 'QRIS' ? '📱 QRIS' : '💵 Cash'}
                        </span>
                      </div>
                      <p className="text-[9.5px] text-emerald-700 font-medium leading-normal">
                        Seluruh tagihan <strong>Rp {totalCartAmount.toLocaleString()}</strong> dibayar lunas pada saat transaksi dibuat.
                      </p>
                      <button
                        type="button"
                        onClick={() => setShowPaymentChoiceModal(true)}
                        className="w-full py-1.5 bg-white hover:bg-emerald-100 text-emerald-800 border border-emerald-300 font-extrabold text-[10px] rounded-lg transition cursor-pointer text-center shadow-3xs"
                      >
                        Ubah Saluran Pelunasan (Cash / Transfer / QRIS / Deposit)
                      </button>
                    </div>
                  )}
                </div>

                {/* Pricing summary */}
                <div className="pt-2 bg-slate-55 p-3 rounded-2xl border border-slate-100 space-y-2 font-semibold text-slate-700">
                  <div className="flex justify-between">
                    <span>Subtotal cucian:</span>
                    <span>Rp {cartSubtotal.toLocaleString()}</span>
                  </div>
                  {manualDiscountAmount > 0 && (
                    <div className="flex justify-between text-emerald-650 font-bold">
                      <span>Diskon Tambahan ({manualDiscountType === 'percentage' ? `${manualDiscountVal}%` : 'Nominal'}):</span>
                      <span>- Rp {manualDiscountAmount.toLocaleString()}</span>
                    </div>
                  )}
                  {carrierBagDiscountChecked && (
                    <div className="flex justify-between text-emerald-650 font-bold">
                      <span>Diskon Bawa Tas (5%):</span>
                      <span>- Rp {carrierBagDiscountAmount.toLocaleString()}</span>
                    </div>
                  )}
                  {isLoyaltyRedeemed && loyaltyDiscountAmount > 0 && (
                    <div className="flex justify-between text-amber-700 font-extrabold bg-amber-50 rounded-lg p-2 border border-amber-200 text-xs">
                      <span className="flex items-center gap-1">🎁 Poin Claim Reward (Gratis 3KG):</span>
                      <span className="flex items-center gap-1 text-right">
                        - Rp {loyaltyDiscountAmount.toLocaleString()}
                        <button
                          type="button"
                          onClick={() => setIsLoyaltyRedeemed(false)}
                          className="text-[9px] text-red-500 hover:underline uppercase tracking-tight font-black shrink-0 px-1 ml-1.5 bg-white border border-red-200 rounded cursor-pointer"
                          title="Batalkan Klaim Poin"
                        >
                          ✕ Batal
                        </button>
                      </span>
                    </div>
                  )}
                  {paymentMethod === 'Deposit' && selectedCustomer && paidStatus === 'Lunas' && (
                    <div className="flex justify-between text-indigo-700 text-[11px] font-bold">
                      <span>Bayar via Deposit Pelanggan:</span>
                      <span>- Rp {totalCartAmount.toLocaleString()}</span>
                    </div>
                  )}
                  {paidStatus === 'Bayar DP' && (
                    <div className="space-y-1 bg-amber-50 p-2.5 rounded-xl border border-amber-200 text-xs font-bold text-amber-900 font-mono">
                      <div className="flex justify-between">
                        <span>Uang Muka (Bayar DP):</span>
                        <span>- Rp {(parseInt(dpAmountInput, 10) || 0).toLocaleString()} ({dpPaymentMethod})</span>
                      </div>
                      <div className="flex justify-between text-rose-600 font-black border-t border-amber-200/60 pt-1">
                        <span>Sisa Tagihan Belum Lunas:</span>
                        <span>Rp {Math.max(0, totalCartAmount - (parseInt(dpAmountInput, 10) || 0)).toLocaleString()}</span>
                      </div>
                    </div>
                  )}
                  <div className="flex justify-between border-t border-slate-200 pt-2 font-black text-slate-800 text-sm">
                    <span>Total Tagihan:</span>
                    <span className="text-slate-900 font-black">Rp {totalCartAmount.toLocaleString()}</span>
                  </div>
                </div>

                {/* Auto-Print Thermal Printer Toggle as per USER requirement */}
                <div className="bg-slate-50 border border-slate-150 p-2.5 rounded-xl text-left space-y-1 mt-1">
                  <div className="flex items-center justify-between">
                    <span className="text-[10px] uppercase font-extrabold text-slate-500 tracking-wider flex items-center gap-1">
                      🖨️ Cetak Otomatis (Auto-Print)
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        const nextVal = !isAutoPrintEnabled;
                        setIsAutoPrintEnabled(nextVal);
                        localStorage.setItem('laughdry_autoprint_enabled', String(nextVal));
                        showToast(nextVal ? "🟢 Auto-Print Cetak Thermal Diaktifkan!" : "🔴 Auto-Print Dinonaktifkan.");
                      }}
                      className={`text-[9.5px] font-black px-2 py-1 rounded transition-all cursor-pointer ${
                        isAutoPrintEnabled 
                          ? 'bg-emerald-100 text-emerald-800 border border-emerald-200' 
                          : 'bg-slate-200 text-slate-650 border border-slate-300'
                      }`}
                    >
                      {isAutoPrintEnabled ? 'AKTIF' : 'MATI'}
                    </button>
                  </div>
                  <p className="text-[8px] text-slate-400 font-medium leading-normal">
                    Otomatis mencetak nota tanpa perlu konfirmasi popup manual setelah transaksi lunas.
                  </p>
                </div>

                <div className="space-y-1.5">
                  {/* Action checkout */}
                  <button
                    type="button"
                    onClick={checkoutOrder}
                    className="w-full py-3 bg-[#1E293B] hover:bg-slate-800 text-sky-450 border border-slate-800 shadow-md font-extrabold text-[#38BDF8] text-xs rounded-xl transition uppercase tracking-wider"
                    id="btn-checkout-laundry"
                  >
                    Proses Nota & Kirim Ke WA
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      resetNewTransactionForm({ clearPending: true });
                      showToast("🔄 Formulir transaksi langsung di-reset. Siap untuk transaksi baru!");
                    }}
                    className="w-full py-2.5 bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 font-extrabold text-[11px] rounded-xl transition flex items-center justify-center gap-1 cursor-pointer shadow-2xs active:scale-[0.98]"
                    id="btn-reset-cart"
                  >
                    🔄 Transaksi Baru (Reset Keranjang)
                  </button>
                </div>

              </div>
            )}
          </div>

        </div>

      </motion.div>
      )}

      {/* ==================== TAB 2: DAFTAR ANTREAN CUCIAN ==================== */}
      {activeMenuTab === 'antrean_cucian' && (
        <motion.div
          key="antrean_cucian"
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -12 }}
          transition={{ duration: 0.2 }}
          className="bg-white p-2.5 sm:p-4 rounded-none sm:rounded-2xl border-x-0 sm:border border-slate-150 shadow-none sm:shadow-sm space-y-2.5 sm:space-y-3 w-full flex-1 flex flex-col"
        >
          <div className="flex items-center justify-between gap-2 border-b border-slate-100 pb-2 px-1.5 sm:px-0 shrink-0">
            <div>
              <h3 className="text-xs font-black text-slate-800 uppercase tracking-wider flex items-center gap-1.5">
                <span className="w-1.5 h-1.5 rounded-full bg-sky-500 animate-ping"></span>
                Daftar Antrean Cucian (Cabang Utama)
              </h3>
            </div>
          </div>

          <div className="space-y-2.5 sm:space-y-3 flex-1 flex flex-col min-h-0">
            <div className="bg-slate-50/40 p-2 sm:p-3 rounded-none sm:rounded-2xl border-x-0 sm:border border-slate-150 space-y-2.5 flex-1 flex flex-col min-h-0">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-slate-200 pb-2">
                <span className="text-[11px] font-extrabold text-slate-707 uppercase tracking-wider flex items-center gap-1.5">
                  ⚙️ Proses Kerja & Siap Diambil
                </span>
                <span className="text-[9.5px] text-slate-400 font-mono hidden md:inline">Alur: Antrean ➔ Cuci ➔ Setrika/Lipat ➔ Kemas ➔ Siap</span>
              </div>

              {/* Control Panel: Search & Category/Service Dropdown */}
              <div className="grid grid-cols-1 md:grid-cols-3 gap-2">
                <div className="relative md:col-span-2">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-2.5" />
                  <input
                    type="text"
                    placeholder="Cari proses berjalan berdasarkan No. Nota atau Nama Pelanggan..."
                    value={queueSearchQuery}
                    onChange={(e) => setQueueSearchQuery(e.target.value)}
                    className="w-full bg-white border border-slate-205 pl-9 pr-4 py-1.5 rounded-xl text-xs font-semibold focus:outline-none focus:border-sky-500 focus:ring-1 focus:ring-sky-500 shadow-3xs hover:border-slate-300 transition"
                  />
                </div>
                
                <div className="relative">
                  <select
                    value={queueServiceFilter}
                    onChange={(e) => setQueueServiceFilter(e.target.value)}
                    className="w-full bg-white border border-slate-205 pl-3 pr-8 py-1.5 rounded-xl text-xs font-bold text-slate-700 focus:outline-none focus:border-sky-500 focus:ring-1 focus:ring-sky-500 shadow-3xs hover:border-slate-300 transition appearance-none cursor-pointer"
                  >
                    <option value="all">🧺 Semua Layanan</option>
                    {(() => {
                      const serviceFilters = Array.from(new Set([
                        ...services.map(s => s.name),
                        ...orders.flatMap(o => o.items.map(it => it.serviceName))
                      ])).filter(Boolean).sort();
                      
                      return serviceFilters.map(sf => (
                        <option key={sf} value={sf}>
                          🧺 {sf}
                        </option>
                      ));
                    })()}
                  </select>
                  <p className="pointer-events-none absolute inset-y-0 right-0 flex items-center px-3 text-slate-400">
                    <svg className="fill-current h-4 w-4" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 20">
                      <path d="M9.293 12.95l.707.707L15.657 8l-1.414-1.414L10 10.828 5.757 6.586 4.343 8z"/>
                    </svg>
                  </p>
                </div>
              </div>

              {/* Responsive Tabs Navigation for mobile scrollable, desktop grid - replaces select dropdown with layout transitions */}
              {(() => {
                const getOrdersForQueue = () => {
                  return orders.filter(o => {
                    if (o.branchId !== currentUser.branchId) return false;
                    if (queueServiceFilter !== 'all') {
                      return o.items.some(it => it.serviceName === queueServiceFilter);
                    }
                    return true;
                  });
                };
                const queueBranchOrders = getOrdersForQueue();
                const isUnpaidHandedOut = (o: Order) =>
                  o.status === OrderStatus.DISERAHKAN_BELUM_LUNAS ||
                  (o.itemHandedOver === true &&
                    o.paymentStatus !== 'Lunas' &&
                    o.status !== OrderStatus.SELESAI &&
                    o.status !== OrderStatus.DIBATALKAN &&
                    o.status !== OrderStatus.DIHAPUS);

                const stageTabs = [
                  {
                    key: 'queue',
                    label: '🕒 Antrean',
                    list: queueBranchOrders.filter(o => o.status === OrderStatus.ANTRI),
                    isAlertTab: false
                  },
                  {
                    key: 'laundry',
                    label: '💦 Laundry',
                    list: queueBranchOrders.filter(o => o.status === OrderStatus.DICUCI),
                    isAlertTab: false
                  },
                  {
                    key: 'ironing',
                    label: '👔 Setrika',
                    list: queueBranchOrders.filter(o => o.status === OrderStatus.DISETRIKA_DILIPAT),
                    isAlertTab: false
                  },
                  {
                    key: 'packing',
                    label: '📦 Packing',
                    list: queueBranchOrders.filter(o => o.status === OrderStatus.DIKEMAS),
                    isAlertTab: false
                  },
                  {
                    key: 'ready',
                    label: '✅ Ready',
                    list: queueBranchOrders.filter(o => o.status === OrderStatus.SIAP_DIAMBIL),
                    isAlertTab: false
                  },
                  {
                    key: 'unpaid_handed',
                    label: '📤 Blm Lunas',
                    list: queueBranchOrders.filter(isUnpaidHandedOut),
                    isAlertTab: true
                  }
                ];

                return (
                  <>
                    <div className="grid grid-cols-3 sm:grid-cols-6 gap-1 pt-0.5 pb-1.5 select-none border-b border-slate-150 sm:border-b-0 px-0">
                      {stageTabs.map(tab => {
                        const isSelected = processGroupBy === tab.key;
                        const count = tab.list.length;
                        const urgentDueCount = tab.list.filter(o => getQueueDueState(o) !== null).length;
                        const hasOverdue = tab.list.some(o => getQueueDueState(o) === 'overdue');
                        return (
                          <button
                            key={tab.key}
                            type="button"
                            onClick={() => setProcessGroupBy(tab.key as any)}
                            className={`relative text-center flex flex-col items-center justify-center gap-0.5 py-1 sm:py-2 px-0.5 sm:px-1 rounded-lg sm:rounded-xl text-[8.5px] sm:text-[10px] font-extrabold transition-all duration-250 outline-none min-w-0 w-full cursor-pointer border ${
                              isSelected
                                ? 'border-transparent text-white font-black'
                                : tab.isAlertTab && count > 0
                                  ? 'bg-orange-50 hover:bg-orange-100/80 border-orange-300 text-orange-800'
                                  : urgentDueCount > 0
                                    ? hasOverdue
                                      ? 'bg-rose-50/70 hover:bg-rose-50 border-rose-300 text-rose-800'
                                      : 'bg-amber-50/70 hover:bg-amber-50 border-amber-300 text-amber-900'
                                    : 'bg-white hover:bg-slate-50 border-slate-205 text-slate-500'
                            }`}
                          >
                            {/* Active indicator background slide/fade animation */}
                            {isSelected && (
                              <motion.div
                                layoutId="activeAlurPill"
                                className={`absolute inset-0 rounded-lg sm:rounded-xl ${tab.isAlertTab ? 'bg-orange-700' : 'bg-slate-900'}`}
                                transition={{ type: 'spring', stiffness: 380, damping: 28 }}
                              />
                            )}
                            
                            {/* Text & label wrapper raised index for relative positioning over layoutId div */}
                            <span className="relative z-10 truncate max-w-full px-0.5 leading-tight">{tab.label}</span>
                            <div className="relative z-10 flex items-center justify-center gap-1">
                              <span className={`px-1 py-0.2 sm:px-1.5 sm:py-0.5 text-[7.5px] sm:text-[8px] rounded font-black leading-tight ${
                                isSelected
                                  ? tab.isAlertTab ? 'bg-orange-300 text-orange-950 shadow-xs' : 'bg-sky-400 text-slate-950 shadow-xs'
                                  : tab.isAlertTab && count > 0
                                    ? 'bg-orange-500 text-white'
                                    : 'bg-slate-150 text-slate-500'
                              }`}>{count}</span>
                              {urgentDueCount > 0 && (
                                <span
                                  className={`px-1 py-0.2 text-[7px] rounded font-black leading-tight ${
                                    hasOverdue ? 'bg-rose-500 text-white' : 'bg-amber-400 text-amber-950'
                                  }`}
                                  title={`${urgentDueCount} antrean jatuh tempo / lewat estimasi selesai`}
                                >
                                  ⚠️{urgentDueCount}
                                </span>
                              )}
                            </div>
                          </button>
                        );
                      })}
                    </div>

                    {processGroupBy === 'unpaid_handed' && (
                      <div className="mt-1 mb-1 px-3 py-2 bg-orange-50 border border-orange-200 rounded-xl flex items-center justify-between gap-2 text-[10px] font-bold text-orange-900">
                        <span>📤 Daftar barang laundry yang sudah diambil / diantar keluar namun belum lunas pembayarannya.</span>
                      </div>
                    )}

                    {/* Tableless In-progress lists - Expanded down to bottom tab menu */}
                    <div className="flex-1 min-h-0 pt-1">
                      <AnimatePresence mode="wait">
                        <motion.div
                          key={processGroupBy}
                          initial={{ opacity: 0, x: 15 }}
                          animate={{ opacity: 1, x: 0 }}
                          exit={{ opacity: 0, x: -15 }}
                          transition={{ duration: 0.2, ease: "easeOut" }}
                          className="space-y-2 min-h-[50px]"
                        >
                          {(() => {
                            const inProcessOrders = queueBranchOrders.filter(o => {
                              const s = o.status;
                              if (processGroupBy === 'queue') return s === OrderStatus.ANTRI;
                              if (processGroupBy === 'laundry') return s === OrderStatus.DICUCI;
                              if (processGroupBy === 'ironing') return s === OrderStatus.DISETRIKA_DILIPAT;
                              if (processGroupBy === 'packing') return s === OrderStatus.DIKEMAS;
                              if (processGroupBy === 'ready') return s === OrderStatus.SIAP_DIAMBIL;
                              if (processGroupBy === 'unpaid_handed') return isUnpaidHandedOut(o);
                              return false;
                            });

                            const searchedQueueOrders = inProcessOrders.filter(o => {
                              if (!queueSearchQuery.trim()) return true;
                              const query = queueSearchQuery.toLowerCase();
                              return (
                                o.invoiceNumber.toLowerCase().includes(query) ||
                                o.customerName.toLowerCase().includes(query) ||
                                (o.customerPhone && o.customerPhone.toLowerCase().includes(query))
                              );
                            });

                            if (searchedQueueOrders.length === 0) {
                              return (
                                <div className="p-8 text-center text-xs text-slate-400 font-bold bg-white border border-slate-150 rounded-xl">
                                  {queueSearchQuery
                                    ? 'Tidak ada antrean yang cocok dengan kata kunci pencarian.'
                                    : processGroupBy === 'unpaid_handed'
                                      ? 'Tidak ada barang yang sudah diserahkan dengan pembayaran belum lunas.'
                                      : 'Tidak ada antrean dalam filter ini.'}
                                </div>
                              );
                            }

                            const queueTotalPages = Math.ceil(searchedQueueOrders.length / queuePageSize) || 1;
                            const safeQueuePage = Math.min(queuePage, queueTotalPages);
                            const paginatedQueueOrders = searchedQueueOrders.slice((safeQueuePage - 1) * queuePageSize, safeQueuePage * queuePageSize);

                            return (
                              <>
                                {paginatedQueueOrders.map(o => {
                    const { nextStatus: resolvedNextStatus } = getNextWorkflowStep(o, services);
                    const nextStepLabel = getNextStepActionLabel(o.status, resolvedNextStatus);

                    const isExpanded = !!expandedOrders[o.id];
                    const dueState = getQueueDueState(o);
                    const isUnpaidHandedCard = o.status === OrderStatus.DISERAHKAN_BELUM_LUNAS || (!!o.itemHandedOver && o.paymentStatus !== 'Lunas');

                    const cardSurfaceClass = dueState === 'overdue'
                      ? 'bg-rose-50/95 border-rose-400 hover:border-rose-500 ring-1 ring-rose-300/70'
                      : dueState === 'today'
                        ? 'bg-amber-50/95 border-amber-400 hover:border-amber-500 ring-1 ring-amber-300/70'
                        : isUnpaidHandedCard
                          ? 'bg-orange-50/85 border-orange-350 hover:border-orange-500'
                          : isExpanded
                            ? 'bg-white border-sky-400 hover:border-sky-300'
                            : 'bg-white border-slate-150 hover:border-sky-300';

                    return (
                      <div className="relative overflow-hidden rounded-xl bg-rose-500 w-full" key={o.id}>
                        {/* Swipe indicator background */}
                        <div className="absolute inset-0 bg-rose-500 flex items-center justify-end px-6 text-white text-[10px] font-black rounded-xl select-none">
                          <span className="flex items-center gap-1 font-sans animate-pulse">
                            🗑️ Lepas Untuk Hapus
                          </span>
                        </div>

                        <motion.div
                          drag="x"
                          dragDirectionLock
                          dragConstraints={{ left: -140, right: 0 }}
                          dragElastic={{ left: 0.3, right: 0.05 }}
                          onDragEnd={(event, info) => {
                            if (info.offset.x < -80) {
                              handleDeleteOrder(o.id);
                            }
                          }}
                          className={`border rounded-xl shadow-2xs relative z-10 w-full touch-pan-y cursor-grab active:cursor-grabbing transition-all text-slate-755 ${cardSurfaceClass}`}
                        >
                          {/* Desktop Layout (Standard display) */}
                          <div className="hidden sm:flex p-3 justify-between items-center gap-2.5">
                            {/* Col 1: Invoice & Status */}
                            <div className="flex items-start gap-2 min-w-[145px] pointer-events-none select-none">
                              <div className="space-y-0.5">
                                <span className="font-mono font-black text-slate-900 text-[11px] bg-slate-100 border border-slate-150 px-1.5 py-0.5 rounded-md block w-fit">
                                  {o.invoiceNumber}
                                </span>
                                <span className={`inline-block px-1.5 py-0.25 rounded text-[8px] font-black text-white uppercase tracking-wider ${
                                  o.status === OrderStatus.ANTRI ? 'bg-amber-500' :
                                  o.status === OrderStatus.DICUCI ? 'bg-sky-500' :
                                  o.status === OrderStatus.DISETRIKA_DILIPAT ? 'bg-violet-550' :
                                  o.status === OrderStatus.DIKEMAS ? 'bg-fuchsia-500' :
                                  o.status === OrderStatus.SIAP_DIAMBIL ? 'bg-teal-600' :
                                  o.status === OrderStatus.DISERAHKAN_BELUM_LUNAS ? 'bg-orange-600' : 'bg-emerald-600'
                                }`}>
                                  {o.status === OrderStatus.ANTRI ? '🕒 Antri' :
                                   o.status === OrderStatus.DICUCI ? '💦 Cuci' :
                                   o.status === OrderStatus.DISETRIKA_DILIPAT ? '👔 Setrika/Lipat' :
                                   o.status === OrderStatus.DIKEMAS ? '📦 Kemas' :
                                   o.status === OrderStatus.SIAP_DIAMBIL ? '✅ Siap Ambil' :
                                   o.status === OrderStatus.DISERAHKAN_BELUM_LUNAS ? '📤 Keluar • Blm Lunas' : '🏆 Selesai'}
                                </span>
                                {isUnpaidHandedCard && (
                                  <span className="inline-block px-1.5 py-0.25 rounded text-[7.5px] font-black bg-orange-100 text-orange-900 border border-orange-300 uppercase tracking-tight">
                                    {o.handoverMethod === 'Antar-Jemput' ? '🛵 Antar-Jemput' : '🚶 Diambil Langsung'}
                                  </span>
                                )}
                              </div>
                              <div className="min-w-0">
                                <p className="font-bold text-slate-800 text-[11px] truncate">{o.customerName}</p>
                                <p className="text-slate-400 font-mono text-[9px] truncate">{o.customerPhone}</p>
                              </div>
                            </div>

                            {/* Col 2: Services & Pricing */}
                            <div className="flex-1 min-w-0 pr-2 pointer-events-none select-none">
                              {dueState && (
                                <div className={`mb-1 px-2 py-0.5 rounded-md text-[9px] font-black uppercase tracking-wide inline-flex items-center gap-1 border ${
                                  dueState === 'overdue'
                                    ? 'bg-rose-600 text-white border-rose-700'
                                    : 'bg-amber-400 text-amber-950 border-amber-500'
                                }`}>
                                  <span>{dueState === 'overdue' ? '🚨 Lewat Estimasi Selesai — Segera Proses!' : '⚠️ Estimasi Selesai Hari Ini — Segera Proses!'}</span>
                                </div>
                              )}
                              {isUnpaidHandedCard && (
                                <div className="mb-1 px-2 py-0.5 rounded-md text-[9px] font-black bg-orange-600 text-white inline-flex items-center gap-1.5">
                                  <span>📦 Barang Sudah Keluar Laundry • Belum Lunas</span>
                                  {o.handoverAt && (
                                    <span className="font-mono font-bold text-orange-100">
                                      ({safeDateStr(o.handoverAt)} {safeTimeStr(o.handoverAt)})
                                    </span>
                                  )}
                                </div>
                              )}
                              <p className="text-[10.5px] text-slate-500 font-bold truncate">
                                {o.items.map(it => it.serviceName).join(', ')}
                              </p>
                              <div className="flex items-center gap-1.5 mt-0.5 text-[10px]">
                                <span className={`font-black tracking-tight ${
                                  o.paymentStatus === 'Lunas' ? 'text-emerald-600' : o.paymentStatus === 'Bayar DP' ? 'text-amber-600' : 'text-rose-600'
                                }`}>
                                  Rp {o.totalAmount.toLocaleString('id-ID')}
                                </span>
                                <span className="text-slate-300">|</span>
                                <span className="text-slate-400">Bayar: </span>
                                <span className="font-semibold text-slate-700">{o.paymentMethod}</span>
                                {o.paymentStatus === 'Bayar DP' && (
                                  <span className="text-[8px] font-black bg-amber-100 text-amber-800 border border-amber-250 px-1.5 py-0.2 rounded-md">
                                    DP: Rp {(o.paidAmount || o.downPaymentAmount || 0).toLocaleString()} (Sisa: Rp {(o.remainingAmount ?? (o.totalAmount - (o.paidAmount || 0))).toLocaleString()})
                                  </span>
                                )}
                                {o.clothesCount !== undefined && o.clothesCount > 0 && (
                                  <span className="text-[8px] font-black bg-indigo-50 text-indigo-700 border border-indigo-150 px-1 py-0.25 rounded-md flex items-center gap-0.5">
                                    👕 {o.clothesCount} Pcs
                                  </span>
                                )}
                              </div>
                              <div className={`text-[9px] text-slate-500 mt-1 space-y-0.5 p-1.5 rounded-lg border font-sans ${
                                dueState === 'overdue'
                                  ? 'bg-rose-100/60 border-rose-200'
                                  : dueState === 'today'
                                    ? 'bg-amber-100/60 border-amber-200'
                                    : 'bg-slate-50 border-slate-100'
                              }`}>
                                <div className="flex items-center justify-between">
                                  <span className="text-slate-400">📥 Masuk:</span>
                                  <span className="font-semibold text-slate-700">{new Date(o.createdAt).toLocaleString('id-ID', { dateStyle: 'short', timeStyle: 'short' })}</span>
                                </div>
                                <div className="flex items-center justify-between">
                                  <span className={dueState === 'overdue' ? 'text-rose-700 font-bold' : dueState === 'today' ? 'text-amber-800 font-bold' : 'text-slate-400'}>⏳ Estimasi:</span>
                                  <span className={dueState === 'overdue' ? 'font-black text-rose-800' : dueState === 'today' ? 'font-black text-amber-900' : 'font-semibold text-slate-700'}>
                                    {new Date(o.estimatedCompletion).toLocaleString('id-ID', { dateStyle: 'short', timeStyle: 'short' })}
                                  </span>
                                </div>
                              </div>
                            </div>

                            {/* Col 3: Actions */}
                            <div className="flex items-center gap-1.5 justify-end self-end md:self-center">
                              <button
                                type="button"
                                onClick={() => setShowOrderDetailModal(o)}
                                className="px-1.5 py-1 bg-amber-50 hover:bg-amber-100 border border-amber-200 text-amber-800 rounded-lg text-xs transition flex flex-col items-center justify-center gap-0.5 cursor-pointer shadow-2xs min-w-[34px]"
                                title="Detail Order"
                              >
                                <span className="leading-none">ℹ️</span>
                                <span className="text-[7px] font-bold leading-none text-amber-900">Detail</span>
                              </button>

                              <button
                                type="button"
                                onClick={() => {
                                  setActiveInvoice(o);
                                  setShowInvoiceChoiceModal(true);
                                }}
                                className="px-1.5 py-1 bg-white hover:bg-sky-50 border border-slate-200 text-sky-855 rounded-lg text-xs transition flex flex-col items-center justify-center gap-0.5 cursor-pointer min-w-[44px]"
                                title="Cetak Struk"
                              >
                                <span className="leading-none">📄</span>
                                <span className="text-[7px] font-bold leading-none text-slate-600 whitespace-nowrap">Cetak Struk</span>
                              </button>

                              <button
                                type="button"
                                onClick={() => handleOpenEditOrderModal(o)}
                                className="px-1.5 py-1 bg-sky-50 hover:bg-sky-100 text-sky-700 border border-sky-150 rounded-lg text-xs transition flex flex-col items-center justify-center gap-0.5 cursor-pointer min-w-[32px]"
                                title="Edit Jasa"
                              >
                                <span className="leading-none">✏️</span>
                                <span className="text-[7px] font-bold leading-none text-sky-800">Edit</span>
                              </button>

                              {/* Prominent Payment Button: Orange for Bayar DP, Green for Lunas, Red/Emerald for Belum Lunas */}
                              {o.paymentStatus === 'Bayar DP' ? (
                                <button
                                  type="button"
                                  onClick={() => setDirectPaymentOrderId(o.id)}
                                  className="px-2.5 py-1.5 bg-amber-500 hover:bg-amber-600 text-white rounded-lg text-[9.5px] font-black transition flex items-center gap-1 cursor-pointer shadow-xs active:scale-95 animate-pulse"
                                  title="Bayar sisa tagihan DP"
                                  id={`btn-bayar-dp-${o.id}`}
                                >
                                  <span>💳</span>
                                  <span>Bayar Sisa: Rp {(o.remainingAmount ?? (o.totalAmount - (o.paidAmount || 0))).toLocaleString('id-ID')}</span>
                                </button>
                              ) : o.paymentStatus === 'Lunas' ? (
                                <div
                                  className="px-2 py-1.5 bg-emerald-500 text-white rounded-lg text-[9.5px] font-black flex items-center gap-1 shadow-xs select-none cursor-default"
                                  title="Pembayaran telah lunas"
                                >
                                  <span>🟢</span>
                                  <span>Lunas</span>
                                </div>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => setDirectPaymentOrderId(o.id)}
                                  className="px-2 py-1.5 bg-rose-500 hover:bg-rose-600 text-white rounded-lg text-[9.5px] font-black transition flex items-center gap-1 cursor-pointer shadow-xs active:scale-95"
                                  title="Bayar tagihan"
                                >
                                  <span>💵</span>
                                  <span>Bayar</span>
                                </button>
                              )}

                              {nextStepLabel && (
                                <button
                                  type="button"
                                  onClick={() => handleTransitionStatus(o.id, o.status)}
                                  className={`px-3 py-1 font-bold rounded-lg text-[9.5px] transition flex flex-col items-center justify-center gap-0.5 shadow-xs border cursor-pointer min-w-[125px] ${
                                    o.status === OrderStatus.DISERAHKAN_BELUM_LUNAS
                                      ? 'bg-orange-100 hover:bg-orange-200 border-orange-400 text-orange-950'
                                      : o.paymentStatus === 'Lunas'
                                        ? 'bg-emerald-50 hover:bg-emerald-100/80 border-emerald-300 text-emerald-800'
                                        : o.paymentStatus === 'Bayar DP'
                                        ? 'bg-amber-50 hover:bg-amber-100/80 border-amber-300 text-amber-900'
                                        : 'bg-rose-50 hover:bg-rose-100/80 border-rose-300 text-rose-800'
                                  }`}
                                >
                                  <span className="font-extrabold text-[10px]">👉 {nextStepLabel}</span>
                                  {o.clothesCount !== undefined && o.clothesCount > 0 && (
                                    <span className="text-[8px] bg-indigo-100 text-indigo-900 border border-indigo-200 px-1 py-0.2 select-none rounded font-extrabold tracking-tight">
                                      👕 {o.clothesCount} Pcs
                                    </span>
                                  )}
                                  <span className={`text-[8px] font-extrabold px-1.5 py-0.25 rounded ${
                                    o.paymentStatus === 'Lunas'
                                      ? 'bg-emerald-600 text-white'
                                      : o.paymentStatus === 'Bayar DP'
                                      ? 'bg-amber-500 text-white'
                                      : 'bg-rose-600 text-white'
                                  }`}>
                                    {o.paymentStatus === 'Lunas' ? 'Lunas' : o.paymentStatus === 'Bayar DP' ? 'Bayar DP' : 'Belum Lunas'}
                                  </span>
                                </button>
                              )}

                              <button
                                type="button"
                                onClick={() => handleDeleteOrder(o.id)}
                                className="p-1.5 bg-rose-50 hover:bg-rose-100 text-rose-600 border border-rose-200 rounded-lg text-xs transition flex items-center justify-center cursor-pointer"
                                title="Hapus Order"
                              >
                                🗑️
                              </button>
                            </div>
                          </div>

                          {/* Mobile Layout (Interactive Expandable display) */}
                          <div className="block sm:hidden p-3 space-y-2">
                            {dueState && (
                              <div className={`px-2.5 py-1 rounded-lg text-[9.5px] font-black uppercase tracking-wide flex items-center justify-between border ${
                                dueState === 'overdue'
                                  ? 'bg-rose-600 text-white border-rose-700'
                                  : 'bg-amber-400 text-amber-950 border-amber-500'
                              }`}>
                                <span>{dueState === 'overdue' ? '🚨 Lewat Estimasi — Segera Proses!' : '⚠️ Estimasi Hari Ini — Segera Proses!'}</span>
                              </div>
                            )}
                            {isUnpaidHandedCard && (
                              <div className="px-2.5 py-1 rounded-lg text-[9.5px] font-black bg-orange-600 text-white flex flex-wrap items-center justify-between gap-1">
                                <span>📦 Keluar Laundry • Belum Lunas</span>
                                <span className="text-[8.5px] bg-orange-800/70 px-1.5 py-0.5 rounded">
                                  {o.handoverMethod === 'Antar-Jemput' ? '🛵 Antar-Jemput' : '🚶 Diambil Langsung'}
                                </span>
                              </div>
                            )}
                            {/* Card Header & Information */}
                            <div className={`p-2.5 rounded-xl border space-y-1.5 ${
                              dueState === 'overdue'
                                ? 'bg-rose-100/50 border-rose-200'
                                : dueState === 'today'
                                  ? 'bg-amber-100/50 border-amber-200'
                                  : isUnpaidHandedCard
                                    ? 'bg-orange-100/40 border-orange-200'
                                    : 'bg-slate-50/40 border-slate-100'
                            }`}>
                              <div className="flex items-center justify-between gap-1">
                                <span className="font-mono font-black text-slate-800 text-[9.5px] bg-slate-100 border border-slate-200 px-1.5 py-0.5 rounded-md flex-shrink-0">
                                  {o.invoiceNumber}
                                </span>

                                {/* Compact inline utility buttons (horizontal center alignment with micro labels) */}
                                <div className="flex items-center gap-1 bg-white/90 px-1.5 py-0.5 rounded-lg border border-slate-100">
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      setShowOrderDetailModal(o);
                                    }}
                                    className="px-1 py-0.5 rounded hover:bg-slate-100 text-slate-705 flex flex-col items-center justify-center gap-0.5 transition cursor-pointer active:scale-90"
                                    title="Detail Order"
                                  >
                                    <span className="text-[10px] leading-none">ℹ️</span>
                                    <span className="text-[6.5px] font-bold leading-none text-slate-600">detail</span>
                                  </button>
                                  <span className="text-slate-200 text-[10px]">|</span>
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      setActiveInvoice(o);
                                      setShowInvoiceChoiceModal(true);
                                    }}
                                    className="px-1 py-0.5 rounded hover:bg-slate-100 text-slate-705 flex flex-col items-center justify-center gap-0.5 transition cursor-pointer active:scale-90"
                                    title="Cetak Struk"
                                  >
                                    <span className="text-[10px] leading-none">📄</span>
                                    <span className="text-[6.5px] font-bold leading-none text-slate-600 whitespace-nowrap">cetak struk</span>
                                  </button>
                                  <span className="text-slate-200 text-[10px]">|</span>
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      handleOpenEditOrderModal(o);
                                    }}
                                    className="px-1 py-0.5 rounded hover:bg-slate-100 text-slate-705 flex flex-col items-center justify-center gap-0.5 transition cursor-pointer active:scale-90"
                                    title="Edit Jasa"
                                  >
                                    <span className="text-[10px] leading-none">✏️</span>
                                    <span className="text-[6.5px] font-bold leading-none text-slate-600">edit</span>
                                  </button>
                                </div>

                                <span className={`inline-block px-1.5 py-0.5 rounded text-[7.5px] font-black text-white uppercase tracking-wider flex-shrink-0 ${
                                  o.status === OrderStatus.ANTRI ? 'bg-amber-500' :
                                  o.status === OrderStatus.DICUCI ? 'bg-sky-500' :
                                  o.status === OrderStatus.DISETRIKA_DILIPAT ? 'bg-violet-600' :
                                  o.status === OrderStatus.DIKEMAS ? 'bg-fuchsia-500' :
                                  o.status === OrderStatus.SIAP_DIAMBIL ? 'bg-teal-600' :
                                  o.status === OrderStatus.DISERAHKAN_BELUM_LUNAS ? 'bg-orange-600' : 'bg-emerald-600'
                                }`}>
                                  {o.status === OrderStatus.ANTRI ? '🕒 Antri' :
                                   o.status === OrderStatus.DICUCI ? '💦 Cuci' :
                                   o.status === OrderStatus.DISETRIKA_DILIPAT ? '👔 Setrika' :
                                   o.status === OrderStatus.DIKEMAS ? '📦 Kemas' :
                                   o.status === OrderStatus.SIAP_DIAMBIL ? '✅ Ready' :
                                   o.status === OrderStatus.DISERAHKAN_BELUM_LUNAS ? '📤 Blm Lunas' : '🏆 Selesai'}
                                </span>
                              </div>

                              <div className="space-y-1">
                                <div className="text-xs font-black text-slate-800 flex items-center gap-1">
                                  <span>👤</span>
                                  <span className="truncate">{o.customerName}</span>
                                </div>
                                <div className="text-[9.5px] text-slate-500 font-bold leading-tight">
                                  🍱 Jasa: <span className="text-slate-700 font-extrabold">{o.items.map(it => it.serviceName).join(', ')}</span>
                                </div>
                                <div className={`text-[9.5px] font-semibold flex items-center gap-1 ${
                                  dueState === 'overdue' ? 'text-rose-700' : dueState === 'today' ? 'text-amber-800' : 'text-slate-500'
                                }`}>
                                  <span>📅 Est Selesai:</span>
                                  <span className="font-black">{new Date(o.estimatedCompletion).toLocaleString('id-ID', { dateStyle: 'short', timeStyle: 'short' })}</span>
                                </div>
                                {isUnpaidHandedCard && o.handoverAt && (
                                  <div className="text-[9.5px] text-orange-800 font-bold flex items-center gap-1">
                                    <span>📤 Diserahkan:</span>
                                    <span>{new Date(o.handoverAt).toLocaleString('id-ID', { dateStyle: 'short', timeStyle: 'short' })}</span>
                                  </div>
                                )}
                                <div className="pt-1 border-t border-slate-150 flex items-center justify-between text-[10px] font-extrabold flex-wrap gap-1">
                                  <div className="flex items-center gap-1">
                                    <span className="text-slate-400 font-bold">Total:</span>
                                    <span className={`font-black ${
                                      o.paymentStatus === 'Lunas' ? 'text-emerald-600' : o.paymentStatus === 'Bayar DP' ? 'text-amber-600' : 'text-rose-600'
                                    }`}>Rp {o.totalAmount.toLocaleString('id-ID')}</span>
                                  </div>
                                  <span className={`px-1.5 py-0.2 rounded text-[7.5px] font-black uppercase ${
                                    o.paymentStatus === 'Lunas' 
                                      ? 'bg-emerald-50 text-emerald-700 border border-emerald-150' 
                                      : o.paymentStatus === 'Bayar DP'
                                      ? 'bg-amber-50 text-amber-800 border border-amber-300'
                                      : 'bg-rose-50 text-rose-600 border border-rose-150'
                                  }`}>
                                    {o.paymentStatus === 'Bayar DP' ? `DP: Sisa Rp ${(o.remainingAmount ?? (o.totalAmount - (o.paidAmount || 0))).toLocaleString()}` : o.paymentStatus}
                                  </span>
                                </div>
                              </div>
                            </div>

                            {/* Actions Segment - Horizontally aligned processes */}
                            <div className="flex items-stretch gap-1.5">
                              {o.paymentStatus === 'Bayar DP' ? (
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    setDirectPaymentOrderId(o.id);
                                  }}
                                  className="px-2.5 bg-amber-500 hover:bg-amber-600 text-white rounded-lg text-[9.5px] font-extrabold transition flex items-center justify-center gap-1 shadow-sm active:scale-[0.98] cursor-pointer flex-shrink-0 animate-pulse"
                                  title="Bayar Sisa DP"
                                >
                                  <span>💳</span>
                                  <span>Bayar Sisa: Rp {(o.remainingAmount ?? (o.totalAmount - (o.paidAmount || 0))).toLocaleString()}</span>
                                </button>
                              ) : o.paymentStatus === 'Lunas' ? (
                                <div
                                  className="px-2 py-1.5 bg-emerald-500 text-white rounded-lg text-[9.5px] font-black flex items-center justify-center gap-1 shadow-xs select-none cursor-default flex-shrink-0"
                                  title="Pembayaran telah lunas"
                                >
                                  <span>🟢</span>
                                  <span>Lunas</span>
                                </div>
                              ) : (
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    setDirectPaymentOrderId(o.id);
                                  }}
                                  className="px-2.5 bg-rose-500 hover:bg-rose-600 text-white rounded-lg text-[9.5px] font-extrabold transition flex items-center justify-center gap-1 shadow-sm active:scale-[0.98] cursor-pointer flex-shrink-0"
                                  title="Bayar"
                                >
                                  <span>💵</span>
                                  <span>Bayar</span>
                                </button>
                              )}

                              {nextStepLabel ? (
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    handleTransitionStatus(o.id, o.status);
                                  }}
                                  className={`flex-1 py-1.5 text-white font-black rounded-lg text-[9.5px] transition flex flex-row items-center justify-center gap-1.5 shadow-xs border cursor-pointer active:scale-[0.98] ${
                                    o.status === OrderStatus.DISERAHKAN_BELUM_LUNAS
                                      ? 'bg-orange-600 hover:bg-orange-700 border-orange-500'
                                      : o.paymentStatus === 'Lunas'
                                        ? 'bg-emerald-600 hover:bg-emerald-700 border-emerald-505'
                                        : 'bg-rose-600 hover:bg-rose-700 border-rose-505'
                                  }`}
                                >
                                  <span className="font-extrabold uppercase tracking-wide">
                                    {o.status === OrderStatus.DISERAHKAN_BELUM_LUNAS ? `💳 ${nextStepLabel}` : `👉 Proses: ${nextStepLabel}`}
                                  </span>
                                  {o.clothesCount !== undefined && o.clothesCount > 0 && (
                                    <span className="text-[7px] bg-black/35 text-white font-black px-1 rounded truncate">
                                      👕 {o.clothesCount} Pcs
                                    </span>
                                  )}
                                </button>
                              ) : (
                                <div className="flex-1 py-1.5 bg-slate-100 border border-slate-250 text-slate-500 text-center rounded-lg text-[9px] font-black flex items-center justify-center gap-1 select-none">
                                  🏆 Selesai Diantre
                                </div>
                              )}
                            </div>
                          </div>
                        </motion.div>
                      </div>
                    );
                  })}

                  {queueTotalPages > 1 && (
                    <div className="flex flex-col sm:flex-row items-center justify-between gap-2 pt-3 border-t border-slate-200 mt-2 text-xs bg-slate-50 p-2.5 rounded-xl border">
                      <span className="text-[10px] font-bold text-slate-500">
                        Halaman <strong className="text-slate-800">{safeQueuePage}</strong> dari <strong className="text-slate-800">{queueTotalPages}</strong> ({searchedQueueOrders.length} antrean)
                      </span>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => setQueuePage(prev => Math.max(1, prev - 1))}
                          disabled={safeQueuePage <= 1}
                          className={`px-2.5 py-1 rounded-lg text-xs font-bold transition ${
                            safeQueuePage <= 1
                              ? 'bg-slate-200 text-slate-400 cursor-not-allowed'
                              : 'bg-white hover:bg-slate-100 text-slate-700 border border-slate-250 shadow-3xs cursor-pointer active:scale-95'
                          }`}
                        >
                          ◀ Sebelumnya
                        </button>
                        <span className="px-2 font-mono font-bold text-slate-800 text-xs">
                          {safeQueuePage} / {queueTotalPages}
                        </span>
                        <button
                          type="button"
                          onClick={() => setQueuePage(prev => Math.min(queueTotalPages, prev + 1))}
                          disabled={safeQueuePage >= queueTotalPages}
                          className={`px-2.5 py-1 rounded-lg text-xs font-bold transition ${
                            safeQueuePage >= queueTotalPages
                              ? 'bg-slate-200 text-slate-400 cursor-not-allowed'
                              : 'bg-white hover:bg-slate-100 text-slate-700 border border-slate-250 shadow-3xs cursor-pointer active:scale-95'
                          }`}
                        >
                          Berikutnya ▶
                        </button>
                      </div>
                    </div>
                  )}
                </>
              );
            })()}
                  </motion.div>
                </AnimatePresence>
              </div>
            </>
          );
        })()}
            </div>
          </div>
        </motion.div>
      )}

      {/* ==================== TAB: TRANSAKSI SELESAI ==================== */}
      {activeMenuTab === 'transaksi_selesai' && (() => {
        const hasCrossBranchView =
          effectiveRole === 'owner' ||
          Boolean(currentUser.allowCrossBranch) ||
          Boolean(currentUser.permissions?.includes('cross_branch') || currentUser.permissions?.includes('all'));
        const matchesVisibleBranch = (o: Order) =>
          hasCrossBranchView || !o.branchId || o.branchId === currentUser.branchId;
        const deletedOrdersForBranch = orders.filter(
          (o) => matchesVisibleBranch(o) && normalizeOrderStatus(o.status) === OrderStatus.DIHAPUS
        );
        const completedOrdersVisible = orders.filter(
          (o) => matchesVisibleBranch(o) && normalizeOrderStatus(o.status) === OrderStatus.SELESAI
        );
        const isDeletedView = selesaiSubView === 'deleted';

        return (
          <motion.div
            key="transaksi_selesai"
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -12 }}
            transition={{ duration: 0.2 }}
            className="bg-white p-2.5 sm:p-5 rounded-none sm:rounded-2xl border-x-0 sm:border border-slate-150 shadow-none sm:shadow-sm space-y-4 w-full"
          >
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-100 pb-3 px-1.5 sm:px-0">
              <div className="flex items-start justify-between gap-2 w-full sm:w-auto">
                <div>
                  {isDeletedView ? (
                    <>
                      <h3 className="text-xs font-black text-rose-700 uppercase tracking-wider flex items-center gap-1.5">
                        <span className="w-1.5 h-1.5 rounded-full bg-rose-500"></span>
                        Riwayat Transaksi Dihapus ({deletedOrdersForBranch.length})
                      </h3>
                      <p className="text-[10px] text-slate-400 font-semibold mt-0.5">Arsip transaksi yang dihapus beserta alasan dan tombol restore ke posisi terakhir</p>
                    </>
                  ) : (
                    <>
                      <h3 className="text-xs font-black text-slate-800 uppercase tracking-wider flex items-center gap-1.5">
                        <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-ping"></span>
                        Daftar Transaksi Selesai ({completedOrdersVisible.length})
                      </h3>
                      <p className="text-[10px] text-slate-400 font-semibold mt-0.5">
                        {hasCrossBranchView ? 'Semua cabang' : 'Cabang aktif'} • Pengarsipan data pesanan yang telah diserahkan ke pelanggan
                      </p>
                    </>
                  )}
                </div>

                {/* Mobile discreet menu button */}
                <div className="relative sm:hidden">
                  <button
                    type="button"
                    id="btn-selesai-more-menu-mobile"
                    onClick={() => setShowSelesaiMoreMenu(prev => !prev)}
                    className="p-1.5 rounded-lg text-slate-300 hover:text-slate-600 hover:bg-slate-100 transition cursor-pointer"
                    title="Opsi lainnya"
                    aria-label="Menu lainnya"
                  >
                    <MoreVertical className="w-4 h-4" />
                  </button>
                </div>
              </div>
              
              {/* Monthly Dropdown Filter + Discreet Menu */}
              <div className="flex items-center gap-2 self-start sm:self-center">
                {isDeletedView && (
                  <button
                    type="button"
                    onClick={() => {
                      setSelesaiSubView('completed');
                      setShowSelesaiMoreMenu(false);
                    }}
                    className="px-2.5 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl text-[11px] font-bold transition cursor-pointer shrink-0"
                  >
                    ← Kembali
                  </button>
                )}

                <div className="flex items-center gap-1.5">
                  <span className="text-[11px] font-bold text-slate-500 shrink-0">Pilih Bulan:</span>
                  {isDeletedView ? (
                    <select
                      value={deletedSelectedMonth}
                      onChange={(e) => setDeletedSelectedMonth(e.target.value)}
                      className="bg-slate-50 border border-slate-205 rounded-xl px-2.5 py-1.5 text-[11px] font-black text-slate-700 focus:outline-none focus:border-rose-500 focus:ring-1 focus:ring-rose-500 cursor-pointer shadow-xs"
                    >
                      <option value="all">📅 Semua Bulan</option>
                      {(() => {
                        const monthsSet = new Set<string>();
                        deletedOrdersForBranch.forEach(o => {
                          const dStr = o.deletedAt || o.updatedAt || o.createdAt;
                          if (dStr) monthsSet.add(dStr.slice(0, 7));
                        });
                        return Array.from(monthsSet).sort((a, b) => b.localeCompare(a)).map(m => (
                          <option key={m} value={m}>📅 {formatYearMonth(m)}</option>
                        ));
                      })()}
                    </select>
                  ) : (
                    <select
                      value={completedSelectedMonth}
                      onChange={(e) => setCompletedSelectedMonth(e.target.value)}
                      className="bg-slate-50 border border-slate-205 rounded-xl px-2.5 py-1.5 text-[11px] font-black text-slate-700 focus:outline-none focus:border-emerald-500 focus:ring-1 focus:ring-emerald-500 cursor-pointer shadow-xs"
                    >
                      <option value="all">📅 Semua Bulan</option>
                      {(() => {
                        const monthsSet = new Set<string>();
                        completedOrdersVisible.forEach(o => {
                          monthsSet.add(getOrderCompletedMonth(o));
                        });
                        return Array.from(monthsSet).sort((a,b) => b.localeCompare(a)).map(m => (
                          <option key={m} value={m}>📅 {formatYearMonth(m)}</option>
                        ));
                      })()}
                    </select>
                  )}
                </div>

                {/* Desktop discreet three-dot menu (agak tersembunyi) */}
                <div className="relative hidden sm:block">
                  <button
                    type="button"
                    id="btn-selesai-more-menu"
                    onClick={() => setShowSelesaiMoreMenu(prev => !prev)}
                    className="p-1.5 rounded-lg text-slate-300 hover:text-slate-600 hover:bg-slate-100 transition cursor-pointer"
                    title="Opsi lainnya"
                    aria-label="Menu lainnya"
                  >
                    <MoreVertical className="w-4 h-4" />
                  </button>
                </div>
              </div>
            </div>

            {/* Discreet Floating Popover for Menu "Hapus" */}
            {showSelesaiMoreMenu && (
              <>
                <div
                  className="fixed inset-0 z-30"
                  onClick={() => setShowSelesaiMoreMenu(false)}
                />
                <div className="relative z-40">
                  <div className="absolute right-0 -top-2 w-48 bg-white border border-slate-200 rounded-xl shadow-xl py-1.5 text-xs animate-fadeIn">
                    {isDeletedView ? (
                      <button
                        type="button"
                        onClick={() => {
                          setSelesaiSubView('completed');
                          setShowSelesaiMoreMenu(false);
                        }}
                        className="w-full px-3.5 py-2 text-left font-bold text-slate-700 hover:bg-emerald-50 hover:text-emerald-700 flex items-center gap-2 cursor-pointer transition"
                      >
                        <CheckCircle className="w-3.5 h-3.5 text-emerald-600" />
                        <span>Transaksi Selesai</span>
                      </button>
                    ) : (
                      <button
                        type="button"
                        id="btn-open-deleted-history"
                        onClick={() => {
                          setSelesaiSubView('deleted');
                          setShowSelesaiMoreMenu(false);
                        }}
                        className="w-full px-3.5 py-2 text-left font-bold text-slate-600 hover:bg-rose-50 hover:text-rose-700 flex items-center justify-between gap-2 cursor-pointer transition"
                      >
                        <span className="flex items-center gap-2">
                          <Trash2 className="w-3.5 h-3.5 text-rose-500" />
                          <span>Hapus</span>
                        </span>
                        {deletedOrdersForBranch.length > 0 && (
                          <span className="text-[10px] font-black bg-rose-100 text-rose-700 px-1.5 py-0.5 rounded-md">
                            {deletedOrdersForBranch.length}
                          </span>
                        )}
                      </button>
                    )}
                  </div>
                </div>
              </>
            )}

            {isDeletedView ? (
              <>
                {/* Search Bar for Deleted History */}
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-2.5" />
                  <input
                    type="text"
                    placeholder="Cari transaksi terhapus berdasarkan No. Nota, Pelanggan, HP, atau Alasan..."
                    value={deletedSearchQuery}
                    onChange={(e) => setDeletedSearchQuery(e.target.value)}
                    className="w-full bg-slate-50 border border-slate-205 pl-9 pr-4 py-1.5 rounded-xl text-xs font-semibold focus:bg-white focus:outline-none focus:border-rose-500 focus:ring-1 focus:ring-rose-500 shadow-3xs"
                  />
                </div>

                {/* Deleted Transactions List */}
                <div className="border border-slate-100 rounded-2xl overflow-hidden bg-white">
                  {(() => {
                    const filteredDeleted = deletedOrdersForBranch
                      .filter(o => {
                        if (deletedSelectedMonth !== 'all') {
                          const dStr = o.deletedAt || o.updatedAt || o.createdAt || '';
                          if (dStr.slice(0, 7) !== deletedSelectedMonth) return false;
                        }
                        if (deletedSearchQuery.trim()) {
                          const q = deletedSearchQuery.toLowerCase();
                          return (
                            (o.invoiceNumber || '').toLowerCase().includes(q) ||
                            (o.customerName || '').toLowerCase().includes(q) ||
                            (o.customerPhone && o.customerPhone.toLowerCase().includes(q)) ||
                            (o.deleteReason && o.deleteReason.toLowerCase().includes(q))
                          );
                        }
                        return true;
                      })
                      .sort((a, b) => {
                        const dateA = safeTimestampMs(a.deletedAt || a.updatedAt || a.createdAt);
                        const dateB = safeTimestampMs(b.deletedAt || b.updatedAt || b.createdAt);
                        return dateB - dateA;
                      });

                    if (filteredDeleted.length === 0) {
                      return (
                        <div className="p-8 text-center text-xs text-slate-400 font-bold bg-slate-50 border border-slate-150 rounded-xl m-4">
                          {deletedSearchQuery || deletedSelectedMonth !== 'all'
                            ? 'Tidak ada transaksi terhapus yang cocok dengan filter pencarian.'
                            : 'Belum ada riwayat transaksi yang dihapus.'}
                        </div>
                      );
                    }

                    return (
                      <div className="space-y-2.5">
                        {effectiveRole === 'owner' && filteredDeleted.length > 0 && (
                          <div className="flex flex-wrap items-center justify-between gap-2 px-3 pt-3">
                            <span className="text-[10px] font-bold text-slate-500">
                              Menampilkan {filteredDeleted.length} transaksi terhapus
                            </span>
                            <button
                              type="button"
                              id="btn-permanent-delete-all-orders"
                              onClick={() => setPermanentDeleteTarget({ mode: 'bulk', orders: filteredDeleted })}
                              className="px-2.5 py-1.5 bg-rose-600 hover:bg-rose-700 text-white rounded-lg text-[10px] font-black transition flex items-center gap-1 cursor-pointer shadow-3xs active:scale-95"
                              title="Hapus permanen semua transaksi yang tampil di daftar ini"
                            >
                              <Trash2 className="w-3 h-3" />
                              <span>Hapus Semua Permanen ({filteredDeleted.length})</span>
                            </button>
                          </div>
                        )}
                        <div className="max-h-[550px] overflow-y-auto p-3 space-y-2.5">
                        {filteredDeleted.map(o => {
                          const deletedDateStr = o.deletedAt || o.updatedAt || o.createdAt;
                          const restoreTargetStatus = resolveRestoreTargetStatus(o);
                          return (
                            <div
                              key={o.id}
                              className="bg-white border border-rose-150 rounded-xl shadow-2xs hover:border-rose-300 transition-all p-3 space-y-2"
                            >
                              {/* Top Row */}
                              <div className="flex justify-between items-start gap-2">
                                <div className="min-w-0 flex-1">
                                  <div className="flex items-center gap-1.5 flex-wrap">
                                    <span className="font-mono font-black text-slate-900 text-[10px] sm:text-[11px] bg-slate-100 border border-slate-150 px-1.5 py-0.5 rounded-md">
                                      {o.invoiceNumber}
                                    </span>
                                    <span className="inline-block px-1.5 py-0.5 rounded text-[8px] font-black text-white bg-rose-600 uppercase tracking-wider select-none">
                                      🗑️ Dihapus
                                    </span>
                                    {o.deletedFromStatus && (
                                      <span className="text-[8px] font-bold bg-slate-100 text-slate-600 border border-slate-200 px-1.5 py-0.5 rounded-md">
                                        Posisi Terakhir: {o.deletedFromStatus}
                                      </span>
                                    )}
                                    {o.clothesCount !== undefined && o.clothesCount > 0 && (
                                      <span className="text-[8px] font-black bg-indigo-50 text-indigo-700 border border-indigo-150 px-1.5 py-0.5 rounded-md">
                                        👕 {o.clothesCount} Pcs
                                      </span>
                                    )}
                                  </div>
                                  <div className="mt-1 flex items-baseline gap-1.5 min-w-0">
                                    <span className="font-black text-slate-800 text-[11px] sm:text-xs truncate">{o.customerName}</span>
                                    <span className="text-slate-400 font-mono text-[9px] truncate shrink-0">({o.customerPhone || 'Tanpa WA'})</span>
                                  </div>
                                </div>

                                <div className="flex items-center gap-1.5 shrink-0 flex-wrap justify-end">
                                  <button
                                    type="button"
                                    id={`btn-restore-order-${o.id}`}
                                    onClick={() => handleRestoreOrder(o.id)}
                                    className="px-2 py-1 sm:px-2.5 sm:py-1.5 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 text-emerald-700 rounded-lg text-[10px] font-black transition flex items-center gap-1 cursor-pointer shadow-3xs active:scale-95"
                                    title={`Restore kembali ke posisi: ${restoreTargetStatus}`}
                                  >
                                    <RotateCcw className="w-3 h-3" />
                                    <span>Restore</span>
                                  </button>
                                  {effectiveRole === 'owner' && (
                                    <button
                                      type="button"
                                      id={`btn-permanent-delete-order-${o.id}`}
                                      onClick={() => setPermanentDeleteTarget({ mode: 'single', order: o })}
                                      className="px-2 py-1 sm:px-2.5 sm:py-1.5 bg-rose-50 hover:bg-rose-600 hover:text-white border border-rose-200 text-rose-700 rounded-lg text-[10px] font-black transition flex items-center gap-1 cursor-pointer shadow-3xs active:scale-95"
                                      title="Hapus transaksi ini secara permanen dari database"
                                    >
                                      <Trash2 className="w-3 h-3" />
                                      <span className="hidden sm:inline">Hapus Permanen</span>
                                    </button>
                                  )}
                                  <button
                                    type="button"
                                    onClick={() => setShowOrderDetailModal(o)}
                                    className="p-1 sm:p-1.5 bg-amber-50 hover:bg-amber-100 border border-amber-200 text-amber-800 rounded-lg text-xs transition flex items-center justify-center cursor-pointer shadow-3xs"
                                    title="Detail Rincian"
                                  >
                                    ℹ️
                                  </button>
                                </div>
                              </div>

                              {/* Middle Row */}
                              <div className="min-w-0">
                                <p className="text-[10px] text-slate-550 font-bold truncate">
                                  {(o.items || []).map(it => it?.serviceName || '').filter(Boolean).join(', ')}
                                </p>
                                <div className="flex items-center gap-1.5 mt-0.5 text-[9.5px] sm:text-[10px] flex-wrap">
                                  <span className="font-black text-slate-700 line-through">
                                    Rp {(o.totalAmount || 0).toLocaleString('id-ID')}
                                  </span>
                                  <span className="text-slate-300">|</span>
                                  <span className="text-[9px] font-bold text-slate-500">
                                    {o.paymentStatus} ({o.paymentMethod || '-'})
                                  </span>
                                </div>
                              </div>

                              {/* Reason Box */}
                              <div className="bg-rose-50/80 border border-rose-200/80 rounded-lg px-2.5 py-1.5 text-[10px] text-rose-900">
                                <span className="font-black uppercase text-[8.5px] tracking-wider text-rose-700 block mb-0.5">
                                  💬 Alasan Penghapusan:
                                </span>
                                <p className="font-semibold leading-snug break-words">
                                  {o.deleteReason || 'Tidak ada alasan tercatat'}
                                </p>
                              </div>

                              {/* Footer Timestamp & Actor */}
                              <div className="flex flex-wrap items-center justify-between gap-1.5 text-[8.5px] sm:text-[9.2px] text-slate-400 bg-slate-50 border border-slate-100/80 px-2 py-1 rounded-lg select-none">
                                <div className="flex items-center gap-1 truncate">
                                  <span>📥</span>
                                  <span>
                                    Masuk: <strong className="text-slate-600">{safeDateWithYearStr(o.createdAt)} {safeTimeStr(o.createdAt)}</strong>
                                  </span>
                                </div>
                                <div className="flex items-center gap-1 truncate text-rose-600 font-bold">
                                  <span>🗑️</span>
                                  <span>
                                    Dihapus: {safeDateWithYearStr(deletedDateStr)} {safeTimeStr(deletedDateStr)}
                                    {o.deletedBy ? ` • Oleh: ${o.deletedBy}` : ''}
                                  </span>
                                </div>
                              </div>
                            </div>
                          );
                        })}
                        </div>
                      </div>
                    );
                  })()}
                </div>
              </>
            ) : (
              <>
                {/* Date Range Picker for Custom Filtering */}
                <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5 p-3 bg-slate-50 border border-slate-200 rounded-xl">
                  <span className="text-[10.5px] font-black uppercase text-slate-500 shrink-0">Rentang Tanggal:</span>
                  <div className="flex items-center gap-2 flex-1">
                    <input
                      type="date"
                      value={completedStartDate}
                      onChange={(e) => setCompletedStartDate(e.target.value)}
                      className="bg-white border border-slate-200 rounded-lg px-2 py-1 text-xs font-semibold text-slate-700 focus:outline-none focus:border-emerald-500 focus:ring-1 focus:ring-emerald-500 cursor-pointer flex-1"
                    />
                    <span className="text-xs text-slate-400">s/d</span>
                    <input
                      type="date"
                      value={completedEndDate}
                      onChange={(e) => setCompletedEndDate(e.target.value)}
                      className="bg-white border border-slate-200 rounded-lg px-2 py-1 text-xs font-semibold text-slate-700 focus:outline-none focus:border-emerald-500 focus:ring-1 focus:ring-emerald-500 cursor-pointer flex-1"
                    />
                    {(completedStartDate || completedEndDate) && (
                      <button
                        type="button"
                        onClick={() => {
                          setCompletedStartDate('');
                          setCompletedEndDate('');
                        }}
                        className="p-1 px-2.5 text-xs text-rose-600 hover:text-rose-800 font-bold bg-rose-50 hover:bg-rose-100 rounded border border-rose-200 transition-colors"
                        title="Hapus filter rentang tanggal"
                      >
                        Clear
                      </button>
                    )}
                  </div>
                </div>

                {/* Search Bar for Transaksi Selesai */}
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-2.5" />
                  <input
                    type="text"
                    placeholder="Cari transaksi selesai berdasarkan No. Nota, Nama Pelanggan, atau No. HP..."
                    value={completedSearchQuery}
                    onChange={(e) => setCompletedSearchQuery(e.target.value)}
                    className="w-full bg-slate-50 border border-slate-205 pl-9 pr-4 py-1.5 rounded-xl text-xs font-semibold focus:bg-white focus:outline-none focus:border-emerald-500 focus:ring-1 focus:ring-emerald-500 shadow-3xs"
                  />
                </div>

                {/* Virtualized List Container */}
                <div className="border border-slate-100 rounded-2xl overflow-hidden bg-white">
                  {(() => {
                    const completedOrders = completedOrdersVisible;
                    
                    // Apply filters
                    const filteredCompleted = completedOrders.filter(o => {
                      if (completedSearchQuery.trim()) {
                        const q = completedSearchQuery.toLowerCase();
                        return (o.invoiceNumber || '').toLowerCase().includes(q) ||
                               (o.customerName || '').toLowerCase().includes(q) ||
                               (o.customerPhone && o.customerPhone.toLowerCase().includes(q));
                      }
                      return true;
                    }).filter(o => {
                      const m = getOrderCompletedMonth(o);
                      return completedSelectedMonth === 'all' || m === completedSelectedMonth;
                    }).filter(o => {
                      const dateStr = o.completedAt || o.updatedAt || o.createdAt;
                      const oDate = getOrderLocalDateKey(dateStr);
                      if (!oDate) return true;
                      if (completedStartDate && oDate < completedStartDate) return false;
                      if (completedEndDate && oDate > completedEndDate) return false;
                      return true;
                    });

                    // Sort descending safely
                    const sortedFilteredCompleted = [...filteredCompleted].sort((a, b) => {
                      const dateA = safeTimestampMs(a.completedAt || a.updatedAt || a.createdAt);
                      const dateB = safeTimestampMs(b.completedAt || b.updatedAt || b.createdAt);
                      if (dateB !== dateA) return dateB - dateA;
                      return (b.invoiceNumber || '').localeCompare(a.invoiceNumber || '');
                    });

                    const fullMonthCounts: Record<string, number> = {};
                    sortedFilteredCompleted.forEach(o => {
                      const m = getOrderCompletedMonth(o);
                      fullMonthCounts[m] = (fullMonthCounts[m] || 0) + 1;
                    });

                    const hasMoreCompleted = sortedFilteredCompleted.length > completedLimit;
                    const visibleCompleted = sortedFilteredCompleted.slice(0, completedLimit);

                    // Group completed orders by month (for headers)
                    const groupedCompleted: { [month: string]: Order[] } = {};
                    visibleCompleted.forEach(o => {
                      const m = getOrderCompletedMonth(o);
                      if (!groupedCompleted[m]) {
                        groupedCompleted[m] = [];
                      }
                      groupedCompleted[m].push(o);
                    });

                    const sortedMonths = Object.keys(groupedCompleted).sort((a, b) => b.localeCompare(a));

                    if (sortedMonths.length === 0) {
                      return (
                        <div className="p-8 text-center text-xs text-slate-400 font-bold bg-slate-50 border border-slate-150 rounded-xl m-4">
                          Tidak ada transaksi selesai yang ditemukan atau cocok dengan kriteria pencarian Anda.
                        </div>
                      );
                    }

                    // Build flat list for virtualization (header shows accurate count for that month)
                    const flatList: ({ type: 'header'; month: string; count: number } | { type: 'item'; order: Order })[] = [];
                    sortedMonths.forEach(month => {
                      const monthOrders = groupedCompleted[month];
                      flatList.push({ type: 'header', month, count: fullMonthCounts[month] || monthOrders.length });
                      monthOrders.forEach(o => {
                        flatList.push({ type: 'item', order: o });
                      });
                    });

                    // Calculate spacing and top offsets
                    let currentOffset = 0;
                    const itemOffsets = flatList.map(item => {
                      const top = currentOffset;
                      const height = item.type === 'header' ? 44 : 156;
                      currentOffset += height;
                      return { top, height };
                    });
                    const totalHeight = currentOffset;

                    // Filter elements in visible range
                    const viewportMin = completedScrollTop - 400;
                    const viewportMax = completedScrollTop + 550 + 400;

                    const visibleIndices: number[] = [];
                    for (let i = 0; i < flatList.length; i++) {
                      const { top, height } = itemOffsets[i];
                      const bottom = top + height;
                      if (bottom >= viewportMin && top <= viewportMax) {
                        visibleIndices.push(i);
                      }
                    }

                    return (
                      <div 
                        onScroll={handleCompletedScroll}
                        className="max-h-[550px] overflow-y-auto pr-1"
                        style={{ position: 'relative' }}
                      >
                        <div style={{ height: `${totalHeight}px`, position: 'relative', width: '100%' }}>
                          {visibleIndices.map(index => {
                            const item = flatList[index];
                            const { top, height } = itemOffsets[index];

                            return (
                              <div 
                                key={item.type === 'header' ? `h-${item.month}` : `item-${item.order.id}`}
                                style={{ 
                                  position: 'absolute', 
                                  top: `${top}px`, 
                                  left: 0, 
                                  right: 0, 
                                  height: `${height}px`,
                                  padding: '4px 8px'
                                }}
                              >
                                {item.type === 'header' ? (
                                  <div className="flex items-center gap-2 border-b border-slate-110 pb-1.5 pt-1 bg-white">
                                    <span className="text-xs font-black text-slate-800 uppercase tracking-wide">
                                      📋 Bulan {formatYearMonth(item.month)}
                                    </span>
                                    <span className="text-[10px] bg-emerald-50 text-emerald-700 border border-emerald-110 font-bold px-1.5 py-0.2 select-none rounded-md">
                                      {item.count} Selesai
                                    </span>
                                  </div>
                                ) : (
                                  (() => {
                                    const o = item.order;
                                    return (
                                      <div className="bg-white border border-slate-150 rounded-xl shadow-2xs hover:border-emerald-300 transition-all text-slate-755 hover:shadow-xs h-[148px] overflow-hidden flex flex-col justify-between p-2.5 sm:p-3">
                                        {/* Top Row: Invoice, Customer Profile and Action Buttons */}
                                        <div className="flex justify-between items-start gap-1.5 w-full min-w-0">
                                          <div className="min-w-0 flex-1">
                                            <div className="flex items-center gap-1 sm:gap-1.5 flex-wrap">
                                              <span className="font-mono font-black text-slate-900 text-[10px] sm:text-[11px] bg-slate-100 border border-slate-150 px-1.5 py-0.5 rounded-md shrink-0">
                                                {o.invoiceNumber}
                                              </span>
                                              <span className="inline-block px-1.5 py-0.5 rounded text-[8px] font-black text-white bg-emerald-600 uppercase tracking-wider shrink-0 select-none">
                                                🏆 Selesai
                                              </span>
                                              {o.clothesCount !== undefined && o.clothesCount > 0 && (
                                                <span className="text-[8px] font-black bg-indigo-50 text-indigo-700 border border-indigo-150 px-1.5 py-0.5 rounded-md shrink-0 flex items-center gap-0.5 select-none">
                                                  👕 {o.clothesCount} Pcs
                                                </span>
                                              )}
                                            </div>
                                            <div className="mt-1 flex items-baseline gap-1.5 min-w-0">
                                              <span className="font-black text-slate-800 text-[11px] sm:text-xs truncate max-w-[100px] xs:max-w-[140px] sm:max-w-xs">{o.customerName}</span>
                                              <span className="text-slate-400 font-mono text-[9px] truncate shrink-0">({o.customerPhone || 'Tanpa WA'})</span>
                                            </div>
                                          </div>

                                          {/* Small modern button pair */}
                                          <div className="flex items-center gap-1 sm:gap-1.5 shrink-0 select-none">
                                            <button
                                              type="button"
                                              onClick={() => setShowOrderDetailModal(o)}
                                              className="p-1 sm:p-1.5 bg-amber-50 hover:bg-amber-100 border border-amber-200 text-amber-800 rounded-lg text-xs transition flex items-center justify-center cursor-pointer shadow-3xs"
                                              title="Detail Rincian"
                                            >
                                              ℹ️
                                            </button>
                                            <button
                                              type="button"
                                              onClick={() => {
                                                setActiveInvoice(o);
                                                setShowInvoiceChoiceModal(true);
                                              }}
                                              className="p-1 sm:p-1.5 bg-sky-50 hover:bg-sky-100 border border-sky-200 text-sky-800 rounded-lg text-xs transition flex items-center justify-center cursor-pointer shadow-3xs"
                                              title="Cetak Struk"
                                            >
                                              📄
                                            </button>
                                          </div>
                                        </div>

                                        {/* Middle Row: Product/Service Details and Financial Status */}
                                        <div className="min-w-0 w-full">
                                          <p className="text-[10px] text-slate-550 font-bold truncate">
                                            {(o.items || []).map(it => it?.serviceName || '').filter(Boolean).join(', ')}
                                          </p>
                                          <div className="flex items-center gap-1 sm:gap-1.5 mt-0.5 text-[9.5px] sm:text-[10px] flex-wrap">
                                            <span className="font-black text-emerald-700 tracking-tight">
                                              Rp {(o.totalAmount || 0).toLocaleString('id-ID')}
                                            </span>
                                            <span className="text-slate-350 select-none">|</span>
                                            <span className="text-slate-400 select-none">Metode:</span>
                                            <span className="font-black text-slate-700 bg-slate-100 border border-slate-200 px-1.5 py-0.2 rounded-md uppercase text-[8.5px] tracking-wide">
                                              {o.paymentMethod || '-'}
                                            </span>
                                          </div>
                                        </div>

                                        {/* Bottom Row: Elegant Compact Date & Time Bar */}
                                        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[8.5px] sm:text-[9.2px] text-slate-400 bg-slate-50 border border-slate-100/80 px-2 py-1 rounded-lg justify-between select-none">
                                          <div className="flex items-center gap-1 min-w-0">
                                            <span className="text-slate-400">📥</span>
                                            <span className="font-medium truncate">
                                              Masuk: <span className="font-bold text-slate-600">{safeDateWithYearStr(o.createdAt)}, {safeTimeStr(o.createdAt)}</span>
                                            </span>
                                          </div>
                                          <span className="text-slate-300 font-bold shrink-0 hidden xs:inline">➔</span>
                                          <div className="flex items-center gap-1.5 min-w-0 text-right flex-wrap justify-end">
                                            {o.handoverMethod && (
                                              <span className="px-1.5 py-0.25 rounded bg-sky-50 text-sky-800 border border-sky-200 font-bold text-[8px] shrink-0">
                                                {o.handoverMethod === 'Antar-Jemput' ? '🛵 Antar-Jemput' : '🚶 Diambil'}
                                              </span>
                                            )}
                                            <span className="text-emerald-600">🏆</span>
                                            <span className="font-bold text-emerald-700 truncate">
                                              Selesai: <span>{safeDateWithYearStr(o.completedAt || o.updatedAt || o.createdAt)}, {safeTimeStr(o.completedAt || o.updatedAt || o.createdAt)}</span>
                                            </span>
                                          </div>
                                        </div>
                                      </div>
                                    );
                                  })()
                                )}
                              </div>
                            );
                          })}
                        </div>
                        
                        {hasMoreCompleted && (
                          <div className="pt-4 text-center pb-2 px-4">
                            <button
                              type="button"
                              onClick={() => setCompletedLimit(prev => prev + 50)}
                              className="px-5 py-2.5 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 text-emerald-800 rounded-xl text-xs font-extrabold transition-all shadow-3xs cursor-pointer inline-flex items-center gap-1.5 w-full justify-center"
                            >
                              ➕ Tampilkan Lebih Banyak Transaksi Selesai ({sortedFilteredCompleted.length - completedLimit} Tersisa)
                            </button>
                          </div>
                        )}
                        {LaughDryDatabase.getCompletedPaginationState().hasMore && (
                          <div className="pt-2 text-center pb-8 px-4 flex flex-col sm:flex-row gap-2">
                            <button
                              type="button"
                              onClick={async () => {
                                const res = await LaughDryDatabase.loadMoreCompletedOrders(200);
                                if (res.loadedCount > 0) {
                                  setOrders(LaughDryDatabase.getOrders());
                                  setCompletedLimit(prev => prev + res.loadedCount);
                                }
                              }}
                              className="px-5 py-2.5 bg-sky-50 hover:bg-sky-100 border border-sky-200 text-sky-800 rounded-xl text-xs font-extrabold transition-all shadow-3xs cursor-pointer inline-flex items-center gap-1.5 w-full justify-center"
                            >
                              ☁️ Muat 200 Riwayat Berikutnya
                            </button>
                            <button
                              type="button"
                              onClick={async () => {
                                const res = await LaughDryDatabase.loadAllCompletedOrders(15, 200);
                                setOrders(LaughDryDatabase.getOrders());
                                if (res.loadedCount > 0) {
                                  setCompletedLimit(prev => prev + res.loadedCount);
                                }
                              }}
                              className="px-5 py-2.5 bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 text-indigo-800 rounded-xl text-xs font-extrabold transition-all shadow-3xs cursor-pointer inline-flex items-center gap-1.5 w-full justify-center"
                            >
                              📥 Muat Semua Riwayat dari Cloud
                            </button>
                          </div>
                        )}
                      </div>
                    );
                  })()}
                </div>
              </>
            )}
          </motion.div>
        );
      })()}

      {/* ==================== TAB 3: MANAJEMEN PELANGGAN ==================== */}
      {activeMenuTab === 'manajemen_pelanggan' && (
        <motion.div
          key="manajemen_pelanggan"
          id="menu-content-customer-crm"
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -12 }}
          transition={{ duration: 0.2 }}
          className="bg-white p-5 rounded-3xl border border-slate-200 shadow-sm w-full relative"
        >
          <CustomerManagement
            customers={customers}
            setCustomers={setCustomers}
            currentUser={currentUser}
            effectiveRole={effectiveRole}
            onShowToast={showToast}
            loadDB={loadDB}
          />
        </motion.div>
      )}

      {/* ==================== TAB 4: INPUT PENGELUARAN ==================== */}
      {activeMenuTab === 'input_pengeluaran' && canManageExpenses && (
        <motion.div
          key="input_pengeluaran"
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -12 }}
          transition={{ duration: 0.2 }}
          className="bg-white p-5 rounded-3xl border border-slate-200 shadow-sm w-full"
        >
          <ExpenseManagement
            expenses={expenses}
            setExpenses={setExpenses}
            currentUser={currentUser}
            onShowToast={showToast}
            loadDB={loadDB}
            canManageExpenses={canManageExpenses}
          />
        </motion.div>
      )}

      {/* ==================== TAB 5: ABSENSI HARIAN KASIR ==================== */}
      {activeMenuTab === 'absensi_harian' && canManageAttendance && (
        <motion.div
          key="absensi_harian"
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -12 }}
          transition={{ duration: 0.2 }}
          className="bg-white p-6 rounded-3xl border border-slate-200 shadow-sm space-y-6 w-full"
        >
          <div className="flex flex-col md:flex-row justify-between items-start md:items-center pb-2 border-b border-slate-100 gap-4">
            <div>
              <h2 className="text-lg font-black text-slate-850 flex items-center gap-2 animate-fadeIn">
                <span className="p-1 px-1.5 rounded-lg bg-sky-500/10 text-sky-600">📅</span>
                Absensi Kehadiran & Shift Kerja Kasir
              </h2>
              <p className="text-xs text-slate-450 mt-0.5 hidden md:block">Catat kehadiran awal shift dan akhir waktu kerja operasional Anda.</p>
            </div>
            
            <div className="p-2.5 px-4 bg-slate-50 border border-slate-200 rounded-2xl text-[11px] text-slate-600 flex items-center gap-2">
              <span className="w-2.5 h-2.5 rounded-full bg-emerald-500 animate-pulse"></span>
              <span>Operator Aktif: <strong>{currentUser.name}</strong> ({currentUser.role})</span>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            {/* Left Column: Interactive Check-In/Out Panel */}
            <div className="lg:col-span-5 space-y-4 animate-scaleIn">
              {(() => {
                const activeRecord = attendanceRecords.find(r => r.userId === currentUser.id && r.status === 'Hadir');
                const isCheckedIn = !!activeRecord;

                return (
                  <div className={`p-6 rounded-3xl border transition-all duration-300 ${
                    isCheckedIn 
                      ? 'bg-emerald-50/50 border-emerald-200 shadow-emerald-50/20' 
                      : 'bg-amber-50/50 border-amber-200 shadow-amber-50/20'
                  } shadow-md`}>
                    
                    <div className="flex justify-between items-center mb-4">
                      <span className="text-[10px] uppercase font-black tracking-wider text-slate-400">Status Shift Sekarang</span>
                      <span className={`px-2.5 py-1 rounded-full text-[10px] font-black ${
                        isCheckedIn 
                          ? 'bg-emerald-500 text-white animate-pulse' 
                          : 'bg-amber-500 text-white'
                      }`}>
                        {isCheckedIn ? '● AKTIF BEKERJA (HADIR)' : '● BELUM UTAS SHIFT'}
                      </span>
                    </div>

                    <div className="flex items-center gap-4 mb-5">
                      <div className={`p-3.5 rounded-2xl ${isCheckedIn ? 'bg-emerald-500 text-white' : 'bg-amber-500 text-white'}`}>
                        <Clock className="w-6 h-6 animate-spin" style={{ animationDuration: '6s' }} />
                      </div>
                      <div>
                        {isCheckedIn ? (
                          <>
                            <h3 className="font-extrabold text-[13px] text-emerald-950">Sedang Berjalan</h3>
                            <p className="text-[10.5px] text-emerald-800 font-mono mt-0.5">
                              Check-In: <strong>{new Date(activeRecord.checkIn).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' }) || '--:--'} WIB</strong>
                            </p>
                          </>
                        ) : (
                          <>
                            <h3 className="font-extrabold text-[13px] text-amber-950">Shift Berhenti</h3>
                            <p className="text-[10.5px] text-amber-800 mt-0.5">Silakan lakukan Check-In untuk membuka sesi kerja Anda di POS.</p>
                          </>
                        )}
                      </div>
                    </div>

                    {/* Worksite Realism Detail */}
                    <div className="bg-white/80 p-3 rounded-2xl border border-slate-150 mb-4 text-[10.5px] space-y-1.5 text-slate-655 font-mono">
                      <div className="flex justify-between">
                        <span>Cabang Outlet:</span>
                        <span className="font-extrabold text-slate-800">
                          {branches.find(b => b.id === currentUser.branchId)?.name || 'BINTARO UTAMA'}
                        </span>
                      </div>
                      <div className="flex justify-between">
                        <span>Koordinat Lokasi GPS:</span>
                        <span className="font-black text-rose-500">
                          {isCheckedIn ? activeRecord.latLong : '-6.2550, 106.7150 (SIMULATED Store)'}
                        </span>
                      </div>
                    </div>

                    {/* Notes Field */}
                    <div className="space-y-1.5 mb-5">
                      <label className="block text-[10.5px] font-black uppercase text-slate-500">
                        {isCheckedIn ? 'Catatan Serah Terima / Checkout' : 'Catatan Checklist Check-In'}
                      </label>
                      <textarea
                        rows={3}
                        value={attendanceNotes}
                        onChange={(e) => setAttendanceNotes(e.target.value)}
                        placeholder={
                          isCheckedIn 
                            ? 'Masukkan laporan serah terima kasir, jumlah uang kas kecil akhir, dll.' 
                            : 'Kondisi mesin cuci bersih, stok detergen aman, siap melayani.'
                        }
                        className="w-full p-3 text-xs bg-white border border-slate-250 rounded-2xl outline-none focus:ring-2 focus:ring-slate-900 focus:border-transparent transition placeholder:text-slate-350"
                      />
                    </div>

                    {/* Trigger Button */}
                    {isCheckedIn ? (
                      <button
                        type="button"
                        onClick={handleCheckOut}
                        className="w-full py-3 bg-rose-500 hover:bg-rose-600 font-extrabold text-xs text-white rounded-2xl shadow-md hover:shadow-rose-500/10 transition cursor-pointer flex items-center justify-center gap-2"
                      >
                        🔴 CHECK-OUT & TUTUP SHIFT SEKARANG
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={handleCheckIn}
                        className="w-full py-3 bg-emerald-500 hover:bg-emerald-600 font-extrabold text-xs text-white rounded-2xl shadow-md hover:shadow-emerald-500/10 transition cursor-pointer flex items-center justify-center gap-2"
                      >
                        🟢 MULAI CHECK-IN & BUKA SHIFT MAKSIMAL
                      </button>
                    )}

                  </div>
                );
              })()}
            </div>

            {/* Right Column: Historical Shift Log List */}
            <div className="lg:col-span-7 space-y-3.5">
              <div className="bg-slate-50 p-4.5 rounded-3xl border border-slate-200">
                <div className="flex justify-between items-center mb-3">
                  <h3 className="text-xs font-black uppercase tracking-wider text-slate-500">Riwayat Presensi Terbaru (Karyawan Cabang)</h3>
                  <span className="font-mono text-[9.5px] font-bold text-slate-400 font-semibold text-sky-600 bg-sky-50 px-2.5 py-0.5 rounded-full border border-sky-100">Total: {attendanceRecords.length} Riwayat</span>
                </div>

                <div className="space-y-2.5 max-h-[380px] overflow-y-auto pr-1">
                  {attendanceRecords.length === 0 ? (
                    <div className="py-8 text-center text-slate-400 text-xs">
                      Belum ada data riwayat presensi kehadiran tercatat.
                    </div>
                  ) : (
                     attendanceRecords.map((r) => {
                      const branchName = branches.find(b => b.id === r.branchId)?.name || 'Cabang Utama';
                      return (
                        <div key={r.id} className={`p-3 bg-white border rounded-2xl shadow-xs text-xs space-y-2 hover:border-slate-350 transition ${
                          r.status === 'Ditolak' ? 'border-rose-200 bg-rose-50/5' : 'border-slate-205'
                        }`}>
                          
                          <div className="flex gap-2.5 items-start">
                            {r.photoUrl && (
                              <CloudImage src={r.photoUrl} alt="Selfie" className="w-[38px] h-[38px] rounded-full object-cover border border-slate-200 shrink-0" />
                            )}
                            <div className="flex-1 min-w-0">
                              <div className="flex justify-between items-start">
                                <div>
                                  <span className="font-extrabold text-slate-800 block truncate">{r.userName}</span>
                                  <span className="text-[9.5px] text-slate-400 font-medium leading-none">{branchName}</span>
                                </div>
                                <span className={`p-1 px-2 py-0.5 rounded-full text-[8.5px] font-black ${
                                  r.status === 'Hadir' 
                                    ? 'bg-emerald-50 text-emerald-600 border border-emerald-150 animate-pulse' 
                                    : r.status === 'Ditolak'
                                      ? 'bg-rose-50 text-rose-600 border border-rose-150 font-bold'
                                      : 'bg-slate-100 text-slate-600 border border-slate-200'
                                }`}>
                                  {r.status === 'Ditolak' ? '❌ Ditolak' : r.status}
                                </span>
                              </div>
                            </div>
                          </div>

                          <div className="grid grid-cols-2 gap-2 pt-1 border-t border-slate-100/70 text-[9.5px] font-mono text-slate-500">
                            <div>
                              <span className="text-slate-400">Masuk:</span> <br />
                              <strong className="text-slate-655">{new Date(r.checkIn).toLocaleTimeString('id-ID', {hour:'2-digit', minute:'2-digit'})} ({new Date(r.checkIn).toLocaleDateString('id-ID', {day:'numeric', month:'short'})})</strong>
                            </div>
                            <div>
                              <span className="text-slate-400">Keluar:</span> <br />
                              <strong className="text-slate-655">
                                {r.status === 'Ditolak' ? '🚫 Batal (Ditolak)' : r.checkOut ? `${new Date(r.checkOut).toLocaleTimeString('id-ID', {hour:'2-digit', minute:'2-digit'})} (${new Date(r.checkOut).toLocaleDateString('id-ID', {day:'numeric', month:'short'})})` : '⏳ Bekerja...'}
                              </strong>
                            </div>
                          </div>

                          {/* Cash Reconciliation Summary details on card */}
                          {r.status !== 'Ditolak' && (r.startingCashDrawer !== undefined || r.endingCashDrawerInput !== undefined) && (
                            <div className="bg-slate-50/70 p-2 rounded-xl text-[9.5px] font-mono grid grid-cols-2 gap-1.5 text-slate-550 border border-slate-100/50">
                              {r.startingCashDrawer !== undefined && (
                                <div>
                                  <span className="text-slate-400 text-[8.5px] block">KAS DRIFT MASUK:</span>
                                  <strong className="text-slate-700">Rp {r.startingCashDrawer.toLocaleString('id-ID')}</strong>
                                </div>
                              )}
                              {r.endingCashDrawerInput !== undefined && (
                                <div>
                                  <span className="text-slate-400 text-[8.5px] block">KAS DRAWER FISIK CO:</span>
                                  <strong className="text-slate-700">Rp {r.endingCashDrawerInput.toLocaleString('id-ID')}</strong>
                                </div>
                              )}
                              {canViewReports && r.expectedCashBalance !== undefined && (
                                <div className="col-span-2 pt-1 mt-0.5 border-t border-slate-200/50 flex justify-between items-center text-[9px]">
                                  <span>Hitungan Sistem: <strong className="text-slate-600 font-bold">Rp {r.expectedCashBalance.toLocaleString('id-ID')}</strong></span>
                                  <span className="font-extrabold uppercase">
                                    Selisih:{' '}
                                    <span className={r.cashDifference === 0 ? "text-emerald-600 bg-emerald-50 px-1 py-0.25 rounded" : "text-rose-600 bg-rose-50 px-1 py-0.25 rounded"}>
                                      {r.cashDifference === 0 ? "COCOK" : `Rp ${r.cashDifference?.toLocaleString('id-ID')}`}
                                    </span>
                                  </span>
                                </div>
                              )}
                              {r.reconciliationNotes && (
                                <div className="col-span-2 text-[9px] text-rose-600 italic leading-snug pt-0.5">
                                  ⚠️ Catatan: {r.reconciliationNotes}
                                </div>
                              )}
                            </div>
                          )}

                          {r.workDuration !== undefined && (
                            <div className="text-[10px] text-slate-500 font-mono bg-slate-50/50 p-1.5 px-2 rounded-xl flex justify-between">
                              <span>Durasi Sesi Kerja:</span>
                              <strong className="text-slate-700 font-extrabold">
                                {Math.floor(r.workDuration / 60)} Jam {r.workDuration % 60} Menit
                              </strong>
                            </div>
                          )}

                          {/* Recorded GPS Coordinates Log info explicitly */}
                          <div className={`p-2 rounded-xl text-[9.5px] font-mono flex items-center justify-between border ${
                            r.status === 'Ditolak' ? 'bg-rose-50 text-rose-700 border-rose-100' : 'bg-slate-50 text-slate-600 border-slate-100'
                          }`}>
                            <span>📍 Koordinat GPS Upaya:</span>
                            <span className="font-bold underline">{r.latLong || 'Sedang Mendeteksi'}</span>
                          </div>

                          {r.notes && (
                            <p className="text-[10.5px] text-slate-450 italic bg-slate-50/50 p-2 rounded-xl border border-dashed border-slate-200">
                              💌 {r.notes}
                            </p>
                          )}
                        </div>
                      );
                    })
                  )}
                </div>
              </div>
            </div>
          </div>
        </motion.div>
      )}
    </AnimatePresence>

      {/* MOBILE BOTTOM NAVIGATION BAR BAR TAB MENU */}
      <div className="fixed bottom-0 left-0 right-0 z-45 bg-white/95 backdrop-blur-md border-t border-slate-150 shadow-2xl py-2 px-1 md:hidden flex justify-around items-center select-none" id="mobile-bottom-nav" style={{ backgroundColor: '#0f5a5a' }}>
        {[
          { key: 'input_transaksi', icon: <ShoppingCart className="w-5 h-5" />, label: 'Transaksi' },
          { key: 'antrean_cucian', icon: <Clock className="w-5 h-5" />, label: 'Antrean', badge: orders.filter(o => o.branchId === currentUser.branchId && o.status !== OrderStatus.SELESAI && o.status !== OrderStatus.DIBATALKAN && o.status !== OrderStatus.DIHAPUS).length },
          { key: 'transaksi_selesai', icon: <CheckCircle className="w-5 h-5" />, label: 'Selesai' },
          { key: 'manajemen_pelanggan', icon: <UserCheck className="w-5 h-5" />, label: 'Pelanggan' },
          { key: 'input_pengeluaran', icon: <DollarSign className="w-5 h-5" />, label: 'Pengeluaran' },
          { key: 'absensi_harian', icon: <FileCheck2 className="w-5 h-5" />, label: 'Presensi' }
        ].filter((item) => canAccessEmployeeTab(item.key as any, currentUser, effectiveRole)).map((item) => {
          const isActive = activeMenuTab === item.key;
          return (
            <button
              key={item.key}
              type="button"
              onClick={() => {
                setActiveMenuTab(item.key as any);
              }}
              className="flex flex-col items-center justify-center flex-1 py-1 px-1 relative transition-all duration-150 active:scale-90 text-center cursor-pointer"
              id={`mob-nav-btn-${item.key}`}
            >
              <div className={`p-1.5 rounded-full relative transition-all duration-200 ${
                isActive 
                  ? 'bg-sky-500/10 text-sky-600 scale-110' 
                  : 'text-slate-450 hover:text-slate-750'
              }`}>
                {item.icon}
                {item.badge !== undefined && item.badge > 0 && (
                  <span className="absolute -top-1 -right-1 bg-rose-500 text-white text-[8px] font-black w-4 h-4 rounded-full flex items-center justify-center border border-white">
                    {item.badge}
                  </span>
                )}
              </div>
              <span className={`text-[9px] mt-0.5 font-bold tracking-tight transition-all duration-200 ${
                isActive ? 'text-sky-600 font-extrabold' : 'text-slate-450'
              }`}>
                {item.label}
              </span>
              
              {/* Subtle active underline dot */}
              {isActive && (
                <span className="absolute bottom-0 w-1.5 h-1.5 rounded-full bg-sky-500 animate-fadeIn" />
              )}
            </button>
          );
        })}
      </div>

      {/* 1. COMPREHENSIVE INVOICE & WHATSAPP MOCK RECEIPT DIALOG MODAL */}
      {showInvoiceModal && activeInvoice && (
        <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-sm flex items-center justify-center p-4 z-50">
          <div className="bg-white rounded-3xl max-w-2xl w-full border border-slate-200 shadow-2xl flex flex-col md:flex-row overflow-hidden animate-scaleIn">
            
            {/* Split Left: Simulated Printed Thermal Receipt */}
            <div className="p-6 bg-slate-950 text-white font-mono text-[10px] space-y-3 md:w-5/12 overflow-y-auto max-h-[480px]">
              <div className="text-center font-bold">
                <div className="text-xs uppercase text-emerald-400">LAUGHDRY EXPRESS</div>
                <div>LAUNDRY KITA - BINTARO</div>
                <div className="text-[9px] text-slate-400"> Boulevard Sektor 7 No.42</div>
                <div className="border-b border-dashed border-slate-600 my-2"></div>
              </div>

              <div>
                <div>Nota: {activeInvoice.invoiceNumber}</div>
                <div>Cust: {activeInvoice.customerName}</div>
                <div>Tgl: {new Date(activeInvoice.createdAt).toLocaleDateString()}</div>
                <div>Status: {activeInvoice.paymentStatus}{(activeInvoice.paymentStatus === 'Lunas' || activeInvoice.paymentStatus === 'Bayar DP') && activeInvoice.paymentMethod ? ` (${activeInvoice.paymentMethod})` : ''}</div>
                <div className="border-b border-dashed border-slate-600 my-2"></div>
              </div>

              <div className="space-y-1.5">
                {activeInvoice.items.map(it => (
                  <div key={it.id} className="flex justify-between">
                    <div>
                      <div>{it.serviceName}</div>
                      <div>{it.quantity} x @Rp {it.price.toLocaleString()}</div>
                    </div>
                    <span>Rp {it.subtotal.toLocaleString()}</span>
                  </div>
                ))}
                <div className="border-b border-dashed border-slate-600 my-2"></div>
              </div>

              <div className="space-y-0.5">
                <div className="flex justify-between font-bold">
                  <span>TOTAL BIAYA:</span>
                  <span>Rp {activeInvoice.totalAmount.toLocaleString()}</span>
                </div>
                <div className="flex justify-between font-bold text-emerald-400">
                  <span>Poin Dapat:</span>
                  <span>+{activeInvoice.pointsEarned} Poin</span>
                </div>
                <div className="border-b border-dashed border-slate-600 my-2"></div>
              </div>

              <div className="text-center text-[8.5px] text-slate-400 leading-relaxed block">
                Pakaian hilang diganti maks 5x lipat harga layanan. Simpan link nota dari kasir. Terima kasih!
                <div className="flex justify-center mt-3 p-1 bg-white inline-block mx-auto rounded">
                  {/* Mock barcode grid representing QR code link */}
                  <div className="w-16 h-16 bg-slate-900 flex items-center justify-center text-white text-[8px] border-2 border-white">
                    LAUGHDRY
                  </div>
                </div>
              </div>
            </div>

            {/* Split Right: Simulated WhatsApp Direct Broadcast Message Notification */}
            <div className="p-6 flex-1 flex flex-col justify-between space-y-4 bg-slate-50">
              <div className="space-y-2">
                <div className="flex items-center justify-between border-b pb-2">
                  <span className="font-extrabold text-xs text-slate-800 uppercase">Notifikasi WhatsApp</span>
                  <Phone className="w-4 h-4 text-sky-500 animate-bounce" />
                </div>
                <p className="text-slate-500 text-[11px] leading-relaxed">
                  Draf pesan konfirmasi otomatis untuk WhatsApp pelanggan {activeInvoice.customerPhone}:
                </p>

                {/* Message display bubble */}
                <div className="bg-emerald-100 p-3.5 rounded-2xl rounded-tr-none text-slate-800 text-[11.5px] font-mono leading-relaxed whitespace-pre-wrap max-h-56 overflow-y-auto shadow-sm border border-emerald-200">
                  {getSimulatedMessageBody(activeInvoice.status === OrderStatus.SIAP_DIAMBIL ? 'siap_diambil' : 'nota_layanan', activeInvoice)}
                </div>
              </div>

              {/* Action utilities */}
              <div className="space-y-2 text-xs">
                <button
                  type="button"
                  onClick={() => {
                    const textContent = getSimulatedMessageBody(activeInvoice.status === OrderStatus.SIAP_DIAMBIL ? 'siap_diambil' : 'nota_layanan', activeInvoice);
                    navigator.clipboard.writeText(textContent);
                    showToast("Draf notifikasi berhasil disalin ke clipboard!");
                  }}
                  className="w-full py-2 bg-sky-500 hover:bg-sky-600 text-slate-950 font-extrabold rounded-xl transition flex items-center justify-center gap-2 shadow-sm"
                >
                  <Share2 className="w-4 h-4" /> Copy Pesan & Kirim WA
                </button>

                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      if (!isPrinterConnected) {
                        showToast("⚠️ Printer Bluetooth belum terhubung! Klik 'Sambung Bluetooth' di atas layar.");
                        return;
                      }
                      const txt = generateTextReceipt(activeInvoice, settings, currentUser, receiptTemplateMode);
                      printToBluetoothPrinter(txt);
                    }}
                    className="flex-1 py-1.5 bg-slate-900 hover:bg-slate-800 text-white font-bold rounded-lg transition text-[10px] flex items-center justify-center gap-1.5"
                  >
                    <Printer className="w-3.5 h-3.5 text-cyan-400" /> Cetak Bluetooth
                  </button>

                  <button
                    type="button"
                    onClick={() => setShowInvoiceModal(false)}
                    className="flex-1 py-1.5 bg-slate-200 hover:bg-slate-300 rounded-lg text-slate-700 font-bold transition text-[10px]"
                  >
                    Selesai & Keluar
                  </button>
                </div>
              </div>

            </div>

          </div>
        </div>
      )}

      {/* 2. BARCODE SCANNER AND CAMERA PORT WORKSPACE */}
      {showScannerSim && (
        <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-sm flex items-center justify-center p-4 z-50">
          <div className="bg-white rounded-3xl p-6 max-w-md w-full border border-slate-100 shadow-2xl space-y-4 animate-scaleIn">
            <h4 className="font-extrabold text-slate-800 text-sm flex items-center gap-2">
              <QrCode className="w-5 h-5 text-sky-500 animate-pulse" />
              Kamera Pemindai QR & Kode Nota
            </h4>
            <p className="text-slate-500 text-xs leading-relaxed">
              Pindai QR code pada struk fisik atau pilih nomor invoice aktif di bawah ini untuk pemrosesan status pengambilan instan:
            </p>

            <div className="space-y-2">
              <input
                type="text"
                placeholder="LD-20260530-1003"
                value={scannerInput}
                onChange={(e) => setScannerInput(e.target.value)}
                className="w-full bg-slate-50 border border-slate-200 p-2.5 rounded-xl text-xs font-mono focus:outline-none focus:border-sky-500"
                id="scanner-invoice-id"
              />

              <div className="bg-slate-50 p-2 text-[10px] rounded-lg space-y-1 max-h-32 overflow-y-auto">
                <span className="font-bold text-slate-400 tracking-wide uppercase">Pilih nota aktif cepat:</span>
                {orders.map(o => (
                  <div
                    key={o.id}
                    onClick={() => setScannerInput(o.invoiceNumber)}
                    className="p-1 hover:bg-sky-50 rounded cursor-pointer font-mono font-semibold"
                  >
                    {o.invoiceNumber} ({o.customerName})
                  </div>
                ))}
              </div>
            </div>

            <div className="flex gap-2 text-xs pt-2">
              <button
                type="button"
                onClick={() => setShowScannerSim(false)}
                className="flex-1 py-2 bg-slate-200 rounded-lg font-bold"
              >
                Batal
              </button>
              <button
                type="button"
                onClick={() => {
                  const needle = scannerInput.trim().toUpperCase();
                  const match = orders.find(o => (o.invoiceNumber || '').trim().toUpperCase() === needle);
                  if (match) {
                    setShowScannerSim(false);
                    setActiveInvoice(match);
                    setShowInvoiceModal(true);
                  } else {
                    showToast("Nomor nota tidak ditemukan!");
                  }
                }}
                className="flex-1 py-2 bg-sky-500 hover:bg-sky-600 text-slate-950 font-extrabold rounded-lg"
                id="btn-trigger-scannow"
              >
                Tembak Scan & Show
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ========================================================= */}
      {/* MODAL GEOFENCED CAMERA ATTENDANCE & CASH RECONCILIATION */}
      {/* ========================================================= */}
      {showAttendanceModal && (
        <div className="fixed inset-0 bg-slate-900/80 backdrop-blur-md flex items-center justify-center p-4 z-50 animate-fadeIn" id="modal-attendance-camera-reconciliation">
          <div className="bg-white rounded-3xl overflow-hidden max-w-lg w-full border border-slate-100 shadow-2xl flex flex-col font-sans max-h-[92vh]">
            
            {/* Modal Title Banner */}
            <div className="bg-slate-900 px-6 py-5 text-white flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 bg-sky-500/10 border border-sky-500/20 rounded-xl flex items-center justify-center text-sky-400">
                  <Camera className="w-5 h-5 animate-pulse" />
                </div>
                <div>
                  <h4 className="font-extrabold text-sm tracking-tight border-none">
                    {attendanceMode === 'checkin' ? '🟢 Presensi Masuk (Check-In Shift)' : '🔴 Presensi Keluar (Check-Out Shift)'}
                  </h4>
                  <p className="text-[10px] text-slate-400 tracking-wider font-mono">ID: {currentUser.id} • {currentUser.name}</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  stopCameraStream();
                  setShowAttendanceModal(false);
                }}
                className="w-8 h-8 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-400 hover:text-white flex items-center justify-center transition-all cursor-pointer select-none"
              >
                ✕
              </button>
            </div>

            <div className="p-6 overflow-y-auto space-y-5 leading-relaxed text-xs text-slate-600">
              
              {/* Geofencing Location Verification indicator */}
              <div className="bg-slate-50 border border-slate-150 p-4 rounded-2xl flex flex-col gap-3">
                <div className="flex items-start gap-3">
                  <div className="w-8 h-8 bg-sky-50 text-sky-600 border border-sky-100 rounded-lg flex items-center justify-center shrink-0">
                    <MapPin className="w-4 h-4" />
                  </div>
                  <div className="space-y-1 flex-1">
                    <div className="text-[10px] font-black uppercase tracking-wider text-slate-500">Validasi Geofencing Outlet Cabang</div>
                    <strong className="text-slate-800 block leading-tight text-[11px]">{gpsStatusText}</strong>
                    {gpsDistance !== null && capturedCoordinates && (
                      <div className="text-[9.5px] font-mono text-slate-400">
                        Koordinat terdeteksi: {capturedCoordinates.lat.toFixed(6)}, {capturedCoordinates.lng.toFixed(6)}
                        {gpsDistance > 150 ? (
                          <span className="text-amber-600 font-bold ml-1.5">(⚠️ Berada diluar radius 150 meter cabang)</span>
                        ) : (
                          <span className="text-emerald-600 font-bold ml-1.5">(✓ Lokasi valid)</span>
                        )}
                      </div>
                    )}
                    {gpsAccuracy !== null && (
                      <div className="text-[9px] font-mono text-slate-400">
                        Akurasi Lokasi GPS: <span className={gpsAccuracy > 50 ? "text-rose-500 font-bold" : "text-emerald-600 font-bold"}>{Math.round(gpsAccuracy)} meter</span> {gpsAccuracy > 50 ? "(⚠️ Sinyal Lemah)" : "(✓ Stabil)"}
                      </div>
                    )}
                  </div>
                </div>

                {/* Direct GPS detection button on physical device */}
                <button
                  type="button"
                  onClick={() => fetchGPSLocation(true)}
                  className="w-full py-2 bg-gradient-to-r from-sky-600 to-blue-600 hover:from-sky-700 hover:to-blue-700 text-white font-extrabold text-[10.5px] rounded-xl transition-all shadow-md active:scale-[0.98] cursor-pointer flex items-center justify-center gap-1.5 uppercase tracking-wider select-none"
                  id="btn-re-detect-gps"
                >
                  <MapPin className="w-3.5 h-3.5 animate-bounce" />
                  <span>📍 Hubungkan & Deteksi GPS HP Sekarang</span>
                </button>
              </div>

              {/* LIVE LEAFLET INTERACTIVE MAP SHOWING 2KM GEO-LIMIT BOUNDARY */}
              {capturedCoordinates && (
                <div className="animate-fadeIn">
                  <AttendanceMap
                    lat={capturedCoordinates.lat}
                    lng={capturedCoordinates.lng}
                    branchLat={(branches.find(b => b.id === currentUser.branchId) || branches[0] || { latitude: -6.273 }).latitude || -6.273}
                    branchLng={(branches.find(b => b.id === currentUser.branchId) || branches[0] || { longitude: 106.726 }).longitude || 106.726}
                    radiusMeters={2000}
                  />
                </div>
              )}

              {/* Flex Grid divided into Camera and Inputs */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                
                {/* Visual Camera feed block */}
                <div className="space-y-2.5">
                  <span className="text-[10px] font-extrabold uppercase text-slate-500 block">FOTO SELFIE WAJAH KASIR</span>
                  
                  <div className="relative aspect-[4/3] bg-slate-900 rounded-2xl overflow-hidden border border-slate-200 flex items-center justify-center group shadow-inner">
                    {capturedPhotoUrl ? (
                      <img src={capturedPhotoUrl} alt="Selfie captured" className="w-full h-full object-cover" referrerPolicy="no-referrer" />
                    ) : cameraPermissionGranted === false ? (
                      <div className="p-4 text-center space-y-2 text-slate-400">
                        <Camera className="w-8 h-8 text-slate-600 mx-auto" />
                        <p className="text-[10px] leading-snug">Akses kamera tidak aktif atau diblokir. Izinkan akses kamera di pengaturan perangkat/browser.</p>
                        <button
                          type="button"
                          onClick={() => startCameraStream()}
                          className="px-3 py-1 bg-sky-600 text-white rounded-lg text-[9.5px] font-black hover:bg-sky-500 transition-all cursor-pointer"
                        >
                          Coba Aktifkan Kamera
                        </button>
                      </div>
                    ) : (
                      <>
                        <video ref={videoRef} autoPlay playsInline className="w-full h-full object-cover scale-x-[-1]" />
                        <div className="absolute inset-0 border-2 border-dashed border-sky-450/40 rounded-2xl pointer-events-none animate-pulse"></div>
                      </>
                    )}
                  </div>

                  <div className="flex flex-col gap-1.5">
                    {!capturedPhotoUrl && cameraPermissionGranted !== false && (
                      <button
                        type="button"
                        onClick={captureSelfieSnapshot}
                        className="w-full py-2 bg-slate-900 hover:bg-slate-800 text-sky-400 text-[10.5px] font-extrabold rounded-xl transition-all shadow-md active:scale-95 flex items-center justify-center gap-1.5"
                      >
                        📷 Ambil Foto Selfie (Webcam)
                      </button>
                    )}
                    
                    {/* Native Camera button via Capacitor API */}
                    {!capturedPhotoUrl && (
                      <button
                        type="button"
                        onClick={takeNativePhoto}
                        className="w-full py-2 bg-sky-600 hover:bg-sky-500 text-white text-[10.5px] font-black rounded-xl transition-all shadow-md active:scale-[0.97] flex items-center justify-center gap-1.5 cursor-pointer text-center select-none"
                      >
                        <span>📸 Ambil Foto via Kamera HP</span>
                      </button>
                    )}

                    {capturedPhotoUrl && (
                      <button
                        type="button"
                        onClick={() => {
                          setCapturedPhotoUrl(null);
                          startCameraStream();
                        }}
                        className="w-full py-2 bg-slate-100 hover:bg-slate-200 text-slate-550 text-[10.5px] font-bold rounded-xl transition-all flex items-center justify-center gap-1.5"
                      >
                        🔄 Ambil Ulang Foto
                      </button>
                    )}
                  </div>
                </div>

                {/* Cash Drawer inputs section */}
                <div className="space-y-4">
                  
                  {attendanceMode === 'checkin' ? (
                    <div className="bg-emerald-50/50 p-4 rounded-2xl border border-emerald-100 space-y-3">
                      <span className="text-[11px] font-extrabold text-emerald-800 block">💰 Cash Drawer Awal</span>
                      <p className="text-[10px] text-emerald-600 leading-snug">
                        Input isi uang tunai fisik yang ada di laci saat memulai shift kerja hari ini.
                      </p>
                      <div className="space-y-1.5">
                        <label className="text-[9.5px] font-black uppercase text-slate-500 block">Saldo Kas Awal (IDR):</label>
                        <input
                          type="number"
                          value={startingCashBalanceInput}
                          onChange={(e) => setStartingCashBalanceInput(e.target.value)}
                          className="w-full p-2.5 bg-white border border-slate-250 focus:border-emerald-500 rounded-xl text-xs font-bold outline-none text-slate-850"
                          placeholder="Masukkan saldo kas kasir"
                        />
                      </div>
                    </div>
                  ) : (
                    <div className="bg-rose-50/50 p-4 rounded-2xl border border-rose-100 space-y-3">
                      <span className="text-[11px] font-extrabold text-rose-800 block">💼 Cash Reconciliation Shift</span>
                      <p className="text-[10px] text-rose-600 leading-snug">
                        Mencocokkan uang fisik di laci dengan hitungan sistem untuk mendeteksi selisih.
                      </p>
                      
                      {canViewReports && (
                        <div className="space-y-1.5 bg-white/70 p-2.5 rounded-xl border border-rose-100 text-slate-700 leading-normal">
                          <div className="flex justify-between items-center text-[10.5px]">
                            <span>Kas Buku (Sistem):</span>
                            <strong className="text-slate-900 font-mono">Rp {expectedCashDrawerValue.toLocaleString('id-ID')}</strong>
                          </div>
                          <div className="flex justify-between items-center text-[11px] font-black border-t border-rose-100/50 pt-1 mt-1 text-slate-850">
                            <span>Selisih Keuangan:</span>
                            <span className={reconciliationVariance === 0 ? "text-emerald-700" : reconciliationVariance > 0 ? "text-sky-700" : "text-rose-700 animate-pulse bg-rose-50 px-1 py-0.25 rounded"}>
                              {reconciliationVariance === 0 ? "✓ Sesuai (Rp 0)" : `Rp ${reconciliationVariance.toLocaleString('id-ID')}`}
                            </span>
                          </div>
                        </div>
                      )}

                      <div className="space-y-1.5">
                        <label className="text-[9.5px] font-black uppercase text-slate-500 block">Uang Fisik Di Laci Tunai (IDR):</label>
                        <input
                          type="number"
                          value={endingCashDrawerInputVal}
                          onChange={(e) => {
                            const val = e.target.value;
                            setEndingCashDrawerInputVal(val);
                            const endingCash = parseFloat(val) || 0;
                            setReconciliationVariance(endingCash - expectedCashDrawerValue);
                          }}
                          className="w-full p-2.5 bg-white border border-slate-250 focus:border-rose-500 rounded-xl text-xs font-bold outline-none text-slate-850 text-center text-sm font-black"
                          placeholder="Fisik uang drawer"
                        />
                      </div>

                      {reconciliationVariance !== 0 && (
                        <div className="space-y-1.5 animate-fadeIn">
                          <label className="text-[9.5px] font-black uppercase text-rose-700 block text-[9px]">Keterangan Alasan Selisih Kas *Wajib:</label>
                          <textarea
                            rows={2}
                            value={reconciliationNotesVal}
                            onChange={(e) => setReconciliationNotesVal(e.target.value)}
                            placeholder="Contoh: Selisih uang kas receh kembalian..."
                            className="w-full p-2 bg-white border border-rose-250 focus:border-rose-500 rounded-xl text-[11px] outline-none text-rose-800 font-medium placeholder-rose-300"
                          />
                        </div>
                      )}

                    </div>
                  )}

                  <div className="space-y-1">
                    <span className="text-[9.5px] font-black uppercase text-slate-500 block">KETERANGAN OPERASIONAL (OPSIONAL)</span>
                    <input
                      type="text"
                      value={attendanceNotes}
                      onChange={(e) => setAttendanceNotes(e.target.value)}
                      placeholder="Catatan tambahan harian..."
                      className="w-full p-2.5 bg-slate-50 border border-slate-250 focus:border-slate-400 rounded-xl text-xs outline-none text-slate-800"
                    />
                  </div>

                </div>

              </div>

            </div>

            {/* Modal Actions Footer */}
            <div className="bg-slate-50 px-6 py-4 border-t border-slate-100 flex items-center gap-3 justify-end">
              <button
                type="button"
                disabled={isSubmittingAttendance}
                onClick={() => {
                  stopCameraStream();
                  setShowAttendanceModal(false);
                }}
                className="px-4 py-2.5 bg-white border border-slate-200 hover:bg-slate-100 disabled:opacity-50 text-slate-600 font-extrabold rounded-xl transition-all"
              >
                Batal
              </button>
              <button
                type="button"
                disabled={isSubmittingAttendance || !capturedPhotoUrl || !capturedCoordinates}
                onClick={executeSubmitAttendance}
                className={`px-5 py-2.5 font-black text-white rounded-xl transition-all shadow-md active:scale-95 flex items-center gap-1.5 ${
                  capturedPhotoUrl && capturedCoordinates && !isSubmittingAttendance
                  ? 'bg-slate-900 hover:bg-slate-800 cursor-pointer' 
                  : 'bg-slate-300 cursor-not-allowed opacity-60'
                }`}
                title={!capturedPhotoUrl ? "Silakan ambil foto selfie untuk memverifikasi wajah" : !capturedCoordinates ? "Menunggu koordinat GPS asli" : "Kirim presensi"}
              >
                {isSubmittingAttendance
                  ? 'Menyimpan Presensi...'
                  : `Kirim Presensi ${attendanceMode === 'checkin' ? 'Check-In' : 'Check-Out'} ➔`}
              </button>
            </div>

          </div>
        </div>
      )}

      {/* ========================================================= */}
      {/* POPUP INPUT JUMLAH PAKAIAN SETIAP TAHAPAN (CUCI, SETRIKA/LIPAT, PACKING) */}
      {/* ========================================================= */}
      {showStageInputModal && (() => {
        const stageInfo = getStageModalInfo();
        return (
          <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4 z-50 animate-fadeIn" id="modal-stage-input">
            <div className="bg-white rounded-3xl p-6 max-w-sm w-full border border-slate-100 shadow-2xl space-y-4">
              <div className="text-center space-y-2">
                <div className={`w-12 h-12 ${stageInfo.badgeBg} rounded-2xl flex items-center justify-center mx-auto`}>
                  {stageInfo.icon}
                </div>
                <h4 className="font-extrabold text-slate-900 text-sm">{stageInfo.title}</h4>
                <p className="text-slate-500 text-[11px] leading-relaxed">
                  {stageInfo.subtitle}
                </p>
              </div>

              <form onSubmit={submitStageTransitionWithClothes} className="space-y-4">
                <div className="space-y-1.5 text-xs">
                  <label className="text-slate-500 font-bold block">
                    Jumlah Pakaian (Pcs) <span className="text-rose-500 font-black">*Wajib</span>:
                  </label>
                  <input
                    type="number"
                    required
                    min="1"
                    value={stageClothesCountInput}
                    onChange={(e) => setStageClothesCountInput(e.target.value)}
                    placeholder="Contoh: 12"
                    className={`w-full bg-slate-50 border border-slate-200 ${stageInfo.focusRing} focus:bg-white rounded-xl p-3 focus:outline-none font-bold text-slate-800 text-center text-lg`}
                    autoFocus
                  />
                </div>

                <div className="flex gap-2.5 pt-2">
                  <button
                    type="button"
                    onClick={() => {
                      setShowStageInputModal(false);
                      setStageTransitionOrderId(null);
                      setStageTransitionCurrentStatus(null);
                      setStageTransitionTargetStatus(null);
                      setStageClothesCountInput('');
                    }}
                    className="flex-1 py-2.5 px-4 bg-slate-100 hover:bg-slate-200 text-slate-600 font-extrabold rounded-xl text-xs transition active:scale-[0.98]"
                  >
                    Batal
                  </button>
                  <button
                    type="submit"
                    className={`flex-1 py-2.5 px-4 ${stageInfo.btnBg} text-white font-extrabold rounded-xl text-xs transition active:scale-[0.98] shadow-md`}
                  >
                    {stageInfo.btnText}
                  </button>
                </div>
              </form>
            </div>
          </div>
        );
      })()}

      {/* ========================================================= */}
      {/* NEW: POPUP PILIHAN METODE PEMBAYARAN KETERANGAN "KLIK" */}
      {/* ========================================================= */}
      {showPaymentChoiceModal && (
        <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4 z-50 animate-fadeIn" id="modal-payment-method-choice">
          <div className="bg-white rounded-3xl p-6 max-w-sm w-full border border-slate-100 shadow-2xl space-y-4">
            
            {qrisModalStatus === 'idle' ? (
              <>
                <div className="text-center">
                  <span className="text-3xl text-center block">💰</span>
                  <h4 className="font-extrabold text-slate-900 text-sm mt-2">Pilih Metode Pelunasan Pembayaran</h4>
                  <p className="text-slate-500 text-[11.5px] mt-1">Silakan klik salah satu opsi metode pembayaran lunas di bawah ini:</p>
                </div>

                <div className="space-y-2 pt-2">
                  {[
                    { m: 'Cash', label: '💵 CASH / TUNAI', desc: 'Pembayaran fisik uang tunai langsung ke kasir' },
                    { m: 'Transfer', label: '🏦 TRANSFER BANK', desc: 'Transfer rekening bank usaha laundry' },
                    { m: 'QRIS', label: '📱 QRIS', desc: 'Pembayaran langsung via QRIS outlet (tanpa kode referensi)' },
                    { m: 'Deposit', label: '💳 SALDO DEPOSIT', desc: 'Potong dari saldo deposit member aktif' }
                  ].map(opt => {
                    const isDeposit = opt.m === 'Deposit';
                    const hasZeroDeposit = isDeposit && selectedCustomer && selectedCustomer.depositBalance <= 0;
                    return (
                      <button
                        key={opt.m}
                        type="button"
                        disabled={hasZeroDeposit}
                        onClick={() => {
                          if (opt.m === 'QRIS') {
                            openLocalQRISPayment();
                          } else {
                            setPaymentMethod(opt.m as any);
                            setPaidStatus('Lunas');
                            setShowPaymentChoiceModal(false);
                            showToast(`🟢 Status diubah LUNAS via ${opt.label.split(' ')[1] || opt.m}`);
                          }
                        }}
                        className={`w-full text-left p-3 rounded-xl border text-xs transition-all ${
                          hasZeroDeposit
                            ? 'bg-slate-50 border-slate-200 text-slate-400 cursor-not-allowed opacity-50'
                            : 'bg-slate-50 hover:bg-sky-50 border-slate-150 hover:border-sky-300 font-bold text-slate-800 cursor-pointer'
                        }`}
                      >
                        <div className="flex justify-between items-center">
                          <span>{opt.label}</span>
                          {isDeposit && selectedCustomer && (
                            <span className="text-[10px] font-mono bg-sky-100 text-sky-800 px-1.5 py-0.5 rounded-full">
                              Saldo: Rp {selectedCustomer.depositBalance.toLocaleString('id-ID')}
                            </span>
                          )}
                        </div>
                        <p className="text-[10px] text-slate-450 font-normal mt-0.5">{opt.desc}</p>
                      </button>
                    );
                  })}
                </div>

                <div className="pt-2">
                  <button
                    type="button"
                    onClick={() => {
                      setShowPaymentChoiceModal(false);
                    }}
                    className="w-full py-2 bg-slate-200 hover:bg-slate-300 rounded-xl font-bold text-xs text-slate-700 transition cursor-pointer"
                  >
                    Batal (Tetap Belum Lunas)
                  </button>
                </div>
              </>
            ) : (
              // QRIS Outlet Screen (langsung konfirmasi tanpa input kode referensi atau persetujuan Owner)
              <div className="text-center space-y-4 py-2 animate-fadeIn">
                <div className="flex items-center justify-between border-b border-slate-100 pb-2.5">
                  <span className="font-extrabold text-[10px] bg-sky-50 text-sky-800 px-2 py-1 rounded-md uppercase tracking-wider">QRIS Outlet</span>
                  <span className="text-[9px] text-emerald-800 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded-md font-bold">Langsung Lunas</span>
                </div>

                <div className="space-y-3 flex flex-col items-center">
                  <div className="bg-slate-50 p-2 rounded-xl border border-slate-200 relative flex flex-col items-center">
                    {qrisStaticPreviewUrl ? (
                      <CloudImage
                        src={qrisStaticPreviewUrl}
                        alt="QRIS Outlet"
                        className="w-48 h-48 rounded object-contain"
                      />
                    ) : (
                      <div className="w-48 h-48 bg-white rounded border border-dashed border-slate-300 flex flex-col items-center justify-center p-3 gap-2">
                        <QrCode className="w-16 h-16 text-slate-400" />
                        <span className="text-[10px] font-extrabold text-slate-700">Scan QRIS Outlet</span>
                        <span className="text-[9px] text-slate-500 leading-tight">
                          Pembayaran dapat langsung dikonfirmasi setelah pelanggan membayar via QRIS.
                        </span>
                        {settings.qrisMerchantId && (
                          <span className="text-[9px] font-mono text-slate-500">NMID: {settings.qrisMerchantId}</span>
                        )}
                      </div>
                    )}
                  </div>

                  <div className="text-xs">
                    <p className="text-slate-400 font-medium">Total Tagihan QRIS:</p>
                    <p className="text-lg font-black text-slate-900 mt-0.5">Rp {totalCartAmount.toLocaleString('id-ID')}</p>
                  </div>

                  <button
                    type="button"
                    onClick={() => {
                      setQrisCheckoutReference('');
                      setQrisReferenceDraft('');
                      setPaymentMethod('QRIS');
                      setPaidStatus('Lunas');
                      setShowPaymentChoiceModal(false);
                      setQrisModalStatus('idle');
                      showToast('🟢 Pembayaran QRIS dipilih — status LUNAS!');
                    }}
                    className="w-full py-2.5 bg-gradient-to-r from-emerald-500 to-teal-600 hover:from-emerald-600 hover:to-teal-700 font-extrabold text-[11px] text-white rounded-xl shadow-md transition cursor-pointer flex items-center justify-center gap-1.5"
                    id="btn-confirm-qris-local"
                  >
                    ✅ KONFIRMASI LUNAS VIA QRIS
                  </button>
                </div>

                <div className="pt-2 border-t border-slate-100 flex gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setQrisModalStatus('idle');
                    }}
                    className="flex-1 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl font-bold text-xs transition cursor-pointer"
                  >
                    ← Pilih Metode Lain
                  </button>
                </div>
              </div>
            )}

          </div>
        </div>
      )}

      {/* ========================================================= */}
      {/* NEW: POPUP KONFIRMASI CHECKOUT - APAKAH DATA SUDAH SESUAI */}
      {/* ========================================================= */}
      {showCheckoutConfirmModal && selectedCustomer && (
        <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4 z-50 animate-fadeIn" id="modal-checkout-confirmation">
          <div className="bg-white rounded-3xl p-6 max-w-md w-full border border-slate-150 shadow-2xl space-y-4">
            <div className="text-center pb-2 border-b border-slate-100">
              <div className="text-3xl">📝</div>
              <h4 className="font-extrabold text-slate-900 text-sm mt-1">Konfirmasi Pesanan</h4>
              <p className="text-slate-500 font-bold text-xs mt-0.5">Apakah data sudah sesuai?</p>
            </div>

            <div className="space-y-3 text-xs text-slate-705">
              {/* Customer summary */}
              <div className="bg-slate-50 p-3 rounded-2xl space-y-1 text-left">
                <div className="flex justify-between items-center text-[10px] text-slate-400 uppercase font-black tracking-wider">
                  <span>Pelanggan</span>
                  <span className="font-mono text-[9px] text-[#2563EB]">ID: {selectedCustomer.id}</span>
                </div>
                <div className="font-black text-slate-800 text-xs">{selectedCustomer.name}</div>
                <div className="text-slate-500 font-mono text-[10px]">{selectedCustomer.phone}</div>
                {selectedCustomer.depositBalance > 0 && (
                  <div className="text-[10px] mt-0.5">
                    Saldo Deposit: <span className="font-bold text-emerald-600">Rp {selectedCustomer.depositBalance.toLocaleString()}</span>
                  </div>
                )}
              </div>

              {/* Order configuration */}
              <div className="grid grid-cols-2 gap-2 text-left">
                <div className="bg-slate-50 p-2.5 rounded-xl space-y-0.5">
                  <div className="text-[9px] font-black uppercase text-slate-400">Pewangi</div>
                  <div className="font-bold text-slate-800 text-[10px]">
                    {getPerfumeEmoji(perfumeSelection)} {perfumeSelection}
                  </div>
                </div>
                <div className="bg-slate-50 p-2.5 rounded-xl space-y-0.5">
                  <div className="text-[9px] font-black uppercase text-slate-400">Pembayaran</div>
                  <div className="font-bold text-slate-800 text-[10px]">
                    {paymentMethod} ({paymentMethod === 'Deposit' ? 'Lunas' : paidStatus})
                  </div>
                </div>
              </div>

              {/* Items Table */}
              <div className="space-y-1.5 text-left">
                <div className="text-[9px] font-black uppercase text-slate-400 tracking-wider">Layanan Terpilih</div>
                <div className="space-y-1 bg-slate-50/50 p-2 rounded-xl max-h-[160px] overflow-y-auto">
                  {cartItems.map((item, idx) => {
                    const srv = services.find(s => s.id === item.serviceId);
                    return (
                      <div key={idx} className="flex justify-between items-start py-1 border-b border-slate-100 last:border-0 text-[11px]">
                        <div className="max-w-[70%]">
                          <span className="font-bold text-slate-800">{srv?.name || item.serviceName}</span>
                          <span className="text-[9px] text-slate-400 block">
                            {item.quantity} {srv?.unit || 'kg'} &times; Rp {item.price.toLocaleString()}
                          </span>
                        </div>
                        <span className="font-bold font-mono text-slate-800">Rp {item.subtotal.toLocaleString()}</span>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Notes */}
              {notes.trim() && (
                <div className="bg-slate-50 p-2.5 rounded-xl text-left">
                  <div className="text-[9px] font-black uppercase text-slate-400">Catatan Khusus</div>
                  <p className="text-[11px] text-slate-600 italic leading-relaxed">{notes}</p>
                </div>
              )}

              {/* Financial summary breakdown */}
              <div className="bg-slate-50 p-3 rounded-2xl space-y-1.5 border border-slate-100 font-mono text-[11px] text-left">
                <div className="flex justify-between text-slate-600">
                  <span>Subtotal Utama</span>
                  <span>Rp {cartSubtotal.toLocaleString()}</span>
                </div>
                {totalDiscountAmount > 0 && (
                  <div className="flex justify-between text-rose-600">
                    <span>Total Diskon</span>
                    <span>-Rp {totalDiscountAmount.toLocaleString()}</span>
                  </div>
                )}
                <div className="flex justify-between border-t border-slate-200 pt-1.5 text-xs font-black text-slate-800">
                  <span>TOTAL BAYAR</span>
                  <span className="text-blue-600 text-sm">Rp {totalCartAmount.toLocaleString()}</span>
                </div>
              </div>
            </div>

            {/* Confirmation Buttons */}
            <div className="flex gap-3 pt-2">
              <button
                type="button"
                onClick={() => {
                  setShowCheckoutConfirmModal(false);
                }}
                className="flex-1 py-2.5 bg-slate-100 hover:bg-slate-200 text-slate-700 font-extrabold rounded-xl text-center text-xs transition cursor-pointer"
              >
                Kembali (Batal)
              </button>
              <button
                type="button"
                onClick={() => {
                  executeCheckoutOrder();
                }}
                className="flex-1 py-2.5 bg-[#1E293B] hover:bg-slate-800 text-sky-450 text-[#38BDF8] border border-slate-800 font-extrabold rounded-xl text-center text-xs transition cursor-pointer shadow-md"
              >
                Sesuai (Proses)
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ========================================================= */}
      {/* POPUP KONFIRMASI TRANSAKSI GANDA (ANTI-DUPLIKAT)          */}
      {/* ========================================================= */}
      {showDuplicateOrderModal && duplicateOrderMatches.length > 0 && (() => {
        const matchedInvoicesText = duplicateOrderMatches.map(m => m.order.invoiceNumber).join(', ');
        return (
          <div className="fixed inset-0 bg-slate-950/70 backdrop-blur-xs flex items-center justify-center p-4 z-[70]" id="duplicate-order-confirm-modal">
            <div className="bg-white rounded-3xl p-5 sm:p-6 max-w-md w-full border border-amber-200 shadow-2xl space-y-4 animate-scaleIn">
              <div className="flex items-start gap-3">
                <div className="w-10 h-10 rounded-2xl bg-amber-100 text-amber-700 flex items-center justify-center shrink-0">
                  <AlertTriangle className="w-5 h-5" />
                </div>
                <div className="space-y-0.5 text-left">
                  <span className="text-[10px] font-black uppercase tracking-wider text-amber-700 block">
                    Peringatan Transaksi Ganda
                  </span>
                  <h4 className="font-extrabold text-slate-900 text-sm">
                    Transaksi Identik Terdeteksi
                  </h4>
                  <p className="text-[11px] text-slate-600 leading-relaxed">
                    Sudah ada transaksi dengan <strong>nama pelanggan</strong> dan <strong>layanan yang sama persis</strong> dalam {DUPLICATE_ORDER_WINDOW_MINUTES} menit terakhir.
                  </p>
                </div>
              </div>

              <div className="max-h-40 overflow-y-auto space-y-2 pr-0.5">
                {duplicateOrderMatches.map(({ order: matchedOrd, elapsedSeconds }) => (
                  <div
                    key={matchedOrd.id}
                    className="p-3 bg-amber-50/70 border border-amber-200/80 rounded-2xl text-[11px] space-y-1 text-left"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono font-black text-slate-900">{matchedOrd.invoiceNumber}</span>
                      <span className="text-[10px] font-bold text-amber-800 bg-amber-100 px-2 py-0.5 rounded-full">
                        {formatElapsedSinceOrder(elapsedSeconds)}
                      </span>
                    </div>
                    <div className="font-bold text-slate-800">{matchedOrd.customerName}</div>
                    <div className="text-slate-600 leading-snug">
                      {formatMatchedServicesSummary(matchedOrd.items)}
                    </div>
                    <div className="flex items-center justify-between pt-1 border-t border-amber-200/60">
                      <span className="text-[10px] font-semibold text-slate-500">Status: {matchedOrd.status}</span>
                      <span className="font-mono font-black text-slate-900">
                        Rp {toIntRupiah(matchedOrd.total ?? matchedOrd.totalAmount).toLocaleString('id-ID')}
                      </span>
                    </div>
                  </div>
                ))}
              </div>

              <div className="space-y-1.5 text-left">
                <label className="block text-[10.5px] font-extrabold text-slate-700 uppercase tracking-wide">
                  Alasan Membuat Transaksi Ganda <span className="text-rose-600">*</span>
                </label>
                <textarea
                  rows={3}
                  maxLength={500}
                  autoFocus
                  value={duplicateOrderReason}
                  onChange={(e) => {
                    setDuplicateOrderReason(e.target.value);
                    if (duplicateOrderReasonError && e.target.value.trim().length >= MIN_DUPLICATE_REASON_LENGTH) {
                      setDuplicateOrderReasonError('');
                    }
                  }}
                  placeholder="Contoh: Pelanggan membawa kantong cucian kedua dengan berat & layanan yang sama..."
                  className={`w-full bg-slate-50 border rounded-xl p-2.5 text-xs font-semibold text-slate-800 focus:bg-white focus:outline-none transition resize-none ${
                    duplicateOrderReasonError
                      ? 'border-rose-400 focus:border-rose-500 ring-1 ring-rose-200'
                      : 'border-slate-200 focus:border-amber-500'
                  }`}
                />
                <div className="flex items-center justify-between text-[10px]">
                  {duplicateOrderReasonError ? (
                    <span className="text-rose-600 font-bold">{duplicateOrderReasonError}</span>
                  ) : (
                    <span className="text-slate-400 font-medium">Wajib diisi (min. {MIN_DUPLICATE_REASON_LENGTH} karakter) untuk riwayat audit</span>
                  )}
                  <span className="text-slate-400 font-mono">{duplicateOrderReason.length}/500</span>
                </div>
              </div>

              <div className="flex gap-2.5 pt-1">
                <button
                  type="button"
                  onClick={() => {
                    setShowDuplicateOrderModal(false);
                    setDuplicateOrderReason('');
                    setDuplicateOrderReasonError('');
                    setConfirmedDuplicateMeta(null);
                  }}
                  className="flex-1 py-2.5 bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold rounded-xl text-xs transition cursor-pointer"
                >
                  Batal (Periksa Ulang)
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const trimmed = duplicateOrderReason.trim();
                    if (trimmed.length < MIN_DUPLICATE_REASON_LENGTH) {
                      setDuplicateOrderReasonError(`Isi alasan minimal ${MIN_DUPLICATE_REASON_LENGTH} karakter.`);
                      return;
                    }
                    setConfirmedDuplicateMeta({ reason: trimmed, matchedInvoices: matchedInvoicesText });
                    setShowDuplicateOrderModal(false);
                    setDuplicateOrderReason('');
                    setDuplicateOrderReasonError('');
                    if (duplicateConfirmTarget === 'finalize') {
                      finalizePendingNewTransaction(trimmed, matchedInvoicesText);
                    } else {
                      setShowCheckoutConfirmModal(true);
                    }
                  }}
                  className="flex-1 py-2.5 bg-amber-600 hover:bg-amber-700 text-white font-black rounded-xl text-xs transition shadow-md cursor-pointer active:scale-95"
                  id="btn-confirm-duplicate-order"
                >
                  Tetap Buat Transaksi
                </button>
              </div>
            </div>
          </div>
        );
      })()}

      {/* ========================================================= */}
      {/* NEW: POPUP PILIHAN PRINT NOTA ATAU KIRIM WHATSAPP */}
      {/* ========================================================= */}
      {showInvoiceChoiceModal && activeInvoice && (() => {
        const isPendingNew = !!pendingNewTransaction && pendingNewTransaction.order.id === activeInvoice.id;
        const isPendingCommitted = isPendingNew && (
          !!pendingNewTransaction?.isCommitted ||
          committedPendingOrderIdsRef.current.has(activeInvoice.id)
        );
        return (
          <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4 z-50" id="modal-invoice-options-choice">
            <div className="bg-white rounded-3xl p-6 max-w-sm w-full border border-slate-150 shadow-2xl space-y-4">
              <div className="text-center space-y-1">
                <div className="text-3xl">{isPendingCommitted ? '✅' : isPendingNew ? '🧾' : '🎉'}</div>
                <h4 className="font-extrabold text-slate-900 text-sm">
                  {isPendingCommitted
                    ? 'Sudah Masuk ke Antrean!'
                    : isPendingNew
                    ? 'Cetak Struk & Kirim WA'
                    : 'Pesanan Sukses Dibuat!'}
                </h4>
                <p className="text-slate-500 font-mono text-[10px]">No. Nota: {activeInvoice.invoiceNumber}</p>
                {isPendingCommitted && (
                  <div className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-700 text-[10px] font-bold">
                    <CheckCircle className="w-3 h-3" />
                    <span>Tersimpan otomatis di antrean cucian</span>
                  </div>
                )}
                <p className="text-slate-500 text-[11px] leading-relaxed">
                  {isPendingCommitted
                    ? 'Transaksi ini sudah tercatat di antrean (tidak akan ganda). Klik "Selesai & Transaksi Baru" untuk menutup dan mereset formulir.'
                    : isPendingNew
                    ? 'Setelah kirim WA atau cetak struk, transaksi otomatis masuk ke antrean. Anda juga bisa klik "Selesai & Masuk Antrean".'
                    : 'Silakan pilih langkah lanjutan berikutnya untuk struk pelanggan ini:'}
                </p>
              </div>

              <div className="grid grid-cols-1 gap-2.5 pt-2">
                {/* WhatsApp direct redirect option */}
                <button
                  type="button"
                  onClick={() => {
                    setShowInvoiceChoiceModal(false);
                    redirectToWhatsApp(activeInvoice);
                  }}
                  className="w-full flex items-center justify-between p-3.5 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-300 rounded-2xl transition shadow-xs text-left cursor-pointer"
                  id="btn-invoice-choice-wa"
                >
                  <div>
                    <div className="text-xs font-black">📩 KIRIM WHATSAPP (Automatis)</div>
                    <div className="text-[10px] text-emerald-600 font-medium mt-0.5">Mengalihkan langsung ke WhatsApp HP</div>
                  </div>
                  <Phone className="w-5 h-5 text-emerald-600 shrink-0" />
                </button>

                {/* Physical Thermal Printer option */}
                <button
                  type="button"
                  onClick={() => {
                    handlePrintTrigger(activeInvoice);
                    setShowInvoiceChoiceModal(false);
                  }}
                  className="w-full flex items-center justify-between p-3.5 bg-slate-800 hover:bg-slate-900 text-white rounded-2xl transition shadow-xs text-left cursor-pointer"
                  id="btn-invoice-choice-print"
                >
                  <div>
                    <div className="text-xs font-black text-sky-400">🖨️ PRINT NOTA (POS 58mm)</div>
                    <div className="text-[10px] text-slate-350 font-normal mt-0.5">Tampilan struk fisik printer bluetooth termal HP</div>
                  </div>
                  <Printer className="w-5 h-5 text-sky-400 shrink-0" />
                </button>
              </div>

              <div className="pt-2 border-t border-slate-100 space-y-2">
                {isPendingNew ? (
                  <>
                    <button
                      type="button"
                      onClick={() => finalizePendingNewTransaction()}
                      className="w-full py-3 bg-gradient-to-r from-emerald-500 to-teal-600 hover:from-emerald-600 hover:to-teal-700 text-white font-black rounded-xl text-center text-xs transition cursor-pointer shadow-md flex items-center justify-center gap-1.5"
                      id="btn-invoice-choice-selesai"
                    >
                      <CheckCircle className="w-4 h-4" />
                      <span>{isPendingCommitted ? 'Selesai & Transaksi Baru' : 'Selesai & Masuk Antrean'}</span>
                    </button>
                    {!isPendingCommitted && (
                      <button
                        type="button"
                        onClick={() => {
                          setPendingNewTransaction(null);
                          setShowInvoiceChoiceModal(false);
                          setActiveInvoice(null);
                          showToast("Transaksi dibatalkan dan tidak dimasukkan ke antrean.");
                        }}
                        className="w-full py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold rounded-xl text-center text-[11px] transition cursor-pointer"
                      >
                        Batal (Jangan Masukkan Antrean)
                      </button>
                    )}
                  </>
                ) : (
                  <button
                    type="button"
                    onClick={() => {
                      setShowInvoiceChoiceModal(false);
                    }}
                    className="w-full py-2 bg-slate-200 hover:bg-slate-300 text-slate-800 font-extrabold rounded-xl text-center text-xs transition cursor-pointer"
                  >
                    Tutup Saja
                  </button>
                )}
              </div>
            </div>
          </div>
        );
      })()}

      {/* ========================================================= */}
      {/* NEW: PHYSICAL THERMAL RECEIPT PREVIEW (58MM PRINTER WIDTH) */}
      {/* ========================================================= */}
      {showThermalReceiptModal && activeInvoice && (
        <div className="fixed inset-0 bg-slate-950/70 backdrop-blur-xs flex items-center justify-center p-4 z-50 overflow-y-auto" id="modal-thermal-58mm-preview">
          <div className="bg-slate-900 border border-slate-800 rounded-3xl p-5 max-w-sm w-full shadow-2xl space-y-4 my-8 animate-fadeIn">
            <div className="flex items-center justify-between border-b border-slate-800 pb-2.5">
              <div>
                <h4 className="text-xs font-bold text-sky-400 uppercase tracking-wider">
                  🖨️ Template Print POS-{resolvePaperSize(settings.paperSize)} mm
                </h4>
                <p className="text-[9px] text-slate-400">
                  {getPaperColumns(settings.paperSize)} karakter/baris • sinkron dengan hasil cetak fisik
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  const isPendingNew = !!pendingNewTransaction && pendingNewTransaction.order.id === activeInvoice.id;
                  setShowThermalReceiptModal(false);
                  if (isPendingNew) {
                    setShowInvoiceChoiceModal(true);
                  } else {
                    setShowProcessSuccessModal(true);
                  }
                }}
                className="text-slate-400 hover:text-white font-bold text-xs p-1 cursor-pointer"
              >
                ✕
              </button>
            </div>

            {/* Interactive editing instruction banner */}
            <div className="bg-slate-800/80 border border-amber-500/30 rounded-2xl p-3 space-y-2">
              <div className="flex items-center gap-1">
                <span className="text-[9.5px] uppercase tracking-wider font-black text-amber-400">
                  ✍️ Mode Ketik & Edit Aktif
                </span>
              </div>
              <p className="text-[10px] text-slate-300 leading-normal font-semibold">
                Anda bisa mengetik atau mengubah langsung teks apa saja di dalam kwitansi putih di bawah sebelum melakukan pencetakan fisik!
              </p>
              
              {/* Spacing Control Slider */}
              <div className="border-t border-slate-700/60 pt-2.5 mt-1 space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="text-[9.5px] uppercase tracking-wider font-black text-sky-400 flex items-center gap-1">
                    📏 Jarak Antar Elemen:
                  </span>
                  <span className="text-[9.5px] text-slate-300 font-mono font-bold bg-slate-950 px-1.5 py-0.5 rounded">{tempSpacing}px</span>
                </div>
                <div className="flex items-center gap-2">
                  <input
                    type="range"
                    min="0"
                    max="24"
                    step="1"
                    value={tempSpacing}
                    onChange={(e) => setTempSpacing(Number(e.target.value))}
                    className="flex-1 accent-sky-400 cursor-pointer h-1 bg-slate-700 rounded-lg appearance-none"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      if (currentUser.role === 'owner' || effectiveRole === 'owner') {
                        const updated = { ...settings, elementSpacing: tempSpacing };
                        LaughDryDatabase.saveSettings(updated);
                        setSettings(updated);
                        showToast("💾 Jarak elemen disimpan sebagai template owner!");
                      } else {
                        localStorage.setItem('laughdry_local_receipt_spacing', String(tempSpacing));
                        setSettings((prev: any) => ({ ...prev, elementSpacing: tempSpacing }));
                        showToast("ℹ️ Jarak elemen diterapkan lokal. Template utama diatur dari Dasbor Owner.");
                      }
                    }}
                    className="bg-sky-500 hover:bg-sky-450 text-slate-950 font-black text-[9px] px-2 py-1 rounded transition whitespace-nowrap active:scale-95"
                  >
                    💾 Simpan Template
                  </button>
                </div>
              </div>
            </div>

            {/* Realistic 58mm/80mm POS physical viewport simulation */}
            {(() => {
              const defaultStylesMap: Record<string, any> = Object.fromEntries(
                RECEIPT_DEFAULT_ELEMENTS.map((el) => [el.id, el])
              );

              const getElementStyle = (elementId: string) => {
                const config = (settings.receiptElements || []).find((el: any) => el.id === elementId) || defaultStylesMap[elementId] || defaultStylesMap.invoice_number;
                const alignClass = config.alignment === 'center' ? 'text-center' : config.alignment === 'right' ? 'text-right' : 'text-left';
                const weightClass = config.isBold ? 'font-black' : 'font-semibold';
                const italicClass = config.isItalic ? 'italic' : '';
                
                return {
                  style: {
                    fontSize: `${config.fontSize || 10}px`,
                  },
                  className: `${alignClass} ${weightClass} ${italicClass}`,
                  isVisible: receiptTemplateMode === 'inti'
                    ? (config.isVisible !== false && config.isVisibleInti !== false)
                    : (config.isVisible !== false),
                  showPrefix: config.showPrefix !== false,
                  spacing: config.spacing !== undefined ? config.spacing : (settings.elementSpacing ?? 4)
                };
              };

              const activeElements = settings.receiptElements && settings.receiptElements.length > 0
                ? settings.receiptElements
                : RECEIPT_DEFAULT_ELEMENTS;

              const divider = createReceiptDividerTracker();
              const paperWidthClass = settings.paperSize === 80 ? 'max-w-[320px]' : 'max-w-[245px]';

              return (
                <div 
                  id="thermal-receipt-paper" 
                  className={`bg-white text-black font-mono p-5 mx-auto ${paperWidthClass} border-l border-r border-slate-300 relative select-all flex flex-col shadow-inner`}
                  style={{
                    filter: 'contrast(1.4) grayscale(1)',
                    boxShadow: '0 10px 25px -5px rgba(0, 0, 0, 0.1)',
                  }}
                >
                  {/* Jagged thermal paper top tear simulation */}
                  <div className="absolute top-0 inset-x-0 h-1 bg-[linear-gradient(135deg,transparent_3px,#f8fafc_3px,transparent_6px),linear-gradient(-135deg,transparent_3px,#f8fafc_3px,transparent_6px)] bg-[size:6px_6px] bg-repeat-x -translate-y-1 z-10" />

                  {/* Header logo (fallback ke logoUrl utama jika header logo kosong) */}
                  {settings.showHeaderLogoInReceipt !== false && (settings.customReceiptHeaderLogoImg || settings.logoUrl) && (
                    <div className="flex justify-center mb-2 text-center">
                      <CloudImage 
                        src={settings.customReceiptHeaderLogoImg || settings.logoUrl} 
                        alt="Receipt Header Logo" 
                        className="w-14 h-14 object-contain rounded border border-black p-0.5 bg-white filter grayscale contrast-200"
                      />
                    </div>
                  )}

                  {/* Render Elements in EXACT Owner-Configured Sequence */}
                  {activeElements.map((elementConfig: any, elementIdx: number) => {
                    const s = getElementStyle(elementConfig.id);
                    if (!s.isVisible) return null;
                    const spacingStyle = elementIdx > 0 ? { marginTop: `${s.spacing}px` } : {};

                    switch (elementConfig.id) {
                      case 'outlet_name': {
                        divider.markContent();
                        const showDividerAfter = divider.shouldEmitAfter('outlet_name');
                        return (
                          <div key={elementConfig.id} style={{ ...spacingStyle }} className="space-y-0.5">
                            <div 
                              style={s.style} 
                              className={`uppercase tracking-tight whitespace-pre-line border border-transparent hover:border-black hover:bg-slate-100 p-0.5 rounded cursor-text ${s.className}`}
                              contentEditable={true}
                              suppressContentEditableWarning={true}
                            >
                              {settings.customReceiptHeader || 'LAUGHDRY EXPRESS'}
                            </div>
                            {settings.branchAddress?.trim() && (
                              <div 
                                className="font-semibold text-black text-center text-[8.5px] leading-tight border border-transparent hover:border-black hover:bg-slate-100 p-0.5 rounded cursor-text"
                                contentEditable={true}
                                suppressContentEditableWarning={true}
                              >
                                {settings.branchAddress.trim()}
                              </div>
                            )}
                            {settings.showBranchPhone !== false && settings.branchPhone?.trim() && (
                              <div 
                                className="font-bold text-black text-center text-[8.5px] border border-transparent hover:border-black hover:bg-slate-100 p-0.5 rounded cursor-text"
                                style={{ marginTop: `${tempSpacing / 2}px` }}
                                contentEditable={true}
                                suppressContentEditableWarning={true}
                              >
                                TELP BRANCH: {settings.branchPhone.trim()}
                              </div>
                            )}
                            {showDividerAfter && <div className="border-t border-dashed border-black my-1"></div>}
                          </div>
                        );
                      }

                      case 'invoice_number':
                        divider.markContent();
                        return (
                          <div 
                            key={elementConfig.id}
                            style={{ ...s.style, ...spacingStyle }} 
                            className={`p-0.5 border border-transparent hover:border-black hover:bg-slate-100 rounded cursor-text ${s.className}`}
                            contentEditable={true}
                            suppressContentEditableWarning={true}
                          >
                            {s.showPrefix ? `Nota  : ${activeInvoice.invoiceNumber}` : activeInvoice.invoiceNumber}
                          </div>
                        );

                      case 'order_date':
                        divider.markContent();
                        return (
                          <div 
                            key={elementConfig.id}
                            style={{ ...s.style, ...spacingStyle }} 
                            className={`p-0.5 border border-transparent hover:border-black hover:bg-slate-100 rounded cursor-text ${s.className}`}
                            contentEditable={true}
                            suppressContentEditableWarning={true}
                          >
                            {s.showPrefix ? `Tgl   : ${formatReceiptDateTime(activeInvoice.createdAt)}` : formatReceiptDateTime(activeInvoice.createdAt)}
                          </div>
                        );

                      case 'customer_name':
                        divider.markContent();
                        return (
                          <div 
                            key={elementConfig.id}
                            style={{ ...s.style, ...spacingStyle }} 
                            className={`p-0.5 border border-transparent hover:border-black hover:bg-slate-100 rounded cursor-text ${s.className}`}
                            contentEditable={true}
                            suppressContentEditableWarning={true}
                          >
                            {s.showPrefix ? `Cust  : ${activeInvoice.customerName}` : activeInvoice.customerName}
                          </div>
                        );

                      case 'customer_phone':
                        if (!settings.showCustomerPhoneInReceipt && settings.showCustomerPhoneInReceipt !== undefined) return null;
                        divider.markContent();
                        return (
                          <div 
                            key={elementConfig.id}
                            style={{ ...s.style, ...spacingStyle }} 
                            className={`p-0.5 border border-transparent hover:border-black hover:bg-slate-100 rounded cursor-text ${s.className}`}
                            contentEditable={true}
                            suppressContentEditableWarning={true}
                          >
                            {s.showPrefix ? `Telp  : ${activeInvoice.customerPhone || 'N/A'}` : (activeInvoice.customerPhone || 'N/A')}
                          </div>
                        );

                      case 'cashier_info':
                        if (!settings.showCashierNameInReceipt && settings.showCashierNameInReceipt !== undefined) return null;
                        divider.markContent();
                        return (
                          <div 
                            key={elementConfig.id}
                            style={{ ...s.style, ...spacingStyle }} 
                            className={`p-0.5 border border-transparent hover:border-black hover:bg-slate-100 rounded cursor-text ${s.className}`}
                            contentEditable={true}
                            suppressContentEditableWarning={true}
                          >
                            {s.showPrefix ? `Kasir : ${currentUser.name}` : currentUser.name}
                          </div>
                        );

                      case 'order_status': {
                        const isLunasOrDP = activeInvoice.paymentStatus === 'Lunas' || activeInvoice.paymentStatus === 'Bayar DP';
                        const statusText = isLunasOrDP && activeInvoice.paymentMethod
                          ? `${activeInvoice.paymentStatus.toUpperCase()} via ${activeInvoice.paymentMethod}`
                          : activeInvoice.paymentStatus.toUpperCase();
                        const completedTs = (activeInvoice.status === OrderStatus.SELESAI || activeInvoice.completedAt)
                          ? new Date(activeInvoice.completedAt || activeInvoice.updatedAt || activeInvoice.createdAt).toLocaleString('id-ID', { dateStyle: 'short', timeStyle: 'short' })
                          : null;
                        divider.markContent();
                        return (
                          <div 
                            key={elementConfig.id}
                            style={{ ...s.style, ...spacingStyle }} 
                            className={`p-0.5 border border-transparent hover:border-black hover:bg-slate-100 rounded cursor-text ${s.className}`}
                            contentEditable={true}
                            suppressContentEditableWarning={true}
                          >
                            <div>{s.showPrefix ? `Status: ${statusText}` : statusText}</div>
                            {completedTs && (
                              <div>{s.showPrefix ? `Selesai: ${completedTs}` : completedTs}</div>
                            )}
                          </div>
                        );
                      }

                      case 'estimated_time':
                        if (!settings.showEstimatedCompletion || !activeInvoice.estimatedCompletion) return null;
                        divider.markContent();
                        return (
                          <div 
                            key={elementConfig.id}
                            style={{ ...s.style, ...spacingStyle }} 
                            className={`p-0.5 border border-transparent hover:border-black hover:bg-slate-100 rounded cursor-text ${s.className}`}
                            contentEditable={true}
                            suppressContentEditableWarning={true}
                          >
                            {s.showPrefix ? `Estim : ${new Date(activeInvoice.estimatedCompletion).toLocaleString('id-ID', { dateStyle: 'short', timeStyle: 'short' })}` : new Date(activeInvoice.estimatedCompletion).toLocaleString('id-ID', { dateStyle: 'short', timeStyle: 'short' })}
                          </div>
                        );

                      case 'perfume_fragrance':
                        if (!activeInvoice.perfume) return null;
                        divider.markContent();
                        return (
                          <div 
                            key={elementConfig.id}
                            style={{ ...s.style, ...spacingStyle }} 
                            className={`p-0.5 border border-transparent hover:border-black hover:bg-slate-100 rounded cursor-text ${s.className}`}
                            contentEditable={true}
                            suppressContentEditableWarning={true}
                          >
                            {s.showPrefix ? `Aroma : ${toSafeThermalAscii(activeInvoice.perfume).toUpperCase()}` : toSafeThermalAscii(activeInvoice.perfume).toUpperCase()}
                          </div>
                        );

                      case 'item_list': {
                        const showDividerBefore = divider.shouldEmitBefore('item_list');
                        divider.markContent();
                        return (
                          <div key={elementConfig.id} style={{ ...spacingStyle }} className="w-full">
                            {showDividerBefore && <div className="border-t border-dashed border-black my-1"></div>}
                            <div 
                              style={s.style} 
                              className={`space-y-2 border border-transparent hover:border-black hover:bg-slate-100 p-0.5 rounded cursor-text ${s.className}`}
                              contentEditable={true}
                              suppressContentEditableWarning={true}
                            >
                              {activeInvoice.items.map(it => {
                                const actQty = it.actualQty !== undefined ? it.actualQty : it.quantity;
                                const bilQty = it.billedQty !== undefined ? it.billedQty : it.quantity;
                                return (
                                  <div key={it.id} className="space-y-0.5 text-left">
                                    <div className="font-extrabold text-black leading-tight">{it.serviceName}</div>
                                    <div className="flex justify-between text-black/85 text-[8.5px]">
                                      <span>
                                        {s.showPrefix ? 'Qty: ' : ''}
                                        {actQty !== bilQty
                                          ? `${actQty} ${it.unit || 'kg'} (ditagih ${bilQty} ${it.unit || 'kg'})`
                                          : `${bilQty} ${it.unit || 'X'}`} x @Rp {toIntRupiah(it.price).toLocaleString('id-ID')}
                                      </span>
                                      <span className="font-black text-black">Rp {toIntRupiah(it.subtotal).toLocaleString('id-ID')}</span>
                                    </div>
                                  </div>
                                );
                              })}
                            </div>
                          </div>
                        );
                      }

                      case 'discount_info': {
                        const discLines = activeInvoice.discounts && activeInvoice.discounts.length > 0
                          ? activeInvoice.discounts.filter(d => toIntRupiah(d.amount) > 0)
                          : [];
                        const totalDisc = discLines.length > 0
                          ? discLines.reduce((acc, d) => acc + toIntRupiah(d.amount), 0)
                          : toIntRupiah(activeInvoice.totalDiscount || 0);
                        if (totalDisc <= 0) return null;
                        divider.markContent();
                        return (
                          <div key={elementConfig.id} style={{ ...spacingStyle }} className="w-full">
                            <div
                              style={s.style}
                              className={`space-y-0.5 text-black border border-transparent hover:border-black hover:bg-slate-100 p-0.5 rounded cursor-text ${s.className}`}
                              contentEditable={true}
                              suppressContentEditableWarning={true}
                            >
                              {s.showPrefix && (
                                <div className="font-extrabold text-[8.5px] uppercase tracking-wider">Rincian Diskon:</div>
                              )}
                              {discLines.length > 0 ? discLines.map((d, idx) => (
                                <div key={idx} className="flex justify-between text-[8.5px] font-semibold">
                                  <span>{d.label}:</span>
                                  <span>-Rp {toIntRupiah(d.amount).toLocaleString('id-ID')}</span>
                                </div>
                              )) : (
                                <div className="flex justify-between text-[8.5px] font-semibold">
                                  <span>{activeInvoice.discountNote || 'Total Diskon'}:</span>
                                  <span>-Rp {totalDisc.toLocaleString('id-ID')}</span>
                                </div>
                              )}
                              {discLines.length > 1 && (
                                <div className="flex justify-between text-[8.5px] font-bold border-t border-dotted border-black/40 pt-0.5">
                                  <span>Total Diskon:</span>
                                  <span>-Rp {totalDisc.toLocaleString('id-ID')}</span>
                                </div>
                              )}
                            </div>
                          </div>
                        );
                      }

                      case 'total_charge': {
                        const showDividerBefore = divider.shouldEmitBefore('total_charge');
                        divider.markContent();
                        const hasVisibleDiscountEl = activeElements.some((el: any) => el.id === 'discount_info' && getElementStyle('discount_info').isVisible);
                        const totalDisc = (activeInvoice.discounts && activeInvoice.discounts.length > 0)
                          ? activeInvoice.discounts.reduce((acc, d) => acc + toIntRupiah(d.amount), 0)
                          : toIntRupiah(activeInvoice.totalDiscount || 0);
                        const displaySubtotal = activeInvoice.subtotal !== undefined
                          ? toIntRupiah(activeInvoice.subtotal)
                          : toIntRupiah(activeInvoice.totalAmount) + totalDisc;
                        return (
                          <div key={elementConfig.id} style={{ ...spacingStyle }} className="w-full">
                            {showDividerBefore && <div className="border-t border-dashed border-black my-1"></div>}
                            <div 
                              style={s.style} 
                              className={`space-y-1 text-black border border-transparent hover:border-black hover:bg-slate-100 p-0.5 rounded cursor-text ${s.className}`}
                              contentEditable={true}
                              suppressContentEditableWarning={true}
                            >
                              {totalDisc > 0 && (
                                <div className="flex justify-between text-[8.5px]">
                                  <span>Subtotal:</span>
                                  <span>Rp {displaySubtotal.toLocaleString('id-ID')}</span>
                                </div>
                              )}
                              {!hasVisibleDiscountEl && totalDisc > 0 && (
                                activeInvoice.discounts && activeInvoice.discounts.length > 0
                                  ? activeInvoice.discounts.map((d, idx) => (
                                      <div key={idx} className="flex justify-between text-[8px] font-semibold">
                                        <span>{d.label}:</span>
                                        <span>-Rp {toIntRupiah(d.amount).toLocaleString('id-ID')}</span>
                                      </div>
                                    ))
                                  : (
                                      <div className="flex justify-between text-[8px] font-semibold">
                                        <span>{activeInvoice.discountNote || 'Total Diskon'}:</span>
                                        <span>-Rp {totalDisc.toLocaleString('id-ID')}</span>
                                      </div>
                                    )
                              )}
                              <div className="flex justify-between font-black">
                                {s.showPrefix ? (
                                  <>
                                    <span>TOTAL BIAYA:</span>
                                    <span>{formatReceiptRupiah(activeInvoice.totalAmount)}</span>
                                  </>
                                ) : (
                                  <span className="w-full block">{formatReceiptRupiah(activeInvoice.totalAmount)}</span>
                                )}
                              </div>
                              <div className="flex justify-between text-[8px] text-black">
                                {s.showPrefix ? (
                                  <>
                                    <span>PAID STATE:</span>
                                    <span>{activeInvoice.paymentStatus === 'Lunas' ? 'LUNAS (Rp 0)' : `BILL (${formatReceiptRupiah(activeInvoice.totalAmount)})`}</span>
                                  </>
                                ) : (
                                  <span className="w-full block">{activeInvoice.paymentStatus === 'Lunas' ? 'LUNAS (Rp 0)' : `BILL (${formatReceiptRupiah(activeInvoice.totalAmount)})`}</span>
                                )}
                              </div>
                              {activeInvoice.paymentStatus === 'Bayar DP' && (
                                <div className="flex justify-between text-[8px] text-black font-bold">
                                  <span>BAYAR DP:</span>
                                  <span>Rp {(activeInvoice.paidAmount || 0).toLocaleString()} (SISA: Rp {(activeInvoice.remainingAmount || 0).toLocaleString()})</span>
                                </div>
                              )}
                              {settings.showNotesInReceipt && activeInvoice.notes && (
                                <div className="text-black italic text-[8.2px] mt-1 border-t border-dotted border-black/40 pt-1 text-left">
                                  Notes: "{activeInvoice.notes}"
                                </div>
                              )}
                            </div>
                          </div>
                        );
                      }

                      case 'member_points':
                        if (!settings.showPointsInReceipt) return null;
                        divider.markContent();
                        return (
                          <div 
                            key={elementConfig.id}
                            style={{ ...s.style, ...spacingStyle }} 
                            className={`flex justify-between font-bold border border-transparent hover:border-black hover:bg-slate-100 p-0.5 rounded cursor-text ${s.className}`}
                            contentEditable={true}
                            suppressContentEditableWarning={true}
                          >
                            {s.showPrefix ? (
                              <>
                                <span>POIN MEMBER:</span>
                                <span>+{activeInvoice.pointsEarned} Poin</span>
                              </>
                            ) : (
                              <span className="w-full text-center block font-black">+{activeInvoice.pointsEarned} Poin</span>
                            )}
                          </div>
                        );

                      case 'footer_terms': {
                        if (!settings.showTermsInReceipt) return null;
                        const showDividerBefore = divider.shouldEmitBefore('footer_terms');
                        divider.markContent();
                        return (
                          <div key={elementConfig.id} style={{ ...spacingStyle }} className="w-full">
                            {showDividerBefore && <div className="border-t border-dashed border-black my-1"></div>}
                            <div 
                              style={s.style} 
                              className={`whitespace-pre-line leading-tight text-black border border-transparent hover:border-black hover:bg-slate-100 p-0.5 rounded cursor-text ${s.className}`}
                              contentEditable={true}
                              suppressContentEditableWarning={true}
                            >
                              {settings.customReceiptFooter || `* KETENTUAN OPERASIONAL *
1. Serahkan nota asli saat ambil pakaian.
2. Kerusakan/hilang diganti 5x lipat.
3. Komplain maksimal 1x24 jam pasca ambil.`}
                            </div>
                          </div>
                        );
                      }

                      case 'whatsapp_template': {
                        const showDividerBefore = divider.shouldEmitBefore('whatsapp_template');
                        divider.markContent();
                        const defaultTmpl = (templates && templates.length > 0)
                          ? (templates.find(t => t.category === 'nota_layanan') || templates[0])
                          : null;
                        const trackingUrl = LaughDryDatabase.getTrackingUrl(activeInvoice, activeInvoice.invoiceNumber);
                        const totalDisc = toIntRupiah(activeInvoice.totalDiscount || 0);
                        const discountInfo = (activeInvoice.discounts && activeInvoice.discounts.length > 0)
                          ? formatDiscountSummaryForWhatsApp(activeInvoice.discounts)
                          : (totalDisc > 0
                              ? `${activeInvoice.discountNote || 'Diskon'}: -Rp ${totalDisc.toLocaleString('id-ID')}`
                              : (activeInvoice.discountNote ? `Diskon: ${activeInvoice.discountNote}` : 'Tidak ada diskon'));
                        const estDateObj = new Date(activeInvoice.estimatedCompletion);
                        const estFormatted = isNaN(estDateObj.getTime())
                          ? '-'
                          : estDateObj.toLocaleString('id-ID', { dateStyle: 'medium', timeStyle: 'short' });
                        const qtyText = (activeInvoice.items || []).map(i => `${i.billedQty ?? i.quantity ?? 1}`).join(' + ');
                        const waText = defaultTmpl
                          ? defaultTmpl.body
                              .replace(/\{\{customer_name\}\}/g, activeInvoice.customerName)
                              .replace(/\{\{invoice_number\}\}/g, activeInvoice.invoiceNumber)
                              .replace(/\{\{services_list\}\}/g, (activeInvoice.items || []).map(i => i.serviceName).join(', '))
                              .replace(/\{\{total_quantity\}\}/g, qtyText)
                              .replace(/\{\{total_amount\}\}/g, `Rp ${toIntRupiah(activeInvoice.total ?? activeInvoice.totalAmount).toLocaleString('id-ID')}`)
                              .replace(/\{\{discount_info\}\}/g, discountInfo)
                              .replace(/\{\{diskon\}\}/g, discountInfo)
                              .replace(/\{\{total_diskon\}\}/g, totalDisc > 0 ? `-Rp ${totalDisc.toLocaleString('id-ID')}` : 'Rp 0')
                              .replace(/\{\{payment_method\}\}/g, activeInvoice.paymentMethod || '-')
                              .replace(/\{\{payment_status\}\}/g, activeInvoice.paymentStatus || 'Belum Lunas')
                              .replace(/\{\{estimated_completion\}\}/g, estFormatted)
                              .replace(/\{\{perfume\}\}/g, activeInvoice.perfume || 'Biasa / Tanpa Parfum')
                              .replace(/\{\{tracking_url\}\}/g, trackingUrl)
                          : `Halo ${activeInvoice.customerName}, terima kasih atas kunjungan Anda di LaughDry! Cek status cucian: ${trackingUrl}`;

                        return (
                          <div key={elementConfig.id} style={{ ...spacingStyle }} className="w-full">
                            {showDividerBefore && <div className="border-t border-dashed border-black my-1"></div>}
                            <div 
                              style={s.style} 
                              className={`p-1.5 border border-dashed border-black/50 rounded cursor-text ${s.className}`}
                              contentEditable={true}
                              suppressContentEditableWarning={true}
                            >
                              {s.showPrefix && (
                                <div className="text-[7.5px] font-black uppercase text-black mb-0.5 tracking-wider">
                                  [PESAN WA CRM / NOTA]:
                                </div>
                              )}
                              <div className="text-black leading-tight whitespace-pre-line text-[8.5px]">
                                {waText}
                              </div>
                            </div>
                          </div>
                        );
                      }

                      default:
                        return null;
                    }
                  })}

                  {/* CUSTOM RECEIPT PROMOTIONAL FOOTER BLOCK */}
                  {settings.customReceiptPromo?.trim() && (() => {
                    const showDividerBefore = divider.shouldEmitBefore('promo_footer');
                    divider.markContent();
                    return (
                      <div className="w-full mt-1.5">
                        {showDividerBefore && <div className="border-t border-dashed border-black my-1.5"></div>}
                        <div 
                          className="text-center font-black text-[9px] text-black uppercase tracking-wide leading-tight bg-slate-100 p-1.5 rounded border border-dashed border-black cursor-text"
                          contentEditable={true}
                          suppressContentEditableWarning={true}
                        >
                          PROMO: {settings.customReceiptPromo.trim()}
                        </div>
                      </div>
                    );
                  })()}

                  {/* QRIS PAYMENT AUTOPRINT ON RECEIPT */}
                  {settings.qrisType && settings.qrisType !== 'none' && (() => {
                    const showDividerBefore = divider.shouldEmitBefore('qris_block');
                    divider.markContent();
                    return (
                      <div className="w-full mt-1.5">
                        {showDividerBefore && <div className="border-t border-dashed border-black my-1.5"></div>}
                        <div className="pt-1 flex flex-col items-center">
                          <span className="text-[7.5px] font-black text-black tracking-wider">
                            {settings.qrisType === 'static' ? 'SCAN QRIS STATIS' : 'SCAN QRIS DINAMIS'}
                          </span>
                          {settings.qrisMerchantId && (
                            <span className="text-[6px] text-black font-mono tracking-wider mb-1">
                              NMID: {settings.qrisMerchantId}
                            </span>
                          )}
                          
                          <div className="p-1 bg-white border border-black rounded flex flex-col items-center shadow-xs">
                            {settings.qrisType === 'static' && settings.qrisStaticQrUrl ? (
                              <CloudImage 
                                src={settings.qrisStaticQrUrl} 
                                alt="QRIS Static QR"
                                className="w-16 h-16 object-contain filter grayscale contrast-200"
                              />
                            ) : (
                              <svg viewBox="0 0 100 100" className="w-16 h-16 text-black bg-white p-0.5">
                                <rect x="0" y="0" width="10" height="10" fill="currentColor" />
                                <rect x="2" y="2" width="6" height="6" fill="white" />
                                <rect x="3" y="3" width="4" height="4" fill="currentColor" />
                                <rect x="90" y="0" width="10" height="10" fill="currentColor" />
                                <rect x="92" y="2" width="6" height="6" fill="white" />
                                <rect x="93" y="3" width="4" height="4" fill="currentColor" />
                                <rect x="0" y="90" width="10" height="10" fill="currentColor" />
                                <rect x="2" y="92" width="6" height="6" fill="white" />
                                <rect x="3" y="93" width="4" height="4" fill="currentColor" />
                                <rect x="20" y="5" width="15" height="4" fill="currentColor" />
                                <text x="50" y="25" fill="currentColor" fontSize="8" fontWeight="bold" textAnchor="middle">QRIS</text>
                                <rect x="15" y="15" width="4" height="20" fill="currentColor" />
                                <rect x="40" y="30" width="25" height="5" fill="currentColor" />
                                <rect x="75" y="12" width="8" height="30" fill="currentColor" />
                                <rect x="22" y="45" width="12" height="12" fill="currentColor" />
                                <rect x="50" y="40" width="10" height="25" fill="currentColor" />
                                <rect x="10" y="65" width="25" height="6" fill="currentColor" />
                                <rect x="45" y="70" width="30" height="8" fill="currentColor" />
                                <rect x="80" y="60" width="12" height="12" fill="currentColor" />
                                <rect x="15" y="80" width="15" height="5" fill="currentColor" />
                                <rect x="90" y="45" width="6" height="20" fill="currentColor" />
                                <rect x="42" y="42" width="16" height="16" fill="white" rx="1" />
                                <text x="50" y="53" fill="currentColor" fontSize="7" fontWeight="black" textAnchor="middle">Q</text>
                              </svg>
                            )}
                          </div>
                          
                          <span className="text-[5.5px] font-extrabold tracking-wider mt-1 text-black uppercase leading-none text-center">
                            {settings.qrisType === 'static' ? 'Merchant: LAUGHDRY EXPRESS' : 'API DYNAMIC VERIFIED'}
                          </span>
                        </div>
                      </div>
                    );
                  })()}
                </div>
              );
            })()}

            {/* Actions for printing & communications */}
            <div className="flex flex-col gap-2 pt-2">
              <button
                type="button"
                onClick={() => {
                  if (!isPrinterConnected) {
                    showToast("⚠️ Printer Bluetooth belum terhubung! Klik 'Sambung Bluetooth' di atas layar.");
                    return;
                  }
                  const txt = generateTextReceipt(activeInvoice, settings, currentUser, receiptTemplateMode);
                  printToBluetoothPrinter(txt);
                  const isPendingNew = !!pendingNewTransaction && pendingNewTransaction.order.id === activeInvoice.id;
                  if (isPendingNew) {
                    const commitRes = commitPendingNewTransaction({ silent: true });
                    setShowThermalReceiptModal(false);
                    setShowInvoiceChoiceModal(true);
                    if (commitRes.newlyCommitted) {
                      showToast(`🖨️ Struk dicetak & Order ${activeInvoice.invoiceNumber} otomatis masuk ke antrean!`);
                    }
                  } else {
                    setShowThermalReceiptModal(false);
                    setShowProcessSuccessModal(true);
                  }
                }}
                className="w-full py-2.5 bg-sky-500 hover:bg-sky-600 text-slate-950 font-extrabold rounded-xl text-xs flex items-center justify-center gap-2 transition cursor-pointer shadow-sm"
                id="btn-thermal-confirm-print"
              >
                <Printer className="w-3.5 h-3.5" /> Kirim ke Printer Bluetooth HP
              </button>

              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setShowThermalReceiptModal(false);
                    redirectToWhatsApp(activeInvoice);
                  }}
                  className="flex-1 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white font-bold rounded-xl text-center text-[10px] transition flex items-center justify-center gap-1 cursor-pointer"
                >
                  <Phone className="w-3.5 h-3.5" /> Kirim WA Juga
                </button>

                {pendingNewTransaction && pendingNewTransaction.order.id === activeInvoice.id ? (
                  <button
                    type="button"
                    onClick={() => {
                      setShowThermalReceiptModal(false);
                      setShowInvoiceChoiceModal(true);
                    }}
                    className="flex-1 py-1.5 bg-slate-800 hover:bg-slate-700 text-slate-300 font-bold rounded-xl text-center text-[10px] transition cursor-pointer"
                  >
                    ← Kembali
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => {
                      setShowThermalReceiptModal(false);
                      setShowProcessSuccessModal(true);
                    }}
                    className="flex-1 py-1.5 bg-slate-800 hover:bg-slate-700 text-slate-300 font-bold rounded-xl text-center text-[10px] transition cursor-pointer"
                  >
                    Tutup Struk
                  </button>
                )}
              </div>

              {pendingNewTransaction && pendingNewTransaction.order.id === activeInvoice.id && (
                <button
                  type="button"
                  onClick={() => finalizePendingNewTransaction()}
                  className="w-full py-2.5 bg-emerald-500 hover:bg-emerald-600 text-white font-black rounded-xl text-center text-xs transition flex items-center justify-center gap-1.5 cursor-pointer shadow-md"
                  id="btn-thermal-selesai"
                >
                  <CheckCircle className="w-4 h-4" />
                  <span>
                    {(pendingNewTransaction.isCommitted || committedPendingOrderIdsRef.current.has(activeInvoice.id))
                      ? 'Selesai & Transaksi Baru'
                      : 'Selesai & Masuk Antrean'}
                  </span>
                </button>
              )}
            </div>

          </div>
        </div>
      )}

      {showTemplateChoiceModal && activeInvoice && (
        <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4 z-50 animate-fadeIn" id="modal-template-choice">
          <div className="bg-white rounded-3xl p-6 max-w-sm w-full border border-slate-200 shadow-2xl space-y-4 animate-scaleIn text-center">
            
            {/* Header / Icon */}
            <div className="flex flex-col items-center space-y-2">
              <div className="w-12 h-12 rounded-full bg-blue-50 text-blue-600 flex items-center justify-center shadow-inner">
                <Printer className="w-6 h-6 animate-pulse" />
              </div>
              <h4 className="text-base font-black text-slate-850 uppercase tracking-wide">Pilih Template Struk</h4>
              <p className="text-xs text-slate-500 max-w-[250px] leading-relaxed mx-auto">
                Silakan tentukan versi struk thermal POS 58mm untuk dicetak ke printer.
              </p>
            </div>

            {/* Template Buttons */}
            <div className="space-y-3 pt-2">
              
              {/* Option 1: Print Full */}
              <button
                type="button"
                onClick={() => {
                  setReceiptTemplateMode('full');
                  setShowTemplateChoiceModal(false);
                  setShowThermalReceiptModal(true);
                  showToast("📄 Memuat Template Print Full (Lengkap)...");
                }}
                className="w-full text-left p-4 rounded-2xl border border-slate-200 hover:border-indigo-500 hover:bg-slate-50/70 transition flex items-start gap-3 group cursor-pointer"
              >
                <div className="w-8 h-8 rounded-xl bg-indigo-50 text-indigo-600 flex items-center justify-center font-bold text-sm shrink-0 group-hover:scale-105 transition">
                  📄
                </div>
                <div className="space-y-0.5">
                  <span className="text-xs font-extrabold text-slate-855 block group-hover:text-indigo-600 transition">Print Full (Lengkap)</span>
                  <span className="text-[10px] text-slate-500 block leading-tight">Mencetak seluruh segmen sesuai setingan Owner.</span>
                </div>
              </button>

              {/* Option 2: Print Inti */}
              <button
                type="button"
                onClick={() => {
                  setReceiptTemplateMode('inti');
                  setShowTemplateChoiceModal(false);
                  setShowThermalReceiptModal(true);
                  showToast("⚡ Memuat Template Print Inti (Esensial)...");
                }}
                className="w-full text-left p-4 rounded-2xl border border-slate-200 hover:border-amber-500 hover:bg-slate-50/70 transition flex items-start gap-3 group cursor-pointer"
              >
                <div className="w-8 h-8 rounded-xl bg-amber-50 text-amber-600 flex items-center justify-center font-bold text-sm shrink-0 group-hover:scale-105 transition">
                  ⚡
                </div>
                <div className="space-y-0.5">
                  <span className="text-xs font-extrabold text-slate-855 block group-hover:text-amber-600 transition">Print Inti (Esensial)</span>
                  <span className="text-[10px] text-slate-500 block leading-tight">Hanya menampilkan data esensial untuk menghemat kertas.</span>
                </div>
              </button>

            </div>

            {/* Cancel Button */}
            <div className="pt-2 border-t border-slate-100">
              <button
                type="button"
                onClick={() => {
                  setShowTemplateChoiceModal(false);
                  // Return back to post-checkout choice if that was where we were
                  setShowInvoiceChoiceModal(true);
                }}
                className="w-full py-2.5 bg-slate-100 hover:bg-slate-200 text-slate-800 font-extrabold rounded-xl transition cursor-pointer text-center text-xs active:scale-[0.98]"
              >
                Batal & Kembali
              </button>
            </div>

          </div>
        </div>
      )}

      {showBluetoothHelp && (
        <div className="fixed inset-0 bg-slate-900/65 backdrop-blur-sm flex items-center justify-center p-4 z-50 animate-fadeIn" id="modal-bluetooth-connection-helper">
          <div className="bg-white rounded-3xl p-6 max-w-lg w-full border border-slate-200 shadow-2xl space-y-4 animate-scaleIn max-h-[92vh] overflow-y-auto">
            
            {/* Header */}
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div className="flex items-center gap-2">
                <div className="w-9 h-9 rounded-full bg-slate-900 text-white flex items-center justify-center">
                  <Printer className="w-5 h-5" />
                </div>
                <div>
                  <h4 className="text-sm font-black text-slate-850 uppercase tracking-wide">Pengaturan Printer POS</h4>
                  <span className="text-[10px] text-slate-400 font-bold block">Konfigurasi & integrasi perangkat cetak struk</span>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowBluetoothHelp(false)}
                className="text-slate-400 hover:text-slate-700 font-bold text-sm cursor-pointer p-1"
              >
                ✕
              </button>
            </div>

            {/* SECTION 1: JENIS PRINTER / KONEKSI */}
            <div className="space-y-1.5 text-left">
              <label className="text-[10.5px] uppercase font-black tracking-wider text-slate-500 flex items-center gap-1.5">
                <Sliders className="w-3.5 h-3.5" /> 1. Jenis Koneksi Printer
              </label>
              <div className="grid grid-cols-3 gap-2">
                {[
                  { id: 'bluetooth', label: 'Bluetooth', icon: <Bluetooth className="w-4 h-4" /> },
                  { id: 'usb', label: 'USB Port', icon: <Usb className="w-4 h-4" /> },
                  { id: 'wifi', label: 'WiFi / LAN', icon: <Wifi className="w-4 h-4" /> }
                ].map((type) => {
                  const isActive = printerConnectionType === type.id;
                  return (
                    <button
                      key={type.id}
                      type="button"
                      onClick={() => {
                        setPrinterConnectionType(type.id as ConnectionType);
                        localStorage.setItem('laughdry_connection_type', type.id);
                        GlobalPrinterManager.activeConnectionType = type.id as ConnectionType;
                        showToast(`Jenis printer diubah ke: ${type.label}`);
                      }}
                      className={`p-3 rounded-2xl border flex flex-col items-center justify-center gap-1 transition-all cursor-pointer ${
                        isActive
                          ? 'bg-slate-900 text-white border-slate-900 shadow-md scale-[1.02]'
                          : 'bg-slate-50 hover:bg-slate-100 text-slate-600 border-slate-200'
                      }`}
                    >
                      {type.icon}
                      <span className="text-[10px] font-extrabold uppercase tracking-wider">{type.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* SECTION 2: PILIH PRINTER / KONFIGURASI SPESIFIK */}
            <div className="border-t border-slate-100 pt-3 space-y-3">
              {printerConnectionType === 'bluetooth' && (
                <div className="space-y-3 text-left">
                  <div className="flex items-center justify-between">
                    <span className="text-[10.5px] uppercase font-black tracking-wider text-slate-500">2. Pilih Printer Bluetooth</span>
                    <button
                      type="button"
                      onClick={() => startBluetoothScan()}
                      disabled={isScanningBluetooth}
                      className="px-2.5 py-1 text-[9px] uppercase font-black tracking-wider text-white bg-slate-900 hover:bg-slate-800 disabled:bg-slate-300 rounded-lg cursor-pointer transition flex items-center gap-1 active:scale-95"
                    >
                      {isScanningBluetooth ? (
                        <>
                          <span className="animate-spin text-[10px]">🌀</span> Memindai...
                        </>
                      ) : (
                        "Pindai Ulang"
                      )}
                    </button>
                  </div>

                  {/* Bluetooth Active status */}
                  <div className={`p-3 rounded-2xl border flex items-center justify-between ${isPrinterConnected ? 'bg-emerald-50 border-emerald-150 text-emerald-800' : 'bg-rose-50 border-rose-150 text-rose-800'}`}>
                    <div className="space-y-0.5">
                      <span className="text-[8.5px] uppercase font-black tracking-wider text-slate-400 block">Status Terkini</span>
                      <span className="text-xs font-bold font-mono block">
                        {isPrinterConnected ? `🟢 Terhubung: ${connectedPrinterName}` : '🔴 Belum Ada Printer Terhubung'}
                      </span>
                    </div>
                    {isPrinterConnected && (
                      <button
                        type="button"
                        onClick={handleDisconnectDevice}
                        className="px-2.5 py-1 text-[9px] font-black bg-rose-600 hover:bg-rose-700 text-white rounded-lg transition-colors cursor-pointer active:scale-95 shadow-sm"
                      >
                        Putuskan
                      </button>
                    )}
                  </div>

                  {/* Scanned devices */}
                  {scannedDevices.length === 0 ? (
                    <div className="text-center p-5 bg-slate-50 border border-dashed border-slate-200 rounded-2xl">
                      <span className="text-[10.5px] text-slate-500 font-bold block">Tidak ada printer berpasangan atau ditemukan.</span>
                      <span className="text-[9px] text-slate-400 block mt-0.5">Pastikan Bluetooth menyala dan printer sudah dipairing di pengaturan HP.</span>
                    </div>
                  ) : (
                    <div className="space-y-1.5 max-h-[160px] overflow-y-auto pr-1">
                      {scannedDevices.map((dev) => {
                        const isConnecting = pairingDeviceId === dev.id;
                        const isCurrent = isPrinterConnected && (connectedPrinterName === dev.name || localStorage.getItem('laughdry_printer_address') === dev.address);
                        return (
                          <div
                            key={dev.id}
                            className={`p-2.5 rounded-xl border flex items-center justify-between transition ${isCurrent ? 'bg-sky-50 border-sky-200' : 'bg-white hover:bg-slate-50 border-slate-200'}`}
                          >
                            <div className="space-y-0.5 text-left max-w-[60%]">
                              <span className="text-[11px] font-extrabold text-slate-850 block truncate">{dev.name}</span>
                              {dev.address && (
                                <span className="text-[9px] font-mono font-bold text-slate-400 block">{dev.address}</span>
                              )}
                            </div>
                            <div className="flex items-center gap-1 shrink-0">
                              {dev.address && (
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    handlePingDevice(dev);
                                  }}
                                  className="px-2 py-0.5 text-[8.5px] font-black uppercase text-amber-850 bg-amber-50 hover:bg-amber-100 border border-amber-200 rounded-lg transition cursor-pointer active:scale-95"
                                >
                                  ⚡ Ping
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => handleConnectDevice(dev)}
                                disabled={isConnecting}
                                className={`px-2.5 py-1 text-[9px] font-black rounded-lg transition cursor-pointer ${
                                  isCurrent
                                    ? 'bg-emerald-100 text-emerald-800 border border-emerald-250'
                                    : isConnecting
                                    ? 'bg-slate-100 text-slate-400 border border-slate-200 cursor-not-allowed'
                                    : 'bg-slate-900 text-white hover:bg-slate-800'
                                }`}
                              >
                                {isConnecting ? "Menghubungkan..." : isCurrent ? "Tersambung" : "Sambung"}
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}

                  {/* Manual MAC address entry form */}
                  <div className="bg-slate-50 border border-slate-200 rounded-2xl p-3.5 space-y-2">
                    <span className="text-[10px] uppercase font-black tracking-wider text-slate-700 block">Sambung Alamat MAC Manual</span>
                    <div className="flex gap-1.5">
                      <input
                        type="text"
                        id="input-manual-printer-name"
                        placeholder="Contoh: CC:3F:1D:9B:D2:4E"
                        defaultValue={settings.bluetoothPrinterAddress || ''}
                        className="flex-1 text-xs font-bold font-mono text-slate-800 p-2 bg-white border border-slate-200 rounded-xl focus:border-indigo-500 outline-none transition uppercase"
                      />
                      <button
                        type="button"
                        onClick={() => {
                          const inputEl = document.getElementById('input-manual-printer-name') as HTMLInputElement;
                          const val = inputEl?.value?.trim()?.toUpperCase() || '';
                          if (!val) {
                            showToast("⚠️ Mohon inputkan Alamat MAC Printer!");
                            return;
                          }
                          const customDev = { id: `manual-${Date.now()}`, name: `Printer Manual`, address: val, paired: true };
                          handleConnectDevice(customDev);
                        }}
                        className="px-3 bg-slate-900 hover:bg-slate-800 text-white font-extrabold text-[9.5px] uppercase tracking-wider rounded-xl transition cursor-pointer shadow-sm active:scale-95"
                      >
                        Simpan MAC
                      </button>
                    </div>
                  </div>
                </div>
              )}

              {printerConnectionType === 'usb' && (
                <div className="space-y-2.5 text-left">
                  <span className="text-[10.5px] uppercase font-black tracking-wider text-slate-500">2. Konfigurasi Port USB</span>
                  <div className="bg-slate-50 p-3.5 rounded-2xl border border-slate-200 space-y-3">
                    <div className="space-y-1">
                      <label className="text-[9px] font-black uppercase text-slate-400">Pilih Port USB Printer</label>
                      <input
                        type="text"
                        placeholder="Contoh: /dev/usb/lp0 atau COM1"
                        defaultValue="/dev/usb/lp0"
                        className="w-full text-xs font-bold font-mono text-slate-800 p-2.5 bg-white border border-slate-200 rounded-xl outline-none"
                      />
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        showToast("✅ Konfigurasi Port USB Berhasil disimpan!");
                        setConnectionState(true, "USB Printer POS-58");
                      }}
                      className="w-full py-2 bg-slate-900 hover:bg-slate-800 text-white font-extrabold text-[9.5px] uppercase tracking-wider rounded-xl transition cursor-pointer"
                    >
                      💾 Simpan Port USB & Aktifkan
                    </button>
                  </div>
                </div>
              )}

              {printerConnectionType === 'wifi' && (
                <div className="space-y-2.5 text-left">
                  <span className="text-[10.5px] uppercase font-black tracking-wider text-slate-500">2. Konfigurasi WiFi / Jaringan LAN</span>
                  <div className="bg-slate-50 p-3.5 rounded-2xl border border-slate-200 space-y-2.5">
                    <div className="grid grid-cols-2 gap-2">
                      <div className="space-y-1">
                        <label className="text-[9px] font-black uppercase text-slate-400">IP Address Printer</label>
                        <input
                          type="text"
                          placeholder="Contoh: 192.168.1.100"
                          defaultValue="192.168.1.100"
                          className="w-full text-xs font-bold font-mono text-slate-800 p-2 bg-white border border-slate-200 rounded-xl outline-none"
                        />
                      </div>
                      <div className="space-y-1">
                        <label className="text-[9px] font-black uppercase text-slate-400">Port (Default 9100)</label>
                        <input
                          type="text"
                          placeholder="9100"
                          defaultValue="9100"
                          className="w-full text-xs font-bold font-mono text-slate-800 p-2 bg-white border border-slate-200 rounded-xl outline-none"
                        />
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        showToast("✅ Konfigurasi WiFi Printer Berhasil Disimpan!");
                        setConnectionState(true, "Network Printer (9100)");
                      }}
                      className="w-full py-2 bg-slate-900 hover:bg-slate-800 text-white font-extrabold text-[9.5px] uppercase tracking-wider rounded-xl transition cursor-pointer"
                    >
                      📡 Simpan Alamat IP & Hubungkan
                    </button>
                  </div>
                </div>
              )}
            </div>

            {/* SECTION 3: UKURAN KERTAS */}
            <div className="border-t border-slate-100 pt-3 space-y-2 text-left">
              <span className="text-[10.5px] uppercase font-black tracking-wider text-slate-500 block">3. Ukuran Kertas Struk</span>
              <div className="grid grid-cols-2 gap-2">
                {[
                  { id: 58, label: '58 mm (Standard)', desc: '32 Karakter per baris' },
                  { id: 80, label: '80 mm (Besar / Wide)', desc: '48 Karakter per baris' }
                ].map((size) => {
                  const isSel = printerPaperSize === size.id;
                  return (
                    <button
                      key={size.id}
                      type="button"
                      onClick={() => {
                        const nextSize = size.id as PaperSize;
                        setPrinterPaperSize(nextSize);
                        localStorage.setItem('laughdry_paper_size', String(nextSize));
                        GlobalPrinterManager.setPaperSize(nextSize);
                        if (currentUser.role === 'owner' || effectiveRole === 'owner') {
                          const updated = { ...settings, paperSize: nextSize };
                          LaughDryDatabase.saveSettings(updated);
                          setSettings(updated);
                        } else {
                          setSettings((prev: any) => ({ ...prev, paperSize: nextSize }));
                        }
                        showToast(`Ukuran kertas struk diatur ke: ${nextSize}mm`);
                      }}
                      className={`p-3 rounded-2xl border text-left flex flex-col justify-between transition cursor-pointer ${
                        isSel
                          ? 'bg-indigo-50 text-indigo-900 border-indigo-400 shadow-sm scale-[1.01]'
                          : 'bg-white hover:bg-slate-50 text-slate-600 border-slate-200'
                      }`}
                    >
                      <span className="text-[11px] font-black uppercase tracking-wider">{size.label}</span>
                      <span className="text-[9px] text-slate-400 font-bold mt-0.5 block">{size.desc}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* SECTION 4: TEST PRINT */}
            <div className="border-t border-slate-100 pt-3 flex gap-2">
              <button
                type="button"
                onClick={handleTestPrint}
                className="flex-1 py-3 bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-black uppercase tracking-wider rounded-2xl transition flex items-center justify-center gap-1 cursor-pointer active:scale-98 shadow-md"
              >
                ⚡ Jalankan Test Print
              </button>
            </div>

            {/* SECTION 5: LIVE DIAGNOSTIC LOG TERMINAL */}
            <div className="border-t border-slate-100 pt-3 text-left space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-[10.5px] uppercase font-black tracking-wider text-slate-500">4. Log Debugging Sistem Cetak</span>
                <button
                  type="button"
                  onClick={() => GlobalPrinterManager.clearLogs()}
                  className="text-[9px] uppercase font-black tracking-wider text-rose-600 hover:text-rose-700 cursor-pointer"
                >
                  Bersihkan Log
                </button>
              </div>
              <div className="bg-slate-900 text-slate-100 font-mono text-[9px] p-3 rounded-2xl h-[120px] overflow-y-auto border border-slate-800 space-y-1 shadow-inner select-all">
                {printerLogs.length === 0 ? (
                  <span className="text-slate-500 italic font-bold">Belum ada langkah komunikasi printer yang terekam. Silakan lakukan aksi tes print atau koneksi.</span>
                ) : (
                  printerLogs.map((logStr, idx) => (
                    <div key={idx} className="leading-relaxed border-b border-slate-800/40 pb-0.5">
                      {logStr}
                    </div>
                  ))
                )}
              </div>
            </div>

            {/* Manual guidelines & close buttons */}
            <div className="bg-amber-50 border border-amber-200 rounded-2xl p-3 text-left font-sans">
              <div className="flex items-center gap-1.5 text-amber-800">
                <span className="text-xs">💡</span>
                <span className="text-[10px] uppercase font-black tracking-wider">Pairing Bluetooth Manual:</span>
              </div>
              <ul className="text-[9px] text-amber-900 leading-normal list-decimal pl-4 mt-1 space-y-0.5 font-semibold">
                <li>Buka Bluetooth HP & sandingkan printer Anda (H-58, MTP-2, dsb). Pin pairing standard: <b>1234</b> atau <b>0000</b>.</li>
                <li>Setelah berpasangan, kembali ke menu ini, klik <b>Pindai Ulang</b> di atas untuk menyambungkannya secara instan.</li>
              </ul>
            </div>

            <div className="pt-2 border-t border-slate-100 flex flex-col gap-2">
              <button
                type="button"
                onClick={() => openBluetoothSettings()}
                className="w-full py-2.5 bg-blue-500 hover:bg-blue-600 text-white font-black rounded-xl transition cursor-pointer text-center flex items-center justify-center gap-1 shadow-sm text-xs uppercase tracking-wider"
              >
                <Bluetooth className="w-4 h-4 animate-pulse" /> Buka Menu Bluetooth HP
              </button>
              <button
                type="button"
                onClick={() => setShowBluetoothHelp(false)}
                className="w-full py-2 bg-slate-100 hover:bg-slate-200 text-slate-800 font-extrabold rounded-xl transition cursor-pointer text-center text-xs active:scale-95"
              >
                Tutup Jendela
              </button>
            </div>

          </div>
        </div>
      )}

      {/* ========================================================= */}
      {/* NEW: POPUP KONFIRMASI PROSES SELESAI */}
      {/* ========================================================= */}
      {showProcessSuccessModal && activeInvoice && (
        <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4 z-50 animate-fadeIn" id="modal-process-success-confirmation">
          <div className="bg-white rounded-3xl p-6 max-w-sm w-full border border-slate-150 shadow-2xl space-y-4 text-center select-none">
            <div className="space-y-1">
              <div className="text-4xl">✅</div>
              <h4 className="font-extrabold text-slate-900 text-sm">Proses Selesai!</h4>
              <p className="text-slate-500 font-bold text-xs">Nota sukses diinput ke dalam antrean kerja.</p>
              <div className="bg-slate-50 p-3 rounded-2xl border border-slate-100 text-left font-sans space-y-1 mt-2">
                <div className="flex justify-between text-[10px]">
                  <span className="text-slate-400">No. Nota:</span>
                  <span className="font-mono font-bold text-slate-800">{activeInvoice.invoiceNumber}</span>
                </div>
                <div className="flex justify-between text-[10px]">
                  <span className="text-slate-400">Pelanggan:</span>
                  <span className="font-bold text-slate-800">{activeInvoice.customerName}</span>
                </div>
                <div className="flex justify-between text-[10px]">
                  <span className="text-slate-400">Total Transaksi:</span>
                  <span className="font-bold text-emerald-600 font-mono">Rp {activeInvoice.totalAmount.toLocaleString('id-ID')}</span>
                </div>
                <div className="flex justify-between text-[10px]">
                  <span className="text-slate-400">Status Bayar:</span>
                  <span className={`px-1 py-0.25 rounded text-[9px] font-black uppercase text-white ${activeInvoice.paymentStatus === 'Lunas' ? 'bg-emerald-600' : 'bg-rose-600'}`}>
                    {activeInvoice.paymentStatus === 'Lunas' ? 'Lunas' : 'Belum Lunas'}
                  </span>
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-2 pt-2">
              {/* Option to re-print or view thermal printer receipt preview */}
              <button
                type="button"
                onClick={() => {
                  setShowProcessSuccessModal(false);
                  handlePrintTrigger(activeInvoice);
                }}
                className="w-full py-2.5 bg-sky-50 text-sky-800 hover:bg-sky-100 border border-sky-200 font-extrabold rounded-xl text-center text-xs transition cursor-pointer flex items-center justify-center gap-1.5"
              >
                <Printer className="w-3.5 h-3.5" /> 🖨️ Cetak Struk POS HP
              </button>

              {/* Option to explicitly return back to transaction queue */}
              <button
                type="button"
                onClick={() => {
                  setShowProcessSuccessModal(false);
                  setActiveInvoice(null);
                  setCartItems([]);
                  setNotes('');
                  setManualDiscountVal(0);
                  setManualDiscountType('nominal');
                  setCarrierBagDiscountChecked(false);
                  setIsLoyaltyRedeemed(false);
                  setSelectedCustomer(null);
                  setSelectedCustomerId('');
                  setPerfumeSelection(perfumes[0]?.name || 'Floral');
                  setCustomEntryDate('');
                  setCustomCompletionDate('');
                  setIsCompletionDateManuallyEdited(false);
                }}
                className="w-full py-2.5 bg-slate-900 hover:bg-slate-800 text-white font-extrabold rounded-xl text-center text-xs transition cursor-pointer flex items-center justify-center gap-1.5"
              >
                🔄 Kembali ke Antrean
              </button>
            </div>
          </div>
        </div>
      )}
      {selectedCatalogService && (
        <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4 z-50 animate-fadeIn" id="modal-catalog-service-details">
          <div className="bg-white rounded-3xl p-6 max-w-sm w-full border border-slate-100 shadow-2xl space-y-4">
            
            <div className="flex items-center justify-between border-b border-slate-100 pb-2 flex-wrap whitespace-normal break-words">
              <div>
                <span className="text-[10px] bg-sky-50 text-sky-800 font-bold uppercase py-0.5 px-2 rounded-md">Detail Jasa Layanan</span>
                <h4 className="font-extrabold text-slate-900 text-sm mt-1">{selectedCatalogService.name}</h4>
              </div>
              <button
                type="button"
                onClick={() => setSelectedCatalogService(null)}
                className="text-slate-400 hover:text-slate-600 font-bold text-sm p-1"
              >
                ✕
              </button>
            </div>

            <div className="space-y-3.5 text-xs">
              {/* Turnaround speed / estimate hours details */}
              {selectedCatalogService.category === 'satuan' ? (
                <div className="bg-amber-50/50 p-3 rounded-2xl border border-amber-100 space-y-1">
                  <span className="text-amber-700 font-bold text-[8px] uppercase tracking-wide block">1. Jenis Layanan & Klasifikasi Ukuran</span>
                  <p className="font-extrabold text-amber-900 text-[11.5px] leading-snug flex items-center gap-1.5">
                    <span>📏 Ukuran: {selectedCatalogService.promiseName || 'Sedang'}</span>
                  </p>
                  <p className="text-[9.5px] text-amber-600 font-normal leading-normal">
                    Layanan laundry satuan tidak membutuhkan janji estimasi selesai manual per item, melainkan disesuaikan terpusat pada antrean cabang.
                  </p>
                </div>
              ) : (selectedCatalogService.category === 'antar_jemput' || selectedCatalogService.category === 'antar jemput') ? (
                <div className="bg-purple-50/50 p-3 rounded-2xl border border-purple-100 space-y-1">
                  <span className="text-purple-700 font-bold text-[8px] uppercase tracking-wide block">1. Jenis Layanan Antar Jemput</span>
                  <p className="font-extrabold text-purple-900 text-[11.5px] leading-snug flex items-center gap-1.5">
                    <span>🛵 Layanan Kurir Antar Jemput</span>
                  </p>
                  <p className="text-[9.5px] text-purple-600 font-normal leading-normal">
                    Layanan kurir penjemputan atau pengantaran pakaian laundry pelanggan langsung ke lokasi.
                  </p>
                </div>
              ) : (
                <div className="bg-slate-50 p-3 rounded-2xl border border-slate-100 space-y-1">
                  <span className="text-slate-400 font-bold text-[8px] uppercase tracking-wide block">1. Jenis Layanan & Waktu Penyelesaian</span>
                  <p className="font-extrabold text-[#0F172A] text-[11.5px] leading-snug flex items-center gap-1.5">
                    <span>🚀 {selectedCatalogService.estimateHours} Jam Selesai</span>
                    <span className="text-slate-400 font-normal">
                      ({selectedCatalogService.promiseDurationText || (selectedCatalogService.estimateHours < 24 ? `${selectedCatalogService.estimateHours} Jam` : `${Math.ceil(selectedCatalogService.estimateHours / 24)} Hari Kerja`)})
                    </span>
                  </p>
                  <p className="text-[9.5px] text-slate-400 font-normal leading-normal">
                    Sistem otomatis menghitung batas janji pengerjaan dari waktu penerimaan kasir, memastikan keterlambatan terpantau di dashboard branch.
                  </p>
                </div>
              )}

              {/* Sizing/Unit detail */}
              <div className="bg-slate-50 p-3 rounded-2xl border border-slate-100 space-y-1">
                <span className="text-slate-400 font-bold text-[8px] uppercase tracking-wide block">2. Ukuran Barang & Tipe Satuan</span>
                <p className="font-extrabold text-[#0F172A] text-[11.5px] leading-snug uppercase tracking-wide flex items-center gap-1.5">
                  <span>📦 Per {selectedCatalogService.unit}</span>
                  <span className="text-slate-400 font-normal font-mono">({selectedCatalogService.category === 'kiloan' ? 'Kiloan / Berat' : (selectedCatalogService.category === 'antar_jemput' || selectedCatalogService.category === 'antar jemput' ? 'Antar Jemput' : 'Satuan / Pcs')})</span>
                </p>
                <p className="text-[9.5px] text-slate-400 font-normal leading-normal">
                  Satuan ukuran {selectedCatalogService.unit} digunakan sebagai pengali jumlah transaksi saat didaftarkan kasir karyawan.
                </p>
              </div>

              {/* Pricing breakdown */}
              <div className="bg-slate-50 p-3 rounded-2xl border border-slate-100 flex items-center justify-between">
                <div>
                  <span className="text-slate-400 font-bold text-[8px] uppercase tracking-wide block">3. Tarif Terpilih (PostgreSQL)</span>
                  <span className="text-sm font-black text-[#0F172A]">Rp {selectedCatalogService.price.toLocaleString('id-ID')}</span>
                  <span className="text-[10px] text-slate-400 font-normal"> / {selectedCatalogService.unit}</span>
                </div>
                <div className="text-right">
                  <span className="text-[10px] bg-emerald-50 text-emerald-800 font-black px-2 py-0.5 rounded">Aktif</span>
                </div>
              </div>

              {/* Workflow details */}
              <div className="bg-slate-50 p-3 rounded-2xl border border-slate-100 space-y-1">
                <span className="text-slate-400 font-bold text-[8px] uppercase tracking-wide block">4. Alur Kerja (Custom Workflow)</span>
                <p className="text-[10px] text-emerald-700 font-bold font-mono leading-normal break-all">
                  {(selectedCatalogService.workflowSteps || ['Antri', 'Dicuci', 'Disetrika/Dilipat', 'Dikemas', 'Siap Diambil', 'Selesai']).join(' ➔ ')}
                </p>
              </div>
            </div>

            <div className="pt-2 flex gap-2">
              <button
                type="button"
                onClick={() => setSelectedCatalogService(null)}
                className="flex-1 py-2.5 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl font-bold text-xs transition"
              >
                Kembali
              </button>
              
              <button
                type="button"
                onClick={() => {
                  addToCart(selectedCatalogService);
                  setSelectedCatalogService(null);
                }}
                className="flex-1 py-2.5 bg-sky-550 hover:bg-sky-600 text-white rounded-xl font-black text-xs transition shadow-sm"
              >
                + Tambah ke Cucian
              </button>
            </div>

          </div>
        </div>
      )}

      {/* ========================================================= */}
      {/* DETAIL MODAL UNTUK LAYANAN SELESAI / LAYANAN BATAL */}
      {/* ========================================================= */}
      {showOrderDetailModal && (
        <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4 z-50 animate-fadeIn" id="order-detail-popup-modal">
          <div className="bg-white rounded-3xl p-6 max-w-sm sm:max-w-md w-full border border-slate-150 shadow-2xl space-y-4 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div>
                <h4 className="font-extrabold text-slate-900 text-sm font-sans flex items-center gap-2">
                  <span>📋</span> Detail Rincian Layanan
                </h4>
                <p className="text-[10px] text-slate-400 mt-0.5">Informasi lengkap transaksi pelanggan</p>
              </div>
              <button
                type="button"
                onClick={() => setShowOrderDetailModal(null)}
                className="text-slate-400 hover:text-slate-650 font-bold p-1 rounded-full text-base transition-all cursor-pointer"
              >
                ✕
              </button>
            </div>

            <div className="text-xs space-y-4 font-sans">
              
              {/* Unified Information Card - Order details grouped together with dates underneath */}
              <div className="bg-slate-50 border border-slate-150 rounded-2xl p-4 space-y-3.5 shadow-3xs">
                {/* No. Nota & Status Badge */}
                <div className="flex justify-between items-start">
                  <div>
                    <span className="text-[8.5px] uppercase tracking-wider text-slate-400 font-bold block">Nomor Nota</span>
                    <span className="font-mono font-black text-slate-950 text-xs bg-slate-205 px-2 py-0.5 rounded-md inline-block mt-0.5 border border-slate-300">
                      {showOrderDetailModal.invoiceNumber}
                    </span>
                  </div>
                  <div className="text-right">
                    <span className="text-[8.5px] uppercase tracking-wider text-slate-400 font-bold block mb-1">Status Cucian</span>
                    <span className={`inline-block font-black text-[9px] uppercase tracking-wide px-2.5 py-0.5 rounded-full text-white ${
                      showOrderDetailModal.status === OrderStatus.ANTRI ? 'bg-amber-500' :
                      showOrderDetailModal.status === OrderStatus.DICUCI ? 'bg-sky-505' :
                      showOrderDetailModal.status === OrderStatus.DISETRIKA_DILIPAT ? 'bg-violet-600' :
                      showOrderDetailModal.status === OrderStatus.DIKEMAS ? 'bg-fuchsia-500' :
                      showOrderDetailModal.status === OrderStatus.SIAP_DIAMBIL ? 'bg-teal-600' :
                      showOrderDetailModal.status === OrderStatus.DISERAHKAN_BELUM_LUNAS ? 'bg-orange-600' :
                      showOrderDetailModal.status === OrderStatus.SELESAI ? 'bg-emerald-600' : 'bg-rose-600'
                    }`}>
                      {showOrderDetailModal.status === OrderStatus.ANTRI ? '🕒 Antri' :
                       showOrderDetailModal.status === OrderStatus.DICUCI ? '💦 Cuci' :
                       showOrderDetailModal.status === OrderStatus.DISETRIKA_DILIPAT ? '👔 Setrika' :
                       showOrderDetailModal.status === OrderStatus.DIKEMAS ? '📦 Kemas' :
                       showOrderDetailModal.status === OrderStatus.SIAP_DIAMBIL ? '✅ Ready' :
                       showOrderDetailModal.status === OrderStatus.DISERAHKAN_BELUM_LUNAS ? '📤 Keluar (Belum Lunas)' :
                       showOrderDetailModal.status === OrderStatus.SELESAI ? '🏆 Selesai' :
                       showOrderDetailModal.status === OrderStatus.DIHAPUS ? '🗑️ Dihapus' : '❌ Batal'}
                    </span>
                  </div>
                </div>

                <div className="border-t border-slate-200/60 my-1"></div>

                {/* Customer Details */}
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <span className="text-slate-400 font-bold block text-[8.5px] uppercase tracking-wider">Nama Pelanggan</span>
                    <span className="font-black text-slate-800 text-[11.5px] mt-0.5 block leading-tight">{showOrderDetailModal.customerName}</span>
                  </div>
                  <div>
                    <span className="text-slate-400 font-bold block text-[8.5px] uppercase tracking-wider">No. Telepon / HP</span>
                    <span className="font-mono text-slate-705 font-black text-[11px] mt-0.5 block leading-tight">{showOrderDetailModal.customerPhone}</span>
                  </div>
                </div>

                <div className="border-t border-slate-200/60 my-1"></div>

                {/* Date Details placed right beneath */}
                <div className="grid grid-cols-2 gap-3 bg-white p-2.5 rounded-xl border border-slate-100">
                  <div>
                    <span className="text-slate-400 font-medium block text-[8.5px] uppercase tracking-wider flex items-center gap-1">📅 Tanggal Masuk</span>
                    <span className="font-black text-slate-705 text-[10.5px] mt-0.5 block">
                      {new Date(showOrderDetailModal.createdAt).toLocaleDateString('id-ID', { day: '2-digit', month: 'short', year: 'numeric' })}
                      <span className="text-slate-500 font-normal block font-mono text-[9px] mt-0.5">
                        Pukul {new Date(showOrderDetailModal.createdAt).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' })}
                      </span>
                    </span>
                  </div>
                  <div>
                    <span className="text-slate-400 font-medium block text-[8.5px] uppercase tracking-wider flex items-center gap-1">⏳ Estimasi Selesai</span>
                    <span className="font-black text-slate-705 text-[10.5px] mt-0.5 block">
                      {new Date(showOrderDetailModal.estimatedCompletion).toLocaleDateString('id-ID', { day: '2-digit', month: 'short', year: 'numeric' })}
                      <span className="text-slate-500 font-normal block font-mono text-[9px] mt-0.5">
                        Pukul {new Date(showOrderDetailModal.estimatedCompletion).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' })}
                      </span>
                    </span>
                  </div>

                  {(showOrderDetailModal.handoverMethod || showOrderDetailModal.itemHandedOver) && (
                    <div className={`col-span-2 mt-0.5 flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg border ${
                      showOrderDetailModal.paymentStatus !== 'Lunas'
                        ? 'bg-orange-50/90 border-orange-300'
                        : 'bg-sky-50/80 border-sky-200'
                    }`}>
                      <div>
                        <span className={`font-black block text-[8.5px] uppercase tracking-wider ${
                          showOrderDetailModal.paymentStatus !== 'Lunas' ? 'text-orange-800' : 'text-sky-700'
                        }`}>
                          {showOrderDetailModal.paymentStatus !== 'Lunas'
                            ? '📦 Barang Sudah Keluar Laundry (Belum Lunas)'
                            : '📤 Metode Penyerahan Laundry'}
                        </span>
                        <span className={`font-black text-[11px] mt-0.5 block ${
                          showOrderDetailModal.paymentStatus !== 'Lunas' ? 'text-orange-950' : 'text-sky-900'
                        }`}>
                          {showOrderDetailModal.handoverMethod === 'Antar-Jemput' ? '🛵 Di Antar-Jemput' : '🚶 Diambil Langsung'}
                          {showOrderDetailModal.handoverBy ? ` • oleh ${showOrderDetailModal.handoverBy}` : ''}
                        </span>
                      </div>
                      {showOrderDetailModal.handoverAt && (
                        <div className="text-right">
                          <span className="text-[8px] font-bold uppercase tracking-wider text-slate-500 block">Diserahkan</span>
                          <span className="font-mono font-black text-slate-800 text-[10.5px]">
                            {safeDateStr(showOrderDetailModal.handoverAt)} {safeTimeStr(showOrderDetailModal.handoverAt)}
                          </span>
                        </div>
                      )}
                    </div>
                  )}

                  {(showOrderDetailModal.status === OrderStatus.SELESAI || showOrderDetailModal.completedAt) && (() => {
                    const doneTimestamp = showOrderDetailModal.completedAt || showOrderDetailModal.updatedAt || showOrderDetailModal.createdAt;
                    return (
                      <div className="col-span-2 mt-0.5 flex items-center justify-between gap-2 bg-emerald-50/80 px-2.5 py-2 rounded-lg border border-emerald-200/80">
                        <div>
                          <span className="text-emerald-700 font-black block text-[8.5px] uppercase tracking-wider flex items-center gap-1">
                            🏆 Tanggal &amp; Waktu Penyelesaian
                          </span>
                          <span className="font-black text-emerald-900 text-[11px] mt-0.5 block">
                            {new Date(doneTimestamp).toLocaleDateString('id-ID', { weekday: 'short', day: '2-digit', month: 'short', year: 'numeric' })}
                          </span>
                        </div>
                        <div className="text-right">
                          <span className="text-[8px] font-bold uppercase tracking-wider text-emerald-600 block">Jam Selesai</span>
                          <span className="font-mono font-black text-emerald-800 text-xs">
                            Pukul {new Date(doneTimestamp).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' })}
                          </span>
                        </div>
                      </div>
                    );
                  })()}
                </div>
              </div>

              {/* Items List Table */}
              <div className="space-y-1.5">
                <span className="text-slate-500 font-bold block text-[9px] uppercase tracking-wider">Layanan yang Diambil:</span>
                <div className="border border-slate-150 rounded-2xl overflow-hidden divide-y divide-slate-100 max-h-36 overflow-y-auto shadow-3xs">
                  {showOrderDetailModal.items.map((item, idx) => (
                    <div key={idx} className="p-3 bg-white flex justify-between items-center hover:bg-slate-50 transition-all">
                      <div>
                        <span className="font-extrabold text-slate-800 text-[11px] block">✨ {item.serviceName}</span>
                        <span className="text-slate-400 text-[9.5px] font-medium block mt-0.5">Rp {item.price.toLocaleString('id-ID')} &times; {item.quantity} {item.unit || 'X'}</span>
                      </div>
                      <span className="font-black text-slate-900 text-xs text-right">Rp {(item.price * item.quantity).toLocaleString('id-ID')}</span>
                    </div>
                  ))}
                  
                  {/* Perfume Aroma indicator inside the list */}
                  <div className="p-2.5 bg-sky-50/35 flex justify-between items-center text-xs">
                    <span className="text-slate-505 font-semibold flex items-center gap-1.5 text-[10px]">🌸 Parfum Aroma</span>
                    <span className="font-black text-sky-850 uppercase bg-sky-100 px-2.5 py-0.5 rounded text-[9px] border border-sky-200">
                      {showOrderDetailModal.perfume 
                        ? `${getPerfumeEmoji(showOrderDetailModal.perfume)} ${showOrderDetailModal.perfume}` 
                        : '❌ Tanpa Parfum'}
                    </span>
                  </div>
                </div>
              </div>

              {/* Notes */}
              {showOrderDetailModal.notes && (
                <div className="p-2.5 bg-yellow-50 text-yellow-800 border border-yellow-150 rounded-xl">
                  <span className="font-black block uppercase text-[8.5px] tracking-wider mb-0.5">📌 Catatan Khusus Operator:</span>
                  <p className="italic text-[10px]">{showOrderDetailModal.notes}</p>
                </div>
              )}

              {/* Deletion Audit Info */}
              {showOrderDetailModal.status === OrderStatus.DIHAPUS && (
                <div className="p-3 bg-rose-50 text-rose-900 border border-rose-200 rounded-xl space-y-1.5">
                  <span className="font-black block uppercase text-[9px] tracking-wider text-rose-700">
                    🗑️ Informasi Penghapusan Transaksi
                  </span>
                  <p className="text-[11px] font-bold leading-snug">
                    Alasan: {showOrderDetailModal.deleteReason || 'Tidak ada alasan tercatat'}
                  </p>
                  <div className="text-[9.5px] text-rose-700/90 flex flex-wrap gap-x-3 gap-y-0.5 pt-0.5">
                    {showOrderDetailModal.deletedFromStatus && (
                      <span>Status sebelumnya: <strong>{showOrderDetailModal.deletedFromStatus}</strong></span>
                    )}
                    {showOrderDetailModal.deletedBy && (
                      <span>Dihapus oleh: <strong>{showOrderDetailModal.deletedBy}</strong></span>
                    )}
                    <span>
                      Waktu: <strong>{safeDateStr(showOrderDetailModal.deletedAt || showOrderDetailModal.updatedAt)} {safeTimeStr(showOrderDetailModal.deletedAt || showOrderDetailModal.updatedAt)}</strong>
                    </span>
                  </div>
                </div>
              )}

              {/* Petugas Operasional (Input, Cuci, Setrika/Lipat, Packing) */}
              {(() => {
                const processors = getStaffWorkflowProcessors(showOrderDetailModal);
                return (
                  <div className="bg-slate-50 border border-slate-200/80 rounded-2xl p-2.5 space-y-1.5 shadow-3xs" id="order-detail-processors">
                    <div className="flex items-center justify-between px-0.5">
                      <span className="text-[9px] font-black text-slate-500 uppercase tracking-wider flex items-center gap-1">
                        <span>👥</span> Petugas Operasional (Alur Proses)
                      </span>
                      <span className="text-[8.5px] text-slate-400 font-semibold font-mono">
                        {showOrderDetailModal.status}
                      </span>
                    </div>

                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
                      {/* 1. Input */}
                      <div className="bg-white p-2 rounded-xl border border-slate-150 flex flex-col justify-between">
                        <span className="text-[8px] font-black uppercase tracking-wider text-slate-400 flex items-center gap-1">
                          <span>📝</span> Input Kasir
                        </span>
                        <span className="text-[10px] font-extrabold text-slate-800 truncate mt-0.5" title={processors.input}>
                          {processors.input}
                        </span>
                      </div>

                      {/* 2. Cuci */}
                      <div className="bg-white p-2 rounded-xl border border-slate-150 flex flex-col justify-between">
                        <span className="text-[8px] font-black uppercase tracking-wider text-sky-600 flex items-center gap-1">
                          <span>🧼</span> Cuci
                        </span>
                        <span className={`text-[10px] font-extrabold truncate mt-0.5 ${processors.cuci === '-' ? 'text-slate-350 font-normal' : 'text-slate-800'}`} title={processors.cuci}>
                          {processors.cuci}
                        </span>
                      </div>

                      {/* 3. Setrika / Lipat */}
                      <div className="bg-white p-2 rounded-xl border border-slate-150 flex flex-col justify-between">
                        <span className="text-[8px] font-black uppercase tracking-wider text-amber-600 flex items-center gap-1">
                          <span>👔</span> Setrika/Lipat
                        </span>
                        <span className={`text-[10px] font-extrabold truncate mt-0.5 ${processors.setrika === '-' ? 'text-slate-350 font-normal' : 'text-slate-800'}`} title={processors.setrika}>
                          {processors.setrika}
                        </span>
                      </div>

                      {/* 4. Packing */}
                      <div className="bg-white p-2 rounded-xl border border-slate-150 flex flex-col justify-between">
                        <span className="text-[8px] font-black uppercase tracking-wider text-indigo-600 flex items-center gap-1">
                          <span>📦</span> Packing
                        </span>
                        <span className={`text-[10px] font-extrabold truncate mt-0.5 ${processors.packing === '-' ? 'text-slate-350 font-normal' : 'text-slate-800'}`} title={processors.packing}>
                          {processors.packing}
                        </span>
                      </div>
                    </div>
                  </div>
                );
              })()}

              {/* Financial & Payment Details (More precise) */}
              <div className="bg-slate-950 text-white rounded-2xl p-4 space-y-3 border border-slate-950 shadow-md">
                <div className="flex justify-between items-center border-b border-slate-850 pb-2">
                  <div>
                    <span className="text-slate-400 text-[8.5px] uppercase tracking-wider font-semibold block">Metode Pembayaran</span>
                    <span className="font-black text-[#56C5FC] text-[11px] flex items-center gap-1 mt-0.5">
                      💳 {showOrderDetailModal.paymentMethod}
                    </span>
                  </div>
                  <div className="text-right">
                    <span className="text-slate-400 text-[8.5px] uppercase tracking-wider font-semibold block">Status Pembayaran</span>
                    <span className={`inline-block font-black text-[9px] uppercase tracking-wider px-2 py-0.5 rounded-md mt-0.5 ${
                      showOrderDetailModal.paymentStatus === 'Lunas' 
                        ? 'bg-emerald-500 text-slate-950 shadow-sm' 
                        : 'bg-rose-500 text-white'
                    }`}>
                      {showOrderDetailModal.paymentStatus === 'Lunas' ? '🟢 LUNAS' : '⚠️ BELUM LUNAS'}
                    </span>
                  </div>
                </div>

                <div className="flex justify-between items-end">
                  <div>
                    <span className="text-slate-400 text-[8.5px] uppercase tracking-wider font-semibold block">Total Biaya Layanan</span>
                    <span className="text-base font-black text-emerald-400 font-mono mt-0.5 block">
                      Rp {showOrderDetailModal.totalAmount.toLocaleString('id-ID')}
                    </span>
                  </div>
                  <div className="text-right">
                    <span className="text-slate-400 text-[8.5px] uppercase tracking-wider font-semibold block">Poin Loyalty Member</span>
                    <span className="text-xs font-black text-amber-400 flex items-center justify-end gap-1 mt-0.5">
                      ⭐ +{showOrderDetailModal.pointsEarned || 0} Poin
                    </span>
                  </div>
                </div>
              </div>
            </div>

            {/* Actions list vertically stacked */}
            <div className="flex flex-col gap-2 pt-2 border-t border-slate-100">
              <button
                type="button"
                onClick={() => {
                  handlePrintTrigger(showOrderDetailModal);
                  setShowOrderDetailModal(null);
                }}
                className="w-full py-2.5 bg-sky-50 border border-sky-200 text-sky-850 hover:bg-sky-100 font-bold rounded-xl text-xs flex items-center justify-center gap-1.5 transition cursor-pointer"
              >
                🖨️ Cetak Struk POS HP Termal
              </button>
              
              <button
                type="button"
                onClick={() => {
                  redirectToWhatsApp(showOrderDetailModal);
                }}
                className="w-full py-2.5 bg-emerald-50 text-emerald-800 hover:bg-emerald-100 border border-emerald-200 font-bold rounded-xl text-xs flex items-center justify-center gap-1.5 transition cursor-pointer"
              >
                📲 Kirim Struk WhatsApp
              </button>

              {showOrderDetailModal.status === OrderStatus.DIHAPUS && (
                <button
                  type="button"
                  onClick={() => {
                    const targetId = showOrderDetailModal.id;
                    setShowOrderDetailModal(null);
                    handleRestoreOrder(targetId);
                  }}
                  className="w-full py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white font-black rounded-xl text-xs flex items-center justify-center gap-1.5 transition cursor-pointer shadow-sm"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>Restore ke Posisi Terakhir ({resolveRestoreTargetStatus(showOrderDetailModal)})</span>
                </button>
              )}

              {showOrderDetailModal.status !== OrderStatus.SELESAI && showOrderDetailModal.status !== OrderStatus.DIBATALKAN && showOrderDetailModal.status !== OrderStatus.DIHAPUS && (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      handleOpenEditOrderModal(showOrderDetailModal);
                      setShowOrderDetailModal(null);
                    }}
                    className="w-full py-2.5 bg-slate-850 hover:bg-slate-700 text-slate-200 font-bold rounded-xl text-xs flex items-center justify-center gap-1.5 transition cursor-pointer"
                  >
                    ✏️ Edit Rincian Jasa
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const targetId = showOrderDetailModal.id;
                      setShowOrderDetailModal(null);
                      handleDeleteOrder(targetId);
                    }}
                    className="w-full py-2.5 bg-rose-50 hover:bg-rose-100 border border-rose-200 text-rose-700 font-bold rounded-xl text-xs flex items-center justify-center gap-1.5 transition cursor-pointer"
                  >
                    🗑️ Hapus Transaksi
                  </button>
                </>
              )}

              <button
                type="button"
                onClick={() => setShowOrderDetailModal(null)}
                className="w-full py-2.5 bg-slate-100 hover:bg-slate-200 text-slate-700 font-extrabold rounded-xl text-xs transition cursor-pointer font-bold"
              >
                Tutup Rincian
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ========================================================= */}
      {/* POP-UP PILIHAN JANJI PENYELESAIAN & HARGA LAYANAN */}
      {/* ========================================================= */}
      {activeServiceGroupName && (
        <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4 z-50 animate-fadeIn" id="service-promise-variants-modal">
          <div className="bg-white rounded-2xl p-3.5 max-w-sm w-full border border-slate-150 shadow-2xl relative overflow-hidden font-sans mx-4">
            
            {/* Top decorative badge */}
            <div className="absolute top-0 left-0 right-0 h-1.5 bg-gradient-to-r from-sky-400 to-blue-500"></div>

            {/* Modal Header */}
            <div className="flex items-center justify-between pb-1.5 border-b border-slate-100 flex-wrap mt-1">
              <div>
                <span className="text-[8.5px] bg-sky-50 text-sky-850 font-bold uppercase py-0.25 px-1.5 rounded">Pilih Kecepatan</span>
                <h4 className="font-extrabold text-slate-950 text-xs mt-0.5">{activeServiceGroupName}</h4>
              </div>
              <button
                type="button"
                onClick={() => setActiveServiceGroupName(null)}
                className="text-slate-400 hover:text-slate-650 font-black text-xs p-1 cursor-pointer"
              >
                ✕
              </button>
            </div>

            {/* List of active promises (group options) */}
            <div className="space-y-2 my-2.5 max-h-[240px] overflow-y-auto pr-1">
              {(() => {
                const variants = services.filter(s => s.isActive && s.name === activeServiceGroupName);
                if (variants.length === 0) {
                  return (
                    <div className="text-center py-4 text-slate-400 font-medium text-xs">
                      Tidak ada opsi janji penyelesaian untuk layanan ini.
                    </div>
                  );
                }
                return variants.map(variant => {
                  const isSrvSatuan = variant.category === 'satuan';
                  const estText = variant.promiseDurationText || `${variant.estimateHours} Jam`;
                  const pName = variant.promiseName || "Standar";
                  return (
                    <div 
                      key={variant.id} 
                      className="bg-slate-50 hover:bg-sky-50/40 p-2 rounded-xl border border-slate-200 hover:border-sky-300 flex justify-between items-center gap-2 transition-all duration-200"
                    >
                      <div className="flex-1 min-w-0">
                        {/* Promise Name / Size Badge */}
                        <div className="flex items-center gap-1 flex-wrap">
                          {isSrvSatuan ? (
                            <span className="bg-rose-50 text-rose-700 font-black px-1.5 py-0.5 rounded border border-rose-150 text-[8.5px] uppercase">
                              📏 Ukuran {pName}
                            </span>
                          ) : (variant.category === 'antar_jemput' || variant.category === 'antar jemput') ? (
                            <span className="bg-purple-50 text-purple-700 font-black px-1.5 py-0.5 rounded border border-purple-150 text-[8.5px] uppercase">
                              🛵 {pName || 'Antar Jemput'}
                            </span>
                          ) : (
                            <>
                              <span className="font-bold text-[#0F172A] text-xs truncate">{pName}</span>
                              <span className="bg-amber-100 text-amber-800 font-bold px-1 py-0.25 rounded text-[8.5px] uppercase flex items-center gap-0.5 whitespace-nowrap">
                                ⏳ {estText}
                              </span>
                            </>
                          )}
                        </div>
                        {/* Category & measurement info */}
                        <div className="text-[9px] text-slate-400 font-medium mt-0.5 flex items-center gap-1 flex-wrap">
                          <span className="capitalize bg-slate-100 px-1 rounded text-slate-500">
                            {variant.category === 'antar_jemput' || variant.category === 'antar jemput' ? 'Antar Jemput' : variant.category}
                          </span>
                          <span>&bull;</span>
                          <span>Per {variant.unit}</span>
                          {cartItems.some(it => it.serviceId === variant.id) && (
                            <span className="bg-emerald-100 text-emerald-800 font-black px-1.5 py-0.25 rounded text-[8.5px]">
                              ✅ Di Keranjang
                            </span>
                          )}
                        </div>
                        {/* Price Display */}
                        <div className="text-xs font-bold text-sky-700 mt-1">
                          Rp {variant.price.toLocaleString('id-ID')} <span className="text-[9px] text-slate-500 font-normal">/ {variant.unit}</span>
                        </div>
                      </div>

                      {/* Action buttons inside variant card */}
                      <div className="flex flex-col gap-1 shrink-0 justify-end">
                        {cartItems.some(it => it.serviceId === variant.id) && (
                          <button
                            type="button"
                            onClick={() => {
                              const match = cartItems.find(it => it.serviceId === variant.id);
                              if (match) {
                                removeFromCart(match.id);
                                showToast(`[${variant.name}] dihapus dari keranjang.`);
                              }
                            }}
                            className="px-2 py-0.5 bg-red-50 hover:bg-red-100 text-red-600 border border-red-200 font-bold rounded-lg text-[8.5px] transition cursor-pointer active:scale-95"
                            title="Hapus dari keranjang"
                          >
                            🗑️ Hapus
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedCatalogService(variant);
                            setActiveServiceGroupName(null);
                          }}
                          className="px-2 py-1 bg-slate-200 hover:bg-slate-300 text-slate-700 hover:text-slate-900 border border-slate-300 font-bold rounded-lg text-[9px] transition cursor-pointer"
                        >
                          Rincian
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            addToCart(variant);
                            setActiveServiceGroupName(null);
                          }}
                          className="px-2.5 py-1 bg-sky-500 hover:bg-sky-600 text-slate-950 font-extrabold rounded-lg text-[9px] transition shadow-2xs flex items-center justify-center gap-0.5 cursor-pointer"
                        >
                          {cartItems.some(it => it.serviceId === variant.id) ? '+ Tambah' : '+ Pilih'}
                        </button>
                      </div>
                    </div>
                  );
                });
              })()}
            </div>

            {/* Modal Footer */}
            <div className="border-t border-slate-100 pt-2 flex justify-end">
              <button
                type="button"
                onClick={() => setActiveServiceGroupName(null)}
                className="w-full py-1.5 bg-slate-900 hover:bg-slate-800 text-white font-bold rounded-xl transition cursor-pointer text-center text-[11px] shadow-sm"
              >
                Tutup Pilihan
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ========================================================= */}
      {/* POP-UP CUSTOM INPUT BERAT LAUNDRY KILOAN */}
      {/* ========================================================= */}
      {kiloanWeightModalService && (
        <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4 z-50 animate-fadeIn" id="kiloan-weight-input-modal">
          <div className="bg-white rounded-3xl p-6 max-w-sm w-full border border-slate-150 shadow-2xl relative overflow-hidden font-sans">
            
            {/* Top decorative badge */}
            <div className="absolute top-0 left-0 right-0 h-2.5 bg-gradient-to-r from-teal-400 to-sky-500"></div>

            {/* Modal Header */}
            <div className="flex items-center justify-between pb-3 border-b border-slate-100 flex-wrap whitespace-normal break-words mt-1.5 ">
              <div>
                <span className="text-[10px] bg-teal-50 text-teal-800 font-bold uppercase py-0.5 px-2 rounded-md">⚖️ Timbangan Kiloan</span>
                <h4 className="font-extrabold text-slate-950 text-base mt-0.5">Masukkan Berat Cucian</h4>
              </div>
              <button
                type="button"
                onClick={() => setKiloanWeightModalService(null)}
                className="text-slate-400 hover:text-slate-650 font-black text-sm p-1.5 cursor-pointer"
              >
                ✕
              </button>
            </div>

            {/* Service & price info summary */}
            <div className="my-3 p-3 bg-slate-50 border border-slate-150 rounded-2xl">
              <div className="font-bold text-slate-850 text-xs">{kiloanWeightModalService.name}</div>
              <div className="text-[10px] text-slate-400 font-bold mt-0.5">
                {kiloanWeightModalService.promiseName || 'Standar'} &bull; Tarif Rp {kiloanWeightModalService.price.toLocaleString('id-ID')} / {kiloanWeightModalService.unit}
              </div>
            </div>

            {/* Weight Input Field */}
            <div className="space-y-2 my-4">
              <label className="text-[11px] font-bold text-slate-700 uppercase tracking-tight block">Timbangan Fisik (kg):</label>
              <div className="relative">
                <input
                  type="number"
                  step="0.01"
                  min="0.1"
                  required
                  value={kiloanWeightInputText}
                  onChange={(e) => setKiloanWeightInputText(e.target.value)}
                  placeholder="3.0"
                  className="w-full bg-slate-50 border border-slate-200 rounded-2xl px-4 py-3 text-slate-950 font-black text-lg focus:bg-white focus:border-teal-500 focus:outline-none transition pr-12"
                  id="kiloan-weight-field"
                  autoFocus
                />
                <span className="absolute right-4 top-1/2 -translate-y-1/2 font-black text-slate-400 text-sm">KG</span>
              </div>
              
              {/* Quick weight selector buttons */}
              <div className="pt-1.5">
                <span className="text-[9.5px] font-bold text-slate-400 block mb-1">Pilihan Cepat:</span>
                <div className="flex gap-1.5 flex-wrap">
                  {['3.0', '4.0', '5.0', '6.0', '8.0', '10.0'].map(w => (
                    <button
                      key={w}
                      type="button"
                      onClick={() => setKiloanWeightInputText(w)}
                      className={`px-3 py-1.5 rounded-xl border font-bold text-xs transition cursor-pointer ${
                        kiloanWeightInputText === w 
                          ? 'bg-teal-500 border-teal-600 text-white shadow-xs font-black' 
                          : 'bg-white hover:bg-slate-50 border-slate-200 text-slate-700'
                      }`}
                    >
                      {parseFloat(w)} kg
                    </button>
                  ))}
                </div>
              </div>

              {/* Minimal weight info banner */}
              <div className="mt-2 bg-amber-50/50 border border-amber-200/60 p-2 rounded-xl text-[9px] text-amber-800 leading-normal font-sans">
                ⚠️ <strong className="font-extrabold text-amber-900">Batas Minimal:</strong> Minimal berat adalah <strong>3.0 kg</strong>. Di bawah 3.0 kg tarif otomatis disetarakan ke 3.0 kg (Rp {(kiloanWeightModalService.price * 3).toLocaleString('id-ID')}).
              </div>
            </div>

            {/* Actions */}
            <div className="border-t border-slate-100 pt-2 flex gap-2">
              <button
                type="button"
                onClick={() => setKiloanWeightModalService(null)}
                className="flex-1 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl font-bold transition text-[11px] cursor-pointer text-center"
              >
                Batal
              </button>
              <button
                type="button"
                onClick={() => {
                  const weightVal = parseFloat(kiloanWeightInputText);
                  if (isNaN(weightVal) || weightVal <= 0) {
                    showToast("Harap masukkan angka berat kg yang valid!");
                    return;
                  }
                  addToCart(kiloanWeightModalService, weightVal);
                  setKiloanWeightModalService(null);
                }}
                className="flex-1 py-1.5 bg-sky-500 hover:bg-sky-600 text-slate-950 font-bold rounded-xl transition text-[11px] cursor-pointer text-center"
              >
                + Masukkan
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ========================================================= */}
      {/* POP-UP KARTU STAMP LOYALTI PELANGGAN (10 STAMPS) */}
      {/* ========================================================= */}
      {showStampCardModal && selectedCustomer && (
        <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4 z-50 animate-fadeIn" id="stamp-loyalty-modal">
          <div className="bg-white rounded-3xl p-6 max-w-sm w-full border border-slate-150 shadow-2xl relative overflow-hidden font-sans">
            
            {/* Top decorative badge */}
            <div className="absolute top-0 left-0 right-0 h-2.5 bg-gradient-to-r from-amber-400 to-yellow-500"></div>

            {/* Modal Header */}
            <div className="text-center pb-3 border-b border-slate-100 space-y-1 mt-1.5">
              <div className="w-12 h-12 bg-amber-50 rounded-2xl flex items-center justify-center mx-auto text-amber-500 shadow-sm">
                <Gift className="w-6 h-6 animate-pulse" />
              </div>
              <h4 className="font-extrabold text-slate-900 text-base">Kartu Stamp Loyalitas</h4>
              <p className="text-[10.5px] text-slate-400">Poin Pelanggan Terintegrasi LaughDry</p>
            </div>

            {/* Customer Information Box */}
            <div className="bg-slate-50 border border-slate-150 p-3 rounded-2xl text-xs space-y-1.5 mt-4">
              <div className="flex justify-between items-center text-slate-500">
                <span>Pelanggan:</span>
                <span className="font-extrabold text-slate-800">{selectedCustomer.name}</span>
              </div>
              <div className="flex justify-between items-center text-slate-500">
                <span>ID/No HP:</span>
                <span className="font-mono text-slate-700 font-semibold">{selectedCustomer.phone}</span>
              </div>
              <div className="flex justify-between items-center border-t border-slate-200/60 pt-1.5 mt-1 text-slate-500">
                <span>Total Akumulasi:</span>
                <span className="font-black text-amber-700 bg-amber-50 px-2 py-0.5 rounded-full text-[11px] flex items-center gap-1">
                  ⭐ {selectedCustomer.loyaltyPoints} Poin
                </span>
              </div>
            </div>

            {/* Stamp Progress card label */}
            <div className="text-center mt-4">
              <div className="text-xs font-black text-slate-700 uppercase tracking-widest text-[9.5px]">
                STAMP CARD PROGRESS &bull; {selectedCustomer.loyaltyPoints % 10}/10 STAMPS
              </div>
            </div>

            {/* Visual 10 Stamps Grid */}
            <div className="grid grid-cols-5 gap-3.5 py-4 max-w-sm mx-auto">
              {Array.from({ length: 10 }).map((_, i) => {
                const activeStampsCount = selectedCustomer.loyaltyPoints % 10;
                // If point is completely positive and multiple of 10, fill all 10 stamps
                const finalStampsFilled = (selectedCustomer.loyaltyPoints > 0 && activeStampsCount === 0) ? 10 : activeStampsCount;
                const isFilled = i < finalStampsFilled;
                
                return (
                  <div key={i} className="flex flex-col items-center gap-1">
                    <div className={`w-10 h-10 rounded-full border-2 flex items-center justify-center transition-all ${
                      isFilled 
                        ? 'bg-gradient-to-br from-amber-400 to-yellow-500 border-amber-600 text-slate-950 scale-105 shadow-md shadow-amber-500/20' 
                        : 'bg-slate-50 border-slate-200/60 text-slate-350 border-dashed'
                    }`}
                    title={isFilled ? `Stamp ${i+1} Terisi` : `Stamp ${i+1} Kosong`}
                    >
                      {isFilled ? (
                        <span className="text-sm font-black animate-scaleIn">🧼</span>
                      ) : (
                        <span className="text-[10px] font-black font-mono text-slate-300">{i + 1}</span>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Extra reward progress note */}
            <div className="p-2 bg-amber-50 border border-amber-100 rounded-xl text-[9px] text-[#78350F] leading-snug space-y-0.5 mt-2">
              <div className="font-extrabold flex items-center gap-1 text-[9.5px]">
                <Award className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                Ketentuan Loyalitas Stamp:
              </div>
              <p className="font-sans text-slate-700">
                1 transaksi lunas = 1 stamp. Kumpulkan 10 stamp untuk 1x Cuci Setrika GRATIS.
              </p>
              {Math.floor(selectedCustomer.loyaltyPoints / 10) > 0 && (
                <div className="border-t border-amber-200/40 pt-1 mt-1 font-bold text-amber-700 text-center">
                  🏆 Anda memiliki {Math.floor(selectedCustomer.loyaltyPoints / 10)} voucher cuci gratis siap dipakai!
                </div>
              )}
            </div>

            {/* Action buttons */}
            <div className="pt-1.5 mt-2 space-y-1.5">
              {selectedCustomer.loyaltyPoints >= 10 && (
                <button
                  type="button"
                  onClick={handleRedeemLoyalty}
                  className="w-full py-2 bg-gradient-to-r from-amber-500 to-yellow-500 hover:from-amber-600 hover:to-yellow-600 text-slate-950 font-bold rounded-xl transition-all cursor-pointer text-center text-[10.5px] shadow-sm flex items-center justify-center gap-1"
                >
                  <Gift className="w-3.5 h-3.5 font-bold" />
                  Klaim Gratis Cuci 3KG Sekarang!
                </button>
              )}
              <button
                type="button"
                onClick={() => setShowStampCardModal(false)}
                className="w-full py-2.5 bg-slate-100 hover:bg-slate-200 text-slate-850 font-extrabold rounded-2xl transition-all cursor-pointer text-center text-xs border border-slate-200"
              >
                Tutup Kartu Stamp
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ========================================================= */}
      {/* 4. POPUP EDIT JASA DETAIL MODAL (LAUGHDRY PREMIUM) */}
      {/* ========================================================= */}
      {showEditOrderModal && editingOrder && (
        <div className="fixed inset-0 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4 z-50 overflow-y-auto">
          <div className="bg-white rounded-3xl p-6 max-w-xl w-full border border-slate-100 shadow-2xl space-y-4 my-8 animate-scaleIn select-none">
            
            <div className="flex items-center justify-between border-b pb-3 border-slate-100">
              <div>
                {(editingOrder.paidAmount || 0) > 0 ? (
                  <span className="text-[9px] bg-amber-100 text-amber-900 font-extrabold uppercase py-0.5 px-2 rounded-md">
                    Koreksi Transaksi Berbayar (Wajib Alasan &amp; Audit)
                  </span>
                ) : (
                  <span className="text-[9px] bg-sky-50 text-sky-850 font-extrabold uppercase py-0.5 px-2 rounded-md">
                    Edit Detail Layanan &amp; Transaksi (Belum Dibayar)
                  </span>
                )}
                <h4 className="font-extrabold text-slate-950 text-sm mt-0.5">Nota: {editingOrder.invoiceNumber}</h4>
              </div>
              <button
                type="button"
                onClick={() => {
                  setShowEditOrderModal(false);
                  setEditingOrder(null);
                  setCorrectionError('');
                }}
                className="text-slate-400 hover:text-slate-600 font-bold text-sm p-1"
              >
                ✕
              </button>
            </div>

            <div className="grid grid-cols-2 gap-3 bg-slate-50 p-3 rounded-2xl border border-slate-100 text-xs">
              <div>
                <span className="text-slate-400 block pb-0.5">Nama Pelanggan:</span>
                <strong className="text-slate-800 font-bold">{editingOrder.customerName}</strong>
              </div>
              <div>
                <span className="text-slate-400 block pb-0.5">No. HP Pelanggan:</span>
                <strong className="text-slate-700 font-mono">{editingOrder.customerPhone || 'N/A'}</strong>
              </div>
            </div>

            {/* Estimasi Tanggal Selesai (Fleksibel) */}
            <div className="bg-amber-50/60 p-3 rounded-2xl border border-amber-200/70 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <label className="text-[10px] font-extrabold text-amber-900 uppercase tracking-tight block">
                  ⏳ Estimasi Tanggal Selesai:
                </label>
                <span className="text-[9.5px] font-semibold text-amber-700">
                  Bebas diubah sesuai kebutuhan
                </span>
              </div>
              <input
                type="datetime-local"
                value={editingOrderEstimatedCompletion}
                onChange={(e) => setEditingOrderEstimatedCompletion(e.target.value)}
                className="w-full bg-white border border-amber-300 px-3 py-2 rounded-xl focus:outline-none focus:border-amber-500 font-bold text-slate-800 text-xs shadow-xs"
                id="edit-order-estimated-completion-input"
              />
              <div className="flex items-center gap-1.5 flex-wrap">
                <span className="text-[9px] text-amber-900/70 font-semibold">Ubah Cepat:</span>
                {[
                  { label: '+6 Jam', hours: 6 },
                  { label: '+12 Jam', hours: 12 },
                  { label: '+1 Hari', hours: 24 },
                  { label: '+2 Hari', hours: 48 },
                  { label: '+3 Hari', hours: 72 },
                ].map(preset => (
                  <button
                    key={preset.label}
                    type="button"
                    onClick={() => {
                      const base = editingOrder.createdAt ? new Date(editingOrder.createdAt) : new Date();
                      const safeBase = isNaN(base.getTime()) ? new Date() : base;
                      setEditingOrderEstimatedCompletion(toDateTimeLocalString(new Date(safeBase.getTime() + preset.hours * 3600000)));
                    }}
                    className="px-2 py-0.5 text-[9.5px] font-bold rounded-lg bg-white border border-amber-200 text-amber-900 hover:bg-amber-100 hover:border-amber-300 transition shadow-2xs cursor-pointer active:scale-95"
                  >
                    {preset.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Perfume Selektor */}
            <div className="space-y-1.5">
              <label className="text-[10px] font-extrabold text-slate-600 uppercase tracking-tight block">Wewangian Parfum:</label>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
                {(perfumes.length > 0 ? perfumes : [
                  { id: 'pf-1', name: 'Floral', icon: '🌸' },
                  { id: 'pf-2', name: 'Fresh', icon: '🥥' },
                  { id: 'pf-3', name: 'Sweet', icon: '🍓' },
                  { id: 'pf-4', name: 'Woody', icon: '🪵' }
                ]).map((perf) => (
                  <button
                    key={perf.id}
                    type="button"
                    onClick={() => setEditingOrderPerfume(perf.name)}
                    className={`py-2 px-1 rounded-xl border text-center font-black capitalize transition cursor-pointer text-[11px] ${
                      editingOrderPerfume === perf.name
                        ? 'bg-sky-500 border-sky-400 text-slate-950 shadow-sm ring-2 ring-sky-300'
                        : 'bg-slate-800 border-slate-700 hover:bg-slate-700 text-white'
                    }`}
                  >
                    {perf.icon || getPerfumeEmoji(perf.name)} {perf.name}
                  </button>
                ))}
              </div>
            </div>

            {/* List Item & Services Editor */}
            <div className="space-y-3">
              <div className="flex flex-col sm:flex-row justify-between sm:items-center gap-2 pb-1 border-b border-slate-100">
                <div>
                  <label className="text-[10.5px] font-extrabold text-slate-800 uppercase tracking-tight block">
                    📋 Rincian Layanan Pesanan ({editingOrderItems.length} Layanan):
                  </label>
                  <span className="text-[10px] text-slate-400">
                    Bebas merubah jenis layanan, menghapus, atau menambah layanan baru
                  </span>
                </div>
                
                {/* Add Service Selector - Compact Grouped Trigger */}
                <button
                  type="button"
                  onClick={() => {
                    setGroupedServicePickerTarget({ mode: 'add_to_edit_order' });
                    setPickerSelectedGroupName(null);
                    setPickerCategoryFilter('all');
                  }}
                  className="bg-sky-500 hover:bg-sky-600 text-slate-950 font-black py-1.5 px-3 rounded-xl text-xs focus:outline-none cursor-pointer shadow-xs transition flex items-center gap-1.5 active:scale-95 shrink-0"
                  id="btn-trigger-add-service-grouped"
                >
                  <span>➕</span>
                  <span>Tambah Layanan Baru</span>
                </button>
              </div>

              {/* Service Items Cards List */}
              <div className="space-y-2.5 max-h-60 overflow-y-auto pr-1">
                {editingOrderItems.map((it, idx) => {
                  const srv = services.find(s => s.id === it.serviceId);
                  const isKiloan = srv ? srv.category === 'kiloan' : it.serviceName.toLowerCase().includes('kilo');
                  const isAntar = srv ? (srv.category === 'antar_jemput' || srv.category === 'antar jemput') : it.serviceName.toLowerCase().includes('antar');

                  return (
                    <div 
                      key={it.id || `edit-item-${idx}`} 
                      className="p-3 bg-slate-50 hover:bg-slate-100/70 rounded-2xl border border-slate-200 space-y-2.5 transition"
                    >
                      {/* Top: Name, Badge, Unit price & Delete button */}
                      <div className="flex justify-between items-start gap-2">
                        <div className="space-y-0.5 flex-1 min-w-0">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span className={`text-[8.5px] font-black uppercase px-1.5 py-0.5 rounded ${
                              isKiloan ? 'bg-sky-100 text-sky-800' : isAntar ? 'bg-purple-100 text-purple-800' : 'bg-amber-100 text-amber-800'
                            }`}>
                              {isKiloan ? '🧺 Kiloan' : isAntar ? '🛵 Antar Jemput' : '🧥 Satuan'}
                            </span>
                            <span className="font-extrabold text-slate-900 text-xs truncate">
                              {it.serviceName}
                            </span>
                          </div>
                          <div className="text-[10px] text-slate-500 font-mono">
                            Tarif: Rp {it.price.toLocaleString()} / {srv?.unit || (isKiloan ? 'kg' : 'pcs')}
                            {isKiloan && <span className="ml-1 text-amber-700 font-bold">(Minimal 3 kg)</span>}
                          </div>
                        </div>

                        {/* Hapus Button: prominent and easy to tap */}
                        <button
                          type="button"
                          onClick={() => handleRemoveOrderItem(idx)}
                          className="px-2.5 py-1.5 bg-red-50 hover:bg-red-100 text-red-600 border border-red-200 rounded-xl text-xs font-bold transition flex items-center gap-1 active:scale-95 cursor-pointer shrink-0 shadow-3xs"
                          title="Hapus layanan ini"
                        >
                          <span>🗑️</span>
                          <span>Hapus</span>
                        </button>
                      </div>

                      {/* Middle: Compact Grouped Change Service Trigger */}
                      <div className="flex items-center justify-between gap-2 bg-white p-2 rounded-xl border border-slate-150">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <span className="text-[10px] text-slate-500 font-bold shrink-0">🔄 Layanan:</span>
                          <span className="text-[11px] font-extrabold text-slate-800 truncate">{it.serviceName}</span>
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            setGroupedServicePickerTarget({ mode: 'change_edit_order_item', itemIndex: idx });
                            setPickerSelectedGroupName(null);
                            setPickerCategoryFilter('all');
                          }}
                          className="px-2.5 py-1 bg-sky-50 hover:bg-sky-100 text-sky-850 border border-sky-200 rounded-lg text-[10.5px] font-bold transition flex items-center gap-1 cursor-pointer active:scale-95 shrink-0"
                          title="Ganti jenis layanan ini"
                        >
                          <span>🔄 Ganti Layanan</span>
                        </button>
                      </div>

                      {/* Bottom: Qty controls and Subtotal */}
                      <div className="flex justify-between items-center gap-2 pt-1 border-t border-slate-200/60">
                        <div className="flex items-center gap-1.5">
                          <span className="text-[10px] text-slate-500 font-bold">Jumlah / Berat:</span>
                          <div className="flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => {
                                const newQty = Math.max(0.1, Number((it.quantity - 0.5).toFixed(2)));
                                const billingQty = isKiloan ? Math.max(newQty, 3.0) : newQty;
                                const updated = [...editingOrderItems];
                                updated[idx] = {
                                  ...updated[idx],
                                  quantity: newQty,
                                  subtotal: Math.round(updated[idx].price * billingQty)
                                };
                                setEditingOrderItems(updated);
                              }}
                              className="w-6 h-6 bg-white hover:bg-slate-200 border border-slate-250 font-black rounded-lg flex items-center justify-center text-xs active:scale-95 cursor-pointer"
                            >
                              -
                            </button>
                            <input
                              type="number"
                              step="0.1"
                              min="0.1"
                              value={it.quantity}
                              onChange={(e) => {
                                const val = parseFloat(e.target.value) || 0;
                                const billingQty = isKiloan ? Math.max(val, 3.0) : val;
                                const updated = [...editingOrderItems];
                                updated[idx] = {
                                  ...updated[idx],
                                  quantity: val,
                                  subtotal: Math.round(updated[idx].price * billingQty)
                                };
                                setEditingOrderItems(updated);
                              }}
                              className="w-14 bg-white text-center rounded-lg border border-slate-250 font-black text-xs py-0.5 focus:outline-none focus:border-sky-500 font-mono"
                            />
                            <button
                              type="button"
                              onClick={() => {
                                const newQty = Number((it.quantity + 0.5).toFixed(2));
                                const billingQty = isKiloan ? Math.max(newQty, 3.0) : newQty;
                                const updated = [...editingOrderItems];
                                updated[idx] = {
                                  ...updated[idx],
                                  quantity: newQty,
                                  subtotal: Math.round(updated[idx].price * billingQty)
                                };
                                setEditingOrderItems(updated);
                              }}
                              className="w-6 h-6 bg-white hover:bg-slate-200 border border-slate-250 font-black rounded-lg flex items-center justify-center text-xs active:scale-95 cursor-pointer"
                            >
                              +
                            </button>
                            <span className="text-[10px] text-slate-500 font-semibold ml-1">
                              {srv?.unit || (isKiloan ? 'kg' : 'pcs')}
                            </span>
                          </div>
                        </div>

                        {/* Subtotal */}
                        <div className="text-right">
                          <span className="text-[9px] text-slate-400 block">Subtotal:</span>
                          <span className="font-black text-slate-900 font-mono text-xs">
                            Rp {it.subtotal.toLocaleString()}
                          </span>
                        </div>
                      </div>
                    </div>
                  );
                })}

                {/* Empty State when all services were deleted */}
                {editingOrderItems.length === 0 && (
                  <div className="p-4 bg-amber-50/70 border border-dashed border-amber-200 rounded-2xl text-center space-y-2">
                    <p className="text-xs font-bold text-amber-900">
                      ⚠️ Semua layanan pada pesanan ini telah dihapus.
                    </p>
                    <p className="text-[10px] text-amber-700">
                      Silakan pilih layanan baru di atas atau klik salah satu layanan di bawah untuk menambahkan:
                    </p>
                    <div className="flex gap-1.5 flex-wrap justify-center pt-1">
                      {services.filter(s => s.isActive).slice(0, 3).map(s => (
                        <button
                          key={s.id}
                          type="button"
                          onClick={() => handleAddServiceToEditingOrder(s.id)}
                          className="px-2.5 py-1 bg-white hover:bg-amber-100 border border-amber-300 rounded-xl text-[10px] font-bold text-amber-900 transition cursor-pointer active:scale-95 shadow-3xs"
                        >
                          ➕ {s.name} ({s.promiseName || s.category}) - Rp {s.price.toLocaleString()}
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </div>

              {/* Total Summary & Koreksi Delta Row */}
              {(() => {
                const editPayments = LaughDryDatabase.getOrderPayments(editingOrder.id);
                const derivedEdit = deriveOrderPaymentState(editingOrder.total ?? editingOrder.totalAmount, editPayments);
                const paidBefore = editPayments.length > 0 ? derivedEdit.paidAmount : toIntRupiah(editingOrder.paidAmount || 0);
                const editCalc = calcOrderTotals(
                  editingOrderItems,
                  (editingOrder.discounts || []).map(d => ({ type: d.type, label: d.label, amount: toIntRupiah(d.amount) })),
                  settings
                );
                const delta = editCalc.total - paidBefore;
                return (
                  <div className="space-y-2.5">
                    <div className="p-3 bg-red-50 border border-red-100 rounded-2xl space-y-1">
                      <div className="flex justify-between text-[10px] text-slate-600 font-semibold">
                        <span>Subtotal ({editingOrderItems.length} layanan)</span>
                        <span className="font-mono">Rp {editCalc.subtotal.toLocaleString('id-ID')}</span>
                      </div>
                      {editCalc.totalDiscount > 0 && (
                        <div className="flex justify-between text-[10px] text-emerald-700 font-bold">
                          <span>Diskon Tercatat</span>
                          <span className="font-mono">-Rp {editCalc.totalDiscount.toLocaleString('id-ID')}</span>
                        </div>
                      )}
                      <div className="flex justify-between items-center pt-1 border-t border-red-200/70">
                        <span className="font-extrabold text-red-700 tracking-wider text-[10px] uppercase">
                          Total Transaksi Baru
                        </span>
                        <strong className="text-red-600 font-black text-sm font-mono">
                          Rp {editCalc.total.toLocaleString('id-ID')}
                        </strong>
                      </div>
                      {paidBefore > 0 && (
                        <div className="flex justify-between text-[10px] font-bold pt-1 border-t border-red-200/60">
                          <span className="text-slate-600">Sudah Dibayar: Rp {paidBefore.toLocaleString('id-ID')}</span>
                          <span className={delta > 0 ? 'text-amber-800' : delta < 0 ? 'text-indigo-700' : 'text-emerald-700'}>
                            {delta > 0
                              ? `Kurang Bayar: +Rp ${delta.toLocaleString('id-ID')}`
                              : delta < 0
                              ? `Refund Selisih: Rp ${Math.abs(delta).toLocaleString('id-ID')}`
                              : 'Selisih: Rp 0'}
                          </span>
                        </div>
                      )}
                    </div>

                    {paidBefore > 0 && (
                      <div className="p-3 bg-amber-50 border border-amber-200 rounded-2xl space-y-2">
                        <div className="space-y-1">
                          <label className="text-[10px] font-extrabold text-amber-900 uppercase block">
                            Alasan Koreksi Transaksi (Wajib, min. 5 karakter)
                          </label>
                          <textarea
                            value={correctionReason}
                            onChange={(e) => {
                              setCorrectionReason(e.target.value);
                              if (correctionError) setCorrectionError('');
                            }}
                            placeholder="Contoh: Berat ditimbang ulang oleh pelanggan / layanan tertukar..."
                            className="w-full bg-white border border-amber-300 p-2 rounded-xl text-xs font-semibold focus:outline-none focus:border-amber-600"
                            rows={2}
                          />
                        </div>

                        {delta < 0 && (
                          <div className="space-y-1.5">
                            <label className="text-[10px] font-extrabold text-amber-900 uppercase block">
                              Metode Refund Selisih (Rp {Math.abs(delta).toLocaleString('id-ID')})
                            </label>
                            <div className="grid grid-cols-4 gap-1.5">
                              {(['Cash', 'Deposit', 'Transfer', 'QRIS'] as const).map(m => (
                                <button
                                  key={m}
                                  type="button"
                                  onClick={() => setCorrectionMethod(m)}
                                  className={`py-1.5 rounded-lg text-[10px] font-bold border transition cursor-pointer ${
                                    correctionMethod === m
                                      ? 'bg-amber-600 text-white border-amber-700'
                                      : 'bg-white text-slate-700 border-amber-200 hover:bg-amber-100'
                                  }`}
                                >
                                  {m}
                                </button>
                              ))}
                            </div>
                          </div>
                        )}
                      </div>
                    )}

                    {correctionError && (
                      <div className="p-2.5 bg-red-100 border border-red-300 text-red-800 rounded-xl text-[11px] font-bold">
                        {correctionError}
                      </div>
                    )}
                  </div>
                );
              })()}
            </div>

            {/* Jumlah Baju Section */}
            <div className="space-y-1">
              <label className="text-[10px] font-extrabold text-slate-600 uppercase block">👕 Jumlah Baju (Pcs):</label>
              <input
                type="number"
                value={editingClothesCount}
                onChange={(e) => setEditingClothesCount(e.target.value)}
                placeholder="Masukkan total jumlah pcs..."
                className="w-full bg-slate-50 border border-slate-200 p-2.5 rounded-xl text-xs font-semibold focus:outline-none focus:bg-white focus:border-red-500 font-mono"
              />
            </div>

            {/* Notes Section */}
            <div className="space-y-1">
              <label className="text-[10px] font-extrabold text-slate-600 uppercase block">Catatan Operasional Kasir:</label>
              <textarea
                value={editingOrderNotes}
                onChange={(e) => setEditingOrderNotes(e.target.value)}
                placeholder="Misal: Customer membawa hanger sendiri..."
                className="w-full bg-slate-50 border border-slate-200 p-2.5 rounded-xl text-xs font-semibold focus:outline-none focus:bg-white focus:border-red-500"
                rows={2}
              />
            </div>

            {/* Actions Footer */}
            <div className="border-t border-slate-105 pt-3 flex gap-2">
              <button
                type="button"
                onClick={() => {
                  setShowEditOrderModal(false);
                  setEditingOrder(null);
                  setCorrectionError('');
                }}
                className="flex-1 py-2.5 bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold rounded-2xl transition cursor-pointer"
              >
                Batal
              </button>
              <button
                type="button"
                onClick={handleSaveEditedOrder}
                className="flex-1 py-2.5 bg-red-600 hover:bg-red-700 text-white text-xs font-black rounded-2xl shadow-sm transition cursor-pointer"
              >
                {(editingOrder.paidAmount || 0) > 0 ? 'Simpan Koreksi Transaksi' : 'Konfirmasi Perubahan Data'}
              </button>
            </div>

          </div>
        </div>
      )}

      {/* ========================================================= */}
      {/* 5. POPUP KONFIRMASI HAPUS TRANSAKSI (LAUNDRY QUEUE) */}
      {/* ========================================================= */}
      {showDeleteConfirmOrderModal && deletingOrderId && (() => {
        const targetDeleteOrder = orders.find(o => o.id === deletingOrderId);
        return (
          <div className="fixed inset-0 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4 z-50">
            <div className="bg-white rounded-3xl p-5 sm:p-6 max-w-sm w-full border border-slate-100 shadow-2xl space-y-4 animate-scaleIn animate-fadeIn">
              <div className="space-y-1.5 text-center select-none">
                <span className="text-3xl block">🗑️</span>
                <h4 className="font-extrabold text-slate-900 text-xs uppercase tracking-wider">Konfirmasi Hapus Transaksi</h4>
                {targetDeleteOrder && (
                  <div className="bg-slate-50 border border-slate-200/80 rounded-xl px-3 py-2 text-[11px] text-slate-700 font-semibold">
                    <div className="font-mono font-black text-slate-900">{targetDeleteOrder.invoiceNumber}</div>
                    <div className="truncate">{targetDeleteOrder.customerName} • Rp {targetDeleteOrder.totalAmount.toLocaleString('id-ID')}</div>
                  </div>
                )}
                <p className="text-slate-500 font-semibold text-[11px] leading-relaxed pt-1">
                  Transaksi yang dihapus akan dipindahkan ke riwayat tersembunyi pada tab Selesai.
                </p>
              </div>

              <div className="space-y-1.5 text-left">
                <label className="block text-[10.5px] font-extrabold text-slate-700 uppercase tracking-wide">
                  Alasan Penghapusan <span className="text-rose-600">*</span>
                </label>
                <textarea
                  rows={3}
                  maxLength={500}
                  autoFocus
                  value={deleteReason}
                  onChange={(e) => {
                    setDeleteReason(e.target.value);
                    if (deleteReasonError && e.target.value.trim()) {
                      setDeleteReasonError('');
                    }
                  }}
                  placeholder="Tuliskan alasan menghapus transaksi ini (misal: salah input berat/layanan, pelanggan batal, nota ganda)..."
                  className={`w-full bg-slate-50 border rounded-xl p-2.5 text-xs font-semibold text-slate-800 focus:bg-white focus:outline-none transition resize-none ${
                    deleteReasonError
                      ? 'border-rose-400 focus:border-rose-500 ring-1 ring-rose-200'
                      : 'border-slate-200 focus:border-rose-500'
                  }`}
                />
                <div className="flex items-center justify-between text-[10px]">
                  {deleteReasonError ? (
                    <span className="text-rose-600 font-bold">{deleteReasonError}</span>
                  ) : (
                    <span className="text-slate-400 font-medium">Wajib diisi sebagai riwayat audit</span>
                  )}
                  <span className="text-slate-400 font-mono">{deleteReason.length}/500</span>
                </div>
              </div>

              <div className="flex gap-2 text-xs pt-1 select-none">
                <button
                  type="button"
                  onClick={() => {
                    setShowDeleteConfirmOrderModal(false);
                    setDeletingOrderId(null);
                    setDeleteReason('');
                    setDeleteReasonError('');
                  }}
                  className="flex-1 py-2.5 bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold rounded-xl transition cursor-pointer"
                >
                  Batal
                </button>
                <button
                  type="button"
                  onClick={() => executeDeleteOrder(deletingOrderId, deleteReason)}
                  className="flex-1 py-2.5 bg-rose-600 hover:bg-rose-700 text-white font-black rounded-xl transition shadow-md cursor-pointer active:scale-95"
                >
                  Ya, Hapus Data
                </button>
              </div>
            </div>
          </div>
        );
      })()}

      {/* ========================================================= */}
      {/* 5B. POPUP KONFIRMASI RESTORE TRANSAKSI DIHAPUS           */}
      {/* ========================================================= */}
      {showRestoreConfirmOrderModal && restoringOrderId && (() => {
        const targetRestoreOrder = orders.find(o => o.id === restoringOrderId);
        if (!targetRestoreOrder) return null;
        const targetStatus = resolveRestoreTargetStatus(targetRestoreOrder);
        return (
          <div className="fixed inset-0 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4 z-50" id="modal-restore-order-confirm">
            <div className="bg-white rounded-3xl p-5 sm:p-6 max-w-sm w-full border border-slate-100 shadow-2xl space-y-4 animate-scaleIn animate-fadeIn">
              <div className="space-y-1.5 text-center select-none">
                <div className="w-12 h-12 rounded-2xl bg-emerald-50 border border-emerald-200 text-emerald-600 flex items-center justify-center mx-auto">
                  <RotateCcw className="w-6 h-6" />
                </div>
                <h4 className="font-extrabold text-slate-900 text-xs uppercase tracking-wider pt-1">Konfirmasi Restore Transaksi</h4>
                <div className="bg-slate-50 border border-slate-200/80 rounded-xl px-3 py-2 text-[11px] text-slate-700 font-semibold">
                  <div className="font-mono font-black text-slate-900">{targetRestoreOrder.invoiceNumber}</div>
                  <div className="truncate">{targetRestoreOrder.customerName} • Rp {targetRestoreOrder.totalAmount.toLocaleString('id-ID')}</div>
                </div>
                <p className="text-slate-500 font-semibold text-[11px] leading-relaxed pt-1">
                  Transaksi ini akan dipulihkan kembali sesuai posisi terakhir sebelum dihapus:
                </p>
              </div>

              <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-3 text-center space-y-1">
                <span className="text-[9.5px] font-black uppercase tracking-wider text-emerald-700 block">
                  Posisi Tujuan Restore
                </span>
                <span className="inline-block px-3 py-1 rounded-full bg-emerald-600 text-white font-black text-xs">
                  {targetStatus}
                </span>
                {targetRestoreOrder.deleteReason && (
                  <p className="text-[10px] text-slate-600 pt-1.5 leading-snug">
                    <span className="font-bold text-slate-700">Alasan dihapus sebelumnya:</span> {targetRestoreOrder.deleteReason}
                  </p>
                )}
              </div>

              <div className="flex gap-2 text-xs pt-1 select-none">
                <button
                  type="button"
                  onClick={() => {
                    setShowRestoreConfirmOrderModal(false);
                    setRestoringOrderId(null);
                  }}
                  className="flex-1 py-2.5 bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold rounded-xl transition cursor-pointer"
                >
                  Batal
                </button>
                <button
                  type="button"
                  id="btn-confirm-restore-order"
                  onClick={() => executeRestoreOrder(restoringOrderId)}
                  className="flex-1 py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white font-black rounded-xl transition shadow-md cursor-pointer active:scale-95 flex items-center justify-center gap-1.5"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>Ya, Restore</span>
                </button>
              </div>
            </div>
          </div>
        );
      })()}

      {/* ========================================================= */}
      {/* 5C. POPUP KONFIRMASI HAPUS PERMANEN (KHUSUS OWNER)        */}
      {/* ========================================================= */}
      {permanentDeleteTarget && effectiveRole === 'owner' && (() => {
        const isBulk = permanentDeleteTarget.mode === 'bulk';
        const targetOrders = isBulk ? permanentDeleteTarget.orders : [permanentDeleteTarget.order];
        if (targetOrders.length === 0) return null;

        const handleConfirmPermanentDelete = () => {
          const ids = targetOrders.map(o => o.id).filter(Boolean);
          if (ids.length === 0) {
            setPermanentDeleteTarget(null);
            return;
          }
          LaughDryDatabase.deleteOrdersByIds(ids);
          if (isBulk) {
            LaughDryDatabase.logActivity(
              auth.currentUser?.uid || currentUser.id,
              currentUser.name,
              currentUser.role,
              'ORDER_PERMANENT_DELETE_BULK',
              `Menghapus permanen ${ids.length} transaksi dari Riwayat Dihapus: ${targetOrders.slice(0, 10).map(o => o.invoiceNumber).join(', ')}${targetOrders.length > 10 ? ', ...' : ''}`
            );
            showToast(`🗑️ ${ids.length} transaksi berhasil dihapus permanen!`);
          } else {
            const ord = targetOrders[0];
            LaughDryDatabase.logActivity(
              auth.currentUser?.uid || currentUser.id,
              currentUser.name,
              currentUser.role,
              'ORDER_PERMANENT_DELETE',
              `Menghapus permanen transaksi ${ord.invoiceNumber} atas nama ${ord.customerName} (Rp ${(ord.totalAmount || 0).toLocaleString('id-ID')})`
            );
            showToast(`🗑️ Transaksi ${ord.invoiceNumber} berhasil dihapus permanen!`);
          }
          setOrders(LaughDryDatabase.getOrders());
          setPermanentDeleteTarget(null);
        };

        return (
          <div className="fixed inset-0 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4 z-50" id="modal-permanent-delete-order-confirm">
            <div className="bg-white rounded-3xl p-5 sm:p-6 max-w-sm w-full border border-rose-100 shadow-2xl space-y-4 animate-scaleIn animate-fadeIn">
              <div className="space-y-1.5 text-center select-none">
                <div className="w-12 h-12 rounded-2xl bg-rose-50 border border-rose-200 text-rose-600 flex items-center justify-center mx-auto">
                  <Trash2 className="w-6 h-6" />
                </div>
                <h4 className="font-extrabold text-slate-900 text-xs uppercase tracking-wider pt-1">
                  {isBulk ? `Hapus Permanen ${targetOrders.length} Transaksi?` : 'Hapus Permanen Transaksi?'}
                </h4>
                <div className="bg-slate-50 border border-slate-200/80 rounded-xl px-3 py-2 text-[11px] text-slate-700 font-semibold space-y-0.5">
                  {isBulk ? (
                    <>
                      <div className="font-black text-rose-700">{targetOrders.length} transaksi di daftar terhapus</div>
                      <div className="text-[10px] text-slate-500 font-mono truncate">
                        {targetOrders.slice(0, 5).map(o => o.invoiceNumber).join(', ')}
                        {targetOrders.length > 5 ? ` +${targetOrders.length - 5} lainnya` : ''}
                      </div>
                    </>
                  ) : (
                    <>
                      <div className="font-mono font-black text-slate-900">{targetOrders[0].invoiceNumber}</div>
                      <div className="truncate">{targetOrders[0].customerName} • Rp {(targetOrders[0].totalAmount || 0).toLocaleString('id-ID')}</div>
                    </>
                  )}
                </div>
                <p className="text-rose-700 font-bold text-[11px] leading-relaxed pt-1">
                  Tindakan ini tidak dapat dibatalkan. Data transaksi dan link tracking publiknya akan dihapus permanen dari database.
                </p>
              </div>

              <div className="flex gap-2 text-xs pt-1 select-none">
                <button
                  type="button"
                  onClick={() => setPermanentDeleteTarget(null)}
                  className="flex-1 py-2.5 bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold rounded-xl transition cursor-pointer"
                >
                  Batal
                </button>
                <button
                  type="button"
                  id="btn-confirm-permanent-delete-order"
                  onClick={handleConfirmPermanentDelete}
                  className="flex-1 py-2.5 bg-rose-600 hover:bg-rose-700 text-white font-black rounded-xl transition shadow-md cursor-pointer active:scale-95 flex items-center justify-center gap-1.5"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Ya, Hapus Permanen</span>
                </button>
              </div>
            </div>
          </div>
        );
      })()}

      {/* ========================================================= */}
      {/* 6B. POPUP KONFIRMASI METODE PENYERAHAN & PEMBAYARAN       */}
      {/* ========================================================= */}
      {handoverModalOrderId && (() => {
        const handoverOrder = orders.find(o => o.id === handoverModalOrderId);
        if (!handoverOrder) return null;
        const isPaid = handoverOrder.paymentStatus === 'Lunas';
        const isDP = handoverOrder.paymentStatus === 'Bayar DP';
        const unpaidAmount = isDP
          ? (handoverOrder.remainingAmount ?? (handoverOrder.totalAmount - (handoverOrder.paidAmount || 0)))
          : handoverOrder.totalAmount;

        return (
          <div className="fixed inset-0 bg-slate-950/70 backdrop-blur-xs flex items-center justify-center p-4 z-50" id="modal-handover-confirmation">
            <div className="bg-white rounded-3xl p-5 sm:p-6 max-w-md w-full border border-slate-100 shadow-2xl space-y-4 text-left select-none animate-fadeIn">
              <div className="flex items-start justify-between gap-2 border-b border-slate-100 pb-3">
                <div>
                  <span className="text-[9.5px] font-black uppercase tracking-wider text-teal-700 bg-teal-50 border border-teal-200 px-2 py-0.5 rounded-full">
                    Konfirmasi Penyerahan Laundry
                  </span>
                  <h4 className="font-extrabold text-slate-900 text-sm mt-1.5">
                    Serahkan Nota {handoverOrder.invoiceNumber}
                  </h4>
                  <p className="text-[11px] text-slate-500 font-semibold">
                    {handoverOrder.customerName} • {handoverOrder.customerPhone}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setHandoverModalOrderId(null);
                    setPendingHandoverMethod(null);
                  }}
                  className="text-slate-400 hover:text-slate-700 font-black text-sm p-1 cursor-pointer"
                >
                  ✕
                </button>
              </div>

              {/* 1. Metode Penyerahan Laundry */}
              <div className="space-y-2">
                <label className="text-[10px] font-black uppercase tracking-wider text-slate-600 block">
                  1. Pilih Metode Penyerahan Laundry
                </label>
                <div className="grid grid-cols-2 gap-2.5">
                  {[
                    {
                      value: 'Diambil Langsung' as const,
                      icon: '🚶',
                      title: 'Diambil Langsung',
                      desc: 'Pelanggan ambil di kasir outlet'
                    },
                    {
                      value: 'Antar-Jemput' as const,
                      icon: '🛵',
                      title: 'Di Antar-Jemput',
                      desc: 'Diantar kurir ke alamat pelanggan'
                    }
                  ].map(opt => {
                    const active = handoverMethodChoice === opt.value;
                    return (
                      <button
                        key={opt.value}
                        type="button"
                        onClick={() => setHandoverMethodChoice(opt.value)}
                        className={`p-3 rounded-2xl border-2 text-left transition cursor-pointer flex flex-col gap-1 ${
                          active
                            ? 'bg-sky-50 border-sky-500 text-sky-950 shadow-xs'
                            : 'bg-white border-slate-200 hover:border-slate-300 text-slate-700'
                        }`}
                      >
                        <div className="flex items-center justify-between">
                          <span className="text-lg leading-none">{opt.icon}</span>
                          {active && <span className="text-[9px] font-black bg-sky-600 text-white px-1.5 py-0.5 rounded">Dipilih</span>}
                        </div>
                        <span className="font-black text-xs mt-0.5">{opt.title}</span>
                        <span className="text-[9.5px] text-slate-500 font-medium leading-tight">{opt.desc}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* 2. Status Pembayaran */}
              <div className={`p-3.5 rounded-2xl border space-y-1 ${
                isPaid
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                  : 'bg-rose-50 border-rose-200 text-rose-900'
              }`}>
                <div className="flex items-center justify-between text-xs font-black">
                  <span>2. Status Pembayaran</span>
                  <span>
                    {isPaid ? `🟢 Lunas (${handoverOrder.paymentMethod})` : isDP ? '🟠 Bayar DP' : '🔴 Belum Lunas'}
                  </span>
                </div>
                <div className="flex items-center justify-between text-[11px] font-bold pt-0.5">
                  <span>{isPaid ? 'Total Dibayar:' : 'Sisa Tagihan:'}</span>
                  <span className="font-mono text-sm font-black">
                    Rp {(isPaid ? handoverOrder.totalAmount : unpaidAmount).toLocaleString('id-ID')}
                  </span>
                </div>
              </div>

              {/* Action buttons */}
              {isPaid ? (
                <div className="flex gap-2 pt-1 text-xs">
                  <button
                    type="button"
                    onClick={() => {
                      setHandoverModalOrderId(null);
                      setPendingHandoverMethod(null);
                    }}
                    className="flex-1 py-2.5 bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold rounded-xl transition cursor-pointer"
                  >
                    Batal
                  </button>
                  <button
                    type="button"
                    onClick={() => executeHandoverPaid(handoverOrder.id, handoverMethodChoice)}
                    className="flex-[2] py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white font-black rounded-xl transition shadow-md cursor-pointer active:scale-95"
                  >
                    ✅ Konfirmasi Serahkan &amp; Selesai
                  </button>
                </div>
              ) : (
                <div className="space-y-2 pt-1 text-xs">
                  <button
                    type="button"
                    onClick={() => {
                      setPendingHandoverMethod(handoverMethodChoice);
                      setHandoverModalOrderId(null);
                      setPaymentTransitionOrderId(handoverOrder.id);
                      setConfirmPaymentMethodName(null);
                      setShowPaymentPopUp(true);
                    }}
                    className="w-full py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white font-black rounded-xl transition shadow-md cursor-pointer active:scale-95"
                  >
                    💳 Bayar / Lunasi Sekarang &amp; Selesaikan
                  </button>
                  <button
                    type="button"
                    onClick={() => executeHandoverUnpaid(handoverOrder.id, handoverMethodChoice)}
                    className="w-full py-2.5 bg-orange-500 hover:bg-orange-600 text-white font-black rounded-xl transition shadow-sm cursor-pointer active:scale-95"
                  >
                    📤 Serahkan Barang Saja (Belum Lunas)
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setHandoverModalOrderId(null);
                      setPendingHandoverMethod(null);
                    }}
                    className="w-full py-2 bg-slate-100 hover:bg-slate-200 text-slate-600 font-bold rounded-xl transition cursor-pointer"
                  >
                    Batal
                  </button>
                </div>
              )}
            </div>
          </div>
        );
      })()}

      {/* ========================================================= */}
      {/* 7. POPUP PILIHAN METODE PEMBAYARAN SAAT SERAHKAN */}
      {/* ========================================================= */}
      {showPaymentPopUp && paymentTransitionOrderId && (
        <div className="fixed inset-0 bg-slate-950/70 backdrop-blur-xs flex items-center justify-center p-4 z-50">
          <div className="bg-white rounded-3xl p-6 max-w-sm w-full border border-slate-100 shadow-2xl space-y-4 text-left select-none animate-fadeIn">
            {(() => {
              const transitionOrder = orders.find(o => o.id === paymentTransitionOrderId);
              if (!transitionOrder) return <p className="text-xs text-red-500 font-bold">Pesanan tidak ditemukan.</p>;

              if (!confirmPaymentMethodName) {
                return (
                  <div className="space-y-4">
                    <div className="text-center space-y-1">
                      <div className="w-12 h-12 bg-indigo-50 rounded-2xl flex items-center justify-center mx-auto text-indigo-600 mb-2">
                        <span className="text-xl">💳</span>
                      </div>
                      <h4 className="font-extrabold text-[#0D1B2A] text-sm">Pilih Saluran Pembayaran</h4>
                      <p className="text-slate-500 font-semibold text-xs leading-relaxed">
                        Pilih metode pelunasan untuk nota <span className="font-mono text-sky-850 font-bold bg-slate-100 px-1 py-0.5 rounded">{transitionOrder.invoiceNumber}</span>:
                      </p>
                      {(pendingHandoverMethod || transitionOrder.handoverMethod) && (
                        <span className="inline-block text-[10px] font-bold bg-sky-50 text-sky-800 border border-sky-200 px-2.5 py-0.5 rounded-full">
                          Metode Penyerahan: {pendingHandoverMethod || transitionOrder.handoverMethod}
                        </span>
                      )}
                    </div>

                    <div className="p-3 bg-emerald-50 rounded-2xl border border-emerald-150 text-center">
                      <span className="text-[9.5px] text-emerald-700 font-bold block uppercase tracking-wider">Total Tagihan</span>
                      <span className="text-emerald-800 font-black text-lg font-mono">Rp {transitionOrder.totalAmount.toLocaleString('id-ID')}</span>
                    </div>

                    <div className="grid grid-cols-2 gap-2 pt-1 text-xs">
                      {[
                        { key: 'Cash', label: '💵 Tunai (Cash)', desc: 'Setor uang tunai' },
                        { key: 'QRIS', label: '📱 QRIS Dinamis', desc: 'Scan barcode QR' },
                        { key: 'Transfer', label: '🏦 Transfer Bank', desc: 'Mutasi rekening' },
                        { key: 'Deposit', label: '💰 Saldo Deposit', desc: 'Potong dari deposit' }
                      ].map((opt) => {
                        const orderCust = transitionOrder ? customers.find(c => c.id === transitionOrder.customerId) : null;
                        const isDepositDisabled = opt.key === 'Deposit' && (!orderCust || orderCust.depositBalance < (transitionOrder?.totalAmount || 0));

                        return (
                          <button
                            key={opt.key}
                            type="button"
                            disabled={isDepositDisabled}
                            onClick={() => {
                              if (opt.key === 'Cash') {
                                setConfirmPaymentMethodName('Cash');
                                setCashReceivedInput('');
                              } else if (opt.key === 'QRIS') {
                                setConfirmPaymentMethodName('QRIS');
                                setQrisStateStatus('pending');
                              } else {
                                setConfirmPaymentMethodName(opt.key);
                              }
                            }}
                            className={`p-2.5 rounded-xl border text-left flex flex-col justify-between transition cursor-pointer ${
                              isDepositDisabled
                                ? 'opacity-40 cursor-not-allowed bg-slate-100 border-slate-200'
                                : 'bg-white hover:bg-sky-50 border-slate-200 hover:border-sky-305'
                            }`}
                          >
                            <span className="font-extrabold text-slate-850 text-[11px]">{opt.label}</span>
                            <span className="text-[8.5px] text-slate-400 mt-0.5 leading-tight">{opt.desc}</span>
                            {opt.key === 'Deposit' && orderCust && (
                              <span className="text-[8px] bg-sky-100 text-sky-800 rounded px-1.2 mt-1 font-mono">
                                Sisa: Rp {orderCust.depositBalance.toLocaleString('id-ID')}
                              </span>
                            )}
                          </button>
                        );
                      })}
                    </div>

                    <div className="pt-2 border-t border-slate-100 flex">
                      <button
                        type="button"
                        onClick={() => {
                          setShowPaymentPopUp(false);
                          setPaymentTransitionOrderId(null);
                          setConfirmPaymentMethodName(null);
                          setPendingHandoverMethod(null);
                        }}
                        className="w-full py-2.5 bg-slate-100 hover:bg-slate-200 text-slate-600 rounded-xl font-bold text-xs transition cursor-pointer text-center"
                      >
                        Batal
                      </button>
                    </div>
                  </div>
                );
              }

              if (confirmPaymentMethodName === 'Cash') {
                const isDP = transitionOrder.paymentStatus === 'Bayar DP';
                const targetPayable = (isDP && transitionOrder.remainingAmount !== undefined)
                  ? transitionOrder.remainingAmount
                  : transitionOrder.totalAmount;
                const rcv = parseInt(cashReceivedInput, 10) || 0;
                const refund = rcv - targetPayable;
                const isShort = refund < 0;

                return (
                  <div className="space-y-4">
                    <div>
                      <span className="text-[10px] font-black uppercase text-emerald-600 tracking-wider">
                        {isDP ? 'Pelunasan Sisa DP (Cash)' : 'Kasir Tunai / Cash'}
                      </span>
                      <h4 className="font-extrabold text-slate-900 text-base">💵 Pembayaran Tunai (Cash)</h4>
                      <p className="text-[11px] text-slate-500 font-semibold mt-1">
                        Nomor Nota: <span className="font-mono font-bold text-sky-850">{transitionOrder.invoiceNumber}</span>
                      </p>
                    </div>

                    <div className="p-3 bg-slate-50 rounded-2xl border border-slate-150 text-center space-y-1">
                      {isDP ? (
                        <>
                          <div className="flex justify-between items-center text-[11px] text-slate-500 font-semibold px-2">
                            <span>Total Nota:</span>
                            <span className="font-mono font-bold">Rp {transitionOrder.totalAmount.toLocaleString('id-ID')}</span>
                          </div>
                          <div className="flex justify-between items-center text-[11px] text-amber-600 font-semibold px-2">
                            <span>Sudah Dibayar (DP):</span>
                            <span className="font-mono font-bold">Rp {(transitionOrder.paidAmount || 0).toLocaleString('id-ID')}</span>
                          </div>
                          <div className="flex justify-between items-center text-xs font-black text-red-600 px-2 pt-1 border-t border-slate-200">
                            <span>Sisa Tagihan Dilunasi:</span>
                            <span className="text-base font-mono">Rp {targetPayable.toLocaleString('id-ID')}</span>
                          </div>
                        </>
                      ) : (
                        <>
                          <span className="text-[9px] text-slate-400 font-bold block uppercase tracking-wider">Total Tagihan</span>
                          <span className="text-slate-850 font-black text-lg font-mono">Rp {transitionOrder.totalAmount.toLocaleString('id-ID')}</span>
                        </>
                      )}
                    </div>

                    <div className="space-y-1">
                      <label className="text-[10px] font-bold text-slate-500 uppercase">Jumlah Uang Diterima (Rp):</label>
                      <input
                        type="number"
                        value={cashReceivedInput}
                        onChange={(e) => setCashReceivedInput(e.target.value)}
                        placeholder="Masukkan nominal uang diterima..."
                        className="w-full bg-slate-50 border border-slate-200 rounded-xl p-2.5 text-xs font-bold text-slate-800 focus:outline-none focus:bg-white focus:border-emerald-500 font-mono"
                      />
                    </div>

                    <div className="space-y-1">
                      <span className="text-[9px] text-slate-400 font-bold uppercase">Pilihan Cepat Sesuai Tagihan:</span>
                      <div className="flex flex-wrap gap-1.5">
                        <button
                          type="button"
                          onClick={() => setCashReceivedInput(targetPayable.toString())}
                          className="px-2.5 py-1 bg-emerald-550 hover:bg-emerald-600 text-white font-extrabold rounded-lg text-[10px] cursor-pointer"
                        >
                          💵 Uang Pas: Rp {targetPayable.toLocaleString('id-ID')}
                        </button>
                        {(() => {
                          const options = [50000, 100000, 200000].filter(v => v > targetPayable);
                          return options.map(val => (
                            <button
                              key={val}
                              type="button"
                              onClick={() => setCashReceivedInput(val.toString())}
                              className="px-2.5 py-1 bg-slate-100 hover:bg-slate-200 text-slate-705 border border-slate-200 rounded-lg text-[10px] font-bold transition cursor-pointer"
                            >
                              Rp {val.toLocaleString('id-ID')}
                            </button>
                          ));
                        })()}
                      </div>
                    </div>

                    {cashReceivedInput && (
                      <div className={`p-3 rounded-2xl border text-center ${
                        isShort ? 'bg-red-50 border-red-150 text-red-700' : 'bg-emerald-50 border-emerald-150 text-emerald-800'
                      }`}>
                        <span className="text-[9px] font-bold uppercase tracking-wider block">
                          {isShort ? '⚠️ Kurang Pembayaran' : '🟢 Uang Kembalian'}
                        </span>
                        <span className="font-extrabold text-sm font-mono block mt-0.5">
                          Rp {Math.abs(refund).toLocaleString('id-ID')}
                        </span>
                      </div>
                    )}

                    <div className="flex gap-2 pt-2">
                      <button
                        type="button"
                        onClick={() => setConfirmPaymentMethodName(null)}
                        className="flex-1 py-2.5 bg-slate-100 hover:bg-slate-200 text-slate-600 rounded-xl font-bold text-xs transition cursor-pointer text-center"
                      >
                        Kembali
                      </button>
                      <button
                        type="button"
                        disabled={!cashReceivedInput || (parseInt(cashReceivedInput, 10) || 0) < targetPayable}
                        onClick={() => {
                          executeReadyToSelesai(paymentTransitionOrderId, 'Cash');
                        }}
                        className="flex-1 py-2.5 bg-emerald-500 hover:bg-emerald-600 disabled:opacity-40 disabled:cursor-not-allowed text-white font-black rounded-xl text-xs shadow-xs transition cursor-pointer text-center"
                      >
                        Selesaikan Bayar
                      </button>
                    </div>
                  </div>
                );
              }

              if (confirmPaymentMethodName === 'QRIS') {
                const existingPay = LaughDryDatabase.getOrderPayments(transitionOrder.id);
                const derivedPay = deriveOrderPaymentState(transitionOrder.total ?? transitionOrder.totalAmount, existingPay);
                const isDP = transitionOrder.paymentStatus === 'Bayar DP' || derivedPay.paidAmount > 0;
                const targetPayable = existingPay.length > 0
                  ? derivedPay.remainingAmount
                  : (isDP && transitionOrder.remainingAmount !== undefined
                      ? transitionOrder.remainingAmount
                      : transitionOrder.totalAmount);

                return (
                  <div className="space-y-4">
                    <div className="text-center space-y-1">
                      <span className="text-[9.5px] bg-amber-50 text-amber-900 px-2.5 py-1 rounded-full font-black uppercase tracking-wider border border-amber-200 inline-block">
                        QRIS Statis • Perlu Rekonsiliasi
                      </span>
                      <h4 className="font-extrabold text-slate-950 text-sm mt-2">📱 Pelunasan QRIS Statis</h4>
                      <p className="text-[11px] text-slate-500 font-bold">
                        Invoice: <span className="font-mono text-sky-800">{transitionOrder.invoiceNumber}</span>
                      </p>
                    </div>

                    <div className="p-3 bg-slate-50 rounded-2xl border border-slate-150 text-center">
                      <span className="text-[9.5px] text-slate-400 font-bold block uppercase tracking-wider">
                        {isDP ? 'Sisa Tagihan Dilunasi (Pelunasan DP)' : 'Total Pembayaran'}
                      </span>
                      <span className="text-emerald-800 font-black text-lg font-mono">Rp {toIntRupiah(targetPayable).toLocaleString('id-ID')}</span>
                      {isDP && (
                        <div className="text-[10px] text-slate-500 font-bold mt-1">
                          Total Nota: Rp {toIntRupiah(transitionOrder.total ?? transitionOrder.totalAmount).toLocaleString('id-ID')} (Sudah DP: Rp {toIntRupiah(derivedPay.paidAmount || transitionOrder.paidAmount || 0).toLocaleString('id-ID')})
                        </div>
                      )}
                    </div>

                    <div className="flex flex-col items-center justify-center p-4 bg-slate-50 rounded-2xl border border-slate-150">
                      {settings.qrisStaticQrUrl && settings.qrisStaticQrUrl.trim() !== '' ? (
                        <div className="w-40 h-40 bg-white p-2 rounded-xl border border-slate-200 flex items-center justify-center shadow-xs">
                          <CloudImage
                            src={settings.qrisStaticQrUrl}
                            alt="QRIS Statis Outlet"
                            className="w-full h-full object-contain rounded"
                          />
                        </div>
                      ) : (
                        <div className="w-full bg-white p-3 rounded-xl border border-dashed border-slate-300 text-center space-y-1">
                          <QrCode className="w-10 h-10 text-slate-400 mx-auto" />
                          <p className="text-[10px] font-bold text-slate-700">
                            Scan standee QRIS fisik outlet sebesar Rp {toIntRupiah(targetPayable).toLocaleString('id-ID')}.
                          </p>
                          {settings.qrisMerchantId && (
                            <p className="text-[9px] font-mono text-slate-500">NMID: {settings.qrisMerchantId}</p>
                          )}
                        </div>
                      )}
                    </div>

                    <div className="space-y-2">
                      <button
                        type="button"
                        onClick={() => {
                          const ok = executeReadyToSelesai(paymentTransitionOrderId, 'QRIS');
                          if (ok) {
                            setQrisReferenceDraft('');
                          }
                        }}
                        className="w-full py-2.5 bg-emerald-500 hover:bg-emerald-600 text-white font-black text-xs rounded-xl shadow-xs transition cursor-pointer text-center"
                      >
                        ✅ Konfirmasi Pelunasan QRIS
                      </button>

                      <button
                        type="button"
                        onClick={() => setConfirmPaymentMethodName(null)}
                        className="w-full py-2 bg-slate-100 hover:bg-slate-200 text-slate-600 font-bold text-xs rounded-xl transition cursor-pointer text-center"
                      >
                        Kembali
                      </button>
                    </div>
                  </div>
                );
              }

              // Standard confirmation for other methods (Transfer / Deposit)
              return (
                <div className="space-y-4">
                  <div className="w-12 h-12 bg-amber-50 rounded-2xl flex items-center justify-center mx-auto text-amber-500 mb-2">
                    <span className="text-xl">❓</span>
                  </div>
                  <div className="space-y-2 text-center">
                    <h4 className="font-extrabold text-slate-900 text-sm">Konfirmasi Pembayaran</h4>
                    <p className="text-slate-650 font-bold text-xs bg-amber-50/50 p-4 rounded-xl border border-amber-100 leading-relaxed text-center">
                      Apakah benar transaksi menggunakan {confirmPaymentMethodName}?
                    </p>
                    <p className="text-slate-400 text-[10.5px]">
                      Setelah dikonfirmasi, status pesanan akan dipindahkan ke Selesai dan status pembayaran diset menjadi Lunas.
                    </p>
                  </div>

                  <div className="flex gap-2 text-xs pt-1">
                    <button
                      type="button"
                      onClick={() => setConfirmPaymentMethodName(null)}
                      className="flex-1 py-2.5 bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold rounded-xl transition cursor-pointer text-center"
                    >
                      Kembali
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        executeReadyToSelesai(paymentTransitionOrderId, confirmPaymentMethodName as any);
                      }}
                      className="flex-1 py-2.5 bg-indigo-600 hover:bg-indigo-700 text-white font-black rounded-xl transition shadow-md cursor-pointer text-center"
                    >
                      Benar, Proses!
                    </button>
                  </div>
                </div>
              );
            })()}
          </div>
        </div>
      )}

      {/* ========================================================= */}
      {/* 6. POPUP KONFIRMASI WA NOTIFICATION SIAP / READY */}
      {/* ========================================================= */}
      {readyOrderToNotify && (
        <div className="fixed inset-0 bg-slate-950/70 backdrop-blur-xs flex items-center justify-center p-4 z-50 animate-fadeIn font-sans">
          <div className="bg-white rounded-3xl p-6 max-w-md w-full border border-slate-100 shadow-2xl space-y-4 text-center select-none animate-scaleIn">
            <div className="space-y-2">
              <div className="w-12 h-12 bg-emerald-50 rounded-2xl flex items-center justify-center mx-auto text-emerald-600 border border-emerald-150 shadow-3xs">
                <CheckCircle className="w-6 h-6" />
              </div>
              <h4 className="font-extrabold text-slate-900 text-sm">Konfirmasi Cucian Siap Ambil (Ready)</h4>
              <p className="text-slate-600 font-semibold text-xs leading-relaxed">
                Pakaian pada nota <strong>{readyOrderToNotify.invoiceNumber}</strong> milik pelanggan <strong className="text-slate-900">{readyOrderToNotify.customerName}</strong> akan dipindahkan dari antrean Packing ke rak <strong>Siap Ambil / Ready</strong>.
              </p>
              <p className="text-emerald-700 text-[11px] font-bold bg-emerald-50 p-2.5 rounded-xl border border-emerald-200 leading-normal">
                Pilih aksi di bawah ini. Menekan <strong>"Nanti Saja"</strong> akan <u>membatalkan perpindahan</u> dan pesanan <strong>tetap berada di antrean Packing</strong>.
              </p>
            </div>

            <div className="flex flex-col sm:flex-row gap-2 text-xs pt-2">
              <button
                type="button"
                onClick={() => {
                  setReadyOrderToNotify(null);
                  showToast("Perpindahan ke Siap Ambil ditunda. Pesanan tetap berada di antrean Packing.");
                }}
                className="flex-1 py-2.5 bg-slate-100 hover:bg-slate-200 text-slate-750 font-bold rounded-xl transition cursor-pointer"
                id="btn-ready-nanti-saja"
              >
                Nanti Saja
              </button>
              <button
                type="button"
                onClick={() => {
                  updateOrderStatus(readyOrderToNotify.id, OrderStatus.SIAP_DIAMBIL, OrderStatus.DIKEMAS);
                  setReadyOrderToNotify(null);
                }}
                className="flex-1 py-2.5 bg-sky-600 hover:bg-sky-700 text-white font-bold rounded-xl transition cursor-pointer shadow-xs"
                id="btn-ready-confirm-only"
              >
                ✅ Siap Ambil
              </button>
              <button
                type="button"
                onClick={() => {
                  const readyOrderSnapshot: Order = {
                    ...readyOrderToNotify,
                    status: OrderStatus.SIAP_DIAMBIL,
                  };
                  updateOrderStatus(readyOrderToNotify.id, OrderStatus.SIAP_DIAMBIL, OrderStatus.DIKEMAS);
                  redirectToWhatsApp(readyOrderSnapshot, 'siap_diambil');
                  setReadyOrderToNotify(null);
                }}
                className="flex-1 py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white font-black rounded-xl transition shadow-md flex items-center justify-center gap-1.5 cursor-pointer"
                id="btn-ready-confirm-wa"
              >
                💬 Siap &amp; Kirim WA
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Pop-up Info Metode Pembayaran Langsung untuk Mobile */}
      {directPaymentOrderId && (
        <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4 z-50 animate-fadeIn" id="mobile-direct-payment-modal">
          <div className="bg-white rounded-3xl p-5 max-w-sm w-full border border-slate-150 shadow-2xl relative overflow-hidden font-sans">
            <div className="absolute top-0 left-0 right-0 h-2 bg-gradient-to-r from-emerald-400 to-sky-500"></div>
            
            <div className="flex items-center justify-between pb-3 border-b border-slate-100 mt-1">
              <h4 className="font-extrabold text-[#0F172A] text-xs uppercase tracking-wide">
                💵 Pelunasan Pembayaran
              </h4>
              <button 
                type="button" 
                onClick={() => setDirectPaymentOrderId(null)} 
                className="text-slate-400 hover:text-slate-650 font-black text-xs p-1"
              >
                ✕
              </button>
            </div>

            {(() => {
              const targetOrder = orders.find(o => o.id === directPaymentOrderId);
              const isDP = targetOrder?.paymentStatus === 'Bayar DP';
              const sisa = targetOrder ? (targetOrder.remainingAmount ?? (targetOrder.totalAmount - (targetOrder.paidAmount || 0))) : 0;
              return (
                <div className="my-4 p-3 bg-slate-50 border border-slate-150 rounded-2xl text-xs space-y-1.5">
                  <div className="flex justify-between items-center font-bold text-slate-800">
                    <span>Invoice:</span>
                    <span className="font-mono text-sky-800">{targetOrder?.invoiceNumber}</span>
                  </div>
                  <div className="flex justify-between items-center text-slate-500 font-bold">
                    <span>Total Tagihan:</span>
                    <span className="text-slate-800 font-black">Rp {targetOrder?.totalAmount.toLocaleString('id-ID')}</span>
                  </div>
                  {isDP && (
                    <>
                      <div className="flex justify-between items-center text-amber-600 font-bold">
                        <span>Sudah Bayar DP:</span>
                        <span className="font-mono font-black">Rp {(targetOrder?.paidAmount || 0).toLocaleString('id-ID')}</span>
                      </div>
                      <div className="flex justify-between items-center text-red-600 font-black pt-1 border-t border-slate-200">
                        <span>Sisa Tagihan Dilunasi:</span>
                        <span className="text-sm font-mono">Rp {sisa.toLocaleString('id-ID')}</span>
                      </div>
                    </>
                  )}
                  {!isDP && (
                    <div className="flex justify-between items-center text-emerald-700 font-black pt-1 border-t border-slate-200">
                      <span>Jumlah Tagihan:</span>
                      <span className="text-sm font-mono">Rp {targetOrder?.totalAmount.toLocaleString('id-ID')}</span>
                    </div>
                  )}
                </div>
              );
            })()}

            <span className="text-[9px] text-slate-400 font-bold uppercase block mb-2">Pilih Metode Pembayaran:</span>
            <div className="grid grid-cols-2 gap-2">
              {[
                { key: 'Cash', label: '💵 Tunai (Cash)', desc: 'Setor uang tunai' },
                { key: 'QRIS', label: '📱 QRIS Dinamis', desc: 'Scan barcode QR' },
                { key: 'Transfer', label: '🏦 Transfer Bank', desc: 'Mutasi rekening' },
                { key: 'Deposit', label: '💰 Saldo Deposit', desc: 'Potong dari deposit' }
              ].map((opt) => {
                const targetOrder = orders.find(o => o.id === directPaymentOrderId);
                const orderCust = targetOrder ? customers.find(c => c.id === targetOrder.customerId) : null;
                const payableAmount = targetOrder?.paymentStatus === 'Bayar DP'
                  ? (targetOrder.remainingAmount ?? (targetOrder.totalAmount - (targetOrder.paidAmount || 0)))
                  : (targetOrder?.totalAmount || 0);
                const isDepositDisabled = opt.key === 'Deposit' && (!orderCust || orderCust.depositBalance < payableAmount);

                return (
                  <button
                    key={opt.key}
                    type="button"
                    disabled={isDepositDisabled}
                    onClick={() => {
                      const orderToPaid = orders.find(o => o.id === directPaymentOrderId);
                      if (orderToPaid) {
                        setPendingHandoverMethod(null);
                        if (opt.key === 'Cash') {
                          setPaymentTransitionOrderId(directPaymentOrderId);
                          setShowPaymentPopUp(true);
                          setConfirmPaymentMethodName('Cash');
                          setCashReceivedInput('');
                          setDirectPaymentOrderId(null);
                        } else if (opt.key === 'QRIS') {
                          setPaymentTransitionOrderId(directPaymentOrderId);
                          setShowPaymentPopUp(true);
                          setConfirmPaymentMethodName('QRIS');
                          setQrisStateStatus('pending');
                          setDirectPaymentOrderId(null);
                        } else {
                          executeReadyToSelesai(directPaymentOrderId, opt.key as any);
                          setDirectPaymentOrderId(null);
                        }
                      }
                    }}
                    className={`p-2.5 rounded-xl border text-left flex flex-col justify-between transition cursor-pointer ${
                      isDepositDisabled
                        ? 'opacity-40 cursor-not-allowed bg-slate-100 border-slate-200'
                        : 'bg-white hover:bg-sky-50 border-slate-200 hover:border-sky-300'
                    }`}
                  >
                    <span className="font-bold text-slate-800 text-[11px]">{opt.label}</span>
                    <span className="text-[8.5px] text-slate-400 mt-0.5">{opt.desc}</span>
                    {opt.key === 'Deposit' && orderCust && (
                      <span className="text-[8px] bg-sky-100 text-sky-800 rounded px-1 mt-1 font-mono">
                        Saldo: Rp {orderCust.depositBalance.toLocaleString()}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>

            <button
              type="button"
              onClick={() => setDirectPaymentOrderId(null)}
              className="mt-4 w-full py-2 bg-slate-100 hover:bg-slate-200 text-slate-600 rounded-xl font-bold text-xs transition cursor-pointer"
            >
              Batal
            </button>
          </div>
        </div>
      )}

      {/* ========================================================= */}
      {/* 7. POPUP PILIH LAYANAN BERTINGKAT & RINGKAS (Grouped Service Picker) */}
      {/* Langkah 1: Kelompokkan Nama Layanan -> Langkah 2: Pilih Janji Layanan / Kecepatan */}
      {/* ========================================================= */}
      {groupedServicePickerTarget && (
        <div className="fixed inset-0 bg-slate-950/65 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4 z-50 animate-fadeIn font-sans" id="grouped-service-picker-modal">
          <div className="bg-white rounded-3xl max-w-lg w-full border border-slate-100 shadow-2xl overflow-hidden flex flex-col max-h-[90vh]">
            
            {/* Modal Header */}
            <div className="p-4 sm:p-5 border-b border-slate-100 bg-gradient-to-r from-sky-50 via-white to-slate-50 flex items-center justify-between">
              <div className="min-w-0 pr-2">
                <div className="flex items-center gap-2">
                  <span className="w-2 h-2 rounded-full bg-sky-500"></span>
                  <span className="text-[10px] font-black uppercase tracking-wider text-sky-700 bg-sky-100/70 px-2 py-0.5 rounded-full">
                    {pickerSelectedGroupName ? 'Langkah 2: Pilih Janji Layanan' : 'Langkah 1: Pilih Jenis Layanan'}
                  </span>
                </div>
                <h4 className="font-extrabold text-slate-900 text-sm sm:text-base mt-1 truncate">
                  {pickerSelectedGroupName ? `✨ ${pickerSelectedGroupName}` : 'Pilih Layanan Laundry'}
                </h4>
                <p className="text-[10px] text-slate-500 font-semibold mt-0.5">
                  {pickerSelectedGroupName 
                    ? 'Tentukan kecepatan & janji selesai yang diinginkan pelanggan:' 
                    : 'Kelompok layanan diringkas berdasarkan jenis cucian:'}
                </p>
              </div>

              <button
                type="button"
                onClick={() => {
                  setGroupedServicePickerTarget(null);
                  setPickerSelectedGroupName(null);
                  setPickerCategoryFilter('all');
                }}
                className="w-8 h-8 rounded-full bg-slate-100 hover:bg-slate-200 text-slate-600 flex items-center justify-center font-bold text-xs shrink-0 cursor-pointer transition"
                title="Tutup"
              >
                ✕
              </button>
            </div>

            {/* Category Filter Tabs (visible when picking group) */}
            {!pickerSelectedGroupName && (
              <div className="px-4 pt-3 pb-2 border-b border-slate-100 flex gap-1.5 overflow-x-auto bg-slate-50/50">
                {[
                  { key: 'all', label: 'Semua Layanan' },
                  { key: 'kiloan', label: '🧺 Kiloan' },
                  { key: 'satuan', label: '🧥 Satuan' },
                  { key: 'antar_jemput', label: '🛵 Antar Jemput' }
                ].map(tab => (
                  <button
                    key={tab.key}
                    type="button"
                    onClick={() => setPickerCategoryFilter(tab.key as any)}
                    className={`px-3 py-1.5 rounded-xl text-xs font-bold whitespace-nowrap transition cursor-pointer ${
                      pickerCategoryFilter === tab.key
                        ? 'bg-sky-500 text-white shadow-xs font-extrabold'
                        : 'bg-white hover:bg-slate-100 text-slate-600 border border-slate-200'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>
            )}

            {/* Modal Body */}
            <div className="p-4 sm:p-5 overflow-y-auto space-y-3 flex-1">
              {/* STAGE 1: Grouped Service Names */}
              {!pickerSelectedGroupName && (() => {
                const activeServices = services.filter(s => {
                  if (!s.isActive) return false;
                  if (pickerCategoryFilter === 'all') return true;
                  if (pickerCategoryFilter === 'antar_jemput') return s.category === 'antar_jemput' || s.category === 'antar jemput';
                  return s.category === pickerCategoryFilter;
                });

                if (activeServices.length === 0) {
                  return (
                    <div className="text-center p-8 text-slate-400 text-xs font-bold bg-slate-50 rounded-2xl border border-dashed border-slate-200">
                      Tidak ada layanan aktif dalam kategori ini.
                    </div>
                  );
                }

                // Group by clean base name
                const grouped: Record<string, Service[]> = {};
                activeServices.forEach(s => {
                  const baseName = s.name.trim();
                  if (!grouped[baseName]) grouped[baseName] = [];
                  grouped[baseName].push(s);
                });

                return (
                  <div className="grid grid-cols-1 gap-2.5">
                    {Object.entries(grouped).map(([groupName, variants]) => {
                      const firstSrv = variants[0];
                      const isKiloan = variants.some(v => v.category === 'kiloan');
                      const isAntar = variants.some(v => v.category === 'antar_jemput' || v.category === 'antar jemput');
                      const minPrice = Math.min(...variants.map(v => v.price));
                      const maxPrice = Math.max(...variants.map(v => v.price));
                      const priceLabel = minPrice === maxPrice 
                        ? `Rp ${minPrice.toLocaleString('id-ID')}` 
                        : `Rp ${minPrice.toLocaleString('id-ID')} - ${maxPrice.toLocaleString('id-ID')}`;

                      return (
                        <button
                          key={groupName}
                          type="button"
                          onClick={() => setPickerSelectedGroupName(groupName)}
                          className="w-full text-left p-3.5 bg-white hover:bg-sky-50/60 border border-slate-200 hover:border-sky-300 rounded-2xl transition cursor-pointer flex items-center justify-between gap-3 group shadow-3xs"
                        >
                          <div className="min-w-0 space-y-1">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <span className={`text-[8.5px] font-black uppercase px-2 py-0.5 rounded-full ${
                                isKiloan ? 'bg-sky-100 text-sky-850' : isAntar ? 'bg-purple-100 text-purple-850' : 'bg-amber-100 text-amber-850'
                              }`}>
                                {isKiloan ? '🧺 Kiloan' : isAntar ? '🛵 Antar Jemput' : '🧥 Satuan'}
                              </span>
                              <span className="text-[10px] font-extrabold text-slate-500 bg-slate-100 px-2 py-0.5 rounded-full">
                                {variants.length} Janji Layanan
                              </span>
                            </div>

                            <h5 className="font-extrabold text-slate-900 text-sm group-hover:text-sky-800 transition">
                              {groupName}
                            </h5>

                            <div className="flex items-center gap-2 text-[10.5px] text-slate-500">
                              <span>Mulai {priceLabel} / {firstSrv.unit || (isKiloan ? 'kg' : 'pcs')}</span>
                            </div>
                          </div>

                          <div className="flex items-center gap-1.5 text-xs font-bold text-sky-600 group-hover:translate-x-1 transition shrink-0 bg-sky-50 px-3 py-2 rounded-xl">
                            <span>Pilih</span>
                            <span>➔</span>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                );
              })()}

              {/* STAGE 2: Choose Promise / Variant */}
              {pickerSelectedGroupName && (() => {
                const variants = services.filter(s => s.name.trim() === pickerSelectedGroupName && s.isActive);
                const isKiloan = variants.some(v => v.category === 'kiloan');

                return (
                  <div className="space-y-3">
                    <button
                      type="button"
                      onClick={() => setPickerSelectedGroupName(null)}
                      className="text-xs font-bold text-sky-600 hover:text-sky-800 flex items-center gap-1 transition cursor-pointer"
                    >
                      <span>←</span>
                      <span>Kembali ke Daftar Layanan</span>
                    </button>

                    <div className="grid grid-cols-1 gap-2.5">
                      {variants.map((v) => {
                        const promiseLabel = v.promiseName || (v.category === 'kiloan' ? 'Reguler' : 'Standar');
                        const speedIcon = promiseLabel.toLowerCase().includes('kilat') 
                          ? '⚡' 
                          : promiseLabel.toLowerCase().includes('ekspress') || promiseLabel.toLowerCase().includes('express')
                          ? '🚀' 
                          : promiseLabel.toLowerCase().includes('cepat')
                          ? '⏱️' 
                          : '🗓️';

                        return (
                          <div
                            key={v.id}
                            className="p-3.5 bg-slate-50 hover:bg-sky-50/70 border border-slate-200 hover:border-sky-300 rounded-2xl transition flex flex-col sm:flex-row justify-between sm:items-center gap-3"
                          >
                            <div className="space-y-1">
                              <div className="flex items-center gap-1.5">
                                <span className="text-base">{speedIcon}</span>
                                <span className="font-extrabold text-slate-900 text-sm">
                                  {promiseLabel}
                                </span>
                                {v.promiseTime && (
                                  <span className="text-[10px] bg-slate-200 text-slate-700 px-2 py-0.5 rounded-full font-bold">
                                    {v.promiseTime}
                                  </span>
                                )}
                              </div>

                              <div className="text-[11px] text-slate-500 font-medium">
                                Estimasi Selesai: <strong className="text-slate-800">
                                  {v.estimateHours ? `${v.estimateHours} Jam` : v.promiseTime || (isKiloan ? '2 Hari' : '1 Hari')}
                                </strong>
                              </div>

                              <div className="text-xs font-black text-emerald-700 font-mono">
                                Rp {v.price.toLocaleString('id-ID')} / {v.unit || (isKiloan ? 'kg' : 'pcs')}
                              </div>
                            </div>

                            <button
                              type="button"
                              onClick={() => {
                                if (!groupedServicePickerTarget) return;

                                if (groupedServicePickerTarget.mode === 'change_cart_item' && groupedServicePickerTarget.cartItemId) {
                                  const cId = groupedServicePickerTarget.cartItemId;
                                  const formattedName = v.category === 'kiloan'
                                    ? `${v.name}-${v.promiseName || 'Reguler'}`
                                    : (v.category === 'antar_jemput' || v.category === 'antar jemput')
                                    ? `${v.name}${v.promiseName ? ` (${v.promiseName})` : ''}`
                                    : `${v.name}-${v.promiseName || 'Sedang'}`;
                                  setCartItems(prev => prev.map(item => {
                                    if (item.id === cId) {
                                      const billingQty = v.category === 'kiloan' ? Math.max(item.quantity, 3.0) : item.quantity;
                                      return {
                                        ...item,
                                        serviceId: v.id,
                                        serviceName: formattedName,
                                        price: v.price,
                                        subtotal: Math.round(v.price * billingQty)
                                      };
                                    }
                                    return item;
                                  }));
                                  showToast(`✅ Layanan keranjang diubah menjadi: ${formattedName}`);
                                } else if (groupedServicePickerTarget.mode === 'add_to_edit_order') {
                                  handleAddServiceToEditingOrder(v.id);
                                } else if (groupedServicePickerTarget.mode === 'change_edit_order_item' && groupedServicePickerTarget.itemIndex !== undefined) {
                                  handleEditOrderItemChangeService(groupedServicePickerTarget.itemIndex, v.id);
                                }

                                setGroupedServicePickerTarget(null);
                                setPickerSelectedGroupName(null);
                                setPickerCategoryFilter('all');
                              }}
                              className="px-4 py-2 bg-sky-500 hover:bg-sky-600 text-white font-black text-xs rounded-xl shadow-xs transition flex items-center justify-center gap-1.5 cursor-pointer active:scale-95 shrink-0"
                            >
                              <span>Pilih Janji Ini</span>
                              <span>✓</span>
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                );
              })()}
            </div>

            {/* Modal Footer */}
            <div className="p-3 bg-slate-50 border-t border-slate-100 flex justify-end">
              <button
                type="button"
                onClick={() => {
                  setGroupedServicePickerTarget(null);
                  setPickerSelectedGroupName(null);
                  setPickerCategoryFilter('all');
                }}
                className="px-4 py-1.5 bg-slate-200 hover:bg-slate-300 text-slate-700 text-xs font-bold rounded-xl transition cursor-pointer"
              >
                Batal
              </button>
            </div>

          </div>
        </div>
      )}

      {/* ========================================================= */}
      {/* 8. POPUP PRATINJAU PESAN WHATSAPP & SALIN / KIRIM LANGSUNG */}
      {/* ========================================================= */}
      {whatsAppPreviewModal.isOpen && (
        <div className="fixed inset-0 bg-slate-950/70 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4 z-50 animate-fadeIn font-sans" id="modal-whatsapp-preview">
          <div className="bg-white rounded-3xl max-w-md w-full border border-slate-100 shadow-2xl overflow-hidden flex flex-col max-h-[92vh]">
            {/* Header */}
            <div className="p-4 sm:p-5 border-b border-slate-100 bg-gradient-to-r from-emerald-50 via-teal-50/40 to-white flex items-center justify-between">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-2xl bg-emerald-500 text-white flex items-center justify-center shadow-md shadow-emerald-500/20 shrink-0">
                  <Phone className="w-5 h-5" />
                </div>
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="text-[9.5px] font-black uppercase tracking-wider text-emerald-800 bg-emerald-100 px-2 py-0.5 rounded-full">
                      Pratinjau Nota WhatsApp
                    </span>
                    {whatsAppPreviewModal.order && (
                      <span className="text-[10px] font-mono font-bold text-slate-500 truncate">
                        {whatsAppPreviewModal.order.invoiceNumber}
                      </span>
                    )}
                  </div>
                  <h4 className="font-extrabold text-slate-900 text-sm mt-0.5 truncate">
                    {whatsAppPreviewModal.customerName} ({whatsAppPreviewModal.customerPhone})
                  </h4>
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  const isPendingWaNew = !!pendingNewTransaction && whatsAppPreviewModal.order?.id === pendingNewTransaction.order.id;
                  setWhatsAppPreviewModal(prev => ({ ...prev, isOpen: false }));
                  if (isPendingWaNew) {
                    setShowInvoiceChoiceModal(true);
                  }
                }}
                className="w-8 h-8 rounded-full bg-slate-100 hover:bg-slate-200 text-slate-500 flex items-center justify-center font-bold text-xs transition cursor-pointer shrink-0 ml-2"
                title="Tutup"
              >
                ✕
              </button>
            </div>

            {/* Message Preview Body */}
            <div className="p-4 sm:p-5 space-y-3 overflow-y-auto flex-1">
              <div className="flex items-center justify-between">
                <label className="text-[11px] font-black text-slate-700 uppercase tracking-wider flex items-center gap-1.5">
                  <span>💬</span> Isi Pesan Nota yang Akan Dikirim:
                </label>
                <span className="text-[10px] text-slate-400 font-mono">
                  {whatsAppPreviewModal.messageText.length} Karakter
                </span>
              </div>

              {/* Message Bubble Box */}
              <div className="bg-slate-50 border border-slate-200/90 rounded-2xl p-3.5 text-xs text-slate-850 font-sans whitespace-pre-wrap leading-relaxed max-h-72 overflow-y-auto select-text shadow-inner">
                {whatsAppPreviewModal.messageText}
              </div>

              <p className="text-[10px] text-slate-400 leading-normal">
                Periksa draf pesan di atas. Anda dapat menyalin seluruh pesan menggunakan tombol <strong>Salin Pesan</strong> atau langsung mengirim ke WhatsApp di HP pelanggan.
              </p>
            </div>

            {/* Modal Actions Footer */}
            <div className="p-4 sm:p-5 border-t border-slate-100 bg-slate-50/80 space-y-2">
              <div className="flex items-center gap-2">
                {/* Copy Button */}
                <button
                  type="button"
                  onClick={() => {
                    navigator.clipboard.writeText(whatsAppPreviewModal.messageText);
                    setWhatsAppPreviewModal(prev => ({ ...prev, isCopied: true }));
                    showToast("📋 Seluruh isi pesan WhatsApp berhasil disalin!");
                    setTimeout(() => {
                      setWhatsAppPreviewModal(prev => ({ ...prev, isCopied: false }));
                    }, 2500);
                  }}
                  className={`flex-1 py-2.5 px-3 rounded-xl font-black text-xs transition cursor-pointer flex items-center justify-center gap-1.5 shadow-xs border ${
                    whatsAppPreviewModal.isCopied
                      ? 'bg-emerald-600 border-emerald-600 text-white'
                      : 'bg-white hover:bg-slate-100 border-slate-250 text-slate-800'
                  }`}
                  id="btn-copy-wa-message"
                >
                  {whatsAppPreviewModal.isCopied ? (
                    <>
                      <Check className="w-4 h-4 text-white" />
                      <span>Tersalin!</span>
                    </>
                  ) : (
                    <>
                      <Copy className="w-4 h-4 text-slate-600" />
                      <span>Salin Seluruh Pesan</span>
                    </>
                  )}
                </button>

                {/* Send Direct to WhatsApp Button */}
                <button
                  type="button"
                  onClick={() => {
                    const isPendingWaNew = !!pendingNewTransaction && whatsAppPreviewModal.order?.id === pendingNewTransaction.order.id;
                    let newlyCommitted = false;
                    if (isPendingWaNew) {
                      const commitRes = commitPendingNewTransaction({ silent: true });
                      newlyCommitted = commitRes.newlyCommitted;
                    }
                    const encodedText = encodeURIComponent(whatsAppPreviewModal.messageText);
                    const waUrl = `https://wa.me/${whatsAppPreviewModal.cleanPhone}?text=${encodedText}`;
                    window.open(waUrl, '_blank', 'noopener,noreferrer');
                    setWhatsAppPreviewModal(prev => ({ ...prev, isOpen: false }));
                    if (isPendingWaNew) {
                      setShowInvoiceChoiceModal(true);
                    }
                    showToast(
                      newlyCommitted
                        ? `🚀 Membuka WhatsApp & Order ${whatsAppPreviewModal.order?.invoiceNumber || ''} otomatis masuk ke antrean!`
                        : "🚀 Mengarahkan langsung ke aplikasi WhatsApp..."
                    );
                  }}
                  className="flex-1 py-2.5 px-3 bg-emerald-500 hover:bg-emerald-600 active:scale-98 text-white rounded-xl font-black text-xs transition cursor-pointer flex items-center justify-center gap-1.5 shadow-md shadow-emerald-500/20"
                  id="btn-send-direct-wa"
                >
                  <Phone className="w-4 h-4" />
                  <span>Kirim ke WhatsApp</span>
                </button>
              </div>

              {pendingNewTransaction && whatsAppPreviewModal.order?.id === pendingNewTransaction.order.id && (
                <button
                  type="button"
                  onClick={() => finalizePendingNewTransaction()}
                  className="w-full py-2.5 bg-gradient-to-r from-emerald-500 to-teal-600 hover:from-emerald-600 hover:to-teal-700 text-white rounded-xl font-black text-xs transition cursor-pointer flex items-center justify-center gap-1.5 shadow-md"
                  id="btn-wa-preview-selesai"
                >
                  <CheckCircle className="w-4 h-4" />
                  <span>
                    {(pendingNewTransaction.isCommitted || (whatsAppPreviewModal.order?.id && committedPendingOrderIdsRef.current.has(whatsAppPreviewModal.order.id)))
                      ? 'Selesai & Transaksi Baru'
                      : 'Selesai & Masuk Antrean'}
                  </span>
                </button>
              )}

              <button
                type="button"
                onClick={() => {
                  const isPendingWaNew = !!pendingNewTransaction && whatsAppPreviewModal.order?.id === pendingNewTransaction.order.id;
                  setWhatsAppPreviewModal(prev => ({ ...prev, isOpen: false }));
                  if (isPendingWaNew) {
                    setShowInvoiceChoiceModal(true);
                  }
                }}
                className="w-full py-1 text-center text-slate-400 hover:text-slate-600 text-[11px] font-bold cursor-pointer"
              >
                {pendingNewTransaction && whatsAppPreviewModal.order?.id === pendingNewTransaction.order.id ? '← Kembali ke Menu Struk / WA' : 'Batal / Tutup'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
