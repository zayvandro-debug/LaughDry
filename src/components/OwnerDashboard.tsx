/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect, useRef } from 'react';
// @ts-ignore
import XLSX from 'xlsx-js-style';
import { motion, AnimatePresence } from 'motion/react';
import { downloadFinancialReportPDF, downloadDailyTransactionsPDF, downloadExpensesReportPDF } from '../utils/pdfGenerator';
import { DoubleVerificationModal } from './DoubleVerificationModal';
import {
  provisionStaffFirebaseAuth,
  publishStaffAccessRecords,
  revokeStaffAccessRecords,
} from '../services/staffAuthService';
import { migrateLegacyAccountsToFirebaseAuth, MigrationSummary } from '../services/authMigration';
import { sanitizeUserForStorage, staffEmailForUsername } from '../utils/rbac';
import {
  createReceiptDividerTracker,
  formatReceiptDateTime,
  getPaperColumns,
  RECEIPT_DEFAULT_ELEMENTS,
  resolvePaperSize,
} from '../domain/receiptLayout';
import {
  TrendingUp,
  TrendingDown,
  DollarSign,
  Package,
  Users,
  Settings,
  Plus,
  Edit2,
  Trash2,
  CheckCircle,
  FileText,
  FileSpreadsheet,
  Printer,
  Clock,
  Layers,
  MapPin,
  MessageSquare,
  Shield,
  Download,
  Upload,
  AlertTriangle,
  Play,
  RotateCcw,
  Coffee,
  Calendar,
  History,
  QrCode,
  Undo,
  Building,
  Phone,
  Smartphone,
  Globe,
  MoreVertical,
  Menu,
  Search,
  UserCheck,
  Star
} from 'lucide-react';
import { auth, db, doc, getDoc, isOfflineSentinelUid } from '../lib/firebase';
import { Network, Link2, Unlink, Copy } from 'lucide-react';
import { LaughDryDatabase } from '../data/mockDatabase';
import { LaundryService } from '../services/laundryService';
import { FinancialLedgerService } from '../services/financialLedgerService';
import { DailyStatsService } from '../services/dailyStatsService';
import { ArchiveService } from '../services/archiveService';
import { normalizeOrderStatus, type DailyStatsRecord } from '../domain/syncMerge';
import { toIntRupiah } from '../domain/pricing';
import { Service, Expense, Branch, Order, OrderStatus, AuditLog, WhatsAppTemplate, Customer, SettingsVersion, User, SystemSettings, PaymentRecord } from '../types';
import { CloudImage } from './CloudImage';
import { BrandMediaKind, uploadBrandMedia } from '../services/storageService';
import {
  addAuthorizedEmail,
  addAuthorizedUid,
  AuthorizedAccessEntry,
  listAuthorizedEmails,
  listAuthorizedUids,
  listTenantMembers,
  revokeAuthorizedEmail,
  revokeAuthorizedUid,
  TenantMemberEntry,
  updateTenantMemberAccess,
} from '../services/tenantAccessService';
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
  ResponsiveContainer,
  PieChart,
  Pie,
  Cell,
  LineChart,
  Line,
  AreaChart,
  Area
} from 'recharts';

const styleWorksheet = (ws: any) => {
  if (!ws || !ws['!ref']) return;
  const range = XLSX.utils.decode_range(ws['!ref']);
  
  // Initialize col widths
  const colWidths: { wch: number }[] = [];
  for (let C = range.s.c; C <= range.e.c; ++C) {
    colWidths.push({ wch: 10 });
  }

  // Iterate over coordinates
  for (let R = range.s.r; R <= range.e.r; ++R) {
    // Scan current row first to check row-level status
    let isCanceledRow = false;
    let isUnpaidRow = false;
    let isCompletedRow = false;

    for (let C = range.s.c; C <= range.e.c; ++C) {
      const cell_ref = XLSX.utils.encode_cell({ r: R, c: C });
      const cell = ws[cell_ref];
      if (cell && cell.v !== undefined) {
        const valStr = String(cell.v).trim();
        if (valStr === 'Dibatalkan') {
          isCanceledRow = true;
        } else if (valStr === 'Belum Lunas') {
          isUnpaidRow = true;
        } else if (valStr === 'Selesai') {
          isCompletedRow = true;
        }
      }
    }

    // Determine if this row represents headers/labels or titles
    let isHeader = false;
    // Section headers style (first column value check)
    const firstCellVal = ws[XLSX.utils.encode_cell({ r: R, c: range.s.c })]?.v;
    const isSection = typeof firstCellVal === 'string' && /^[1-9]\.\s|^[A-Z\s]{10,}$/.test(firstCellVal.trim());

    // Check if any cell in the row matches header keywords
    for (let C = range.s.c; C <= range.e.c; ++C) {
      const cell_ref = XLSX.utils.encode_cell({ r: R, c: C });
      const cell = ws[cell_ref];
      if (cell && typeof cell.v === 'string') {
        const lowerVal = cell.v.toLowerCase();
        if (
          lowerVal === 'id_transaksi' || 
          lowerVal === 'no nota' || 
          lowerVal === 'no_nota' || 
          lowerVal === 'tanggal pembayaran' ||
          lowerVal === 'cabang' || 
          lowerVal === 'metode'
        ) {
          isHeader = true;
          break;
        }
      }
    }

    for (let C = range.s.c; C <= range.e.c; ++C) {
      const cell_ref = XLSX.utils.encode_cell({ r: R, c: C });
      let cell = ws[cell_ref];
      
      if (!cell) {
        // Create empty cell if row-level tinting might be needed
        if (isCanceledRow || isUnpaidRow || isCompletedRow) {
          cell = { t: 's', v: '' };
          ws[cell_ref] = cell;
        } else {
          continue;
        }
      }

      // Calculate auto-fit columns
      const valStr = cell.v !== undefined ? String(cell.v) : '';
      if (valStr.length > colWidths[C - range.s.c].wch) {
        colWidths[C - range.s.c].wch = Math.min(valStr.length + 3, 40);
      }

      // Base cell style (font and grid borders)
      cell.s = {
        font: { name: 'Segoe UI', sz: 10, color: { rgb: '1F2937' } },
        alignment: { vertical: 'center', horizontal: 'left', wrapText: true },
        border: {
          top: { style: 'thin', color: { rgb: 'E5E7EB' } },
          bottom: { style: 'thin', color: { rgb: 'E5E7EB' } },
          left: { style: 'thin', color: { rgb: 'E5E7EB' } },
          right: { style: 'thin', color: { rgb: 'E5E7EB' } }
        }
      };

      if (isHeader) {
        // Styled as table header: Dark Gray slate with text bold white
        cell.s = {
          fill: { fgColor: { rgb: '374151' } }, // Dark charcoal/slate header
          font: { name: 'Segoe UI', sz: 11, bold: true, color: { rgb: 'FFFFFF' } },
          alignment: { vertical: 'center', horizontal: 'center', wrapText: true },
          border: {
            top: { style: 'thin', color: { rgb: '1F2937' } },
            bottom: { style: 'medium', color: { rgb: '111827' } },
            left: { style: 'thin', color: { rgb: '1F2937' } },
            right: { style: 'thin', color: { rgb: '1F2937' } }
          }
        };
      } else if (isSection) {
        // Styled as Section title or main report title
        cell.s = {
          font: { name: 'Segoe UI', sz: 11, bold: true, color: { rgb: '1E3A8A' } }, // Brand dark blue
          alignment: { vertical: 'center', horizontal: 'left' }
        };
      } else {
        // Alignment adjustments based on type
        if (typeof cell.v === 'number') {
          cell.s.alignment.horizontal = 'right';
        }

        // Apply targeted styling according to cell status
        const valStrRaw = cell.v !== undefined ? String(cell.v).trim() : '';

        if (valStrRaw === 'Selesai') {
          cell.s.fill = { fgColor: { rgb: 'C6F6D5' } }; // Light Green Background (Sudah Selesai)
          cell.s.font = { name: 'Segoe UI', sz: 10, bold: true, color: { rgb: '15803D' } }; // Dark Green Text
          cell.s.alignment.horizontal = 'center';
        } else if (valStrRaw === 'Belum Lunas') {
          cell.s.fill = { fgColor: { rgb: 'FEF3C7' } }; // Light Yellow Background (Belum Bayar/Belum Lunas)
          cell.s.font = { name: 'Segoe UI', sz: 10, bold: true, color: { rgb: 'B45309' } }; // Dark Yellow/Amber Text
          cell.s.alignment.horizontal = 'center';
        } else if (valStrRaw === 'Dibatalkan' || valStrRaw === 'Dihapus') {
          cell.s.fill = { fgColor: { rgb: 'FEE2E2' } }; // Light Red Background (Dihapus/Dibatalkan)
          cell.s.font = { name: 'Segoe UI', sz: 10, bold: true, color: { rgb: 'B91C1C' } }; // Dark Red Text
          cell.s.alignment.horizontal = 'center';
        } else if (valStrRaw === 'Lunas') {
          cell.s.fill = { fgColor: { rgb: 'E0F2FE' } }; // Light Blue Background
          cell.s.font = { name: 'Segoe UI', sz: 10, bold: true, color: { rgb: '0369A1' } };
          cell.s.alignment.horizontal = 'center';
        } else {
          // Row tint style for non-status cells based on row status
          if (isCanceledRow) {
            cell.s.fill = { fgColor: { rgb: 'FEF2F2' } }; // Very soft light red row tint
          } else if (isUnpaidRow) {
            cell.s.fill = { fgColor: { rgb: 'FFFDF5' } }; // Very soft light yellow row tint
          } else if (isCompletedRow) {
            cell.s.fill = { fgColor: { rgb: 'F0FDF4' } }; // Very soft light green row tint
          }
        }
      }
    }
  }

  // Update actual columns widths
  ws['!cols'] = colWidths;
};

// Robust date-to-local string converters to prevent timezone offset shifts
const getOrderLocalDate = (oDate: string | undefined): string => {
  if (!oDate) return '';
  if (/^\d{4}-\d{2}-\d{2}/.test(oDate)) {
    return oDate.substring(0, 10);
  }
  const d = new Date(oDate);
  if (isNaN(d.getTime())) return '';
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
};

const getTodayDateStr = (): string => {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
};

const getCurrentMonthStartStr = (): string => {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  return `${y}-${m}-01`;
};

// Helper to check if a touch target is inside a horizontally scrollable element
const isInsideHorizontalScrollable = (target: EventTarget | null): boolean => {
  if (!target) return false;
  let element = target as HTMLElement | null;
  while (element) {
    if (element.id === 'owner-dashboard-root' || element === document.body || element === document.documentElement) {
      break;
    }
    
    // Check classes often used for horizontal scroll
    if (element.classList && (
      element.classList.contains('overflow-x-auto') ||
      element.classList.contains('overflow-x-scroll') ||
      element.classList.contains('recharts-responsive-container') ||
      element.classList.contains('recharts-wrapper')
    )) {
      return true;
    }

    // Check CSS computed style overflow
    try {
      const style = window.getComputedStyle(element);
      if (style.overflowX === 'auto' || style.overflowX === 'scroll') {
        return true;
      }
    } catch (err) {
      // Ignored
    }

    // Check scrollWidth vs clientWidth (meaning can scroll horizontally)
    if (element.scrollWidth > element.clientWidth) {
      return true;
    }

    // Also check if inside SVG, chart, or any Recharts classes/parents
    if (element.tagName === 'svg' || (element.closest && element.closest('.recharts-wrapper') !== null)) {
      return true;
    }

    element = element.parentElement;
  }
  return false;
};

const resizeLogoForThermalPrinter = (dataUrl: string, maxWidth: number = 160): Promise<string> => {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      let width = img.width;
      let height = img.height;
      
      if (width > maxWidth) {
        height = Math.round((maxWidth / width) * height);
        width = maxWidth;
      }
      
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        resolve(dataUrl);
        return;
      }
      
      // Clear with white background for thermal printer contrast
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(0, 0, width, height);
      ctx.drawImage(img, 0, 0, width, height);
      
      const resizedDataUrl = canvas.toDataURL('image/jpeg', 0.85);
      resolve(resizedDataUrl);
    };
    img.onerror = () => {
      resolve(dataUrl);
    };
    img.src = dataUrl;
  });
};

interface OwnerDashboardProps {
  sessionRole?: 'owner' | 'karyawan';
  onLogout?: () => void;
  onSwitchConsole?: (consoleType: any) => void;
}

export default function OwnerDashboard({ sessionRole, onLogout, onSwitchConsole }: OwnerDashboardProps = {}) {
  const isStaffEmail = !import.meta.env.DEV && Boolean(auth.currentUser?.email?.toLowerCase().endsWith('@staff.laughdry.app'));
  const isAuthorizedOwner = sessionRole !== 'karyawan' && !isStaffEmail;
  const getTenantOwnerUid = () =>
    (typeof localStorage !== 'undefined' ? localStorage.getItem('laughdry_shared_database_id')?.trim() : '') ||
    auth.currentUser?.uid ||
    (typeof localStorage !== 'undefined' ? localStorage.getItem('laughdry_firebase_uid')?.trim() : '') ||
    '';
  const [isMigratingAuth, setIsMigratingAuth] = useState(false);
  const [migrationSummary, setMigrationSummary] = useState<MigrationSummary | null>(null);
  const dragContainerRef = useRef<HTMLDivElement>(null);
  const [selectedBranch, setSelectedBranch] = useState<string>('all');
  const [services, setServices] = useState<Service[]>([]);
  const [expenses, setExpenses] = useState<Expense[]>([]);
  const [orders, setOrders] = useState<Order[]>([]);
  const [payments, setPayments] = useState<PaymentRecord[]>(() => LaughDryDatabase.getPayments());
  const [reportAccountingBasis, setReportAccountingBasis] = useState<'cash' | 'accrual'>('cash');
  const [processingVoidOrderId, setProcessingVoidOrderId] = useState<string | null>(null);
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [ownerCustomerSearch, setOwnerCustomerSearch] = useState<string>('');
  const [ownerCustomerSortBy, setOwnerCustomerSortBy] = useState<'A-Z' | 'Z-A' | 'poin'>('A-Z');
  const [ownerCustomerLimit, setOwnerCustomerLimit] = useState<number>(50);

  useEffect(() => {
    setOwnerCustomerLimit(50);
  }, [ownerCustomerSearch, ownerCustomerSortBy]);
  const [editingCustomer, setEditingCustomer] = useState<Customer | null>(null);
  const [editingCustomerForm, setEditingCustomerForm] = useState({
    name: '',
    phone: '',
    address: '',
    depositBalance: 0,
    loyaltyPoints: 0
  });
  
  const [canRestoreOrders, setCanRestoreOrders] = useState<boolean>(() => {
    return !!localStorage.getItem('laughdry_backup_orders');
  });
  const [canRestoreExpenses, setCanRestoreExpenses] = useState<boolean>(() => {
    return !!localStorage.getItem('laughdry_backup_expenses');
  });
  const [branches, setBranches] = useState<Branch[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLog[]>([]);
  const [templates, setTemplates] = useState<WhatsAppTemplate[]>([]);
  const [settings, setSettings] = useState(LaughDryDatabase.getSettings());
  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const [settingsSaveStatus, setSettingsSaveStatus] = useState<'idle' | 'saving' | 'saved' | 'error'>('saved');
  const [settingsHistory, setSettingsHistory] = useState<SettingsVersion[]>(LaughDryDatabase.getSettingsHistory());
  const [newVersionNote, setNewVersionNote] = useState<string>('');
  const [expandedElementId, setExpandedElementId] = useState<string | null>(null);
  const [showReceiptPreviewPopup, setShowReceiptPreviewPopup] = useState(false);
  const [tempSpacing, setTempSpacing] = useState<number>(() => {
    const s = LaughDryDatabase.getSettings();
    return s.elementSpacing !== undefined ? s.elementSpacing : 1;
  });

  useEffect(() => {
    if (settings?.elementSpacing !== undefined) {
      setTempSpacing(settings.elementSpacing);
    }
  }, [settings?.elementSpacing]);
  const [showTour, setShowTour] = useState(false);

  // Confirm states
  const [deleteConfirmService, setDeleteConfirmService] = useState<Service | null>(null);

  // Shared database dashboard state variables
  const [dbOwnerEmail, setDbOwnerEmail] = useState<string>(() => localStorage.getItem('laughdry_shared_database_email') || '');
  const [dbSharedId, setDbSharedId] = useState<string>(() => localStorage.getItem('laughdry_shared_database_id') || '');
  const [dashboardMappingError, setDashboardMappingError] = useState<string | null>(null);
  const [dashboardMappingSuccess, setDashboardMappingSuccess] = useState<string | null>(null);
  const [dashboardMappingLoading, setDashboardMappingLoading] = useState<boolean>(false);
  const [authorizedUids, setAuthorizedUids] = useState<AuthorizedAccessEntry[]>([]);
  const [authorizedEmails, setAuthorizedEmails] = useState<AuthorizedAccessEntry[]>([]);
  const [tenantMembers, setTenantMembers] = useState<TenantMemberEntry[]>([]);
  const [inviteUidInput, setInviteUidInput] = useState<string>('');
  const [inviteUidLabel, setInviteUidLabel] = useState<string>('');
  const [inviteEmailInput, setInviteEmailInput] = useState<string>('');
  const [inviteEmailLabel, setInviteEmailLabel] = useState<string>('');
  const [isManagingAccess, setIsManagingAccess] = useState<boolean>(false);
  const [mediaUploadingField, setMediaUploadingField] = useState<string | null>(null);
  const [deleteConfirmCashier, setDeleteConfirmCashier] = useState<any | null>(null);
  const [deleteConfirmExpense, setDeleteConfirmExpense] = useState<Expense | null>(null);

  // Form states
  const [showAddService, setShowAddService] = useState(false);
  const [editingServiceId, setEditingServiceId] = useState<string | null>(null);
  const [serviceForm, setServiceForm] = useState({
    name: '',
    category: 'kiloan' as 'kiloan' | 'satuan' | 'antar_jemput',
    price: 0,
    unit: 'kg',
    estimateHours: 48,
    workflowSteps: ['Antri', 'Dicuci', 'Disetrika/Dilipat', 'Dikemas', 'Siap Diambil', 'Selesai'] as string[],
    promiseName: 'Reguler',
    promiseDurationVal: 2,
    promiseDurationUnit: 'Hari' as 'Hari' | 'Jam',
    sizeOption: 'Sedang' as string,
  });

  const [showAddExpense, setShowAddExpense] = useState(false);
  const [editingExpenseId, setEditingExpenseId] = useState<string | null>(null);
  const [expenseForm, setExpenseForm] = useState({
    description: '',
    category: 'Detergen/Softener' as any,
    amount: '',
    branchId: 'br-1',
    date: new Date().toISOString().split('T')[0],
    paymentMethod: 'Cash',
  });

  const [expandedSections, setExpandedSections] = useState<Record<string, boolean>>({
    analytics: true,
    services: false,
    expenses: false,
    settings: false,
    cashiers: false,
    branches: false,
    attendance: false,
  });
  const [showKebabMenu, setShowKebabMenu] = useState(false);
  const [isMenuAtBottom, setIsMenuAtBottom] = useState(false);
  const [isMenuAtRight, setIsMenuAtRight] = useState(false);
  const [activeSubTab, setActiveSubTab] = useState<string>('analytics');

  // Custom inner sub-tab controllers
  const [analyticsInnerTab, setAnalyticsInnerTab] = useState<'financial' | 'monthly' | 'productivity'>('monthly');
  const [trendType, setTrendType] = useState<'day' | 'week' | 'month'>('month');
  const [trendTablePage, setTrendTablePage] = useState<number>(1);
  const [servicesInnerTab, setServicesInnerTab] = useState<'rates' | 'perfumes'>('rates');
  const [ratesTab, setRatesTab] = useState<'kiloan' | 'satuan' | 'antar_jemput'>('kiloan');
  const [settingsInnerTab, setSettingsInnerTab] = useState<'general' | 'receipt' | 'wa' | 'data'>('general');

  // Pagination and sort states for Owner Dashboard tables
  const [expensePage, setExpensePage] = useState<number>(1);
  const [expenseSortBy, setExpenseSortBy] = useState<'date' | 'amount' | 'category'>('date');
  const [expenseSortDir, setExpenseSortDir] = useState<'desc' | 'asc'>('desc');
  const [opexSortBy, setOpexSortBy] = useState<'date' | 'amount' | 'category'>('date');
  const [opexSortDir, setOpexSortDir] = useState<'desc' | 'asc'>('desc');
  const [attendancePage, setAttendancePage] = useState<number>(1);

  // Archiving & Cleanup states (Firestore orders_archive + daily_stats)
  const [archiveOlderDays, setArchiveOlderDays] = useState<number>(30);
  const [archivedOrdersList, setArchivedOrdersList] = useState<Order[]>(() => LaughDryDatabase.getArchivedOrders());
  const [showArchivedOrdersModal, setShowArchivedOrdersModal] = useState<boolean>(false);
  const [isArchivingCloud, setIsArchivingCloud] = useState<boolean>(false);
  const [isLoadingArchived, setIsLoadingArchived] = useState<boolean>(false);
  const [archivedHasMore, setArchivedHasMore] = useState<boolean>(true);
  const [dailyStatsRows, setDailyStatsRows] = useState<DailyStatsRecord[]>([]);
  const [isBackfillingDailyStats, setIsBackfillingDailyStats] = useState<boolean>(false);
  const [storageStats, setStorageStats] = useState(() => LaughDryDatabase.getStorageMetrics());

  // Factory Reset 2-Step states
  const [showFactoryResetStep1, setShowFactoryResetStep1] = useState<boolean>(false);
  const [showFactoryResetStep2, setShowFactoryResetStep2] = useState<boolean>(false);
  const [resetConfirmInput, setResetConfirmInput] = useState<string>('');
  const [resetRiskAgreed, setResetRiskAgreed] = useState<boolean>(false);
  const [isFactoryResetting, setIsFactoryResetting] = useState<boolean>(false);
  const [isSyncingFirestore, setIsSyncingFirestore] = useState<boolean>(false);

  // Reset trendTablePage when period unit changes
  React.useEffect(() => {
    setTrendTablePage(1);
  }, [trendType]);

  // Popup lists & Custom date trackers
  const [showMonthlyRevenueDetail, setShowMonthlyRevenueDetail] = useState<boolean>(false);
  const [showPaymentMethodDetail, setShowPaymentMethodDetail] = useState<boolean>(false);
  const [selectedActiveCashier, setSelectedActiveCashier] = useState<any | null>(null);
  const [selectedActivityDetailLabel, setSelectedActivityDetailLabel] = useState<string | null>(null);
  const [isStaffIconPickerOpen, setIsStaffIconPickerOpen] = useState<boolean>(false);
  const [customStaffIconInput, setCustomStaffIconInput] = useState<string>('');
  
  // Date Picker ranges for popular payment methods (defaults to current month)
  const [paymentStartDate, setPaymentStartDate] = useState<string>(() => {
    const d = new Date();
    return `${d.getFullYear()}-${(d.getMonth() + 1).toString().padStart(2, '0')}-01`;
  });
  const [paymentEndDate, setPaymentEndDate] = useState<string>(() => {
    const d = new Date();
    const lastDay = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
    return `${d.getFullYear()}-${(d.getMonth() + 1).toString().padStart(2, '0')}-${lastDay.toString().padStart(2, '0')}`;
  });

  // Perfume CRUD States
  const [perfumes, setPerfumes] = useState(() => LaughDryDatabase.getPerfumes());
  const [showAddPerfume, setShowAddPerfume] = useState<boolean>(false);
  const [editingPerfumeId, setEditingPerfumeId] = useState<string | null>(null);
  const [deleteConfirmPerfumeId, setDeleteConfirmPerfumeId] = useState<string | null>(null);
  const [perfumeForm, setPerfumeForm] = useState({ name: '', description: '', isActive: true, icon: '🌸' });

  // Touch Swipe Gesture State inside OwnerDashboard
  const [touchStartX, setTouchStartX] = useState<number | null>(null);
  const [touchStartY, setTouchStartY] = useState<number | null>(null);

  const SUBTABS = ['analytics', 'services', 'expenses', 'settings', 'cashiers', 'branches', 'attendance'];

  const handleTouchStart = (e: React.TouchEvent) => {
    // Block swipe gesture if touch starts in a horizontally scrollable element (charts, scroll tables)
    if (isInsideHorizontalScrollable(e.target)) {
      setTouchStartX(null);
      setTouchStartY(null);
      return;
    }
    setTouchStartX(e.touches[0].clientX);
    setTouchStartY(e.touches[0].clientY);
  };

  const handleTouchEnd = (e: React.TouchEvent) => {
    if (touchStartX === null || touchStartY === null) return;
    // Block swipe gesture if touch ends in a horizontally scrollable element
    if (isInsideHorizontalScrollable(e.target)) {
      setTouchStartX(null);
      setTouchStartY(null);
      return;
    }
    const touchEndX = e.changedTouches[0].clientX;
    const touchEndY = e.changedTouches[0].clientY;
    
    const diffX = touchStartX - touchEndX;
    const diffY = touchStartY - touchEndY;
    
    // Check horizontal swipe threshold (80px) and ensure direction is mostly X
    if (Math.abs(diffX) > Math.abs(diffY) && Math.abs(diffX) > 80) {
      const curIdx = SUBTABS.indexOf(activeSubTab);
      if (diffX > 0) {
        // Swipe left -> Next tab
        const nextIdx = (curIdx + 1) % SUBTABS.length;
        setActiveSubTab(SUBTABS[nextIdx]);
      } else {
        // Swipe right -> Prev tab
        const prevIdx = (curIdx - 1 + SUBTABS.length) % SUBTABS.length;
        setActiveSubTab(SUBTABS[prevIdx]);
      }
    }
    
    setTouchStartX(null);
    setTouchStartY(null);
  };

  const [reportStartDate, setReportStartDate] = useState<string>(() => getCurrentMonthStartStr());
  const [reportEndDate, setReportEndDate] = useState<string>(() => getTodayDateStr());
  const [expandedServiceGroup, setExpandedServiceGroup] = useState<string | null>(null);
  const [viewingServiceGroupName, setViewingServiceGroupName] = useState<string | null>(null);
  const [activePopupField, setActivePopupField] = useState<'category' | 'unit' | 'promiseDurationUnit' | 'sizeOption' | null>(null);
  const [showToast, setShowToast] = useState<string | null>(null);
  const [showTodayTransactionsModal, setShowTodayTransactionsModal] = useState(false);
  const [todayTransactionsPage, setTodayTransactionsPage] = useState<number>(1);
  const [selectedPaymentMethodDetails, setSelectedPaymentMethodDetails] = useState<string | null>(null);
  const [selectedPaymentMethodPage, setSelectedPaymentMethodPage] = useState<number>(1);
  const [showAccumulatedOmzetModal, setShowAccumulatedOmzetModal] = useState(false);
  const [accumulatedOmzetPage, setAccumulatedOmzetPage] = useState<number>(1);
  const [accumulatedStartDate, setAccumulatedStartDate] = useState(() => getCurrentMonthStartStr());
  const [accumulatedEndDate, setAccumulatedEndDate] = useState(() => getTodayDateStr());
  const [showPiutangModal, setShowPiutangModal] = useState(false);
  const [piutangPage, setPiutangPage] = useState<number>(1);
  const [showOPEXModal, setShowOPEXModal] = useState(false);
  const [opexPage, setOpexPage] = useState<number>(1);
  const [opexFilterStartDate, setOpexFilterStartDate] = useState(() => getCurrentMonthStartStr());
  const [opexFilterEndDate, setOpexFilterEndDate] = useState(() => getTodayDateStr());

  React.useEffect(() => {
    setTodayTransactionsPage(1);
  }, [showTodayTransactionsModal]);

  React.useEffect(() => {
    setSelectedPaymentMethodPage(1);
  }, [selectedPaymentMethodDetails, paymentStartDate, paymentEndDate]);

  React.useEffect(() => {
    setAccumulatedOmzetPage(1);
  }, [showAccumulatedOmzetModal, accumulatedStartDate, accumulatedEndDate]);

  React.useEffect(() => {
    setPiutangPage(1);
  }, [showPiutangModal]);

  React.useEffect(() => {
    setOpexPage(1);
  }, [showOPEXModal, opexFilterStartDate, opexFilterEndDate]);
  const [users, setUsers] = useState<User[]>([]);
  const [attendanceRecords, setAttendanceRecords] = useState<any[]>([]);
  const [attendanceStaffFilter, setAttendanceStaffFilter] = useState<string>('all');
  const [attendanceStatusFilter, setAttendanceStatusFilter] = useState<string>('all');

  // Owner form states (no plaintext password stored)
  const [showEditOwner, setShowEditOwner] = useState(false);
  const [ownerForm, setOwnerForm] = useState({
    name: 'Owner',
    username: 'owner',
    email: ''
  });

  useEffect(() => {
    const owner = users.find(u => u.role === 'owner');
    if (owner) {
      setOwnerForm({
        name: owner.name || 'Owner',
        username: owner.username || 'owner',
        email: owner.email || auth.currentUser?.email || ''
      });
    }
  }, [users]);

  const getOwnerName = () => {
    const owner = users.find(u => u.role === 'owner');
    return owner ? owner.name : 'Andi Owner';
  };

  // Branch form states
  const [showAddBranch, setShowAddBranch] = useState(false);
  const [editingBranchId, setEditingBranchId] = useState<string | null>(null);
  const [branchForm, setBranchForm] = useState({
    name: '',
    address: '',
    phone: '',
    latitude: '',
    longitude: '',
  });
  const [deleteConfirmBranch, setDeleteConfirmBranch] = useState<Branch | null>(null);

  // Cashier form states
  const [showAddCashier, setShowAddCashier] = useState(false);
  const [editingCashierId, setEditingCashierId] = useState<string | null>(null);
  const [cashierForm, setCashierForm] = useState({
    name: '',
    username: '',
    password: '',
    branchId: 'br-1',
  });

  const [expenseStartDate, setExpenseStartDate] = useState(() => getCurrentMonthStartStr());
  const [expenseEndDate, setExpenseEndDate] = useState(() => getTodayDateStr());
  const [selectedMonthlySummaryMonth, setSelectedMonthlySummaryMonth] = useState(() => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
  });
  const [monthlyReportStartDate, setMonthlyReportStartDate] = useState(() => getCurrentMonthStartStr());
  const [monthlyReportEndDate, setMonthlyReportEndDate] = useState(() => getTodayDateStr());
  const [monthlyTransactionsPage, setMonthlyTransactionsPage] = useState<number>(1);

  React.useEffect(() => {
    setMonthlyTransactionsPage(1);
  }, [showMonthlyRevenueDetail, monthlyReportStartDate, monthlyReportEndDate]);

  const [cashierDetailStartDate, setCashierDetailStartDate] = useState(() => getTodayDateStr());
  const [cashierDetailEndDate, setCashierDetailEndDate] = useState(() => getTodayDateStr());

  // Modal konfirmasi sebelum mencetak / mengunduh file pada Log Total Omzet & Pengeluaran
  const [reportConfirmAction, setReportConfirmAction] = useState<{
    type: 'laba_rugi' | 'ringkasan_omzet' | 'ekspor_excel' | 'ekspor_opex_excel' | 'ekspor_opex_pdf' | string;
    title: string;
    description: string;
    badge: string;
    confirmLabel: string;
    icon: string;
    action: () => void;
  } | null>(null);

  // Double verification modal state for restore & reset operations
  const [doubleVerificationState, setDoubleVerificationState] = useState<{
    isOpen: boolean;
    title: string;
    description: string;
    actionButtonText?: string;
    actionButtonVariant?: 'danger' | 'warning' | 'primary';
    onSuccess: () => void | Promise<void>;
  }>({
    isOpen: false,
    title: '',
    description: '',
    onSuccess: () => {}
  });

  const requestDoubleVerification = (params: {
    title: string;
    description: string;
    actionButtonText?: string;
    actionButtonVariant?: 'danger' | 'warning' | 'primary';
    onSuccess: () => void | Promise<void>;
  }) => {
    if (!isAuthorizedOwner) {
      triggerToast('⛔ Akses ditolak: aksi ini hanya tersedia untuk Owner.');
      return;
    }
    setDoubleVerificationState({
      isOpen: true,
      ...params
    });
  };

  useEffect(() => {
    loadDatabaseState();

    // Request permissions for web notification API
    if (typeof window !== 'undefined' && 'Notification' in window) {
      if (Notification.permission === 'default') {
        Notification.requestPermission();
      }
    }

    // Subscribe to Firestore push_notifications collection in real-time
    const unsubscribe = LaundryService.listenPushNotifications((notifs) => {
      // Find new, unread notifications for active sessions
      const unread = notifs.filter(n => !n.isRead);
      if (unread.length > 0) {
        unread.forEach(notif => {
          // Show local system native notifications
          if (typeof window !== 'undefined' && 'Notification' in window && Notification.permission === 'granted') {
            try {
              new Notification(notif.title, {
                body: notif.body,
              });
            } catch (e) {
              console.error("Native notification delivery failed:", e);
            }
          }
          
          // Show elegant modal toast banner
          triggerToast(`🔔 FCM PUSH: ${notif.title}\n${notif.body}`);
        });

        // Toggle read statuses
        try {
          LaundryService.markNotificationsAsRead(unread);
        } catch (e) {
          console.error("Error marking push status read:", e);
        }
      }
    });

    const handleDbUpdate = () => {
      loadDatabaseState();
    };
    window.addEventListener('laughdry_db_synced', handleDbUpdate);
    window.addEventListener('laughdry_data_changed', handleDbUpdate);
    window.addEventListener('laughdry_orders_updated', handleDbUpdate);
    window.addEventListener('laughdry_payments_updated', handleDbUpdate);
    window.addEventListener('laughdry_audit_updated', handleDbUpdate);
    window.addEventListener('laughdry_attendance_updated', handleDbUpdate);
    window.addEventListener('laughdry_settings_updated', handleDbUpdate);
    window.addEventListener('laughdry_templates_updated', handleDbUpdate);
    window.addEventListener('laughdry_perfumes_updated', handleDbUpdate);
    window.addEventListener('laughdry_archived_orders_updated', handleDbUpdate);

    return () => {
      if (unsubscribe) unsubscribe();
      window.removeEventListener('laughdry_db_synced', handleDbUpdate);
      window.removeEventListener('laughdry_data_changed', handleDbUpdate);
      window.removeEventListener('laughdry_orders_updated', handleDbUpdate);
      window.removeEventListener('laughdry_payments_updated', handleDbUpdate);
      window.removeEventListener('laughdry_audit_updated', handleDbUpdate);
      window.removeEventListener('laughdry_attendance_updated', handleDbUpdate);
      window.removeEventListener('laughdry_settings_updated', handleDbUpdate);
      window.removeEventListener('laughdry_templates_updated', handleDbUpdate);
      window.removeEventListener('laughdry_perfumes_updated', handleDbUpdate);
      window.removeEventListener('laughdry_archived_orders_updated', handleDbUpdate);
    };
  }, []);

  const loadDatabaseState = () => {
    setServices(LaughDryDatabase.getServices());
    setExpenses(LaughDryDatabase.getExpenses());
    setOrders(LaughDryDatabase.getOrders());
    setPayments(LaughDryDatabase.getPayments());
    setCustomers(LaughDryDatabase.getCustomers());
    const dbUsers = LaughDryDatabase.getUsers();
    setUsers(dbUsers);
    setPerfumes(LaughDryDatabase.getPerfumes());
    setStorageStats(LaughDryDatabase.getStorageMetrics());
    setArchivedOrdersList(LaughDryDatabase.getArchivedOrders());

    // Find owner in the database and set form values without any plaintext password
    const owner = dbUsers.find(u => u.role === 'owner');
    if (owner) {
      setOwnerForm({
        name: owner.name,
        username: owner.username,
        email: owner.email || auth.currentUser?.email || ''
      });
    }

    setBranches(LaughDryDatabase.getBranches());
    setAuditLogs(LaughDryDatabase.getAuditLogs());
    setTemplates(LaughDryDatabase.getTemplates());
    setSettings(LaughDryDatabase.getSettings());
    setSettingsHistory(LaughDryDatabase.getSettingsHistory());
    setAttendanceRecords(LaughDryDatabase.getAttendance());
    loadTenantAccessControls();
  };

  const loadTenantAccessControls = async () => {
    const ownerUid = getTenantOwnerUid();
    if (!ownerUid || isOfflineSentinelUid(ownerUid)) {
      setAuthorizedUids([]);
      setAuthorizedEmails([]);
      setTenantMembers([]);
      return;
    }
    try {
      const [uids, emails, members] = await Promise.all([
        listAuthorizedUids(ownerUid).catch(() => []),
        listAuthorizedEmails(ownerUid).catch(() => []),
        listTenantMembers(ownerUid).catch(() => []),
      ]);
      setAuthorizedUids(uids);
      setAuthorizedEmails(emails);
      setTenantMembers(members);
    } catch (err) {
      console.warn('Gagal memuat daftar perangkat terotorisasi:', err);
    }
  };

  const handleBrandMediaUpload = async (
    kind: BrandMediaKind,
    settingField: keyof SystemSettings,
    file: File
  ) => {
    if (!isAuthorizedOwner) {
      triggerToast('⛔ Hanya Owner yang dapat mengganti media branding.');
      return;
    }
    setMediaUploadingField(String(settingField));
    try {
      const ownerUid = getTenantOwnerUid();
      const { mediaUri } = await uploadBrandMedia(kind, file, ownerUid || undefined);
      const patch: Partial<SystemSettings> = { [settingField]: mediaUri } as Partial<SystemSettings>;
      if (settingField === 'customReceiptHeaderLogoImg') {
        patch.showHeaderLogoInReceipt = true;
      } else if (settingField === 'logoUrl' && !settings.customReceiptHeaderLogoImg) {
        patch.showHeaderLogoInReceipt = true;
      }
      handleSettingsPatch(patch);
      triggerToast('✅ Gambar terkompresi berhasil disimpan aman di Cloud Firestore & siap dicetak di struk!');
    } catch (err: any) {
      console.error('Upload media gagal:', err);
      triggerToast(`❌ ${err?.message || 'Gagal mengunggah gambar.'}`);
    } finally {
      setMediaUploadingField(null);
    }
  };

  const triggerToast = (msg: string) => {
    setShowToast(msg);
    setTimeout(() => setShowToast(null), 3000);
  };

  // Service CRUD
  const handleSaveService = (e: React.FormEvent) => {
    e.preventDefault();
    if (!isAuthorizedOwner) {
      triggerToast('⛔ Hanya Owner yang dapat mengubah master layanan.');
      return;
    }
    const currentServices = [...services];
    
    const isSatuan = serviceForm.category === 'satuan';
    const isAntarJemput = serviceForm.category === 'antar_jemput' || serviceForm.category === 'antar jemput';
    const computedHours = (isSatuan || isAntarJemput) ? 0 : (serviceForm.promiseDurationUnit === 'Hari' 
      ? Number(serviceForm.promiseDurationVal) * 24 
      : Number(serviceForm.promiseDurationVal));

    const durationText = (isSatuan || isAntarJemput) ? '' : `${serviceForm.promiseDurationVal} ${serviceForm.promiseDurationUnit}`;
    const finalPromiseName = isSatuan 
      ? serviceForm.sizeOption 
      : (isAntarJemput ? (serviceForm.promiseName || 'Antar Jemput') : serviceForm.promiseName);

    if (editingServiceId) {
      const idx = currentServices.findIndex(s => s.id === editingServiceId);
      if (idx !== -1) {
        currentServices[idx] = {
          ...currentServices[idx],
          name: serviceForm.name,
          category: serviceForm.category,
          price: Number(serviceForm.price),
          unit: serviceForm.unit,
          estimateHours: computedHours,
          workflowSteps: serviceForm.workflowSteps,
          promiseName: finalPromiseName,
          promiseDurationText: durationText,
        };
        LaughDryDatabase.logActivity('usr-1', 'Andi Owner', 'owner', 'SERVICE_UPDATE', `Mengubah layanan [${serviceForm.name}] taraf Rp ${serviceForm.price}`);
      }
    } else {
      const newSrv: Service = {
        id: `srv-${Date.now()}`,
        name: serviceForm.name,
        category: serviceForm.category,
        price: Number(serviceForm.price),
        unit: serviceForm.unit,
        estimateHours: computedHours,
        isActive: true,
        workflowSteps: serviceForm.workflowSteps,
        promiseName: finalPromiseName,
        promiseDurationText: durationText,
      };
      currentServices.push(newSrv);
      LaughDryDatabase.logActivity('usr-1', 'Andi Owner', 'owner', 'SERVICE_CREATE', `Membuat layanan baru [${serviceForm.name}] taraf Rp ${serviceForm.price}`);
    }

    LaughDryDatabase.saveServices(currentServices);
    setServices(currentServices);
    setShowAddService(false);
    setEditingServiceId(null);
    setServiceForm({ 
      name: '', 
      category: 'kiloan', 
      price: 0, 
      unit: 'kg', 
      estimateHours: 48, 
      workflowSteps: ['Antri', 'Dicuci', 'Disetrika/Dilipat', 'Dikemas', 'Siap Diambil', 'Selesai'],
      promiseName: 'Reguler',
      promiseDurationVal: 2,
      promiseDurationUnit: 'Hari',
      sizeOption: 'Sedang'
    });
    loadDatabaseState();
    triggerToast("Layanan berhasil disimpan ke PostgreSQL!");
  };

  const startEditService = (srv: Service) => {
    setEditingServiceId(srv.id);
    
    let initialVal = 2;
    let initialUnit: 'Hari' | 'Jam' = 'Hari';
    if (srv.promiseDurationText) {
      const parts = srv.promiseDurationText.split(' ');
      const val = parseInt(parts[0]);
      if (!isNaN(val)) {
        initialVal = val;
        if (parts[1]?.toLowerCase().startsWith('jam')) {
          initialUnit = 'Jam';
        }
      }
    } else {
      if (srv.estimateHours % 24 === 0) {
        initialVal = srv.estimateHours / 24;
        initialUnit = 'Hari';
      } else {
        initialVal = srv.estimateHours;
        initialUnit = 'Jam';
      }
    }

    setServiceForm({
      name: srv.name,
      category: srv.category,
      price: srv.price,
      unit: srv.unit,
      estimateHours: srv.estimateHours,
      workflowSteps: srv.workflowSteps || ['Antri', 'Dicuci', 'Disetrika/Dilipat', 'Dikemas', 'Siap Diambil', 'Selesai'],
      promiseName: srv.category === 'satuan' ? 'Reguler' : (srv.promiseName || (srv.category === 'antar_jemput' || srv.category === 'antar jemput' ? 'Antar Jemput' : 'Reguler')),
      promiseDurationVal: initialVal,
      promiseDurationUnit: initialUnit,
      sizeOption: srv.category === 'satuan' ? (srv.promiseName || 'Sedang') : 'Sedang'
    });
    setShowAddService(true);
  };

  const executeDeleteService = (id: string) => {
    if (!isAuthorizedOwner) {
      triggerToast('⛔ Hanya Owner yang dapat menonaktifkan layanan.');
      return;
    }
    const srv = services.find(s => s.id === id);
    if (!srv) return;
    const updated = services.map(s => s.id === id ? { ...s, isActive: false } : s);
    LaughDryDatabase.saveServices(updated);
    setServices(updated);
    LaughDryDatabase.logActivity('usr-1', 'Andi Owner', 'owner', 'SERVICE_DEACTIVATE', `Menonaktifkan layanan [${srv.name}]`);
    setDeleteConfirmService(null);
    loadDatabaseState();
    triggerToast("Layanan berhasil dinonaktifkan!");
  };

   const startEditExpense = (exp: Expense) => {
    setEditingExpenseId(exp.id);
    setExpenseForm({
      description: exp.description,
      category: exp.category as any,
      amount: exp.amount.toString(),
      branchId: exp.branchId || 'br-1',
      date: exp.date ? exp.date.split('T')[0] : new Date().toISOString().split('T')[0],
      paymentMethod: exp.paymentMethod || 'Cash',
    });
    setShowAddExpense(true);
  };

  const executeDeleteExpense = (id: string) => {
    if (!isAuthorizedOwner) {
      triggerToast('⛔ Hanya Owner yang dapat menghapus pengeluaran dari Dasbor Owner.');
      return;
    }
    const exp = LaughDryDatabase.getExpenses().find(e => e.id === id) || expenses.find(e => e.id === id);
    if (!exp) return;
    LaughDryDatabase.deleteExpenseById(id);
    setExpenses(LaughDryDatabase.getExpenses());
    LaughDryDatabase.logActivity('usr-1', 'Andi Owner', 'owner', 'EXPENSE_DELETE', `Menghapus pengeluaran [${exp.description}]`);
    setDeleteConfirmExpense(null);
    loadDatabaseState();
    triggerToast("Catatan pengeluaran berhasil dihapus!");
  };

  // Expense Create & Update
  const handleAddExpenseSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!isAuthorizedOwner) {
      triggerToast('⛔ Akses ditolak: hanya Owner yang dapat menyimpan di modul ini.');
      return;
    }
    const currentExpenses = [...LaughDryDatabase.getExpenses()];
    const amountSanitized = String(expenseForm.amount).replace(/[,.]/g, '');
    const amountVal = parseFloat(amountSanitized);
    if (isNaN(amountVal) || amountVal <= 0) {
      triggerToast("Masukkan nominal rupiah pengeluaran yang valid!");
      return;
    }
    
    if (editingExpenseId) {
      const idx = currentExpenses.findIndex(ex => ex.id === editingExpenseId);
      if (idx !== -1) {
        currentExpenses[idx] = {
          ...currentExpenses[idx],
          description: expenseForm.description,
          category: expenseForm.category,
          amount: amountVal,
          branchId: expenseForm.branchId,
          date: expenseForm.date ? new Date(expenseForm.date).toISOString() : currentExpenses[idx].date,
          paymentMethod: expenseForm.paymentMethod || 'Cash',
        };
        LaughDryDatabase.logActivity('usr-1', 'Andi Owner', 'owner', 'EXPENSE_UPDATE', `Mengubah pengeluaran [${expenseForm.description}] sebesar Rp ${amountVal} (${expenseForm.paymentMethod})`);
      }
      setEditingExpenseId(null);
    } else {
      const newExp: Expense = {
        id: `exp-${Date.now()}`,
        description: expenseForm.description,
        category: expenseForm.category,
        amount: amountVal,
        branchId: expenseForm.branchId,
        date: expenseForm.date ? new Date(expenseForm.date).toISOString() : new Date().toISOString(),
        recordedBy: 'Andi Owner',
        paymentMethod: expenseForm.paymentMethod || 'Cash',
      };
      currentExpenses.unshift(newExp);
      LaughDryDatabase.logActivity('usr-1', 'Andi Owner', 'owner', 'EXPENSE_RECORD', `Mencatat pengeluaran [${expenseForm.description}] sebesar Rp ${amountVal} (${expenseForm.paymentMethod})`);
    }

    LaughDryDatabase.saveExpenses(currentExpenses);
    setExpenses(currentExpenses);
    setShowAddExpense(false);
    setExpenseForm({ description: '', category: 'Detergen/Softener', amount: '', branchId: 'br-1', date: new Date().toISOString().split('T')[0], paymentMethod: 'Cash' });
    loadDatabaseState();
    triggerToast("Pengeluaran operasional berhasil disimpan!");
  };

  // Cashier CRUD (Firebase Auth + Firestore RBAC, zero stored plaintext passwords)
  const handleSaveCashier = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isAuthorizedOwner) {
      triggerToast('⛔ Akses ditolak: hanya Owner yang dapat mengelola akun kasir.');
      return;
    }

    const nameVal = (cashierForm.name || '').trim();
    const usernameVal = (cashierForm.username || '').trim().toLowerCase().replace(/[^a-z0-9._-]/g, '');
    const passwordVal = (cashierForm.password || '').trim();

    if (!nameVal || !usernameVal) {
      triggerToast("⚠️ Nama lengkap dan username kasir wajib diisi!");
      return;
    }

    if (!editingCashierId && passwordVal.length < 6) {
      triggerToast("⚠️ Password kasir baru minimal 6 karakter (syarat Firebase Auth).");
      return;
    }

    if (editingCashierId && passwordVal.length > 0 && passwordVal.length < 6) {
      triggerToast("⚠️ Password baru kasir minimal 6 karakter.");
      return;
    }

    const currentUsers = [...LaughDryDatabase.getUsers()];
    const tenantOwnerUid = getTenantOwnerUid();
    const isCloudTenant = Boolean(tenantOwnerUid && !isOfflineSentinelUid(tenantOwnerUid));

    if (editingCashierId) {
      const idx = currentUsers.findIndex(u => u.id === editingCashierId);
      if (idx !== -1) {
        const existingStaff = currentUsers[idx];
        const derivedAuthEmail = existingStaff.authEmail || (isCloudTenant ? staffEmailForUsername(usernameVal, tenantOwnerUid) : `${usernameVal}@staff.laughdry.app`);
        let authUid = existingStaff.authUid;
        let migratedToAuth = Boolean(existingStaff.migratedToAuth && existingStaff.authUid);
        let needsPasswordActivation = Boolean(existingStaff.needsPasswordActivation);

        if (isCloudTenant && (!authUid || passwordVal.length >= 6)) {
          if (passwordVal.length >= 6) {
            try {
              const provisioned = await provisionStaffFirebaseAuth(derivedAuthEmail, passwordVal);
              authUid = provisioned.uid;
              migratedToAuth = true;
              needsPasswordActivation = false;
            } catch (authErr: any) {
              const code = authErr?.code || '';
              if (code === 'auth/wrong-password' || code === 'auth/invalid-credential') {
                triggerToast("⚠️ Akun Auth kasir sudah aktif dengan password berbeda. Password tetap memakai kredensial Auth yang aktif.");
              } else {
                triggerToast(`❌ Gagal sinkron Firebase Auth kasir: ${authErr?.message || authErr}`);
                return;
              }
            }
          }
        }

        const updatedStaff = sanitizeUserForStorage({
          ...existingStaff,
          name: nameVal,
          username: usernameVal,
          branchId: cashierForm.branchId || 'br-1',
          authUid,
          authEmail: derivedAuthEmail,
          migratedToAuth,
          needsPasswordActivation,
        });
        currentUsers[idx] = updatedStaff;

        if (isCloudTenant && authUid) {
          try {
            await publishStaffAccessRecords(tenantOwnerUid, updatedStaff, authUid, derivedAuthEmail);
          } catch (err) {
            console.warn("Sinkronasi kasir & RBAC ke Firestore deferred:", err);
          }
        } else {
          LaundryService.saveFirestoreUser(updatedStaff).catch(err => {
            console.warn("Sinkronasi kasir ke Firestore deferred:", err);
          });
        }
        LaughDryDatabase.logActivity('usr-1', getOwnerName(), 'owner', 'USER_UPDATE', `Mengubah akun kasir [${usernameVal}]`);
      }
    } else {
      if (currentUsers.some(u => (u.username || '').toLowerCase() === usernameVal.toLowerCase())) {
        triggerToast("⚠️ Username kasir sudah digunakan! Silakan gunakan username lain.");
        return;
      }

      const derivedAuthEmail = isCloudTenant
        ? staffEmailForUsername(usernameVal, tenantOwnerUid)
        : `${usernameVal}@staff.laughdry.app`;

      let authUid: string | undefined;
      let migratedToAuth = false;
      if (isCloudTenant) {
        try {
          const provisioned = await provisionStaffFirebaseAuth(derivedAuthEmail, passwordVal);
          authUid = provisioned.uid;
          migratedToAuth = true;
        } catch (authErr: any) {
          triggerToast(`❌ Gagal membuat akun login Firebase kasir: ${authErr?.message || authErr}`);
          return;
        }
      }

      const newCashier: User = sanitizeUserForStorage({
        id: `usr-${Date.now()}`,
        name: nameVal,
        role: 'karyawan' as const,
        email: derivedAuthEmail,
        username: usernameVal,
        branchId: cashierForm.branchId || 'br-1',
        authUid,
        authEmail: derivedAuthEmail,
        migratedToAuth,
        needsPasswordActivation: !isCloudTenant,
        permissions: ['create_order'],
      });

      currentUsers.push(newCashier);
      if (isCloudTenant && authUid) {
        try {
          await publishStaffAccessRecords(tenantOwnerUid, newCashier, authUid, derivedAuthEmail);
        } catch (err) {
          console.warn("Sinkronasi RBAC kasir ke Firestore deferred:", err);
        }
      } else {
        LaundryService.saveFirestoreUser(newCashier).catch(err => {
          console.warn("Sinkronasi kasir ke Firestore deferred:", err);
        });
      }
      LaughDryDatabase.logActivity('usr-1', getOwnerName(), 'owner', 'USER_CREATE', `Membuat akun kasir baru [${usernameVal}] (Firebase Auth) untuk cabang ${cashierForm.branchId || 'br-1'}`);
    }

    LaughDryDatabase.saveUsers(currentUsers);
    setUsers(currentUsers);
    setShowAddCashier(false);
    setEditingCashierId(null);
    setCashierForm({ name: '', username: '', password: '', branchId: 'br-1' });
    loadDatabaseState();
    triggerToast("✅ Akun kasir & otorisasi Firebase berhasil disimpan tanpa password plaintext!");
  };

  const handleUpdateStaffIcon = (staffId: string, newAvatar: string) => {
    if (!isAuthorizedOwner) return;
    const currentUsers = [...LaughDryDatabase.getUsers()];
    const idx = currentUsers.findIndex(u => u.id === staffId);
    if (idx !== -1) {
      currentUsers[idx] = sanitizeUserForStorage({
        ...currentUsers[idx],
        avatar: newAvatar,
        icon: newAvatar
      });
      try {
        LaundryService.saveFirestoreUser(currentUsers[idx]).catch(err => {
          console.warn("Sinkronasi avatar kasir ke Firestore:", err);
        });
      } catch (e) {}
      LaughDryDatabase.logActivity('usr-1', getOwnerName(), 'owner', 'USER_UPDATE', `Mengubah ikon profil staff [${currentUsers[idx].name}]`);
      LaughDryDatabase.saveUsers(currentUsers);
      setUsers(currentUsers);
      if (selectedActiveCashier && selectedActiveCashier.id === staffId) {
        setSelectedActiveCashier((prev: any) => ({
          ...prev,
          avatar: newAvatar,
          icon: newAvatar
        }));
      }
      triggerToast(`✅ Ikon staff [${currentUsers[idx].name}] berhasil diperbarui!`);
    }
  };

  const startEditCashier = (u: any) => {
    setEditingCashierId(u.id);
    setCashierForm({
      name: u.name,
      username: u.username,
      password: '',
      branchId: u.branchId || 'br-1',
    });
    setShowAddCashier(true);
  };

  const executeDeleteCashier = async (id: string) => {
    if (!isAuthorizedOwner) {
      triggerToast('⛔ Hanya Owner yang dapat menghapus akun kasir.');
      return;
    }
    if (id === 'usr-1') {
      triggerToast("⚠️ Tidak dapat menghapus akun owner!");
      return;
    }
    const userToDel = users.find(u => u.id === id);
    if (!userToDel) return;
    LaughDryDatabase.deleteUserById(id);
    setUsers(LaughDryDatabase.getUsers());
    const tenantOwnerUid = getTenantOwnerUid();
    if (tenantOwnerUid && !isOfflineSentinelUid(tenantOwnerUid)) {
      await revokeStaffAccessRecords(tenantOwnerUid, userToDel);
    }
    try {
      LaundryService.deleteFirestoreUser(id).catch(err => {
        console.warn("Hapus kasir di Firestore deferred:", err);
      });
    } catch (e) {}
    LaughDryDatabase.logActivity('usr-1', getOwnerName(), 'owner', 'USER_DELETE', `Menghapus akun & mencabut akses kasir [${userToDel.username}]`);
    setDeleteConfirmCashier(null);
    loadDatabaseState();
    triggerToast("✅ Akun kasir & izin aksesnya berhasil dihapus!");
  };

  const handleSaveOwner = (e: React.FormEvent) => {
    e.preventDefault();
    if (!isAuthorizedOwner) {
      triggerToast('⛔ Hanya Owner yang dapat mengubah profil Owner.');
      return;
    }
    const nameVal = (ownerForm.name || '').trim();
    const usernameVal = (ownerForm.username || '').trim().toLowerCase().replace(/[^a-z0-9._-]/g, '');

    if (!nameVal || !usernameVal) {
      triggerToast("⚠️ Nama lengkap dan username profil owner harus diisi!");
      return;
    }

    const currentUsers = [...users];
    const ownerIndex = currentUsers.findIndex(u => u.role === 'owner');
    const existingOwner = ownerIndex !== -1 ? currentUsers[ownerIndex] : null;

    const emailVal = (ownerForm.email || '').trim() || existingOwner?.email || auth.currentUser?.email || '';

    const updatedOwner: User = sanitizeUserForStorage<User>({
      ...(existingOwner || { id: 'usr-1', branchId: 'br-1' }),
      id: existingOwner ? existingOwner.id : 'usr-1',
      name: nameVal,
      username: usernameVal,
      email: emailVal,
      role: 'owner',
      branchId: existingOwner?.branchId || 'br-1',
      authUid: auth.currentUser?.uid || existingOwner?.authUid,
      migratedToAuth: true,
      needsPasswordActivation: false,
    });

    if (ownerIndex !== -1) {
      currentUsers[ownerIndex] = updatedOwner;
    } else {
      currentUsers.unshift(updatedOwner);
    }
    
    LaughDryDatabase.saveUsers(currentUsers);
    setUsers(currentUsers);
    
    try {
      LaundryService.saveFirestoreUser(updatedOwner).catch(err => {
        console.warn("Sinkronasi owner ke Firestore offline/deferred:", err);
      });
    } catch (err) {
      console.warn("Gagal sinkronasi owner ke Firestore:", err);
    }
    
    LaughDryDatabase.logActivity('usr-1', updatedOwner.name, 'owner', 'OWNER_PROFILE_UPDATE', `Mengubah profil owner menjadi [${updatedOwner.name}]`);
    triggerToast("✅ Profil Owner berhasil disimpan ke Database Live (tanpa password lokal)!");
    setShowEditOwner(false);
  };

  const handleTogglePermission = (employeeId: string, permission: string) => {
    if (!isAuthorizedOwner) {
      triggerToast('⛔ Hanya Owner yang dapat mengubah hak akses staf.');
      return;
    }
    const currentUsers = [...users];
    const idx = currentUsers.findIndex(usr => usr.id === employeeId);
    if (idx !== -1) {
      const employee = currentUsers[idx];
      const prevPerms = employee.permissions || [];
      let updatedPerms: string[] = [];
      if (prevPerms.includes(permission)) {
        updatedPerms = prevPerms.filter((p: string) => p !== permission);
      } else {
        updatedPerms = [...prevPerms, permission];
      }
      const updatedEmployee: User = sanitizeUserForStorage<User>({ ...employee, permissions: updatedPerms });
      currentUsers[idx] = updatedEmployee;
      
      LaughDryDatabase.saveUsers(currentUsers);
      setUsers(currentUsers);
      
      LaundryService.saveFirestoreUser(updatedEmployee).catch(err => {
        console.error("Gagal update izin karyawan di Firestore:", err);
      });

      const tenantOwnerUid = getTenantOwnerUid();
      if (tenantOwnerUid && !isOfflineSentinelUid(tenantOwnerUid) && updatedEmployee.authUid) {
        const staffEmail = updatedEmployee.authEmail || staffEmailForUsername(updatedEmployee.username, tenantOwnerUid);
        publishStaffAccessRecords(tenantOwnerUid, updatedEmployee, updatedEmployee.authUid, staffEmail).catch(err => {
          console.error("Gagal sinkronasi permissions ke members/staff_directory:", err);
        });
      }
      
      LaughDryDatabase.logActivity('usr-1', getOwnerName(), 'owner', 'STAFF_PERMS_UPDATE', `Mengubah hak akses staf [${employee.name}]: ${updatedPerms.join(', ') || 'tidak ada'}`);
      triggerToast(`✅ Hak akses ${employee.name} berhasil diperbarui di database!`);
    }
  };

  // Branch database event handlers
  const detectBranchGPS = () => {
    if (!navigator.geolocation) {
      triggerToast("❌ Peramban ini tidak mendukung Layanan GPS Geolocation.");
      return;
    }
    triggerToast("📍 Sedang memindai lokasi satelit GPS...");
    navigator.geolocation.getCurrentPosition(
      (position) => {
        setBranchForm(prev => ({
          ...prev,
          latitude: position.coords.latitude.toFixed(6),
          longitude: position.coords.longitude.toFixed(6),
        }));
        triggerToast("✅ Lokasi GPS Cabang Berhasil Dideteksi!");
      },
      (error) => {
        console.error("Gagal mendeteksi lokasi GPS:", error);
        triggerToast("❌ Gagal memindai GPS: " + error.message);
      },
      { enableHighAccuracy: true, timeout: 8000 }
    );
  };

  const handleSaveBranch = (e: React.FormEvent) => {
    e.preventDefault();
    if (!isAuthorizedOwner) {
      triggerToast('⛔ Hanya Owner yang dapat mengubah data cabang.');
      return;
    }
    if (!branchForm.name.trim() || !branchForm.address.trim() || !branchForm.phone.trim()) {
      triggerToast("Semua kolom harus diisi!");
      return;
    }

    const latVal = branchForm.latitude ? parseFloat(branchForm.latitude) : undefined;
    const lngVal = branchForm.longitude ? parseFloat(branchForm.longitude) : undefined;

    let updatedBranches = [...branches];
    if (editingBranchId) {
      // Edit mode
      updatedBranches = updatedBranches.map(b => 
        b.id === editingBranchId ? { 
          ...b, 
          name: branchForm.name.trim(), 
          address: branchForm.address.trim(), 
          phone: branchForm.phone.trim(),
          latitude: latVal,
          longitude: lngVal
        } : b
      );
      LaughDryDatabase.logActivity('usr-1', 'Andi Owner', 'owner', 'BRANCH_UPDATE', `Mengubah informasi cabang [${branchForm.name}] berpeta GPS`);
      triggerToast("✅ Informasi cabang berhasil diubah!");
    } else {
      // Create mode
      const newId = `br-${Date.now()}`;
      const newBranch: Branch = {
        id: newId,
        name: branchForm.name.trim(),
        address: branchForm.address.trim(),
        phone: branchForm.phone.trim(),
        latitude: latVal,
        longitude: lngVal
      };
      updatedBranches.push(newBranch);
      LaughDryDatabase.logActivity('usr-1', 'Andi Owner', 'owner', 'BRANCH_CREATE', `Menambahkan cabang baru [${branchForm.name}] perpeta GPS`);
      triggerToast("✅ Cabang baru berhasil ditambahkan!");
    }

    LaughDryDatabase.saveBranches(updatedBranches);
    setBranches(updatedBranches);
    setBranchForm({ name: '', address: '', phone: '', latitude: '', longitude: '' });
    setShowAddBranch(false);
    setEditingBranchId(null);
  };

  const startEditBranch = (b: Branch) => {
    setBranchForm({ 
      name: b.name, 
      address: b.address, 
      phone: b.phone,
      latitude: b.latitude ? b.latitude.toString() : '',
      longitude: b.longitude ? b.longitude.toString() : ''
    });
    setEditingBranchId(b.id);
    setShowAddBranch(true);
  };

  const handleUpdateCustomer = (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingCustomer) return;

    const validatedPoints = Number(editingCustomerForm.loyaltyPoints);
    if (isNaN(validatedPoints)) {
      triggerToast("Poin harus berupa angka!");
      return;
    }

    const updated = LaughDryDatabase.getCustomers().map(c => {
      if (c.id === editingCustomer.id) {
        return {
          ...c,
          name: editingCustomerForm.name.trim(),
          phone: editingCustomerForm.phone.trim(),
          address: editingCustomerForm.address.trim(),
          depositBalance: Number(editingCustomerForm.depositBalance) || 0,
          loyaltyPoints: validatedPoints
        };
      }
      return c;
    });

    LaughDryDatabase.saveCustomers(updated);
    setCustomers(LaughDryDatabase.getCustomers());
    setEditingCustomer(null);
    triggerToast("🎉 Informasi pelanggan berhasil diperbarui!");
  };

  const executeDeleteBranch = () => {
    if (!isAuthorizedOwner || !deleteConfirmBranch) return;
    LaughDryDatabase.logActivity('usr-1', 'Andi Owner', 'owner', 'BRANCH_DELETE', `Menghapus cabang [${deleteConfirmBranch.name}]`);
    
    LaughDryDatabase.deleteBranchById(deleteConfirmBranch.id);
    setBranches(LaughDryDatabase.getBranches());
    setDeleteConfirmBranch(null);
    triggerToast("🗑️ Cabang berhasil dihapus!");
  };

  // Reset Simulator Data State
  const [showResetDbConfirm, setShowResetDbConfirm] = useState(false);
  const [isResetting, setIsResetting] = useState(false);

  const executeResetDatabase = async () => {
    if (!isAuthorizedOwner) {
      triggerToast('⛔ Hanya Owner yang dapat mereset database.');
      return;
    }
    try {
      setIsResetting(true);
      await LaughDryDatabase.purgeAllDatabaseData();
      await loadDatabaseState();
      LaughDryDatabase.logActivity('usr-1', 'Andi Owner', 'owner', 'SYSTEM_RESET', 'Mengosongkan sistem dan database live untuk persiapan rilis produksi gratis dari dummy data.');
      setShowResetDbConfirm(false);
      triggerToast("🧹 Database bersih diinisialisasi! Aplikasi siap diluncurkan.");
    } catch (err) {
      triggerToast("❌ Gagal membersihkan database live.");
    } finally {
      setIsResetting(false);
    }
  };

  // Backup file export simulator
  const handleExportBackup = () => {
    const backupStr = LaughDryDatabase.generateBackupJSONString();
    const dataUri = 'data:application/json;charset=utf-8,'+ encodeURIComponent(backupStr);
    const exportFileDefaultName = `laughdry_postgresql_backup_${new Date().toISOString().split('T')[0]}.json`;
    
    const linkElement = document.createElement('a');
    linkElement.setAttribute('href', dataUri);
    linkElement.setAttribute('download', exportFileDefaultName);
    linkElement.click();
    
    LaughDryDatabase.logActivity('usr-1', getOwnerName(), 'owner', 'DATABASE_BACKUP', 'Melakukan ekspor backup database PostgreSQL (.json)');
    triggerToast("File Backup PostgreSQL berhasil diunduh!");
  };

  const handleExportExcel = () => {
    if (orders.length === 0) {
      triggerToast("⚠️ Tidak ada data transaksi untuk diekspor!");
      return;
    }

    const headers = [
      "ID_Transaksi",
      "No_Nota",
      "ID_Pelanggan",
      "Nama_Pelanggan",
      "No_HP_Pelanggan",
      "ID_Cabang",
      "Total_Tagihan",
      "Metode_Pembayaran",
      "Status_Pembayaran",
      "Status_Cucian",
      "Catatan",
      "Dibuat_Pada",
      "Diubah_Pada",
      "Estimasi_Selesai",
      "Selesai_Pada",
      "Tanggal_Pembayaran",
      "Poin_Didapat",
      "Poin_Ditukar",
      "Aroma_Parfum",
      "ID_Kasir",
      "Nama_Kasir",
      "Rincian_Item_JSON"
    ];

    const dataRows = orders.map(order => [
      order.id,
      order.invoiceNumber,
      order.customerId,
      order.customerName,
      order.customerPhone,
      order.branchId,
      order.totalAmount,
      order.paymentMethod,
      order.paymentStatus,
      order.status,
      order.notes,
      order.createdAt,
      order.updatedAt,
      order.estimatedCompletion,
      order.completedAt,
      order.paymentDate || "",
      order.pointsEarned,
      order.pointsRedeemed || 0,
      order.perfume,
      order.cashierId,
      order.cashierName,
      JSON.stringify(order.items)
    ]);

    const data = [headers, ...dataRows];
    const ws = XLSX.utils.aoa_to_sheet(data);
    styleWorksheet(ws);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "Database Transaksi");

    XLSX.writeFile(wb, `laughdry_transaksi_export_${new Date().toISOString().split('T')[0]}.xlsx`);

    LaughDryDatabase.logActivity('usr-1', getOwnerName(), 'owner', 'EXPORT_EXCEL', `Mengekspor ${orders.length} riwayat transaksi ke format Excel`);
    triggerToast(`✅ Berhasil mengekspor ${orders.length} transaksi ke Excel!`);
  };

  const handleDownloadImportTemplate = () => {
    const headers = [
      "ID_Transaksi",
      "No_Nota",
      "ID_Pelanggan",
      "Nama_Pelanggan",
      "No_HP_Pelanggan",
      "ID_Cabang",
      "Total_Tagihan",
      "Metode_Pembayaran",
      "Status_Pembayaran",
      "Status_Cucian",
      "Catatan",
      "Dibuat_Pada",
      "Diubah_Pada",
      "Estimasi_Selesai",
      "Selesai_Pada",
      "Tanggal_Pembayaran",
      "Poin_Didapat",
      "Poin_Ditukar",
      "Aroma_Parfum",
      "ID_Kasir",
      "Nama_Kasir",
      "Rincian_Item_JSON"
    ];

    const sampleRow1 = [
      "ord-sample-01",
      "LD-260614-991",
      "cust-sample-1",
      "Hendra Wijaya",
      "081234567890",
      "br-1",
      35000,
      "Cash",
      "Lunas",
      "Selesai",
      "Cuci bersih setrika wangi sekali",
      new Date().toISOString(),
      new Date().toISOString(),
      new Date(Date.now() + 86400000 * 2).toISOString(),
      new Date().toISOString(),
      new Date().toISOString(),
      35,
      0,
      "Sakura",
      "usr-rian",
      "Rian",
      JSON.stringify([
        {
          id: "item-sample-1",
          serviceId: "srv-1",
          serviceName: "Cuci Satuan Kiloan",
          price: 7000,
          quantity: 5,
          subtotal: 35000
        }
      ])
    ];

    const sampleRow2 = [
      "ord-sample-02",
      "LD-260614-992",
      "cust-sample-2",
      "Siti Maria",
      "089876543210",
      "br-1",
      15000,
      "QRIS",
      "Lunas",
      "Antrean",
      "Jangan campur pakaian warna putih",
      new Date().toISOString(),
      new Date().toISOString(),
      new Date(Date.now() + 86400000).toISOString(),
      "",
      new Date().toISOString(),
      15,
      0,
      "Lavender",
      "usr-rian",
      "Rian",
      ""
    ];

    const data = [headers, sampleRow1, sampleRow2];
    const ws = XLSX.utils.aoa_to_sheet(data);
    styleWorksheet(ws);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "Template Impor Transaksi");

    XLSX.writeFile(wb, "template_impor_laundry.xlsx");
    triggerToast("📥 Template Excel Impor Berhasil Diunduh!");
  };

  const parseExcelDate = (val: any): string => {
    if (!val) return new Date().toISOString();
    
    // If it's already a JS Date object
    if (val instanceof Date) {
      return val.toISOString();
    }

    // If it's a number (Excel date serial format, e.g., 42000+)
    if (typeof val === 'number') {
      const date = new Date((val - 25569) * 86400 * 1000);
      if (!isNaN(date.getTime())) {
        return date.toISOString();
      }
    }

    const str = String(val).trim();
    if (!str) return new Date().toISOString();

    // "YYYY-MM-DD" or similar ISO
    if (/^\d{4}-\d{2}-\d{2}/.test(str)) {
      if (str.length === 10) {
        return `${str}T12:00:00.000Z`;
      }
      return str;
    }

    // DD/MM/YYYY or DD-MM-YYYY or DD/MM/YY etc.
    const dmyMatch = str.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{2,4})(?:\s+(\d{1,2}):(\d{2})(?::(\d{2}))?)?/);
    if (dmyMatch) {
      const day = parseInt(dmyMatch[1], 10);
      const month = parseInt(dmyMatch[2], 10) - 1; // 0-based month
      let year = parseInt(dmyMatch[3], 10);
      if (year < 100) {
        year += 2000;
      }
      const hrs = dmyMatch[4] ? parseInt(dmyMatch[4], 10) : 12;
      const mins = dmyMatch[5] ? parseInt(dmyMatch[5], 10) : 0;
      const secs = dmyMatch[6] ? parseInt(dmyMatch[6], 10) : 0;
      const d = new Date(year, month, day, hrs, mins, secs);
      if (!isNaN(d.getTime())) {
        return d.toISOString();
      }
    }

    // MM/DD/YYYY or similar if fallback
    try {
      const d = new Date(str);
      if (!isNaN(d.getTime())) {
        return d.toISOString();
      }
    } catch {}

    return new Date().toISOString();
  };

  const mapImportedStatus = (val: string): OrderStatus => {
    const norm = String(val || "").trim().toLowerCase();
    if (norm === 'ready' || norm === 'siap' || norm === 'siap ambil' || norm === 'siap diambil' || norm === 'siap_ambil' || norm === 'siap_diambil') {
      return OrderStatus.SIAP_DIAMBIL;
    }
    if (norm === 'antri' || norm === 'antrean' || norm === 'queue') {
      return OrderStatus.ANTRI;
    }
    if (norm === 'dicuci' || norm === 'cuci' || norm === 'laundry') {
      return OrderStatus.DICUCI;
    }
    if (norm === 'disetrika/dilipat' || norm === 'setrika' || norm === 'setrika/lipat' || norm === 'ironing') {
      return OrderStatus.DISETRIKA_DILIPAT;
    }
    if (norm === 'dikemas' || norm === 'kemas' || norm === 'packing') {
      return OrderStatus.DIKEMAS;
    }
    if (norm === 'selesai' || norm === 'completed' || norm === 'done') {
      return OrderStatus.SELESAI;
    }
    if (norm === 'dibatalkan' || norm === 'batal' || norm === 'cancelled') {
      return OrderStatus.DIBATALKAN;
    }
    if (norm === 'dihapus' || norm === 'hapus' || norm === 'deleted') {
      return OrderStatus.DIHAPUS;
    }
    
    const values = Object.values(OrderStatus);
    const matched = values.find(v => v.toLowerCase() === norm);
    if (matched) return matched;
    
    return OrderStatus.SELESAI; // default
  };

  const handleImportExcel = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = (event) => {
      try {
        const data = event.target?.result;
        if (!data) {
          triggerToast("⚠️ File kosong atau tidak valid!");
          return;
        }
        
        // Pass cellDates: true so excel serial dates are parsed into real JS Dates automatically!
        const workbook = XLSX.read(data, { type: 'array', cellDates: true });
        const firstSheetName = workbook.SheetNames[0];
        const worksheet = workbook.Sheets[firstSheetName];
        
        // Convert Sheet to JSON Array of Arrays
        const sheetData = XLSX.utils.sheet_to_json<any[]>(worksheet, { header: 1 });
        if (sheetData.length < 2) {
          triggerToast("⚠️ Format Excel tidak valid (Kurang dari 2 baris)!");
          return;
        }

        const headers = sheetData[0].map((h: any) => String(h || "").trim());
        const idIdx = headers.indexOf("ID_Transaksi");
        const invIdx = headers.indexOf("No_Nota");
        const custIdIdx = headers.indexOf("ID_Pelanggan");
        const custNameIdx = headers.indexOf("Nama_Pelanggan");
        const custPhoneIdx = headers.indexOf("No_HP_Pelanggan");
        const branchIdIdx = headers.indexOf("ID_Cabang");
        const totalIdx = headers.indexOf("Total_Tagihan");
        const payMethodIdx = headers.indexOf("Metode_Pembayaran");
        const payStatusIdx = headers.indexOf("Status_Pembayaran");
        const statusIdx = headers.indexOf("Status_Cucian");
        const notesIdx = headers.indexOf("Catatan");
        const createdIdx = headers.indexOf("Dibuat_Pada");
        const updatedIdx = headers.indexOf("Diubah_Pada");
        const estIdx = headers.indexOf("Estimasi_Selesai");
        const complIdx = headers.indexOf("Selesai_Pada");
              const payDateIdx = headers.indexOf("Tanggal_Pembayaran");
        
        // Flexible lookup for points column (could be Poin, Poin_Didapat, etc.)
        let ptsEarnIdx = headers.indexOf("Poin_Didapat");
        if (ptsEarnIdx === -1) {
          ptsEarnIdx = headers.findIndex(h => {
            const lower = h.toLowerCase().replace(/[\s_-]/g, "");
            return lower === "poin" || lower === "points" || lower === "poindidapat" || lower === "pointsdearned" || lower === "poinmasuk";
          });
        }

        let ptsRedIdx = headers.indexOf("Poin_Ditukar");
        if (ptsRedIdx === -1) {
          ptsRedIdx = headers.findIndex(h => {
            const lower = h.toLowerCase().replace(/[\s_-]/g, "");
            return lower === "poinditukar" || lower === "poinkeluar" || lower === "pointsredeemed" || lower === "pointspent";
          });
        }

        const perfumeIdx = headers.indexOf("Aroma_Parfum");
        const cashierIdIdx = headers.indexOf("ID_Kasir");
        const cashierNameIdx = headers.indexOf("Nama_Kasir");
        const itemsJsonIdx = headers.indexOf("Rincian_Item_JSON");

        if (invIdx === -1 || custNameIdx === -1 || totalIdx === -1) {
          triggerToast("Format kolom Excel salah! Pastikan kolom 'No_Nota', 'Nama_Pelanggan', dan 'Total_Tagihan' tersedia.");
          return;
        }

        const importedOrders: Order[] = [];
        
        for (let k = 1; k < sheetData.length; k++) {
          const cols = sheetData[k];
          if (!cols || cols.length === 0) continue;
          if (!cols[invIdx]) continue; // Skip line without invoice number

          const orderId = (idIdx !== -1 && cols[idIdx]) ? String(cols[idIdx]) : `ord-${Date.now()}-${k}`;
          const invoiceNumber = String(cols[invIdx]);
          const customerId = (custIdIdx !== -1 && cols[custIdIdx]) ? String(cols[custIdIdx]) : `imported-cust-${k}`;
          const customerName = String(cols[custNameIdx] || "");
          const customerPhone = (custPhoneIdx !== -1 && cols[custPhoneIdx]) ? String(cols[custPhoneIdx]) : "";
          const branchId = (branchIdIdx !== -1 && cols[branchIdIdx]) ? String(cols[branchIdIdx]) : "br-1";
          const totalAmount = Number(cols[totalIdx]) || 0;
          const paymentMethod = ((payMethodIdx !== -1 && cols[payMethodIdx]) ? String(cols[payMethodIdx]) : "Cash") as any;
          const paymentStatus = ((payStatusIdx !== -1 && cols[payStatusIdx]) ? String(cols[payStatusIdx]) : "Lunas") as any;
          const rawStatus = (statusIdx !== -1 && cols[statusIdx]) ? String(cols[statusIdx]) : "Selesai";
          const status = mapImportedStatus(rawStatus);
          const notes = (notesIdx !== -1 && cols[notesIdx]) ? String(cols[notesIdx]) : "";
          const createdAt = (createdIdx !== -1 && cols[createdIdx]) ? parseExcelDate(cols[createdIdx]) : new Date().toISOString();
          const updatedAt = (updatedIdx !== -1 && cols[updatedIdx]) ? parseExcelDate(cols[updatedIdx]) : new Date().toISOString();
          const estimatedCompletion = (estIdx !== -1 && cols[estIdx]) ? parseExcelDate(cols[estIdx]) : new Date().toISOString();
          const completedAt = (complIdx !== -1 && cols[complIdx]) ? parseExcelDate(cols[complIdx]) : undefined;
          const paymentDate = (payDateIdx !== -1 && cols[payDateIdx]) 
            ? parseExcelDate(cols[payDateIdx]) 
            : (paymentStatus === 'Lunas' ? parseExcelDate(createdAt) : undefined);
          // Validate and parse pointsEarned to ensure it's a numeric value
          let pointsEarned = 0;
          if (ptsEarnIdx !== -1 && cols[ptsEarnIdx] !== undefined && cols[ptsEarnIdx] !== null) {
            const rawVal = cols[ptsEarnIdx];
            const parsedVal = Number(rawVal);
            if (!isNaN(parsedVal)) {
              pointsEarned = parsedVal;
            } else {
              console.warn(`Nilai pointsEarned (poin) tidak berupa angka pada baris ${k + 1}: ${rawVal}, default ke 0`);
            }
          }

          // Validate and parse pointsRedeemed to ensure it's a numeric value
          let pointsRedeemed: number | undefined = undefined;
          if (ptsRedIdx !== -1 && cols[ptsRedIdx] !== undefined && cols[ptsRedIdx] !== null) {
            const rawVal = cols[ptsRedIdx];
            const parsedVal = Number(rawVal);
            if (!isNaN(parsedVal)) {
              pointsRedeemed = parsedVal;
            } else {
              console.warn(`Nilai pointsRedeemed tidak berupa angka pada baris ${k + 1}: ${rawVal}, default ke 0`);
              pointsRedeemed = 0;
            }
          }
          const perfume = (perfumeIdx !== -1 && cols[perfumeIdx]) ? cols[perfumeIdx] as any : undefined;
          const cashierId = (cashierIdIdx !== -1 && cols[cashierIdIdx]) ? String(cols[cashierIdIdx]) : undefined;
          const cashierName = (cashierNameIdx !== -1 && cols[cashierNameIdx]) ? String(cols[cashierNameIdx]) : undefined;
          
          let items: any[] = [];
          if (itemsJsonIdx !== -1 && cols[itemsJsonIdx]) {
            try {
              items = JSON.parse(String(cols[itemsJsonIdx]));
            } catch {
              items = [{
                id: `item-${Date.now()}-${k}`,
                serviceId: "srv-1",
                serviceName: "Layanan Hasil Import Excel",
                price: totalAmount,
                quantity: 1,
                subtotal: totalAmount
              }];
            }
          } else {
            items = [{
              id: `item-${Date.now()}-${k}`,
              serviceId: "srv-1",
              serviceName: "Cuci Satuan Kiloan",
              price: totalAmount,
              quantity: 1,
              subtotal: totalAmount
            }];
          }

          const newOrder: Order = {
            id: orderId,
            invoiceNumber,
            customerId,
            customerName,
            customerPhone,
            branchId,
            items,
            totalAmount,
            paymentMethod,
            paymentStatus,
            status,
            notes,
            createdAt,
            updatedAt,
            estimatedCompletion,
            completedAt,
            paymentDate,
            pointsEarned,
            pointsRedeemed,
            perfume,
            cashierId,
            cashierName,
            isImported: true
          };
          importedOrders.push(newOrder);
        }

        if (importedOrders.length === 0) {
          triggerToast("⚠️ Tidak ada data valid yang bisa diimpor.");
          return;
        }

        // Backup current database before we modify
        localStorage.setItem('laughdry_backup_orders', JSON.stringify(orders));
        localStorage.setItem('laughdry_backup_customers', JSON.stringify(customers));
        setCanRestoreOrders(true);

        const currentOrders = [...orders];
        let importCount = 0;
        const newOrderIds = new Set<string>();
        
        importedOrders.forEach(imp => {
          const existsIdx = currentOrders.findIndex(o => o.id === imp.id || o.invoiceNumber === imp.invoiceNumber);
          if (existsIdx !== -1) {
            currentOrders[existsIdx] = imp;
          } else {
            currentOrders.push(imp);
            newOrderIds.add(imp.id);
            importCount++;
          }
        });

        LaughDryDatabase.saveOrders(currentOrders);
        setOrders(currentOrders);

        const currentCustomers = [...customers];
        let addedCustomers = 0;
        let updatedCustomersCount = 0;

        importedOrders.forEach(imp => {
          let custIdx = currentCustomers.findIndex(c => c.id === imp.customerId || c.phone === imp.customerPhone);
          
          if (custIdx === -1 && imp.customerName) {
            const newCust: Customer = {
              id: imp.customerId,
              name: imp.customerName,
              phone: imp.customerPhone,
              address: "Hasil Import Excel",
              depositBalance: 0,
              loyaltyPoints: 0,
              createdAt: imp.createdAt,
              lastActive: imp.updatedAt
            };
            currentCustomers.push(newCust);
            custIdx = currentCustomers.length - 1;
            addedCustomers++;
          }

          if (custIdx !== -1) {
            const pEarned = imp.pointsEarned || 0;
            const pRedeemed = imp.pointsRedeemed !== undefined ? imp.pointsRedeemed : 0;
            const netPoints = pEarned - pRedeemed;

            const isNewCustomer = (custIdx >= currentCustomers.length - addedCustomers);
            const isNewOrder = newOrderIds.has(imp.id);

            // Jika pelanggan baru rilis dari excel, kumpulkan semua poin historis transaksinya
            // Jika pelanggan lama, tambahkan poin hanya dari transaksi baru hasil impor agar tidak ganda
            if (isNewCustomer || isNewOrder) {
              if (netPoints !== 0 && !isNaN(netPoints)) {
                const currentPoints = Number(currentCustomers[custIdx].loyaltyPoints);
                const validatedCurrentPoints = isNaN(currentPoints) ? 0 : currentPoints;
                currentCustomers[custIdx].loyaltyPoints = Math.max(0, validatedCurrentPoints + netPoints);
                updatedCustomersCount++;
              }
              currentCustomers[custIdx].lastActive = imp.updatedAt;
            }
          }
        });

        if (addedCustomers > 0 || updatedCustomersCount > 0) {
          LaughDryDatabase.saveCustomers(currentCustomers);
          setCustomers(currentCustomers);
        }

        LaughDryDatabase.logActivity('usr-1', getOwnerName(), 'owner', 'IMPORT_EXCEL', `Mengimpor ${importedOrders.length} transaksi dari file Excel`);
        triggerToast(`🎉 Sukses memproses ${importedOrders.length} transaksi Excel (${importCount} baru, ${importedOrders.length - importCount} update) & ${addedCustomers} pelanggan baru!`);
        
        if (e.target) {
          e.target.value = "";
        }
      } catch (err: any) {
        console.error(err);
        triggerToast(`⚠️ Gagal mengimpor file Excel: ${err.message || err}`);
      }
    };
    reader.readAsArrayBuffer(file);
  };

  const handleRestoreOrdersBackup = () => {
    const rawBackupOrders = localStorage.getItem('laughdry_backup_orders');
    const rawBackupCustomers = localStorage.getItem('laughdry_backup_customers');
    if (!rawBackupOrders) {
      triggerToast("⚠️ Tidak ada data backup transaksi sebelumnya untuk dikembalikan.");
      return;
    }
    try {
      const backupOrders = JSON.parse(rawBackupOrders);
      const backupCustomers = rawBackupCustomers ? JSON.parse(rawBackupCustomers) : [];
      
      LaughDryDatabase.saveOrders(backupOrders);
      setOrders(backupOrders);
      
      if (backupCustomers.length > 0) {
        LaughDryDatabase.saveCustomers(backupCustomers);
        setCustomers(backupCustomers);
      }
      
      localStorage.removeItem('laughdry_backup_orders');
      localStorage.removeItem('laughdry_backup_customers');
      setCanRestoreOrders(false);
      
      LaughDryDatabase.logActivity('usr-1', getOwnerName(), 'owner', 'RESTORE_ORDER_EXCEL', `Mengembalikan database transaksi sebelum impor terakhir`);
      triggerToast("🎉 Database transaksi laundry berhasil dikembalikan ke kondisi sebelum impor terakhir!");
    } catch (err: any) {
      console.error(err);
      triggerToast(`⚠️ Gagal mengembalikan data backup: ${err.message || err}`);
    }
  };

  const handleImportArchivedJSON = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = (event) => {
      try {
        const content = event.target?.result as string;
        const result = LaughDryDatabase.importArchivedOrdersJSON(content, 'merge');
        if (result.success) {
          const freshArchived = LaughDryDatabase.getArchivedOrders();
          setArchivedOrdersList(freshArchived);
          setStorageStats(LaughDryDatabase.getStorageMetrics());
          ArchiveService.importOrdersToArchive(freshArchived)
            .then(({ importedCount }) => {
              triggerToast(`✅ ${result.message} (${importedCount} tersimpan ke orders_archive Cloud)`);
            })
            .catch((cloudErr) => {
              triggerToast(`⚠️ Impor lokal berhasil, namun gagal unggah ke orders_archive: ${cloudErr?.message || cloudErr}`);
            });
        } else {
          triggerToast(`⚠️ Gagal mengimpor arsip: ${result.message}`);
        }
      } catch (err: any) {
        console.error("Archive import error:", err);
        triggerToast(`❌ Format file tidak valid: ${err.message || err}`);
      } finally {
        if (e.target) {
          e.target.value = '';
        }
      }
    };
    reader.readAsText(file);
  };

  const handleDownloadExpenseTemplate = () => {
    const headers = [
      "Tanggal",
      "Kategori",
      "Deskripsi_Pengeluaran",
      "Jumlah_Biaya",
      "ID_Cabang",
      "Disimpan_Oleh",
      "Metode_Pembayaran"
    ];

    const sampleRow1 = [
      new Date().toISOString().split('T')[0],
      "Detergen/Softener",
      "Pembelian Detergen Sakura Wangi 5L & Softener Soft",
      155000,
      "br-1",
      getOwnerName(),
      "Cash"
    ];

    const sampleRow2 = [
      new Date().toISOString().split('T')[0],
      "Listrik",
      "Pembelian Token Listrik Cabang Utama",
      250000,
      "br-1",
      getOwnerName(),
      "QRIS"
    ];

    const sampleRow3 = [
      new Date().toISOString().split('T')[0],
      "Gaji",
      "Gaji Bulanan Staff Rian",
      2200000,
      "br-1",
      getOwnerName(),
      "Cash"
    ];

    const sampleRow4 = [
      new Date().toISOString().split('T')[0],
      "Gas",
      "Pembelian Tabung Gas LPG 12kg untuk Pengering",
      165000,
      "br-1",
      getOwnerName(),
      "Cash"
    ];

    const data = [headers, sampleRow1, sampleRow2, sampleRow3, sampleRow4];
    const ws = XLSX.utils.aoa_to_sheet(data);
    styleWorksheet(ws);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "Template Impor OPEX");

    XLSX.writeFile(wb, "template_impor_opex.xlsx");
    triggerToast("📥 Template Excel OPEX Berhasil Diunduh!");
  };

  const handleImportExpensesExcel = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = (event) => {
      try {
        const data = event.target?.result;
        if (!data) {
          triggerToast("⚠️ File kosong atau tidak valid!");
          return;
        }

        const workbook = XLSX.read(data, { type: 'array', cellDates: true });
        const firstSheetName = workbook.SheetNames[0];
        const worksheet = workbook.Sheets[firstSheetName];

        const sheetData = XLSX.utils.sheet_to_json<any[]>(worksheet, { header: 1 });
        if (sheetData.length < 2) {
          triggerToast("⚠️ Format Excel tidak valid (Kurang dari 2 baris)!");
          return;
        }

        const headers = sheetData[0].map((h: any) => String(h || "").trim());
        const dateIdx = headers.findIndex(h => h === "Tanggal" || h === "Waktu");
        const categoryIdx = headers.findIndex(h => h === "Kategori" || h === "Mata_Anggaran");
        const descIdx = headers.findIndex(h => h === "Deskripsi_Pengeluaran" || h === "Deskripsi");
        const amountIdx = headers.findIndex(h => h === "Jumlah_Biaya" || h === "Jumlah" || h === "Nominal");
        const branchIdx = headers.findIndex(h => h === "ID_Cabang" || h === "Cabang");
        const recordedIdx = headers.findIndex(h => h === "Disimpan_Oleh" || h === "Recorded_By" || h === "Petugas");
        const payMethodIdx = headers.findIndex(h => h === "Metode_Pembayaran" || h === "Metode" || h === "Payment_Method" || h === "Payment" || h === "Metode_Pengeluaran" || h === "Keluar_Lewat");

        if (descIdx === -1 || amountIdx === -1 || categoryIdx === -1) {
          triggerToast("⚠️ Format kolom Excel salah! Pastikan kolom 'Kategori', 'Deskripsi_Pengeluaran', dan 'Jumlah_Biaya' tersedia.");
          return;
        }

        const importedExpenses: Expense[] = [];

        for (let k = 1; k < sheetData.length; k++) {
          const cols = sheetData[k];
          if (!cols || cols.length === 0) continue;
          if (!cols[descIdx] && !cols[amountIdx]) continue; // Skip empty rows

          const rawDate = dateIdx !== -1 ? cols[dateIdx] : undefined;
          const date = rawDate ? parseExcelDate(rawDate) : new Date().toISOString();
          
          let categoryStr = categoryIdx !== -1 ? String(cols[categoryIdx] || "Lainnya").trim() : "Lainnya";
          // Map to known category options or default to 'Lainnya'
          const validCategories = ["Gaji", "Listrik", "Air", "Sewa", "Perlengkapan", "Detergen/Softener", "Transportasi", "Maintenance", "Gas", "Lainnya"];
          let category: any = "Lainnya";
          const matched = validCategories.find(c => c.toLowerCase() === categoryStr.toLowerCase());
          if (matched) {
            category = matched;
          } else {
            // Check subsets
            if (categoryStr.toLowerCase().includes("gaji") || categoryStr.toLowerCase().includes("pay")) category = "Gaji";
            else if (categoryStr.toLowerCase().includes("listrik") || categoryStr.toLowerCase().includes("token")) category = "Listrik";
            else if (categoryStr.toLowerCase().includes("air") || categoryStr.toLowerCase().includes("pdam")) category = "Air";
            else if (categoryStr.toLowerCase().includes("sewa") || categoryStr.toLowerCase().includes("kontrak")) category = "Sewa";
            else if (categoryStr.toLowerCase().includes("detergen") || categoryStr.toLowerCase().includes("sabun") || categoryStr.toLowerCase().includes("softener")) category = "Detergen/Softener";
            else if (categoryStr.toLowerCase().includes("perlengkapan") || categoryStr.toLowerCase().includes("plastik")) category = "Perlengkapan";
            else if (categoryStr.toLowerCase().includes("transport") || categoryStr.toLowerCase().includes("bensin") || categoryStr.toLowerCase().includes("ojek")) category = "Transportasi";
            else if (categoryStr.toLowerCase().includes("mainten") || categoryStr.toLowerCase().includes("perbaikan") || categoryStr.toLowerCase().includes("servis")) category = "Maintenance";
            else if (categoryStr.toLowerCase().includes("gas") || categoryStr.toLowerCase().includes("lpg") || categoryStr.toLowerCase().includes("tabung")) category = "Gas";
          }

          const description = String(cols[descIdx] || "Pengeluaran Hasil Impor");
          const amount = Number(cols[amountIdx]) || 0;
          const branchId = branchIdx !== -1 && cols[branchIdx] ? String(cols[branchIdx]) : "br-1";
          const recordedBy = recordedIdx !== -1 && cols[recordedIdx] ? String(cols[recordedIdx]) : "Andi Owner";

          let paymentMethod = 'Cash';
          if (payMethodIdx !== -1 && cols[payMethodIdx]) {
            const rawMethod = String(cols[payMethodIdx]).trim().toUpperCase();
            if (rawMethod.includes("QRIS")) {
              paymentMethod = "QRIS";
            } else if (rawMethod.includes("CASH") || rawMethod.includes("TUNAI")) {
              paymentMethod = "Cash";
            } else {
              paymentMethod = String(cols[payMethodIdx]).trim();
            }
          }

          importedExpenses.push({
            id: `exp-imported-${Date.now()}-${k}`,
            description,
            category,
            amount,
            branchId,
            date,
            recordedBy,
            paymentMethod
          });
        }

        if (importedExpenses.length === 0) {
          triggerToast("⚠️ Tidak ada data pengeluaran valid yang bisa diimpor.");
          return;
        }

        // Backup expenses before modifying
        localStorage.setItem('laughdry_backup_expenses', JSON.stringify(expenses));
        setCanRestoreExpenses(true);

        const currentExpenses = [...expenses];
        currentExpenses.unshift(...importedExpenses);

        LaughDryDatabase.saveExpenses(currentExpenses);
        setExpenses(currentExpenses);

        LaughDryDatabase.logActivity('usr-1', getOwnerName(), 'owner', 'IMPORT_EXP_EXCEL', `Mengimpor ${importedExpenses.length} data pengeluaran dari Excel`);
        triggerToast(`🎉 Berhasil mengimpor ${importedExpenses.length} data pengeluaran OPEX!`);

        if (e.target) {
          e.target.value = "";
        }
      } catch (err: any) {
        console.error(err);
        triggerToast(`⚠️ Gagal mengimpor data pengeluaran Excel: ${err.message || err}`);
      }
    };
    reader.readAsArrayBuffer(file);
  };

  const handleRestoreExpensesBackup = () => {
    const rawBackupExpenses = localStorage.getItem('laughdry_backup_expenses');
    if (!rawBackupExpenses) {
      triggerToast("⚠️ Tidak ada data backup pengeluaran sebelumnya untuk dikembalikan.");
      return;
    }
    try {
      const backupExpenses = JSON.parse(rawBackupExpenses);
      
      LaughDryDatabase.saveExpenses(backupExpenses);
      setExpenses(backupExpenses);
      
      localStorage.removeItem('laughdry_backup_expenses');
      setCanRestoreExpenses(false);
      
      LaughDryDatabase.logActivity('usr-1', getOwnerName(), 'owner', 'RESTORE_EXP_EXCEL', `Mengembalikan database pengeluaran (OPEX) ke kondisi sebelum impor terakhir`);
      triggerToast("🎉 Database pengeluaran (OPEX) berhasil dikembalikan ke kondisi sebelum impor terakhir!");
    } catch (err: any) {
      console.error(err);
      triggerToast(`⚠️ Gagal mengembalikan data backup pengeluaran: ${err.message || err}`);
    }
  };

  const handleExportExpensesExcel = () => {
    if (filteredExpenses.length === 0) {
      triggerToast("⚠️ Tidak ada data pengeluaran untuk diekspor ke Excel!");
      return;
    }

    const headers = [
      "Tanggal",
      "Kategori",
      "Deskripsi_Pengeluaran",
      "Jumlah_Biaya",
      "ID_Cabang",
      "Disimpan_Oleh",
      "Metode_Pembayaran"
    ];

    const dataRows = filteredExpenses.map(exp => [
      new Date(exp.date).toISOString().split('T')[0],
      exp.category,
      exp.description,
      exp.amount,
      exp.branchId || "br-1",
      exp.recordedBy || getOwnerName(),
      exp.paymentMethod || "Cash"
    ]);

    const data = [headers, ...dataRows];
    const ws = XLSX.utils.aoa_to_sheet(data);
    styleWorksheet(ws);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "Pengeluaran OPEX");

    const filename = `laughdry_pengeluaran_opex_${expenseStartDate}_sd_${expenseEndDate}.xlsx`;
    XLSX.writeFile(wb, filename);

    LaughDryDatabase.logActivity('usr-1', getOwnerName(), 'owner', 'EXPORT_EXPENSE_EXCEL', `Mengekspor ${filteredExpenses.length} data pengeluaran ke Excel sesuai template`);
    triggerToast(`✅ Berhasil mengekspor ${filteredExpenses.length} data pengeluaran ke Excel (.xlsx)!`);
  };

  const handleExportExpensesPDF = () => {
    if (filteredExpenses.length === 0) {
      triggerToast("⚠️ Tidak ada data pengeluaran untuk diekspor ke PDF!");
      return;
    }

    const branchName = selectedBranch === 'all' 
      ? 'Semua Cabang' 
      : (branches.find(b => b.id === selectedBranch)?.name || selectedBranch);

    downloadExpensesReportPDF(
      filteredExpenses,
      `${expenseStartDate} s.d ${expenseEndDate}`,
      getOwnerName(),
      branchName
    );

    LaughDryDatabase.logActivity('usr-1', getOwnerName(), 'owner', 'EXPORT_EXPENSE_PDF', `Mengekspor ${filteredExpenses.length} data pengeluaran ke dokumen PDF`);
    triggerToast(`✅ Berhasil mengunduh dokumen Laporan Pengeluaran PDF (${filteredExpenses.length} data)!`);
  };

  const handleTemplateChange = (id: string, body: string) => {
    const updated = templates.map(t => t.id === id ? { ...t, body } : t);
    LaughDryDatabase.saveTemplates(updated);
    setTemplates(updated);
    triggerToast("Template WhatsApp berhasil disimpan!");
  };

  const insertVariableAtCursor = (tmplId: string, variable: string) => {
    const textarea = document.getElementById(`wa-tmpl-text-${tmplId}`) as HTMLTextAreaElement;
    if (textarea) {
      const start = textarea.selectionStart;
      const end = textarea.selectionEnd;
      const text = textarea.value;
      const before = text.substring(0, start);
      const after = text.substring(end, text.length);
      const newValue = before + variable + after;
      
      const updated = templates.map(t => t.id === tmplId ? { ...t, body: newValue } : t);
      LaughDryDatabase.saveTemplates(updated);
      setTemplates(updated);
      triggerToast(`Variabel ${variable} berhasil disisipkan!`);

      setTimeout(() => {
        textarea.focus();
        const newCursorPos = start + variable.length;
        textarea.setSelectionRange(newCursorPos, newCursorPos);
      }, 50);
    }
  };

  const handleSettingsPatch = (patch: Partial<SystemSettings>) => {
    const updated = {
      ...settingsRef.current,
      ...patch,
      updatedAt: new Date().toISOString(),
    } as SystemSettings;
    settingsRef.current = updated;
    setSettingsSaveStatus('saving');
    LaughDryDatabase.saveSettings(updated, { skipQueueSync: true });
    setSettings(updated);

    LaundryService.saveSettings(updated)
      .then(() => {
        setSettingsSaveStatus('saved');
      })
      .catch((err) => {
        console.error("Gagal save settings ke Firestore secara langsung:", err);
        LaughDryDatabase.queueSync('settings', 'save', 'system', updated);
        setSettingsSaveStatus('error');
      });
  };

  const handleSettingsChange = (field: string, val: any) => {
    handleSettingsPatch({ [field]: val } as Partial<SystemSettings>);
  };

  const handleExpenseSortChange = (field: 'date' | 'amount' | 'category') => {
    if (expenseSortBy === field) {
      setExpenseSortDir(prev => (prev === 'desc' ? 'asc' : 'desc'));
    } else {
      setExpenseSortBy(field);
      setExpenseSortDir(field === 'category' ? 'asc' : 'desc');
    }
    setExpensePage(1);
  };

  const handleOpexSortChange = (field: 'date' | 'amount' | 'category') => {
    if (opexSortBy === field) {
      setOpexSortDir(prev => (prev === 'desc' ? 'asc' : 'desc'));
    } else {
      setOpexSortBy(field);
      setOpexSortDir(field === 'category' ? 'asc' : 'desc');
    }
    setOpexPage(1);
  };

  const sortExpenseItems = (list: Expense[], field: 'date' | 'amount' | 'category', dir: 'desc' | 'asc') => {
    const sign = dir === 'asc' ? 1 : -1;
    return [...list].sort((a, b) => {
      if (field === 'amount') {
        return ((Number(a.amount) || 0) - (Number(b.amount) || 0)) * sign;
      }
      if (field === 'category') {
        const catCmp = (a.category || '').localeCompare(b.category || '', 'id-ID');
        if (catCmp !== 0) return catCmp * sign;
        return new Date(b.date).getTime() - new Date(a.date).getTime();
      }
      return (new Date(a.date).getTime() - new Date(b.date).getTime()) * sign;
    });
  };

  // CALCULATIONS (with branch filters)
  const filteredOrders = orders.filter(
    o => selectedBranch === 'all' || o.branchId === selectedBranch || (!o.branchId && branches[0]?.id === selectedBranch)
  );
  const filteredExpenses = sortExpenseItems(
    expenses.filter(e => {
      const branchMatch = selectedBranch === 'all' || e.branchId === selectedBranch;
      if (!branchMatch) return false;
      
      // Check Date Range if set
      const expenseDateOnly = e.date.split('T')[0];
      if (expenseStartDate && expenseDateOnly < expenseStartDate) return false;
      if (expenseEndDate && expenseDateOnly > expenseEndDate) return false;
      
      return true;
    }),
    expenseSortBy,
    expenseSortDir
  );

  // Core indicators
  const totalOmzet = filteredOrders
    .filter(o => o.paymentStatus === 'Lunas' && o.status !== OrderStatus.DIBATALKAN && o.status !== OrderStatus.DIHAPUS)
    .reduce((sum, o) => sum + o.totalAmount, 0);

  const totalPiutang = filteredOrders
    .filter(o => o.paymentStatus !== 'Lunas' && o.status !== OrderStatus.DIBATALKAN && o.status !== OrderStatus.DIHAPUS)
    .reduce((sum, o) => sum + o.totalAmount, 0);

  const activeOrdersCount = filteredOrders.filter(o => {
    const st = normalizeOrderStatus(o.status);
    return st !== OrderStatus.SELESAI && st !== OrderStatus.DIBATALKAN && st !== OrderStatus.DIHAPUS;
  }).length;
  const completedOrdersCount = filteredOrders.filter(o => normalizeOrderStatus(o.status) === OrderStatus.SELESAI).length;
  
  const totalOPEX = expenses
    .filter(e => selectedBranch === 'all' || e.branchId === selectedBranch)
    .reduce((sum, e) => sum + e.amount, 0);
  const labaKotor = totalOmzet; // Revenue riil
  const labaBersih = totalOmzet - totalOPEX;

  const todayDateStr = new Date().toISOString().slice(0, 10);
  const activeTodayStr = todayDateStr;

  const orderHariIniCount = filteredOrders.filter(
    o => !o.isImported && getOrderLocalDate(o.paymentDate || o.createdAt) === activeTodayStr && o.paymentStatus === 'Lunas' && o.status !== OrderStatus.DIBATALKAN && o.status !== OrderStatus.DIHAPUS
  ).length;
  const omzetHariIni = filteredOrders
    .filter(o => !o.isImported && getOrderLocalDate(o.paymentDate || o.createdAt) === activeTodayStr && o.paymentStatus === 'Lunas' && o.status !== OrderStatus.DIBATALKAN && o.status !== OrderStatus.DIHAPUS)
    .reduce((sum, o) => sum + o.totalAmount, 0);

  const piutangHariIni = filteredOrders
    .filter(o => !o.isImported && getOrderLocalDate(o.createdAt) === activeTodayStr && o.paymentStatus !== 'Lunas' && o.status !== OrderStatus.DIBATALKAN && o.status !== OrderStatus.DIHAPUS)
    .reduce((sum, o) => sum + o.totalAmount, 0);

  // Business Intelligence Forecasting (Linear Regression trend)
  // Let's analyze omzet of 28th, 29th, 30th May 2026 to output standard forecast
  const getOmzetByDate = (dateStr: string) => {
    return filteredOrders
      .filter(o => !o.isImported && getOrderLocalDate(o.paymentDate || o.createdAt) === dateStr && o.paymentStatus === 'Lunas' && o.status !== OrderStatus.DIBATALKAN && o.status !== OrderStatus.DIHAPUS)
      .reduce((sum, o) => sum + o.totalAmount, 0);
  };

  const o28 = getOmzetByDate('2026-05-28');
  const o29 = getOmzetByDate('2026-05-29');
  const o30 = getOmzetByDate('2026-05-30');

  // Simple Trend Projection: y = ax + b
  // let x = 1 (28 May), 2 (29 May), 3 (30 May). Forecast for x = 4 (31 May)
  // Fit slope using linear trend of indices 1,2,3
  const meanX = 2;
  const meanY = (o28 + o29 + o30) / 3;
  const slopeNumerator = (1 - meanX) * (o28 - meanY) + (2 - meanX) * (o29 - meanY) + (3 - meanX) * (o30 - meanY);
  const slopeDenominator = (1 - meanX) ** 2 + (2 - meanX) ** 2 + (3 - meanX) ** 2;
  const slope = slopeDenominator !== 0 ? slopeNumerator / slopeDenominator : 0;
  const intercept = meanY - slope * meanX;
  const projectedOmzetEsok = Math.max(0, Math.round(slope * 4 + intercept));

  // Customer retention
  const inactiveCustomers = customers.filter(c => {
    const elapsedDays = (new Date('2026-05-30').getTime() - new Date(c.lastActive).getTime()) / (1000 * 60 * 60 * 24);
    return elapsedDays > 90; // > 3 months
  });

  const activeCustomersCount = customers.length - inactiveCustomers.length;

  // Group services by Name
  const groupedServices = React.useMemo(() => {
    const activeServices = services.filter(s => s.isActive);
    const groups: { [name: string]: Service[] } = {};
    activeServices.forEach(s => {
      if (!groups[s.name]) {
        groups[s.name] = [];
      }
      groups[s.name].push(s);
    });
    return groups;
  }, [services]);

  // Real-time Cashier Performance Calculation
  const cashierMetricsData = React.useMemo(() => {
    const cashierMap: { [key: string]: { id: string; name: string; username: string; totalRevenue: number; transactionCount: number; avatar: string } } = {};

    // 1. Initialise existing kasir users
    users.forEach(u => {
      if (u.role === 'karyawan') {
        cashierMap[u.id] = {
          id: u.id,
          name: u.name,
          username: u.username || u.name.split(' ')[0].toLowerCase(),
          totalRevenue: 0,
          transactionCount: 0,
          avatar: u.avatar || u.icon || `https://api.dicebear.com/7.x/adventurer/svg?seed=${encodeURIComponent(u.name)}`,
        };
      }
    });

    const start = cashierDetailStartDate ? new Date(cashierDetailStartDate + 'T00:00:00') : null;
    const end = cashierDetailEndDate ? new Date(cashierDetailEndDate + 'T23:59:59') : null;

    // 2. Aggregate from orders within the selected analysis period
    orders.forEach(o => {
      if (o.status !== OrderStatus.DIBATALKAN && o.status !== OrderStatus.DIHAPUS) {
        const orderDate = new Date(o.createdAt);
        if (start && orderDate < start) return;
        if (end && orderDate > end) return;

        const cashierId = o.cashierId || 'usr-2'; // Default to Rian
        const cashierName = o.cashierName || 'Rian Karyawan';
        const userObj = users.find(u => u.id === cashierId || u.name.toLowerCase() === cashierName.toLowerCase());
        const targetId = userObj ? userObj.id : cashierId;

        if (!cashierMap[targetId]) {
          cashierMap[targetId] = {
            id: targetId,
            name: userObj ? userObj.name : cashierName,
            username: userObj ? (userObj.username || userObj.name.split(' ')[0].toLowerCase()) : cashierName.split(' ')[0].toLowerCase(),
            totalRevenue: 0,
            transactionCount: 0,
            avatar: userObj?.avatar || userObj?.icon || `https://api.dicebear.com/7.x/adventurer/svg?seed=${encodeURIComponent(cashierName)}`,
          };
        }

        cashierMap[targetId].totalRevenue += o.totalAmount;
        cashierMap[targetId].transactionCount += 1;
      }
    });

    return Object.values(cashierMap);
  }, [orders, users, cashierDetailStartDate, cashierDetailEndDate]);

  // Real-time Selected Month Transactions List for Detail Popup
  const monthlyTransactions = React.useMemo(() => {
    const start = monthlyReportStartDate;
    const end = monthlyReportEndDate;
    return filteredOrders.filter(o => {
      if (o.status === OrderStatus.DIBATALKAN || o.status === OrderStatus.DIHAPUS) return false;
      const paymentTime = getOrderLocalDate(o.paymentDate || o.createdAt);
      return paymentTime >= start && paymentTime <= end;
    });
  }, [monthlyReportStartDate, monthlyReportEndDate, filteredOrders]);

  // Payment Method Breakdown and Top Popular Method based on custom Date Picker Range
  const popularPaymentMethodStats = React.useMemo(() => {
    const methodCounts: { [key: string]: { count: number; totalAmount: number } } = {
      'Cash': { count: 0, totalAmount: 0 },
      'QRIS': { count: 0, totalAmount: 0 },
      'Transfer': { count: 0, totalAmount: 0 },
      'Deposit': { count: 0, totalAmount: 0 }
    };

    const start = paymentStartDate ? new Date(paymentStartDate + "T00:00:00") : null;
    const end = paymentEndDate ? new Date(paymentEndDate + "T23:59:59") : null;

    let inRangeTransactionsCount = 0;

    filteredOrders.forEach(o => {
      if (o.status === OrderStatus.DIBATALKAN || o.status === OrderStatus.DIHAPUS || o.paymentStatus !== 'Lunas') return;
      const oDate = new Date(o.createdAt);
      if (start && oDate < start) return;
      if (end && oDate > end) return;

      const pm = o.paymentMethod || 'Cash';
      if (!methodCounts[pm]) {
        methodCounts[pm] = { count: 0, totalAmount: 0 };
      }
      methodCounts[pm].count++;
      methodCounts[pm].totalAmount += o.totalAmount;
      inRangeTransactionsCount++;
    });

    let bestMethod = 'Cash';
    let maxCount = -1;
    Object.keys(methodCounts).forEach(m => {
      if (methodCounts[m].count > maxCount) {
        maxCount = methodCounts[m].count;
        bestMethod = m;
      }
    });

    return {
      bestMethod,
      maxCount,
      allMethods: methodCounts,
      totalCount: inRangeTransactionsCount
    };
  }, [filteredOrders, paymentStartDate, paymentEndDate]);

  // Selected Payment Method Detail Transactions
  const selectedPaymentMethodTransactions = React.useMemo(() => {
    if (!selectedPaymentMethodDetails) return [];
    const start = paymentStartDate ? new Date(paymentStartDate + "T00:00:00") : null;
    const end = paymentEndDate ? new Date(paymentEndDate + "T23:59:59") : null;
    
    return filteredOrders.filter(o => {
      if (o.status === OrderStatus.DIBATALKAN || o.status === OrderStatus.DIHAPUS || o.paymentStatus !== 'Lunas') return false;
      const oDate = new Date(o.createdAt);
      if (start && oDate < start) return false;
      if (end && oDate > end) return false;
      
      const pm = o.paymentMethod || 'Cash';
      return pm.toLowerCase() === selectedPaymentMethodDetails.toLowerCase();
    });
  }, [selectedPaymentMethodDetails, filteredOrders, paymentStartDate, paymentEndDate]);

  // Muat agregat harian dari daily_stats/{branchId_YYYYMMDD} agar dasbor tidak memindai seluruh order
  useEffect(() => {
    let active = true;
    const branchFilter = selectedBranch === 'all' ? undefined : selectedBranch;
    DailyStatsService.getRange(monthlyReportStartDate, monthlyReportEndDate, branchFilter)
      .then((rows) => {
        if (active) setDailyStatsRows(rows);
      })
      .catch((err) => {
        console.warn('[OwnerDashboard] Gagal memuat daily_stats, gunakan fallback rentang lokal:', err);
      });
    return () => {
      active = false;
    };
  }, [monthlyReportStartDate, monthlyReportEndDate, selectedBranch]);

  // Real-time Monthly Financial Summary Data (utamakan agregat daily_stats, fallback data rentang lokal)
  const monthlyRevenueData = React.useMemo(() => {
    const data = [];
    const start = new Date(monthlyReportStartDate + 'T00:00:00');
    const end = new Date(monthlyReportEndDate + 'T23:59:59');

    // Indeks daily_stats per YYYY-MM-DD (jumlahkan lintas cabang jika selectedBranch === 'all')
    const statsByDate = new Map<string, { revenue: number; transactions: number }>();
    dailyStatsRows.forEach((s) => {
      if (selectedBranch !== 'all' && s.branchId !== selectedBranch) return;
      const cur = statsByDate.get(s.dateIso) || { revenue: 0, transactions: 0 };
      statsByDate.set(s.dateIso, {
        revenue: cur.revenue + toIntRupiah(s.revenueTotal),
        transactions: cur.transactions + Math.max(0, Math.round(s.orderCount - s.voidCount)),
      });
    });

    const scopedPayments = payments.filter(p =>
      selectedBranch === 'all' ? true : p.branchId === selectedBranch
    );

    const current = new Date(start);
    while (current <= end) {
      const year = current.getFullYear();
      const month = (current.getMonth() + 1).toString().padStart(2, '0');
      const day = current.getDate().toString().padStart(2, '0');
      const datePrefix = `${year}-${month}-${day}`;

      const preAgg = statsByDate.get(datePrefix);
      const dailyRevenue =
        reportAccountingBasis === 'cash' && preAgg
          ? preAgg.revenue
          : reportAccountingBasis === 'cash'
          ? scopedPayments
              .filter(p => getOrderLocalDate(p.paidAt) === datePrefix)
              .reduce((sum, p) => sum + toIntRupiah(p.amount), 0)
          : filteredOrders
              .filter(o =>
                getOrderLocalDate(o.createdAt) === datePrefix &&
                o.status !== OrderStatus.DIBATALKAN &&
                o.status !== OrderStatus.DIHAPUS &&
                o.status !== OrderStatus.PENDING_VOID
              )
              .reduce((sum, o) => sum + toIntRupiah(o.total ?? o.totalAmount), 0);

      const dailyTrxCount = preAgg
        ? preAgg.transactions
        : filteredOrders
            .filter(o =>
              getOrderLocalDate(o.createdAt) === datePrefix &&
              o.status !== OrderStatus.DIBATALKAN &&
              o.status !== OrderStatus.DIHAPUS &&
              o.status !== OrderStatus.PENDING_VOID
            )
            .length;

      data.push({
        day: `${day}/${month}`,
        date: datePrefix,
        revenue: dailyRevenue,
        transactions: dailyTrxCount,
      });

      current.setDate(current.getDate() + 1);
    }
    return data;
  }, [monthlyReportStartDate, monthlyReportEndDate, dailyStatsRows, filteredOrders, payments, selectedBranch, reportAccountingBasis]);

  const pendingVoidOrders = React.useMemo(() => {
    return filteredOrders.filter(o => o.status === OrderStatus.PENDING_VOID);
  }, [filteredOrders]);

  const unreconciledQrisOrders = React.useMemo(() => {
    return filteredOrders.filter(o => o.needsReconciliation && o.status !== OrderStatus.DIHAPUS);
  }, [filteredOrders]);

  const handleApproveVoid = async (order: Order) => {
    if (!isAuthorizedOwner) {
      triggerToast('⛔ Hanya Owner yang dapat menyetujui void & refund.');
      return;
    }
    if (processingVoidOrderId === order.id) {
      return;
    }
    setProcessingVoidOrderId(order.id);
    try {
      const ownerUid = auth.currentUser?.uid || 'owner';
      const ownerName = getOwnerName();
      const ownerRecord: User = users.find(u => u.role === 'owner') || {
        id: ownerUid,
        name: ownerName,
        role: 'owner',
        email: auth.currentUser?.email || '',
        username: 'owner',
        branchId: order.branchId || 'br-1',
      };
      const existingOrderPayments = LaughDryDatabase.getOrderPayments(order.id);
      const { updatedOrder, refundPayments } = await FinancialLedgerService.approveVoidAtomic(
        order,
        ownerRecord,
        existingOrderPayments
      );
      refundPayments.forEach(rp => LaughDryDatabase.appendPayment(rp));
      const latestOrders = LaughDryDatabase.getOrders().map(o =>
        o.id === order.id ? updatedOrder : o
      );
      LaughDryDatabase.saveOrders(latestOrders);
      setOrders(latestOrders);
      loadDatabaseState();
      triggerToast(`✅ Void ${order.invoiceNumber} disetujui & ${refundPayments.length} entri refund tercatat di ledger.`);
    } catch (err: any) {
      console.error('[handleApproveVoid] Gagal menyetujui void:', err);
      triggerToast(`❌ Gagal memproses void: ${err?.message || 'Coba ulangi.'}`);
    } finally {
      setProcessingVoidOrderId(null);
    }
  };

  const handleRejectVoid = (order: Order) => {
    if (!isAuthorizedOwner) {
      triggerToast('⛔ Hanya Owner yang dapat menolak pengajuan void.');
      return;
    }
    const nowIso = new Date().toISOString();
    const restoreStatus = (order.voidPreviousStatus as OrderStatus) || OrderStatus.ANTRI;
    const latestOrders = LaughDryDatabase.getOrders().map(o =>
      o.id === order.id
        ? {
            ...o,
            status: restoreStatus,
            voidRejectedAt: nowIso,
            voidRejectedBy: getOwnerName(),
            updatedAt: nowIso,
          }
        : o
    );
    LaughDryDatabase.saveOrders(latestOrders);
    setOrders(latestOrders);
    LaughDryDatabase.logActivity(
      auth.currentUser?.uid || 'owner',
      getOwnerName(),
      'owner',
      'VOID_REJECTED',
      `Menolak pengajuan void ${order.invoiceNumber} dan mengembalikan status ke ${restoreStatus}.`
    );
    loadDatabaseState();
    triggerToast(`↩️ Pengajuan void ${order.invoiceNumber} ditolak. Status dikembalikan ke ${restoreStatus}.`);
  };

  const handleMarkQrisReconciled = (order: Order) => {
    const nowIso = new Date().toISOString();
    const ownerName = getOwnerName();
    const latestOrders = LaughDryDatabase.getOrders().map(o =>
      o.id === order.id
        ? {
            ...o,
            needsReconciliation: false,
            reconciledAt: nowIso,
            reconciledBy: ownerName,
            updatedAt: nowIso,
          }
        : o
    );
    LaughDryDatabase.saveOrders(latestOrders);
    setOrders(latestOrders);
    LaughDryDatabase.logActivity(
      auth.currentUser?.uid || 'owner',
      ownerName,
      'owner',
      'QRIS_RECONCILED',
      `Memverifikasi mutasi QRIS statis untuk nota ${order.invoiceNumber}${order.qrisReference ? ` (Ref: ${order.qrisReference})` : ''}.`
    );
    triggerToast(`✅ Mutasi QRIS ${order.invoiceNumber} ditandai sudah direkonsiliasi.`);
  };

  const monthlyReportStats = React.useMemo(() => {
    let totalRevenue = 0;
    let totalTransactions = 0;
    let peakRevenue = 0;
    let peakDay = '';
    let lowestRevenue = Infinity;
    let lowestDay = '';
    let activeDaysCount = 0;

    monthlyRevenueData.forEach(d => {
      totalRevenue += d.revenue;
      totalTransactions += d.transactions;
      if (d.revenue > peakRevenue) {
        peakRevenue = d.revenue;
        peakDay = d.day;
      }
      if (d.revenue > 0 && d.revenue < lowestRevenue) {
        lowestRevenue = d.revenue;
        lowestDay = d.day;
      }
      if (d.revenue > 0) {
        activeDaysCount++;
      }
    });

    if (lowestRevenue === Infinity) {
      lowestRevenue = 0;
    }

    const averageRevenue = monthlyRevenueData.length > 0 ? (totalRevenue / monthlyRevenueData.length) : 0;

    return {
      totalRevenue,
      totalTransactions,
      peakRevenue,
      peakDay,
      lowestRevenue,
      lowestDay,
      averageRevenue,
      activeDaysCount
    };
  }, [monthlyRevenueData]);

  const paymentPieData = React.useMemo(() => {
    const statsByMethod = popularPaymentMethodStats.allMethods as { [key: string]: { count: number; totalAmount: number } };
    const values = Object.values(statsByMethod) as { count: number; totalAmount: number }[];
    const totalAmountInRange = values.reduce((sum, item) => sum + item.totalAmount, 0);
    
    return ['Cash', 'QRIS', 'Transfer', 'Deposit'].map((method, idx) => {
      const dataItem = statsByMethod[method] || { count: 0, totalAmount: 0 };
      return {
        name: method,
        value: dataItem.totalAmount,
        count: dataItem.count,
        percentage: totalAmountInRange > 0 ? Math.round((dataItem.totalAmount / totalAmountInRange) * 100) : 0,
        color: ['#10B981', '#3B82F6', '#8B5CF6', '#F59E0B'][idx]
      };
    });
  }, [popularPaymentMethodStats]);

  // Real-time Revenue Trends Data (Daily, Weekly, Monthly)
  const revenueTrendData = React.useMemo(() => {
    const successfulOrders = filteredOrders.filter(
      o => o.paymentStatus === 'Lunas' && o.status !== OrderStatus.DIBATALKAN && o.status !== OrderStatus.DIHAPUS
    );

    const monthNames = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];

    // --- DAILY GROUPING ---
    const dailyMap: { [key: string]: { revenue: number; transactions: number } } = {};
    successfulOrders.forEach(o => {
      const dateStr = getOrderLocalDate(o.paymentDate || o.createdAt);
      if (!dateStr) return;
      if (!dailyMap[dateStr]) {
        dailyMap[dateStr] = { revenue: 0, transactions: 0 };
      }
      dailyMap[dateStr].revenue += o.totalAmount;
      dailyMap[dateStr].transactions += 1;
    });

    const dailyTrend = Object.keys(dailyMap)
      .sort()
      .map(dateStr => {
        const parts = dateStr.split('-');
        const day = parts[2];
        const monthIndex = parseInt(parts[1], 10) - 1;
        const monthLabel = monthNames[monthIndex] || parts[1];
        const label = `${day} ${monthLabel}`;
        const { revenue, transactions } = dailyMap[dateStr];
        return {
          key: dateStr,
          label,
          revenue,
          transactions,
          avgTicket: transactions > 0 ? Math.round(revenue / transactions) : 0,
        };
      });

    // --- WEEKLY GROUPING ---
    const getMondayStr = (dateStr: string) => {
      const d = new Date(dateStr + 'T12:00:00'); // noon avoiding tz shifts
      if (isNaN(d.getTime())) return '';
      const day = d.getDay();
      const diff = d.getDate() - day + (day === 0 ? -6 : 1);
      const mon = new Date(d.setDate(diff));
      const y = mon.getFullYear();
      const m = String(mon.getMonth() + 1).padStart(2, '0');
      const date = String(mon.getDate()).padStart(2, '0');
      return `${y}-${m}-${date}`;
    };

    const weeklyMap: { [key: string]: { revenue: number; transactions: number } } = {};
    successfulOrders.forEach(o => {
      const dateStr = getOrderLocalDate(o.paymentDate || o.createdAt);
      if (!dateStr) return;
      const mondayStr = getMondayStr(dateStr);
      if (!mondayStr) return;
      if (!weeklyMap[mondayStr]) {
        weeklyMap[mondayStr] = { revenue: 0, transactions: 0 };
      }
      weeklyMap[mondayStr].revenue += o.totalAmount;
      weeklyMap[mondayStr].transactions += 1;
    });

    const weeklyTrend = Object.keys(weeklyMap)
      .sort()
      .map(monStr => {
        const parts = monStr.split('-');
        const day = parts[2];
        const monthIndex = parseInt(parts[1], 10) - 1;
        const monthLabel = monthNames[monthIndex] || parts[1];
        
        const monDate = new Date(monStr + 'T12:00:00');
        const sunDate = new Date(monDate);
        sunDate.setDate(monDate.getDate() + 6);
        const sunDay = String(sunDate.getDate()).padStart(2, '0');
        const sunMonthIndex = sunDate.getMonth();
        const sunMonthLabel = monthNames[sunMonthIndex] || String(sunMonthIndex + 1);

        const label = `Mgg, ${day}/${parts[1]}`;
        const rangeLabel = `Minggu (${day} ${monthLabel} - ${sunDay} ${sunMonthLabel})`;
        const { revenue, transactions } = weeklyMap[monStr];
        return {
          key: monStr,
          label,
          rangeLabel,
          revenue,
          transactions,
          avgTicket: transactions > 0 ? Math.round(revenue / transactions) : 0,
        };
      });

    // --- MONTHLY GROUPING ---
    const monthlyMap: { [key: string]: { revenue: number; transactions: number } } = {};
    successfulOrders.forEach(o => {
      const dateStr = getOrderLocalDate(o.paymentDate || o.createdAt);
      if (!dateStr) return;
      const yearMonth = dateStr.substring(0, 7); // 'YYYY-MM'
      if (!monthlyMap[yearMonth]) {
        monthlyMap[yearMonth] = { revenue: 0, transactions: 0 };
      }
      monthlyMap[yearMonth].revenue += o.totalAmount;
      monthlyMap[yearMonth].transactions += 1;
    });

    const monthlyTrend = Object.keys(monthlyMap)
      .sort()
      .map(ymStr => {
        const parts = ymStr.split('-');
        const year = parts[0];
        const monthIndex = parseInt(parts[1], 10) - 1;
        const monthLabel = monthNames[monthIndex] || parts[1];
        const label = `${monthLabel} '${year.slice(2)}`;
        const { revenue, transactions } = monthlyMap[ymStr];
        return {
          key: ymStr,
          label,
          revenue,
          transactions,
          avgTicket: transactions > 0 ? Math.round(revenue / transactions) : 0,
        };
      });

    return {
      daily: dailyTrend,
      weekly: weeklyTrend,
      monthly: monthlyTrend,
    };
  }, [filteredOrders]);

  const activeTrendData = React.useMemo(() => {
    if (trendType === 'day') return revenueTrendData.daily;
    if (trendType === 'week') return revenueTrendData.weekly;
    return revenueTrendData.monthly;
  }, [revenueTrendData, trendType]);

  // Real-time calculation of employee activity metrics based on customizable date range
  const getCashierActivityBreakdown = (cashierId: string, startDateStr: string, endDateStr: string) => {
    const logs = LaughDryDatabase.getAuditLogs();
    const targetUser = users.find(u => u.id === cashierId || u.username === cashierId);
    const targetName = (targetUser?.name || '').trim().toLowerCase();
    
    // Parse the date boundaries
    const start = new Date(startDateStr + 'T00:00:00');
    const end = new Date(endDateStr + 'T23:59:59');

    // Filter logs for this cashier and within date range
    const cashierLogs = logs.filter(log => {
      const matchId = log.userId === cashierId;
      const matchName = targetName && log.userName && log.userName.toLowerCase() === targetName;
      if (!matchId && !matchName) return false;
      const logDate = new Date(log.timestamp);
      return logDate >= start && logDate <= end;
    });

    const newTransactionsList: Order[] = [];
    const cuciList: Order[] = [];
    const setrikaList: Order[] = [];
    const packingList: Order[] = [];
    const selesaiList: Order[] = [];

    const addUniqueOrder = (list: Order[], ord: Order) => {
      if (!list.some(x => x.id === ord.id)) {
        list.push(ord);
      }
    };

    // Helper to find order by log details
    const findOrderFromLog = (details: string): Order | undefined => {
      // Try invoice matching (#LD-... or LD-...)
      const invMatch = details.match(/#?(LD-[0-9a-zA-Z-]+)/i) || details.match(/#?(10[0-9a-zA-Z-]+)/i);
      if (invMatch) {
        const inv = invMatch[1].replace(/^#/, '');
        const found = orders.find(o => o.invoiceNumber === inv || o.invoiceNumber === '#' + inv || o.invoiceNumber.toLowerCase().includes(inv.toLowerCase()));
        if (found) return found;
      }
      // Try order id matching (ord-...)
      const ordMatch = details.match(/(ord-[0-9a-zA-Z-]+)/i);
      if (ordMatch) {
        const ordId = ordMatch[1];
        const found = orders.find(o => o.id === ordId || o.id.toLowerCase().includes(ordId.toLowerCase()));
        if (found) return found;
      }
      return undefined;
    };

    // 1. Process from real-time audit logs
    cashierLogs.forEach(log => {
      const action = log.action || '';
      const details = log.details || '';
      const foundOrder = findOrderFromLog(details);

      if (action === 'ORDER_CREATE' || action === 'ORDER_SAVE') {
        if (foundOrder) addUniqueOrder(newTransactionsList, foundOrder);
      } else if (action === 'STATUS_TRANSITION' || action === 'ORDER_EDIT') {
        const dLower = details.toLowerCase();
        if (dLower.includes('ke [dicuci]') || dLower.includes('dicuci') || dLower.includes('(cuci)')) {
          if (foundOrder) addUniqueOrder(cuciList, foundOrder);
        } else if (dLower.includes('ke [disetrika/dilipat]') || dLower.includes('ke [disetrika]') || dLower.includes('setrika')) {
          if (foundOrder) addUniqueOrder(setrikaList, foundOrder);
        } else if (dLower.includes('ke [dikemas]') || dLower.includes('ke [siap diambil]') || dLower.includes('packing') || dLower.includes('kemasan')) {
          if (foundOrder) addUniqueOrder(packingList, foundOrder);
        } else if (dLower.includes('ke [selesai]') || dLower.includes('pelunasan')) {
          if (foundOrder) addUniqueOrder(selesaiList, foundOrder);
        }
      }
    });

    // 2. Cross-reference with database orders within date range for direct attribution
    orders.forEach(o => {
      if (o.status === OrderStatus.DIBATALKAN || o.status === OrderStatus.DIHAPUS) return;
      const oDate = new Date(o.createdAt);
      const isDateInRange = oDate >= start && oDate <= end;

      // Attribution for Creating / Input Order
      if (isDateInRange && (o.cashierId === cashierId || (targetName && o.cashierName && o.cashierName.toLowerCase() === targetName))) {
        addUniqueOrder(newTransactionsList, o);
      }

      // Attribution for Washing (Cuci)
      if (targetName && o.cuciCashierName && o.cuciCashierName.toLowerCase() === targetName) {
        const updateDate = o.updatedAt ? new Date(o.updatedAt) : oDate;
        if (updateDate >= start && updateDate <= end) {
          addUniqueOrder(cuciList, o);
        }
      }

      // Attribution for Ironing / Folding (Setrika / Lipat)
      if (targetName && o.setrikaCashierName && o.setrikaCashierName.toLowerCase() === targetName) {
        const updateDate = o.updatedAt ? new Date(o.updatedAt) : oDate;
        if (updateDate >= start && updateDate <= end) {
          addUniqueOrder(setrikaList, o);
        }
      }

      // Attribution for Packing / Packaging (Dikemas)
      if (targetName && o.packingCashierName && o.packingCashierName.toLowerCase() === targetName) {
        const updateDate = o.updatedAt ? new Date(o.updatedAt) : oDate;
        if (updateDate >= start && updateDate <= end) {
          addUniqueOrder(packingList, o);
        }
      }

      // Attribution for Finishing / Pickup (Selesai)
      if (o.status === OrderStatus.SELESAI) {
        const finishDate = o.completedAt ? new Date(o.completedAt) : (o.updatedAt ? new Date(o.updatedAt) : oDate);
        if (finishDate >= start && finishDate <= end) {
          // Check if user was recorded as completion cashier or was handling this order
          if (
            (targetName && o.cashierName && o.cashierName.toLowerCase() === targetName) ||
            (targetName && o.packingCashierName && o.packingCashierName.toLowerCase() === targetName)
          ) {
            addUniqueOrder(selesaiList, o);
          }
        }
      }
    });

    const newTransactionsCount = newTransactionsList.length;
    const cuciCount = cuciList.length;
    const setrikaCount = setrikaList.length;
    const packingCount = packingList.length;
    const selesaiCount = selesaiList.length;

    return {
      newTransactionsCount,
      cuciCount,
      setrikaCount,
      packingCount,
      selesaiCount,
      totalActivities: newTransactionsCount + cuciCount + setrikaCount + packingCount + selesaiCount,
      filteredLogs: cashierLogs,
      newTransactionsList,
      cuciList,
      setrikaList,
      packingList,
      selesaiList
    };
  };

  // Helper for downloading a styled / formatted "Lunas Only" report summary Excel book
  const handleDownloadLunasSummaryReport = (startDate: string, endDate: string) => {
    const lunasOrders = filteredOrders.filter(o => {
      const oDate = getOrderLocalDate(o.paymentDate || o.createdAt);
      return oDate >= startDate && oDate <= endDate && o.paymentStatus === 'Lunas' && o.status !== OrderStatus.DIBATALKAN && o.status !== OrderStatus.DIHAPUS;
    });

    const totalOmzetLunas = lunasOrders.reduce((sum, o) => sum + o.totalAmount, 0);
    const averageLunas = lunasOrders.length > 0 ? (totalOmzetLunas / lunasOrders.length) : 0;

    // Branches and methods breakdown
    const branchBreakdown: Record<string, { count: number, total: number }> = {};
    const methodBreakdown: Record<string, { count: number, total: number }> = {};

    lunasOrders.forEach(o => {
      const branchName = o.branchId === 'br-1' ? 'Cabang Utama' : (o.branchId === 'br-2' ? 'Cabang Ruko' : o.branchId);
      if (!branchBreakdown[branchName]) branchBreakdown[branchName] = { count: 0, total: 0 };
      branchBreakdown[branchName].count++;
      branchBreakdown[branchName].total += o.totalAmount;

      const method = o.paymentMethod || 'Tunai';
      if (!methodBreakdown[method]) methodBreakdown[method] = { count: 0, total: 0 };
      methodBreakdown[method].count++;
      methodBreakdown[method].total += o.totalAmount;
    });

    // Build Excel Structure
    const excelRows: any[][] = [];
    excelRows.push(["LAPORAN RINGKASAN OMZET RESMI (TRANSAKSI LUNAS)"]);
    excelRows.push(["LAUGHDRY PREMIUM OUTLET"]);
    excelRows.push([]);
    excelRows.push(["Periode Analisa", `${startDate} s.d ${endDate}`]);
    excelRows.push(["Waktu Diunduh", new Date().toLocaleString('id-ID')]);
    excelRows.push(["Filter Mutlak", "HANYA STATUS LUNAS (PIUTANG DI-EKSKLUSI)"]);
    excelRows.push([]);
    excelRows.push(["1. RINGKASAN FINANSIAL"]);
    excelRows.push(["Total Omzet Lunas", `Rp ${totalOmzetLunas.toLocaleString('id-ID')}`]);
    excelRows.push(["Volume Transaksi", `${lunasOrders.length} Order Sukses`]);
    excelRows.push(["Rata-rata/Transaksi", `Rp ${Math.round(averageLunas).toLocaleString('id-ID')}`]);
    excelRows.push([]);
    
    excelRows.push(["2. DISTRIBUSI PENDAPATAN PER CABANG"]);
    excelRows.push(["Cabang", "Pendapatan", "Volume Transaksi"]);
    Object.entries(branchBreakdown).forEach(([branch, data]) => {
      excelRows.push([branch, `Rp ${data.total.toLocaleString('id-ID')}`, `${data.count} Trx`]);
    });
    if (Object.keys(branchBreakdown).length === 0) {
      excelRows.push(["Tidak ada data cabang"]);
    }
    excelRows.push([]);

    excelRows.push(["3. DISTRIBUSI METODE PEMBAYARAN"]);
    excelRows.push(["Metode", "Pendapatan", "Volume Transaksi"]);
    Object.entries(methodBreakdown).forEach(([method, data]) => {
      excelRows.push([method, `Rp ${data.total.toLocaleString('id-ID')}`, `${data.count} Trx`]);
    });
    if (Object.keys(methodBreakdown).length === 0) {
      excelRows.push(["Tidak ada data metode pembayaran"]);
    }
    excelRows.push([]);

    excelRows.push([`4. DAFTAR DETAIL TRANSAKSI LUNAS (${lunasOrders.length} BARIS)`]);
    excelRows.push(["No Nota", "Tanggal Pembayaran", "Nama Pelanggan", "Status", "Metode", "Biaya Akhir (Rp)"]);
    
    lunasOrders.forEach(o => {
      const nota = o.invoiceNumber;
      const tgl = new Date(o.paymentDate || o.createdAt).toLocaleString('id-ID', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
      const nama = o.customerName;
      const status = o.status;
      const mthd = o.paymentMethod || 'Tunai';
      const total = `Rp ${o.totalAmount.toLocaleString('id-ID')}`;
      excelRows.push([nota, tgl, nama, status, mthd, total]);
    });
    excelRows.push([]);
    excelRows.push(["Laporan ini bersifat resmi, valid, dan bebas dari data piutang (kredit berjalan)."]);
    excelRows.push(["Dicetak otomatis oleh LaughDry Owner Dashboard."]);

    const ws = XLSX.utils.aoa_to_sheet(excelRows);
    styleWorksheet(ws);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "Ringkasan Lunas");
    
    XLSX.writeFile(wb, `Laporan_Omzet_Lunas_Murni_${startDate}_sd_${endDate}.xlsx`);

    LaughDryDatabase.logActivity('usr-1', getOwnerName(), 'owner', 'DOWNLOAD_LUNAS_SUMMARY', `Mengunduh laporan omzet lunas murni (.xlsx) periode ${startDate} s.d ${endDate}`);
    triggerToast(`📥 Berhasil mengunduh Laporan Omzet Lunas Murni (${lunasOrders.length} transaksi) format Excel!`);
  };

  const handleDownloadLunasPDFReport = (startDate: string, endDate: string) => {
    const lunasOrders = filteredOrders.filter(o => {
      const oDate = getOrderLocalDate(o.paymentDate || o.createdAt);
      return oDate >= startDate && oDate <= endDate && o.paymentStatus === 'Lunas' && o.status !== OrderStatus.DIBATALKAN && o.status !== OrderStatus.DIHAPUS;
    });

    const totalOmzetLunas = lunasOrders.reduce((sum, o) => sum + o.totalAmount, 0);

    const totalExpenses = LaughDryDatabase.getExpenses()
      .filter(ex => ex.date >= startDate && ex.date <= endDate)
      .reduce((sum, ex) => sum + ex.amount, 0);

    const netProfit = totalOmzetLunas - totalExpenses;

    const paymentMethods: Record<string, number> = { Cash: 0, QRIS: 0, Transfer: 0 };
    const paymentStatusCount: Record<string, number> = { 'LUNAS': lunasOrders.length, 'BELUM LUNAS': 0 };

    lunasOrders.forEach(o => {
      const method = o.paymentMethod || 'Cash';
      const normalizedMethod = method.toUpperCase().includes('QRIS') ? 'QRIS' : (method.toUpperCase().includes('TRANSFER') ? 'Transfer' : 'Cash');
      paymentMethods[normalizedMethod] = (paymentMethods[normalizedMethod] || 0) + o.totalAmount;
    });

    const unpaidOrders = filteredOrders.filter(o => {
      const oDate = getOrderLocalDate(o.createdAt);
      return oDate >= startDate && oDate <= endDate && o.paymentStatus !== 'Lunas' && o.status !== OrderStatus.DIBATALKAN && o.status !== OrderStatus.DIHAPUS;
    });
    paymentStatusCount['BELUM LUNAS'] = unpaidOrders.length;

    downloadFinancialReportPDF({
      startDate,
      endDate,
      totalOmzet: totalOmzetLunas,
      totalExpenses,
      netProfit,
      completedOrdersCount: lunasOrders.length,
      paymentMethods,
      paymentStatus: paymentStatusCount
    }, getOwnerName());

    LaughDryDatabase.logActivity('usr-1', getOwnerName(), 'owner', 'DOWNLOAD_FINANCIAL_PDF', `Mengunduh laporan keuangan PDF periode ${startDate} s.d ${endDate}`);
    triggerToast(`📥 Berhasil mengunduh Laporan Laba Rugi PDF periode ${startDate} s.d ${endDate}!`);
  };

  const handleDownloadTodayPDF = () => {
    const activeTodayStr = new Date().toISOString().split('T')[0];
    const todayOrders = filteredOrders.filter(o => o.createdAt.startsWith(activeTodayStr) && o.paymentStatus === 'Lunas' && o.status !== OrderStatus.DIBATALKAN && o.status !== OrderStatus.DIHAPUS);
    
    const mappedOrders = todayOrders.map(o => ({
      invoiceNumber: o.invoiceNumber,
      createdAt: o.createdAt,
      customerName: o.customerName,
      customerPhone: o.customerPhone,
      totalAmount: o.totalAmount,
      paymentMethod: o.paymentMethod,
      paymentStatus: o.paymentStatus,
      status: o.status
    }));

    downloadDailyTransactionsPDF(mappedOrders, activeTodayStr, getOwnerName());
    triggerToast("📥 Berhasil mengunduh Laporan Transaksi Harian dalam format PDF!");
  };

  // Helper for exporting monthly spreadsheet to Excel
  const handleExportMonthlyExcel = () => {
    const headers = ["No Nota", "Tanggal", "Nama Pelanggan", "Nomor HP", "Layanan Laundry", "Total Biaya (Rp)", "Metode Pembayaran", "Status Pembayaran", "Status Progres"];
    
    const rows = monthlyTransactions.map((o) => {
      const servicesStr = o.items.map(it => `${it.serviceName} (${it.quantity}x)`).join('; ');
      return [
        o.invoiceNumber,
        new Date(o.createdAt).toLocaleDateString('id-ID', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }),
        o.customerName,
        o.customerPhone,
        servicesStr,
        o.totalAmount,
        o.paymentMethod || 'Cash',
        o.paymentStatus,
        o.status
      ];
    });

    const data = [headers, ...rows];
    const ws = XLSX.utils.aoa_to_sheet(data);
    styleWorksheet(ws);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "Transaksi Laundry");
    
    XLSX.writeFile(wb, `Laporan_Transaksi_Laundry_${monthlyReportStartDate}_sd_${monthlyReportEndDate}.xlsx`);
    
    LaughDryDatabase.logActivity('usr-1', getOwnerName(), 'owner', 'EXPORT_EXCEL', `Mengekspor ${monthlyTransactions.length} transaksi periode ${monthlyReportStartDate} s.d ${monthlyReportEndDate} ke Excel`);
    triggerToast(`✅ Berhasil mengekspor ${monthlyTransactions.length} transaksi periode ${monthlyReportStartDate} s.d ${monthlyReportEndDate} ke Excel!`);
  };

  // Helper for physically printing monthly report
  const handlePrintMonthlyReport = () => {
    try {
      triggerToast("🖨️ Mengirimkan laporan transaksi bulanan ke printer...");
      const iframe = document.createElement('iframe');
      iframe.style.position = 'fixed';
      iframe.style.bottom = '0';
      iframe.style.right = '0';
      iframe.style.width = '0';
      iframe.style.height = '0';
      iframe.style.border = '0';
      document.body.appendChild(iframe);
      
      const doc = iframe.contentWindow?.document;
      if (!doc) {
        window.print();
        return;
      }

      const rowsHtml = monthlyTransactions.map(o => `
        <tr style="border-bottom: 1px solid #ddd;">
          <td style="padding: 8px; font-family: monospace;">${o.invoiceNumber}</td>
          <td style="padding: 8px;">${o.customerName}</td>
          <td style="padding: 8px;">${o.items.map(it => `${it.serviceName} (${it.quantity}x)`).join(', ')}</td>
          <td style="padding: 8px; text-align: center;">${o.paymentMethod || 'Cash'}</td>
          <td style="padding: 8px; text-align: center;">${o.paymentStatus}</td>
          <td style="padding: 8px; text-align: right; font-weight: bold;">Rp ${o.totalAmount.toLocaleString('id-ID')}</td>
        </tr>
      `).join('');

      const totalAmount = monthlyTransactions.reduce((sum, o) => sum + o.totalAmount, 0);

      doc.write(`
        <html>
          <head>
            <title>Laporan Transaksi Laundry - ${monthlyReportStartDate} s.d ${monthlyReportEndDate}</title>
            <style>
              body { font-family: sans-serif; padding: 20px; color: #333; }
              header { text-align: center; margin-bottom: 20px; border-bottom: 2px solid #333; padding-bottom: 10px; }
              h1 { margin: 0; font-size: 20px; }
              table { width: 100%; border-collapse: collapse; margin-top: 15px; font-size: 11px; }
              th { background-color: #f5f5f5; border: 1px solid #ddd; padding: 10px; font-weight: bold; }
              td { border: 1px solid #ddd; padding: 8px; }
              .total { margin-top: 20px; text-align: right; font-size: 14px; font-weight: bold; }
            </style>
          </head>
          <body>
            <header>
              <h1>LAPORAN TRANSAKSI LAUNDRY (FINANCIAL LEDGER)</h1>
              <p style="margin: 5px 0 0; font-size: 12px;">Periode: ${monthlyReportStartDate} s.d ${monthlyReportEndDate} | Cabang: ${selectedBranch === 'all' ? 'Semua Cabang' : selectedBranch}</p>
            </header>
            <table>
              <thead>
                <tr>
                  <th style="text-align: left;">No Nota</th>
                  <th style="text-align: left;">Pelanggan</th>
                  <th style="text-align: left;">Layanan</th>
                  <th>Metode</th>
                  <th>Status</th>
                  <th style="text-align: right;">Biaya</th>
                </tr>
              </thead>
              <tbody>
                ${rowsHtml}
              </tbody>
            </table>
            <div class="total">
              TOTAL OMZET PERIODE TERPILIH: Rp ${totalAmount.toLocaleString('id-ID')}
            </div>
            <script>
              window.onload = function() {
                window.print();
                setTimeout(function() {
                  window.parent.document.body.removeChild(iframe);
                }, 500);
              };
            </script>
          </body>
        </html>
      `);
      doc.close();
      
      LaughDryDatabase.logActivity('usr-1', getOwnerName(), 'owner', 'PRINT_REPORT', `Mencetak dokumen fisik laporan transaksi periode ${monthlyReportStartDate} s.d ${monthlyReportEndDate}`);
      triggerToast(`🖨️ Mengirim data cetak laporan transaksi periode ${monthlyReportStartDate} s.d ${monthlyReportEndDate} ke mesin printer...`);
    } catch (e) {
      console.error(e);
      window.print();
    }
  };

  if (!isAuthorizedOwner) {
    return (
      <div className="max-w-md mx-auto my-10 bg-white p-8 rounded-3xl border border-rose-200 shadow-xl text-center space-y-4 font-sans">
        <div className="text-3xl">🔒</div>
        <h3 className="font-black text-slate-900 text-lg">Akses Dasbor Owner Dibatasi</h3>
        <p className="text-xs text-slate-500 leading-relaxed">
          Akun kasir tidak memiliki otorisasi untuk membuka Dasbor Owner atau mengubah pengaturan master outlet.
        </p>
        {onSwitchConsole && (
          <button
            type="button"
            onClick={() => onSwitchConsole('karyawan')}
            className="w-full py-2.5 bg-slate-900 hover:bg-slate-800 text-white font-bold rounded-xl text-xs cursor-pointer transition"
          >
            Kembali ke POS Kasir
          </button>
        )}
      </div>
    );
  }

  return (
    <div 
      className="space-y-6" 
      id="owner-dashboard-root"
      onTouchStart={handleTouchStart}
      onTouchEnd={handleTouchEnd}
    >
      {/* Toast Notification */}
      {showToast && (
        <div className="fixed top-5 right-5 z-50 flex items-center gap-2 bg-slate-900 border border-slate-800 text-sky-400 px-4 py-3 rounded-xl shadow-2xl animate-bounce">
          <CheckCircle className="w-5 h-5 text-sky-400" />
          <span className="text-xs font-medium text-white">{showToast}</span>
        </div>
      )}

      {/* Control Strip */}
      <div className="flex flex-row items-center justify-between gap-1.5 bg-white p-2 rounded-xl border border-slate-150 shadow-sm">
        <div className="space-y-0.5">
          <div className="text-[9px] text-slate-500 font-medium flex items-center gap-1">
            Hak Akses: <span className="text-sky-700 bg-sky-50 px-1 py-0.5 rounded-full font-bold text-[9px]">Owner ({getOwnerName()})</span>
            {onLogout && (
              <button
                onClick={onLogout}
                className="text-[9px] text-red-650 hover:text-red-700 hover:underline font-extrabold bg-red-50 px-1 py-0.5 rounded transition inline-flex items-center ml-1.5 cursor-pointer"
                title="Keluar dari sesi Owner"
              >
                Keluar
              </button>
            )}
          </div>
          <h2 className="text-[10px] md:text-xs font-bold text-slate-800 flex items-center gap-1">
            <Layers className="w-3.5 h-3.5 text-sky-500 shrink-0" />
            <span className="hidden xs:inline">Dasbor Analitik Bisnis & Konsol Kontrol</span>
            <span className="xs:hidden">Analitik Bisnis</span>
          </h2>
        </div>

        {/* Filters and Utilities (Adaptive Desktop/Mobile Layout) */}
        <div className="flex flex-col sm:flex-row items-end sm:items-center gap-2 shrink-0">
          {/* Top row / Left group */}
          <div className="flex items-center gap-1 flex-wrap justify-end">
            {/* Branch Selector */}
            <div className="flex items-center gap-0.5 bg-slate-50 border border-slate-150 px-1.5 py-1 rounded-lg text-[10px] shrink-0">
              <MapPin className="w-3 h-3 text-slate-400 shrink-0" />
              <select
                value={selectedBranch}
                onChange={(e) => setSelectedBranch(e.target.value)}
                className="bg-transparent font-medium text-slate-700 border-none outline-none focus:ring-0 p-0 text-[10px] h-auto cursor-pointer"
                id="branch-selector"
              >
                <option value="all">Semua</option>
                {branches.map(b => (
                  <option key={b.id} value={b.id}>{b.name}</option>
                ))}
              </select>
            </div>

            <button
              onClick={handleExportExcel}
              className="flex items-center justify-center w-7 h-7 md:w-8 md:h-8 border border-emerald-250 bg-emerald-50 text-emerald-700 hover:bg-emerald-100 rounded-lg transition shrink-0 cursor-pointer"
              id="btn-export-excel"
              title="Ekspor Excel untuk Audit"
            >
              <FileText className="w-3.5 h-3.5" />
            </button>

            <button
              onClick={handleDownloadImportTemplate}
              className="flex items-center justify-center w-7 h-7 md:w-8 md:h-8 border border-amber-200 bg-amber-50 text-amber-700 hover:bg-amber-100 rounded-lg transition shrink-0 cursor-pointer"
              id="btn-download-import-template"
              title="Unduh Template Excel untuk Impor Database"
            >
              <Download className="w-3.5 h-3.5" />
            </button>
          </div>

          {/* Bottom row on mobile, in-line alongside other buttons on desktop */}
          <div className="flex items-center gap-1 justify-end">
            <label
              htmlFor="excel-import-file"
              className="flex items-center justify-center w-7 h-7 md:w-8 md:h-8 border border-indigo-200 bg-indigo-50 text-indigo-700 hover:bg-indigo-100 rounded-lg transition cursor-pointer shrink-0"
              id="label-import-excel"
              title="Impor Excel"
            >
              <Upload className="w-3.5 h-3.5" />
              <input
                type="file"
                id="excel-import-file"
                accept=".xlsx, .xls"
                onChange={handleImportExcel}
                className="hidden"
              />
            </label>

            {/* Restore Button next to import block */}
            <button
              onClick={() => {
                if (!canRestoreOrders) return;
                requestDoubleVerification({
                  title: 'Verifikasi Keamanan Restore Transaksi',
                  description: 'Anda akan mengembalikan database transaksi laundry ke kondisi sebelum impor Excel terakhir. Masukkan email dan password untuk verifikasi.',
                  actionButtonText: 'Verifikasi & Restore Transaksi',
                  actionButtonVariant: 'danger',
                  onSuccess: () => handleRestoreOrdersBackup()
                });
              }}
              disabled={!canRestoreOrders}
              className={`flex items-center justify-center w-7 h-7 md:w-8 md:h-8 border rounded-lg transition shrink-0 cursor-pointer ${
                canRestoreOrders 
                ? 'border-rose-200 bg-rose-50 text-rose-700 hover:bg-rose-100' 
                : 'border-slate-200 bg-slate-50 text-slate-300 cursor-not-allowed'
              }`}
              id="btn-restore-orders"
              title={canRestoreOrders ? "Kembalikan Database Transaksi (Restore)" : "Tidak ada berkas backup"}
            >
              <RotateCcw className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </div>

      {/* SUB-TAB CONTENTS */}
      <AnimatePresence mode="wait">
        <motion.div
          key={activeSubTab}
          initial={{ opacity: 0, x: 30 }}
          animate={{ opacity: 1, x: 0 }}
          exit={{ opacity: 0, x: -30 }}
          className="space-y-6"
          transition={{ duration: 0.25, ease: "easeInOut" }}
        >

      {/* 1. REALTIME KEY FINANCIAL PERFORMANCES ACCORDION */}
      {activeSubTab === 'analytics' && (
        <div className="space-y-6 animate-fadeIn" id="section-analytics">
          {/* Inner Tab Selector */}
          <div className="bg-white p-3.5 rounded-2xl border border-slate-150 shadow-xs flex items-center justify-between flex-wrap gap-2.5">
            <div className="flex items-center gap-1.5">
              <span className="text-base">📊</span>
              <span className="font-extrabold text-[#b360ad] text-xs uppercase tracking-wider font-sans">Menu Analisis Laundry</span>
            </div>
            <div className="flex items-center gap-1 bg-slate-50 p-1 rounded-xl border border-slate-150">
              <button
                type="button"
                onClick={() => setAnalyticsInnerTab('financial')}
                className={`px-3 py-1.5 rounded-lg text-xs font-black transition-all cursor-pointer ${
                  analyticsInnerTab === 'financial'
                    ? 'bg-[#0D1B2A] text-white shadow-xs'
                    : 'text-slate-500 hover:text-slate-800 hover:bg-slate-100'
                }`}
              >
                Ringkasan Finansial
              </button>
              <button
                type="button"
                onClick={() => {
                  setMonthlyReportStartDate(getCurrentMonthStartStr());
                  setMonthlyReportEndDate(getTodayDateStr());
                  setAnalyticsInnerTab('monthly');
                }}
                className={`px-3 py-1.5 rounded-lg text-xs font-black transition-all cursor-pointer ${
                  analyticsInnerTab === 'monthly'
                    ? 'bg-[#0D1B2A] text-white shadow-xs'
                    : 'text-slate-500 hover:text-slate-800 hover:bg-slate-100'
                }`}
              >
                Laporan Bulanan
              </button>
              <button
                type="button"
                onClick={() => {
                  setCashierDetailStartDate(getTodayDateStr());
                  setCashierDetailEndDate(getTodayDateStr());
                  setAnalyticsInnerTab('productivity');
                }}
                className={`px-3 py-1.5 rounded-lg text-xs font-black transition-all cursor-pointer ${
                  analyticsInnerTab === 'productivity'
                    ? 'bg-[#0D1B2A] text-white shadow-xs'
                    : 'text-slate-500 hover:text-slate-800 hover:bg-slate-100'
                }`}
              >
                Produktivitas Karyawan
              </button>
            </div>
          </div>

          {/* TAB 1: RINGKASAN FINANSIAL */}
          {analyticsInnerTab === 'financial' && (
            <div className="bg-white rounded-2xl border border-slate-150 shadow-sm overflow-hidden animate-fadeIn">
              <div className="w-full flex items-center justify-between p-3.5 bg-slate-50 text-left border-b border-slate-150">
                <div className="flex items-center gap-2">
                  <span className="text-sm">📈</span>
                  <span className="font-extrabold text-slate-800 text-xs uppercase tracking-wider">Ringkasan Finansial</span>
                </div>
              </div>
              <div className="p-4 space-y-6">
          {/* Multi Grid KPIs */}
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3 sm:gap-4">
            {/* KPI 1 */}
            <div
              onClick={() => setShowTodayTransactionsModal(true)}
              className="bg-white p-2.5 sm:p-4 rounded-xl sm:rounded-2xl border border-slate-100 hover:border-emerald-300 hover:shadow-md transition-all duration-200 cursor-pointer flex flex-col justify-between group active:scale-[0.98]"
              title="Klik untuk melihat detail transaksi hari ini"
            >
              <div className="flex items-center justify-between">
                <span className="text-[9.5px] sm:text-[11px] font-bold text-slate-500 uppercase group-hover:text-emerald-600 transition-colors">Omzet Hari Ini</span>
                <span className="p-0.5 px-1.5 rounded-full bg-emerald-50 text-[8.5px] sm:text-[10px] text-emerald-700 font-bold flex items-center gap-0.5">
                  <TrendingUp className="w-3 h-3" /> Live
                </span>
              </div>
              <div className="mt-1.5 sm:mt-2.5">
                <div className="text-sm sm:text-lg font-extrabold text-slate-900 group-hover:text-emerald-700 transition-colors">Rp {omzetHariIni.toLocaleString('id-ID')}</div>
                <div className="flex justify-between items-center mt-0.5">
                  <span className="text-[8.5px] sm:text-[10px] text-indigo-600 font-mono">{orderHariIniCount} Order</span>
                  <span className="text-[8px] sm:text-[9px] text-emerald-600 font-bold opacity-0 group-hover:opacity-100 transition-opacity">Detail ➔</span>
                </div>
              </div>
            </div>

            {/* KPI 2 */}
            <div 
              onClick={() => setShowAccumulatedOmzetModal(true)}
              className="bg-white p-2.5 sm:p-4 rounded-xl sm:rounded-2xl border border-slate-100 hover:border-violet-300 hover:shadow-md transition-all duration-200 cursor-pointer flex flex-col justify-between group active:scale-[0.98]"
              title="Klik untuk melihat detail omzet lunas terakumulasi"
            >
              <div className="flex items-center justify-between">
                <span className="text-[9.5px] sm:text-[11px] font-bold text-slate-550 uppercase group-hover:text-violet-600 transition-colors">Omzet Akumulasi</span>
                <span className="p-1 bg-violet-50 text-violet-700 rounded-full">
                  <DollarSign className="w-3 h-3 sm:w-3.5 sm:h-3.5" />
                </span>
              </div>
              <div className="mt-1.5 sm:mt-2.5">
                <div className="text-sm sm:text-lg font-extrabold text-slate-800 group-hover:text-violet-700 transition-colors">Rp {totalOmzet.toLocaleString('id-ID')}</div>
                <div className="flex justify-between items-center mt-0.5">
                  <span className="text-[8.5px] sm:text-[10px] text-slate-400">Terakumulasi</span>
                  <span className="text-[8px] sm:text-[9px] text-violet-600 font-bold opacity-0 group-hover:opacity-100 transition-opacity">Detail ➔</span>
                </div>
              </div>
            </div>

            {/* KPI 3 (New): Piutang */}
            <div 
              onClick={() => setShowPiutangModal(true)}
              className="bg-white p-2.5 sm:p-4 rounded-xl sm:rounded-2xl border border-rose-100 hover:border-rose-300 hover:shadow-md transition-all duration-200 cursor-pointer flex flex-col justify-between group active:scale-[0.98]"
              title="Klik untuk melihat rincian piutang pelanggan yang belum lunas"
            >
              <div className="flex items-center justify-between">
                <span className="text-[9.5px] sm:text-[11px] font-bold text-slate-550 uppercase group-hover:text-rose-600 transition-colors">Piutang Pelanggan</span>
                <span className="p-0.5 px-1.5 rounded-full bg-rose-50 text-[8.5px] sm:text-[10px] text-rose-700 font-bold">
                  ⚠️ Belum Lunas
                </span>
              </div>
              <div className="mt-1.5 sm:mt-2.5">
                <div className="text-sm sm:text-lg font-extrabold text-rose-600">Rp {totalPiutang.toLocaleString('id-ID')}</div>
                <div className="flex justify-between items-center mt-0.5">
                  <span className="text-[8.5px] sm:text-[10px] text-slate-400">Hari ini: Rp {piutangHariIni.toLocaleString('id-ID')}</span>
                  <span className="text-[8px] sm:text-[9px] text-rose-600 font-bold opacity-0 group-hover:opacity-100 transition-opacity">Detail ➔</span>
                </div>
              </div>
            </div>

            {/* KPI 4 */}
            <div 
              onClick={() => setShowOPEXModal(true)}
              className="bg-white p-2.5 sm:p-4 rounded-xl sm:rounded-2xl border border-slate-100 hover:border-red-300 hover:shadow-md transition-all duration-200 cursor-pointer flex flex-col justify-between group active:scale-[0.98]"
              title="Klik untuk melihat pengeluaran operasional cabang"
            >
              <div className="flex items-center justify-between">
                <span className="text-[9.5px] sm:text-[11px] font-bold text-slate-550 uppercase group-hover:text-red-600 transition-colors">Total OPEX</span>
                <span className="p-1 bg-red-50 text-red-700 rounded-full">
                  <TrendingDown className="w-3 h-3 sm:w-3.5 sm:h-3.5" />
                </span>
              </div>
              <div className="mt-1.5 sm:mt-2.5">
                <div className="text-sm sm:text-lg font-extrabold text-red-600">Rp {totalOPEX.toLocaleString('id-ID')}</div>
                <div className="flex justify-between items-center mt-0.5">
                  <span className="text-[8.5px] sm:text-[10px] text-slate-400">Sewa, Gaji, Operasional</span>
                  <span className="text-[8px] sm:text-[9px] text-red-600 font-bold opacity-0 group-hover:opacity-100 transition-opacity">Detail ➔</span>
                </div>
              </div>
            </div>

            {/* KPI 5 */}
            <div className="bg-white p-2.5 sm:p-4 rounded-xl sm:rounded-2xl border border-slate-100 shadow-sm flex flex-col justify-between">
              <div className="flex items-center justify-between">
                <span className="text-[9.5px] sm:text-[11px] font-bold text-slate-500 uppercase">Estimasi Laba</span>
                <span className={`p-0.5 px-1.5 rounded-full text-[8.5px] sm:text-[10px] font-bold ${labaBersih >= 0 ? 'bg-emerald-50 text-emerald-700' : 'bg-red-50 text-red-700'}`}>
                  {labaBersih >= 0 ? 'Surplus' : 'Defisit'}
                </span>
              </div>
              <div className="mt-1.5 sm:mt-2.5">
                <div className={`text-sm sm:text-lg font-extrabold ${labaBersih >= 0 ? 'text-emerald-700' : 'text-red-600'}`}>
                  Rp {labaBersih.toLocaleString('id-ID')}
                </div>
                <div className="text-[8.5px] sm:text-[10px] text-slate-400 mt-0.5">Omzet dikurang total OPEX</div>
              </div>
            </div>
          </div>

          {/* Quick Info Grid Metrics */}
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3 sm:gap-4">
            <div className="p-2 sm:p-3 bg-slate-50 border border-slate-100 rounded-lg sm:rounded-xl">
              <div className="text-[8.5px] sm:text-[10px] text-slate-400 font-semibold uppercase">Order Aktif Diproses</div>
              <div className="text-xs sm:text-sm font-bold text-slate-800">{activeOrdersCount} Order</div>
            </div>
            <div className="p-2 sm:p-3 bg-slate-50 border border-slate-100 rounded-lg sm:rounded-xl">
              <div className="text-[8.5px] sm:text-[10px] text-slate-400 font-semibold uppercase">Order Selesai</div>
              <div className="text-xs sm:text-sm font-bold text-slate-800">{completedOrdersCount} Order</div>
            </div>
            <div className="p-2 sm:p-3 bg-slate-50 border border-slate-100 rounded-lg sm:rounded-xl">
              <div className="text-[8.5px] sm:text-[10px] text-slate-400 font-semibold uppercase">Rasio Retensi CRM</div>
              <div className="text-xs sm:text-sm font-bold text-slate-800">{Math.round((activeCustomersCount / (customers.length || 1)) * 105)}%</div>
            </div>
            <div className="p-2 sm:p-3 bg-slate-50 border border-slate-100 rounded-lg sm:rounded-xl">
              <div className="text-[8.5px] sm:text-[10px] text-slate-400 font-semibold uppercase">Rata-rata Pendapatan / Order</div>
              <div className="text-xs sm:text-sm font-bold text-slate-800">
                Rp {Math.round(totalOmzet / (filteredOrders.length || 1)).toLocaleString('id-ID')}
              </div>
            </div>
          </div>

          {/* Graphical Analytics Section */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            {/* Chart 1: Revenue Trend 28-30 May */}
            <div className="bg-white p-5 rounded-2xl border border-slate-100 shadow-sm">
              <h4 className="font-bold text-sm text-[#75b110] mb-3 block">Grafik Omzet & Margin Usaha Hari Berjalan (Mei 2026)</h4>
              <div className="h-48 flex items-end justify-between gap-4 border-b border-slate-100 pb-2 relative font-sans">
                {/* Horizontal Guide Lines */}
                <div className="absolute left-0 right-0 top-1/4 border-t border-slate-100/60 pointer-events-none"></div>
                <div className="absolute left-0 right-0 top-2/4 border-t border-slate-100/60 pointer-events-none"></div>
                <div className="absolute left-0 right-0 top-3/4 border-t border-slate-100/60 pointer-events-none"></div>

                {/* Day 28 */}
                <div className="flex-1 flex flex-col items-center group relative cursor-pointer">
                  <div className="text-[10px] font-bold text-slate-900 mb-1 group-hover:block opacity-80">Rp {o28.toLocaleString()}</div>
                  <div className="w-full bg-slate-200 group-hover:bg-sky-500 rounded-t-lg transition-all" style={{ height: '70px' }}></div>
                  <span className="text-[10px] text-slate-500 mt-1 font-semibold">28 Mei (Real)</span>
                </div>

                {/* Day 29 */}
                <div className="flex-1 flex flex-col items-center group relative cursor-pointer">
                  <div className="text-[10px] font-bold text-slate-900 mb-1 group-hover:block opacity-80">Rp {o29.toLocaleString()}</div>
                  <div className="w-full bg-slate-200 group-hover:bg-sky-500 rounded-t-lg transition-all" style={{ height: '95px' }}></div>
                  <span className="text-[10px] text-slate-500 mt-1 font-semibold">29 Mei (Real)</span>
                </div>

                {/* Day 30 */}
                <div className="flex-1 flex flex-col items-center group relative cursor-pointer text-indigo-700">
                  <div className="text-[10px] font-bold text-indigo-700 mb-1">Rp {o30.toLocaleString()}</div>
                  <div className="w-full bg-indigo-500 rounded-t-lg shadow-sm" style={{ height: '115px' }}></div>
                  <span className="text-[10px] text-indigo-700 font-bold mt-1">30 Mei (Hari Ini)</span>
                </div>
              </div>
              <div className="flex items-center gap-4 mt-3 text-xs text-slate-500">
                <div className="flex items-center gap-1.5"><span className="w-3 h-3 bg-slate-200 rounded"></span> Omzet Reguler</div>
                <div className="flex items-center gap-1.5"><span className="w-3 h-3 bg-indigo-500 rounded"></span> Hari Terkini (Sabtu)</div>
              </div>
            </div>

            {/* Chart 2: Expense Proportions */}
            <div className="bg-white p-5 rounded-2xl border border-slate-100 shadow-sm">
              <h4 className="font-bold text-sm text-slate-800 mb-3 block">Bauran Pengeluaran Operasional (OPEX Breakdown)</h4>
              <div className="space-y-3.5 pt-1 text-xs">
                {(() => {
                  const bExpenses = expenses.filter(e => selectedBranch === 'all' || e.branchId === selectedBranch);
                  const gajiVal = bExpenses.filter(e => e.category === 'Gaji').reduce((s, e) => s + e.amount, 0);
                  const utilVal = bExpenses.filter(e => e.category === 'Listrik' || e.category === 'Air' || e.category === 'Gas').reduce((s, e) => s + e.amount, 0);
                  const detVal = bExpenses.filter(e => e.category === 'Detergen/Softener' || e.category === 'Perlengkapan').reduce((s, e) => s + e.amount, 0);
                  const maintVal = bExpenses.filter(e => e.category === 'Maintenance' || e.category === 'Transportasi').reduce((s, e) => s + e.amount, 0);

                  return (
                    <>
                      {/* Salary */}
                      <div>
                        <div className="flex justify-between font-semibold text-slate-700 mb-1">
                          <span>Gaji & Kesejahteraan Karyawan</span>
                          <span>Rp {gajiVal.toLocaleString()} ({(Math.round((gajiVal / (totalOPEX || 1)) * 100)) || 0}%)</span>
                        </div>
                        <div className="w-full bg-slate-100 h-2 rounded-full overflow-hidden">
                          <div className="bg-red-500 h-full rounded-full" style={{ width: `${(gajiVal / (totalOPEX || 1)) * 100}%` }}></div>
                        </div>
                      </div>

                      {/* Utilities (Listrik + Air + Gas) */}
                      <div>
                        <div className="flex justify-between font-semibold text-slate-700 mb-1">
                          <span>Utilitas Listrik, Gas & Air</span>
                          <span>Rp {utilVal.toLocaleString()} ({(Math.round((utilVal / (totalOPEX || 1)) * 100)) || 0}%)</span>
                        </div>
                        <div className="w-full bg-slate-100 h-2 rounded-full overflow-hidden">
                          <div className="bg-amber-500 h-full rounded-full" style={{ width: `${(utilVal / (totalOPEX || 1)) * 100}%` }}></div>
                        </div>
                      </div>

                      {/* Detergents */}
                      <div>
                        <div className="flex justify-between font-semibold text-slate-700 mb-1">
                          <span>Detergen, Softener & Perlengkapan Harian</span>
                          <span>Rp {detVal.toLocaleString()} ({(Math.round((detVal / (totalOPEX || 1)) * 100)) || 0}%)</span>
                        </div>
                        <div className="w-full bg-slate-100 h-2 rounded-full overflow-hidden">
                          <div className="bg-cyan-500 h-full rounded-full" style={{ width: `${(detVal / (totalOPEX || 1)) * 100}%` }}></div>
                        </div>
                      </div>

                      {/* Maintenance / Transport */}
                      <div>
                        <div className="flex justify-between font-semibold text-slate-700 mb-1">
                          <span>Pemeliharaan Mesin & BBM Transport</span>
                          <span>Rp {maintVal.toLocaleString()} ({(Math.round((maintVal / (totalOPEX || 1)) * 100)) || 0}%)</span>
                        </div>
                        <div className="w-full bg-slate-100 h-2 rounded-full overflow-hidden">
                          <div className="bg-slate-700 h-full rounded-full" style={{ width: `${(maintVal / (totalOPEX || 1)) * 100}%` }}></div>
                        </div>
                      </div>
                    </>
                  );
                })()}
              </div>
            </div>
          </div>

          {/* Real-time Revenue Trends Dashboard (Hari, Minggu, Bulan) */}
          <div className="bg-white p-6 rounded-3xl border border-slate-150 shadow-sm space-y-6" id="section-revenue-trends">
            <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center border-b border-slate-100 pb-4 gap-4">
              <div>
                <h4 className="font-extrabold text-[#0D1B2A] text-xs uppercase tracking-wider flex items-center gap-2 font-sans">
                  <span>📈</span> Analisis Tren Pendapatan Usaha (Revenue Trends)
                </h4>
                <p className="text-[10.5px] text-slate-500 font-semibold font-sans mt-0.5">
                  Visualisasikan performa omzet lunas laundry Anda berdasarkan periode harian, mingguan, dan bulanan untuk monitoring performa bisnis.
                </p>
              </div>
              <div className="flex items-center gap-1 bg-slate-50 p-1 rounded-xl border border-slate-150 shrink-0">
                <button
                  type="button"
                  onClick={() => setTrendType('day')}
                  className={`px-3 py-1.5 rounded-lg text-xs font-black transition-all cursor-pointer ${
                    trendType === 'day'
                      ? 'bg-[#0D1B2A] text-white shadow-xs'
                      : 'text-slate-500 hover:text-slate-800 hover:bg-slate-100'
                  }`}
                >
                  Harian
                </button>
                <button
                  type="button"
                  onClick={() => setTrendType('week')}
                  className={`px-3 py-1.5 rounded-lg text-xs font-black transition-all cursor-pointer ${
                    trendType === 'week'
                      ? 'bg-[#0D1B2A] text-white shadow-xs'
                      : 'text-slate-500 hover:text-slate-800 hover:bg-slate-100'
                  }`}
                >
                  Mingguan
                </button>
                <button
                  type="button"
                  onClick={() => setTrendType('month')}
                  className={`px-3 py-1.5 rounded-lg text-xs font-black transition-all cursor-pointer ${
                    trendType === 'month'
                      ? 'bg-[#0D1B2A] text-white shadow-xs'
                      : 'text-slate-500 hover:text-slate-800 hover:bg-slate-100'
                  }`}
                >
                  Bulanan
                </button>
              </div>
            </div>

            {/* Visualizer Chart Layout */}
            {activeTrendData.length > 0 ? (
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 pb-2">
                {/* Left Side: Chart Graph Area */}
                <div className="lg:col-span-8 space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-[10px] font-black uppercase text-slate-400 tracking-wider">Visualisasi Grafik Tren ({trendType === 'day' ? 'Harian' : trendType === 'week' ? 'Mingguan' : 'Bulanan'})</span>
                    <span className="text-[10px] font-bold text-slate-500 bg-slate-100 px-2 py-0.5 rounded-full">
                      Total {activeTrendData.length} Titik Data
                    </span>
                  </div>
                  <div className="h-64 w-full text-[10px] pt-3 bg-slate-50/20 rounded-2xl border border-slate-100/50 p-3">
                    <ResponsiveContainer width="100%" height="100%">
                      <AreaChart
                        data={activeTrendData}
                        margin={{ top: 10, right: 10, left: 10, bottom: 5 }}
                      >
                        <defs>
                          <linearGradient id="colorRevenue" x1="0" y1="0" x2="0" y2="1">
                            <stop offset="5%" stopColor={settings.accentColor || '#3b82f6'} stopOpacity={0.25}/>
                            <stop offset="95%" stopColor={settings.accentColor || '#3b82f6'} stopOpacity={0.0}/>
                          </linearGradient>
                        </defs>
                        <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#F1F5F9" />
                        <XAxis 
                          dataKey="label" 
                          stroke="#64748B" 
                          fontSize={10} 
                          tickLine={false} 
                          axisLine={false}
                        />
                        <YAxis 
                          stroke="#64748B" 
                          fontSize={10} 
                          tickLine={false} 
                          axisLine={false}
                          tickFormatter={(value) => value >= 1000000 ? `Rp ${(value / 1000000).toFixed(1)}jt` : value >= 1000 ? `Rp ${(value / 1000).toFixed(0)}rb` : `Rp ${value}`} 
                        />
                        <Tooltip
                          formatter={(value: any, name: any) => {
                            if (name === 'revenue') return [`Rp ${value.toLocaleString('id-ID')}`, "Omzet Lunas"];
                            if (name === 'transactions') return [`${value} Transaksi`, "Volume"];
                            if (name === 'avgTicket') return [`Rp ${value.toLocaleString('id-ID')}`, "Rata-rata Order"];
                            return [value, name];
                          }}
                          labelFormatter={(label, payload) => {
                            if (payload && payload[0] && payload[0].payload && payload[0].payload.rangeLabel) {
                              return payload[0].payload.rangeLabel;
                            }
                            return `Periode: ${label}`;
                          }}
                          contentStyle={{ 
                            fontSize: '11px', 
                            borderRadius: '12px', 
                            border: '1px solid #E2E8F0', 
                            boxShadow: '0 4px 6px -1px rgb(0 0 0 / 0.05)'
                          }}
                        />
                        <Area 
                          type="monotone" 
                          dataKey="revenue" 
                          stroke={settings.accentColor || '#3b82f6'} 
                          strokeWidth={2.5}
                          fillOpacity={1} 
                          fill="url(#colorRevenue)" 
                        />
                      </AreaChart>
                    </ResponsiveContainer>
                  </div>
                </div>

                {/* Right Side: Quick Highlights Metrics Panel */}
                <div className="lg:col-span-4 bg-slate-50/60 rounded-2xl p-4.5 border border-slate-100 flex flex-col justify-between space-y-4">
                  <div>
                    <span className="text-[10px] font-black uppercase tracking-widest block" style={{ color: '#d7d758' }}>Ringkasan Statistik Tren</span>
                    
                    <div className="mt-4 space-y-3.5">
                      {/* Stat 1: Total Revenue in view */}
                      <div className="bg-white p-3 rounded-xl border border-slate-100 shadow-xs">
                        <span className="text-[9px] font-bold text-slate-400 uppercase block">Total Omzet Pada Tren</span>
                        <div className="text-sm font-black font-mono mt-0.5" style={{ color: '#63d7c0' }}>
                          Rp {activeTrendData.reduce((sum, item) => sum + item.revenue, 0).toLocaleString('id-ID')}
                        </div>
                      </div>

                      {/* Stat 2: Total Transactions in view */}
                      <div className="bg-white p-3 rounded-xl border border-slate-100 shadow-xs">
                        <span className="text-[9px] font-bold text-slate-400 uppercase block">Total Volume Transaksi</span>
                        <div className="text-sm font-black text-slate-850 font-sans mt-0.5">
                          {activeTrendData.reduce((sum, item) => sum + item.transactions, 0)} Transaksi
                        </div>
                      </div>

                      {/* Stat 3: Average Ticket size in view */}
                      <div className="bg-white p-3 rounded-xl border border-slate-100 shadow-xs">
                        <span className="text-[9px] font-bold text-slate-400 uppercase block">Rerata Per Transaksi (Ticket Size)</span>
                        <div className="text-sm font-black text-emerald-700 font-mono mt-0.5">
                          Rp {Math.round(
                            activeTrendData.reduce((sum, item) => sum + item.revenue, 0) / 
                            (activeTrendData.reduce((sum, item) => sum + item.transactions, 0) || 1)
                          ).toLocaleString('id-ID')}
                        </div>
                      </div>
                    </div>
                  </div>

                  <div className="text-[9.5px] font-semibold leading-normal pt-2 border-t border-slate-100" style={{ color: '#404b5b' }}>
                    💡 Performa bisnis dapat dipantau lebih akurat dengan melihat grafik tanjakan atau turunan omzet per periode.
                  </div>
                </div>
              </div>
            ) : (
              <div className="py-12 text-center text-slate-400 text-xs bg-slate-50 rounded-2xl border border-slate-150 border-dashed">
                Belum terdapat data transaksi lunas pada periode ini.
              </div>
            )}

            {/* Summary Performance Table with Pagination */}
            {activeTrendData.length > 0 && (() => {
              const reversedData = [...activeTrendData].reverse();
              const itemsPerPage = 5;
              const totalTrendPages = Math.ceil(reversedData.length / itemsPerPage) || 1;
              const safeTrendPage = Math.min(trendTablePage, totalTrendPages);
              const paginatedTrendData = reversedData.slice((safeTrendPage - 1) * itemsPerPage, safeTrendPage * itemsPerPage);

              return (
                <div className="space-y-2 pt-2">
                  <div className="flex items-center justify-between">
                    <span className="text-[10px] font-black uppercase text-slate-400 tracking-wider">Tabel Ringkasan Performa (Halaman {safeTrendPage} dari {totalTrendPages})</span>
                    <span className="text-[9px] text-[#b360ad] font-bold font-mono">
                      Menampilkan {paginatedTrendData.length} dari {reversedData.length} periode
                    </span>
                  </div>
                  
                  <div className="overflow-x-auto rounded-xl border border-slate-150 shadow-xs">
                    <table className="w-full text-left border-collapse text-xs font-sans">
                      <thead>
                        <tr className="bg-slate-50 text-slate-500 font-extrabold uppercase text-[9.5px] tracking-wider border-b border-slate-150">
                          <th className="p-3">Periode</th>
                          <th className="p-3 text-right">Pendapatan Lunas</th>
                          <th className="p-3 text-center">Volume Transaksi</th>
                          <th className="p-3 text-right">Rerata Transaksi (Ticket Size)</th>
                          <th className="p-3 text-center">Tren Pertumbuhan</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 bg-white">
                        {paginatedTrendData.map(item => {
                          const originIdx = activeTrendData.findIndex(x => x.key === item.key);
                          const priorItem = originIdx > 0 ? activeTrendData[originIdx - 1] : null;
                          const growth = priorItem && priorItem.revenue > 0 ? ((item.revenue - priorItem.revenue) / priorItem.revenue) * 100 : null;

                          return (
                            <tr key={item.key} className="hover:bg-slate-50/50 transition">
                              <td className="p-3 font-bold text-slate-700">
                                {item.rangeLabel ? (
                                  <span title={item.rangeLabel}>{item.label} <span className="text-[10px] text-slate-400 font-medium">({item.rangeLabel.replace('Minggu (', '').replace(')', '')})</span></span>
                                ) : (
                                  item.label
                                )}
                              </td>
                              <td className="p-3 text-right font-mono font-bold text-[#0D1B2A]">
                                Rp {item.revenue.toLocaleString('id-ID')}
                              </td>
                              <td className="p-3 text-center font-semibold text-slate-600">
                                {item.transactions} Order
                              </td>
                              <td className="p-3 text-right font-mono text-slate-500 font-semibold">
                                Rp {item.avgTicket.toLocaleString('id-ID')}
                              </td>
                              <td className="p-3 text-center">
                                {growth !== null ? (
                                  <span className={`inline-flex items-center gap-0.5 px-2 py-0.5 rounded-full text-[9.5px] font-extrabold border uppercase tracking-wider ${
                                    growth >= 0 
                                      ? 'bg-emerald-50 text-emerald-700 border-emerald-200' 
                                      : 'bg-rose-50 text-rose-700 border-rose-200'
                                  }`}>
                                    {growth >= 0 ? `▲ +${growth.toFixed(1)}%` : `▼ ${growth.toFixed(1)}%`}
                                  </span>
                                ) : (
                                  <span className="text-slate-400 font-bold">—</span>
                                )}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>

                  {/* Navigation Bar for Table Pagination */}
                  {totalTrendPages > 1 && (
                    <div className="flex flex-col sm:flex-row items-center justify-between gap-3 pt-3 pb-1 border-t border-slate-100 mt-2">
                      <div className="text-[10.5px] text-slate-500 font-semibold font-sans">
                        Menampilkan <span className="font-bold text-[#0D1B2A]">{(safeTrendPage - 1) * itemsPerPage + 1}-{Math.min(reversedData.length, safeTrendPage * itemsPerPage)}</span> dari <span className="font-bold text-slate-700">{reversedData.length}</span> periode
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0 bg-slate-50 p-1 rounded-xl border border-slate-150">
                        <button
                          type="button"
                          onClick={() => setTrendTablePage(prev => Math.max(1, prev - 1))}
                          disabled={safeTrendPage <= 1}
                          className={`w-7 h-7 rounded-lg text-[10px] font-bold transition-all cursor-pointer flex items-center justify-center ${
                            safeTrendPage <= 1
                              ? 'text-slate-300 cursor-not-allowed'
                              : 'text-slate-700 hover:bg-white hover:text-black border border-slate-150/40 shadow-2xs bg-white/70 active:scale-90'
                          }`}
                          title="Sebelumnya"
                        >
                          ◀
                        </button>
                        <span className="text-[10.5px] font-extrabold text-[#0D1B2A] px-2 min-w-[40px] text-center font-sans tracking-tight">
                          {safeTrendPage} / {totalTrendPages}
                        </span>
                        <button
                          type="button"
                          onClick={() => setTrendTablePage(prev => Math.min(totalTrendPages, prev + 1))}
                          disabled={safeTrendPage >= totalTrendPages}
                          className={`w-7 h-7 rounded-lg text-[10px] font-bold transition-all cursor-pointer flex items-center justify-center ${
                            safeTrendPage >= totalTrendPages
                              ? 'text-slate-300 cursor-not-allowed'
                              : 'text-slate-700 hover:bg-white hover:text-black border border-slate-150/40 shadow-2xs bg-white/70 active:scale-90'
                          }`}
                          title="Berikutnya"
                        >
                          ▶
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              );
            })()}
          </div>

          {/* METODE PEMBAYARAN TERPOPULER GRAPHICAL ANALYTICS */}
          <div className="bg-white p-5 rounded-3xl border border-slate-150 shadow-sm space-y-4 mt-6">
                <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center border-b border-slate-100 pb-3 gap-3">
                  <div>
                    <h4 className="font-extrabold text-[#0D1B2A] text-xs uppercase tracking-wide flex items-center gap-1.5 font-sans">
                      <span>💳</span> Metode Pembayaran Terpopuler
                    </h4>
                    <p className="text-[10.5px] text-slate-500 font-semibold font-sans mt-0.5 font-sans">Analisis persentase penggunaan saluran penerimaan lunas laundry.</p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 bg-slate-50 p-1.5 rounded-xl border border-slate-150">
                    <div className="flex items-center gap-1.5">
                      <span className="text-[9px] font-black text-slate-400 tracking-wider uppercase">Dari:</span>
                      <input
                        type="date"
                        value={paymentStartDate}
                        onChange={(e) => setPaymentStartDate(e.target.value)}
                        className="bg-white border border-slate-205 rounded-lg px-2 py-0.5 text-[10px] font-black text-slate-700 outline-none cursor-pointer animate-fadeIn"
                      />
                    </div>
                    <div className="flex items-center gap-1.5">
                      <span className="text-[9px] font-black text-slate-400 tracking-wider uppercase">S/D:</span>
                      <input
                        type="date"
                        value={paymentEndDate}
                        onChange={(e) => setPaymentEndDate(e.target.value)}
                        className="bg-white border border-slate-205 rounded-lg px-2 py-0.5 text-[10px] font-black text-slate-700 outline-none cursor-pointer animate-fadeIn"
                      />
                    </div>
                  </div>
                </div>

                {popularPaymentMethodStats.totalCount > 0 ? (
                  <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-center">
                    <div className="lg:col-span-5 h-48 w-full relative flex items-center justify-center">
                      <ResponsiveContainer width="100%" height="100%">
                        <PieChart>
                          <Pie
                            data={paymentPieData}
                            dataKey="value"
                            nameKey="name"
                            cx="50%"
                            cy="50%"
                            innerRadius={42}
                            outerRadius={62}
                            paddingAngle={3}
                          >
                            {paymentPieData.map((entry, index) => (
                              <Cell key={`cell-${index}`} fill={entry.color} />
                            ))}
                          </Pie>
                          <Tooltip formatter={(value: any) => [`Rp ${value.toLocaleString()}`, "Nominal"]} />
                        </PieChart>
                      </ResponsiveContainer>
                      <div className="absolute text-center mt-[-4px]">
                        <span className="text-[10px] font-black uppercase text-slate-400 block tracking-wider leading-none">Lunas Trx</span>
                        <strong className="text-sm font-black text-[#0D1B2A] font-mono leading-none">{popularPaymentMethodStats.totalCount}</strong>
                      </div>
                    </div>
                    <div className="lg:col-span-7 space-y-3.5 text-xs font-sans">
                      <div className="text-[9.5px] font-black uppercase text-slate-450 tracking-wider">Metode Penerimaan Terakumulasi:</div>
                      <div className="grid grid-cols-2 gap-2 text-xs">
                        {paymentPieData.map((item) => (
                          <button
                            key={item.name}
                            type="button"
                            onClick={() => setSelectedPaymentMethodDetails(item.name)}
                            className="p-2.5 bg-slate-50 border border-slate-150 rounded-2xl space-y-0.5 text-left w-full cursor-pointer hover:border-slate-350 hover:bg-slate-100/60 hover:shadow-xs active:scale-[0.98] transition-all group"
                            title={`Klik untuk melihat rincian transaksi ${item.name}`}
                          >
                            <div className="flex items-center gap-1.5">
                              <span className="w-2 rounded-full shrink-0 h-2" style={{ backgroundColor: item.color }}></span>
                              <span className="font-extrabold text-slate-800 group-hover:text-black transition-colors">{item.name}</span>
                              <span className="text-[9.5px] font-bold text-slate-400 ml-auto">{item.percentage}%</span>
                            </div>
                            <div className="font-mono font-black text-slate-850 text-xs">Rp {item.value.toLocaleString()}</div>
                            <div className="text-[9.0px] text-slate-400 font-semibold flex justify-between w-full">
                              <span>Volume:</span>
                              <strong className="text-slate-700 underline group-hover:text-[#0D1B2A]">{item.count} Trx</strong>
                            </div>
                          </button>
                        ))}
                      </div>
                      <div className="p-2.5 bg-indigo-50 border border-indigo-150 rounded-2xl text-[10.5px] font-extrabold text-indigo-900 flex justify-between font-mono">
                        <span>Sistem Terpopuler: {popularPaymentMethodStats.bestMethod}</span>
                        <span>Total Filter Terbayar: {popularPaymentMethodStats.totalCount} Order</span>
                      </div>
                    </div>
                  </div>
                ) : (
                  <div className="py-12 text-center text-slate-400 text-xs">
                    Tidak ada transaksi dengan status "Lunas" dalam rentang tanggal terpilih.
                  </div>
                )}
              </div>
            </div>
          </div>
        )}

          {/* TAB 2: LAPORAN BULANAN (MONTHLY LEDGER SUMMARY) */}
          {analyticsInnerTab === 'monthly' && (
            <div className="bg-white p-6 rounded-3xl border border-slate-100 shadow-sm space-y-6 animate-fadeIn">
              <div className="flex flex-col md:flex-row justify-between items-start md:items-center border-b border-slate-100 pb-4 gap-4">
                <div>
                  <h3 className="text-sm font-black text-slate-850 uppercase tracking-wider flex items-center gap-2">
                    <span className="p-1 px-1.5 bg-sky-50 text-sky-600 rounded-lg text-xs leading-none">
                      📈
                    </span>
                    Laporan Ringkasan Bulanan (Financial Monthly Summary)
                  </h3>
                  <p className="text-[11px] text-slate-500 mt-0.5">Pantau ringkasan arus kas, rata-rata pendapatan harian, dan visualisasi performa omzet harian Anda.</p>
                </div>
                <div className="flex flex-wrap items-center gap-3">
                  <span className="text-[11px] font-bold text-slate-400 uppercase font-sans">Pilih Periode:</span>
                  <div className="flex items-center gap-2 bg-slate-50 p-1.5 px-3 rounded-full border border-slate-150">
                    <div className="flex items-center gap-1">
                      <span className="text-[10px] font-black text-slate-400 tracking-wider">DARI:</span>
                      <input
                        type="date"
                        value={monthlyReportStartDate}
                        onChange={(e) => setMonthlyReportStartDate(e.target.value)}
                        className="bg-transparent text-[11px] font-bold text-slate-700 outline-none cursor-pointer focus:ring-0"
                      />
                    </div>
                    <div className="h-4 w-px bg-slate-200"></div>
                    <div className="flex items-center gap-1">
                      <span className="text-[10px] font-black text-slate-400 tracking-wider">S/D:</span>
                      <input
                        type="date"
                        value={monthlyReportEndDate}
                        onChange={(e) => setMonthlyReportEndDate(e.target.value)}
                        className="bg-transparent text-[11px] font-bold text-slate-700 outline-none cursor-pointer focus:ring-0"
                      />
                    </div>
                  </div>
                </div>
              </div>

              {/* Toggle Basis Akuntansi (Basis Kas vs Basis Akrual) */}
              <div className="flex flex-wrap items-center justify-between gap-2 pb-2">
                <div className="inline-flex bg-slate-100 p-1 rounded-xl border border-slate-200">
                  <button
                    type="button"
                    onClick={() => setReportAccountingBasis('cash')}
                    className={`px-3 py-1.5 rounded-lg text-[10px] font-black transition cursor-pointer ${
                      reportAccountingBasis === 'cash'
                        ? 'bg-emerald-600 text-white shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Basis Kas (Uang Masuk/Refund)
                  </button>
                  <button
                    type="button"
                    onClick={() => setReportAccountingBasis('accrual')}
                    className={`px-3 py-1.5 rounded-lg text-[10px] font-black transition cursor-pointer ${
                      reportAccountingBasis === 'accrual'
                        ? 'bg-sky-600 text-white shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Basis Akrual (Total Order)
                  </button>
                </div>
                <span className="text-[10px] font-bold text-slate-500">
                  {reportAccountingBasis === 'cash'
                    ? 'Sumber: Ledger payments (termasuk DP, pelunasan, & refund negatif)'
                    : 'Sumber: Nilai total order aktif (tidak termasuk dibatalkan/dihapus/pending void)'}
                </span>
              </div>

              {/* Panel Persetujuan Void & Rekonsiliasi QRIS Statis */}
              {(pendingVoidOrders.length > 0 || unreconciledQrisOrders.length > 0) && (
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-3 pb-2">
                  {pendingVoidOrders.length > 0 && (
                    <div className="p-4 bg-rose-50 border border-rose-200 rounded-2xl space-y-2.5">
                      <div className="flex items-center justify-between">
                        <h5 className="text-xs font-black text-rose-900 uppercase">
                          Persetujuan Void / Refund ({pendingVoidOrders.length})
                        </h5>
                        <span className="text-[9.5px] font-bold bg-rose-200 text-rose-900 px-2 py-0.5 rounded-full">
                          Perlu Tindakan Owner
                        </span>
                      </div>
                      <div className="space-y-2 max-h-56 overflow-y-auto pr-1">
                        {pendingVoidOrders.map(ord => (
                          <div key={ord.id} className="bg-white border border-rose-200 rounded-xl p-3 space-y-1.5">
                            <div className="flex items-center justify-between text-xs">
                              <span className="font-mono font-black text-slate-900">{ord.invoiceNumber}</span>
                              <span className="font-mono font-black text-rose-700">
                                Rp {toIntRupiah(ord.paidAmount || 0).toLocaleString('id-ID')}
                              </span>
                            </div>
                            <p className="text-[10.5px] text-slate-700 font-semibold">
                              Pelanggan: {ord.customerName} • Diminta: {ord.voidRequestedByName || 'Kasir'}
                            </p>
                            <p className="text-[10.5px] text-rose-800 bg-rose-50 px-2 py-1 rounded-lg">
                              Alasan: {ord.voidReason || '-'}
                            </p>
                            <div className="flex gap-2 pt-1">
                              <button
                                type="button"
                                disabled={processingVoidOrderId === ord.id}
                                onClick={() => handleApproveVoid(ord)}
                                className="flex-1 py-1.5 bg-rose-600 hover:bg-rose-700 disabled:opacity-50 text-white rounded-lg text-[10px] font-black cursor-pointer"
                              >
                                {processingVoidOrderId === ord.id ? 'Memproses...' : 'Setujui Void & Refund'}
                              </button>
                              <button
                                type="button"
                                disabled={processingVoidOrderId === ord.id}
                                onClick={() => handleRejectVoid(ord)}
                                className="flex-1 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-lg text-[10px] font-bold cursor-pointer"
                              >
                                Tolak &amp; Kembalikan
                              </button>
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {unreconciledQrisOrders.length > 0 && (
                    <div className="p-4 bg-amber-50 border border-amber-200 rounded-2xl space-y-2.5">
                      <div className="flex items-center justify-between">
                        <h5 className="text-xs font-black text-amber-900 uppercase">
                          Rekonsiliasi QRIS Statis ({unreconciledQrisOrders.length})
                        </h5>
                        <span className="text-[9.5px] font-bold bg-amber-200 text-amber-900 px-2 py-0.5 rounded-full">
                          Cek Mutasi Merchant
                        </span>
                      </div>
                      <div className="space-y-2 max-h-56 overflow-y-auto pr-1">
                        {unreconciledQrisOrders.map(ord => (
                          <div key={ord.id} className="bg-white border border-amber-200 rounded-xl p-3 flex items-center justify-between gap-2">
                            <div className="min-w-0">
                              <div className="font-mono font-black text-xs text-slate-900">{ord.invoiceNumber}</div>
                              <div className="text-[10px] text-slate-600 font-semibold truncate">
                                Ref: <span className="font-mono">{ord.qrisReference || 'Tidak tercatat'}</span> • Rp {toIntRupiah(ord.paidAmount || ord.totalAmount).toLocaleString('id-ID')}
                              </div>
                            </div>
                            <button
                              type="button"
                              onClick={() => handleMarkQrisReconciled(ord)}
                              className="px-2.5 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-[10px] font-black shrink-0 cursor-pointer"
                            >
                              Tandai Cocok
                            </button>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* Comprehensive KPI Widgets Grid */}
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 animate-fadeIn">
                {/* Stat 1 */}
                <div
                  onClick={() => setShowMonthlyRevenueDetail(true)}
                  className="p-4 bg-emerald-500 hover:bg-emerald-600 text-white rounded-2xl border border-emerald-400 space-y-1 cursor-pointer transition-all hover:shadow-md active:scale-98 relative group select-none"
                  title="Klik untuk membuka dialog log transaksi pada bulan berjalan"
                >
                  <div className="flex items-center justify-between">
                    <span className="text-[9.5px] font-black uppercase text-emerald-100 tracking-wider block">
                      Total Omzet ({reportAccountingBasis === 'cash' ? 'Basis Kas' : 'Basis Akrual'})
                    </span>
                    <span className="text-[8.5px] bg-emerald-700 px-1.5 py-0.5 rounded-md font-extrabold uppercase animate-pulse">Buka Log ➔</span>
                  </div>
                  <div className="text-base font-extrabold font-mono">
                    Rp {monthlyReportStats.totalRevenue.toLocaleString('id-ID')}
                  </div>
                  <p className="text-[9.5px] text-emerald-100/90 font-medium font-sans">Klik disini untuk cetak fisik / ekspor file Excel profesional.</p>
                </div>

              {/* Stat 2 */}
              <div className="p-4 bg-sky-50/40 border border-sky-100/80 rounded-2xl space-y-1">
                <span className="text-[9.5px] font-black uppercase text-sky-700 tracking-wider block">Rata-Rata Omzet Harian</span>
                <div className="text-base font-extrabold text-slate-900 font-sans">
                  Rp {Math.round(monthlyReportStats.averageRevenue).toLocaleString('id-ID')}
                </div>
                <p className="text-[9.5px] text-slate-500 font-medium font-sans">Rata-rata pendapatan harian bersih.</p>
              </div>

              {/* Stat 3 */}
              <div className="p-4 bg-violet-50/40 border border-violet-100/80 rounded-2xl space-y-1">
                <span className="text-[9.5px] font-black uppercase text-violet-700 tracking-wider block">Volume Transaksi</span>
                <div className="text-base font-extrabold text-slate-900 font-sans">
                  {monthlyReportStats.totalTransactions} Order
                </div>
                <p className="text-[9.5px] text-slate-500 font-medium">Banyaknya pemesanan laundry terdaftar.</p>
              </div>

              {/* Stat 4 */}
              <div className="p-4 bg-amber-50/40 border border-amber-100/80 rounded-2xl space-y-1">
                <span className="text-[9.5px] font-black uppercase text-amber-800 tracking-wider block">Omzet Puncak (Peak Day)</span>
                <div className="text-base font-extrabold text-emerald-800 font-sans font-mono text-[11px] truncate" title={monthlyReportStats.peakRevenue > 0 ? `Hari ${monthlyReportStats.peakDay} (Rp ${monthlyReportStats.peakRevenue.toLocaleString('id-ID')})` : 'N/A'}>
                  {monthlyReportStats.peakRevenue > 0 ? `Hari ${monthlyReportStats.peakDay}: Rp ${monthlyReportStats.peakRevenue.toLocaleString('id-ID')}` : 'N/A'}
                </div>
                <p className="text-[9.5px] text-slate-500 font-medium">Hari dengan capaian pendapatan lunas tertinggi.</p>
              </div>
            </div>

            {/* Chart Area */}
            <div className="bg-slate-50/40 border border-slate-150 p-4 rounded-2xl space-y-3">
              <div className="flex items-center justify-between">
                <h4 className="text-xs font-extrabold text-slate-700 font-sans uppercase tracking-wider">Diagram Pendapatan Harian Kumulatif</h4>
                <div className="flex items-center gap-3 text-[10px] text-slate-500 font-sans">
                  <span className="flex items-center gap-1.5">
                    <span className="w-3 h-3 bg-sky-500 rounded-sm"></span> Omzet Lunas (Harian)
                  </span>
                  <span className="flex items-center gap-1.5">
                    <span className="w-3 h-3 bg-emerald-500 rounded-sm"></span> Hari Omzet Puncak
                  </span>
                </div>
              </div>
              <div className="h-64 w-full text-[10.5px]">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart
                    data={monthlyRevenueData}
                    margin={{ top: 10, right: 10, left: 10, bottom: 5 }}
                  >
                    <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#E2E8F0" />
                    <XAxis dataKey="day" stroke="#64748B" fontSize={10} tickLine={false} />
                    <YAxis stroke="#64748B" fontSize={10} tickFormatter={(value) => value >= 1000 ? `${value / 1000}k` : value} />
                    <Tooltip
                      formatter={(value: any, name: any) => {
                        return [`Rp ${value.toLocaleString('id-ID')}`, "Pendapatan Lunas"];
                      }}
                      labelFormatter={(label) => `Tanggal ${label}`}
                      contentStyle={{ fontSize: '11px', borderRadius: '12px', border: '1px solid #E2E8F0', boxShadow: 'none' }}
                    />
                    <Bar dataKey="revenue" fill="#0EA5E9" radius={[4, 4, 0, 0]} maxBarSize={22}>
                      {monthlyRevenueData.map((entry, index) => {
                        const isPeak = entry.revenue === monthlyReportStats.peakRevenue && entry.revenue > 0;
                        return (
                          <Cell 
                            key={`cell-${index}`} 
                            fill={isPeak ? '#10B981' : '#0EA5E9'} 
                          />
                        );
                      })}
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              </div>
              <div className="text-[10px] text-slate-500 text-center leading-relaxed">
                💡 <span className="font-bold">Tips Analitik:</span> Batang berwarna <span className="font-bold text-emerald-500">Hijau</span> menandakan hari dengan omzet puncak yang diraih sepanjang bulan.
              </div>
            </div>
          </div>
        )}

          {/* TAB 3: PRODUKTIVITAS KARYAWAN & STAFF PERFORMANCE */}
          {analyticsInnerTab === 'productivity' && (
            <div className="bg-white p-6 rounded-3xl border border-slate-100 shadow-sm space-y-6 animate-fadeIn">
              <div className="flex flex-col md:flex-row justify-between items-start md:items-center border-b border-slate-100 pb-4 gap-4">
                <div>
                  <h3 className="text-sm font-black text-slate-850 uppercase tracking-wider flex items-center gap-2">
                    <span className="flex h-2.5 w-2.5 relative">
                      <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75"></span>
                      <span className="relative inline-flex rounded-full h-2.5 w-2.5 bg-emerald-500"></span>
                    </span>
                    Dasbor Produktivitas Staf & Kasir (Real-Time)
                  </h3>
                  <p className="text-[11px] text-slate-500 mt-0.5">Mengetuk profil kasir akan menampilkan ringkasan aktivitas operasional terperinci (proses input, setrika, siap ambil).</p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <div className="flex items-center gap-2 bg-slate-50 p-1.5 px-3 rounded-xl border border-slate-150">
                    <span className="text-[10px] font-extrabold text-slate-500 uppercase font-sans">Jangka Waktu Analisa:</span>
                    <div className="flex items-center gap-1">
                      <span className="text-[9px] font-black text-slate-400">DARI:</span>
                      <input
                        type="date"
                        value={cashierDetailStartDate}
                        onChange={(e) => setCashierDetailStartDate(e.target.value)}
                        className="bg-transparent text-[10.5px] font-bold text-indigo-950 outline-none cursor-pointer focus:ring-0"
                      />
                    </div>
                    <div className="h-3 w-px bg-slate-200"></div>
                    <div className="flex items-center gap-1">
                      <span className="text-[9px] font-black text-slate-400">S/D:</span>
                      <input
                        type="date"
                        value={cashierDetailEndDate}
                        onChange={(e) => setCashierDetailEndDate(e.target.value)}
                        className="bg-transparent text-[10.5px] font-bold text-indigo-950 outline-none cursor-pointer focus:ring-0"
                      />
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setCashierDetailStartDate(getTodayDateStr());
                        setCashierDetailEndDate(getTodayDateStr());
                      }}
                      className="ml-1 px-2 py-0.5 bg-indigo-50 hover:bg-indigo-100 text-indigo-700 text-[9px] font-black rounded-lg transition cursor-pointer"
                    >
                      Hari Ini
                    </button>
                  </div>
                  <div className="flex items-center gap-1 bg-slate-50 p-1.5 px-2.5 rounded-xl border border-slate-150">
                    <span className="text-[10px] font-bold text-slate-500 font-sans">Total Kasir:</span>
                    <span className="text-[10.5px] font-black text-indigo-700 bg-indigo-50 px-2 py-0.5 rounded-full font-sans">
                      {cashierMetricsData.length} Staff
                    </span>
                  </div>
                </div>
              </div>

              {/* Cashier Scoreboard Grid */}
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                {cashierMetricsData.map((cashier) => (
                  <div
                    key={cashier.id}
                    onClick={() => setSelectedActiveCashier(cashier)}
                    className="p-4 bg-slate-50/50 border border-slate-150 hover:border-indigo-400 hover:bg-sky-50/15 rounded-2xl flex items-center gap-4 cursor-pointer transition-all duration-200 active:scale-98 select-none group"
                    title="Ketuk profil untuk melihat ringkasan aktivitas operasional detail"
                  >
                    {cashier.avatar && (cashier.avatar.startsWith('http') || cashier.avatar.startsWith('data:')) ? (
                      <img src={cashier.avatar} alt={cashier.name} className="w-12 h-12 rounded-full border-2 border-white shadow-sm bg-indigo-50 group-hover:scale-105 transition object-cover shrink-0" referrerPolicy="no-referrer" />
                    ) : (
                      <div className="w-12 h-12 rounded-full border-2 border-white shadow-sm bg-indigo-100 flex items-center justify-center text-2xl group-hover:scale-105 transition shrink-0 select-none">
                        {cashier.avatar || '👤'}
                      </div>
                    )}
                    <div className="flex-1 min-w-0 space-y-1">
                      <div className="flex justify-between items-start">
                        <h4 className="text-xs font-extrabold text-[#0D1B2A] truncate group-hover:text-indigo-805 transition">{cashier.name}</h4>
                        <span className="text-[9px] font-semibold text-slate-400 bg-white border border-slate-201 px-1.5 py-0.2 rounded uppercase">@{cashier.username}</span>
                      </div>
                      <div className="grid grid-cols-2 gap-2 text-slate-500 text-[10.5px] pt-1">
                        <div className="bg-white p-1.5 rounded-xl border border-slate-100">
                          <span className="text-[8.5px] text-slate-400 uppercase font-bold block">Omzet Buku</span>
                          <strong className="text-slate-800 font-extrabold font-mono">Rp {cashier.totalRevenue.toLocaleString()}</strong>
                        </div>
                        <div className="bg-white p-1.5 rounded-xl border border-slate-100">
                          <span className="text-[8.5px] text-slate-400 uppercase font-bold block">Qty Transaksi</span>
                          <strong className="text-slate-800 font-extrabold font-mono">{cashier.transactionCount} Order</strong>
                        </div>
                      </div>
                      <span className="text-[8px] font-bold text-sky-600 block mt-1">Detail Aktivitas Operasional ➔</span>
                    </div>
                  </div>
                ))}
              </div>

            {/* Recharts Visual Charts Section */}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 pt-2">
              {/* Chart 1: Revenue by Cashier */}
              <div className="p-4 bg-slate-50/30 border border-slate-150 rounded-2xl space-y-3">
                <div className="flex items-center justify-between">
                  <h4 className="text-xs font-bold text-slate-755 font-sans uppercase tracking-wider">Perbandingan Pendapatan Bersih per Kasir</h4>
                  <span className="text-[9px] text-[#0ea5e9] bg-sky-50 px-2 py-0.5 rounded-full font-bold uppercase">Bar Chart</span>
                </div>
                <div className="h-60 w-full text-[10.5px]">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart
                      data={cashierMetricsData}
                      margin={{ top: 20, right: 10, left: 10, bottom: 5 }}
                    >
                      <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#E2E8F0" />
                      <XAxis dataKey="name" stroke="#64748B" fontSize={10.5} tickLine={false} />
                      <YAxis stroke="#64748B" fontSize={10.5} tickFormatter={(value) => `Rp ${value >= 1000000 ? (value / 1000000).toFixed(1) + 'jt' : value.toLocaleString()}`} />
                      <Tooltip
                        formatter={(value: any) => [`Rp ${value.toLocaleString()}`, "Total Omzet"]}
                        contentStyle={{ fontSize: '11px', borderRadius: '12px', border: '1px solid #E2E8F0', boxShadow: 'none' }}
                      />
                      <Bar dataKey="totalRevenue" fill="#38BDF8" radius={[8, 8, 0, 0]} maxBarSize={45}>
                        {cashierMetricsData.map((entry, index) => (
                          <Cell key={`cell-${index}`} fill={index % 2 === 0 ? '#4F46E5' : '#0EA5E9'} />
                        ))}
                      </Bar>
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </div>

              {/* Chart 2: Transaction Count Shares */}
              <div className="p-4 bg-slate-50/30 border border-slate-150 rounded-2xl space-y-3">
                <div className="flex items-center justify-between">
                  <h4 className="text-xs font-bold text-slate-755 font-sans uppercase tracking-wider">Distribusi Volume Transaksi Kasir</h4>
                  <span className="text-[9px] text-indigo-700 bg-indigo-50 px-2 py-0.5 rounded-full font-bold uppercase">Pie Chart</span>
                </div>
                
                {cashierMetricsData.some(c => c.transactionCount > 0) ? (
                  <div className="grid grid-cols-1 md:grid-cols-12 gap-4 items-center">
                    <div className="h-60 md:col-span-7 w-full text-[10.5px]">
                      <ResponsiveContainer width="100%" height="100%">
                        <PieChart>
                          <Pie
                            data={cashierMetricsData}
                            dataKey="transactionCount"
                            nameKey="name"
                            cx="50%"
                            cy="50%"
                            innerRadius={45}
                            outerRadius={70}
                            paddingAngle={4}
                            label={({ name, percent }) => `${name.split(' ')[0]} (${(percent * 100).toFixed(0)}%)`}
                          >
                            {cashierMetricsData.map((entry, index) => (
                              <Cell key={`cell-${index}`} fill={index % 2 === 0 ? '#4F46E5' : '#0EA5E9'} />
                            ))}
                          </Pie>
                          <Tooltip formatter={(value: any) => [`${value} Order`, "Volume Transaksi"]} />
                        </PieChart>
                      </ResponsiveContainer>
                    </div>
                    <div className="md:col-span-5 space-y-2">
                      <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Index Kontribusi:</div>
                      {cashierMetricsData.map((entry, index) => (
                        <div key={entry.id} className="flex items-center gap-2 text-[10.5px]">
                          <span className="w-3 h-3 rounded-full shrink-0" style={{ backgroundColor: index % 2 === 0 ? '#4F46E5' : '#0EA5E9' }}></span>
                          <span className="text-slate-650 truncate font-semibold">{entry.name}</span>
                          <span className="font-bold text-slate-800 ml-auto font-mono">({entry.transactionCount} trx)</span>
                        </div>
                      ))}
                    </div>
                  </div>
                ) : (
                  <div className="h-60 flex flex-col items-center justify-center text-center text-slate-400 text-xs">
                    <span>Belum ada transaksi produktif yang diproses</span>
                  </div>
                )}
              </div>
            </div>
          </div>
        )}
      </div>
    )}

      {/* 3. KELOLA LAYANAN & TARIF ACCORDION */}
      {activeSubTab === 'services' && (
        <div className="bg-white rounded-2xl border border-slate-150 shadow-sm overflow-hidden mt-4" id="section-services">
          <div className="w-full flex flex-col sm:flex-row sm:items-center justify-between p-3.5 bg-slate-50 text-left border-b border-slate-150 gap-3">
            <div className="flex items-center gap-2">
              <span className="text-sm">⚙️</span>
              <span className="font-extrabold text-slate-800 text-xs uppercase tracking-wider">
                {servicesInnerTab === 'rates' ? 'Kelola Katalog Layanan & Tarif' : 'Kelola Parfum Aromaterapi'}
              </span>
            </div>

            <div className="flex bg-slate-200/60 p-0.5 rounded-lg border border-slate-250 self-start sm:self-auto gap-0.5 font-sans">
              <button
                type="button"
                onClick={() => setServicesInnerTab('rates')}
                className={`px-3 py-1.5 text-[10.5px] font-bold rounded-md transition-all cursor-pointer ${
                  servicesInnerTab === 'rates'
                    ? 'bg-white text-slate-900 shadow-xs font-black'
                    : 'text-slate-500 hover:text-slate-800'
                }`}
              >
                ⚙️ Kelola Tarif Layanan
              </button>
              <button
                type="button"
                onClick={() => setServicesInnerTab('perfumes')}
                className={`px-3 py-1.5 text-[10.5px] font-bold rounded-md transition-all cursor-pointer ${
                  servicesInnerTab === 'perfumes'
                    ? 'bg-white text-slate-900 shadow-xs font-black'
                    : 'text-slate-500 hover:text-slate-800'
                }`}
              >
                🌸 Kelola Parfum
              </button>
            </div>
          </div>
          
          <div className="p-4 space-y-6 animate-fadeIn" id="services-settings-panel">
            {servicesInnerTab === 'rates' && (
            <div className="space-y-6">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-bold text-slate-900 font-sans">Katalog Layanan & Unit Tarif Pengukuran</h3>
                <button
                  onClick={() => {
                    setEditingServiceId(null);
                    setServiceForm({ 
                      name: '', 
                      category: ratesTab, 
                      price: ratesTab === 'antar_jemput' ? 10000 : (ratesTab === 'satuan' ? 15000 : 8000), 
                      unit: ratesTab === 'antar_jemput' ? 'trip' : (ratesTab === 'satuan' ? 'pcs' : 'kg'), 
                      estimateHours: ratesTab === 'antar_jemput' ? 0 : 48, 
                      workflowSteps: ratesTab === 'antar_jemput' 
                        ? ['Penjemputan', 'Proses', 'Pengantaran', 'Selesai']
                        : ['Antri', 'Dicuci', 'Disetrika/Dilipat', 'Dikemas', 'Siap Diambil', 'Selesai'],
                      promiseName: ratesTab === 'antar_jemput' ? 'Antar Jemput' : 'Reguler',
                      promiseDurationVal: 2,
                      promiseDurationUnit: 'Hari',
                      sizeOption: 'Sedang'
                    });
                    setShowAddService(true);
                  }}
                  className="flex items-center gap-1.5 px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-bold transition shadow-sm"
                  id="btn-add-service"
                >
                  <Plus className="w-4 h-4" /> Tambah Layanan Baru
                </button>
              </div>

              {/* Tab Selector untuk Kiloan vs Satuan vs Antar Jemput */}
              <div className="flex border-b border-slate-200 pb-0.5 overflow-x-auto" id="rates-category-tabs">
                <button
                  type="button"
                  onClick={() => setRatesTab('kiloan')}
                  className={`px-4 py-2 text-xs font-bold transition-all cursor-pointer border-b-2 -mb-[2px] whitespace-nowrap ${
                    ratesTab === 'kiloan'
                      ? 'border-emerald-600 text-emerald-800 font-black'
                      : 'border-transparent text-slate-400 hover:text-slate-600'
                  }`}
                  id="tab-rates-kiloan"
                >
                  🧺 Layanan Kiloan
                </button>
                <button
                  type="button"
                  onClick={() => setRatesTab('satuan')}
                  className={`px-4 py-2 text-xs font-bold transition-all cursor-pointer border-b-2 -mb-[2px] whitespace-nowrap ${
                    ratesTab === 'satuan'
                      ? 'border-emerald-600 text-emerald-800 font-black'
                      : 'border-transparent text-slate-400 hover:text-slate-600'
                  }`}
                  id="tab-rates-satuan"
                >
                  🧥 Layanan Satuan
                </button>
                <button
                  type="button"
                  onClick={() => setRatesTab('antar_jemput')}
                  className={`px-4 py-2 text-xs font-bold transition-all cursor-pointer border-b-2 -mb-[2px] whitespace-nowrap ${
                    ratesTab === 'antar_jemput'
                      ? 'border-emerald-600 text-emerald-800 font-black'
                      : 'border-transparent text-slate-400 hover:text-slate-600'
                  }`}
                  id="tab-rates-antar-jemput"
                >
                  🛵 Layanan Antar Jemput
                </button>
              </div>

          {/* Form Add Service */}
          {showAddService && (
            <form onSubmit={handleSaveService} className="bg-slate-50 p-5 rounded-2xl border border-slate-200 space-y-4 max-w-xl animate-scaleIn">
              <h4 className="font-bold text-slate-800 text-xs uppercase tracking-wider">
                {editingServiceId ? 'Edit Layanan Laundry' : 'Input Layanan Laundry Baru'}
              </h4>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
                <div className="space-y-1">
                  <label className="text-slate-600 font-semibold block">Nama Layanan:</label>
                  <input
                    type="text"
                    required
                    value={serviceForm.name}
                    onChange={(e) => setServiceForm({ ...serviceForm, name: e.target.value })}
                    placeholder={serviceForm.category === 'antar_jemput' ? 'Contoh: Ongkir Antar Jemput Wilayah Kota' : 'Contoh: Bed Cover Large (Satuan)'}
                    className="w-full bg-white border border-slate-200 rounded-lg p-2.5 focus:border-emerald-600 focus:outline-none"
                    id="service-name-input"
                  />
                </div>
                
                <div className="space-y-1">
                  <label className="text-slate-600 font-semibold block">Kategori Model:</label>
                  <button
                    type="button"
                    onClick={() => setActivePopupField('category')}
                    className="w-full bg-white border border-slate-200 hover:border-slate-350 rounded-lg p-2.5 text-left focus:outline-none transition cursor-pointer flex justify-between items-center text-xs text-slate-800 font-bold"
                    id="service-category-input-btn"
                  >
                    <span>
                      {serviceForm.category === 'kiloan' 
                        ? '🧺 Laundry Kiloan (Berat kg)' 
                        : serviceForm.category === 'satuan' 
                        ? '🧥 Laundry Satuan (Per Biji)' 
                        : '🛵 Antar Jemput (Per Trip/KM)'}
                    </span>
                    <span className="text-slate-400 text-[10px]">▼ Ubah</span>
                  </button>
                </div>

                <div className="space-y-1">
                  <label className="text-slate-600 font-semibold block">Harga Layanan (IDR/Unit):</label>
                  <input
                    type="number"
                    required
                    min="1"
                    value={serviceForm.price}
                    onChange={(e) => setServiceForm({ ...serviceForm, price: Number(e.target.value) })}
                    placeholder="8000"
                    className="w-full bg-white border border-slate-200 rounded-lg p-2.5 focus:border-emerald-600 focus:outline-none text-xs"
                    id="service-price-input"
                  />
                </div>

                <div className="space-y-1">
                  <label className="text-slate-600 font-semibold block">Unit Pengukuran:</label>
                  <button
                    type="button"
                    onClick={() => setActivePopupField('unit')}
                    className="w-full bg-white border border-slate-200 hover:border-slate-350 rounded-lg p-2.5 text-left focus:outline-none transition cursor-pointer flex justify-between items-center text-xs text-slate-800 font-bold"
                    id="service-unit-input-btn"
                  >
                    <span>📦 Per {serviceForm.unit || (serviceForm.category === 'antar_jemput' ? 'trip' : serviceForm.category === 'satuan' ? 'pcs' : 'kg')} ({serviceForm.category === 'kiloan' ? 'Kiloan' : serviceForm.category === 'satuan' ? 'Satuan' : 'Antar Jemput'})</span>
                    <span className="text-slate-400 text-[10px]">▼ Ubah</span>
                  </button>
                </div>

                {serviceForm.category === 'satuan' ? (
                  <div className="space-y-1 md:col-span-2 bg-amber-50/55 p-3.5 rounded-2xl border border-amber-200/50">
                    <label className="text-amber-800 font-bold block text-xs">Ukuran / Klasifikasi Satuan:</label>
                    <p className="text-[10px] text-slate-400 mb-1.5">Klasifikasikan ukuran satuan ini (bukan estimasi waktu penyelesaian):</p>
                    <button
                      type="button"
                      onClick={() => setActivePopupField('sizeOption')}
                      className="w-full bg-white border border-slate-200 hover:border-slate-350 rounded-lg p-2.5 text-left focus:outline-none transition cursor-pointer flex justify-between items-center text-xs text-slate-800 font-bold"
                      id="service-size-option-input-btn"
                    >
                      <span>📏 Ukuran {serviceForm.sizeOption || 'Sedang'}</span>
                      <span className="text-slate-400 text-[10px]">▼ Ubah</span>
                    </button>
                  </div>
                ) : serviceForm.category === 'antar_jemput' ? (
                  <div className="space-y-2 md:col-span-2 bg-purple-50/50 p-3.5 rounded-2xl border border-purple-200/50">
                    <label className="text-purple-800 font-bold block text-xs">🛵 Opsi / Keterangan Antar Jemput:</label>
                    <input
                      type="text"
                      value={serviceForm.promiseName}
                      onChange={(e) => setServiceForm({ ...serviceForm, promiseName: e.target.value })}
                      placeholder="Contoh: Dalam Kota, Luar Kota, Reguler Pick-up"
                      className="w-full bg-white border border-purple-200 rounded-lg p-2.5 focus:border-purple-600 focus:outline-none text-xs"
                      id="service-promise-name-input"
                    />
                    <p className="text-[10px] text-slate-500">
                      Tarif dihitung per satuan ukuran yang Anda pilih (contoh: <strong>per trip</strong>, <strong>per km</strong>, atau <strong>per order</strong>).
                    </p>
                  </div>
                ) : (
                  <>
                    <div className="space-y-1">
                      <label className="text-slate-600 font-semibold block">Nama Janji Penyelesaian:</label>
                      <input
                        type="text"
                        required
                        value={serviceForm.promiseName}
                        onChange={(e) => setServiceForm({ ...serviceForm, promiseName: e.target.value })}
                        placeholder="Contoh: Reguler, Cepat, Express"
                        className="w-full bg-white border border-slate-200 rounded-lg p-2.5 focus:border-emerald-600 focus:outline-none text-xs"
                        id="service-promise-name-input"
                      />
                    </div>

                    <div className="space-y-1">
                      <label className="text-slate-600 font-semibold block">Waktu Penyelesaian:</label>
                      <div className="flex gap-2">
                        <input
                          type="number"
                          required
                          min="1"
                          value={serviceForm.promiseDurationVal}
                          onChange={(e) => setServiceForm({ ...serviceForm, promiseDurationVal: Number(e.target.value) })}
                          placeholder="Contoh: 4"
                          className="w-full bg-white border border-slate-200 rounded-lg p-2.5 focus:border-emerald-600 focus:outline-none text-xs flex-1"
                          id="service-promise-val-input"
                        />
                        <button
                          type="button"
                          onClick={() => setActivePopupField('promiseDurationUnit')}
                          className="bg-slate-50 hover:bg-slate-100 border border-slate-200 rounded-lg px-4 py-2.5 font-bold text-xs shrink-0 text-slate-800 transition cursor-pointer flex items-center gap-1.5"
                          id="service-promise-unit-input-btn"
                        >
                          <span>⏱️ {serviceForm.promiseDurationUnit}</span>
                          <span className="text-[9px] text-slate-400">▼</span>
                        </button>
                      </div>
                    </div>
                  </>
                )}

                <div className="space-y-2 md:col-span-2 bg-[#F8FAFC] border border-slate-150 p-4 rounded-2xl">
                  <label className="text-[#0F172A] font-bold block text-xs uppercase tracking-wider flex items-center gap-1.5">
                    <span className="w-1.5 h-1.5 rounded-full bg-emerald-500"></span>
                    Workflow & Tahapan Kerja Operasional Layanan
                  </label>
                  <p className="text-[10px] text-slate-400 leading-normal">
                    Pilih tahapan kerja yang akan dilalui cucian untuk layanan ini. Anda bisa melewati beberapa proses (misal: "Setrika Saja" tidak perlu tahapan "Dicuci").
                  </p>
                  
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 pt-2">
                    {['Antri', 'Dicuci', 'Disetrika/Dilipat', 'Dikemas', 'Siap Diambil', 'Selesai'].map((step) => {
                      const isSelected = serviceForm.workflowSteps.includes(step);
                      return (
                        <button
                          key={step}
                          type="button"
                          onClick={() => {
                            let updatedSteps = [...serviceForm.workflowSteps];
                            if (updatedSteps.includes(step)) {
                              if (updatedSteps.length > 2) {
                                updatedSteps = updatedSteps.filter(s => s !== step);
                              }
                            } else {
                              updatedSteps.push(step);
                              const standardOrder = ['Antri', 'Dicuci', 'Disetrika/Dilipat', 'Dikemas', 'Siap Diambil', 'Selesai'];
                              updatedSteps.sort((a,b) => standardOrder.indexOf(a) - standardOrder.indexOf(b));
                            }
                            setServiceForm({ ...serviceForm, workflowSteps: updatedSteps });
                          }}
                          className={`flex items-center justify-between p-2.5 rounded-xl border text-xs font-bold transition-all ${
                            isSelected
                              ? 'bg-emerald-50 text-emerald-800 border-emerald-300'
                              : 'bg-white text-slate-400 border-slate-200 hover:bg-slate-50'
                          }`}
                        >
                          <span>{step}</span>
                          <span className={`w-4 h-4 rounded-full flex items-center justify-center text-[9px] font-black ${
                            isSelected ? 'bg-emerald-600 text-white' : 'bg-slate-100 border border-slate-200 text-transparent'
                          }`}>✓</span>
                        </button>
                      );
                    })}
                  </div>
                  
                  <div className="text-[10px] text-emerald-700/80 font-mono mt-1 w-full bg-emerald-500/5 p-2 rounded border border-emerald-500/10">
                    Alur pengerjaan terpilih: <span className="font-extrabold text-[10.5px]">{serviceForm.workflowSteps.join(' ➔ ')}</span>
                  </div>
                </div>
              </div>

              <div className="flex justify-end gap-2 text-xs pt-2">
                <button
                  type="button"
                  onClick={() => setShowAddService(false)}
                  className="px-4 py-2 bg-slate-200 hover:bg-slate-300 rounded-xl font-semibold transition"
                  id="btn-cancel-service"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl font-bold transition shadow-sm"
                  id="btn-submit-service"
                >
                  Simpan Layanan
                </button>
              </div>
            </form>
          )}

          {/* Grid Catalog Services (Grouped by Service Name) */}
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
            {Object.keys(groupedServices)
              .filter((serviceName) => {
                const groupItems = groupedServices[serviceName];
                const representative = groupItems[0];
                return representative && representative.category === ratesTab;
              })
              .map((serviceName) => {
                const groupItems = groupedServices[serviceName];
                const representative = groupItems[0];
              
              return (
                <div 
                  key={serviceName} 
                  onClick={() => setViewingServiceGroupName(serviceName)}
                  className="bg-white rounded-3xl border border-slate-100 hover:border-slate-300 hover:shadow-md transition-all duration-300 flex flex-col justify-between overflow-hidden shadow-sm cursor-pointer hover:scale-[1.01]"
                >
                  {/* Service Group Header */}
                  <div className="p-5 select-none space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <span className={`px-2 py-0.5 rounded-full font-extrabold text-[9px] uppercase tracking-wider ${
                        representative.category === 'kiloan' 
                          ? 'bg-cyan-50 text-cyan-700' 
                          : (representative.category === 'antar_jemput' || representative.category === 'antar jemput')
                          ? 'bg-purple-50 text-purple-700'
                          : 'bg-pink-50 text-pink-700'
                      }`}>
                        {representative.category === 'antar_jemput' || representative.category === 'antar jemput' ? 'Antar Jemput' : representative.category}
                      </span>
                      <span className="text-[10px] text-slate-400 font-extrabold font-sans uppercase flex items-center gap-1">
                        📦 {groupItems.length} Variasi Jasa
                      </span>
                    </div>

                    <div className="space-y-1">
                      <h4 className="font-extrabold text-slate-800 text-sm flex items-center justify-between gap-2 pr-1">
                        <span>{serviceName}</span>
                        <span className="text-[11px] text-slate-400 shrink-0">
                          ℹ️
                        </span>
                      </h4>
                      <p className="text-[10.5px] text-slate-500 font-medium">
                        Unit: <span className="font-bold text-slate-800">/ {representative.unit}</span> • Klik untuk rincian detail tarif.
                      </p>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>

          {/* Service Detail Pop up Modal */}
          {viewingServiceGroupName && (() => {
            const groupItems = groupedServices[viewingServiceGroupName];
            if (!groupItems || groupItems.length === 0) return null;
            const representative = groupItems[0];
            return (
              <div className="fixed inset-0 z-[100] flex items-center justify-center bg-slate-900/60 backdrop-blur-sm p-3 font-sans text-xs">
                <div className="bg-white rounded-2xl border border-slate-150 shadow-2xl max-w-sm sm:max-w-md w-full overflow-hidden animate-scaleIn">
                  {/* Header */}
                  <div className="p-3 sm:p-4 bg-slate-50 border-b border-slate-150 flex items-center justify-between">
                    <div>
                      <span className={`px-1.5 py-0.5 rounded-full font-extrabold text-[8.5px] uppercase tracking-wider ${
                        representative.category === 'kiloan' 
                          ? 'bg-cyan-50 text-cyan-700' 
                          : (representative.category === 'antar_jemput' || representative.category === 'antar jemput')
                          ? 'bg-purple-50 text-purple-700'
                          : 'bg-pink-50 text-pink-700'
                      }`}>
                        {representative.category === 'antar_jemput' || representative.category === 'antar jemput' ? 'Antar Jemput' : representative.category}
                      </span>
                      <h4 className="font-extrabold text-slate-800 text-xs sm:text-sm mt-0.5">
                        Detail Jasa: {viewingServiceGroupName}
                      </h4>
                    </div>
                    <button
                      onClick={() => setViewingServiceGroupName(null)}
                      className="text-slate-400 hover:text-slate-650 font-black text-xs cursor-pointer bg-slate-100 hover:bg-slate-200 h-6 w-6 rounded-full flex items-center justify-center transition-colors"
                    >
                      ✕
                    </button>
                  </div>

                  {/* Body */}
                  <div className="p-3 sm:p-4 max-h-[50vh] overflow-y-auto space-y-3">
                    <h5 className="text-[8.5px] sm:text-[9.5px] font-black uppercase text-slate-400 tracking-wider">
                      Rincian {representative.category === 'kiloan' ? 'Janji Selesai' : (representative.category === 'antar_jemput' || representative.category === 'antar jemput' ? 'Tarif Antar Jemput' : 'Ukuran Satuan')}:
                    </h5>
                    <div className="space-y-2.5">
                      {groupItems.map(s => (
                        <div key={s.id} className="bg-white p-3 rounded-xl border border-slate-150/80 shadow-2xs space-y-2 flex flex-col justify-between hover:border-sky-320 transition-colors">
                          <div className="flex items-start justify-between gap-2 text-[11px]">
                            <div className="space-y-0.5">
                              <span className="px-1.5 py-0.5 rounded-md font-bold text-[8.5px] sm:text-[9px] uppercase bg-amber-50 text-amber-700 border border-amber-200">
                                {s.promiseName || (s.category === 'kiloan' ? 'Reguler' : (s.category === 'antar_jemput' || s.category === 'antar jemput' ? 'Antar Jemput' : 'Sedang'))}
                              </span>
                              {s.category === 'kiloan' && (
                                <span className="text-[10px] text-slate-505 font-medium flex items-center gap-1 mt-0.5">
                                  ⏱️ {s.promiseDurationText || `${s.estimateHours} jam`}
                                </span>
                              )}
                            </div>
                            <div className="text-right">
                              <span className="text-xs sm:text-sm font-black text-slate-900 block leading-tight">
                                Rp {s.price.toLocaleString('id-ID')}
                              </span>
                              <span className="text-[9px] text-slate-400 font-medium">per {s.unit}</span>
                            </div>
                          </div>

                          {/* Display Workflow Steps */}
                          <div className="bg-slate-50 p-2 rounded-lg border border-slate-100 text-[8.5px] leading-relaxed">
                            <span className="text-slate-400 font-extrabold block uppercase tracking-wider text-[7px] mb-0.5">Alur Kerja (Workflow)</span>
                            <p className="text-emerald-700 font-mono font-bold truncate">
                              {(s.workflowSteps || ['Antri', 'Dicuci', 'Disetrika/Dilipat', 'Dikemas', 'Siap Diambil', 'Selesai']).join(' ➔ ')}
                            </p>
                          </div>

                          {/* Actions bar for detail */}
                          <div className="flex justify-end gap-1 border-t border-slate-50 pt-1.5 mt-1">
                            <button
                              onClick={(e) => {
                                e.stopPropagation();
                                startEditService(s);
                                setViewingServiceGroupName(null);
                              }}
                              className="p-1 px-2 text-slate-500 hover:text-emerald-600 hover:bg-slate-50 rounded-md transition text-[9px] font-bold flex items-center gap-1 cursor-pointer"
                              title="Edit Detail Layanan"
                            >
                              <Edit2 className="w-3 h-3" /> Edit
                            </button>
                            <button
                              onClick={(e) => {
                                e.stopPropagation();
                                setDeleteConfirmService(s);
                                setViewingServiceGroupName(null);
                              }}
                              className="p-1 px-2 text-slate-500 hover:text-red-600 hover:bg-red-50 rounded-md transition text-[9px] font-bold flex items-center gap-1 cursor-pointer"
                              title="Hapus Detail Layanan"
                            >
                              <Trash2 className="w-3 h-3" /> Hapus
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>

                  {/* Footer */}
                  <div className="p-3 bg-slate-50 border-t border-slate-150 flex justify-end">
                    <button
                      type="button"
                      onClick={() => setViewingServiceGroupName(null)}
                      className="px-3 py-1.5 bg-slate-200 hover:bg-slate-300 text-slate-700 rounded-lg font-bold transition text-[11px] cursor-pointer shadow-2xs"
                    >
                      Tutup
                    </button>
                  </div>
                </div>
              </div>
            );
          })()}
            </div>
            )}

            {/* 🌸 CRUD PORTION FOR PARFUMS */}
            {servicesInnerTab === 'perfumes' && (
              <div className="space-y-6 animate-scaleIn font-sans text-xs">
                {/* Header title & add button */}
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-100 pb-4">
                  <div>
                    <h3 className="text-sm font-bold text-slate-900 font-sans">Kelola Katalog Aromaterapi Parfum</h3>
                    <p className="text-[10px] text-slate-400 mt-0.5">Daftar wewangian parfum premium yang dapat dipilih pelanggan saat transaksi.</p>
                  </div>
                  <button
                    onClick={() => {
                      setEditingPerfumeId(null);
                      setPerfumeForm({ name: '', description: '', isActive: true, icon: '🌸' });
                      setShowAddPerfume(true);
                    }}
                    className="flex items-center gap-1.5 px-3.5 py-2 bg-emerald-600 hover:bg-emerald-700 text-white font-extrabold text-xs rounded-xl shadow transition cursor-pointer self-start sm:self-auto"
                  >
                    <Plus className="w-4 h-4" /> Tambah Parfum Baru
                  </button>
                </div>

                {/* Form Add / Edit Parfum */}
                {showAddPerfume && (
                  <form 
                    onSubmit={(e) => {
                      e.preventDefault();
                      if (!perfumeForm.name.trim()) return;
                      const existing = [...perfumes];
                      if (editingPerfumeId) {
                        const updated = existing.map(p => p.id === editingPerfumeId ? { ...p, name: perfumeForm.name, description: perfumeForm.description, isActive: perfumeForm.isActive, icon: perfumeForm.icon || '🌸' } : p);
                        setPerfumes(updated);
                        LaughDryDatabase.savePerfumes(updated);
                        triggerToast("💾 Aroma parfum berhasil diperbarui!");
                      } else {
                        const newPerfume = {
                          id: `perfume_${Date.now()}`,
                          name: perfumeForm.name,
                          description: perfumeForm.description || '-',
                          isActive: perfumeForm.isActive,
                          icon: perfumeForm.icon || '🌸'
                        };
                        const updated = [...existing, newPerfume];
                        setPerfumes(updated);
                        LaughDryDatabase.savePerfumes(updated);
                        triggerToast("💾 Aroma parfum baru berhasil ditambahkan!");
                      }
                      setShowAddPerfume(false);
                      setEditingPerfumeId(null);
                      setPerfumeForm({ name: '', description: '', isActive: true, icon: '🌸' });
                    }} 
                    className="bg-slate-50 p-5 rounded-2xl border border-slate-200 space-y-4 max-w-lg animate-scaleIn text-xs"
                  >
                    <h4 className="font-bold text-slate-800 text-xs uppercase tracking-wider">
                      {editingPerfumeId ? '📝 Edit Detail Aroma' : '🌸 Tambah Aroma Baru'}
                    </h4>
                    
                    <div className="space-y-3">
                      <div>
                        <label className="text-slate-600 block font-semibold mb-1">Nama Aroma / Varian:</label>
                        <input
                          type="text"
                          required
                          value={perfumeForm.name}
                          onChange={(e) => setPerfumeForm({ ...perfumeForm, name: e.target.value })}
                          placeholder="Contoh: Lavender Premium, Sakura Fresh, Baby Powder"
                          className="w-full bg-white border border-slate-200 rounded-lg p-2.5 text-xs text-slate-800 font-semibold focus:border-emerald-600 focus:outline-none"
                        />
                      </div>

                      <div>
                        <label className="text-slate-600 block font-semibold mb-1">Deskripsi Aroma (Opsional):</label>
                        <input
                          type="text"
                          value={perfumeForm.description}
                          onChange={(e) => setPerfumeForm({ ...perfumeForm, description: e.target.value })}
                          placeholder="Aroma manis menenangkan, cocok untuk setrika uap"
                          className="w-full bg-white border border-slate-200 rounded-lg p-2.5 text-xs text-slate-800 focus:border-emerald-600 focus:outline-none"
                        />
                      </div>

                      <div>
                        <label className="text-slate-600 block font-semibold mb-1">Pilih Ikon Unik & Lucu:</label>
                        <div className="flex flex-wrap gap-2 p-3 bg-white border border-slate-150 rounded-xl">
                          {['🌸', '🥥', '🍓', '🪵', '🍋', '🍏', '🍦', '🍵', '🪻', '🍯', '🍫', '💨', '🎋', '🧼', '🌊'].map((iconEmoji) => (
                            <button
                              type="button"
                              key={iconEmoji}
                              onClick={() => setPerfumeForm({ ...perfumeForm, icon: iconEmoji })}
                              className={`w-9 h-9 text-lg rounded-xl flex items-center justify-center border transition-all cursor-pointer ${
                                perfumeForm.icon === iconEmoji
                                  ? 'bg-emerald-50 border-emerald-500 scale-110 shadow-xs font-black'
                                  : 'bg-slate-50 border-slate-150 hover:bg-slate-100 hover:border-slate-250'
                              }`}
                            >
                              {iconEmoji}
                            </button>
                          ))}
                        </div>
                      </div>

                      <div className="flex items-center gap-2 pt-1 font-semibold">
                        <input
                          type="checkbox"
                          id="perfume-status-checkbox"
                          checked={perfumeForm.isActive}
                          onChange={(e) => setPerfumeForm({ ...perfumeForm, isActive: e.target.checked })}
                          className="rounded text-emerald-600 focus:ring-emerald-500 w-4 h-4 cursor-pointer"
                        />
                        <label htmlFor="perfume-status-checkbox" className="text-slate-700 cursor-pointer select-none">
                          Aroma Aktif & Tersedia (Bisa dipilih kasir)
                        </label>
                      </div>
                    </div>

                    <div className="flex items-center gap-2 justify-end pt-2">
                      <button
                        type="button"
                        onClick={() => {
                          setShowAddPerfume(false);
                          setEditingPerfumeId(null);
                          setPerfumeForm({ name: '', description: '', isActive: true, icon: '🌸' });
                        }}
                        className="px-3.5 py-1.5 bg-slate-200 hover:bg-slate-300 text-slate-700 font-bold rounded-lg cursor-pointer"
                      >
                        Batal
                      </button>
                      <button
                        type="submit"
                        className="px-4 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white font-bold rounded-lg cursor-pointer shadow-sm animate-pulse"
                      >
                        {editingPerfumeId ? 'Perbarui' : 'Simpan'}
                      </button>
                    </div>
                  </form>
                )}

                {/* Table / List of Perfumes */}
                <div className="bg-white rounded-xl border border-slate-150 overflow-hidden shadow-sm animate-scaleIn">
                  <div className="overflow-x-auto w-full">
                    <table className="w-full text-left text-xs border-collapse font-sans min-w-[280px]">
                      <thead>
                        <tr className="bg-slate-50 text-slate-600 font-bold border-b border-slate-150 uppercase tracking-wider text-[10px]">
                          <th className="p-3">Nama Varian Aroma</th>
                          <th className="p-3 hidden md:table-cell">Deskripsi / Catatan</th>
                          <th className="p-2 text-center hidden sm:table-cell">Status</th>
                          <th className="p-3 text-right">Aksi</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 font-medium">
                        {perfumes.length === 0 ? (
                          <tr>
                            <td colSpan={4} className="p-8 text-center text-slate-400 font-bold">
                              Belum ada katalog parfum aromaterapi. Klik Tambah Parfum Baru di atas.
                            </td>
                          </tr>
                        ) : (
                          perfumes.map(p => (
                            <tr key={p.id} className="hover:bg-slate-50/50 transition">
                              <td className="p-3 max-w-[150px] sm:max-w-none break-words">
                                <div className="flex flex-col gap-0.5">
                                  <span className="font-extrabold text-slate-800 text-xs flex flex-wrap items-center gap-1.5">
                                    <span>{p.icon || '🌸'} {p.name}</span>
                                    {/* Mobile/Compact Badge for Status */}
                                    <span className={`inline-flex sm:hidden px-1.5 py-0.2 select-none rounded text-[8px] font-bold uppercase ${
                                      p.isActive 
                                        ? 'bg-emerald-50 text-emerald-600 border border-emerald-100/70'
                                        : 'bg-rose-50 text-rose-600 border border-rose-100/70'
                                    }`}>
                                      {p.isActive ? 'Tersedia' : 'Nonaktif'}
                                    </span>
                                  </span>
                                  {/* Mobile-only subtle description display to save vertical and horizontal grid volume */}
                                  {p.description && (
                                    <span className="text-[10px] text-slate-400 font-normal sm:hidden line-clamp-2 leading-relaxed">
                                      {p.description}
                                    </span>
                                  )}
                                </div>
                              </td>
                              <td className="p-3 text-slate-500 font-medium hidden md:table-cell">{p.description || '-'}</td>
                              <td className="p-2 text-center hidden sm:table-cell">
                                <span className={`inline-flex px-2 py-0.5 rounded-full text-[9px] font-bold uppercase ${
                                  p.isActive 
                                    ? 'bg-emerald-50 text-emerald-700 border border-emerald-100'
                                    : 'bg-rose-50 text-rose-700 border border-rose-100'
                                }`}>
                                  {p.isActive ? 'Tersedia' : 'Habis / Nonaktif'}
                                </span>
                              </td>
                              <td className="p-3 text-right whitespace-nowrap">
                              <div className="flex items-center justify-end gap-2">
                                {deleteConfirmPerfumeId === p.id ? (
                                  <div className="flex items-center gap-1.5 bg-rose-50 border border-rose-200 p-1 rounded-lg animate-fade-in">
                                    <span className="text-[10px] text-rose-700 font-bold px-1 select-none">Yakin Hapus?</span>
                                    <button
                                      onClick={() => {
                                        LaughDryDatabase.deletePerfumeById(p.id);
                                        setPerfumes(LaughDryDatabase.getPerfumes());
                                        setDeleteConfirmPerfumeId(null);
                                        triggerToast("💾 Parfum aromaterapi berhasil dihapus!");
                                      }}
                                      className="px-2 py-1 bg-rose-600 hover:bg-rose-700 text-white rounded text-[10px] font-bold cursor-pointer transition-all"
                                    >
                                      Ya
                                    </button>
                                    <button
                                      onClick={() => setDeleteConfirmPerfumeId(null)}
                                      className="px-2 py-1 bg-slate-200 hover:bg-slate-300 text-slate-700 rounded text-[10px] font-bold cursor-pointer transition-all"
                                    >
                                      Batal
                                    </button>
                                  </div>
                                ) : (
                                  <>
                                    <button
                                      onClick={() => {
                                        setEditingPerfumeId(p.id);
                                        setPerfumeForm({ name: p.name, description: p.description || '', isActive: p.isActive !== false, icon: p.icon || '🌸' });
                                        setShowAddPerfume(true);
                                      }}
                                      className="p-1 px-2 border border-slate-250 hover:bg-slate-50 hover:border-slate-400 rounded-lg transition-all text-slate-700 font-bold cursor-pointer hover:shadow-2xs text-[11px]"
                                    >
                                      Edit
                                    </button>
                                    <button
                                      onClick={() => setDeleteConfirmPerfumeId(p.id)}
                                      className="p-1.5 border border-rose-200 hover:bg-rose-50 hover:border-rose-400 rounded-lg text-rose-600 transition-all cursor-pointer hover:shadow-xs"
                                      title="Hapus Parfum"
                                    >
                                      <Trash2 className="w-4 h-4" />
                                    </button>
                                  </>
                                )}
                              </div>
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}
          </div>
        </div>
      )}

      {/* 4. OPERATIONAL EXPENSES (OPEX) ACCORDION */}
      {activeSubTab === 'expenses' && (
        <div className="bg-white rounded-2xl border border-slate-150 shadow-sm overflow-hidden mt-4" id="section-expenses">
          <div className="w-full flex items-center justify-between p-3.5 bg-slate-50 text-left border-b border-slate-150">
            <div className="flex items-center gap-2">
              <span className="text-sm">💸</span>
              <span className="font-extrabold text-slate-800 text-xs uppercase tracking-wider">Pengeluaran Usaha</span>
            </div>
          </div>
          <div className="p-4 space-y-6 animate-fadeIn" id="expense-accounting-panel">
          {/* Excel Import, Export & Restore OPEX Bar - PLACED AT THE VERY TOP */}
          <div className="bg-slate-50 border border-slate-200 p-2.5 rounded-2xl flex flex-wrap items-center justify-between gap-2.5 text-xs font-sans">
            <div className="flex items-center gap-1.5 text-[11px] font-black text-slate-800">
              <span className="shrink-0">📥 Impor & Ekspor OPEX</span>
              <span className="text-[9px] bg-slate-200 text-slate-700 px-1.5 py-0.2 rounded font-mono font-bold">
                {filteredExpenses.length} data
              </span>
            </div>
            
            {/* Action buttons (compact & responsive for mobile/desktop) */}
            <div className="flex items-center gap-1.5 flex-wrap">
              <button
                type="button"
                onClick={handleDownloadExpenseTemplate}
                className="flex items-center gap-1 px-2.5 py-1.5 bg-white border border-amber-300 text-amber-800 font-extrabold rounded-lg hover:bg-amber-50 active:scale-95 transition cursor-pointer text-[10px] sm:text-[10.5px] h-7 shadow-xs"
                title="Unduh Contoh/Template Excel Pengeluaran"
              >
                <Download className="w-3 h-3 text-amber-600 animate-bounce" />
                <span>Template</span>
              </button>

              <label
                htmlFor="excel-opex-import-file-main"
                className="flex items-center gap-1 px-2.5 py-1.5 bg-indigo-600 hover:bg-indigo-700 text-white font-extrabold rounded-lg active:scale-95 transition cursor-pointer text-[10px] sm:text-[10.5px] h-7 shadow-xs shrink-0"
                title="Impor Excel Pengeluaran Sesuai Template"
              >
                <Upload className="w-3 h-3" />
                <span>Import</span>
                <input
                  type="file"
                  id="excel-opex-import-file-main"
                  accept=".xlsx, .xls"
                  onChange={handleImportExpensesExcel}
                  className="hidden"
                />
              </label>

              {/* Ekspor Excel Pengeluaran */}
              <button
                type="button"
                onClick={() => {
                  setReportConfirmAction({
                    type: 'ekspor_opex_excel',
                    title: 'Konfirmasi Ekspor Data Pengeluaran (.xlsx)',
                    description: `Apakah Anda yakin ingin mengekspor ${filteredExpenses.length} catatan pengeluaran operasional periode ${expenseStartDate} s.d ${expenseEndDate} ke spreadsheet Excel (.xlsx) sesuai template?`,
                    badge: 'Spreadsheet Excel (.xlsx)',
                    confirmLabel: 'Ya, Ekspor ke Excel',
                    icon: '📥',
                    action: () => handleExportExpensesExcel()
                  });
                }}
                className="flex items-center gap-1 px-2.5 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white font-extrabold rounded-lg active:scale-95 transition cursor-pointer text-[10px] sm:text-[10.5px] h-7 shadow-xs"
                title="Ekspor Data Pengeluaran ke Excel (.xlsx) Sesuai Template"
                id="btn-export-expenses-excel"
              >
                <FileSpreadsheet className="w-3 h-3" />
                <span>Ekspor Excel</span>
              </button>

              {/* Ekspor PDF Pengeluaran */}
              <button
                type="button"
                onClick={() => {
                  setReportConfirmAction({
                    type: 'ekspor_opex_pdf',
                    title: 'Konfirmasi Ekspor Dokumen Pengeluaran (.pdf)',
                    description: `Apakah Anda yakin ingin mengekspor ${filteredExpenses.length} catatan pengeluaran operasional periode ${expenseStartDate} s.d ${expenseEndDate} ke dokumen PDF resmi?`,
                    badge: 'Dokumen PDF Resmi',
                    confirmLabel: 'Ya, Unduh Dokumen PDF',
                    icon: '📄',
                    action: () => handleExportExpensesPDF()
                  });
                }}
                className="flex items-center gap-1 px-2.5 py-1.5 bg-rose-600 hover:bg-rose-700 text-white font-extrabold rounded-lg active:scale-95 transition cursor-pointer text-[10px] sm:text-[10.5px] h-7 shadow-xs"
                title="Ekspor Data Pengeluaran ke Dokumen Cetak PDF (.pdf)"
                id="btn-export-expenses-pdf"
              >
                <FileText className="w-3 h-3" />
                <span>Ekspor PDF</span>
              </button>

              {/* Restore Button for OPEX with Double Verification */}
              <button
                onClick={() => {
                  if (!canRestoreExpenses) return;
                  requestDoubleVerification({
                    title: 'Verifikasi Keamanan Restore Pengeluaran',
                    description: 'Anda akan mengembalikan database pengeluaran operasional (OPEX) ke kondisi sebelum impor Excel terakhir. Masukkan email dan password untuk verifikasi.',
                    actionButtonText: 'Verifikasi & Restore OPEX',
                    actionButtonVariant: 'danger',
                    onSuccess: () => handleRestoreExpensesBackup()
                  });
                }}
                disabled={!canRestoreExpenses}
                className={`flex items-center gap-1 px-2.5 py-1.5 border rounded-lg transition cursor-pointer text-[10px] sm:text-[10.5px] h-7 shadow-xs active:scale-95 ${
                  canRestoreExpenses 
                  ? 'border-rose-200 bg-rose-50 text-rose-700 hover:bg-rose-100' 
                  : 'border-slate-200 bg-slate-50 text-slate-300 cursor-not-allowed'
                }`}
                id="btn-restore-expenses"
                title={canRestoreExpenses ? "Kembalikan Database Pengeluaran (Restore)" : "Tidak ada berkas backup"}
              >
                <RotateCcw className="w-3 h-3" />
                <span>Restore</span>
              </button>
            </div>
          </div>

          <div className="flex items-center justify-between">
            <h3 className="text-sm font-bold text-slate-900">Pembukuan Pengeluaran Cabang (Operational Expenditure)</h3>
            <button
              onClick={() => {
                setShowAddExpense(true);
              }}
              className="flex items-center gap-1.5 px-3 py-1.5 bg-red-600 hover:bg-red-700 text-white rounded-xl text-xs font-bold transition shadow-sm"
              id="btn-add-expense"
            >
              <Plus className="w-4 h-4" /> Catat Pengeluaran Baru
            </button>
          </div>

          {/* Date Picker Range Filter Bar */}
          <div className="bg-slate-100/50 p-2.5 sm:p-4 border border-slate-200/60 rounded-2xl flex flex-col md:flex-row md:items-center justify-between gap-3 text-xs font-sans">
            <div className="flex items-center gap-2">
              <span className="font-bold text-slate-700 text-[11px] sm:text-xs">Filter Jangka Waktu Pengeluaran:</span>
              <span className="text-[9px] bg-red-50 text-red-700 px-1.5 py-0.5 rounded font-black uppercase">Live Range Bound</span>
            </div>
            
            <div className="flex flex-wrap items-center gap-1.5 sm:gap-3">
              <div className="flex items-center gap-1">
                <span className="text-slate-500 text-[10.5px]">Dari:</span>
                <input
                  type="date"
                  value={expenseStartDate}
                  onChange={(e) => setExpenseStartDate(e.target.value)}
                  className="bg-white border border-slate-205 rounded-lg p-1.5 text-[10.5px] font-semibold focus:outline-none focus:border-red-500 w-[112px] sm:w-auto h-7 sm:h-auto"
                />
              </div>
              <div className="flex items-center gap-1">
                <span className="text-slate-500 text-[10.5px]">Sampai:</span>
                <input
                  type="date"
                  value={expenseEndDate}
                  onChange={(e) => setExpenseEndDate(e.target.value)}
                  className="bg-white border border-slate-205 rounded-lg p-1.5 text-[10.5px] font-semibold focus:outline-none focus:border-red-500 w-[112px] sm:w-auto h-7 sm:h-auto"
                />
              </div>
              {(expenseStartDate !== '2026-05-01' || expenseEndDate !== '2026-05-30') && (
                <button
                  type="button"
                  onClick={() => {
                    setExpenseStartDate('2026-05-01');
                    setExpenseEndDate('2026-05-30');
                  }}
                  className="p-1 px-2 bg-slate-250 hover:bg-slate-300 rounded-lg font-bold transition text-slate-700 hover:text-slate-900 text-[10px] h-7 flex items-center justify-center"
                  title="Reset Filter Tanggal"
                >
                  Reset
                </button>
              )}
            </div>
          </div>

          {/* Form Add Expense Pop up Modal */}
          {showAddExpense && (
            <div className="fixed inset-0 z-[100] flex items-center justify-center bg-slate-900/60 backdrop-blur-sm p-4 font-sans text-xs">
              <form onSubmit={handleAddExpenseSubmit} className="bg-white p-6 rounded-3xl border border-slate-200 shadow-2xl space-y-4 max-w-xl w-full animate-scaleIn">
                <div className="flex items-center justify-between border-b border-slate-100 pb-3">
                  <h4 className="font-bold text-slate-800 text-sm flex items-center gap-1.5">
                    <span>{editingExpenseId ? '✏️ Edit Catatan Pengeluaran Kas Operasional' : '💸 Catat Pengeluaran Kas Operasional'}</span>
                  </h4>
                  <button
                    type="button"
                    onClick={() => {
                      setShowAddExpense(false);
                      setEditingExpenseId(null);
                      setExpenseForm({ description: '', category: 'Detergen/Softener', amount: '', branchId: 'br-1', date: new Date().toISOString().split('T')[0], paymentMethod: 'Cash' });
                    }}
                    className="text-slate-400 hover:text-slate-650 font-black text-xs cursor-pointer bg-slate-100 hover:bg-slate-200 h-8 w-8 rounded-full flex items-center justify-center transition-colors"
                  >
                    ✕
                  </button>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
                  
                  <div className="space-y-1">
                    <label className="text-slate-600 font-semibold block">Deskripsi Pengeluaran:</label>
                    <input
                      type="text"
                      required
                      value={expenseForm.description}
                      onChange={(e) => setExpenseForm({ ...expenseForm, description: e.target.value })}
                      placeholder="Contoh: Beli Token Listrik Utama"
                      className="w-full bg-white border border-slate-200 rounded-lg p-2.5 focus:border-red-650 focus:outline-none"
                      id="expense-desc-input"
                    />
                  </div>

                  <div className="space-y-1">
                    <label className="text-slate-600 font-semibold block">Kategori OPEX:</label>
                    <select
                      value={expenseForm.category}
                      onChange={(e) => setExpenseForm({ ...expenseForm, category: e.target.value as any })}
                      className="w-full bg-white border border-slate-200 rounded-lg p-2.5 focus:border-red-650 focus:outline-none"
                      id="expense-category-input"
                    >
                      <option value="Gaji">Gaji</option>
                      <option value="Listrik">Listrik</option>
                      <option value="Air">Air</option>
                      <option value="Sewa">Sewa</option>
                      <option value="Perlengkapan">Perlengkapan</option>
                      <option value="Detergen/Softener">Detergen/Softener</option>
                      <option value="Transportasi">Transportasi</option>
                      <option value="Maintenance">Maintenance</option>
                      <option value="Gas">Gas</option>
                      <option value="Lainnya">Lainnya</option>
                    </select>
                  </div>

                  <div className="space-y-1">
                    <label className="text-slate-600 font-semibold block">Metode Pengeluaran / Kas:</label>
                    <select
                      value={expenseForm.paymentMethod || 'Cash'}
                      onChange={(e) => setExpenseForm({ ...expenseForm, paymentMethod: e.target.value })}
                      className="w-full bg-white border border-slate-200 rounded-lg p-2.5 focus:border-red-650 focus:outline-none"
                      id="expense-paymentmethod-input"
                    >
                      <option value="Cash">💵 Cash / Tunai</option>
                      <option value="QRIS">📱 QRIS / Non-Tunai</option>
                    </select>
                  </div>

                  <div className="space-y-1">
                    <label className="text-slate-600 font-semibold block">Tanggal Pengeluaran:</label>
                    <input
                      type="date"
                      required
                      value={expenseForm.date}
                      onChange={(e) => setExpenseForm({ ...expenseForm, date: e.target.value })}
                      className="w-full bg-white border border-slate-200 rounded-lg p-2.5 focus:border-red-650 focus:outline-none font-semibold"
                      id="expense-date-input"
                    />
                  </div>

                  <div className="space-y-1">
                    <label className="text-slate-600 font-semibold block">Jumlah Pengeluaran (Rp):</label>
                    <input
                      type="text"
                      required
                      value={expenseForm.amount}
                      onChange={(e) => {
                        const val = e.target.value.replace(/[^0-9.,]/g, '');
                        setExpenseForm({ ...expenseForm, amount: val });
                      }}
                      placeholder="150.000 atau 150000"
                      className="w-full bg-white border border-slate-200 rounded-lg p-2.5 focus:border-red-650 focus:outline-none"
                      id="expense-amount-input"
                    />
                  </div>

                  <div className="space-y-1">
                    <label className="text-slate-600 font-semibold block">Alokasi Cabang:</label>
                    <select
                      value={expenseForm.branchId}
                      onChange={(e) => setExpenseForm({ ...expenseForm, branchId: e.target.value })}
                      className="w-full bg-white border border-slate-200 rounded-lg p-2.5 focus:border-red-650 focus:outline-none"
                      id="expense-branch-input"
                    >
                      {branches.map(b => (
                        <option key={b.id} value={b.id}>{b.name}</option>
                      ))}
                    </select>
                  </div>

                </div>

                <div className="flex justify-end gap-2 text-xs pt-4 border-t border-slate-100">
                  <button
                    type="button"
                    onClick={() => {
                      setShowAddExpense(false);
                      setEditingExpenseId(null);
                      setExpenseForm({ description: '', category: 'Detergen/Softener', amount: '', branchId: 'br-1', date: new Date().toISOString().split('T')[0], paymentMethod: 'Cash' });
                    }}
                    className="px-4 py-2 bg-slate-200 hover:bg-slate-350 text-slate-700 rounded-xl font-bold transition cursor-pointer"
                    id="btn-cancel-expense"
                  >
                    Batal
                  </button>
                  <button
                    type="submit"
                    className="px-4 py-2 bg-red-650 hover:bg-red-700 text-white rounded-xl font-bold transition shadow-sm cursor-pointer"
                    id="btn-submit-expense"
                  >
                    {editingExpenseId ? '✏️ Simpan Perubahan' : 'Rekam Pengeluaran'}
                  </button>
                </div>
              </form>
            </div>
          )}

          {/* List Expenses Table */}
          <div className="bg-white rounded-2xl border border-slate-100 shadow-sm overflow-hidden">
            <div className="p-3.5 bg-slate-50 border-b border-slate-100 flex flex-wrap justify-between items-center gap-2">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="font-bold text-slate-800 text-xs uppercase">Jurnal Pengeluaran</span>
                <span className="text-[10px] text-red-650 font-bold bg-red-50 border border-red-150 px-2 py-0.5 rounded-full">
                  Total Terfilter: Rp {filteredExpenses.reduce((s, e) => s + e.amount, 0).toLocaleString()}
                </span>
              </div>
              <div className="flex items-center gap-1.5 flex-wrap">
                <div className="flex items-center gap-1 bg-white border border-slate-200 rounded-lg px-1.5 py-0.5 mr-1">
                  <span className="text-[9.5px] font-bold text-slate-400 uppercase px-1">Sort by:</span>
                  {[
                    { key: 'date' as const, label: 'Tanggal' },
                    { key: 'amount' as const, label: 'Jumlah' },
                    { key: 'category' as const, label: 'Kategori' }
                  ].map(opt => {
                    const isActive = expenseSortBy === opt.key;
                    return (
                      <button
                        key={opt.key}
                        type="button"
                        onClick={() => handleExpenseSortChange(opt.key)}
                        className={`px-2 py-0.5 rounded text-[10px] font-bold transition cursor-pointer flex items-center gap-0.5 ${
                          isActive
                            ? 'bg-slate-800 text-white'
                            : 'text-slate-600 hover:bg-slate-100'
                        }`}
                      >
                        <span>{opt.label}</span>
                        {isActive && <span className="text-[9px] text-sky-300">{expenseSortDir === 'desc' ? '↓' : '↑'}</span>}
                      </button>
                    );
                  })}
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setReportConfirmAction({
                      type: 'ekspor_opex_excel',
                      title: 'Konfirmasi Ekspor Data Pengeluaran (.xlsx)',
                      description: `Apakah Anda yakin ingin mengekspor ${filteredExpenses.length} catatan pengeluaran operasional periode ${expenseStartDate} s.d ${expenseEndDate} ke spreadsheet Excel (.xlsx) sesuai template?`,
                      badge: 'Spreadsheet Excel (.xlsx)',
                      confirmLabel: 'Ya, Ekspor ke Excel',
                      icon: '📥',
                      action: () => handleExportExpensesExcel()
                    });
                  }}
                  className="px-2 py-1 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-[10px] font-bold transition flex items-center gap-1 cursor-pointer shadow-3xs"
                  title="Ekspor ke Excel (.xlsx) Sesuai Template"
                >
                  <FileSpreadsheet className="w-3 h-3" />
                  <span>Excel</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setReportConfirmAction({
                      type: 'ekspor_opex_pdf',
                      title: 'Konfirmasi Ekspor Dokumen Pengeluaran (.pdf)',
                      description: `Apakah Anda yakin ingin mengekspor ${filteredExpenses.length} catatan pengeluaran operasional periode ${expenseStartDate} s.d ${expenseEndDate} ke dokumen PDF resmi?`,
                      badge: 'Dokumen PDF Resmi',
                      confirmLabel: 'Ya, Unduh Dokumen PDF',
                      icon: '📄',
                      action: () => handleExportExpensesPDF()
                    });
                  }}
                  className="px-2 py-1 bg-rose-600 hover:bg-rose-700 text-white rounded-lg text-[10px] font-bold transition flex items-center gap-1 cursor-pointer shadow-3xs"
                  title="Ekspor ke Dokumen PDF (.pdf)"
                >
                  <FileText className="w-3 h-3" />
                  <span>PDF</span>
                </button>
              </div>
            </div>
            
            <div className="overflow-x-auto">
              <table className="w-full text-left font-sans text-xs">
                <thead>
                  <tr className="bg-slate-100 text-slate-655 border-b border-slate-200">
                    <th className="p-3 cursor-pointer hover:text-slate-900 select-none" onClick={() => handleExpenseSortChange('date')}>
                      Tanggal {expenseSortBy === 'date' ? (expenseSortDir === 'desc' ? '↓' : '↑') : ''}
                    </th>
                    <th className="p-3 cursor-pointer hover:text-slate-900 select-none" onClick={() => handleExpenseSortChange('category')}>
                      Kategori {expenseSortBy === 'category' ? (expenseSortDir === 'desc' ? '↓' : '↑') : ''}
                    </th>
                    <th className="p-3 text-right cursor-pointer hover:text-slate-900 select-none" onClick={() => handleExpenseSortChange('amount')}>
                      Jumlah (OPEX) {expenseSortBy === 'amount' ? (expenseSortDir === 'desc' ? '↓' : '↑') : ''}
                    </th>
                    <th className="p-3">Metode</th>
                    <th className="p-3">Deskripsi</th>
                    <th className="p-3">Oleh</th>
                    <th className="p-3">Cabang</th>
                    <th className="p-3 text-center">Aksi</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-slate-700">
                  {(() => {
                    const perPage = 10;
                    const totalPages = Math.ceil(filteredExpenses.length / perPage) || 1;
                    const safePage = Math.min(expensePage, totalPages);
                    const paginated = filteredExpenses.slice((safePage - 1) * perPage, safePage * perPage);

                    return paginated.map(e => {
                    const branchMock = branches.find(b => b.id === e.branchId);
                    const isEditing = editingExpenseId === e.id;
                    const d = new Date(e.date);
                    const formattedDate = isNaN(d.getTime()) 
                      ? '-' 
                      : `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}/${d.getFullYear()}`;
                    return (
                      <tr key={e.id} className={`hover:bg-slate-50/50 ${isEditing ? 'bg-amber-50/70 border-y border-amber-200/50 animate-pulse' : ''}`}>
                        <td className="p-3 font-mono text-slate-500">{formattedDate}</td>
                        <td className="p-3">
                          <span className="px-2 py-0.5 bg-slate-100 text-slate-700 rounded-lg text-[10px] font-semibold">
                            {e.category}
                          </span>
                        </td>
                        <td className="p-3 text-right font-black text-rose-600">Rp {e.amount.toLocaleString()}</td>
                        <td className="p-3">
                          <span className={`px-2 py-0.5 rounded-lg text-[10.5px] font-bold border ${
                            e.paymentMethod === 'QRIS'
                              ? 'bg-purple-100 text-purple-800 border-purple-200'
                              : 'bg-emerald-100 text-emerald-800 border-emerald-200'
                          }`}>
                            {e.paymentMethod === 'QRIS' ? '📱 QRIS' : '💵 Cash'}
                          </span>
                        </td>
                        <td className="p-3 font-semibold">{e.description}</td>
                        <td className="p-3 text-slate-400">{e.recordedBy || 'Owner'}</td>
                        <td className="p-3 text-slate-500">{branchMock ? branchMock.name : 'Cabang Utama'}</td>
                        <td className="p-3 text-center">
                          <div className="flex items-center justify-center gap-1.5">
                            <button
                              onClick={() => startEditExpense(e)}
                              className="p-1 text-slate-600 hover:text-sky-600 hover:bg-sky-50 rounded-lg transition"
                              title="Edit Pengeluaran"
                            >
                              <Edit2 className="w-3 h-3" />
                            </button>
                            <button
                              onClick={() => setDeleteConfirmExpense(e)}
                              className="p-1 text-slate-600 hover:text-red-650 hover:bg-red-50 rounded-lg transition"
                              title="Hapus Pengeluaran"
                            >
                              <Trash2 className="w-3 h-3" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  });
                })()}
                </tbody>
              </table>
            </div>

            {/* Expenses Pagination Footer */}
            {(() => {
              const perPage = 10;
              const totalPages = Math.ceil(filteredExpenses.length / perPage) || 1;
              const safePage = Math.min(expensePage, totalPages);
              if (totalPages <= 1) return null;
              return (
                <div className="p-3 bg-slate-50 border-t border-slate-100 flex flex-col sm:flex-row items-center justify-between gap-2 text-xs">
                  <span className="text-[10px] text-slate-500 font-bold">
                    Menampilkan <strong className="text-slate-800">{(safePage - 1) * perPage + 1}</strong> - <strong className="text-slate-800">{Math.min(filteredExpenses.length, safePage * perPage)}</strong> dari <strong className="text-slate-800">{filteredExpenses.length}</strong> catatan
                  </span>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => setExpensePage(prev => Math.max(1, prev - 1))}
                      disabled={safePage <= 1}
                      className={`px-2.5 py-1 rounded-lg text-xs font-bold transition ${
                        safePage <= 1
                          ? 'bg-slate-200 text-slate-400 cursor-not-allowed'
                          : 'bg-white hover:bg-slate-100 text-slate-700 border border-slate-250 cursor-pointer'
                      }`}
                    >
                      ◀ Sebelumnya
                    </button>
                    <span className="px-2 font-mono font-bold text-slate-700 text-xs">
                      {safePage} / {totalPages}
                    </span>
                    <button
                      type="button"
                      onClick={() => setExpensePage(prev => Math.min(totalPages, prev + 1))}
                      disabled={safePage >= totalPages}
                      className={`px-2.5 py-1 rounded-lg text-xs font-bold transition ${
                        safePage >= totalPages
                          ? 'bg-slate-200 text-slate-400 cursor-not-allowed'
                          : 'bg-white hover:bg-slate-100 text-slate-700 border border-slate-250 cursor-pointer'
                      }`}
                    >
                      Berikutnya ▶
                    </button>
                  </div>
                </div>
              );
            })()}
          </div>
        </div>
      </div>
    )}

      {/* 4.5. OWNER & STAFF MANAGEMENT MODULE */}
      {activeSubTab === 'owner_mgmt' && (
        <div className="space-y-6 mt-4 animate-fadeIn" id="section-owner-mgmt">
          <div className="bg-gradient-to-r from-slate-900 to-indigo-950 p-6 rounded-2xl border border-slate-800 shadow-xl flex flex-col md:flex-row items-start md:items-center justify-between gap-4">
            <div>
              <div className="flex items-center gap-2">
                <span className="text-xl">👑</span>
                <span className="text-white text-xs font-black uppercase tracking-wider bg-indigo-500/30 px-2 py-0.5 rounded-md">MASTER SYSTEM AREA</span>
              </div>
              <h3 className="text-lg font-black text-white mt-1">Owner & Staff Management</h3>
              <p className="text-xs text-indigo-200 mt-1">
                Kelola kredensial owner, atur dan validasi izin operasional (hak akses) dari staf kasir langsung ke database Firebase live.
              </p>
            </div>
            <div className="flex flex-col sm:flex-row gap-2 self-stretch md:self-auto">
              <button
                type="button"
                disabled={isSyncingFirestore}
                onClick={async () => {
                  if (isSyncingFirestore) return;
                  setIsSyncingFirestore(true);
                  triggerToast("⏳ Sedang menyelaraskan data dengan Cloud Firestore...");
                  try {
                    await LaughDryDatabase.syncFromFirestore();
                    await loadDatabaseState();
                    triggerToast("✅ Sinkronasi database live Firestore berhasil diperbarui!");
                  } catch(e: any) {
                    console.error("Sync Firestore error:", e);
                    triggerToast("❌ Gagal mengunduh sinkronasi dari database.");
                  } finally {
                    setIsSyncingFirestore(false);
                  }
                }}
                className={`px-4 py-2 text-white font-extrabold text-[11px] rounded-xl shadow-lg shadow-indigo-600/20 active:scale-95 transition flex items-center justify-center gap-1.5 cursor-pointer ${
                  isSyncingFirestore ? 'bg-indigo-800 opacity-80 cursor-wait' : 'bg-indigo-600 hover:bg-indigo-500'
                }`}
                title="Tarik data master dan transaksi terbaru langsung dari Cloud Firestore"
              >
                <span className={isSyncingFirestore ? "animate-spin inline-block" : ""}>🔄</span>
                <span>{isSyncingFirestore ? 'Sedang Sinkronisasi...' : 'Sync Live Firestore'}</span>
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            {/* COLUMN 1: Owner Profile Form & Store settings (5 cols) */}
            <div className="lg:col-span-12 xl:col-span-5 space-y-6">
              
              {/* SINKRONISASI MULTI-DEVICE & CLOUD DATABASE */}
              <div className="bg-gradient-to-br from-slate-900 to-indigo-950 rounded-2xl border border-indigo-900/40 p-5 shadow-lg space-y-4 text-white">
                <div className="flex items-center gap-2 border-b border-indigo-900/55 pb-3">
                  <div className="p-2 bg-indigo-500/20 rounded-xl text-indigo-400">
                    <Network className="w-5 h-5" />
                  </div>
                  <div>
                    <h4 className="font-extrabold text-sm text-white tracking-tight">Sinkronisasi Multi-Device</h4>
                    <p className="text-[10px] text-indigo-200">Hubungkan HP karyawan atau monitor TV ke database ini</p>
                  </div>
                </div>

                <div className="space-y-3 text-xs leading-relaxed font-sans">
                  <p className="text-[11px] text-indigo-150">
                    Sistem mendukung penggunaan tanpa batas perangkat (Owner, Kasir, Kurir, Staf). Semua perubahan data langsung tersinkronisasi secara real-time ke cloud Firebase.
                  </p>

                  <div className="p-3.5 bg-indigo-950/50 border border-indigo-900/60 rounded-xl space-y-2">
                    <div className="text-[9px] font-extrabold text-indigo-400 uppercase tracking-wider">Metode Sinkronisasi Utama</div>
                    <div className="text-[11px] text-slate-200 flex items-center justify-between gap-2">
                      <span>Email Owner Pusat:</span>
                      <strong className="text-white select-all bg-indigo-900/30 px-2 py-0.5 rounded border border-indigo-900/40 truncate max-w-[200px]">{auth.currentUser?.email || 'Belum terlogin email Cloud'}</strong>
                    </div>
                    <div className="text-[11px] text-slate-200 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1 mt-1 font-mono">
                      <span>ID Toko (UID Owner):</span>
                      <div className="flex items-center gap-1.5 self-start sm:self-auto bg-slate-900 px-2 py-0.5 rounded border border-indigo-950 text-[10px] text-indigo-300 break-all select-all">
                        <span>{getTenantOwnerUid() || auth.currentUser?.uid || 'default'}</span>
                        <button
                          type="button"
                          onClick={() => {
                            const val = getTenantOwnerUid() || auth.currentUser?.uid || '';
                            if (val) {
                              navigator.clipboard.writeText(val);
                              triggerToast('📋 ID Toko (UID Owner) berhasil disalin!');
                            }
                          }}
                          className="hover:text-white transition cursor-pointer"
                          title="Salin ID Toko"
                        >
                          <Copy className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  </div>

                  <div className="bg-slate-950/40 border border-indigo-950 p-3 rounded-xl space-y-2.5">
                    <div className="text-[10.5px] font-bold text-amber-400 flex items-center gap-1">
                      <span>🔗</span> Status Hubungan Perangkat Ini:
                    </div>

                    {dbSharedId ? (
                      <div className="space-y-2 text-[11px]">
                        <div className="flex items-center gap-1 text-emerald-400 font-extrabold">
                          <span>●</span> TERSAMBUNG KE TOKO PUSAT
                        </div>
                        <div className="text-slate-350 leading-snug break-all bg-slate-950 p-2 rounded border border-slate-900">
                          ID / Target Toko: <strong className="text-white">{dbOwnerEmail || dbSharedId}</strong>
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            localStorage.removeItem('laughdry_shared_database_id');
                            localStorage.removeItem('laughdry_shared_database_email');
                            setDbSharedId('');
                            setDbOwnerEmail('');
                            window.location.reload();
                          }}
                          className="w-full py-1.5 bg-rose-950/60 hover:bg-rose-900/40 text-rose-400 hover:text-rose-300 transition text-[10.5px] font-extrabold rounded-lg flex items-center justify-center gap-1 border border-rose-900/20 cursor-pointer"
                        >
                          <Unlink className="w-3.5 h-3.5" /> Putuskan &amp; Gunakan DB Sendiri
                        </button>
                      </div>
                    ) : (
                      <div className="space-y-2 text-[11px]">
                        <div className="flex items-center gap-1 text-indigo-400 font-extrabold">
                          <span>●</span> BERDIRI SENDIRI (DB PUSAT)
                        </div>
                        <p className="text-[10.5px] text-slate-400 leading-normal">
                          Perangkat ini bertindak sebagai database pusat. Untuk menautkan perangkat lain ke toko pusat, masukkan <strong>ID Toko (UID Owner)</strong> yang disalin dari Owner utama (pastikan akun/UID perangkat ini sudah diotorisasi):
                        </p>

                        <form
                          onSubmit={async (e) => {
                            e.preventDefault();
                            setDashboardMappingError(null);
                            setDashboardMappingSuccess(null);
                            setDashboardMappingLoading(true);
                            const rawVal = dbOwnerEmail.trim();
                            if (!rawVal) {
                              setDashboardMappingError("ID Toko (UID Owner) wajib diisi!");
                              setDashboardMappingLoading(false);
                              return;
                            }

                            if (!rawVal.includes('@')) {
                              localStorage.setItem('laughdry_shared_database_id', rawVal);
                              localStorage.setItem('laughdry_shared_database_email', "ID Toko: " + rawVal);
                              setDbSharedId(rawVal);
                              setDashboardMappingSuccess("Berhasil disambungkan! Memuat ulang...");
                              setDashboardMappingLoading(false);
                              setTimeout(() => window.location.reload(), 1200);
                              return;
                            }

                            const emailVal = rawVal.toLowerCase();
                            const currentEmail = auth.currentUser?.email?.toLowerCase().trim();
                            if (!currentEmail || currentEmail !== emailVal) {
                              setDashboardMappingError("Demi privasi, pencarian email lintas akun dinonaktifkan. Masukkan ID Toko (UID Owner) langsung.");
                              setDashboardMappingLoading(false);
                              return;
                            }

                            try {
                              const ref = doc(db, 'email_mappings', emailVal);
                              const snap = await getDoc(ref);
                              if (snap.exists() && snap.data()?.uid) {
                                const targetUid = snap.data().uid;
                                localStorage.setItem('laughdry_shared_database_id', targetUid);
                                localStorage.setItem('laughdry_shared_database_email', emailVal);
                                setDbSharedId(targetUid);
                                setDashboardMappingSuccess(`Sukses terhubung ke database owner: ${emailVal}! Memuat ulang...`);
                                setTimeout(() => window.location.reload(), 1200);
                              } else {
                                setDashboardMappingError("Mapping email Anda belum ditemukan. Gunakan ID Toko (UID) langsung.");
                              }
                            } catch (err) {
                              setDashboardMappingError("Gagal memeriksa cloud database. Pastikan ID Toko sudah diotorisasi.");
                            } finally {
                              setDashboardMappingLoading(false);
                            }
                          }}
                          className="space-y-2 mt-1"
                        >
                          <input
                            type="text"
                            value={dbOwnerEmail}
                            onChange={(e) => setDbOwnerEmail(e.target.value)}
                            placeholder="Tempel ID Toko (UID Owner)"
                            className="w-full text-xs font-semibold p-2 bg-slate-900 border border-indigo-900/60 rounded-lg outline-none focus:ring-1 focus:ring-indigo-500 text-white placeholder:text-slate-600"
                          />

                          {dashboardMappingError && <div className="text-[10px] text-rose-400">⚠️ {dashboardMappingError}</div>}
                          {dashboardMappingSuccess && <div className="text-[10px] text-emerald-400">✅ {dashboardMappingSuccess}</div>}

                          <button
                            type="submit"
                            disabled={dashboardMappingLoading}
                            className="w-full py-1.5 bg-indigo-600 hover:bg-indigo-550 text-white font-extrabold text-[10px] rounded-lg transition-all flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
                          >
                            {dashboardMappingLoading ? (
                              <span className="w-3 h-3 border border-white/20 border-t-white rounded-full animate-spin"></span>
                            ) : (
                              <>
                                <Link2 className="w-3.5 h-3.5" /> Hubungkan Perangkat Ini
                              </>
                            )}
                          </button>
                        </form>
                      </div>
                    )}
                  </div>

                  {/* Akses Perangkat & Email Owner Terotorisasi */}
                  <div className="bg-slate-950/60 border border-indigo-900/50 p-3.5 rounded-xl space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[10.5px] font-black uppercase tracking-wider text-sky-300">
                        🛡️ Akses Perangkat & Email Owner
                      </span>
                      <button
                        type="button"
                        onClick={loadTenantAccessControls}
                        className="text-[10px] text-indigo-300 hover:text-white underline cursor-pointer"
                      >
                        Refresh
                      </button>
                    </div>
                    <p className="text-[10px] text-slate-400 leading-relaxed">
                      Undang perangkat/email Owner tambahan tanpa hardcode. Hanya UID atau email terverifikasi yang terdaftar di sini yang bisa mengakses database toko secara penuh.
                    </p>

                    {/* Tambah UID Perangkat */}
                    <div className="space-y-1.5">
                      <label className="text-[9.5px] font-bold uppercase text-slate-400 block">Tambah UID Perangkat Owner</label>
                      <div className="flex gap-1.5">
                        <input
                          type="text"
                          value={inviteUidInput}
                          onChange={(e) => setInviteUidInput(e.target.value)}
                          placeholder="UID Firebase perangkat"
                          className="flex-1 min-w-0 text-[11px] p-2 bg-slate-900 border border-indigo-900/60 rounded-lg text-white placeholder:text-slate-600 outline-none"
                        />
                        <input
                          type="text"
                          value={inviteUidLabel}
                          onChange={(e) => setInviteUidLabel(e.target.value)}
                          placeholder="Label (mis: Tablet)"
                          className="w-28 text-[11px] p-2 bg-slate-900 border border-indigo-900/60 rounded-lg text-white placeholder:text-slate-600 outline-none"
                        />
                        <button
                          type="button"
                          disabled={isManagingAccess}
                          onClick={async () => {
                            const ownerUid = getTenantOwnerUid();
                            if (!ownerUid || isOfflineSentinelUid(ownerUid)) {
                              triggerToast('⚠️ Login Cloud Owner diperlukan untuk mengundang perangkat.');
                              return;
                            }
                            setIsManagingAccess(true);
                            try {
                              await addAuthorizedUid(ownerUid, inviteUidInput, inviteUidLabel);
                              setInviteUidInput('');
                              setInviteUidLabel('');
                              await loadTenantAccessControls();
                              triggerToast('✅ UID perangkat berhasil diotorisasi!');
                            } catch (err: any) {
                              triggerToast(`❌ ${err?.message || 'Gagal menambah UID.'}`);
                            } finally {
                              setIsManagingAccess(false);
                            }
                          }}
                          className="px-3 py-2 bg-sky-500 hover:bg-sky-400 text-slate-950 font-black text-[10px] rounded-lg cursor-pointer shrink-0 disabled:opacity-50"
                        >
                          + UID
                        </button>
                      </div>
                      {authorizedUids.length > 0 && (
                        <div className="space-y-1 pt-1">
                          {authorizedUids.map((item) => (
                            <div key={item.id} className="flex items-center justify-between gap-2 bg-slate-900/80 border border-slate-800 px-2.5 py-1.5 rounded-lg text-[10px]">
                              <div className="min-w-0">
                                <div className="font-mono text-indigo-200 truncate">{item.id}</div>
                                {item.label && <div className="text-[9px] text-slate-400 truncate">{item.label}</div>}
                              </div>
                              <button
                                type="button"
                                onClick={async () => {
                                  const ownerUid = getTenantOwnerUid();
                                  if (!ownerUid) return;
                                  await revokeAuthorizedUid(ownerUid, item.id);
                                  await loadTenantAccessControls();
                                  triggerToast('🗑️ Akses UID perangkat dicabut.');
                                }}
                                className="text-rose-400 hover:text-rose-300 font-bold text-[10px] cursor-pointer shrink-0"
                              >
                                Cabut
                              </button>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>

                    {/* Tambah Email Owner Terotorisasi */}
                    <div className="space-y-1.5 pt-2 border-t border-indigo-900/40">
                      <label className="text-[9.5px] font-bold uppercase text-slate-400 block">Tambah Email Owner Terotorisasi</label>
                      <div className="flex gap-1.5">
                        <input
                          type="email"
                          value={inviteEmailInput}
                          onChange={(e) => setInviteEmailInput(e.target.value)}
                          placeholder="email-owner@domain.com"
                          className="flex-1 min-w-0 text-[11px] p-2 bg-slate-900 border border-indigo-900/60 rounded-lg text-white placeholder:text-slate-600 outline-none"
                        />
                        <input
                          type="text"
                          value={inviteEmailLabel}
                          onChange={(e) => setInviteEmailLabel(e.target.value)}
                          placeholder="Label"
                          className="w-24 text-[11px] p-2 bg-slate-900 border border-indigo-900/60 rounded-lg text-white placeholder:text-slate-600 outline-none"
                        />
                        <button
                          type="button"
                          disabled={isManagingAccess}
                          onClick={async () => {
                            const ownerUid = getTenantOwnerUid();
                            if (!ownerUid || isOfflineSentinelUid(ownerUid)) {
                              triggerToast('⚠️ Login Cloud Owner diperlukan untuk menambah email terotorisasi.');
                              return;
                            }
                            setIsManagingAccess(true);
                            try {
                              await addAuthorizedEmail(ownerUid, inviteEmailInput, inviteEmailLabel);
                              setInviteEmailInput('');
                              setInviteEmailLabel('');
                              await loadTenantAccessControls();
                              triggerToast('✅ Email owner terotorisasi berhasil ditambahkan!');
                            } catch (err: any) {
                              triggerToast(`❌ ${err?.message || 'Gagal menambah email.'}`);
                            } finally {
                              setIsManagingAccess(false);
                            }
                          }}
                          className="px-3 py-2 bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-black text-[10px] rounded-lg cursor-pointer shrink-0 disabled:opacity-50"
                        >
                          + Email
                        </button>
                      </div>
                      {authorizedEmails.length > 0 && (
                        <div className="space-y-1 pt-1">
                          {authorizedEmails.map((item) => (
                            <div key={item.id} className="flex items-center justify-between gap-2 bg-slate-900/80 border border-slate-800 px-2.5 py-1.5 rounded-lg text-[10px]">
                              <div className="min-w-0">
                                <div className="text-emerald-200 font-semibold truncate">{item.id}</div>
                                {item.label && <div className="text-[9px] text-slate-400 truncate">{item.label}</div>}
                              </div>
                              <button
                                type="button"
                                onClick={async () => {
                                  const ownerUid = getTenantOwnerUid();
                                  if (!ownerUid) return;
                                  await revokeAuthorizedEmail(ownerUid, item.id);
                                  await loadTenantAccessControls();
                                  triggerToast('🗑️ Akses email dicabut.');
                                }}
                                className="text-rose-400 hover:text-rose-300 font-bold text-[10px] cursor-pointer shrink-0"
                              >
                                Cabut
                              </button>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>

                    {/* Ringkasan Member Staf Kasir Terdaftar di Firestore /members */}
                    {tenantMembers.length > 0 && (
                      <div className="space-y-1.5 pt-2 border-t border-indigo-900/40">
                        <div className="text-[9.5px] font-bold uppercase text-slate-400">Keanggotaan Staf Kasir (/members)</div>
                        <div className="space-y-1 max-h-40 overflow-y-auto">
                          {tenantMembers.map((member) => (
                            <div key={member.authUid} className="flex items-center justify-between gap-2 bg-slate-900/80 border border-slate-800 px-2.5 py-1.5 rounded-lg text-[10px]">
                              <div className="min-w-0">
                                <div className="text-white font-bold truncate">@{member.username}</div>
                                <div className="text-[9px] text-slate-400 font-mono truncate">{member.authUid}</div>
                              </div>
                              <button
                                type="button"
                                onClick={async () => {
                                  const ownerUid = getTenantOwnerUid();
                                  if (!ownerUid) return;
                                  await updateTenantMemberAccess(ownerUid, member, { active: !member.active });
                                  await loadTenantAccessControls();
                                  triggerToast(member.active ? '⛔ Akses member staf dinonaktifkan.' : '✅ Akses member staf diaktifkan.');
                                }}
                                className={`px-2 py-1 rounded font-extrabold text-[9.5px] cursor-pointer shrink-0 ${
                                  member.active
                                    ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/30'
                                    : 'bg-rose-500/20 text-rose-300 border border-rose-500/30'
                                }`}
                              >
                                {member.active ? 'Aktif' : 'Nonaktif'}
                              </button>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              </div>

              {/* OWNER PROFILE */}
              <div className="bg-white rounded-2xl border border-slate-150 shadow-sm overflow-hidden">
                <div className="p-4 bg-slate-50 border-b border-slate-150 flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <span className="text-sm">🔑</span>
                    <h4 className="font-extrabold text-slate-800 text-xs uppercase tracking-wider">Form Kredensial Owner</h4>
                  </div>
                  <span className="text-[10px] font-extrabold text-slate-400 bg-slate-200/50 px-2 py-0.5 rounded-full">usr-1</span>
                </div>

                <form onSubmit={handleSaveOwner} className="p-4 space-y-4">
                  <div className="space-y-1">
                    <label className="text-[10px] font-extrabold text-slate-450 uppercase">Nama Lengkap Owner</label>
                    <input
                      type="text"
                      required
                      value={ownerForm.name}
                      onChange={(e) => setOwnerForm({ ...ownerForm, name: e.target.value })}
                      placeholder="Masukkan nama owner"
                      className="w-full text-xs font-semibold p-2.5 bg-slate-50 border border-slate-200 rounded-xl outline-none focus:ring-2 focus:ring-slate-900 transition"
                    />
                  </div>

                  <div className="space-y-1">
                    <label className="text-[10px] font-extrabold text-slate-450 uppercase">Username Login</label>
                    <input
                      type="text"
                      required
                      value={ownerForm.username}
                      onChange={(e) => setOwnerForm({ ...ownerForm, username: e.target.value.toLowerCase().replace(/\s/g, '') })}
                      placeholder="Masukkan username login"
                      className="w-full text-xs font-semibold p-2.5 bg-slate-50 border border-slate-200 rounded-xl outline-none focus:ring-2 focus:ring-slate-900 transition"
                    />
                  </div>

                  <div className="space-y-1">
                    <label className="text-[10px] font-extrabold text-slate-450 uppercase">E-mail Terdaftar</label>
                    <input
                      type="email"
                      required
                      value={ownerForm.email}
                      onChange={(e) => setOwnerForm({ ...ownerForm, email: e.target.value })}
                      placeholder="Masukkan email terdaftar"
                      className="w-full text-xs font-semibold p-2.5 bg-slate-50 border border-slate-200 rounded-xl outline-none focus:ring-2 focus:ring-slate-900 transition"
                    />
                  </div>

                  <div className="p-2.5 rounded-xl bg-emerald-50 border border-emerald-200 text-[10.5px] text-emerald-800 font-semibold leading-snug">
                    🔒 Keamanan Akun: Password Owner dikelola langsung oleh Firebase Authentication / Google Sign-In dan tidak disimpan di database lokal.
                  </div>

                  <button
                    type="submit"
                    className="w-full py-2.5 mt-2 bg-slate-900 hover:bg-slate-800 text-white font-extrabold text-[11px] rounded-xl shadow-md cursor-pointer transition flex items-center justify-center gap-1.5"
                  >
                    <span>💾 Simpan Profil Owner &amp; Sinkronasi Live</span>
                  </button>
                </form>
              </div>

              {/* STORE PROPERTIES */}
              <div className="bg-white rounded-2xl border border-slate-150 shadow-sm overflow-hidden">
                <div className="p-4 bg-slate-50 border-b border-slate-150 flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <span className="text-sm">📐</span>
                    <h4 className="font-extrabold text-slate-800 text-xs uppercase tracking-wider">Konfigurasi Nilai &amp; Poin Usaha</h4>
                  </div>
                  <span className="text-[10px] font-extrabold text-indigo-650 bg-indigo-50 px-2 py-0.5 rounded-full">Global Settings</span>
                </div>

                <div className="p-4 space-y-4">
                  <div className="grid grid-cols-2 gap-3">
                    <div className="space-y-1">
                      <label className="text-[10px] font-extrabold text-slate-450 uppercase">Multiplier Poin (IDR)</label>
                      <input
                        type="number"
                        min="1"
                        value={settings.pointsMultiplier}
                        onChange={(e) => {
                          const val = Number(e.target.value);
                          const updated = { ...settings, pointsMultiplier: val };
                          setSettings(updated);
                          LaughDryDatabase.saveSettings(updated);
                          LaundryService.saveSettings(updated).catch(err => console.error("Gagal save settings:", err));
                          triggerToast("⚙️ Multiplier Poin diperbarui!");
                        }}
                        className="w-full text-xs font-semibold p-2.5 bg-slate-50 border border-slate-200 rounded-xl outline-none"
                      />
                      <span className="text-[8.5px] text-slate-400 block font-medium leading-tight mt-0.5">Minimal belanja untuk dapat 1 poin.</span>
                    </div>

                    <div className="space-y-1">
                      <label className="text-[10px] font-extrabold text-slate-450 uppercase">Nilai Per 1 Poin (IDR)</label>
                      <input
                        type="number"
                        min="1"
                        value={settings.pointsValue}
                        onChange={(e) => {
                          const val = Number(e.target.value);
                          const updated = { ...settings, pointsValue: val };
                          setSettings(updated);
                          LaughDryDatabase.saveSettings(updated);
                          LaundryService.saveSettings(updated).catch(err => console.error("Gagal save settings:", err));
                          triggerToast("⚙️ Nilai penukaran poin diperbarui!");
                        }}
                        className="w-full text-xs font-semibold p-2.5 bg-slate-50 border border-slate-200 rounded-xl outline-none"
                      />
                      <span className="text-[8.5px] text-slate-400 block font-medium leading-tight mt-0.5">Potongan diskon yang didapat per 1 poin.</span>
                    </div>
                  </div>

                  <div className="space-y-1">
                    <label className="text-[10px] font-extrabold text-slate-450 uppercase">Bluetooth Printer Address MAC</label>
                    <input
                      type="text"
                      value={settings.bluetoothPrinterAddress || ''}
                      onChange={(e) => {
                        const val = e.target.value;
                        const updated = { ...settings, bluetoothPrinterAddress: val };
                        setSettings(updated);
                        LaughDryDatabase.saveSettings(updated);
                        LaundryService.saveSettings(updated).catch(err => console.error("Gagal save settings:", err));
                      }}
                      placeholder="e.g. 00:11:22:33:FF:EE"
                      className="w-full text-xs font-semibold p-2.5 bg-slate-50 border border-slate-200 rounded-xl outline-none"
                    />
                  </div>

                  <div className="space-y-1">
                    <label className="text-[10px] font-extrabold text-slate-450 uppercase">Warna Aksen Sistem (Brand Color)</label>
                    <div className="flex gap-2.5 pt-1">
                      {[
                        { color: '#6366f1', name: 'Indigo' },
                        { color: '#3b82f6', name: 'Biru' },
                        { color: '#10b981', name: 'Emerald' },
                        { color: '#f59e0b', name: 'Amber' },
                        { color: '#8b5cf6', name: 'Ungu' },
                        { color: '#ec4899', name: 'Pink' }
                      ].map((c) => {
                        const isCurrent = settings.accentColor === c.color || (c.name === 'Indigo' && !settings.accentColor);
                        return (
                          <button
                            key={c.color}
                            type="button"
                            onClick={() => {
                              const updated = { ...settings, accentColor: c.color };
                              setSettings(updated);
                              LaughDryDatabase.saveSettings(updated);
                              LaundryService.saveSettings(updated).catch(err => console.error("Gagal save settings:", err));
                              triggerToast(`🎨 Warna Brand diset ke: ${c.name}`);
                            }}
                            className={`w-6 h-6 rounded-full border-2 transition transform active:scale-90 cursor-pointer ${
                              isCurrent ? 'border-slate-900 scale-110 shadow-md' : 'border-transparent'
                            }`}
                            style={{ backgroundColor: c.color }}
                            title={c.name}
                          />
                        );
                      })}
                    </div>
                  </div>
                </div>
              </div>

            </div>

            {/* COLUMN 2: Staff List with granular checkboxes (7 cols) */}
            <div className="lg:col-span-12 xl:col-span-7 space-y-6">
              
              {/* STAFF LIST */}
              <div className="bg-white rounded-2xl border border-slate-150 shadow-sm overflow-hidden">
                <div className="p-4 bg-slate-50 border-b border-slate-150 flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <span className="text-sm">👥</span>
                    <h4 className="font-extrabold text-slate-800 text-xs uppercase tracking-wider">Atur Hak Akses / Izin Karyawan (Kasir)</h4>
                  </div>
                  <span className="text-[10px] font-extrabold text-slate-500 bg-slate-200/50 px-2 py-0.5 rounded-full">
                    {users.filter(u => u.role === 'karyawan').length} Karyawan Aktif
                  </span>
                </div>

                <div className="p-4 divide-y divide-slate-100 max-h-[500px] overflow-y-auto">
                  {users.filter(u => u.role === 'karyawan').length === 0 ? (
                    <div className="text-center py-8">
                      <p className="text-xs text-slate-400 font-bold">Belum ada akun kasir/karyawan terdaftar.</p>
                      <button
                        type="button"
                        onClick={() => setActiveSubTab('cashiers')}
                        className="mt-2 text-indigo-600 hover:text-indigo-700 font-extrabold text-xs"
                      >
                        Tambah Akun Kasir Baru →
                      </button>
                    </div>
                  ) : (
                    users.filter(u => u.role === 'karyawan').map((emp: any) => {
                      const permissions = emp.permissions || [];
                      const branch = branches.find(b => b.id === emp.branchId);

                      return (
                        <div key={emp.id} className="py-4 first:pt-0 last:pb-0 flex flex-col md:flex-row items-start md:items-center justify-between gap-4">
                          {/* Left section: staff details */}
                          <div className="flex items-center gap-3">
                            <img
                              src={`https://api.dicebear.com/7.x/adventurer/svg?seed=${encodeURIComponent(emp.name)}`}
                              alt={emp.name}
                              className="w-10 h-10 rounded-full border border-slate-200 bg-slate-100"
                              referrerPolicy="no-referrer"
                            />
                            <div>
                              <h5 className="font-extrabold text-slate-800 text-xs uppercase tracking-wider">{emp.name}</h5>
                              <p className="text-[10px] text-slate-400 font-mono">@{emp.username} | {emp.email}</p>
                              <span className="inline-block mt-1 text-[8.5px] font-black text-rose-600 bg-rose-50 border border-rose-150 px-1.5 py-0.5 rounded">
                                📍 Penempatan: {branch ? branch.name : 'Cabang Utama'}
                              </span>
                            </div>
                          </div>

                          {/* Right section: checkboxes config */}
                          <div className="bg-slate-50 p-3 rounded-xl border border-slate-150 w-full md:w-auto space-y-2">
                            <div className="text-[8.5px] font-extrabold text-slate-450 uppercase tracking-wider">Daftar Izin &amp; Hak Akses Live (Database)</div>
                            
                            <div className="grid grid-cols-2 gap-x-4 gap-y-1.5">
                              {[
                                { key: 'create_order', label: 'Buat/Proses Order' },
                                { key: 'view_reports', label: 'Lihat Keuangan/Laporan' },
                                { key: 'manage_expenses', label: 'Tulis Pengeluaran' },
                                { key: 'manage_attendance', label: 'Kelola Absensi' },
                                { key: 'manage_deposit', label: 'Kelola Top-Up Deposit' },
                                { key: 'cross_branch', label: 'Akses Lintas Cabang' }
                              ].map(perm => {
                                const hasPerm = permissions.includes(perm.key) || permissions.includes('all');
                                return (
                                  <label key={perm.key} className="flex items-center gap-1.5 cursor-pointer">
                                    <input
                                      type="checkbox"
                                      checked={hasPerm}
                                      onChange={() => handleTogglePermission(emp.id, perm.key)}
                                      className="w-3.5 h-3.5 accent-slate-900 border-slate-300 rounded focus:ring-0 cursor-pointer"
                                    />
                                    <span className="text-[10px] font-bold text-slate-650">{perm.label}</span>
                                  </label>
                                );
                              })}
                            </div>
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>
              </div>

            </div>
          </div>

          {/* FULL WIDTH BOTTOM CARD: PRODUCTION DEPLOY & RESET PURGE */}
          <div className="bg-red-50/50 border border-red-200 rounded-2xl p-6 shadow-xs flex flex-col md:flex-row items-start md:items-center justify-between gap-4">
            <div className="space-y-1">
              <div className="flex items-center gap-1.5">
                <span className="text-sm">🧹</span>
                <h4 className="font-extrabold text-red-800 text-xs uppercase tracking-wider">Persiapan Rilis Produksi &amp; Hapus Data Uji Coba (Sandbox)</h4>
              </div>
              <p className="text-xs text-red-700 leading-relaxed max-w-3xl">
                Menghapus seluruh database transaksi simulasi, list pesanan/order, laporan pengeluaran, daftar pelanggan, serta absensi karyawan. Akun owner, master cabang utama, dan master tarif layanan akan dipertahankan dalam kondisi murni (bersih) agar aplikasi langsung siap digunakan oleh operasional toko sungguhan.
              </p>
            </div>
            <button
              type="button"
              onClick={() => {
                setShowResetDbConfirm(true);
              }}
              className="px-5 py-3 md:py-2.5 bg-red-650 hover:bg-rose-600 text-white font-black text-xs rounded-xl shadow-lg shadow-red-650/25 active:scale-95 transition flex items-center justify-center gap-2 whitespace-nowrap cursor-pointer hover:border hover:border-red-500"
            >
              <span>🧼 Bersihkan LIVE Database &amp; Siapkan Launch</span>
            </button>
          </div>
        </div>
      )}

      {/* 5. SETTINGS, TEMPLATE WA & LOYALTY RULES ACCORDION */}
      {activeSubTab === 'settings' && (
        <div className="bg-white rounded-2xl border border-slate-150 shadow-sm overflow-hidden mt-4 animate-fadeIn" id="section-settings">
          <div className="w-full flex flex-col sm:flex-row items-stretch sm:items-center justify-between p-3.5 bg-slate-50 text-left border-b border-slate-150 gap-2">
            <div className="flex items-center gap-2">
              <span className="text-sm">🔧</span>
              <span className="font-extrabold text-slate-800 text-xs uppercase tracking-wider">Pengaturan & WA Templates Workspace</span>
            </div>

            {/* Inner Sub tabs selection */}
            <div className="flex bg-slate-200/60 p-0.5 rounded-lg border border-slate-250 self-start sm:self-auto gap-0.5">
              <button
                type="button"
                onClick={() => setSettingsInnerTab('general')}
                className={`px-3 py-1.5 text-[10.5px] font-bold rounded-md transition-all cursor-pointer ${
                  settingsInnerTab === 'general'
                    ? 'bg-white text-slate-900 shadow-xs font-black'
                    : 'text-slate-500 hover:text-slate-800'
                }`}
              >
                ⚙️ Pengaturan
              </button>
              <button
                type="button"
                onClick={() => setSettingsInnerTab('receipt')}
                className={`px-3 py-1.5 text-[10.5px] font-bold rounded-md transition-all cursor-pointer ${
                  settingsInnerTab === 'receipt'
                    ? 'bg-white text-slate-900 shadow-xs font-black'
                    : 'text-slate-500 hover:text-slate-800'
                }`}
              >
                🖨️ Element Struk Fisik
              </button>
              <button
                type="button"
                onClick={() => setSettingsInnerTab('wa')}
                className={`px-3 py-1.5 text-[10.5px] font-bold rounded-md transition-all cursor-pointer ${
                  settingsInnerTab === 'wa'
                    ? 'bg-white text-slate-900 shadow-xs font-black'
                    : 'text-slate-500 hover:text-slate-800'
                }`}
              >
                💬 Nota WA
              </button>
              <button
                type="button"
                onClick={() => setSettingsInnerTab('data')}
                className={`px-3 py-1.5 text-[10.5px] font-bold rounded-md transition-all cursor-pointer ${
                  settingsInnerTab === 'data'
                    ? 'bg-white text-slate-900 shadow-xs font-black'
                    : 'text-slate-500 hover:text-slate-800'
                }`}
              >
                🗄️ Pengarsipan & Reset
              </button>
            </div>
          </div>
          <div className="p-4 space-y-6" id="templates-wa-panel">
          
          {/* Integrasi Tracking & Vercel Domain Configuration */}
          {settingsInnerTab === 'general' && (
          <div className="bg-white p-5 rounded-2xl border border-slate-100 shadow-sm space-y-4 font-sans text-xs animate-scaleIn">
            <h4 className="font-bold text-slate-800 text-sm flex items-center gap-2">
              <Globe className="w-4 h-4 text-sky-500" />
              Integrasi Web Tracking (Vercel & WhatsApp CRM)
            </h4>
            
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
              <div className="space-y-1 md:col-span-2">
                <label className="text-slate-600 block font-semibold">Domain Web Vercel (Tracking URL Base):</label>
                <div className="relative">
                  <span className="absolute left-3 top-3 text-slate-400 font-mono text-xs select-none">URL:</span>
                  <input
                    type="text"
                    value={settings.vercelTrackingUrl || ''}
                    onChange={(e) => handleSettingsChange('vercelTrackingUrl', e.target.value)}
                    placeholder="https://laughdry.vercel.app"
                    className="w-full bg-slate-50 border border-slate-200 rounded-lg p-2.5 pl-12 focus:bg-white focus:outline-none focus:border-sky-500 font-mono"
                    id="vercel-tracking-url-input"
                  />
                </div>
              </div>
            </div>
          </div>
          )}

          {/* Pengaturan Tema Warna Identitas Brand (Custom Accent Color) */}
          {settingsInnerTab === 'general' && (
          <div className="bg-white p-6 rounded-2xl border border-slate-150 shadow-sm space-y-6 font-sans text-xs animate-scaleIn" id="accent-color-branding-panel">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between border-b border-slate-100 pb-3.5 gap-2">
              <div>
                <h4 className="font-extrabold text-slate-800 text-sm flex items-center gap-2">
                  <span className="text-base">🎨</span>
                  Kustomisasi Tema & Warna Identitas Brand (Real-time Firestore)
                </h4>
                <p className="text-[10.5px] text-slate-450 mt-1 font-semibold">
                  Tentukan warna aksen utama yang akan diaplikasikan di seluruh tombol, lencana (badge), border, dan link navigasi di seluruh aplikasi.
                </p>
              </div>

              {/* Real-time Status Sync Badge */}
              <div className="flex items-center shrink-0">
                {settingsSaveStatus === 'saving' && (
                  <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-amber-50 text-amber-700 font-extrabold text-[10px] uppercase border border-amber-200 shadow-xs animate-pulse">
                    <span className="w-1.5 h-1.5 rounded-full bg-amber-500"></span>
                    Menyimpan ke Firestore...
                  </span>
                )}
                {settingsSaveStatus === 'saved' && (
                  <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-emerald-50 text-emerald-700 font-extrabold text-[10px] uppercase border border-emerald-200 shadow-xs">
                    <span className="w-1.5 h-1.5 rounded-full bg-emerald-500"></span>
                    ✓ Tersimpan di Firestore
                  </span>
                )}
                {settingsSaveStatus === 'error' && (
                  <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-red-50 text-red-700 font-extrabold text-[10px] uppercase border border-red-200 shadow-xs animate-pulse">
                    <span className="w-1.5 h-1.5 rounded-full bg-red-500"></span>
                    ⚠ Gagal Sinkronisasi
                  </span>
                )}
              </div>
            </div>

            {/* Interactive Preview Mockup Box */}
            <div className="grid grid-cols-1 md:grid-cols-12 gap-6">
              <div className="md:col-span-5 bg-slate-50/60 rounded-2xl p-4 border border-slate-100 flex flex-col justify-between space-y-4">
                <span className="text-[10px] font-extrabold text-slate-400 uppercase tracking-widest block">Live Visual Preview</span>
                
                <div className="space-y-3">
                  {/* Button Demo */}
                  <div className="flex items-center justify-between gap-2 p-1 bg-white rounded-xl shadow-xs border border-slate-100">
                    <span className="text-[10px] font-bold text-slate-600 pl-2">Tombol Aksi</span>
                    <button 
                      type="button"
                      className="px-3 py-1.5 rounded-lg text-[10.5px] font-black text-white hover:opacity-90 shadow-xs cursor-default shrink-0"
                      style={{ backgroundColor: settings.accentColor || '#3b82f6' }}
                    >
                      Tombol Utama
                    </button>
                  </div>

                  {/* Badge & Text Demo */}
                  <div className="flex items-center justify-between gap-2 p-1.5 bg-white rounded-xl shadow-xs border border-slate-100 pl-2 pr-2 py-2">
                    <span className="text-[10px] font-bold text-slate-600">Status & Tag</span>
                    <span 
                      className="px-2.5 py-0.5 rounded-full text-[10px] font-extrabold border uppercase tracking-wider"
                      style={{ 
                        backgroundColor: (settings.accentColor || '#3b82f6') + '15',
                        borderColor: settings.accentColor || '#3b82f6',
                        color: settings.accentColor || '#3b82f6' 
                      }}
                    >
                      Selesai
                    </span>
                  </div>

                  {/* Border Input Focus Demo */}
                  <div className="flex items-center justify-between gap-2 p-1.5 bg-white rounded-xl shadow-xs border pl-2" style={{ borderColor: settings.accentColor || '#3b82f6' }}>
                    <span className="text-[10px] font-bold text-slate-650">Border / Focus</span>
                    <span className="text-[9.5px] text-slate-400 font-medium pr-1.5">Focus Highlight</span>
                  </div>
                </div>

                <div className="text-[9.5px] text-slate-400 leading-normal font-semibold">
                  Semua tombol transaksi, border input, status order, dan lencana di konsol Owner + Kasir otomatis berubah warna secara instan.
                </div>
              </div>

              {/* Selector Panels */}
              <div className="md:col-span-7 space-y-4">
                <div className="space-y-2">
                  <label className="text-slate-650 block font-extrabold uppercase text-[10px] tracking-wider">Pilih Palet Warna Populer:</label>
                  <div className="grid grid-cols-2 md:grid-cols-3 gap-2">
                    {[
                      { name: 'Sky Sparkle (Def)', value: '#3b82f6' },
                      { name: 'Fresh Teal/Mint', value: '#10b981' },
                      { name: 'Aroma Lavender', value: '#8b5cf6' },
                      { name: 'Sunset Orange', value: '#f97316' },
                      { name: 'Elegant Clean Slate', value: '#1e293b' },
                      { name: 'Rose Petal', value: '#f43f5e' },
                    ].map((color) => (
                      <button
                        key={color.value}
                        type="button"
                        onClick={() => handleSettingsChange('accentColor', color.value)}
                        className={`flex items-center gap-2 p-2.5 rounded-xl border font-bold transition-all text-left cursor-pointer hover:border-slate-300 ${
                          (settings.accentColor || '#3b82f6') === color.value
                            ? 'bg-slate-900 border-slate-900 text-white shadow-sm font-black'
                            : 'bg-slate-50 border-slate-200 hover:bg-slate-100 text-slate-700'
                        }`}
                      >
                        <span className="w-3.5 h-3.5 rounded-full border border-white/20 shrink-0 shadow-xs" style={{ backgroundColor: color.value }}></span>
                        <span className="truncate text-[10.5px]">{color.name}</span>
                      </button>
                    ))}
                  </div>
                </div>

                <div className="space-y-1.5 pt-2">
                  <label className="text-slate-650 block font-extrabold uppercase text-[10px] tracking-wider">Kustomisasi Nilai Hex Warna & Color Picker:</label>
                  <div className="flex gap-2 max-w-sm">
                    <div className="relative flex-1">
                      <span className="absolute left-3 top-2.5 text-slate-400 font-bold select-none text-xs">Hex:</span>
                      <input
                        type="text"
                        maxLength={7}
                        value={settings.accentColor || '#3b82f6'}
                        onChange={(e) => {
                          let val = e.target.value;
                          if (val && !val.startsWith('#')) val = '#' + val;
                          handleSettingsChange('accentColor', val);
                        }}
                        className="w-full bg-slate-50 border border-slate-200 rounded-xl p-2.5 pl-10 focus:bg-white focus:outline-none focus:border-slate-500 font-mono text-xs font-bold"
                      />
                    </div>
                    <input
                      type="color"
                      value={settings.accentColor || '#3b82f6'}
                      onChange={(e) => handleSettingsChange('accentColor', e.target.value)}
                      className="w-12 h-10 p-1 border border-slate-200 rounded-xl cursor-pointer bg-white shrink-0 shadow-xs"
                    />
                  </div>
                </div>

                {/* Direct save trigger reassurance */}
                <div className="pt-3 border-t border-slate-100 flex items-center justify-between gap-2.5">
                  <span className="text-[10px] font-semibold text-slate-450">
                    Setiap perubahan langsung diperbarui ke Firestore & disinkronkan ke seluruh klien aktif.
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      handleSettingsChange('accentColor', settings.accentColor || '#3b82f6');
                      triggerToast("🎉 Sukses mendaftarkan identitas warna ke database Firestore!");
                    }}
                    className="px-4 py-2 rounded-xl text-white font-black text-[10.5px] uppercase shadow-md transition transform hover:-translate-y-0.5 active:translate-y-0 inline-flex items-center gap-1 min-h-[36px] cursor-pointer shrink-0"
                    style={{ backgroundColor: settings.accentColor || '#3b82f6' }}
                  >
                    <span>💾 Simpan Paksa</span>
                  </button>
                </div>

              </div>
            </div>
          </div>
          )}

          {/* Teks Header & Footer, Pesan Iklan Struk */}
          {settingsInnerTab === 'general' && (
          <div className="bg-white p-5 rounded-2xl border border-slate-100 shadow-sm space-y-4 font-sans text-xs animate-scaleIn">
            <h4 className="font-bold text-slate-800 text-sm flex items-center gap-2">
              <FileText className="w-4 h-4 text-sky-500" />
              Teks Header, Footer & Catatan Promo Struk
            </h4>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="space-y-1">
                <label className="text-slate-600 block font-semibold">Teks Header Kustom (Header Nota):</label>
                <input
                  type="text"
                  value={settings.customReceiptHeader || ''}
                  onChange={(e) => handleSettingsChange('customReceiptHeader', e.target.value)}
                  placeholder="KOSONG (Menggunakan Nama Toko Default)"
                  className="w-full bg-slate-50 border border-slate-200 rounded-lg p-2.5 focus:bg-white focus:outline-none focus:border-sky-500 text-xs font-semibold"
                />
                <p className="text-[10px] text-slate-400 font-medium">Judul utama di atas struk cetak. Kosongkan untuk memakai nama cabang.</p>
              </div>

              <div className="space-y-1">
                <label className="text-slate-600 block font-semibold">Teks Footer Kustom (Catatan Kaki S&K):</label>
                <input
                  type="text"
                  value={settings.customReceiptFooter || ''}
                  onChange={(e) => handleSettingsChange('customReceiptFooter', e.target.value)}
                  placeholder="KOSONG (Menggunakan Syarat & Ketentuan Default)"
                  className="w-full bg-slate-50 border border-slate-200 rounded-lg p-2.5 focus:bg-white focus:outline-none focus:border-sky-500 text-xs font-semibold"
                />
                <p className="text-[10px] text-slate-400 font-medium">Pesan penutup ketentuan S&K di akhir struk nota.</p>
              </div>

              <div className="space-y-1 col-span-1 md:col-span-2">
                <label className="text-slate-600 block font-semibold">Pesan Iklan Promosi Footer:</label>
                <input
                  type="text"
                  value={settings.customReceiptPromo || ''}
                  onChange={(e) => handleSettingsChange('customReceiptPromo', e.target.value)}
                  placeholder="KOSONG (Tanpa pesan promosi)"
                  className="w-full bg-slate-50 border border-slate-200 rounded-xl p-2.5 focus:outline-none focus:border-sky-500 text-xs font-semibold"
                />
                <p className="text-[10px] text-slate-400 font-medium">Pesan iklan promosi kustom (cth: "DISKON 15% MEMBER BARU!") di bawah S&K.</p>
              </div>
            </div>
          </div>
          )}

          {/* INFORMASI KONTAK BRANCH & LOGO UTAMA */}
          {settingsInnerTab === 'general' && (
          <div className="bg-white p-5 rounded-2xl border border-slate-100 shadow-sm space-y-4 font-sans text-xs animate-scaleIn" id="branch-info-logo-panel">
            <h4 className="font-bold text-slate-800 text-sm flex items-center gap-2">
              <Phone className="w-4 h-4 text-sky-500" />
              Informasi Kontak Branch & Logo Toko Utama
            </h4>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="space-y-1">
                <label className="text-slate-600 block font-semibold">Nomor Telp/HP Branch (Outlet):</label>
                <input
                  type="text"
                  value={settings.branchPhone || ''}
                  onChange={(e) => handleSettingsChange('branchPhone', e.target.value)}
                  placeholder="Contoh: 0812-3456-7890"
                  className="w-full bg-slate-50 border border-slate-200 rounded-lg p-2.5 focus:bg-white focus:outline-none focus:border-sky-500 text-xs font-semibold"
                />
                <p className="text-[10px] text-slate-400 font-medium">Nomor telp branch yang akan tertulis di struk print POS.</p>
              </div>

              <div className="space-y-1">
                <label className="text-slate-600 block font-semibold">Status Munculkan Telp di Struk:</label>
                <div className="flex items-center gap-2 mt-2">
                  <input
                    type="checkbox"
                    checked={settings.showBranchPhone !== false}
                    onChange={(e) => handleSettingsChange('showBranchPhone', e.target.checked)}
                    className="w-4 h-4 text-sky-500"
                    id="chk-show-branch-phone"
                  />
                  <label htmlFor="chk-show-branch-phone" className="text-slate-700 font-bold cursor-pointer">
                    Tampilkan Nomor HP Branch di Struk POS
                  </label>
                </div>
              </div>

              <div className="space-y-1 col-span-1 md:col-span-2 border-t border-slate-100 pt-3">
                <label className="text-slate-600 block font-semibold">Logo Utama LaughDry:</label>
                <div className="flex items-center gap-3 mt-2">
                  {settings.logoUrl ? (
                    <div className="relative group shrink-0">
                      <CloudImage
                        src={settings.logoUrl}
                        alt="Logo Utama"
                        className="w-16 h-16 rounded-xl border border-slate-250 object-contain bg-white"
                      />
                      <button
                        type="button"
                        onClick={() => handleSettingsChange('logoUrl', '')}
                        className="absolute -top-1.5 -right-1.5 bg-rose-600 hover:bg-rose-700 text-white font-bold p-0.5 rounded-full text-[8px] h-4 w-4 flex items-center justify-center cursor-pointer shadow"
                        title="Hapus logo utama"
                      >
                        ✕
                      </button>
                    </div>
                  ) : (
                    <div className="w-16 h-16 border-2 border-dashed border-slate-200 rounded-xl flex items-center justify-center text-slate-350 shrink-0">
                      <span className="text-xl">📷</span>
                    </div>
                  )}

                  <label className="flex-1 max-w-xs">
                    <span className="p-2.5 px-4 bg-sky-500 hover:bg-sky-600 hover:shadow text-xs font-extrabold text-white rounded-xl cursor-pointer transition flex items-center justify-center gap-1.5">
                      {mediaUploadingField === 'logoUrl' ? '⏳ Mengompres & Mengunggah...' : '📂 Ganti Logo Utama...'}
                    </span>
                    <input
                      type="file"
                      accept="image/*"
                      disabled={mediaUploadingField === 'logoUrl'}
                      onChange={async (e) => {
                        const file = e.target.files?.[0];
                        e.target.value = '';
                        if (file) {
                          await handleBrandMediaUpload('logo', 'logoUrl', file);
                        }
                      }}
                      className="hidden"
                    />
                  </label>
                </div>
                <p className="text-[10px] text-slate-400 font-medium">Logo utama sistem kasir (juga digunakan sebagai header utama jika logo header struk kosong).</p>
              </div>
            </div>
          </div>
          )}

          {/* QRIS INTEGRATION & ID MERCHANT */}
          {settingsInnerTab === 'general' && (
          <div className="bg-white p-5 rounded-2xl border border-slate-100 shadow-sm space-y-4 font-sans text-xs animate-scaleIn">
            <div className="flex items-center gap-2">
              <QrCode className="w-5 h-5 text-sky-500 shrink-0" />
              <div>
                <b className="font-extrabold text-slate-800 text-sm uppercase tracking-wider block">📲 QRIS INTEGRASI & ID MERCHANT</b>
              </div>
            </div>

            <div className="bg-sky-50/50 p-4 rounded-2xl border border-sky-150 space-y-4 font-sans">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="space-y-1">
                  <label className="text-slate-600 block font-bold text-[10px] uppercase">Format Tipe Pembayaran QRIS:</label>
                  <select
                    value={settings.qrisType || 'none'}
                    onChange={(e) => handleSettingsChange('qrisType', e.target.value as any)}
                    className="w-full bg-white border border-slate-200 rounded-xl p-2.5 focus:outline-none focus:border-sky-500 text-xs font-bold text-slate-700 pointer-events-auto"
                  >
                    <option value="none">Sembunyikan QRIS (None)</option>
                    <option value="static">QRIS Statis (Gambar QR Merchant Resmi)</option>
                  </select>
                </div>

                <div className="space-y-1">
                  <label className="text-slate-600 block font-bold text-[10px] uppercase">Merchant ID Pembayaran (NMID / API ID):</label>
                  <input
                    type="text"
                    value={settings.qrisMerchantId || ''}
                    onChange={(e) => handleSettingsChange('qrisMerchantId', e.target.value)}
                    placeholder="Contoh: ID1020304050607"
                    className="w-full bg-white border border-slate-200 rounded-xl p-2.5 focus:outline-none focus:border-sky-500 text-xs text-slate-800 font-mono"
                  />
                </div>
              </div>

              {settings.qrisType === 'static' && (
                <div className="space-y-2 bg-white p-3 rounded-xl border border-slate-150 animate-scaleIn">
                  <span className="text-[10px] font-bold text-slate-600 block mb-1">🖼️ Link Foto QR Code QRIS Statis Usaha (Opsional):</span>
                  <div className="flex items-center gap-3">
                    {settings.qrisStaticQrUrl ? (
                      <div className="relative group shrink-0">
                        <CloudImage 
                          src={settings.qrisStaticQrUrl} 
                          alt="QRIS Static QR" 
                          className="w-12 h-12 rounded-lg border border-slate-250 object-contain bg-white"
                        />
                        <button
                          type="button"
                          onClick={() => handleSettingsChange('qrisStaticQrUrl', '')}
                          className="absolute -top-1.5 -right-1.5 bg-rose-600 hover:bg-rose-700 text-white font-bold p-0.5 rounded-full text-[8px] h-4 w-4 flex items-center justify-center cursor-pointer shadow"
                          title="Hapus gambar QRIS"
                        >
                          ✕
                        </button>
                      </div>
                    ) : (
                      <div className="w-12 h-12 border border-dashed border-slate-300 rounded-lg flex items-center justify-center text-slate-350 bg-slate-50 shrink-0">
                        <span>📱</span>
                      </div>
                    )}

                    <label className="flex-1">
                      <span className="p-2 px-3 bg-sky-500 hover:bg-sky-600 hover:shadow text-[10.5px] font-extrabold text-white rounded-xl cursor-pointer transition flex items-center justify-center gap-1 w-fit">
                        {mediaUploadingField === 'qrisStaticQrUrl' ? '⏳ Mengunggah QRIS...' : '📂 Unggah Foto QRIS...'}
                      </span>
                      <input
                        type="file"
                        accept="image/*"
                        disabled={mediaUploadingField === 'qrisStaticQrUrl'}
                        onChange={async (e) => {
                          const file = e.target.files?.[0];
                          e.target.value = '';
                          if (file) {
                            await handleBrandMediaUpload('qris_static', 'qrisStaticQrUrl', file);
                          }
                        }}
                        className="hidden"
                      />
                    </label>
                  </div>
                  <p className="text-[8.5px] text-slate-400">Unggah foto QRIS resmi outlet Anda. Kasir dapat langsung mengonfirmasi pembayaran QRIS tanpa kode referensi atau persetujuan Owner.</p>
                </div>
              )}

              {/* Konfigurasi Operasional Keuangan, Loyalti & Zona Waktu (Fase 1) */}
              <div className="pt-3 border-t border-sky-200/70 grid grid-cols-1 md:grid-cols-3 gap-3">
                <div className="space-y-1">
                  <label className="text-slate-600 block font-bold text-[10px] uppercase">Zona Waktu Outlet:</label>
                  <select
                    value={settings.timezone || 'Asia/Jakarta'}
                    onChange={(e) => handleSettingsChange('timezone', e.target.value)}
                    className="w-full bg-white border border-slate-200 rounded-xl p-2 text-xs font-bold text-slate-700"
                  >
                    <option value="Asia/Jakarta">WIB (Asia/Jakarta)</option>
                    <option value="Asia/Makassar">WITA (Asia/Makassar)</option>
                    <option value="Asia/Jayapura">WIT (Asia/Jayapura)</option>
                  </select>
                </div>
                <div className="space-y-1">
                  <label className="text-slate-600 block font-bold text-[10px] uppercase">Min. Berat Kiloan (kg):</label>
                  <input
                    type="number"
                    min={1}
                    max={20}
                    step={0.5}
                    value={settings.minKiloanBillingKg ?? 3}
                    onChange={(e) => handleSettingsChange('minKiloanBillingKg', Math.max(1, Number(e.target.value) || 3))}
                    className="w-full bg-white border border-slate-200 rounded-xl p-2 text-xs font-mono font-bold text-slate-800"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-slate-600 block font-bold text-[10px] uppercase">Diskon Bawa Tas Sendiri (%):</label>
                  <input
                    type="number"
                    min={0}
                    max={50}
                    step={1}
                    value={settings.carrierBagDiscountPercent ?? 5}
                    onChange={(e) => handleSettingsChange('carrierBagDiscountPercent', Math.min(50, Math.max(0, Math.round(Number(e.target.value) || 0))))}
                    className="w-full bg-white border border-slate-200 rounded-xl p-2 text-xs font-mono font-bold text-slate-800"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-slate-600 block font-bold text-[10px] uppercase">Stamp untuk Gratis Cuci:</label>
                  <input
                    type="number"
                    min={1}
                    max={100}
                    step={1}
                    value={settings.loyaltyStampsPerFreeWash ?? 10}
                    onChange={(e) => handleSettingsChange('loyaltyStampsPerFreeWash', Math.max(1, Math.round(Number(e.target.value) || 10)))}
                    className="w-full bg-white border border-slate-200 rounded-xl p-2 text-xs font-mono font-bold text-slate-800"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-slate-600 block font-bold text-[10px] uppercase">Gratis Kiloan / Redeem (kg):</label>
                  <input
                    type="number"
                    min={1}
                    max={20}
                    step={0.5}
                    value={settings.loyaltyFreeKg ?? 3}
                    onChange={(e) => handleSettingsChange('loyaltyFreeKg', Math.max(1, Number(e.target.value) || 3))}
                    className="w-full bg-white border border-slate-200 rounded-xl p-2 text-xs font-mono font-bold text-slate-800"
                  />
                </div>
              </div>
            </div>

            <div className="flex justify-end pt-2">
              <button
                type="button"
                onClick={() => {
                  LaughDryDatabase.saveSettings(settings);
                  triggerToast("💾 Semua pengaturan umum berhasil disimpan!");
                }}
                className="px-5 py-2.5 bg-slate-900 hover:bg-slate-800 text-teal-400 border border-slate-850 font-black text-xs rounded-xl shadow-lg transition flex items-center gap-1.5 cursor-pointer"
              >
                <span>💾 SIMPAN PENGATURAN</span>
              </button>
            </div>
          </div>
          )}

          {/* Kustomisasi Struk Nota Fisik / Thermal */}
          {settingsInnerTab === 'receipt' && (
          <div className="bg-white p-5 rounded-2xl border border-slate-100 shadow-sm space-y-4 font-sans text-xs animate-scaleIn">
            <h4 className="font-bold text-slate-800 text-sm flex items-center gap-2">
              <FileText className="w-4 h-4 text-rose-500 animate-pulse" />
              Kustomisasi Layout Struk Fisik / Thermal
            </h4>

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
              {/* Left Column: Form Controls & Element Row Options */}
              <div className="lg:col-span-7 xl:col-span-8 space-y-5">
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">

                  {/* UKURAN KERTAS PRINTER THERMAL */}
                  <div className="space-y-2 bg-indigo-50/45 p-3.5 border border-indigo-200 rounded-2xl col-span-1 md:col-span-2 shadow-xs">
                    <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1">
                      <span className="text-indigo-900 font-black text-[11px] uppercase tracking-wider">
                        📏 Ukuran Kertas Struk Thermal
                      </span>
                      <span className="text-[9.5px] font-bold text-indigo-700">
                        Disinkronkan otomatis ke POS kasir & printer fisik
                      </span>
                    </div>
                    <div className="grid grid-cols-2 gap-2.5">
                      {([
                        { id: 58 as const, title: '58 mm (Standard)', desc: '32 karakter • garis 30 strip (1 lapis)' },
                        { id: 80 as const, title: '80 mm (Lebar)', desc: '48 karakter • garis 46 strip (1 lapis)' },
                      ]).map((opt) => {
                        const isSelected = resolvePaperSize(settings.paperSize) === opt.id;
                        return (
                          <button
                            key={opt.id}
                            type="button"
                            onClick={() => handleSettingsChange('paperSize', opt.id)}
                            className={`p-2.5 rounded-xl border text-left transition cursor-pointer ${
                              isSelected
                                ? 'bg-indigo-600 text-white border-indigo-700 shadow-sm'
                                : 'bg-white text-slate-700 border-slate-200 hover:border-indigo-300'
                            }`}
                          >
                            <div className="text-[11px] font-black">{opt.title}</div>
                            <div className={`text-[9px] font-semibold mt-0.5 ${isSelected ? 'text-indigo-100' : 'text-slate-400'}`}>
                              {opt.desc}
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* UPLOADER LOGO HEADER */}
                  <div className="space-y-1 bg-sky-50/35 p-3.5 border border-dashed border-sky-300 rounded-2xl col-span-1 md:col-span-2 shadow-xs">
                    <label className="text-sky-850 block font-black text-[11px] uppercase tracking-wider flex items-center justify-between gap-1.5">
                      <span>🖼️ Logo Header Cetak Fisik:</span>
                      <label className="inline-flex items-center gap-1.5 cursor-pointer select-none">
                        <input
                          type="checkbox"
                          checked={!!settings.showHeaderLogoInReceipt}
                          onChange={(e) => handleSettingsChange('showHeaderLogoInReceipt', e.target.checked)}
                          className="rounded text-sky-600 focus:ring-sky-500 w-3.5 h-3.5 cursor-pointer ml-auto"
                        />
                        <span className="text-[10px] text-sky-800 font-bold normal-case">Tampilkan Logo di Header</span>
                      </label>
                    </label>

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mt-2">
                      <div className="space-y-1 flex flex-col justify-center">
                        <p className="text-[10px] font-bold text-slate-550">Upload Logo Header Struk (Thermal Header Logo):</p>
                        <p className="text-[9px] text-slate-400">Gambar/foto ini akan dicetak di posisi paling atas (header) struk sebelum nama toko.</p>
                      </div>

                      <div className="space-y-2 border-l border-slate-100 pl-0 md:pl-4">
                        <div className="flex items-center gap-3">
                          {settings.customReceiptHeaderLogoImg ? (
                            <div className="relative group shrink-0">
                              <CloudImage 
                                src={settings.customReceiptHeaderLogoImg} 
                                alt="Receipt Header Logo" 
                                className="w-12 h-12 rounded-lg border border-slate-250 object-contain bg-white"
                              />
                              <button
                                type="button"
                                onClick={() => handleSettingsChange('customReceiptHeaderLogoImg', '')}
                                className="absolute -top-1.5 -right-1.5 bg-rose-600 hover:bg-rose-700 text-white font-bold p-0.5 rounded-full text-[8px] h-4 w-4 flex items-center justify-center cursor-pointer shadow"
                                title="Hapus foto logo header"
                              >
                                ✕
                              </button>
                            </div>
                          ) : (
                            <div className="w-12 h-12 border-2 border-dashed border-slate-200 rounded-lg flex items-center justify-center text-slate-350 shrink-0">
                              <span className="text-lg">📷</span>
                            </div>
                          )}

                          <label className="flex-1">
                            <span className="p-2 px-3 bg-sky-500 hover:bg-sky-600 hover:shadow text-[10.5px] font-extrabold text-white rounded-xl cursor-pointer transition flex items-center justify-center gap-1">
                              {mediaUploadingField === 'customReceiptHeaderLogoImg' ? '⏳ Mengunggah...' : '📂 Pilih Logo...'}
                            </span>
                            <input
                              type="file"
                              accept="image/*"
                              disabled={mediaUploadingField === 'customReceiptHeaderLogoImg'}
                              onChange={async (e) => {
                                const file = e.target.files?.[0];
                                e.target.value = '';
                                if (file) {
                                  await handleBrandMediaUpload('receipt_header', 'customReceiptHeaderLogoImg', file);
                                }
                              }}
                              className="hidden"
                            />
                          </label>
                        </div>
                        <p className="text-[9px] text-slate-400">Gunakan file gambar kustom agar tercetak rapi di atas struk.</p>
                      </div>
                    </div>
                  </div>

                </div>

                {/* MS Word Real-time Receipt Elements Editor */}
                {settingsInnerTab === 'receipt' && (
                <div className="space-y-3.5 border-t border-slate-100 pt-5 mt-5 animate-scaleIn">
                  <div className="flex items-center gap-2">
                    <FileText className="w-5 h-5 text-rose-500 shrink-0" />
                    <div>
                      <h5 className="font-extrabold text-slate-800 text-xs uppercase tracking-wider">📝 Element Style Struk Fisik:</h5>
                    </div>
                  </div>
                  
                  <div className="space-y-2 max-h-[430px] overflow-y-auto pr-1 bg-slate-50/50 p-3 rounded-2xl border border-slate-150">
                    {(settings.receiptElements || [
                      { id: 'outlet_name', label: 'Nama Outlet / Cabang', fontSize: 13, alignment: 'center', isBold: true, isVisible: true, showPrefix: true, isItalic: false },
                      { id: 'invoice_number', label: 'Nomor Nota Transaksi', fontSize: 11, alignment: 'left', isBold: false, isVisible: true, showPrefix: true, isItalic: false },
                      { id: 'customer_name', label: 'Nama Lengkap Pelanggan', fontSize: 13, alignment: 'left', isBold: true, isVisible: true, showPrefix: true, isItalic: false },
                      { id: 'customer_phone', label: 'Nomor HP Pelanggan', fontSize: 9, alignment: 'left', isBold: false, isVisible: true, showPrefix: true, isItalic: false },
                      { id: 'order_date', label: 'Tanggal Transaksi', fontSize: 10, alignment: 'left', isBold: false, isVisible: true, showPrefix: true, isItalic: false },
                      { id: 'cashier_info', label: 'Informasi Kasir', fontSize: 9, alignment: 'left', isBold: false, isVisible: true, showPrefix: true, isItalic: false },
                      { id: 'order_status', label: 'Status Pembayaran', fontSize: 9, alignment: 'left', isBold: false, isVisible: true, showPrefix: true, isItalic: false },
                      { id: 'estimated_time', label: 'Estimasi Ambil Cucian', fontSize: 9, alignment: 'left', isBold: false, isVisible: true, showPrefix: true, isItalic: false },
                      { id: 'perfume_fragrance', label: 'Aroma Parfum Terpilih', fontSize: 10, alignment: 'left', isBold: false, isVisible: true, showPrefix: true, isItalic: false },
                      { id: 'item_list', label: 'Daftar Cucian & Harga', fontSize: 10, alignment: 'left', isBold: false, isVisible: true, showPrefix: true, isItalic: false },
                      { id: 'discount_info', label: 'Informasi Diskon', fontSize: 10, alignment: 'left', isBold: false, isVisible: true, showPrefix: true, isItalic: false },
                      { id: 'total_charge', label: 'Total Tagihan Biaya', fontSize: 12, alignment: 'right', isBold: true, isVisible: true, showPrefix: true, isItalic: false },
                      { id: 'member_points', label: 'Poin Member', fontSize: 10, alignment: 'left', isBold: false, isVisible: true, showPrefix: true, isItalic: false },
                      { id: 'footer_terms', label: 'Catatan & Ucapan Terima Kasih', fontSize: 9, alignment: 'center', isBold: false, isVisible: true, showPrefix: true, isItalic: false }
                    ]).map((el: any, idx: number) => {
                      const updateElementOption = (id: string, key: string, val: any) => {
                        const currentElements = settings.receiptElements || [
                          { id: 'outlet_name', label: 'Nama Outlet / Cabang', fontSize: 13, alignment: 'center', isBold: true, isVisible: true, showPrefix: true, isItalic: false },
                          { id: 'invoice_number', label: 'Nomor Nota Transaksi', fontSize: 11, alignment: 'left', isBold: false, isVisible: true, showPrefix: true, isItalic: false },
                          { id: 'customer_name', label: 'Nama Lengkap Pelanggan', fontSize: 13, alignment: 'left', isBold: true, isVisible: true, showPrefix: true, isItalic: false },
                          { id: 'customer_phone', label: 'Nomor HP Pelanggan', fontSize: 9, alignment: 'left', isBold: false, isVisible: true, showPrefix: true, isItalic: false },
                          { id: 'order_date', label: 'Tanggal Transaksi', fontSize: 10, alignment: 'left', isBold: false, isVisible: true, showPrefix: true, isItalic: false },
                          { id: 'cashier_info', label: 'Informasi Kasir', fontSize: 9, alignment: 'left', isBold: false, isVisible: true, showPrefix: true, isItalic: false },
                          { id: 'order_status', label: 'Status Pembayaran', fontSize: 9, alignment: 'left', isBold: false, isVisible: true, showPrefix: true, isItalic: false },
                          { id: 'estimated_time', label: 'Estimasi Ambil Cucian', fontSize: 9, alignment: 'left', isBold: false, isVisible: true, showPrefix: true, isItalic: false },
                          { id: 'perfume_fragrance', label: 'Aroma Parfum Terpilih', fontSize: 10, alignment: 'left', isBold: false, isVisible: true, showPrefix: true, isItalic: false },
                          { id: 'item_list', label: 'Daftar Cucian & Harga', fontSize: 10, alignment: 'left', isBold: false, isVisible: true, showPrefix: true, isItalic: false },
                          { id: 'discount_info', label: 'Informasi Diskon', fontSize: 10, alignment: 'left', isBold: false, isVisible: true, showPrefix: true, isItalic: false },
                          { id: 'total_charge', label: 'Total Tagihan Biaya', fontSize: 12, alignment: 'right', isBold: true, isVisible: true, showPrefix: true, isItalic: false },
                          { id: 'member_points', label: 'Poin Member', fontSize: 10, alignment: 'left', isBold: false, isVisible: true, showPrefix: true, isItalic: false },
                          { id: 'footer_terms', label: 'Catatan & Ucapan Terima Kasih', fontSize: 9, alignment: 'center', isBold: false, isVisible: true, showPrefix: true, isItalic: false }
                        ];
                        const updated = currentElements.map((item: any) => item.id === id ? { ...item, [key]: val } : item);
                        handleSettingsChange('receiptElements', updated);
                      };

                      const moveElement = (index: number, direction: 'up' | 'down') => {
                        const currentElements = [...(settings.receiptElements || [
                          { id: 'outlet_name', label: 'Nama Outlet / Cabang', fontSize: 13, alignment: 'center', isBold: true, isVisible: true, showPrefix: true, isItalic: false },
                          { id: 'invoice_number', label: 'Nomor Nota Transaksi', fontSize: 11, alignment: 'left', isBold: false, isVisible: true, showPrefix: true, isItalic: false },
                          { id: 'customer_name', label: 'Nama Lengkap Pelanggan', fontSize: 13, alignment: 'left', isBold: true, isVisible: true, showPrefix: true, isItalic: false },
                          { id: 'customer_phone', label: 'Nomor HP Pelanggan', fontSize: 9, alignment: 'left', isBold: false, isVisible: true, showPrefix: true, isItalic: false },
                          { id: 'order_date', label: 'Tanggal Transaksi', fontSize: 10, alignment: 'left', isBold: false, isVisible: true, showPrefix: true, isItalic: false },
                          { id: 'cashier_info', label: 'Informasi Kasir', fontSize: 9, alignment: 'left', isBold: false, isVisible: true, showPrefix: true, isItalic: false },
                          { id: 'order_status', label: 'Status Pembayaran', fontSize: 9, alignment: 'left', isBold: false, isVisible: true, showPrefix: true, isItalic: false },
                          { id: 'estimated_time', label: 'Estimasi Ambil Cucian', fontSize: 9, alignment: 'left', isBold: false, isVisible: true, showPrefix: true, isItalic: false },
                          { id: 'perfume_fragrance', label: 'Aroma Parfum Terpilih', fontSize: 10, alignment: 'left', isBold: false, isVisible: true, showPrefix: true, isItalic: false },
                          { id: 'item_list', label: 'Daftar Cucian & Harga', fontSize: 10, alignment: 'left', isBold: false, isVisible: true, showPrefix: true, isItalic: false },
                          { id: 'discount_info', label: 'Informasi Diskon', fontSize: 10, alignment: 'left', isBold: false, isVisible: true, showPrefix: true, isItalic: false },
                          { id: 'total_charge', label: 'Total Tagihan Biaya', fontSize: 12, alignment: 'right', isBold: true, isVisible: true, showPrefix: true, isItalic: false },
                          { id: 'member_points', label: 'Poin Member', fontSize: 10, alignment: 'left', isBold: false, isVisible: true, showPrefix: true, isItalic: false },
                          { id: 'footer_terms', label: 'Catatan & Ucapan Terima Kasih', fontSize: 9, alignment: 'center', isBold: false, isVisible: true, showPrefix: true, isItalic: false }
                        ])];
                        const targetIndex = direction === 'up' ? index - 1 : index + 1;
                        const totalCount = currentElements.length;
                        if (targetIndex >= 0 && targetIndex < totalCount) {
                          const temp = currentElements[index];
                          currentElements[index] = currentElements[targetIndex];
                          currentElements[targetIndex] = temp;
                          handleSettingsChange('receiptElements', currentElements);
                        }
                      };

                      const isExpanded = expandedElementId === el.id;

                      return (
                        <div key={el.id} className="flex flex-col border border-slate-200 rounded-xl overflow-hidden shadow-xs bg-white mb-2 pb-0.5">
                          <div className={`flex flex-col sm:flex-row justify-between sm:items-center p-3 transition-all ${
                            el.isVisible ? 'bg-white' : 'bg-slate-100/60 text-slate-400 opacity-60'
                          }`}>
                            <div>
                              <div className="font-extrabold text-slate-800 text-xs flex items-center gap-1.5 capitalize">
                                <span className={`w-2 h-2 rounded-full ${el.isVisible ? 'bg-rose-500' : 'bg-slate-300'}`}></span>
                                {el.label}
                              </div>
                              <div className="text-[10px] text-slate-400 mt-0.5">
                                Font: <span className="font-bold text-slate-600">{el.fontSize || 10}px</span> &bull; Align: <span className="font-bold text-slate-600 capitalize">{el.alignment}</span> &bull; Ketebalan: <span className="font-bold text-slate-600">{el.isBold ? 'Bold' : 'Regular'}</span>{el.showPrefix === false && " &bull; Tanpa Label"}{el.isItalic && " &bull; Italic"}
                              </div>
                            </div>

                            {/* Toolbar controls like MS Word */}
                            <div className="flex flex-wrap items-center gap-1.5 mt-2 sm:mt-0 bg-slate-50 border border-slate-200 rounded-xl p-1 shrink-0 font-sans">
                              {/* Accordion Detail Button */}
                                <button
                                  type="button"
                                  onClick={() => setExpandedElementId(isExpanded ? null : el.id)}
                                  className={`p-1 px-2.5 rounded-lg transition text-[11px] font-black cursor-pointer flex items-center gap-1 ${
                                    isExpanded ? 'bg-rose-600 text-white shadow-xs' : 'bg-rose-50 hover:bg-rose-100 text-rose-600 border border-rose-200'
                                  }`}
                                  title="Edit Detail Format, Sembunyikan Label (Prefix), Teks Italic, dll"
                                >
                                  {isExpanded ? '✕ Tutup' : '🛠️ Sembunyikan Label / Ukuran'}
                                </button>

                              <span className="w-px h-5 bg-slate-200"></span>

                              {/* Visibility Toggle */}
                              <button
                                type="button"
                                onClick={() => updateElementOption(el.id, 'isVisible', !el.isVisible)}
                                className={`p-1 px-2 rounded-lg transition text-[11px] font-bold cursor-pointer ${
                                  el.isVisible ? 'bg-white text-slate-700 hover:bg-slate-100 shadow-xs border border-slate-150' : 'bg-rose-50 text-rose-500 hover:bg-rose-100 border border-rose-200'
                                }`}
                                title={el.isVisible ? "Sembunyikan" : "Tampilkan"}
                              >
                                {el.isVisible ? '👁️ Muncul' : '🙈 Sembunyi'}
                              </button>

                              <span className="w-px h-5 bg-slate-200"></span>

                              {/* Position adjustment (Naik / Turun) */}
                              <div className="flex items-center gap-0.5 bg-white rounded-lg p-0.5 border border-slate-200 shadow-xs">
                                <button
                                  type="button"
                                  onClick={() => moveElement(idx, 'up')}
                                  disabled={idx === 0}
                                  className={`p-1 px-2 rounded font-black text-[10px] cursor-pointer transition-all ${
                                    idx === 0 ? 'text-slate-300 bg-slate-50 opacity-40 cursor-not-allowed' : 'text-slate-800 hover:bg-slate-100 active:scale-95'
                                  }`}
                                  title="Naikkan Posisi Element (Up)"
                                >
                                  ▲ Naik
                                </button>
                                <button
                                  type="button"
                                  onClick={() => moveElement(idx, 'down')}
                                  disabled={idx === (settings.receiptElements || []).length - 1}
                                  className={`p-1 px-2 rounded font-black text-[10px] cursor-pointer transition-all ${
                                    idx === (settings.receiptElements || []).length - 1 ? 'text-slate-300 bg-slate-50 opacity-40 cursor-not-allowed' : 'text-slate-800 hover:bg-slate-100 active:scale-95'
                                  }`}
                                  title="Turunkan Posisi Element (Down)"
                                >
                                  ▼ Turun
                                </button>
                              </div>

                              <span className="w-px h-5 bg-slate-200"></span>

                              {/* Font size adjustment */}
                              <div className="flex items-center gap-0.5 bg-white rounded-lg p-0.5 border border-slate-200 shadow-xs">
                                <button
                                  type="button"
                                  onClick={() => updateElementOption(el.id, 'fontSize', Math.max(7, (el.fontSize || 11) - 1))}
                                  className="p-1 px-1.5 rounded text-slate-700 hover:bg-slate-100 text-[10px] font-black cursor-pointer"
                                  title="Kecilkan Font (A-)"
                                >
                                  A-
                                </button>
                                <span className="text-[10px] font-black text-slate-800 px-1 font-mono min-w-[28px] text-center">
                                  {(el.fontSize || 11)}px
                                </span>
                                <button
                                  type="button"
                                  onClick={() => updateElementOption(el.id, 'fontSize', Math.min(26, (el.fontSize || 11) + 1))}
                                  className="p-1 px-1.5 rounded text-slate-700 hover:bg-slate-100 text-[10px] font-black cursor-pointer"
                                  title="Besarkan Font (A+)"
                                >
                                  A+
                                </button>
                              </div>

                              <span className="w-px h-5 bg-slate-200"></span>

                              {/* Bold Selector (B) */}
                              <button
                                type="button"
                                onClick={() => updateElementOption(el.id, 'isBold', !el.isBold)}
                                className={`px-2.5 py-1 rounded-lg transition-all font-serif text-[11px] font-black cursor-pointer ${
                                  el.isBold ? 'bg-slate-800 text-white shadow-sm scale-105 font-black' : 'bg-white text-slate-400 hover:bg-slate-100 border border-slate-150'
                                }`}
                                title="Tebalkan Font (B)"
                              >
                                B
                              </button>

                              <span className="w-px h-5 bg-slate-200"></span>

                              {/* Alignment option */}
                              <div className="flex items-center bg-white rounded-lg p-0.5 border border-slate-200 shadow-xs">
                                {(['left', 'center', 'right'] as const).map((align) => (
                                  <button
                                    key={align}
                                    type="button"
                                    onClick={() => updateElementOption(el.id, 'alignment', align)}
                                    className={`p-1 px-1.5 rounded text-[10px] uppercase font-black transition cursor-pointer ${
                                      el.alignment === align ? 'bg-rose-500 text-white' : 'text-slate-400 hover:bg-slate-50'
                                    }`}
                                    title={`Rata ${align === 'left' ? 'Kiri' : align === 'center' ? 'Tengah' : 'Kanan'}`}
                                  >
                                    {align === 'left' ? '⬅️' : align === 'center' ? '↕️' : '➡️'}
                                  </button>
                                ))}
                              </div>
                            </div>
                          </div>

                          {/* Accordion Expansion Detail Menu */}
                          {isExpanded && (
                            <div className="border-t border-slate-150 p-3 bg-slate-50/75 space-y-3.5 animate-fadeIn text-xs">
                              <div className="text-[10px] font-black uppercase text-rose-600 tracking-wider flex items-center gap-1.5">
                                <span>⚙️ Editor Presisi Element: {el.label}</span>
                              </div>
                              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                                {el.id === 'outlet_name' && (
                                  <div className="col-span-1 sm:col-span-2 bg-rose-50/50 p-3 rounded-2xl border border-dashed border-rose-300 space-y-3">
                                    <div className="font-extrabold text-[10.5px] text-rose-700 flex items-center gap-1.5 uppercase">
                                      <span>📞 Atur Nomor HP Branch / Cabang:</span>
                                    </div>
                                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mt-1.5">
                                      <div className="space-y-1">
                                        <label className="text-slate-600 block font-bold text-[10px]">Nomor HP Branch:</label>
                                        <input
                                          type="text"
                                          value={settings.branchPhone || ''}
                                          onChange={(e) => handleSettingsChange('branchPhone', e.target.value)}
                                          placeholder="Contoh: 0812-3456-7890"
                                          className="w-full bg-white border border-slate-200 rounded-lg p-2.5 focus:outline-none focus:border-rose-500 text-xs font-semibold"
                                        />
                                        <p className="text-[9px] text-slate-450">Nomor telp branch yang akan tertulis tepat di bawah nama outlet.</p>
                                      </div>
                                      <div className="space-y-1">
                                        <label className="text-slate-600 block font-bold text-[10px]">Status Tampilkan:</label>
                                        <label className="flex items-center gap-2 cursor-pointer bg-white p-2.5 border border-slate-200 rounded-xl mt-0.5">
                                          <input
                                            type="checkbox"
                                            checked={settings.showBranchPhone !== false}
                                            onChange={(e) => handleSettingsChange('showBranchPhone', e.target.checked)}
                                            className="rounded text-rose-500 focus:ring-rose-500 w-4 h-4 cursor-pointer"
                                          />
                                          <div>
                                            <span className="font-extrabold text-slate-850 block text-[10px]">Tampilkan HP di Struk</span>
                                            <span className="text-[8.5px] text-slate-400 block">Centang agar nomor HP aktif di struk.</span>
                                          </div>
                                        </label>
                                      </div>
                                    </div>
                                  </div>
                                )}

                                {/* Hide Prefix Option */}
                                {true && (
                                  <label className="flex items-center gap-2 cursor-pointer bg-white p-2.5 border border-slate-200 rounded-xl">
                                    <input
                                      type="checkbox"
                                      checked={el.showPrefix !== false}
                                      onChange={(e) => updateElementOption(el.id, 'showPrefix', e.target.checked)}
                                      className="rounded text-rose-500 focus:ring-rose-500 w-4 h-4 cursor-pointer"
                                    />
                                    <div>
                                      <span className="font-extrabold text-slate-850 block text-[10.5px]">Tampilkan Teks Label / Prefiks</span>
                                      <span className="text-[8.5px] text-slate-450 leading-tight block mt-0.5">Centang agar label seperti "Cust:" tetap tercetak. Hilangkan centang agar tercetak datanya saja (misal: "Budi Hartono" saja).</span>
                                    </div>
                                  </label>
                                )}

                                {/* Italic Toggle */}
                                <label className="flex items-center gap-2 cursor-pointer bg-white p-2.5 border border-slate-200 rounded-xl">
                                  <input
                                    type="checkbox"
                                    checked={!!el.isItalic}
                                    onChange={(e) => updateElementOption(el.id, 'isItalic', e.target.checked)}
                                    className="rounded text-rose-500 focus:ring-rose-500 w-4 h-4 cursor-pointer"
                                  />
                                  <div>
                                    <span className="font-extrabold text-slate-850 block text-[10.5px]">Cetak Tulisan Miring (Italic)</span>
                                    <span className="text-[8.5px] text-slate-450 leading-tight block mt-0.5">Aktifkan format italic khusus untuk memberikan efek estetika pada pratinjau struk.</span>
                                  </div>
                                </label>

                                {/* Is Visible in Core Print Toggle (isVisibleInti) */}
                                <label className="flex items-center gap-2 cursor-pointer bg-white p-2.5 border border-slate-200 rounded-xl">
                                  <input
                                    type="checkbox"
                                    checked={el.isVisibleInti !== false}
                                    onChange={(e) => updateElementOption(el.id, 'isVisibleInti', e.target.checked)}
                                    className="rounded text-rose-500 focus:ring-rose-500 w-4 h-4 cursor-pointer"
                                  />
                                  <div>
                                    <span className="font-extrabold text-slate-850 block text-[10.5px]">Tampilkan di Struk Inti (Core)</span>
                                    <span className="text-[8.5px] text-slate-450 leading-tight block mt-0.5">Aktifkan agar elemen ini tetap tercetak saat kasir/karyawan mencetak menggunakan opsi "Print Inti".</span>
                                  </div>
                                </label>

                                {/* Fine-grain size slider */}
                                <div className="bg-white p-2.5 border border-slate-200 rounded-xl sm:col-span-2 space-y-1">
                                  <div className="flex justify-between items-center text-[10.5px]">
                                    <span className="font-extrabold text-slate-850">Ukuran Tinggi Huruf Elemen (Font Size)</span>
                                    <span className="font-black text-rose-600 bg-rose-50 px-2 py-0.5 rounded font-mono text-xs">{el.fontSize || 11}px</span>
                                  </div>
                                  <input
                                    type="range"
                                    min="8"
                                    max="24"
                                    value={el.fontSize || 10}
                                    onChange={(e) => updateElementOption(el.id, 'fontSize', parseInt(e.target.value))}
                                    className="w-full accent-rose-600 cursor-pointer"
                                  />
                                  <p className="text-[8.5px] text-slate-400">Atur ukuran elemen ini (misal ingin nama pelanggan berukuran font 15 agar rata tengah dan menonjol).</p>
                                </div>

                                {/* Fine-grain top spacing slider */}
                                <div className="bg-white p-2.5 border border-slate-200 rounded-xl sm:col-span-2 space-y-1">
                                  <div className="flex justify-between items-center text-[10.5px]">
                                    <span className="font-extrabold text-slate-850">Jarak Atas Elemen (Top Spacing)</span>
                                    <span className="font-black text-rose-600 bg-rose-50 px-2 py-0.5 rounded font-mono text-xs">{(el.spacing !== undefined ? el.spacing : 4)}px</span>
                                  </div>
                                  <input
                                    type="range"
                                    min="0"
                                    max="30"
                                    value={el.spacing !== undefined ? el.spacing : 4}
                                    onChange={(e) => updateElementOption(el.id, 'spacing', parseInt(e.target.value))}
                                    className="w-full accent-rose-600 cursor-pointer"
                                  />
                                  <p className="text-[8.5px] text-slate-400">Atur jarak pixel kosong di atas elemen ini secara spesifik agar tata letak struk kustom Anda lebih seimbang.</p>
                                </div>
                              </div>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
                )}

                  {/* Save Settings & Trigger Receipt Preview Popup */}
                  {settingsInnerTab === 'receipt' && (
                  <div className="pt-2 animate-scaleIn">
                    <button
                      type="button"
                      onClick={() => {
                        LaughDryDatabase.saveSettings(settings);
                        triggerToast("💾 Setelan elemen struk fisik berhasil disimpan!");
                        setShowReceiptPreviewPopup(true);
                      }}
                      className="px-5 py-2.5 bg-rose-600 hover:bg-rose-700 text-white font-extrabold text-xs rounded-xl shadow-md transition flex items-center justify-center gap-1.5 cursor-pointer w-full text-center"
                    >
                      <Printer className="w-4 h-4" />
                      <span>💾 SIMPAN ELEMEN & LIHAT PRATINJAU STRUK FISIK</span>
                    </button>
                  </div>
                  )}

                  {/* QRIS PAYMENTS CONFIGURATION */}
                  <div className="space-y-4 border-t border-slate-100 pt-5 mt-5">
                    <div className="flex items-center gap-2">
                      <QrCode className="w-5 h-5 text-sky-500 shrink-0" />
                      <div>
                        <h5 className="font-extrabold text-slate-800 text-xs uppercase tracking-wider">📲 QRIS INTEGRASI & ID MERCHANT:</h5>
                      </div>
                    </div>

                    <div className="bg-sky-50/50 p-4 rounded-2xl border border-sky-150 space-y-4 font-sans">
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                        <div className="space-y-1">
                          <label className="text-slate-600 block font-bold text-[10px] uppercase">Format Tipe Pembayaran QRIS:</label>
                          <select
                            value={settings.qrisType || 'none'}
                            onChange={(e) => handleSettingsChange('qrisType', e.target.value as any)}
                            className="w-full bg-white border border-slate-200 rounded-xl p-2.5 focus:outline-none focus:border-sky-500 text-xs font-bold text-slate-700"
                          >
                            <option value="none">Sembunyikan QRIS (None)</option>
                            <option value="static">QRIS Statis (Gambar QR Merchant Resmi)</option>
                          </select>
                        </div>

                        <div className="space-y-1">
                          <label className="text-slate-600 block font-bold text-[10px] uppercase">Merchant ID Pembayaran (NMID / API ID):</label>
                          <input
                            type="text"
                            value={settings.qrisMerchantId || ''}
                            onChange={(e) => handleSettingsChange('qrisMerchantId', e.target.value)}
                            placeholder="Contoh: ID1020304050607"
                            className="w-full bg-white border border-slate-200 rounded-xl p-2.5 focus:outline-none focus:border-sky-500 text-xs text-slate-800 font-mono"
                          />
                        </div>
                      </div>

                      {settings.qrisType === 'static' && (
                        <div className="space-y-2 bg-white p-3 rounded-xl border border-slate-150">
                          <span className="text-[10px] font-bold text-slate-600 block mb-1">🖼️ Link Foto QR Code QRIS Statis Usaha (Opsional):</span>
                          <div className="flex items-center gap-3">
                            {settings.qrisStaticQrUrl ? (
                              <div className="relative group shrink-0">
                                <CloudImage 
                                  src={settings.qrisStaticQrUrl} 
                                  alt="QRIS Static QR" 
                                  className="w-12 h-12 rounded-lg border border-slate-250 object-contain bg-white"
                                />
                                <button
                                  type="button"
                                  onClick={() => handleSettingsChange('qrisStaticQrUrl', '')}
                                  className="absolute -top-1.5 -right-1.5 bg-rose-600 hover:bg-rose-700 text-white font-bold p-0.5 rounded-full text-[8px] h-4 w-4 flex items-center justify-center cursor-pointer shadow"
                                  title="Hapus gambar QRIS"
                                >
                                  ✕
                                </button>
                              </div>
                            ) : (
                              <div className="w-12 h-12 border border-dashed border-slate-300 rounded-lg flex items-center justify-center text-slate-350 bg-slate-50 shrink-0">
                                <span className="text-lg">📱</span>
                              </div>
                            )}

                            <label className="flex-1">
                              <span className="p-2 px-3 bg-sky-500 hover:bg-sky-600 hover:shadow text-[10.5px] font-extrabold text-white rounded-xl cursor-pointer transition flex items-center justify-center gap-1 w-fit">
                                {mediaUploadingField === 'qrisStaticQrUrl' ? '⏳ Mengunggah QRIS...' : '📂 Unggah Foto QRIS...'}
                              </span>
                              <input
                                type="file"
                                accept="image/*"
                                disabled={mediaUploadingField === 'qrisStaticQrUrl'}
                                onChange={async (e) => {
                                  const file = e.target.files?.[0];
                                  e.target.value = '';
                                  if (file) {
                                    await handleBrandMediaUpload('qris_static', 'qrisStaticQrUrl', file);
                                  }
                                }}
                                className="hidden"
                              />
                            </label>
                          </div>
                          <p className="text-[8.5px] text-slate-400">Pilih file gambar QR code toko Anda, atau biarkan kosong untuk secara otomatis men-generate Master QRIS berlogo resmi.</p>
                        </div>
                      )}
                    </div>
                  </div>

                  {/* SAVE BUTTON */}
                  <div className="pt-4 flex justify-end border-t border-slate-100 mt-4">
                    <button
                      type="button"
                      onClick={() => {
                        LaughDryDatabase.saveSettings(settings);
                        triggerToast("💾 Semua perubahan setelan struk berhasil disimpan permanen ke database!");
                      }}
                      className="px-6 py-3 bg-slate-900 hover:bg-slate-800 text-rose-450 border border-slate-800 font-black text-xs rounded-xl shadow-lg transition flex items-center gap-2 cursor-pointer w-full sm:w-auto justify-center"
                    >
                      <span>💾 SIMPAN SETELAN STRUK</span>
                    </button>
                  </div>
                </div>

              {/* Right Column: Sticky Live Preview Panel for Desktop */}
              <div className="lg:col-span-5 xl:col-span-4 lg:sticky lg:top-24 space-y-4 flex flex-col items-center bg-slate-50 p-5 rounded-2xl border border-slate-150 shadow-inner max-h-[calc(100vh-140px)] overflow-y-auto hidden lg:flex">
                <div className="absolute top-0 inset-x-0 h-2 bg-slate-400/25 backdrop-blur-xs"></div>
                
                <div className="w-full text-center pb-2.5 border-b border-rose-100 mb-4">
                  <h5 className="font-extrabold text-[12px] text-slate-800 tracking-wider flex items-center justify-center gap-1.5 uppercase font-sans">
                    🖨️ Live Pratinjau Struk Fisik ({resolvePaperSize(settings.paperSize)}mm)
                  </h5>
                  <p className="text-[10px] text-slate-500 font-bold mt-0.5">
                    {getPaperColumns(settings.paperSize)} karakter/baris • Berubah real-time
                  </p>
                </div>

                {/* Simulated printer feeder slot */}
                <div className={`w-full ${resolvePaperSize(settings.paperSize) === 80 ? 'max-w-[290px]' : 'max-w-[215px]'} bg-slate-800 h-5 rounded-t-xl shadow-md border border-slate-700 relative flex items-center justify-center`}>
                  <div className="w-[85%] h-1 bg-black rounded-full shadow-inner"></div>
                </div>

                {/* Realistic Thermal Receipt Roll Mockout */}
                <div className={`bg-white text-slate-950 font-mono p-4 w-full ${resolvePaperSize(settings.paperSize) === 80 ? 'max-w-[290px]' : 'max-w-[215px]'} border-x border-b border-slate-300 shadow-xl relative select-all animate-fadeIn`} style={{
                  backgroundImage: 'radial-gradient(circle at 50% 0%, #ffffff 0%, #fafafa 100%)'
                }}>
                  {/* Decorative receipt tear zig-zag bottom */}
                  <div className="absolute -bottom-1.5 inset-x-0 h-1.5 overflow-hidden flex">
                    {Array.from({ length: 22 }).map((_, i) => (
                      <div key={i} className="w-2.5 h-2.5 bg-white border-b border-r border-slate-200 rotate-45 transform origin-top shrink-0 -mt-1.25 shadow-xs"></div>
                    ))}
                  </div>

                  {(() => {
                    const getElementStyle = (elementId: string) => {
                      const defaultStyles: {[key: string]: { fontSize: number, alignment: 'left' | 'center' | 'right', isBold: boolean, isVisible: boolean, showPrefix?: boolean, isItalic?: boolean }} = {
                        outlet_name: { fontSize: 13, alignment: 'center', isBold: true, isVisible: true, showPrefix: true, isItalic: false },
                        invoice_number: { fontSize: 11, alignment: 'left', isBold: false, isVisible: true, showPrefix: true, isItalic: false },
                        customer_name: { fontSize: 13, alignment: 'left', isBold: true, isVisible: true, showPrefix: true, isItalic: false },
                        customer_phone: { fontSize: 9, alignment: 'left', isBold: false, isVisible: true, showPrefix: true, isItalic: false },
                        order_date: { fontSize: 10, alignment: 'left', isBold: false, isVisible: true, showPrefix: true, isItalic: false },
                        cashier_info: { fontSize: 9, alignment: 'left', isBold: false, isVisible: true, showPrefix: true, isItalic: false },
                        order_status: { fontSize: 9, alignment: 'left', isBold: false, isVisible: true, showPrefix: true, isItalic: false },
                        estimated_time: { fontSize: 9, alignment: 'left', isBold: false, isVisible: true, showPrefix: true, isItalic: false },
                        perfume_fragrance: { fontSize: 10, alignment: 'left', isBold: false, isVisible: true, showPrefix: true, isItalic: false },
                        item_list: { fontSize: 10, alignment: 'left', isBold: false, isVisible: true, showPrefix: true, isItalic: false },
                        discount_info: { fontSize: 10, alignment: 'left', isBold: false, isVisible: true, showPrefix: true, isItalic: false },
                        total_charge: { fontSize: 12, alignment: 'right', isBold: true, isVisible: true, showPrefix: true, isItalic: false },
                        member_points: { fontSize: 10, alignment: 'left', isBold: false, isVisible: true, showPrefix: true, isItalic: false },
                        footer_terms: { fontSize: 9, alignment: 'center', isBold: false, isVisible: true, showPrefix: true, isItalic: false }
                      };

                      const config = (settings.receiptElements || []).find((el: any) => el.id === elementId) || defaultStyles[elementId] || defaultStyles.invoice_number;
                      const alignClass = config.alignment === 'center' ? 'text-center' : config.alignment === 'right' ? 'text-right' : 'text-left';
                      const weightClass = config.isBold ? 'font-black' : 'font-semibold';
                      const italicClass = config.isItalic ? 'italic' : '';
                      
                      return {
                        style: {
                          fontSize: `${config.fontSize || 10}px`,
                        },
                        className: `${alignClass} ${weightClass} ${italicClass}`,
                        isVisible: config.isVisible !== false,
                        showPrefix: config.showPrefix !== false,
                        spacing: config.spacing !== undefined ? config.spacing : 4
                      };
                    };

                    const divider = createReceiptDividerTracker();
                    const previewElements = settings.receiptElements && settings.receiptElements.length > 0
                      ? settings.receiptElements
                      : RECEIPT_DEFAULT_ELEMENTS;

                    return (
                      <div className="space-y-1 science-receipt-text select-none w-full">
                        {/* Header logo (fallback ke logoUrl utama jika header logo kosong) */}
                        {settings.showHeaderLogoInReceipt !== false && (settings.customReceiptHeaderLogoImg || settings.logoUrl) && (
                          <div className="flex justify-center mb-2 animate-fade-in text-center">
                            <CloudImage 
                              src={settings.customReceiptHeaderLogoImg || settings.logoUrl} 
                              alt="Receipt Header Logo" 
                              className="w-14 h-14 object-contain rounded border border-slate-200 p-0.5 bg-white bg-opacity-90"
                            />
                          </div>
                        )}

                        {/* Dynamics */}
                        {previewElements.map((elementConfig: any, elementIdx: number) => {
                          const s = getElementStyle(elementConfig.id);
                          if (!s.isVisible) return null;

                          const spacingStyle = elementIdx > 0 ? { marginTop: `${s.spacing}px` } : {};
                          const active = expandedElementId === elementConfig.id;
                          const activeClass = active ? 'ring-2 ring-rose-500 bg-rose-50/30' : 'hover:bg-slate-100/80 hover:ring-1 hover:ring-rose-350';

                          switch (elementConfig.id) {
                            case 'outlet_name': {
                              divider.markContent();
                              const showDividerAfter = divider.shouldEmitAfter('outlet_name');
                              return (
                                <div key={elementConfig.id} style={{ ...spacingStyle }} className="space-y-1">
                                  <div 
                                    style={s.style} 
                                    onClick={() => setExpandedElementId('outlet_name')}
                                    className={`uppercase tracking-tight whitespace-pre-line leading-tight p-1 cursor-pointer transition-all duration-150 rounded ${s.className} ${activeClass}`}
                                    title="Klik untuk rubah nama header / nama outlet"
                                  >
                                    {settings.customReceiptHeader || 'LAUGHDRY EXPRESS'}
                                  </div>
                                  {settings.branchAddress && (
                                    <div className="text-slate-600 text-center text-[8px] leading-tight">
                                      {settings.branchAddress}
                                    </div>
                                  )}
                                  {settings.showBranchPhone !== false && (
                                    <div className="font-bold text-slate-700 text-center text-[8px] mb-1">
                                      TELP BRANCH: {settings.branchPhone || '0812-3456-7890'}
                                    </div>
                                  )}
                                  {showDividerAfter && <div className="border-t border-dashed border-slate-400 my-1.5"></div>}
                                </div>
                              );
                            }

                            case 'invoice_number':
                              divider.markContent();
                              return (
                                <div 
                                  key={elementConfig.id}
                                  style={{ ...s.style, ...spacingStyle }} 
                                  onClick={() => setExpandedElementId('invoice_number')}
                                  className={`p-0.5 cursor-pointer transition-all duration-150 rounded ${s.className} ${activeClass}`}
                                  title="Klik untuk edit no nota"
                                >
                                  {s.showPrefix ? 'Nota  : LD-20260604-0012' : 'LD-20260604-0012'}
                                </div>
                              );

                            case 'order_date':
                              divider.markContent();
                              return (
                                <div 
                                  key={elementConfig.id}
                                  style={{ ...s.style, ...spacingStyle }} 
                                  onClick={() => setExpandedElementId('order_date')}
                                  className={`p-0.5 cursor-pointer transition-all duration-150 rounded ${s.className} ${activeClass}`}
                                  title="Klik untuk edit tanggal"
                                >
                                  {s.showPrefix ? `Tgl   : ${formatReceiptDateTime(new Date())}` : formatReceiptDateTime(new Date())}
                                </div>
                              );

                            case 'customer_name':
                              divider.markContent();
                              return (
                                <div 
                                  key={elementConfig.id}
                                  style={{ ...s.style, ...spacingStyle }} 
                                  onClick={() => setExpandedElementId('customer_name')}
                                  className={`p-0.5 cursor-pointer transition-all duration-150 rounded ${s.className} ${activeClass}`}
                                  title="Klik untuk edit nama pelanggan"
                                >
                                  {s.showPrefix ? 'Cust  : Budi Hartono' : 'Budi Hartono'}
                                </div>
                              );

                            case 'customer_phone':
                              if (!settings.showCustomerPhoneInReceipt) return null;
                              divider.markContent();
                              return (
                                <div 
                                  key={elementConfig.id}
                                  style={{ ...s.style, ...spacingStyle }} 
                                  onClick={() => setExpandedElementId('customer_phone')}
                                  className={`p-0.5 cursor-pointer transition-all duration-150 rounded ${s.className} ${activeClass}`}
                                  title="Klik untuk edit bagian nama/kontak pelanggan"
                                >
                                  {s.showPrefix ? 'Telp  : 0812-7788-9900' : '0812-7788-9900'}
                                </div>
                              );

                            case 'cashier_info':
                              if (!settings.showCashierNameInReceipt) return null;
                              divider.markContent();
                              return (
                                <div 
                                  key={elementConfig.id}
                                  style={{ ...s.style, ...spacingStyle }} 
                                  onClick={() => setExpandedElementId('cashier_info')}
                                  className={`p-0.5 cursor-pointer transition-all duration-150 rounded ${s.className} ${activeClass}`}
                                  title="Klik untuk edit info kasir"
                                >
                                  {s.showPrefix ? 'Kasir : Amanda Kasir (POS)' : 'Amanda Kasir (POS)'}
                                </div>
                              );

                            case 'order_status':
                              divider.markContent();
                              return (
                                <div 
                                  key={elementConfig.id}
                                  style={{ ...s.style, ...spacingStyle }} 
                                  onClick={() => setExpandedElementId('order_status')}
                                  className={`p-0.5 cursor-pointer transition-all duration-150 rounded ${s.className} ${activeClass}`}
                                  title="Klik untuk edit status"
                                >
                                  {s.showPrefix ? 'Status: LUNAS via QRIS' : 'LUNAS via QRIS'}
                                </div>
                              );

                            case 'estimated_time':
                              if (!settings.showEstimatedCompletion) return null;
                              divider.markContent();
                              return (
                                <div 
                                  key={elementConfig.id}
                                  style={{ ...s.style, ...spacingStyle }} 
                                  onClick={() => setExpandedElementId('estimated_time')}
                                  className={`p-0.5 cursor-pointer transition-all duration-150 rounded ${s.className} ${activeClass}`}
                                  title="Klik untuk edit estimasi"
                                >
                                  {s.showPrefix ? 'Estim : 07/06/2026, 15:00' : '07/06/2026, 15:00'}
                                </div>
                              );

                            case 'perfume_fragrance':
                              divider.markContent();
                              return (
                                <div 
                                  key={elementConfig.id}
                                  style={{ ...s.style, ...spacingStyle }} 
                                  onClick={() => setExpandedElementId('perfume_fragrance')}
                                  className={`p-0.5 cursor-pointer transition-all duration-150 rounded ${s.className} ${activeClass}`}
                                  title="Klik untuk edit aroma parfum"
                                >
                                  {s.showPrefix ? 'Aroma : + SWEET CANDY EXOTIC' : '+ SWEET CANDY EXOTIC'}
                                </div>
                              );

                            case 'item_list': {
                              const showDividerBefore = divider.shouldEmitBefore('item_list');
                              divider.markContent();
                              return (
                                <div key={elementConfig.id} style={{ ...spacingStyle }} className="w-full">
                                  {showDividerBefore && <div className="border-t border-dashed border-slate-400 my-1.5"></div>}
                                  <div 
                                    style={s.style} 
                                    onClick={() => setExpandedElementId('item_list')}
                                    className={`cursor-pointer transition-all duration-150 rounded ${activeClass}`}
                                    title="Klik untuk edit daftar item"
                                  >
                                    <div className={`space-y-2 ${s.className}`}>
                                      <div className="space-y-0.5 text-left">
                                        <div className="font-extrabold text-slate-950 leading-tight">Cuci Setrika Reguler - Kiloan</div>
                                        <div className="flex justify-between text-slate-600 text-[8.5px]">
                                          <span>{s.showPrefix ? 'Qty: ' : ''}3 KG x @Rp 8.000</span>
                                          <span className="font-black text-slate-950">Rp 24.000</span>
                                        </div>
                                      </div>
                                      <div className="space-y-0.5 text-left">
                                        <div className="font-extrabold text-slate-950 leading-tight">Bedcover Large - Satuan</div>
                                        <div className="flex justify-between text-slate-600 text-[8.5px]">
                                          <span>{s.showPrefix ? 'Qty: ' : ''}1 PCS x @Rp 35.000</span>
                                          <span className="font-black text-slate-950">Rp 35.000</span>
                                        </div>
                                      </div>
                                    </div>
                                  </div>
                                </div>
                              );
                            }

                            case 'discount_info':
                              divider.markContent();
                              return (
                                <div key={elementConfig.id} style={{ ...spacingStyle }} className="w-full">
                                  <div
                                    onClick={() => setExpandedElementId('discount_info')}
                                    className={`cursor-pointer transition-all duration-150 rounded p-0.5 ${activeClass}`}
                                    title="Klik untuk atur tampilan informasi diskon pada struk"
                                  >
                                    <div style={s.style} className={`space-y-0.5 text-slate-900 ${s.className}`}>
                                      {s.showPrefix && (
                                        <div className="text-[8.5px] font-extrabold uppercase tracking-wider">RINCIAN DISKON:</div>
                                      )}
                                      <div className="flex justify-between text-[8.5px]">
                                        <span>Diskon Tas 5%:</span>
                                        <span>-Rp 3.000</span>
                                      </div>
                                    </div>
                                  </div>
                                </div>
                              );

                            case 'total_charge': {
                              const showDividerBefore = divider.shouldEmitBefore('total_charge');
                              divider.markContent();
                              return (
                                <div key={elementConfig.id} style={{ ...spacingStyle }} className="w-full">
                                  {showDividerBefore && <div className="border-t border-dashed border-slate-400 my-1.5"></div>}
                                  <div 
                                    onClick={() => setExpandedElementId('total_charge')}
                                    className={`cursor-pointer transition-all duration-150 rounded ${activeClass}`}
                                    title="Klik untuk edit total biaya"
                                  >
                                    <div style={s.style} className={`space-y-1 text-slate-950 ${s.className}`}>
                                      <div className="flex justify-between text-[8.5px] text-slate-700">
                                        <span>SUBTOTAL:</span>
                                        <span>Rp 59.000</span>
                                      </div>
                                      <div className="flex justify-between font-black">
                                        {s.showPrefix ? (
                                          <>
                                            <span>TOTAL BIAYA:</span>
                                            <span>Rp 56.000</span>
                                          </>
                                        ) : (
                                          <span className="w-full block">Rp 56.000</span>
                                        )}
                                      </div>
                                      <div className="flex justify-between text-[8px] text-slate-700">
                                        {s.showPrefix ? (
                                          <>
                                            <span>PAID STATE:</span>
                                            <span>LUNAS (Rp 0)</span>
                                          </>
                                        ) : (
                                          <span className="w-full block">LUNAS (Rp 0)</span>
                                        )}
                                      </div>
                                      {settings.showNotesInReceipt && (
                                        <div className="text-slate-650 italic text-[8.2px] mt-1 pt-1 text-left">
                                          Notes: "Wanginya dibanyakin ya kak, trims"
                                        </div>
                                      )}
                                    </div>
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
                                  onClick={() => setExpandedElementId('member_points')}
                                  className={`flex justify-between font-bold cursor-pointer transition-all duration-150 rounded p-0.5 mt-1 ${s.className} ${activeClass}`}
                                  title="Klik untuk rubah poin member"
                                >
                                  {s.showPrefix ? (
                                    <>
                                      <span>POIN MEMBER:</span>
                                      <span>+1 Poin (+1 Stamp)</span>
                                    </>
                                  ) : (
                                    <span className="w-full text-center block">+1 Poin (+1 Stamp)</span>
                                  )}
                                </div>
                              );

                            case 'footer_terms': {
                              if (!settings.showTermsInReceipt) return null;
                              const showDividerBefore = divider.shouldEmitBefore('footer_terms');
                              divider.markContent();
                              return (
                                <div key={elementConfig.id} style={{ ...spacingStyle }} className="w-full">
                                  {showDividerBefore && <div className="border-t border-dashed border-slate-400 my-1.5"></div>}
                                  <div 
                                    onClick={() => setExpandedElementId('footer_terms')}
                                    className={`cursor-pointer transition-all duration-150 rounded ${activeClass}`}
                                    title="Klik untuk edit syarat & ketentuan / catatan kaki"
                                  >
                                    <div style={s.style} className={`whitespace-pre-line leading-tight text-slate-700 ${s.className}`}>
                                      {settings.customReceiptFooter || `* KETENTUAN OPERASIONAL *
1. Serahkan nota asli saat ambil pakaian.
2. Kerusakan/hilang diganti 5x lipat.
3. Komplain maksimal 1x24 jam pasca ambil.`}
                                    </div>
                                  </div>
                                </div>
                              );
                            }

                            case 'whatsapp_template': {
                              const showDividerBefore = divider.shouldEmitBefore('whatsapp_template');
                              divider.markContent();
                              return (
                                <div key={elementConfig.id} style={{ ...s.style, ...spacingStyle }} className="w-full">
                                  {showDividerBefore && <div className="border-t border-dashed border-slate-400 my-1.5"></div>}
                                  <div 
                                    onClick={() => setExpandedElementId('whatsapp_template')}
                                    className={`cursor-pointer transition-all duration-150 rounded p-1.5 ${s.className} ${activeClass} bg-emerald-50/50 border border-dashed border-emerald-300`}
                                    title="Klik untuk atur tampilan Pesan WA Template pada struk"
                                  >
                                    {s.showPrefix && (
                                      <div className="text-[8px] font-black uppercase text-emerald-800 mb-0.5 tracking-wider">
                                        [PESAN WA CRM / NOTA]:
                                      </div>
                                    )}
                                    <div className="text-slate-800 leading-tight whitespace-pre-line text-[8.5px]">
                                      {(templates && templates.length > 0 ? templates[0].body : 'Halo {{customer_name}}, terima kasih telah mempercayakan cucian Anda di LaughDry! Cek status cucian: {{tracking_url}}')
                                        .replace(/\{\{customer_name\}\}/g, 'Budi Hartono')
                                        .replace(/\{\{invoice_number\}\}/g, 'LD-20260604-0012')
                                        .replace(/\{\{discount_info\}\}/g, 'Diskon Tas 5%: -Rp 3.000')
                                        .replace(/\{\{total_amount\}\}/g, 'Rp 56.000')
                                        .replace(/\{\{tracking_url\}\}/g, 'https://laughdry.web.app/track')}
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
                        {settings.customReceiptPromo && (() => {
                          const showDividerBefore = divider.shouldEmitBefore('promo_footer');
                          divider.markContent();
                          return (
                            <div className="w-full">
                              {showDividerBefore && <div className="border-t border-dashed border-slate-400 my-1.5"></div>}
                              <div className="text-center font-black text-[9px] text-rose-600 uppercase tracking-wide leading-tight bg-rose-50 p-1.5 rounded-lg border border-dashed border-rose-200">
                                PROMO: {settings.customReceiptPromo}
                              </div>
                            </div>
                          );
                        })()}

                        {/* QRIS PAYMENT AUTOPRINT ON RECEIPT */}
                        {settings.qrisType && settings.qrisType !== 'none' && (() => {
                          const showDividerBefore = divider.shouldEmitBefore('qris_block');
                          divider.markContent();
                          return (
                            <div className="w-full">
                              {showDividerBefore && <div className="border-t border-dashed border-slate-400 my-1.5"></div>}
                              <div className="pt-1 flex flex-col items-center animate-fade-in">
                                <span className="text-[7.5px] font-black text-slate-800 tracking-wider">
                                  {settings.qrisType === 'static' ? 'SCAN QRIS STATIS' : 'SCAN QRIS DINAMIS'}
                                </span>
                                {settings.qrisMerchantId && (
                                  <span className="text-[6px] text-slate-500 font-mono tracking-wider mb-1">
                                    NMID: {settings.qrisMerchantId}
                                  </span>
                                )}
                                <div className="p-1 bg-white border border-slate-350 rounded flex flex-col items-center shadow-xs">
                              {settings.qrisType === 'static' && settings.qrisStaticQrUrl ? (
                                <CloudImage 
                                  src={settings.qrisStaticQrUrl} 
                                  alt="QRIS Static QR"
                                  className="w-16 h-16 object-contain"
                                />
                              ) : (
                                <svg viewBox="0 0 100 100" className="w-16 h-16 text-slate-900 bg-white p-0.5">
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
                                  <text x="50" y="53" fill="#0c4a6e" fontSize="7" fontWeight="black" textAnchor="middle">Q</text>
                                </svg>
                              )}
                            </div>
                            
                            <span className="text-[5.5px] font-extrabold tracking-wider mt-1 text-[#0284c7] uppercase leading-none text-center">
                              {settings.qrisType === 'static' ? 'Merchant: LAUGHDRY EXPRESS' : 'API DYNAMIC VERIFIED'}
                            </span>
                          </div>
                            </div>
                          );
                        })()}


                      </div>
                    );
                  })()}
                </div>

                {/* Simulated Feed and Status indicators */}
                <div className={`w-full ${resolvePaperSize(settings.paperSize) === 80 ? 'max-w-[290px]' : 'max-w-[215px]'} flex justify-between px-2 text-[9px] text-slate-400 font-bold mt-7`}>
                  <span>Paper Feed: {resolvePaperSize(settings.paperSize)}mm POS</span>
                  <span className="text-emerald-500 animate-pulse flex items-center gap-1">● Online Ready</span>
                </div>
              </div>
            </div>
          </div>
          )}

          {/* WhatsApp Templates Editor */}
          {settingsInnerTab === 'wa' && (
          <div className="space-y-4 animate-scaleIn">
            <div className="flex items-center justify-between">
              <h4 className="font-bold text-slate-800 text-sm flex items-center gap-2">
                <MessageSquare className="w-4 h-4 text-emerald-600 animate-bounce" />
                Template Isi Otomatis Notifikasi WhatsApp (CRM Automation)
              </h4>
              <span className="text-[10px] bg-slate-100 font-semibold px-2 py-0.5 rounded text-slate-500">Auto Variable Binder Ready</span>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
              {templates.map(tmpl => (
                <div key={tmpl.id} className="bg-white p-4 rounded-2xl border border-slate-100 shadow-sm space-y-3 flex flex-col justify-between">
                  <div>
                    <div className="flex items-center justify-between mb-2">
                      <span className="font-bold text-xs text-slate-700">{tmpl.name}</span>
                      <span className="text-[9px] bg-teal-50 text-teal-700 px-2 py-0.5 rounded-full font-bold uppercase">{tmpl.category}</span>
                    </div>

                    {/* Dynamic Variable Selector */}
                    <div className="mb-2">
                      <select
                        onChange={(e) => {
                          const val = e.target.value;
                          if (val) {
                            insertVariableAtCursor(tmpl.id, val);
                          }
                          e.target.value = ''; // Reset select
                        }}
                        className="w-full text-[10.5px] font-black uppercase text-emerald-800 bg-emerald-50/70 border border-emerald-150 rounded-xl p-2 cursor-pointer transition hover:bg-emerald-100/80 focus:outline-none focus:ring-1 focus:ring-emerald-500"
                      >
                        <option value="" className="font-bold">+ Sisipkan Variabel Kustom...</option>
                        <option value="{{customer_name}}">👤 Nama Pelanggan (customer_name)</option>
                        <option value="{{invoice_number}}">🔢 Nomor Nota (invoice_number)</option>
                        <option value="{{services_list}}">🧺 Daftar Layanan (services_list)</option>
                        <option value="{{total_quantity}}">⚖️ Total Timbangan/Qty (total_quantity)</option>
                        <option value="{{discount_info}}">🏷️ Informasi Diskon (discount_info)</option>
                        <option value="{{total_amount}}">💰 Total Tagihan (total_amount)</option>
                        <option value="{{payment_method}}">💳 Metode Pembayaran (payment_method)</option>
                        <option value="{{payment_status}}">🏷️ Status Bayar (payment_status)</option>
                        <option value="{{estimated_completion}}">📅 Estimasi Selesai (estimated_completion)</option>
                        <option value="{{branch_name}}">🏢 Nama Cabang (branch_name)</option>
                        <option value="{{branch_address}}">📍 Alamat Cabang (branch_address)</option>
                        <option value="{{tracking_url}}">🔗 Link Tracking (tracking_url)</option>
                        <option value="{{perfume}}">🌸 Aroma Parfum (perfume)</option>
                      </select>
                    </div>

                    <textarea
                      id={`wa-tmpl-text-${tmpl.id}`}
                      rows={11}
                      value={tmpl.body}
                      onChange={(e) => {
                        const updated = templates.map(t => t.id === tmpl.id ? { ...t, body: e.target.value } : t);
                        setTemplates(updated);
                      }}
                      onBlur={(e) => handleTemplateChange(tmpl.id, e.target.value)}
                      placeholder="Masukkan format pesan..."
                      className="w-full bg-slate-50 border border-slate-100 rounded-lg p-2.5 text-[11px] font-mono leading-relaxed text-slate-700 focus:bg-white focus:outline-none focus:border-emerald-600"
                    />
                  </div>
                  <div className="text-[10px] text-slate-400 mt-2 bg-slate-50 p-2 rounded border border-slate-100 leading-relaxed">
                    💡 Simpan dengan <strong>klik di luar kotak (blur target)</strong> atau sisipkan variabel.
                  </div>
                </div>
              ))}
            </div>

            {/* Panduan Variabel String */}
            <div className="bg-emerald-50/50 p-4 rounded-xl border border-emerald-150 space-y-2 text-xs mt-6 animate-scaleIn">
              <h4 className="font-extrabold text-emerald-800 flex items-center gap-1.5 text-xs uppercase">
                <span>ℹ️ Panduan Variabel Transaksi WhatsApp</span>
              </h4>
              <div className="flex flex-wrap gap-1.5 pt-1">
                {[
                  '{{customer_name}}',
                  '{{invoice_number}}',
                  '{{services_list}}',
                  '{{total_quantity}}',
                  '{{discount_info}}',
                  '{{total_amount}}',
                  '{{payment_method}}',
                  '{{payment_status}}',
                  '{{estimated_completion}}',
                  '{{branch_name}}',
                  '{{branch_address}}',
                  '{{tracking_url}}',
                  '{{perfume}}'
                ].map(v => (
                  <span key={v} className="px-2 py-1 bg-white border border-emerald-200 text-emerald-800 rounded-lg font-mono text-[10.5px] font-bold shadow-2xs">
                    {v}
                  </span>
                ))}
              </div>
            </div>
          </div>
          )}

          {/* Physical Receipt Live Preview Modal popup */}
          {showReceiptPreviewPopup && (
            <div 
              className="fixed inset-0 bg-slate-900/60 backdrop-blur-xs z-50 flex items-center justify-center p-4 overflow-y-auto"
              onClick={() => setShowReceiptPreviewPopup(false)}
            >
              <div 
                className="bg-slate-100 rounded-3xl p-5 w-full max-w-sm shadow-2xl relative font-sans my-auto flex flex-col items-center"
                onClick={(e) => e.stopPropagation()}
              >
                <div className="w-full flex items-center justify-between pb-3 border-b border-slate-200 mb-4 text-xs font-sans">
                  <h4 className="font-bold text-slate-800 text-xs uppercase tracking-wider flex items-center gap-1.5">
                    🖨️ Hasil Cetak Struk Fisik (58mm)
                  </h4>
                  <button
                    type="button"
                    onClick={() => setShowReceiptPreviewPopup(false)}
                    className="p-1.5 hover:bg-slate-200 rounded-lg text-slate-600 transition text-xs font-bold cursor-pointer"
                  >
                    Tutup ✕
                  </button>
                </div>

                {/* Simulated printer feeder slot */}
                <div className="w-full max-w-[215px] bg-slate-800 h-5 rounded-t-xl shadow-md border border-slate-700 relative flex items-center justify-center">
                  <div className="w-[85%] h-1 bg-black rounded-full shadow-inner"></div>
                </div>

                {/* Realistic Thermal Receipt Roll Mockout */}
                <div className="bg-white text-slate-950 font-mono p-4 w-full max-w-[215px] border-x border-b border-slate-300 shadow-xl relative select-all select-none" style={{
                  backgroundImage: 'radial-gradient(circle at 50% 0%, #ffffff 0%, #fafafa 100%)'
                }}>
                  {/* Decorative receipt tear zig-zag bottom */}
                  <div className="absolute -bottom-1.5 inset-x-0 h-1.5 overflow-hidden flex">
                    {Array.from({ length: 22 }).map((_, i) => (
                      <div key={i} className="w-2.5 h-2.5 bg-white border-b border-r border-slate-200 rotate-45 transform origin-top shrink-0 -mt-1.25 shadow-xs"></div>
                    ))}
                  </div>

                  {(() => {
                    const getElementStyle = (elementId: string) => {
                      const defaultStyles: {[key: string]: { fontSize: number, alignment: 'left' | 'center' | 'right', isBold: boolean, isVisible: boolean, showPrefix?: boolean, isItalic?: boolean }} = {
                        outlet_name: { fontSize: 13, alignment: 'center', isBold: true, isVisible: true, showPrefix: true, isItalic: false },
                        invoice_number: { fontSize: 11, alignment: 'left', isBold: false, isVisible: true, showPrefix: true, isItalic: false },
                        customer_name: { fontSize: 13, alignment: 'left', isBold: true, isVisible: true, showPrefix: true, isItalic: false },
                        customer_phone: { fontSize: 9, alignment: 'left', isBold: false, isVisible: true, showPrefix: true, isItalic: false },
                        order_date: { fontSize: 10, alignment: 'left', isBold: false, isVisible: true, showPrefix: true, isItalic: false },
                        cashier_info: { fontSize: 9, alignment: 'left', isBold: false, isVisible: true, showPrefix: true, isItalic: false },
                        order_status: { fontSize: 9, alignment: 'left', isBold: false, isVisible: true, showPrefix: true, isItalic: false },
                        estimated_time: { fontSize: 9, alignment: 'left', isBold: false, isVisible: true, showPrefix: true, isItalic: false },
                        perfume_fragrance: { fontSize: 10, alignment: 'left', isBold: false, isVisible: true, showPrefix: true, isItalic: false },
                        item_list: { fontSize: 10, alignment: 'left', isBold: false, isVisible: true, showPrefix: true, isItalic: false },
                        discount_info: { fontSize: 10, alignment: 'left', isBold: false, isVisible: true, showPrefix: true, isItalic: false },
                        total_charge: { fontSize: 12, alignment: 'right', isBold: true, isVisible: true, showPrefix: true, isItalic: false },
                        member_points: { fontSize: 10, alignment: 'left', isBold: false, isVisible: true, showPrefix: true, isItalic: false },
                        footer_terms: { fontSize: 9, alignment: 'center', isBold: false, isVisible: true, showPrefix: true, isItalic: false }
                      };

                      const config = (settings.receiptElements || []).find((el: any) => el.id === elementId) || defaultStyles[elementId] || defaultStyles.invoice_number;
                      const alignClass = config.alignment === 'center' ? 'text-center' : config.alignment === 'right' ? 'text-right' : 'text-left';
                      const weightClass = config.isBold ? 'font-black' : 'font-semibold';
                      const italicClass = config.isItalic ? 'italic' : '';
                      
                      return {
                        style: {
                          fontSize: `${config.fontSize || 10}px`,
                        },
                        className: `${alignClass} ${weightClass} ${italicClass}`,
                        isVisible: config.isVisible !== false,
                        showPrefix: config.showPrefix !== false,
                        spacing: config.spacing !== undefined ? config.spacing : 4
                      };
                    };

                    const divider = createReceiptDividerTracker();
                    const previewElements = settings.receiptElements && settings.receiptElements.length > 0
                      ? settings.receiptElements
                      : RECEIPT_DEFAULT_ELEMENTS;

                    return (
                      <div className="space-y-1 science-receipt-text w-full">
                        {/* Header logo (fallback ke logoUrl utama jika header logo kosong) */}
                        {settings.showHeaderLogoInReceipt !== false && (settings.customReceiptHeaderLogoImg || settings.logoUrl) && (
                          <div className="flex justify-center mb-2 text-center">
                            <CloudImage 
                              src={settings.customReceiptHeaderLogoImg || settings.logoUrl} 
                              alt="Receipt Header Logo" 
                              className="w-14 h-14 object-contain rounded border border-slate-200 p-0.5 bg-white bg-opacity-90"
                            />
                          </div>
                        )}

                        {/* Dynamics */}
                        {previewElements.map((elementConfig: any, elementIdx: number) => {
                          const s = getElementStyle(elementConfig.id);
                          if (!s.isVisible) return null;

                          const spacingStyle = elementIdx > 0 ? { marginTop: `${s.spacing}px` } : {};

                          switch (elementConfig.id) {
                            case 'outlet_name': {
                              divider.markContent();
                              const showDividerAfter = divider.shouldEmitAfter('outlet_name');
                              return (
                                <div key={elementConfig.id} style={{ ...spacingStyle }} className="space-y-1">
                                  <div 
                                    style={s.style} 
                                    className={`uppercase tracking-tight whitespace-pre-line leading-tight p-1 rounded ${s.className}`}
                                  >
                                    {settings.customReceiptHeader || 'LAUGHDRY EXPRESS'}
                                  </div>
                                  {settings.branchAddress && (
                                    <div className="text-slate-600 text-center text-[8px] leading-tight">
                                      {settings.branchAddress}
                                    </div>
                                  )}
                                  {settings.showBranchPhone !== false && (
                                    <div className="font-bold text-slate-700 text-center text-[8px] mb-1">
                                      TELP BRANCH: {settings.branchPhone || '0812-3456-7890'}
                                    </div>
                                  )}
                                  {showDividerAfter && <div className="border-t border-dashed border-slate-400 my-1.5"></div>}
                                </div>
                              );
                            }

                            case 'invoice_number':
                              divider.markContent();
                              return (
                                <div 
                                  key={elementConfig.id}
                                  style={{ ...s.style, ...spacingStyle }} 
                                  className={`p-0.5 rounded ${s.className}`}
                                >
                                  {s.showPrefix ? 'Nota  : LD-20260604-0012' : 'LD-20260604-0012'}
                                </div>
                              );

                            case 'order_date':
                              divider.markContent();
                              return (
                                <div 
                                  key={elementConfig.id}
                                  style={{ ...s.style, ...spacingStyle }} 
                                  className={`p-0.5 rounded ${s.className}`}
                                >
                                  {s.showPrefix ? `Tgl   : ${formatReceiptDateTime(new Date())}` : formatReceiptDateTime(new Date())}
                                </div>
                              );

                            case 'customer_name':
                              divider.markContent();
                              return (
                                <div 
                                  key={elementConfig.id}
                                  style={{ ...s.style, ...spacingStyle }} 
                                  className={`p-0.5 rounded ${s.className}`}
                                >
                                  {s.showPrefix ? 'Cust  : Budi Hartono' : 'Budi Hartono'}
                                </div>
                              );

                            case 'customer_phone':
                              if (!settings.showCustomerPhoneInReceipt) return null;
                              divider.markContent();
                              return (
                                <div 
                                  key={elementConfig.id}
                                  style={{ ...s.style, ...spacingStyle }} 
                                  className={`p-0.5 rounded ${s.className}`}
                                >
                                  {s.showPrefix ? 'Telp  : 0812-7788-9900' : '0812-7788-9900'}
                                </div>
                              );

                            case 'cashier_info':
                              if (!settings.showCashierNameInReceipt) return null;
                              divider.markContent();
                              return (
                                <div 
                                  key={elementConfig.id}
                                  style={{ ...s.style, ...spacingStyle }} 
                                  className={`p-0.5 rounded ${s.className}`}
                                >
                                  {s.showPrefix ? 'Kasir : Amanda Kasir (POS)' : 'Amanda Kasir (POS)'}
                                </div>
                              );

                            case 'order_status':
                              divider.markContent();
                              return (
                                <div 
                                  key={elementConfig.id}
                                  style={{ ...s.style, ...spacingStyle }} 
                                  className={`p-0.5 rounded ${s.className}`}
                                >
                                  {s.showPrefix ? 'Status: LUNAS via QRIS' : 'LUNAS via QRIS'}
                                </div>
                              );

                            case 'estimated_time':
                              if (!settings.showEstimatedCompletion) return null;
                              divider.markContent();
                              return (
                                <div 
                                  key={elementConfig.id}
                                  style={{ ...s.style, ...spacingStyle }} 
                                  className={`p-0.5 rounded ${s.className}`}
                                >
                                  {s.showPrefix ? 'Estim : 07/06/2026, 15:00' : '07/06/2026, 15:00'}
                                </div>
                              );

                            case 'perfume_fragrance':
                              divider.markContent();
                              return (
                                <div 
                                  key={elementConfig.id}
                                  style={{ ...s.style, ...spacingStyle }} 
                                  className={`p-0.5 rounded ${s.className}`}
                                >
                                  {s.showPrefix ? 'Aroma : + SWEET CANDY EXOTIC' : '+ SWEET CANDY EXOTIC'}
                                </div>
                              );

                            case 'item_list': {
                              const showDividerBefore = divider.shouldEmitBefore('item_list');
                              divider.markContent();
                              return (
                                <div key={elementConfig.id} style={{ ...spacingStyle }} className="w-full">
                                  {showDividerBefore && <div className="border-t border-dashed border-slate-400 my-1.5"></div>}
                                  <div 
                                    style={s.style} 
                                    className="p-0.5"
                                  >
                                    <div className={`space-y-2 ${s.className}`}>
                                      <div className="space-y-0.5 text-left">
                                        <div className="font-extrabold text-slate-950 leading-tight">Cuci Setrika Reguler - Kiloan</div>
                                        <div className="flex justify-between text-slate-600 text-[8.5px]">
                                          <span>{s.showPrefix ? 'Qty: ' : ''}3 KG x @Rp 8.000</span>
                                          <span className="font-black text-slate-950">Rp 24.000</span>
                                        </div>
                                      </div>
                                      <div className="space-y-0.5 text-left">
                                        <div className="font-extrabold text-slate-950 leading-tight">Bedcover Large - Satuan</div>
                                        <div className="flex justify-between text-slate-600 text-[8.5px]">
                                          <span>{s.showPrefix ? 'Qty: ' : ''}1 PCS x @Rp 35.000</span>
                                          <span className="font-black text-slate-950">Rp 35.000</span>
                                        </div>
                                      </div>
                                    </div>
                                  </div>
                                </div>
                              );
                            }

                            case 'discount_info':
                              divider.markContent();
                              return (
                                <div key={elementConfig.id} style={{ ...spacingStyle }} className="w-full">
                                  <div style={s.style} className={`space-y-0.5 text-slate-900 p-0.5 ${s.className}`}>
                                    {s.showPrefix && (
                                      <div className="text-[8.5px] font-extrabold uppercase tracking-wider">RINCIAN DISKON:</div>
                                    )}
                                    <div className="flex justify-between text-[8.5px]">
                                      <span>Diskon Tas 5%:</span>
                                      <span>-Rp 3.000</span>
                                    </div>
                                  </div>
                                </div>
                              );

                            case 'total_charge': {
                              const showDividerBefore = divider.shouldEmitBefore('total_charge');
                              divider.markContent();
                              return (
                                <div key={elementConfig.id} style={{ ...spacingStyle }} className="w-full">
                                  {showDividerBefore && <div className="border-t border-dashed border-slate-400 my-1.5"></div>}
                                  <div 
                                    style={s.style} 
                                    className="p-0.5"
                                  >
                                    <div className={`space-y-1 text-slate-950 ${s.className}`}>
                                      <div className="flex justify-between text-[8.5px] text-slate-700">
                                        <span>SUBTOTAL:</span>
                                        <span>Rp 59.000</span>
                                      </div>
                                      <div className="flex justify-between font-black">
                                        {s.showPrefix ? (
                                          <>
                                            <span>TOTAL BIAYA:</span>
                                            <span>Rp 56.000</span>
                                          </>
                                        ) : (
                                          <span className="w-full block">Rp 56.000</span>
                                        )}
                                      </div>
                                      <div className="flex justify-between text-[8px] text-slate-700">
                                        {s.showPrefix ? (
                                          <>
                                            <span>PAID STATE:</span>
                                            <span>LUNAS (Rp 0)</span>
                                          </>
                                        ) : (
                                          <span className="w-full block">LUNAS (Rp 0)</span>
                                        )}
                                      </div>
                                      {settings.showNotesInReceipt && (
                                        <div className="text-slate-650 italic text-[8.2px] mt-1 pt-1 text-left">
                                          Notes: "Wanginya dibanyakin ya kak, trims"
                                        </div>
                                      )}
                                    </div>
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
                                  className={`flex justify-between font-bold rounded p-0.5 mt-1 ${s.className}`}
                                >
                                  {s.showPrefix ? (
                                    <>
                                      <span>POIN MEMBER:</span>
                                      <span>+1 Poin (+1 Stamp)</span>
                                    </>
                                  ) : (
                                    <span className="w-full text-center block">+1 Poin (+1 Stamp)</span>
                                  )}
                                </div>
                              );

                            case 'footer_terms': {
                              if (!settings.showTermsInReceipt) return null;
                              const showDividerBefore = divider.shouldEmitBefore('footer_terms');
                              divider.markContent();
                              return (
                                <div key={elementConfig.id} style={{ ...spacingStyle }} className="w-full">
                                  {showDividerBefore && <div className="border-t border-dashed border-slate-400 my-1.5"></div>}
                                  <div 
                                    style={s.style} 
                                    className="p-0.5"
                                  >
                                    <div className={`whitespace-pre-line leading-tight text-slate-700 ${s.className}`}>
                                      {settings.customReceiptFooter || `* KETENTUAN OPERASIONAL *
1. Serahkan nota asli saat ambil pakaian.
2. Kerusakan/hilang diganti 5x lipat.
3. Komplain maksimal 1x24 jam pasca ambil.`}
                                    </div>
                                  </div>
                                </div>
                              );
                            }

                            case 'whatsapp_template': {
                              const showDividerBefore = divider.shouldEmitBefore('whatsapp_template');
                              divider.markContent();
                              return (
                                <div key={elementConfig.id} style={{ ...s.style, ...spacingStyle }} className="w-full">
                                  {showDividerBefore && <div className="border-t border-dashed border-slate-400 my-1.5"></div>}
                                  <div className={`rounded p-1.5 ${s.className} bg-emerald-50/50 border border-dashed border-emerald-300`}>
                                    {s.showPrefix && (
                                      <div className="text-[8px] font-black uppercase text-emerald-800 mb-0.5 tracking-wider">
                                        [PESAN WA CRM / NOTA]:
                                      </div>
                                    )}
                                    <div className="text-slate-800 leading-tight whitespace-pre-line text-[8.5px]">
                                      {(templates && templates.length > 0 ? templates[0].body : 'Halo {{customer_name}}, terima kasih telah mempercayakan cucian Anda di LaughDry! Cek status cucian: {{tracking_url}}')
                                        .replace(/\{\{customer_name\}\}/g, 'Budi Hartono')
                                        .replace(/\{\{invoice_number\}\}/g, 'LD-20260604-0012')
                                        .replace(/\{\{discount_info\}\}/g, 'Diskon Tas 5%: -Rp 3.000')
                                        .replace(/\{\{total_amount\}\}/g, 'Rp 56.000')
                                        .replace(/\{\{tracking_url\}\}/g, 'https://laughdry.web.app/track')}
                                    </div>
                                  </div>
                                </div>
                              );
                            }

                            default:
                              return null;
                          }
                        })}

                        {/* Custom promos */}
                        {settings.customReceiptPromo && (() => {
                          const showDividerBefore = divider.shouldEmitBefore('promo_footer');
                          divider.markContent();
                          return (
                            <div className="w-full">
                              {showDividerBefore && <div className="border-t border-dashed border-slate-400 my-1.5"></div>}
                              <div className="text-center font-black text-[9px] text-rose-600 uppercase tracking-wide leading-tight bg-rose-50 p-1.5 rounded-lg border border-dashed border-rose-200">
                                PROMO: {settings.customReceiptPromo}
                              </div>
                            </div>
                          );
                        })()}

                        {/* QRIS section */}
                        {settings.qrisType && settings.qrisType !== 'none' && (() => {
                          const showDividerBefore = divider.shouldEmitBefore('qris_block');
                          divider.markContent();
                          return (
                            <div className="w-full">
                              {showDividerBefore && <div className="border-t border-dashed border-slate-400 my-1.5"></div>}
                              <div className="pt-1 flex flex-col items-center">
                                <span className="text-[7.5px] font-black text-slate-800 tracking-wider">
                                  {settings.qrisType === 'static' ? 'SCAN QRIS STATIS' : 'SCAN QRIS DINAMIS'}
                                </span>
                                {settings.qrisMerchantId && (
                                  <span className="text-[6px] text-slate-500 font-mono tracking-wider mb-1 font-bold">
                                    NMID: {settings.qrisMerchantId}
                                  </span>
                                )}
                                <div className="p-1 bg-white border border-slate-300 rounded flex flex-col items-center">
                                  {settings.qrisType === 'static' && settings.qrisStaticQrUrl ? (
                                    <CloudImage src={settings.qrisStaticQrUrl} alt="QRIS Static QR" className="w-16 h-16 object-contain" />
                              ) : (
                                <svg viewBox="0 0 100 100" className="w-16 h-16 text-slate-900 bg-white p-0.5">
                                  <rect x="0" y="0" width="10" height="10" fill="currentColor" />
                                  <rect x="2" y="2" width="6" height="6" fill="white" />
                                  <rect x="3" y="3" width="4" height="4" fill="currentColor" />
                                  
                                  <rect x="90" y="0" width="10" height="10" fill="currentColor" />
                                  <rect x="92" y="2" width="6" height="6" fill="white" />
                                  <rect x="93" y="3" width="4" height="4" fill="currentColor" />
                                  
                                  <rect x="0" y="90" width="10" height="10" fill="currentColor" />
                                  <rect x="2" y="92" width="6" height="6" fill="white" />
                                  <rect x="3" y="93" width="4" height="4" fill="currentColor" />
                                  
                                  <text x="50" y="25" fill="currentColor" fontSize="8" fontWeight="bold" textAnchor="middle">QRIS</text>
                                  <circle cx="50" cy="50" r="10" fill="currentColor" />
                                </svg>
                              )}
                            </div>
                          </div>
                            </div>
                          );
                        })()}
                      </div>
                    );
                  })()}
                </div>

                <div className="w-full flex justify-center text-[10px] text-slate-500 font-bold mt-7">
                  <span>Paper Feed: {resolvePaperSize(settings.paperSize)}mm POS • Online Ready</span>
                </div>

                <button
                  type="button"
                  onClick={() => setShowReceiptPreviewPopup(false)}
                  className="mt-6 p-2.5 px-6 bg-slate-900 hover:bg-slate-800 text-white font-bold text-xs rounded-xl shadow-md cursor-pointer transition w-full text-center"
                >
                  Tutup Pratinjau
                </button>
              </div>
            </div>
          )}

          {/* TAB 4: PENGARSIPAN DATA & PEMBERSIHAN BERKALA + RESET PABRIK */}
          {settingsInnerTab === 'data' && (
            <div className="space-y-6 font-sans text-xs animate-scaleIn" id="data-archive-cleanup-panel">
              {/* Card 1: Storage Statistics & Overview */}
              <div className="bg-white p-5 rounded-2xl border border-slate-150 shadow-sm space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between border-b border-slate-100 pb-3 gap-2">
                  <div>
                    <h4 className="font-extrabold text-slate-800 text-sm flex items-center gap-2">
                      <span className="text-base">🗄️</span>
                      Kapasitas Penyimpanan &amp; Statistik Data
                    </h4>
                    <p className="text-[10.5px] text-slate-400 mt-0.5">
                      Pantau jumlah rekaman data yang tersimpan di sistem lokal dan status pemakaian memori perangkat.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setStorageStats(LaughDryDatabase.getStorageMetrics());
                      triggerToast("🔄 Statistik kapasitas data diperbarui!");
                    }}
                    className="px-3 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold rounded-xl text-[10.5px] transition self-start sm:self-auto cursor-pointer flex items-center gap-1"
                  >
                    <span>🔄 Refresh Statistik</span>
                  </button>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2.5">
                  <div className="p-3 bg-sky-50/60 border border-sky-100 rounded-xl text-center">
                    <span className="text-[9px] font-bold text-sky-700 uppercase block">Pesanan Aktif</span>
                    <strong className="text-base font-black text-sky-900 font-mono mt-0.5 block">{storageStats.activeOrders}</strong>
                  </div>
                  <div className="p-3 bg-purple-50/60 border border-purple-100 rounded-xl text-center">
                    <span className="text-[9px] font-bold text-purple-700 uppercase block">Diarsipkan</span>
                    <strong className="text-base font-black text-purple-900 font-mono mt-0.5 block">{storageStats.archivedOrders}</strong>
                  </div>
                  <div className="p-3 bg-emerald-50/60 border border-emerald-100 rounded-xl text-center">
                    <span className="text-[9px] font-bold text-emerald-700 uppercase block">Pelanggan</span>
                    <strong className="text-base font-black text-emerald-900 font-mono mt-0.5 block">{storageStats.customers}</strong>
                  </div>
                  <div className="p-3 bg-amber-50/60 border border-amber-100 rounded-xl text-center">
                    <span className="text-[9px] font-bold text-amber-700 uppercase block">Pengeluaran</span>
                    <strong className="text-base font-black text-amber-900 font-mono mt-0.5 block">{storageStats.expenses}</strong>
                  </div>
                  <div className="p-3 bg-slate-50 border border-slate-200 rounded-xl text-center">
                    <span className="text-[9px] font-bold text-slate-600 uppercase block">Absensi</span>
                    <strong className="text-base font-black text-slate-800 font-mono mt-0.5 block">{storageStats.attendance}</strong>
                  </div>
                  <div className="p-3 bg-slate-50 border border-slate-200 rounded-xl text-center">
                    <span className="text-[9px] font-bold text-slate-600 uppercase block">Log Audit</span>
                    <strong className="text-base font-black text-slate-800 font-mono mt-0.5 block">{storageStats.auditLogs}</strong>
                  </div>
                  <div className="p-3 bg-indigo-50/60 border border-indigo-100 rounded-xl text-center">
                    <span className="text-[9px] font-bold text-indigo-700 uppercase block">Memori Lokal</span>
                    <strong className="text-base font-black text-indigo-900 font-mono mt-0.5 block">~{storageStats.storageUsedKb} KB</strong>
                  </div>
                </div>
              </div>

              {/* Card 2: Pengarsipan Transaksi Selesai (Data Archiving) */}
              <div className="bg-white p-5 rounded-2xl border border-slate-150 shadow-sm space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between border-b border-slate-100 pb-3 gap-2">
                  <div>
                    <h4 className="font-extrabold text-slate-800 text-sm flex items-center gap-2">
                      <span className="text-base">📦</span>
                      Pengarsipan Data Pesanan Selesai / Batal
                    </h4>
                    <p className="text-[10.5px] text-slate-400 mt-0.5">
                      Pindahkan pesanan selesai lama ke penyimpanan arsip agar antrean kasir dan kalkulasi laporan tetap cepat dan ringan.
                    </p>
                  </div>
                  <span className="text-[10px] font-black px-2.5 py-1 rounded-full bg-purple-50 text-purple-700 border border-purple-200 self-start sm:self-auto">
                    {archivedOrdersList.length} Pesanan Terarsip
                  </span>
                </div>

                <div className="bg-slate-50 p-4 rounded-xl border border-slate-200 flex flex-col md:flex-row items-stretch md:items-center justify-between gap-4">
                  <div className="space-y-1">
                    <span className="text-[11px] font-bold text-slate-700 block">Kriteria Usia Transaksi untuk Diarsipkan:</span>
                    <p className="text-[10px] text-slate-400">
                      Hanya pesanan berstatus Selesai atau Dibatalkan yang lebih tua dari batas hari yang akan dipindahkan.
                    </p>
                  </div>
                  <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 w-full sm:w-auto">
                    <select
                      value={archiveOlderDays}
                      onChange={(e) => setArchiveOlderDays(Number(e.target.value))}
                      className="w-full sm:w-auto bg-white border border-slate-250 rounded-xl px-3 py-2 text-xs font-bold text-slate-800 outline-none cursor-pointer"
                    >
                      <option value={30}>Lebih dari 30 Hari</option>
                      <option value={60}>Lebih dari 60 Hari</option>
                      <option value={90}>Lebih dari 90 Hari</option>
                      <option value={180}>Lebih dari 180 Hari (6 Bulan)</option>
                    </select>

                    <button
                      type="button"
                      disabled={isArchivingCloud}
                      onClick={async () => {
                        setIsArchivingCloud(true);
                        try {
                          const res = await LaughDryDatabase.archiveCompletedOrdersToFirestore(
                            archiveOlderDays,
                            selectedBranch === 'all' ? undefined : selectedBranch
                          );
                          loadDatabaseState();
                          setArchivedOrdersList(LaughDryDatabase.getArchivedOrders());
                          setStorageStats(LaughDryDatabase.getStorageMetrics());
                          if (res.archivedCount > 0) {
                            triggerToast(`📦 Berhasil memindahkan ${res.archivedCount} pesanan lama ke koleksi Firestore orders_archive!`);
                          } else {
                            triggerToast("ℹ️ Tidak ada pesanan selesai/batal yang memenuhi kriteria usia untuk diarsipkan.");
                          }
                        } catch (err: any) {
                          triggerToast(`⚠️ Gagal mengarsipkan ke Cloud: ${err?.message || err}`);
                        } finally {
                          setIsArchivingCloud(false);
                        }
                      }}
                      className="w-full sm:w-auto justify-center text-center px-4 py-2 bg-purple-600 hover:bg-purple-700 disabled:opacity-60 text-white font-extrabold rounded-xl text-xs transition shadow-sm cursor-pointer whitespace-nowrap active:scale-95 flex items-center gap-1.5"
                    >
                      <span>{isArchivingCloud ? 'Mengarsipkan...' : '📦 Arsipkan ke Firestore'}</span>
                    </button>
                  </div>
                </div>

                <div className="flex flex-col sm:flex-row flex-wrap gap-2 pt-1 w-full">
                  <button
                    type="button"
                    disabled={isBackfillingDailyStats}
                    onClick={async () => {
                      setIsBackfillingDailyStats(true);
                      try {
                        const res = await DailyStatsService.backfillToFirestore({
                          orders: LaughDryDatabase.getOrders(),
                          payments: LaughDryDatabase.getPayments(),
                          expenses: LaughDryDatabase.getExpenses(),
                          timezone: LaughDryDatabase.getSettings().timezone || 'Asia/Jakarta',
                        });
                        const refreshed = await DailyStatsService.getRange(
                          monthlyReportStartDate,
                          monthlyReportEndDate,
                          selectedBranch === 'all' ? undefined : selectedBranch
                        );
                        setDailyStatsRows(refreshed);
                        triggerToast(`📊 Agregat harian dibangun ulang (${res.writtenCount} dokumen daily_stats).`);
                      } catch (err: any) {
                        triggerToast(`⚠️ Gagal membangun ulang daily_stats: ${err?.message || err}`);
                      } finally {
                        setIsBackfillingDailyStats(false);
                      }
                    }}
                    className="w-full sm:w-auto justify-center text-center px-3.5 py-2 bg-sky-50 hover:bg-sky-100 disabled:opacity-60 text-sky-800 font-bold border border-sky-200 rounded-xl text-xs transition flex items-center gap-1.5 cursor-pointer shadow-3xs"
                  >
                    <span>{isBackfillingDailyStats ? 'Menghitung...' : '📊 Bangun Ulang Agregat Harian'}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      const jsonStr = LaughDryDatabase.exportArchivedOrdersJSON();
                      const blob = new Blob([jsonStr], { type: 'application/json' });
                      const url = URL.createObjectURL(blob);
                      const a = document.createElement('a');
                      a.href = url;
                      a.download = `laughdry_arsip_pesanan_${new Date().toISOString().split('T')[0]}.json`;
                      a.click();
                      URL.revokeObjectURL(url);
                      triggerToast("📥 File cadangan arsip berhasil diunduh!");
                    }}
                    className="w-full sm:w-auto justify-center text-center px-3.5 py-2 bg-white hover:bg-slate-50 text-slate-700 font-bold border border-slate-200 rounded-xl text-xs transition flex items-center gap-1.5 cursor-pointer shadow-3xs"
                  >
                    <span>📥 Unduh Backup Arsip (JSON)</span>
                  </button>

                  <label
                    className="w-full sm:w-auto justify-center text-center px-3.5 py-2 bg-white hover:bg-emerald-50 text-emerald-700 hover:text-emerald-800 font-bold border border-emerald-200 rounded-xl text-xs transition flex items-center gap-1.5 cursor-pointer shadow-3xs"
                    title="Unggah dan pulihkan file cadangan arsip pesanan (.json)"
                  >
                    <span>📤 Unggah Backup Arsip (JSON)</span>
                    <input
                      type="file"
                      accept=".json,application/json"
                      onChange={handleImportArchivedJSON}
                      className="hidden"
                    />
                  </label>

                  <button
                    type="button"
                    onClick={async () => {
                      setShowArchivedOrdersModal(true);
                      setIsLoadingArchived(true);
                      try {
                        const page = await LaughDryDatabase.loadArchivedOrdersPage(true, 50);
                        setArchivedHasMore(page.hasMore);
                        setArchivedOrdersList(LaughDryDatabase.getArchivedOrders());
                      } catch (err: any) {
                        triggerToast(`⚠️ Gagal memuat orders_archive: ${err?.message || err}`);
                      } finally {
                        setIsLoadingArchived(false);
                      }
                    }}
                    className="w-full sm:w-auto justify-center text-center px-3.5 py-2 bg-white hover:bg-purple-50 text-purple-700 font-bold border border-purple-200 rounded-xl text-xs transition flex items-center gap-1.5 cursor-pointer shadow-3xs"
                  >
                    <span>📋 Buka &amp; Pulihkan Pesanan Terarsip ({archivedOrdersList.length})</span>
                  </button>
                </div>
              </div>

              {/* Card 3: Pembersihan Berkala (Periodic Cleanup) */}
              <div className="bg-white p-5 rounded-2xl border border-slate-150 shadow-sm space-y-4">
                <div className="border-b border-slate-100 pb-3">
                  <h4 className="font-extrabold text-slate-800 text-sm flex items-center gap-2">
                    <span className="text-base">🧹</span>
                    Pembersihan Data Berkala (Periodic Cleanup)
                  </h4>
                  <p className="text-[10.5px] text-slate-400 mt-0.5">
                    Hapus catatan jejak audit dan riwayat absensi lampau yang sudah kadaluarsa agar aplikasi tetap enteng dan bebas penumpukan cache.
                  </p>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div className="p-4 bg-slate-50 border border-slate-200 rounded-xl space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="font-extrabold text-slate-800 text-xs">Pembersihan Log Audit Aktivitas</span>
                      <span className="text-[10px] text-slate-400 font-mono">{storageStats.auditLogs} Log</span>
                    </div>
                    <p className="text-[10px] text-slate-500 leading-relaxed">
                      Menghapus catatan riwayat aktivitas klik dan mutasi kasir yang berusia lebih dari 30 hari.
                    </p>
                    <button
                      type="button"
                      onClick={() => {
                        const cleaned = LaughDryDatabase.cleanOldAuditLogs(30);
                        loadDatabaseState();
                        triggerToast(cleaned > 0 ? `🧹 Berhasil membersihkan ${cleaned} log lama!` : "Log aktivitas sudah bersih!");
                      }}
                      className="px-3 py-1.5 bg-slate-800 hover:bg-slate-900 text-white font-bold rounded-lg text-xs transition cursor-pointer active:scale-95"
                    >
                      🧹 Bersihkan Log &gt; 30 Hari
                    </button>
                  </div>

                  <div className="p-4 bg-slate-50 border border-slate-200 rounded-xl space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="font-extrabold text-slate-800 text-xs">Pembersihan Riwayat Absensi Lampau</span>
                      <span className="text-[10px] text-slate-400 font-mono">{storageStats.attendance} Rekaman</span>
                    </div>
                    <p className="text-[10px] text-slate-500 leading-relaxed">
                      Menghapus catatan absensi shift karyawan yang telah selesai dan berusia lebih dari 60 hari.
                    </p>
                    <button
                      type="button"
                      onClick={() => {
                        const cleaned = LaughDryDatabase.cleanOldAttendance(60);
                        loadDatabaseState();
                        triggerToast(cleaned > 0 ? `🧼 Berhasil membersihkan ${cleaned} absensi lampau!` : "Riwayat absensi sudah bersih!");
                      }}
                      className="px-3 py-1.5 bg-slate-800 hover:bg-slate-900 text-white font-bold rounded-lg text-xs transition cursor-pointer active:scale-95"
                    >
                      🧼 Bersihkan Absensi &gt; 60 Hari
                    </button>
                  </div>
                </div>
              </div>

              {/* Card 4: FITUR RESET PABRIK (FACTORY RESET) 2 TAHAPAN */}
              <div className="bg-rose-50/70 border border-rose-200 rounded-2xl p-5 shadow-xs space-y-3">
                <div className="flex items-start gap-2.5">
                  <span className="text-xl">🚨</span>
                  <div className="space-y-1">
                    <h4 className="font-black text-rose-900 text-xs uppercase tracking-wider">
                      RESET PABRIK APLIKASI (FACTORY RESET)
                    </h4>
                    <p className="text-[11px] text-rose-700 leading-relaxed">
                      Mengembalikan seluruh aplikasi ke setelan awal bersih (Fresh Slate). Seluruh order antrean, riwayat pelanggan, deposit, pengeluaran, absensi, dan preferensi akan dihapus total. Fitur ini terlindungi dengan <strong>2 tahap konfirmasi</strong> demi keamanan data bisnis Anda.
                    </p>
                  </div>
                </div>

                <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 pt-2 border-t border-rose-200/60">
                  <span className="text-[10px] font-bold text-rose-800">
                    ⚠️ Data yang direset tidak dapat dipulihkan tanpa file backup.
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      setShowFactoryResetStep1(true);
                      setResetConfirmInput('');
                      setResetRiskAgreed(false);
                    }}
                    className="w-full sm:w-auto px-4 py-2 bg-rose-600 hover:bg-rose-700 text-white font-black text-xs rounded-xl shadow-md transition cursor-pointer active:scale-95 whitespace-nowrap flex items-center justify-center gap-1.5"
                  >
                    <span>🚨 Mulai Reset Pabrik Aplikasi</span>
                  </button>
                </div>
              </div>
            </div>
          )}

        </div>
      </div>
    )}

      {/* 6. CASHIER SETUP MANAGEMENT ACCORDION */}
      {activeSubTab === 'cashiers' && (
        <div className="bg-white rounded-2xl border border-slate-150 shadow-sm overflow-hidden mt-4" id="section-cashiers">
          <div className="w-full flex items-center justify-between p-3.5 bg-slate-50 text-left border-b border-slate-150">
            <div className="flex items-center gap-2">
              <span className="text-sm">👥</span>
              <span className="font-extrabold text-slate-800 text-xs uppercase tracking-wider">Atur Akun Kasir</span>
            </div>
          </div>
          <div className="p-4 space-y-6 animate-fadeIn" id="cashier-setup-panel">
          <div className="flex flex-col md:flex-row items-start md:items-center justify-between gap-4">
            <div>
              <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                <Users className="w-4 h-4 text-sky-500 animate-pulse" />
                Sistim Pengaturan & Pembagian Akun Kasir (Karyawan POS)
              </h3>
              <p className="text-[11px] text-slate-500">Mendaftarkan kasir baru, menetapkan password, serta alokasi cabang penugasan shift harian.</p>
            </div>
            <div className="flex flex-wrap gap-2 shrink-0">
              <button
                type="button"
                disabled={isMigratingAuth}
                onClick={async () => {
                  const tenantUid = getTenantOwnerUid();
                  if (!tenantUid || isOfflineSentinelUid(tenantUid)) {
                    triggerToast('⚠️ Hubungkan akun Firebase Owner terlebih dahulu untuk sinkronasi Auth staf.');
                    return;
                  }
                  setIsMigratingAuth(true);
                  try {
                    const summary = await migrateLegacyAccountsToFirebaseAuth(tenantUid);
                    setMigrationSummary(summary);
                    loadDatabaseState();
                    triggerToast(`✅ Migrasi Auth selesai: ${summary.migratedCount} akun baru, ${summary.strippedPasswordCount} password lama dihapus.`);
                  } catch (err: any) {
                    triggerToast(`❌ Gagal migrasi Auth: ${err?.message || err}`);
                  } finally {
                    setIsMigratingAuth(false);
                  }
                }}
                className="flex items-center gap-1 px-2.5 py-1.5 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 text-emerald-700 font-bold rounded-lg text-[10.5px] transition shadow-2xs cursor-pointer disabled:opacity-60"
                id="btn-migrate-staff-auth"
              >
                <Shield className="w-3.5 h-3.5" /> {isMigratingAuth ? 'Menyelaraskan...' : 'Sinkron Auth Staf'}
              </button>
              {!showEditOwner && (
                <button
                  onClick={() => {
                    const owner = users.find(u => u.role === 'owner') || { name: 'Owner', username: 'owner', email: auth.currentUser?.email || '' };
                    setOwnerForm({
                      name: owner.name || 'Owner',
                      username: owner.username || 'owner',
                      email: owner.email || auth.currentUser?.email || ''
                    });
                    setShowEditOwner(true);
                    setShowAddCashier(false);
                  }}
                  className="flex items-center gap-1 px-2.5 py-1.5 bg-slate-900 border border-slate-800 text-sky-400 hover:text-sky-300 font-bold rounded-lg text-[10.5px] transition shadow-2xs cursor-pointer"
                  id="btn-edit-owner-profile"
                >
                  ⚙️ Atur Profil Owner
                </button>
              )}
              {!showAddCashier && (
                <button
                  onClick={() => {
                    setEditingCashierId(null);
                    setCashierForm({ name: '', username: '', password: '', branchId: 'br-1' });
                    setShowAddCashier(true);
                    setShowEditOwner(false);
                  }}
                  className="flex items-center gap-1 px-2.5 py-1.5 bg-sky-500 hover:bg-sky-600 text-slate-950 font-bold rounded-lg text-[10.5px] transition shadow-2xs cursor-pointer"
                  id="btn-add-cashier"
                >
                  <Plus className="w-3.5 h-3.5" /> Tambah Akun Kasir
                </button>
              )}
            </div>
          </div>

          {migrationSummary && (
            <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-3 text-[11px] text-emerald-900 space-y-1">
              <div className="font-bold">Status Sinkronasi Firebase Auth Staf:</div>
              <div>
                Termigrasi baru: <strong>{migrationSummary.migratedCount}</strong> &middot; Sudah aktif: <strong>{migrationSummary.alreadyMigratedCount}</strong> &middot; Password plaintext dibersihkan: <strong>{migrationSummary.strippedPasswordCount}</strong>
              </div>
              {migrationSummary.needsActivationUsernames.length > 0 && (
                <div className="text-amber-800 font-semibold">
                  ⚠️ Perlu aktivasi password (min 6 karakter) lewat tombol Edit untuk: {migrationSummary.needsActivationUsernames.join(', ')}
                </div>
              )}
            </div>
          )}

          {showEditOwner && (
            <form onSubmit={handleSaveOwner} className="bg-slate-950 text-slate-100 p-5 rounded-2xl border border-slate-800 shadow-xl space-y-4 text-xs font-sans animate-scaleIn">
              <div className="flex items-center justify-between border-b border-slate-800 pb-2.5">
                <h4 className="font-bold text-sky-400 text-sm flex items-center gap-2">
                  <span>⚙️ Pengaturan Profil Database Owner</span>
                </h4>
                <button
                  type="button"
                  onClick={() => setShowEditOwner(false)}
                  className="p-1 px-2.5 bg-slate-900 hover:bg-slate-800 text-slate-400 text-[10px] rounded transition cursor-pointer"
                >
                  ✕ Batal
                </button>
              </div>

              <p className="text-slate-400 text-[11px] leading-relaxed">
                Ubah informasi profil owner utama yang terdaftar dalam database pengguna. Autentikasi Owner menggunakan akun Firebase / Google Sign-In tanpa menyimpan password di database.
              </p>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div className="space-y-1">
                  <label className="text-slate-300 font-semibold block">Nama Lengkap Owner:</label>
                  <input
                    type="text"
                    required
                    value={ownerForm.name}
                    onChange={(e) => setOwnerForm({ ...ownerForm, name: e.target.value })}
                    placeholder="Contoh: Andi Owner"
                    className="w-full bg-slate-900 border border-slate-800 rounded-lg p-2.5 text-white focus:border-sky-500 focus:outline-none"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-slate-300 font-semibold block">Username Label:</label>
                  <input
                    type="text"
                    required
                    value={ownerForm.username}
                    onChange={(e) => setOwnerForm({ ...ownerForm, username: e.target.value.toLowerCase().replace(/[^a-z0-9._-]/g, '') })}
                    placeholder="owner"
                    className="w-full bg-slate-900 border border-slate-800 rounded-lg p-2.5 text-white focus:border-sky-500 focus:outline-none"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-slate-300 font-semibold block">E-mail Terdaftar:</label>
                  <input
                    type="email"
                    required
                    value={ownerForm.email}
                    onChange={(e) => setOwnerForm({ ...ownerForm, email: e.target.value })}
                    placeholder="owner@laughdry.co.id"
                    className="w-full bg-slate-900 border border-slate-800 rounded-lg p-2.5 text-white focus:border-sky-500 focus:outline-none"
                  />
                </div>
              </div>

              <div className="flex justify-end gap-2 text-xs pt-2">
                <button
                  type="button"
                  onClick={() => setShowEditOwner(false)}
                  className="px-4 py-2 bg-slate-900 hover:bg-slate-800 text-slate-300 rounded-xl font-semibold transition cursor-pointer"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 bg-sky-400 hover:bg-sky-500 text-slate-950 font-extrabold rounded-xl transition cursor-pointer active:scale-95 shadow-sm"
                >
                  Simpan Profil Owner
                </button>
              </div>
            </form>
          )}

          {showAddCashier && (
            <form onSubmit={handleSaveCashier} className="bg-white p-5 rounded-2xl border border-slate-200 shadow-sm space-y-4 text-xs font-sans">
              <h4 className="font-bold text-slate-800 text-sm">{editingCashierId ? '✏️ Ubah Detail Akun Kasir' : '👥 Registrasi Akun Kasir Baru'}</h4>
              <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
                <div className="space-y-1">
                  <label className="text-slate-500 font-semibold block">Nama Lengkap:</label>
                  <input
                    type="text"
                    required
                    value={cashierForm.name}
                    onChange={(e) => setCashierForm({ ...cashierForm, name: e.target.value })}
                    placeholder="Contoh: Rian Karyawan"
                    className="w-full bg-slate-50 border border-slate-200 rounded-lg p-2.5 focus:border-sky-500 focus:outline-none"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-slate-500 font-semibold block">Username Login:</label>
                  <input
                    type="text"
                    required
                    disabled={!!editingCashierId}
                    value={cashierForm.username}
                    onChange={(e) => setCashierForm({ ...cashierForm, username: e.target.value.toLowerCase().replace(/[^a-z0-9._-]/g, '') })}
                    placeholder="kasir01"
                    className="w-full bg-slate-50 border border-slate-200 rounded-lg p-2.5 focus:border-sky-500 focus:outline-none disabled:opacity-60"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-slate-500 font-semibold block">
                    {editingCashierId ? 'Password Auth (Opsional / Aktivasi):' : 'Password Login (Min 6 Karak):'}
                  </label>
                  <input
                    type="password"
                    required={!editingCashierId}
                    minLength={editingCashierId ? undefined : 6}
                    value={cashierForm.password}
                    onChange={(e) => setCashierForm({ ...cashierForm, password: e.target.value })}
                    placeholder={editingCashierId ? 'Kosongkan jika tetap / Min 6 utk aktivasi' : 'Min 6 karakter'}
                    className="w-full bg-slate-50 border border-slate-200 rounded-lg p-2.5 focus:border-sky-500 focus:outline-none"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-slate-500 font-semibold block">Cabang Kelolaan:</label>
                  <select
                    value={cashierForm.branchId}
                    onChange={(e) => setCashierForm({ ...cashierForm, branchId: e.target.value })}
                    className="w-full bg-slate-50 border border-slate-200 rounded-lg p-2.5 focus:border-sky-500 focus:outline-none font-semibold text-slate-700"
                  >
                    {branches.map(b => (
                      <option key={b.id} value={b.id}>{b.name}</option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="flex justify-end gap-2 text-xs pt-2">
                <button
                  type="button"
                  onClick={() => {
                    setShowAddCashier(false);
                    setEditingCashierId(null);
                  }}
                  className="px-4 py-2 bg-slate-200 hover:bg-slate-300 rounded-xl font-semibold transition"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 bg-sky-500 hover:bg-sky-600 text-slate-950 font-extrabold rounded-xl"
                >
                  {editingCashierId ? 'Simpan Perubahan' : 'Daftarkan Kasir'}
                </button>
              </div>
            </form>
          )}

          <div className="bg-white rounded-2xl border border-slate-100 shadow-sm overflow-hidden text-xs">
            <div className="p-3 bg-slate-50 border-b border-slate-100 font-bold uppercase text-slate-500 text-[10px]">
              Daftar Kasir & Cabang Yang Dikelola
            </div>

            <div className="divide-y divide-slate-100 font-sans">
              {users.filter(u => u.role === 'karyawan').map(u => {
                const br = branches.find(b => b.id === u.branchId);
                return (
                  <div key={u.id} className="p-4 hover:bg-slate-50 transition flex items-center justify-between gap-4">
                    <div className="space-y-1">
                      <div className="flex items-center gap-2">
                        <span className="px-2 py-0.5 bg-sky-50 text-sky-700 border border-sky-200 rounded text-[9px] font-extrabold uppercase">KASIR</span>
                        <strong className="text-slate-800 text-sm">{u.name}</strong>
                      </div>
                      <div className="text-slate-500 text-xs mt-1 flex flex-wrap items-center gap-1.5">
                        <span>Username: <span className="font-mono bg-slate-100 px-1.5 py-0.5 rounded text-slate-700">{u.username}</span></span>
                        <span>&middot;</span>
                        {u.migratedToAuth ? (
                          <span className="px-2 py-0.5 bg-emerald-50 text-emerald-700 border border-emerald-200 rounded-md text-[10px] font-bold">
                            🔒 Firebase Auth Aktif
                          </span>
                        ) : u.needsPasswordActivation ? (
                          <span className="px-2 py-0.5 bg-amber-50 text-amber-700 border border-amber-200 rounded-md text-[10px] font-bold">
                            ⚠️ Perlu Aktivasi Password (Min. 6 Karakter)
                          </span>
                        ) : (
                          <span className="px-2 py-0.5 bg-slate-100 text-slate-600 border border-slate-200 rounded-md text-[10px] font-bold">
                            ⏳ Belum Termigrasi Auth
                          </span>
                        )}
                      </div>
                      <div className="text-slate-500 text-[11px] space-y-0.5 mt-1">
                        <div>🏢 Bekerja di: <strong className="text-slate-700">{br ? br.name : 'Cabang Utama'}</strong></div>
                        <div>🔑 Hak Akses: <strong className="text-indigo-600 font-extrabold">{getOwnerName()}</strong></div>
                      </div>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        onClick={() => startEditCashier(u)}
                        className="p-1 px-2.5 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-lg font-bold flex items-center gap-1 transition"
                      >
                        <Edit2 className="w-3.5 h-3.5" /> Edit
                      </button>
                      <button
                        onClick={() => {
                          if (u.id === 'usr-1') {
                            triggerToast("Tidak dapat menghapus akun owner!");
                          } else {
                            setDeleteConfirmCashier(u);
                          }
                        }}
                        className="p-1 px-2.5 bg-red-50 hover:bg-red-100 text-red-600 rounded-lg font-bold flex items-center gap-1 transition"
                      >
                        <Trash2 className="w-3.5 h-3.5" /> Hapus
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      </div>
    )}

      {/* 7. BRANCH DATABASE MANAGEMENT ACCORDION */}
      {activeSubTab === 'branches' && (
        <div className="bg-white rounded-2xl border border-slate-150 shadow-sm overflow-hidden mt-4" id="section-branches">
          <div className="w-full flex items-center justify-between p-3.5 bg-slate-50 text-left border-b border-slate-150">
            <div className="flex items-center gap-2">
              <span className="text-sm">🏢</span>
              <span className="font-extrabold text-slate-800 text-xs uppercase tracking-wider">Kelola Cabang</span>
            </div>
          </div>
          <div className="p-4 space-y-6 animate-fadeIn" id="branch-setup-panel">
          <div className="flex flex-col md:flex-row items-start md:items-center justify-between gap-4">
            <div>
              <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                <Building className="w-5 h-5 text-sky-500 animate-pulse" />
                Sistem Database & Pengaturan Multi-Outlet Cabang Laundry
              </h3>
              <p className="text-[11px] text-slate-500">Mendaftarkan cabang outlet baru, memposisikan titik alamat fisik, serta merincikan nomor kontak operasional.</p>
            </div>
            {!showAddBranch && (
              <button
                onClick={() => {
                  setEditingBranchId(null);
                  setBranchForm({ name: '', address: '', phone: '' });
                  setShowAddBranch(true);
                }}
                className="px-4 py-2 bg-slate-950 text-sky-400 border border-slate-800 hover:bg-slate-900 hover:text-sky-300 font-extrabold rounded-xl text-xs transition flex items-center gap-2 shadow-sm"
                id="btn-add-branch-tab"
              >
                <Plus className="w-4 h-4" /> Tambah Cabang Baru
              </button>
            )}
          </div>

          {/* ADD / EDIT BRANCH PANEL */}
          {showAddBranch && (
            <div className="bg-white rounded-3xl border border-slate-100 shadow-xl p-6 animate-scaleIn font-sans">
              <div className="flex items-center justify-between border-b border-slate-100 pb-3 mb-5">
                <h4 className="text-xs font-black uppercase text-slate-400 tracking-wider">
                  {editingBranchId ? 'Formulir Sunting Cabang Laundry' : 'Formulir Pendaftaran Cabang Baru'}
                </h4>
                <button
                  onClick={() => {
                    setShowAddBranch(false);
                    setEditingBranchId(null);
                  }}
                  className="p-1 px-2.5 bg-slate-50 hover:bg-slate-100 text-slate-550 text-[10.5px] rounded-lg transition"
                >
                  ✕ Batal
                </button>
              </div>

              <form onSubmit={handleSaveBranch} className="space-y-4">
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div className="space-y-1.5">
                    <label className="text-[10px] font-extrabold uppercase text-slate-500 tracking-wider block" htmlFor="branch-name-input">
                      Nama Cabang/Outlet <span className="text-red-500">*</span>
                    </label>
                    <input
                      type="text"
                      id="branch-name-input"
                      required
                      value={branchForm.name}
                      onChange={(e) => setBranchForm({ ...branchForm, name: e.target.value })}
                      placeholder="Contoh: Cabang Pondok Indah, Cabang Fatmawati"
                      className="w-full p-3 bg-slate-50 border border-slate-200 focus:border-sky-500 rounded-xl text-xs outline-none focus:ring-1 focus:ring-sky-500 transition"
                    />
                  </div>

                  <div className="space-y-1.5">
                    <label className="text-[10px] font-extrabold uppercase text-slate-500 tracking-wider block" htmlFor="branch-phone-input">
                      Nomor Telepon Hubungi <span className="text-red-500">*</span>
                    </label>
                    <input
                      type="text"
                      id="branch-phone-input"
                      required
                      value={branchForm.phone}
                      onChange={(e) => setBranchForm({ ...branchForm, phone: e.target.value })}
                      placeholder="Contoh: 081299887766 atau (021) 7654321"
                      className="w-full p-3 bg-slate-50 border border-slate-200 focus:border-sky-500 rounded-xl text-xs outline-none focus:ring-1 focus:ring-sky-500 transition"
                    />
                  </div>
                </div>

                <div className="space-y-1.5">
                  <label className="text-[10px] font-extrabold uppercase text-slate-500 tracking-wider block" htmlFor="branch-address-input">
                    Alamat Lengkap Outlet <span className="text-red-500">*</span>
                  </label>
                  <textarea
                    id="branch-address-input"
                    required
                    rows={3}
                    value={branchForm.address}
                    onChange={(e) => setBranchForm({ ...branchForm, address: e.target.value })}
                    placeholder="Contoh: Ruko Golden Boulevard Blok C No. 10, Jl. Pahlawan Seribu, BSD City, Tangerang Selatan"
                    className="w-full p-3 bg-slate-50 border border-slate-200 focus:border-sky-500 rounded-xl text-xs outline-none focus:ring-1 focus:ring-sky-500 transition resize-none"
                  />
                </div>

                <div className="bg-slate-100/50 p-4 rounded-2xl border border-slate-200/60 space-y-3 font-sans">
                  <div className="flex items-center justify-between">
                    <span className="text-[10px] font-extrabold uppercase text-slate-600 tracking-wider flex items-center gap-1">
                      📍 Konfigurasi GPS Cabang (Geofencing Presensi)
                    </span>
                    <button
                      type="button"
                      onClick={detectBranchGPS}
                      className="px-3 py-1 bg-sky-50 hover:bg-sky-100 border border-sky-200 text-sky-700 text-[10px] font-black rounded-lg transition-all flex items-center gap-1 cursor-pointer"
                    >
                      📡 Deteksi GPS Saat Ini
                    </button>
                  </div>
                  <div className="grid grid-cols-2 gap-3 text-xs">
                    <div className="space-y-1">
                      <label className="text-[9.5px] font-extrabold text-slate-500 block">Latitude (Lintang)</label>
                      <input
                        type="text"
                        placeholder="Contoh: -6.2730"
                        value={branchForm.latitude}
                        onChange={(e) => setBranchForm({ ...branchForm, latitude: e.target.value })}
                        className="w-full p-2.5 bg-white border border-slate-200 rounded-lg outline-none text-slate-800 text-xs font-mono"
                      />
                    </div>
                    <div className="space-y-1">
                      <label className="text-[9.5px] font-extrabold text-slate-500 block">Longitude (Bujur)</label>
                      <input
                        type="text"
                        placeholder="Contoh: 106.7260"
                        value={branchForm.longitude}
                        onChange={(e) => setBranchForm({ ...branchForm, longitude: e.target.value })}
                        className="w-full p-2.5 bg-white border border-slate-200 rounded-lg outline-none text-slate-800 text-xs font-mono"
                      />
                    </div>
                  </div>
                  
                  {/* Preset coordinates for quick select if GPS sensor is offline/blocked on HP */}
                  <div className="flex flex-wrap gap-1.5 bg-white p-2 rounded-xl border border-slate-150">
                    <span className="text-[8.5px] text-slate-400 font-extrabold w-full mb-0.5">PILIHAN PRESET CEPAT KOORDINAT (HP):</span>
                    {[
                      { name: 'Bintaro S9', lat: -6.2730, lng: 106.7260 },
                      { name: 'Jakarta Sel', lat: -6.2240, lng: 106.8000 },
                      { name: 'Tangerang', lat: -6.1783, lng: 106.6300 },
                      { name: 'Bekasi', lat: -6.2383, lng: 106.9756 },
                      { name: 'Bandung', lat: -6.9175, lng: 107.6191 },
                      { name: 'Surabaya', lat: -7.2575, lng: 112.7521 }
                    ].map(preset => (
                      <button
                        key={preset.name}
                        type="button"
                        onClick={() => {
                          setBranchForm(prev => ({
                            ...prev,
                            latitude: preset.lat.toFixed(6),
                            longitude: preset.lng.toFixed(6)
                          }));
                          triggerToast(`📍 Set preset Cabang: ${preset.name}`);
                        }}
                        className="px-2 py-1 bg-slate-50 hover:bg-slate-100 border border-slate-200 text-slate-700 text-[9px] font-black rounded-lg transition"
                      >
                        {preset.name}
                      </button>
                    ))}
                  </div>
                  <p className="text-[9px] text-slate-400 italic">
                    *Koordinat ini digunakan untuk memastikan kasir melakukan presensi masuk & keluar dekat dari lokasi outlet fisik.
                  </p>
                </div>

                <div className="flex gap-2 justify-end pt-2">
                  <button
                    type="button"
                    onClick={() => {
                      setShowAddBranch(false);
                      setEditingBranchId(null);
                    }}
                    className="px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold rounded-xl text-xs transition"
                  >
                    Batal
                  </button>
                  <button
                    type="submit"
                    className="px-5 py-2 bg-sky-500 hover:bg-sky-605 text-slate-950 font-black rounded-xl text-xs transition shadow-sm"
                  >
                    {editingBranchId ? 'Simpan Perubahan' : 'Daftarkan Cabang'}
                  </button>
                </div>
              </form>
            </div>
          )}

          {/* BRANCH LIST GRID */}
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
            {branches.map((b, idx) => {
              const assignedCashiers = users.filter(u => u.branchId === b.id && u.role === 'karyawan');
              const totalBranchOrders = orders.filter(o => o.branchId === b.id).length;
              return (
                <div key={b.id} className="bg-white rounded-3xl border border-slate-100 p-5 shadow-sm space-y-4 hover:shadow-md transition leading-relaxed relative overflow-hidden flex flex-col justify-between">
                  {/* Visual accent top */}
                  <div className="absolute top-0 left-0 right-0 h-1 bg-gradient-to-r from-sky-400 via-sky-300 to-indigo-400"></div>
                  
                  <div className="space-y-3 pt-2">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <h4 className="text-xs font-extrabold uppercase text-slate-400 tracking-wider text-[9px]">OUTLET / CABANG</h4>
                        <span className="font-bold text-slate-800 text-sm block mt-0.5">{b.name}</span>
                      </div>
                      <span className="px-2 py-0.5 bg-slate-100 text-slate-600 font-mono text-[9px] font-bold rounded">
                        ID: {b.id}
                      </span>
                    </div>

                    <div className="space-y-1.5 text-xs text-slate-500">
                      <div className="flex items-start gap-1.5">
                        <MapPin className="w-3.5 h-3.5 text-slate-400 shrink-0 mt-0.5" />
                        <span>{b.address}</span>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <Phone className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                        <span className="font-mono text-slate-600">{b.phone}</span>
                      </div>
                      {b.latitude && b.longitude ? (
                        <div 
                          style={idx === 0 ? { backgroundColor: '#023535' } : undefined}
                          className={`flex items-center gap-1.5 px-2.5 py-1 rounded-xl border max-w-max text-[9.5px] font-black uppercase tracking-wider ${idx === 0 ? 'text-white border-teal-800' : 'text-emerald-700 bg-emerald-50/85 border-emerald-150'}`}
                        >
                          <span className={`w-1.5 h-1.5 rounded-full animate-pulse ${idx === 0 ? 'bg-teal-400' : 'bg-emerald-500'}`}></span>
                          <span>Geofence GPS: {b.latitude.toFixed(4)}, {b.longitude.toFixed(4)}</span>
                        </div>
                      ) : (
                        <div 
                          style={idx === 0 ? { backgroundColor: '#023535' } : undefined}
                          className={`flex items-center gap-1.5 px-2.5 py-1 rounded-xl border max-w-max text-[9.5px] font-bold uppercase tracking-wider ${idx === 0 ? 'text-white border-teal-800' : 'text-amber-700 bg-amber-50/70 border-amber-150'}`}
                        >
                          <span className={`w-1.5 h-1.5 rounded-full ${idx === 0 ? 'bg-teal-400' : 'bg-amber-450'}`}></span>
                          <span>GPS Tanpa Geofencing</span>
                        </div>
                      )}
                    </div>

                    {/* Stats counters */}
                    <div 
                      style={idx === 0 ? { backgroundColor: '#2a2a98' } : undefined}
                      className={`grid grid-cols-2 gap-2 p-3 rounded-2xl border ${idx === 0 ? 'border-indigo-900 text-white' : 'bg-slate-50/70 border-slate-50'}`}
                    >
                      <div className="text-center md:text-left">
                        <span className={`text-[10px] uppercase font-bold block ${idx === 0 ? 'text-indigo-200' : 'text-slate-400'}`}>Staf Kasir</span>
                        <div className="flex items-center justify-center md:justify-start gap-1 mt-0.5">
                          <Users className={`w-3.5 h-3.5 ${idx === 0 ? 'text-indigo-300' : 'text-sky-400'}`} />
                          <strong className={`text-xs font-mono ${idx === 0 ? 'text-white' : 'text-slate-800'}`}>{assignedCashiers.length} Orang</strong>
                        </div>
                      </div>
                      <div className={`text-center md:text-left border-l pl-3 ${idx === 0 ? 'border-indigo-800' : 'border-slate-150'}`}>
                        <span className={`text-[10px] uppercase font-bold block ${idx === 0 ? 'text-indigo-200' : 'text-slate-400'}`}>Riwayat Nota</span>
                        <div className="flex items-center justify-center md:justify-start gap-1 mt-0.5">
                          <FileText className={`w-3.5 h-3.5 ${idx === 0 ? 'text-indigo-300' : 'text-indigo-400'}`} />
                          <strong className={`text-xs font-mono ${idx === 0 ? 'text-white' : 'text-slate-800'}`}>{totalBranchOrders} Order</strong>
                        </div>
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center gap-2 pt-3 border-t border-slate-50 mt-auto">
                    <button
                      onClick={() => startEditBranch(b)}
                      className="flex-1 py-1.5 bg-slate-50 hover:bg-slate-100 text-slate-700 font-extrabold rounded-lg text-[10px] flex items-center justify-center gap-1 transition"
                    >
                      <Edit2 className="w-3 h-3" /> Edit
                    </button>
                    <button
                      onClick={() => {
                        if (branches.length <= 1) {
                          triggerToast("Tidak dapat menghapus cabang terakhir Anda! Harus ada minimal 1 cabang laundry aktif.");
                        } else {
                          setDeleteConfirmBranch(b);
                        }
                      }}
                      className="flex-1 py-1.5 bg-red-50 hover:bg-red-100 text-red-600 font-bold rounded-lg text-[10px] flex items-center justify-center gap-1 transition"
                    >
                      <Trash2 className="w-3 h-3" /> Hapus
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    )}

      {/* 7.5. CUSTOMER DATABASE & REAL-TIME LOYALTY POINTS AREA */}
      {activeSubTab === 'customers' && (
        <div className="space-y-6 mt-4 animate-fadeIn" id="section-customers">
              {/* Main Table Card */}
          <div className="bg-white rounded-2xl border border-slate-150 shadow-sm overflow-hidden text-slate-800">
            <div className="p-5 border-b border-slate-150 flex flex-col md:flex-row items-start md:items-center justify-between gap-4">
              <h4 className="text-xs font-black text-[#0F172A] uppercase tracking-wider flex items-center gap-1.5">
                <span className="w-1.5 h-1.5 rounded-full bg-sky-500 animate-pulse"></span>
                Tabel Basis Data Pelanggan CRM & Loyalty
              </h4>
              <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5 w-full md:w-auto">
                <div className="relative w-full md:w-80 shrink-0">
                  <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
                  <input
                    type="text"
                    placeholder="Cari nama, HP, atau alamat..."
                    value={ownerCustomerSearch}
                    onChange={(e) => setOwnerCustomerSearch(e.target.value)}
                    className="w-full bg-slate-50 border border-slate-200 pl-9 pr-4 py-1.5 text-xs focus:bg-white focus:outline-none focus:border-sky-500 rounded-lg font-medium text-slate-800"
                  />
                </div>
                
                <div className="flex items-center gap-1.5 shrink-0 bg-slate-50 border border-slate-200 p-1.5 rounded-lg">
                  <span className="text-[10px] font-black uppercase text-slate-400 px-1">Urutan:</span>
                  <select
                    value={ownerCustomerSortBy}
                    onChange={(e) => setOwnerCustomerSortBy(e.target.value as any)}
                    className="bg-transparent border-none text-xs text-slate-700 font-extrabold focus:outline-none cursor-pointer pr-1"
                  >
                    <option value="A-Z">🔤 A-Z (Nama)</option>
                    <option value="Z-A">🔤 Z-A (Nama)</option>
                    <option value="poin">⭐ Poin Terbanyak</option>
                  </select>
                </div>
              </div>
            </div>

            <div className="overflow-x-auto">
              {(() => {
                const query = ownerCustomerSearch.toLowerCase().trim();
                const filtered = customers.filter(c =>
                  (c.name || '').toLowerCase().includes(query) ||
                  (c.phone || '').includes(query) ||
                  (c.address || '').toLowerCase().includes(query)
                );

                if (filtered.length === 0) {
                  return (
                    <table className="w-full text-left border-collapse text-xs">
                      <thead>
                        <tr className="bg-slate-50 select-none text-[10px] font-black uppercase tracking-wider text-slate-500 border-b border-slate-150">
                          <th className="p-4 pl-6">ID Pelanggan</th>
                          <th className="p-4">Nama Pelanggan</th>
                          <th className="p-4">Nomor HP WhatsApp</th>
                          <th className="p-4">Alamat Rumah</th>
                          <th className="p-4 text-right">Saldo Deposit</th>
                          <th className="p-4 text-center text-amber-700">Total Poin</th>
                          <th className="p-4 text-right">Terakhir Aktif</th>
                          <th className="p-4 text-center">Tindakan</th>
                        </tr>
                      </thead>
                      <tbody>
                        <tr>
                          <td colSpan={8} className="p-12 text-center text-slate-400 font-bold">
                            Tidak ada data pelanggan yang cocok dengan saringan filter Anda.
                          </td>
                        </tr>
                      </tbody>
                    </table>
                  );
                }

                const sorted = [...filtered].sort((a, b) => {
                  if (ownerCustomerSortBy === 'A-Z') {
                    return (a.name || '').localeCompare(b.name || '');
                  } else if (ownerCustomerSortBy === 'Z-A') {
                    return (b.name || '').localeCompare(a.name || '');
                  } else if (ownerCustomerSortBy === 'poin') {
                    return (b.loyaltyPoints || 0) - (a.loyaltyPoints || 0);
                  }
                  return 0;
                });

                const visibleSorted = sorted.slice(0, ownerCustomerLimit);
                const hasMore = sorted.length > ownerCustomerLimit;

                return (
                  <>
                    <table className="w-full text-left border-collapse text-xs">
                      <thead>
                        <tr className="bg-slate-50 select-none text-[10px] font-black uppercase tracking-wider text-slate-500 border-b border-slate-150">
                          <th className="p-4 pl-6">ID Pelanggan</th>
                          <th className="p-4">Nama Pelanggan</th>
                          <th className="p-4">Nomor HP WhatsApp</th>
                          <th className="p-4">Alamat Rumah</th>
                          <th className="p-4 text-right">Saldo Deposit</th>
                          <th className="p-4 text-center text-amber-700">Total Poin</th>
                          <th className="p-4 text-right">Terakhir Aktif</th>
                          <th className="p-4 text-center">Tindakan</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 text-slate-700 font-medium">
                        {visibleSorted.map((c, idx) => {
                          let activeStr = 'Baru Terdaftar';
                          try {
                            if (c.lastActive) activeStr = new Date(c.lastActive).toLocaleDateString('id-ID', { dateStyle: 'medium' });
                          } catch(e) {}

                          return (
                            <tr key={c.id || idx} className="hover:bg-slate-50/70 transition duration-155">
                              <td className="p-4 pl-6 font-mono text-[10px] text-slate-455">
                                {c.id}
                              </td>
                              <td className="p-4 font-extrabold text-slate-900 text-xs">
                                {c.name}
                              </td>
                              <td className="p-4 font-mono font-bold text-slate-500">
                                {c.phone || <span className="italic text-slate-305 font-normal">--</span>}
                              </td>
                              <td className="p-4 max-w-[150px] truncate text-slate-500 leading-normal" title={c.address}>
                                {c.address || <span className="italic text-slate-305 font-normal">Belum diisi</span>}
                              </td>
                              <td className="p-4 text-right font-black text-emerald-600">
                                Rp {(c.depositBalance || 0).toLocaleString('id-ID')}
                              </td>
                              <td className="p-4 text-center font-mono">
                                <span className="px-2 py-0.5 bg-amber-500 text-slate-950 border border-amber-600/10 rounded-md text-[9.5px] font-black tracking-wider uppercase inline-flex items-center gap-1 shadow-3xs">
                                  ⭐ {c.loyaltyPoints || 0} Poin
                                </span>
                              </td>
                              <td className="p-4 text-right font-mono text-[10px] text-slate-455">
                                {activeStr}
                              </td>
                              <td className="p-4 text-center">
                                <button
                                  type="button"
                                  onClick={() => {
                                    setEditingCustomer(c);
                                    setEditingCustomerForm({
                                      name: c.name || '',
                                      phone: c.phone || '',
                                      address: c.address || '',
                                      depositBalance: c.depositBalance || 0,
                                      loyaltyPoints: c.loyaltyPoints || 0
                                    });
                                  }}
                                  className="px-2.5 py-1 bg-sky-50 hover:bg-sky-100 text-sky-700 hover:text-sky-800 rounded-lg text-[10px] font-black transition inline-flex items-center gap-1 cursor-pointer active:scale-95 animate-fadeIn"
                                >
                                  <Edit2 className="w-3 h-3" /> Edit CRM
                                </button>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>

                    {hasMore && (
                      <div className="p-4 text-center border-t border-slate-100 bg-slate-50/50">
                        <button
                          type="button"
                          onClick={() => setOwnerCustomerLimit(prev => prev + 50)}
                          className="px-5 py-2 bg-sky-50 hover:bg-sky-100 border border-sky-200 text-sky-800 rounded-xl text-xs font-black transition cursor-pointer"
                        >
                          ➕ Tampilkan Lebih Banyak Pelanggan ({sorted.length - ownerCustomerLimit} Tersisa)
                        </button>
                      </div>
                    )}
                  </>
                );
              })()}
            </div>
          </div>

          {/* EDIT CUSTOMER MODAL (TOP-ALIGNED AS REQUESTED) */}
          {editingCustomer && (
            <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-sm flex items-start justify-center pt-8 sm:pt-16 p-4 z-50 overflow-y-auto animate-fadeIn text-slate-800 font-sans">
              <form onSubmit={handleUpdateCustomer} className="bg-white p-6 rounded-3xl border border-slate-200 shadow-2xl space-y-4 max-w-sm w-full animate-scaleIn">
                <div className="flex items-center justify-between border-b border-slate-100 pb-3">
                  <h4 className="font-extrabold text-slate-900 text-sm flex items-center gap-1.5">
                    <span>✏️ Ubah Informasi Pelanggan</span>
                  </h4>
                  <button
                    type="button"
                    onClick={() => setEditingCustomer(null)}
                    className="text-slate-405 hover:text-slate-650 font-black text-xs cursor-pointer bg-slate-105 h-7 w-7 rounded-full flex items-center justify-center transition-colors"
                  >
                    ✕
                  </button>
                </div>

                <div className="space-y-3.5 text-xs font-semibold text-slate-600">
                  <div className="space-y-1">
                    <label className="block text-slate-500">Nama Pelanggan:</label>
                    <input
                      type="text"
                      required
                      value={editingCustomerForm.name}
                      onChange={(e) => setEditingCustomerForm({ ...editingCustomerForm, name: e.target.value })}
                      className="w-full bg-slate-100 border border-slate-200 rounded-lg p-2 focus:border-indigo-650 focus:outline-none focus:bg-white text-slate-800 font-medium"
                    />
                  </div>

                  <div className="space-y-1">
                    <label className="block text-slate-500">Nomor HP WhatsApp:</label>
                    <input
                      type="text"
                      required
                      value={editingCustomerForm.phone}
                      onChange={(e) => setEditingCustomerForm({ ...editingCustomerForm, phone: e.target.value })}
                      className="w-full bg-slate-100 border border-slate-200 rounded-lg p-2 focus:border-indigo-650 focus:outline-none focus:bg-white text-slate-800 font-mono font-medium"
                    />
                  </div>

                  <div className="space-y-1">
                    <label className="block text-slate-500">Alamat Rumah:</label>
                    <textarea
                      value={editingCustomerForm.address || ''}
                      onChange={(e) => setEditingCustomerForm({ ...editingCustomerForm, address: e.target.value })}
                      rows={2}
                      className="w-full bg-slate-100 border border-slate-200 rounded-lg p-2 focus:border-indigo-650 focus:outline-none focus:bg-white text-slate-800 font-medium"
                    />
                  </div>

                  <div className="grid grid-cols-2 gap-3">
                    <div className="space-y-1">
                      <label className="block text-slate-500">Saldo Deposit (Rp):</label>
                      <input
                        type="number"
                        min="0"
                        required
                        value={editingCustomerForm.depositBalance}
                        onChange={(e) => setEditingCustomerForm({ ...editingCustomerForm, depositBalance: Number(e.target.value) || 0 })}
                        className="w-full bg-slate-100 border border-slate-200 rounded-lg p-2 focus:border-indigo-650 focus:outline-none focus:bg-white text-slate-800 font-mono font-medium"
                      />
                    </div>

                    <div className="space-y-1">
                      <label className="block text-slate-500 text-amber-700 font-bold">Total Poin Loyalitas:</label>
                      <input
                        type="number"
                        min="0"
                        required
                        value={editingCustomerForm.loyaltyPoints}
                        onChange={(e) => {
                          const parsed = Number(e.target.value);
                          setEditingCustomerForm({ ...editingCustomerForm, loyaltyPoints: isNaN(parsed) ? 0 : parsed });
                        }}
                        className="w-full bg-slate-100 border border-amber-300 rounded-lg p-2 focus:border-amber-500 focus:outline-none focus:bg-white text-slate-800 font-mono font-black"
                      />
                    </div>
                  </div>
                </div>

                <div className="flex items-center gap-3 pt-3 border-t border-slate-100">
                  <button
                    type="button"
                    onClick={() => setEditingCustomer(null)}
                    className="flex-1 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold rounded-xl transition"
                  >
                    Batal
                  </button>
                  <button
                    type="submit"
                    className="flex-1 py-2 bg-sky-600 hover:bg-sky-700 text-white font-black rounded-xl transition shadow-sm"
                  >
                    Simpan Perubahan
                  </button>
                </div>
              </form>
            </div>
          )}

          {/* Quick Stats Grid - PLACED AT THE VERY BOTTOM FOR COMPACT LAYOUT */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-4 border-t border-slate-150">
            <div className="p-3 bg-slate-50 border border-slate-200 rounded-xl flex items-center justify-between text-slate-800 shadow-3xs">
              <div>
                <div className="text-[9px] text-[#475569] font-black uppercase tracking-wider">Total Pelanggan CRM</div>
                <div className="text-sm font-black text-slate-900 mt-0.5">{customers.length} Orang</div>
              </div>
              <span className="text-base">👤</span>
            </div>

            <div className="p-3 bg-slate-50 border border-slate-200 rounded-xl flex items-center justify-between text-slate-800 shadow-3xs">
              <div>
                <div className="text-[9px] text-[#475569] font-black uppercase tracking-wider">Total Dana Titipan Deposit</div>
                <div className="text-sm font-black text-emerald-600 mt-0.5">
                  Rp {customers.reduce((acc, c) => acc + (Number(c.depositBalance) || 0), 0).toLocaleString('id-ID')}
                </div>
              </div>
              <span className="text-base text-emerald-600">💸</span>
            </div>

            <div className="p-3 bg-slate-50 border border-slate-200 rounded-xl flex items-center justify-between text-slate-800 shadow-3xs">
              <div>
                <div className="text-[9px] text-[#475569] font-black uppercase tracking-wider">Rata-rata Poin Loyalitas</div>
                <div className="text-sm font-black text-amber-600 mt-0.5">
                  {customers.length > 0
                    ? Math.round(customers.reduce((acc, c) => acc + (Number(c.loyaltyPoints) || 0), 0) / customers.length)
                    : 0} Poin
                </div>
              </div>
              <span className="text-base">⭐</span>
            </div>
          </div>
        </div>
      )}

      {/* 8. REKAP PRESENSI & JAM KERJA KARYAWAN ACCORDION */}
      {activeSubTab === 'attendance' && (
        <div className="bg-white rounded-2xl border border-slate-150 shadow-sm overflow-hidden mt-4" id="section-attendance">
          <div className="w-full flex items-center justify-between p-3.5 bg-slate-50 text-left border-b border-slate-150">
            <div className="flex items-center gap-2">
              <span className="text-sm">📅</span>
              <span className="font-extrabold text-slate-800 text-xs uppercase tracking-wider">Rekap Absensi Karyawan</span>
            </div>
          </div>
          <div className="p-4 space-y-6 animate-fadeIn font-sans">
          {/* Header & Reload */}
          <div className="flex flex-col md:flex-row justify-between items-start md:items-center bg-white p-5 rounded-3xl border border-slate-100 shadow-sm gap-4">
            <div>
              <h2 className="text-lg font-black text-slate-850 flex items-center gap-2">
                <span className="p-1 px-1.5 rounded-lg bg-indigo-500/10 text-indigo-600">📅</span>
                Rekap Presensi & Jam Kerja Karyawan
              </h2>
              <p className="text-xs text-slate-450 mt-0.5">Pantau kesiapan staf outlet, durasi shift kerja, koordinat presensi, dan rekapitulasi harian.</p>
            </div>
            <button
              onClick={() => {
                const records = LaughDryDatabase.getAttendance();
                setAttendanceRecords(records);
                triggerToast("🔄 Data Absensi Karyawan Diperbarui!");
              }}
              className="px-4 py-2 bg-indigo-50 hover:bg-indigo-100 text-indigo-700 font-extrabold text-xs rounded-xl flex items-center gap-1.5 transition active:scale-95"
            >
              🔄 Refresh Data
            </button>
          </div>

          {/* Filters Bar */}
          <div className="bg-white p-5 rounded-3xl border border-slate-100 shadow-sm grid grid-cols-1 md:grid-cols-3 gap-4">
            {/* Branch Dropdown */}
            <div className="space-y-1.5">
              <label className="block text-xs font-black text-slate-500 uppercase">Saring Cabang Outlet</label>
              <select
                value={selectedBranch}
                onChange={(e) => {
                  setSelectedBranch(e.target.value);
                  setAttendanceStaffFilter('all'); // reset staff filter when branch changes
                }}
                className="w-full text-xs p-2.5 bg-slate-50 border border-slate-200 rounded-xl outline-none focus:ring-2 focus:ring-indigo-500 font-semibold"
              >
                <option value="all">Semua Cabang (Seluruh Outlet)</option>
                {branches.map(b => (
                  <option key={b.id} value={b.id}>{b.name}</option>
                ))}
              </select>
            </div>

            {/* Staff Dropdown */}
            <div className="space-y-1.5">
              <label className="block text-xs font-black text-slate-500 uppercase">Nama Karyawan / Kasir</label>
              <select
                value={attendanceStaffFilter}
                onChange={(e) => setAttendanceStaffFilter(e.target.value)}
                className="w-full text-xs p-2.5 bg-slate-50 border border-slate-200 rounded-xl outline-none focus:ring-2 focus:ring-indigo-500 font-semibold"
              >
                <option value="all">Semua Kasir</option>
                {users
                  .filter(u => u.role === 'karyawan' && (selectedBranch === 'all' || u.branchId === selectedBranch))
                  .map(u => (
                    <option key={u.id} value={u.id}>{u.name}</option>
                  ))
                }
              </select>
            </div>

            {/* Status Dropdown */}
            <div className="space-y-1.5">
              <label className="block text-xs font-black text-slate-500 uppercase">Status Kehadiran Sesi</label>
              <select
                value={attendanceStatusFilter}
                onChange={(e) => setAttendanceStatusFilter(e.target.value)}
                className="w-full text-xs p-2.5 bg-slate-50 border border-slate-200 rounded-xl outline-none focus:ring-2 focus:ring-indigo-500 font-semibold"
              >
                <option value="all">Semua Status</option>
                <option value="Hadir">Aktif Bekerja (Check-In)</option>
                <option value="Selesai">Sudah Checkout (Selesai)</option>
                <option value="Ditolak">Presensi Ditolak (Luar Geofence)</option>
              </select>
            </div>
          </div>

          {/* Metrics Summary Row */}
          {(() => {
            // Apply filtering logic
            const filteredRecords = attendanceRecords.filter(r => {
              const matchesBranch = selectedBranch === 'all' || r.branchId === selectedBranch;
              const matchesStaff = attendanceStaffFilter === 'all' || r.userId === attendanceStaffFilter;
              const matchesStatus = attendanceStatusFilter === 'all' || r.status === attendanceStatusFilter;
              return matchesBranch && matchesStaff && matchesStatus;
            });

            const activeWorkingCount = filteredRecords.filter(r => r.status === 'Hadir').length;
            const completedShiftsCount = filteredRecords.filter(r => r.status === 'Selesai').length;
            const rejectedAttemptsCount = filteredRecords.filter(r => r.status === 'Ditolak').length;
            
            const totalMinutesWorked = filteredRecords
              .filter(r => r.status === 'Selesai')
              .reduce((sum, r) => sum + (r.workDuration || 0), 0);
            
            const totalHours = Math.floor(totalMinutesWorked / 60);
            const totalRemainingMinutes = totalMinutesWorked % 60;

            return (
              <>
                <div className="grid grid-cols-1 md:grid-cols-4 gap-6">
                  {/* Metric 1 */}
                  <div className="bg-white rounded-3xl p-5 border border-slate-100 shadow-sm flex items-center justify-between">
                    <div>
                      <span className="text-[10px] font-black uppercase text-slate-400 tracking-wider">staf aktif bekerja</span>
                      <div className="text-2xl font-black text-slate-800 mt-1">{activeWorkingCount} Orang</div>
                      <p className="text-[10.5px] text-slate-400 mt-1">Staf outlet yang saat ini sedang berada di shift aktif.</p>
                    </div>
                    <div className="p-3.5 bg-emerald-50 text-emerald-600 rounded-2xl animate-pulse">
                      <Clock className="w-6 h-6" />
                    </div>
                  </div>

                  {/* Metric 2 */}
                  <div className="bg-white rounded-3xl p-5 border border-slate-100 shadow-sm flex items-center justify-between">
                    <div>
                      <span className="text-[10px] font-black uppercase text-slate-400 tracking-wider">shif selesai</span>
                      <div className="text-2xl font-black text-slate-800 mt-1">{completedShiftsCount} Sesi</div>
                      <p className="text-[10.5px] text-slate-400 mt-1">Sesi kerja harian karyawan yang telah selesai checkout.</p>
                    </div>
                    <div className="p-3.5 bg-indigo-50 text-indigo-600 rounded-2xl">
                      <CheckCircle className="w-6 h-6" />
                    </div>
                  </div>

                  {/* Metric 3 */}
                  <div className="bg-white rounded-3xl p-5 border border-slate-100 shadow-sm flex items-center justify-between">
                    <div>
                      <span className="text-[10px] font-black uppercase text-slate-400 tracking-wider">total akumulasi durasi</span>
                      <div className="text-2xl font-black text-slate-800 mt-1">
                        {totalHours}j {totalRemainingMinutes}m
                      </div>
                      <p className="text-[10.5px] text-slate-400 mt-1">Jumlah jam kerja produktif terakumulasi dari seluruh staf.</p>
                    </div>
                    <div className="p-3.5 bg-amber-50 text-amber-600 rounded-2xl">
                      <TrendingUp className="w-6 h-6" />
                    </div>
                  </div>

                  {/* Metric 4 */}
                  <div className="bg-white rounded-3xl p-5 border border-slate-100 shadow-sm flex items-center justify-between">
                    <div>
                      <span className="text-[10px] font-black uppercase text-rose-500 tracking-wider">upaya ditolak</span>
                      <div className="text-2xl font-black text-rose-600 mt-1">{rejectedAttemptsCount} Kali</div>
                      <p className="text-[10.5px] text-slate-400 mt-1">Upaya absensi di luar geofence / sinyal GPS terlalu lemah.</p>
                    </div>
                    <div className="p-3.5 bg-rose-50 text-rose-600 rounded-2xl">
                      <AlertTriangle className="w-6 h-6" />
                    </div>
                  </div>
                </div>

                {/* Table of Attendance Records */}
                <div className="bg-white rounded-3xl border border-slate-100 shadow-sm overflow-hidden text-slate-800">
                  <div className="p-5 border-b border-slate-100">
                    <h3 className="text-sm font-black text-slate-800 uppercase tracking-wide">Tabel Log Absensi</h3>
                  </div>
                  
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse">
                      <thead>
                        <tr className="bg-slate-50 select-none text-[10px] font-black uppercase tracking-wider text-slate-400 border-b border-slate-100">
                          <th className="p-4 pl-6">Nama Kasir</th>
                          <th className="p-4">Cabang Outlet</th>
                          <th className="p-4">Jam Check-In</th>
                          <th className="p-4">Jam Check-Out</th>
                          <th className="p-4">Durasi Shift</th>
                          <th className="p-4">Catatan Operasional</th>
                          <th className="p-4 pr-6 text-right">Lokasi GPS</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-50 text-xs text-slate-700">
                        {filteredRecords.length === 0 ? (
                          <tr>
                            <td colSpan={7} className="p-8 text-center text-slate-400">
                              Tidak ada log kehadiran karyawan yang cocok dengan kriteria saringan di atas.
                            </td>
                          </tr>
                        ) : (
                          (() => {
                            const attPerPage = 10;
                            const totalAttPages = Math.ceil(filteredRecords.length / attPerPage) || 1;
                            const safeAttPage = Math.min(attendancePage, totalAttPages);
                            const paginatedAtt = filteredRecords.slice((safeAttPage - 1) * attPerPage, safeAttPage * attPerPage);

                            return paginatedAtt.map((r, idx) => {
                            const branchName = branches.find(b => b.id === r.branchId)?.name || 'Cabang Utama';
                            let checkInStr = '⏳--';
                            try { if (r.checkIn) checkInStr = new Date(r.checkIn).toLocaleString('id-ID') + ' WIB'; } catch(e) {}
                            let checkOutStr = '⏳--';
                            try { if (r.checkOut) checkOutStr = new Date(r.checkOut).toLocaleString('id-ID') + ' WIB'; } catch(e) {}
                            
                              return (
                               <tr key={`att-row-${r.id || idx}`} className="hover:bg-slate-50/50 transition border-b border-slate-50">
                                <td className="p-4 pl-6">
                                  <div className="flex items-center gap-2.5">
                                    {r.photoUrl ? (
                                      <CloudImage src={r.photoUrl} alt={r.userName || 'Selfie'} className="w-9 h-9 rounded-full object-cover border border-slate-200 shadow-sm shrink-0" />
                                    ) : (
                                      <div className="w-9 h-9 rounded-full bg-slate-105 flex items-center justify-center font-bold text-[11px] text-slate-600 border border-slate-200 shrink-0">
                                        {r.userName?.charAt(0) || 'K'}
                                      </div>
                                    )}
                                    <div>
                                      <span className="font-extrabold text-slate-800 block leading-tight">{r.userName}</span>
                                      <span className="text-[10px] text-slate-400 font-mono leading-none block mt-1">ID: {r.userId}</span>
                                    </div>
                                  </div>
                                </td>
                                <td className="p-4 font-semibold text-slate-600">
                                  {branchName}
                                </td>
                                <td className="p-4 font-mono text-slate-500 whitespace-nowrap">
                                  {checkInStr}
                                </td>
                                <td className="p-4 font-mono text-slate-500 whitespace-nowrap">
                                  {r.status === 'Ditolak' ? (
                                    <span className="px-2 py-0.5 bg-rose-50 text-rose-600 border border-rose-100 text-[10px] font-bold rounded-lg inline-block">
                                      🚫 Kunjungan Ditolak
                                    </span>
                                  ) : r.status === 'Hadir' ? (
                                    <span className="px-2 py-0.5 bg-emerald-50 text-emerald-600 border border-emerald-100 text-[10px] font-bold rounded-lg animate-pulse inline-block">
                                      Sedang Berjalan
                                    </span>
                                  ) : (
                                    checkOutStr
                                  )}
                                </td>
                                <td className="p-4 font-mono font-bold text-slate-700 whitespace-nowrap">
                                  {r.status === 'Ditolak' ? '🚫 Batal (Ditolak)' : r.status === 'Hadir' ? '⏳ Aktif' : `${Math.floor((r.workDuration || 0) / 60)}j ${(r.workDuration || 0) % 60}m`}
                                </td>
                                <td className="p-4 max-w-sm text-slate-600">
                                  {r.status === 'Ditolak' ? (
                                    <div className="bg-rose-50/70 p-2.5 rounded-xl text-[10px] pr-3 border border-rose-100 text-rose-800 font-medium">
                                      ⚠️ <strong className="font-extrabold uppercase text-[9px] text-rose-900 block pb-0.5">Percobaan Di Luar Jangkauan:</strong>
                                      {r.notes || 'Staf terdeteksi berada di luar jangkauan radius 2 KM cabang.'}
                                    </div>
                                  ) : (
                                    <>
                                      {r.notes && <div className="leading-snug text-[10.5px] text-slate-500 italic pb-1.5 font-medium">💌 {r.notes}</div>}
                                      {(r.startingCashDrawer !== undefined || r.endingCashDrawerInput !== undefined) ? (
                                        <div className="bg-slate-50 p-2.5 rounded-xl text-[10px] font-mono leading-normal text-slate-650 space-y-0.5 border border-slate-100 pr-3">
                                          {r.startingCashDrawer !== undefined && (
                                            <div>• Saldo Kas Awal: <strong className="text-slate-800">Rp {r.startingCashDrawer.toLocaleString('id-ID')}</strong></div>
                                          )}
                                          {r.endingCashDrawerInput !== undefined && (
                                            <div>• Fisik Laci Keluar: <strong className="text-slate-800">Rp {r.endingCashDrawerInput.toLocaleString('id-ID')}</strong></div>
                                          )}
                                          {r.expectedCashBalance !== undefined && (
                                            <div>• Kas Hitung Buku: <strong className="text-slate-800 font-bold">Rp {r.expectedCashBalance.toLocaleString('id-ID')}</strong></div>
                                          )}
                                          {r.cashDifference !== undefined && (
                                            <div className="pt-0.5 mt-1 border-t border-slate-200/50 flex justify-between">
                                              <span>STATUS REKONSILIASI:</span>
                                              <strong className={r.cashDifference === 0 ? "text-emerald-600 font-extrabold bg-emerald-50 px-1 rounded" : "text-rose-600 font-extrabold bg-rose-50 px-1 rounded animate-pulse"}>
                                                {r.cashDifference === 0 ? "✓ COCOK (Rp 0)" : `Rp ${r.cashDifference.toLocaleString('id-ID')}`}
                                              </strong>
                                            </div>
                                          )}
                                          {r.reconciliationNotes && (
                                            <div className="text-[10px] text-rose-600 italic font-sans leading-snug pt-1 font-bold">
                                              ⚠️ Alasan Selisih: {r.reconciliationNotes}
                                            </div>
                                          )}
                                        </div>
                                      ) : (
                                        <span className="text-slate-400 font-sans font-semibold text-[10px] italic">- (Shift lama)</span>
                                      )}
                                    </>
                                  )}
                                </td>
                                <td className="p-4 pr-6 text-right font-mono text-[10.5px] whitespace-nowrap">
                                  {r.latLong ? (
                                    <a 
                                      href={`https://www.google.com/maps/search/?api=1&query=${r.latLong}`}
                                      target="_blank"
                                      rel="noopener noreferrer"
                                      className="inline-flex items-center gap-1 hover:underline text-indigo-600 font-bold bg-indigo-50/50 hover:bg-indigo-50 px-2 py-1 rounded-lg border border-indigo-100 transition-all text-[9.5px]"
                                      title="Klik untuk verifikasi posisi di Google Maps"
                                    >
                                      <span>📍 {r.latLong}</span>
                                      <span className="text-[8.5px] font-sans font-black bg-indigo-600 text-white px-1 py-0.25 rounded">MAP ➔</span>
                                    </a>
                                  ) : (
                                    <span className="text-slate-400">-</span>
                                  )}
                                </td>
                              </tr>
                            );
                          });
                        })()
                        )}
                      </tbody>
                    </table>
                  </div>

                  {/* Attendance Pagination Controls */}
                  {(() => {
                    const attPerPage = 10;
                    const totalAttPages = Math.ceil(filteredRecords.length / attPerPage) || 1;
                    const safeAttPage = Math.min(attendancePage, totalAttPages);
                    if (totalAttPages <= 1) return null;
                    return (
                      <div className="p-3 bg-slate-50 border-t border-slate-100 flex flex-col sm:flex-row items-center justify-between gap-2 text-xs">
                        <span className="text-[10px] text-slate-500 font-bold">
                          Halaman <strong className="text-slate-800">{safeAttPage}</strong> dari <strong className="text-slate-800">{totalAttPages}</strong> ({filteredRecords.length} log)
                        </span>
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => setAttendancePage(prev => Math.max(1, prev - 1))}
                            disabled={safeAttPage <= 1}
                            className={`px-2.5 py-1 rounded-lg text-xs font-bold transition ${
                              safeAttPage <= 1
                                ? 'bg-slate-200 text-slate-400 cursor-not-allowed'
                                : 'bg-white hover:bg-slate-100 text-slate-700 border border-slate-250 cursor-pointer'
                            }`}
                          >
                            ◀ Sebelumnya
                          </button>
                          <span className="px-2 font-mono font-bold text-slate-700 text-xs">
                            {safeAttPage} / {totalAttPages}
                          </span>
                          <button
                            type="button"
                            onClick={() => setAttendancePage(prev => Math.min(totalAttPages, prev + 1))}
                            disabled={safeAttPage >= totalAttPages}
                            className={`px-2.5 py-1 rounded-lg text-xs font-bold transition ${
                              safeAttPage >= totalAttPages
                                ? 'bg-slate-200 text-slate-400 cursor-not-allowed'
                                : 'bg-white hover:bg-slate-100 text-slate-700 border border-slate-250 cursor-pointer'
                            }`}
                          >
                            Berikutnya ▶
                          </button>
                        </div>
                      </div>
                    );
                  })()}
                </div>
              </>
            );
          })()}
          </div>
        </div>
      )}
        </motion.div>
      </AnimatePresence>

      {/* TODAY TRANSACTIONS MODAL */}
      {showTodayTransactionsModal && (
        <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-sm flex items-center justify-center p-4 z-50 animate-fadeIn">
          <div className="bg-white rounded-3xl max-w-4xl w-full border border-slate-200 shadow-2xl flex flex-col max-h-[90vh] overflow-hidden animate-scaleIn font-sans">
            
            {/* Header */}
            <div className="p-6 bg-slate-900 text-white flex items-center justify-between border-b border-slate-800">
              <div>
                <h3 className="text-base font-bold flex items-center gap-2">
                  <TrendingUp className="w-5 h-5 text-emerald-400 animate-pulse" />
                  Rincian Transaksi Hari Ini
                </h3>
              </div>
              <button
                onClick={() => setShowTodayTransactionsModal(false)}
                className="p-1.5 hover:bg-slate-800 rounded-lg text-slate-400 hover:text-white transition"
              >
                ✕ Tutup
              </button>
            </div>

            {/* Total Revenue Summary Bar */}
            <div className="p-4 bg-emerald-50 text-emerald-800 border-b border-emerald-100 flex flex-wrap items-center justify-between gap-2 text-xs font-semibold">
              <div className="flex items-center gap-1.5">
                <span>Total Omzet Lunas Terhitung:</span>
                <strong className="text-emerald-700 font-mono text-sm">
                  Rp {filteredOrders
                    .filter(o => getOrderLocalDate(o.paymentDate || o.createdAt) === activeTodayStr && o.paymentStatus === 'Lunas' && o.status !== OrderStatus.DIBATALKAN && o.status !== OrderStatus.DIHAPUS)
                    .reduce((acc, o) => acc + o.totalAmount, 0)
                    .toLocaleString('id-ID')}
                </strong>
              </div>
            </div>

            <div className="p-6 overflow-y-auto flex-1">
              {(() => {
                const todayLunasOrders = filteredOrders.filter(o => getOrderLocalDate(o.paymentDate || o.createdAt) === activeTodayStr && o.paymentStatus === 'Lunas' && o.status !== OrderStatus.DIBATALKAN && o.status !== OrderStatus.DIHAPUS);
                const itemsPerPage = 5;
                const totalPages = Math.ceil(todayLunasOrders.length / itemsPerPage) || 1;
                const safePage = Math.min(todayTransactionsPage, totalPages);
                const paginatedOrders = todayLunasOrders.slice((safePage - 1) * itemsPerPage, safePage * itemsPerPage);

                if (todayLunasOrders.length === 0) {
                  return (
                    <div className="text-center py-12 text-slate-400 text-xs font-medium">
                      Tidak ada transaksi lunas yang tercatat hari ini.
                    </div>
                  );
                }

                return (
                  <div className="space-y-4">
                    <div className="overflow-x-auto">
                      <table className="w-full text-left border-collapse text-xs">
                        <thead>
                          <tr className="border-b border-slate-200 text-slate-500 font-bold uppercase tracking-wider text-[10px] pb-2">
                            <th className="pb-3 text-left">No Nota</th>
                            <th className="pb-3 text-left">Nama Pelanggan</th>
                            <th className="pb-3 text-left">Layanan Laundry</th>
                            <th className="pb-3 text-center">Status Cucian</th>
                            <th className="pb-3 text-center">Bayar</th>
                            <th className="pb-3 text-right">Biaya Akhir</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 text-slate-700">
                          {paginatedOrders.map(order => {
                            return (
                              <tr key={order.id} className="hover:bg-slate-50/60 transition duration-150 animate-fadeIn">
                                <td className="py-3 font-mono font-bold text-slate-900">{order.invoiceNumber}</td>
                                <td className="py-3 font-medium">
                                  <div>{order.customerName}</div>
                                  <div className="text-[10px] text-slate-400 font-mono">{order.customerPhone}</div>
                                </td>
                                <td className="py-3">
                                  <div className="max-w-[200px] truncate" title={order.items.map(it => `${it.serviceName} (${it.quantity}x)`).join(', ')}>
                                    {order.items.map(it => `${it.serviceName} (${it.quantity}x)`).join(', ')}
                                  </div>
                                </td>
                                <td className="py-3 text-center">
                                  <span className="px-2.5 py-0.5 rounded-full text-[9px] font-black uppercase bg-indigo-50 text-indigo-700">
                                    {order.status}
                                  </span>
                                </td>
                                <td className="py-3 text-center">
                                  <span className={`px-2 py-0.5 rounded text-[9.5px] font-black uppercase ${order.paymentStatus === 'Lunas' ? 'bg-emerald-50 text-emerald-700' : 'bg-rose-50 text-rose-600 border border-rose-150'}`}>
                                    {order.paymentStatus === 'Lunas' ? 'Lunas' : 'Piutang'}
                                  </span>
                                  <span className="text-[10px] block text-slate-400 mt-0.5">{order.paymentMethod}</span>
                                </td>
                                <td className="py-3 text-right font-bold text-slate-850">Rp {order.totalAmount.toLocaleString('id-ID')}</td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>

                    {/* Pagination Nav */}
                    {totalPages > 1 && (
                      <div className="flex flex-col sm:flex-row items-center justify-between gap-3 pt-3 border-t border-slate-100">
                        <div className="text-[10.5px] text-slate-500 font-semibold font-sans">
                          Menampilkan <span className="font-bold text-[#0D1B2A]">{(safePage - 1) * itemsPerPage + 1}-{Math.min(todayLunasOrders.length, safePage * itemsPerPage)}</span> dari <span className="font-bold text-slate-700">{todayLunasOrders.length}</span> transaksi
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0 bg-slate-50 p-1 rounded-xl border border-slate-150">
                          <button
                            type="button"
                            onClick={() => setTodayTransactionsPage(prev => Math.max(1, prev - 1))}
                            className={`w-7 h-7 rounded-lg text-[10px] font-bold transition-all cursor-pointer flex items-center justify-center ${
                              safePage <= 1
                                ? 'text-slate-300 cursor-not-allowed'
                                : 'text-slate-700 hover:bg-white hover:text-black border border-slate-150/40 shadow-2xs bg-white/70 active:scale-90'
                            }`}
                            title="Sebelumnya"
                          >
                            ◀
                          </button>
                          <span className="text-[10.5px] font-extrabold text-[#0D1B2A] px-2 min-w-[40px] text-center font-sans">
                            {safePage} / {totalPages}
                          </span>
                          <button
                            type="button"
                            onClick={() => setTodayTransactionsPage(prev => Math.min(totalPages, prev + 1))}
                            className={`w-7 h-7 rounded-lg text-[10px] font-bold transition-all cursor-pointer flex items-center justify-center ${
                              safePage >= totalPages
                                ? 'text-slate-300 cursor-not-allowed'
                                : 'text-slate-700 hover:bg-white hover:text-black border border-slate-150/40 shadow-2xs bg-white/70 active:scale-90'
                            }`}
                            title="Berikutnya"
                          >
                            ▶
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })()}
            </div>

            {/* Footer Buttons */}
            <div className="p-4 bg-slate-50 border-t border-slate-100 flex justify-end gap-2">
              <button
                onClick={handleDownloadTodayPDF}
                className="px-4 py-2 bg-sky-600 hover:bg-sky-550 text-white rounded-xl text-xs font-black transition flex items-center justify-center gap-1.5 shadow-sm cursor-pointer active:scale-95"
              >
                <FileText className="w-4 h-4" />
                Unduh PDF Harian
              </button>
              <button
                onClick={() => setShowTodayTransactionsModal(false)}
                className="px-4 py-2 bg-slate-950 text-white rounded-xl text-xs font-bold hover:bg-slate-800 transition shadow-sm cursor-pointer active:scale-95"
              >
                Tutup Ringkasan
              </button>
            </div>

          </div>
        </div>
      )}

      {/* PAYMENT METHOD DETAILS MODAL */}
      {selectedPaymentMethodDetails && (
        <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-sm flex items-center justify-center p-4 z-50 animate-fadeIn">
          <div className="bg-white rounded-3xl max-w-4xl w-full border border-slate-200 shadow-2xl flex flex-col max-h-[90vh] overflow-hidden animate-scaleIn font-sans text-slate-800">
            
            {/* Header */}
            <div className="p-6 bg-slate-900 text-white flex items-center justify-between border-b border-slate-800">
              <div>
                <h3 className="text-base font-bold flex items-center gap-2">
                  <span className="p-1 px-1.5 bg-emerald-500/10 text-emerald-400 rounded-lg text-xs">💳</span>
                  Rincian Transaksi Metode: <span className="text-emerald-400">{selectedPaymentMethodDetails}</span>
                </h3>
                <p className="text-[11px] text-slate-400 mt-0.5">
                  Menampilkan seluruh transaksi lunas berbasis pembayaran {selectedPaymentMethodDetails} pada rentang: {paymentStartDate || 'Awal'} s/d {paymentEndDate || 'Akhir'}
                </p>
              </div>
              <button
                onClick={() => setSelectedPaymentMethodDetails(null)}
                className="p-1.5 hover:bg-slate-800 rounded-lg text-slate-400 hover:text-white transition cursor-pointer"
              >
                ✕ Tutup
              </button>
            </div>

            {/* Total Revenue Summary Bar */}
            <div className="grid grid-cols-2 gap-4 p-4.5 bg-slate-50 border-b border-slate-150">
              <div className="bg-white p-3 rounded-xl border border-slate-200">
                <span className="text-[9.5px] font-black uppercase text-slate-405 block tracking-wider">Total Volume Trx</span>
                <strong className="text-sm font-black text-slate-800">
                  {selectedPaymentMethodTransactions.length} Transaksi
                </strong>
              </div>
              <div className="bg-white p-3 rounded-xl border border-slate-200">
                <span className="text-[9.5px] font-black uppercase text-slate-405 block tracking-wider">Total Nominal Lunas</span>
                <strong className="text-sm font-black text-emerald-700 font-mono">
                  Rp {selectedPaymentMethodTransactions.reduce((acc, o) => acc + o.totalAmount, 0).toLocaleString('id-ID')}
                </strong>
              </div>
            </div>

            <div className="p-6 overflow-y-auto flex-1 text-slate-705">
              {(() => {
                const itemsPerPage = 5;
                const totalPages = Math.ceil(selectedPaymentMethodTransactions.length / itemsPerPage) || 1;
                const safePage = Math.min(selectedPaymentMethodPage, totalPages);
                const paginatedTransactions = selectedPaymentMethodTransactions.slice((safePage - 1) * itemsPerPage, safePage * itemsPerPage);

                if (selectedPaymentMethodTransactions.length === 0) {
                  return (
                    <div className="text-center py-12 text-slate-400 text-xs font-medium">
                      Tidak ada transaksi lunas menggunakan metode {selectedPaymentMethodDetails} dalam rentang tanggal terpilih.
                    </div>
                  );
                }

                return (
                  <div className="space-y-4">
                    <div className="overflow-x-auto">
                       <table className="w-full text-left border-collapse text-xs text-slate-700">
                         <thead>
                           <tr className="border-b border-slate-200 text-slate-500 font-bold uppercase tracking-wider text-[10px] pb-2">
                             <th className="pb-3 text-left">No Nota</th>
                             <th className="pb-3 text-left">Nama Pelanggan</th>
                             <th className="pb-3 text-left">Layanan Laundry</th>
                             <th className="pb-3 text-center">Tanggal Bayar</th>
                             <th className="pb-3 text-center">Status Cucian</th>
                             <th className="pb-3 text-right">Biaya Akhir</th>
                           </tr>
                         </thead>
                         <tbody className="divide-y divide-slate-100">
                           {paginatedTransactions.map(order => {
                             return (
                               <tr key={order.id} className="hover:bg-slate-50/60 transition duration-150 animate-fadeIn">
                                 <td className="py-3 font-mono font-bold text-slate-900">{order.invoiceNumber}</td>
                                 <td className="py-3 font-medium">
                                   <div>{order.customerName}</div>
                                   <div className="text-[10px] text-slate-400 font-mono">{order.customerPhone}</div>
                                 </td>
                                 <td className="py-3">
                                   <div className="max-w-[200px] truncate" title={order.items.map(it => `${it.serviceName} (${it.quantity}x)`).join(', ')}>
                                     {order.items.map(it => `${it.serviceName} (${it.quantity}x)`).join(', ')}
                                   </div>
                                 </td>
                                 <td className="py-3 text-center font-mono text-slate-500">
                                   {getOrderLocalDate(order.paymentDate || order.createdAt)}
                                 </td>
                                 <td className="py-3 text-center">
                                   <span className="px-2.5 py-0.5 rounded-full text-[9px] font-black uppercase bg-indigo-50 text-indigo-700">
                                     {order.status}
                                   </span>
                                 </td>
                                 <td className="py-3 text-right font-bold text-slate-850">Rp {order.totalAmount.toLocaleString('id-ID')}</td>
                               </tr>
                             );
                           })}
                         </tbody>
                       </table>
                    </div>

                    {/* Pagination Nav */}
                    {totalPages > 1 && (
                      <div className="flex flex-col sm:flex-row items-center justify-between gap-3 pt-3 border-t border-slate-100">
                        <div className="text-[10.5px] text-slate-500 font-semibold font-sans">
                          Menampilkan <span className="font-bold text-[#0D1B2A]">{(safePage - 1) * itemsPerPage + 1}-{Math.min(selectedPaymentMethodTransactions.length, safePage * itemsPerPage)}</span> dari <span className="font-bold text-slate-700">{selectedPaymentMethodTransactions.length}</span> transaksi
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0 bg-slate-50 p-1 rounded-xl border border-slate-150">
                          <button
                            type="button"
                            onClick={() => setSelectedPaymentMethodPage(prev => Math.max(1, prev - 1))}
                            className={`w-7 h-7 rounded-lg text-[10px] font-bold transition-all cursor-pointer flex items-center justify-center ${
                              safePage <= 1
                                ? 'text-slate-300 cursor-not-allowed'
                                : 'text-slate-700 hover:bg-white hover:text-black border border-slate-150/40 shadow-2xs bg-white/70 active:scale-90'
                            }`}
                            title="Sebelumnya"
                          >
                            ◀
                          </button>
                          <span className="text-[10.5px] font-extrabold text-[#0D1B2A] px-2 min-w-[40px] text-center font-sans">
                            {safePage} / {totalPages}
                          </span>
                          <button
                            type="button"
                            onClick={() => setSelectedPaymentMethodPage(prev => Math.min(totalPages, prev + 1))}
                            className={`w-7 h-7 rounded-lg text-[10px] font-bold transition-all cursor-pointer flex items-center justify-center ${
                              safePage >= totalPages
                                ? 'text-slate-300 cursor-not-allowed'
                                : 'text-slate-700 hover:bg-white hover:text-black border border-slate-150/40 shadow-2xs bg-white/70 active:scale-90'
                            }`}
                            title="Berikutnya"
                          >
                            ▶
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })()}
            </div>

            {/* Footer Buttons */}
            <div className="p-4 bg-slate-50 border-t border-slate-100 flex justify-end">
              <button
                onClick={() => setSelectedPaymentMethodDetails(null)}
                className="px-4 py-2 bg-slate-950 text-white rounded-xl text-xs font-bold hover:bg-slate-800 transition shadow-sm cursor-pointer active:scale-95"
              >
                Tutup Detail
              </button>
            </div>

          </div>
        </div>
      )}
      {showMonthlyRevenueDetail && (
        <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-sm flex items-center justify-center p-4 z-50 animate-fadeIn">
          <div className="bg-white rounded-3xl max-w-4xl w-full border border-slate-200 shadow-2xl flex flex-col max-h-[90vh] overflow-hidden animate-scaleIn font-sans text-slate-800">
            
            {/* Header */}
            <div className="p-6 bg-slate-900 text-white flex items-center justify-between border-b border-slate-800">
              <div>
                <h3 className="text-base font-bold flex items-center gap-2">
                  <TrendingUp className="w-5 h-5 text-emerald-400 animate-pulse" />
                  Log Detail Transaksi Transparan ({monthlyReportStartDate} s.d {monthlyReportEndDate})
                </h3>
                <p className="text-[10px] text-slate-400 mt-1">Menampilkan seluruh transaksi lunas & piutang pada jangka waktu terfilter.</p>
              </div>
              <button
                onClick={() => setShowMonthlyRevenueDetail(false)}
                className="p-1.5 hover:bg-slate-800 rounded-lg text-slate-400 hover:text-white transition cursor-pointer"
              >
                ✕ Tutup
              </button>
            </div>

            {/* Stats Summary Bar */}
            <div className="p-4 bg-emerald-50 text-emerald-800 border-b border-emerald-100 flex flex-wrap items-center justify-between gap-3 text-xs font-semibold">
              <div className="flex items-center gap-4">
                <div>
                  <span>Total Omzet Lunas Terhitung:</span>
                  <strong className="text-emerald-700 font-mono text-sm ml-1.5">
                    Rp {monthlyTransactions
                      .filter(o => o.paymentStatus === 'Lunas')
                      .reduce((acc, o) => acc + o.totalAmount, 0)
                      .toLocaleString('id-ID')}
                  </strong>
                </div>
                <div className="h-4 w-px bg-emerald-250"></div>
                <div>
                  <span>Volume Transaksi:</span>
                  <strong className="text-indigo-700 font-mono text-sm ml-1.5">
                    {monthlyTransactions.length} Order
                  </strong>
                </div>
              </div>
              <div className="flex items-center gap-2 flex-wrap">
                <button
                  type="button"
                  onClick={() => {
                    setReportConfirmAction({
                      type: 'laba_rugi',
                      title: 'Konfirmasi Cetak Laba Rugi (.pdf)',
                      description: `Apakah Anda yakin ingin mencetak dan mengunduh dokumen Laporan Laba Rugi (PDF) resmi untuk periode ${monthlyReportStartDate} s.d ${monthlyReportEndDate}?`,
                      badge: 'Dokumen PDF Resmi',
                      confirmLabel: 'Ya, Unduh Dokumen PDF',
                      icon: '📄',
                      action: () => handleDownloadLunasPDFReport(monthlyReportStartDate, monthlyReportEndDate)
                    });
                  }}
                  className="px-2.5 py-1 bg-sky-600 hover:bg-sky-550 text-white rounded-lg text-[10px] font-black transition cursor-pointer flex items-center gap-1 shadow-sm"
                >
                  📄 Cetak Laba Rugi (.pdf)
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setReportConfirmAction({
                      type: 'ringkasan_omzet',
                      title: 'Konfirmasi Unduh Ringkasan Omzet (.xlsx)',
                      description: `Apakah Anda yakin ingin mengunduh spreadsheet Ringkasan Omzet Transaksi Lunas (.xlsx) untuk periode ${monthlyReportStartDate} s.d ${monthlyReportEndDate}?`,
                      badge: 'Spreadsheet Excel (.xlsx)',
                      confirmLabel: 'Ya, Unduh Ringkasan Omzet',
                      icon: '📊',
                      action: () => handleDownloadLunasSummaryReport(monthlyReportStartDate, monthlyReportEndDate)
                    });
                  }}
                  className="px-2.5 py-1 bg-slate-900 hover:bg-black text-white border border-slate-700/80 rounded-lg text-[10px] font-black transition cursor-pointer flex items-center gap-1 shadow-md"
                >
                  📊 Ringkasan Omzet (.xlsx)
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setReportConfirmAction({
                      type: 'ekspor_excel',
                      title: 'Konfirmasi Ekspor Data Transaksi (.xlsx)',
                      description: `Apakah Anda yakin ingin mengekspor seluruh rincian transaksi (${monthlyTransactions.length} transaksi) periode ${monthlyReportStartDate} s.d ${monthlyReportEndDate} ke file Excel (.xlsx)?`,
                      badge: 'Database Transaksi (.xlsx)',
                      confirmLabel: 'Ya, Ekspor ke Excel',
                      icon: '📥',
                      action: () => handleExportMonthlyExcel()
                    });
                  }}
                  className="px-2.5 py-1 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-[10px] font-black transition cursor-pointer"
                >
                  📥 Ekspor Excel (.xlsx)
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setReportConfirmAction({
                      type: 'laba_rugi',
                      title: 'Konfirmasi Cetak Struk Fisik Transaksi',
                      description: `Apakah Anda yakin ingin mencetak fisik seluruh daftar transaksi (${monthlyTransactions.length} transaksi) periode ${monthlyReportStartDate} s.d ${monthlyReportEndDate} ke printer?`,
                      badge: 'Cetak Struk Fisik',
                      confirmLabel: 'Ya, Cetak ke Printer',
                      icon: '🖨️',
                      action: () => handlePrintMonthlyReport()
                    });
                  }}
                  className="px-2.5 py-1 bg-slate-900 hover:bg-slate-800 text-white rounded-lg text-[10px] font-black transition cursor-pointer"
                >
                  🖨️ Cetak Struk Fisik
                </button>
              </div>
            </div>

            <div className="p-6 overflow-y-auto flex-1 scrollbar-thin">
              {(() => {
                const itemsPerPage = 5;
                const totalPages = Math.ceil(monthlyTransactions.length / itemsPerPage) || 1;
                const safePage = Math.min(monthlyTransactionsPage, totalPages);
                const paginatedTransactions = monthlyTransactions.slice((safePage - 1) * itemsPerPage, safePage * itemsPerPage);

                if (monthlyTransactions.length === 0) {
                  return (
                    <div className="text-center py-12 text-slate-400 text-xs font-medium">
                      Tidak ada transaksi yang tercatat dalam rentang tanggal terpilih.
                    </div>
                  );
                }

                return (
                  <div className="space-y-4">
                    <div className="overflow-x-auto">
                      <table className="w-full text-left border-collapse text-xs">
                        <thead>
                          <tr className="border-b border-slate-200 text-slate-500 font-bold uppercase tracking-wider text-[10px] pb-2">
                            <th className="pb-3 text-left">No Nota</th>
                            <th className="pb-3 text-left">Tanggal</th>
                            <th className="pb-3 text-left">Nama Pelanggan</th>
                            <th className="pb-3 text-left">Layanan Laundry</th>
                            <th className="pb-3 text-center">Status Cucian</th>
                            <th className="pb-3 text-center">Bayar</th>
                            <th className="pb-3 text-right">Biaya Akhir</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 text-slate-700">
                          {paginatedTransactions.map(order => {
                            return (
                              <tr key={order.id} className="hover:bg-slate-50/60 transition duration-150 animate-fadeIn">
                                <td className="py-3 font-mono font-bold text-slate-900">{order.invoiceNumber}</td>
                                <td className="py-3 text-slate-500 font-mono text-[10px]">
                                  {new Date(order.createdAt).toLocaleDateString('id-ID', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })}
                                </td>
                                <td className="py-3 font-medium">
                                  <div>{order.customerName}</div>
                                  <div className="text-[10px] text-slate-400 font-mono">{order.customerPhone}</div>
                                </td>
                                <td className="py-3">
                                  <div className="max-w-[200px] truncate" title={order.items.map(it => `${it.serviceName} (${it.quantity}x)`).join(', ')}>
                                    {order.items.map(it => `${it.serviceName} (${it.quantity}x)`).join(', ')}
                                  </div>
                                </td>
                                <td className="py-3 text-center">
                                  <span className="px-2.5 py-0.5 rounded-full text-[9px] font-black uppercase bg-indigo-50 text-indigo-700">
                                    {order.status}
                                  </span>
                                </td>
                                <td className="py-3 text-center">
                                  <span className={`px-2 py-0.5 rounded text-[9.5px] font-black uppercase ${order.paymentStatus === 'Lunas' ? 'bg-emerald-50 text-emerald-700' : 'bg-rose-50 text-rose-600 border border-rose-150'}`}>
                                    {order.paymentStatus === 'Lunas' ? 'Lunas' : 'Piutang'}
                                  </span>
                                  <span className="text-[10px] block text-slate-400 mt-0.5">{order.paymentMethod}</span>
                                </td>
                                <td className="py-3 text-right font-bold text-slate-850">Rp {order.totalAmount.toLocaleString('id-ID')}</td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>

                    {/* Pagination Nav */}
                    {totalPages > 1 && (
                      <div className="flex flex-col sm:flex-row items-center justify-between gap-3 pt-3 border-t border-slate-100">
                        <div className="text-[10.5px] text-slate-500 font-semibold font-sans">
                          Menampilkan <span className="font-bold text-[#0D1B2A]">{(safePage - 1) * itemsPerPage + 1}-{Math.min(monthlyTransactions.length, safePage * itemsPerPage)}</span> dari <span className="font-bold text-slate-700">{monthlyTransactions.length}</span> transaksi
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0 bg-slate-50 p-1 rounded-xl border border-slate-150">
                          <button
                            type="button"
                            onClick={() => setMonthlyTransactionsPage(prev => Math.max(1, prev - 1))}
                            className={`w-7 h-7 rounded-lg text-[10px] font-bold transition-all cursor-pointer flex items-center justify-center ${
                              safePage <= 1
                                ? 'text-slate-300 cursor-not-allowed'
                                : 'text-slate-700 hover:bg-white hover:text-black border border-slate-150/40 shadow-2xs bg-white/70 active:scale-90'
                            }`}
                            title="Sebelumnya"
                          >
                            ◀
                          </button>
                          <span className="text-[10.5px] font-extrabold text-[#0D1B2A] px-2 min-w-[40px] text-center font-sans">
                            {safePage} / {totalPages}
                          </span>
                          <button
                            type="button"
                            onClick={() => setMonthlyTransactionsPage(prev => Math.min(totalPages, prev + 1))}
                            className={`w-7 h-7 rounded-lg text-[10px] font-bold transition-all cursor-pointer flex items-center justify-center ${
                              safePage >= totalPages
                                ? 'text-slate-300 cursor-not-allowed'
                                : 'text-slate-700 hover:bg-white hover:text-black border border-slate-150/40 shadow-2xs bg-white/70 active:scale-90'
                            }`}
                            title="Berikutnya"
                          >
                            ▶
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })()}
            </div>

            {/* Footer Buttons */}
            <div className="p-4 bg-slate-50 border-t border-slate-100 flex justify-end">
              <button
                onClick={() => setShowMonthlyRevenueDetail(false)}
                className="px-4 py-2 bg-slate-950 text-white rounded-xl text-xs font-bold hover:bg-slate-800 transition cursor-pointer"
              >
                Tutup Log
              </button>
            </div>

          </div>
        </div>
      )}

      {/* Pop-up Konfirmasi Cetak / Unduh Laporan Omzet */}
      {reportConfirmAction && (
        <div className="fixed inset-0 bg-slate-950/70 backdrop-blur-xs flex items-center justify-center p-4 z-[70] animate-fadeIn font-sans">
          <div className="bg-white rounded-3xl max-w-md w-full border border-slate-200 shadow-2xl p-6 text-slate-800 space-y-4 animate-scaleIn">
            <div className="flex items-center gap-3">
              <div className="w-12 h-12 rounded-2xl bg-slate-100 flex items-center justify-center text-2xl shrink-0 border border-slate-200">
                {reportConfirmAction.icon}
              </div>
              <div className="min-w-0 flex-1">
                <span className="text-[9.5px] font-black uppercase tracking-wider text-sky-700 bg-sky-50 px-2 py-0.5 rounded-full border border-sky-100">
                  {reportConfirmAction.badge}
                </span>
                <h4 className="text-sm font-extrabold text-slate-900 mt-1 leading-snug">
                  {reportConfirmAction.title}
                </h4>
              </div>
            </div>

            <div className="p-3.5 bg-slate-50 rounded-2xl border border-slate-150 space-y-2 text-xs">
              <p className="text-slate-650 leading-relaxed font-medium">
                {reportConfirmAction.description}
              </p>
              <div className="flex items-center justify-between pt-2 border-t border-slate-200/70 text-[10.5px]">
                <span className="text-slate-500 font-bold">Periode:</span>
                <span className="font-mono font-extrabold text-slate-800">
                  {reportConfirmAction.type.startsWith('ekspor_opex') 
                    ? `${expenseStartDate} s.d ${expenseEndDate}` 
                    : `${monthlyReportStartDate} s.d ${monthlyReportEndDate}`}
                </span>
              </div>
              <div className="flex items-center justify-between text-[10.5px]">
                <span className="text-slate-500 font-bold">
                  {reportConfirmAction.type.startsWith('ekspor_opex') ? 'Total Pengeluaran:' : 'Total Transaksi:'}
                </span>
                <span className="font-mono font-extrabold text-indigo-700">
                  {reportConfirmAction.type.startsWith('ekspor_opex')
                    ? `${filteredExpenses.length} Catatan (Rp ${filteredExpenses.reduce((s, e) => s + e.amount, 0).toLocaleString('id-ID')})`
                    : `${monthlyTransactions.length} Order`}
                </span>
              </div>
            </div>

            <div className="flex gap-2.5 pt-1">
              <button
                type="button"
                onClick={() => setReportConfirmAction(null)}
                className="flex-1 py-2.5 bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold text-xs rounded-xl transition cursor-pointer"
              >
                Batal
              </button>
              <button
                type="button"
                onClick={() => {
                  const act = reportConfirmAction.action;
                  setReportConfirmAction(null);
                  act();
                }}
                className="flex-1 py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white font-black text-xs rounded-xl shadow-md transition cursor-pointer flex items-center justify-center gap-1.5"
              >
                <span>{reportConfirmAction.confirmLabel}</span>
                <span>➔</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* CASHIER DETAIL & WORK PRODUCTIVITIES MODAL */}
      {selectedActiveCashier && (
        <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-sm flex items-center justify-center p-4 z-50 animate-fadeIn text-slate-800">
          <div className="bg-white rounded-3xl max-w-xl w-full border border-slate-200 shadow-2xl flex flex-col max-h-[90vh] overflow-hidden animate-scaleIn font-sans">
            
            {/* Header */}
            <div className="p-5 bg-gradient-to-r from-slate-900 to-indigo-950 text-white flex items-center justify-between border-b border-slate-800">
              <div className="flex items-center gap-3">
                {selectedActiveCashier.avatar && (selectedActiveCashier.avatar.startsWith('http') || selectedActiveCashier.avatar.startsWith('data:')) ? (
                  <img 
                    src={selectedActiveCashier.avatar} 
                    alt={selectedActiveCashier.name} 
                    className="w-11 h-11 rounded-full border-2 border-indigo-400 bg-slate-800 object-cover shrink-0 shadow-sm" 
                    referrerPolicy="no-referrer"
                  />
                ) : (
                  <div className="w-11 h-11 rounded-full border-2 border-indigo-400 bg-slate-800 flex items-center justify-center text-2xl shrink-0 shadow-sm">
                    {selectedActiveCashier.avatar || '👤'}
                  </div>
                )}
                <div>
                  <h3 className="text-[10px] font-black uppercase tracking-wider text-indigo-300">Staff Performance</h3>
                  <div className="flex items-center gap-2 mt-0.5">
                    <h2 className="text-sm font-extrabold text-white leading-normal truncate">{selectedActiveCashier.name}</h2>
                    <button
                      type="button"
                      onClick={() => setIsStaffIconPickerOpen(!isStaffIconPickerOpen)}
                      className="px-2 py-0.5 bg-indigo-600/90 hover:bg-indigo-500 text-indigo-100 rounded-lg text-[9.5px] font-bold border border-indigo-400/50 transition cursor-pointer flex items-center gap-1 shadow-3xs shrink-0"
                      title="Atur ikon atau avatar staff ini"
                      id="btn-open-staff-icon-picker"
                    >
                      <span>🎨</span>
                      <span>{isStaffIconPickerOpen ? 'Tutup Ikon' : 'Atur Ikon'}</span>
                    </button>
                  </div>
                </div>
              </div>
              <button
                onClick={() => {
                  setSelectedActiveCashier(null);
                  setIsStaffIconPickerOpen(false);
                }}
                className="p-1.5 hover:bg-slate-800 rounded-lg text-slate-450 hover:text-white transition cursor-pointer text-xs font-bold"
              >
                ✕ Tutup
              </button>
            </div>

            {/* Interactive Staff Icon Picker Panel */}
            {isStaffIconPickerOpen && (
              <div className="p-4 bg-slate-900 border-b border-slate-800 text-white space-y-3 animate-fadeIn text-left">
                <div className="flex items-center justify-between pb-1 border-b border-slate-800">
                  <span className="text-[10.5px] font-black uppercase tracking-wider text-indigo-300 flex items-center gap-1.5">
                    <span>🎨</span> Pengaturan Ikon &amp; Avatar Staf ({selectedActiveCashier.name})
                  </span>
                  <span className="text-[9px] text-slate-400">Pilih ikon atau avatar favorit</span>
                </div>

                {/* 1. Emoji Laundry & Profesi */}
                <div className="space-y-1">
                  <span className="text-[9.5px] font-bold text-slate-400 uppercase block">Pilihan Ikon Emoji:</span>
                  <div className="flex flex-wrap gap-1.5 max-h-24 overflow-y-auto p-1 bg-slate-950/60 rounded-xl border border-slate-800">
                    {[
                      '👔', '👕', '🧺', '🧼', '📦', '🚚', '👨‍💼', '👩‍💼', '🧑‍💼', 
                      '⚡', '⭐', '🥇', '🎯', '🚀', '💡', '💎', '🦊', '🦁', 
                      '🐼', '🐱', '🐶', '🌸', '✨', '🏆', '🦸‍♂️', '🦸‍♀️', '🧙‍♂️'
                    ].map((em) => (
                      <button
                        key={em}
                        type="button"
                        onClick={() => {
                          handleUpdateStaffIcon(selectedActiveCashier.id, em);
                        }}
                        className={`w-8 h-8 rounded-xl flex items-center justify-center text-lg transition cursor-pointer active:scale-95 ${
                          selectedActiveCashier.avatar === em
                            ? 'bg-indigo-600 ring-2 ring-white scale-105'
                            : 'bg-slate-800 hover:bg-slate-700'
                        }`}
                        title={`Pilih ikon ${em}`}
                      >
                        {em}
                      </button>
                    ))}
                  </div>
                </div>

                {/* 2. Koleksi Avatar Visual Modern (DiceBear) */}
                <div className="space-y-1">
                  <span className="text-[9.5px] font-bold text-slate-400 uppercase block">Pilihan Avatar Ilustrasi Modern:</span>
                  <div className="flex flex-wrap gap-1.5 max-h-28 overflow-y-auto p-1 bg-slate-950/60 rounded-xl border border-slate-800">
                    {[
                      { name: 'Rian', url: 'https://api.dicebear.com/7.x/adventurer/svg?seed=Rian' },
                      { name: 'Siti', url: 'https://api.dicebear.com/7.x/adventurer/svg?seed=Siti' },
                      { name: 'Andi', url: 'https://api.dicebear.com/7.x/adventurer/svg?seed=Andi' },
                      { name: 'Dewi', url: 'https://api.dicebear.com/7.x/adventurer/svg?seed=Dewi' },
                      { name: 'Alex', url: 'https://api.dicebear.com/7.x/adventurer/svg?seed=Alex' },
                      { name: 'Maya', url: 'https://api.dicebear.com/7.x/lorelei/svg?seed=Maya' },
                      { name: 'Budi', url: 'https://api.dicebear.com/7.x/lorelei/svg?seed=Budi' },
                      { name: 'Spark', url: 'https://api.dicebear.com/7.x/bottts/svg?seed=Spark' },
                      { name: 'Joy', url: 'https://api.dicebear.com/7.x/fun-emoji/svg?seed=Joy' }
                    ].map((av) => (
                      <button
                        key={av.name}
                        type="button"
                        onClick={() => {
                          handleUpdateStaffIcon(selectedActiveCashier.id, av.url);
                        }}
                        className={`p-1 px-1.5 rounded-xl transition cursor-pointer flex items-center gap-1.5 active:scale-95 ${
                          selectedActiveCashier.avatar === av.url
                            ? 'bg-indigo-600 ring-2 ring-white'
                            : 'bg-slate-800 hover:bg-slate-700'
                        }`}
                        title={`Pilih avatar ${av.name}`}
                      >
                        <img src={av.url} alt={av.name} className="w-5 h-5 rounded-full bg-slate-900 object-cover" />
                        <span className="text-[9.5px] font-bold pr-0.5">{av.name}</span>
                      </button>
                    ))}
                  </div>
                </div>

                {/* 3. Input Kustom */}
                <div className="space-y-1 pt-0.5">
                  <span className="text-[9.5px] font-bold text-slate-400 uppercase block">
                    Ketik Ikon Emoji / URL Gambar Kustom:
                  </span>
                  <div className="flex gap-1.5">
                    <input
                      type="text"
                      value={customStaffIconInput}
                      onChange={(e) => setCustomStaffIconInput(e.target.value)}
                      placeholder="Contoh: 🧺 atau https://... atau nama seed"
                      className="flex-1 bg-slate-950 border border-slate-750 rounded-xl px-3 py-1.5 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-indigo-400"
                    />
                    <button
                      type="button"
                      onClick={() => {
                        if (!customStaffIconInput.trim()) return;
                        const val = customStaffIconInput.trim();
                        const finalVal = (val.startsWith('http') || val.length <= 4)
                          ? val
                          : `https://api.dicebear.com/7.x/adventurer/svg?seed=${encodeURIComponent(val)}`;
                        handleUpdateStaffIcon(selectedActiveCashier.id, finalVal);
                        setCustomStaffIconInput('');
                      }}
                      className="px-3 py-1.5 bg-indigo-600 hover:bg-indigo-500 text-white rounded-xl text-xs font-black transition cursor-pointer shrink-0"
                    >
                      Terapkan
                    </button>
                  </div>
                </div>
              </div>
            )}

            {/* Date Pickers Filter Bar */}
            <div className="p-4 bg-indigo-50/70 border-b border-indigo-100/50 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 text-xs">
              <span className="font-extrabold text-slate-705 block">Jangka Waktu Analisa:</span>
              
              <div className="flex items-center gap-2 bg-white px-2.5 py-1 rounded-xl border border-indigo-150 w-full sm:w-auto justify-between">
                <div className="flex items-center gap-1">
                  <span className="text-[9px] font-black text-slate-400">DARI:</span>
                  <input
                    type="date"
                    value={cashierDetailStartDate}
                    onChange={(e) => setCashierDetailStartDate(e.target.value)}
                    className="bg-transparent text-[10.5px] font-bold text-indigo-950 outline-none cursor-pointer focus:ring-0"
                  />
                </div>
                <div className="h-3 w-px bg-slate-200"></div>
                <div className="flex items-center gap-1">
                  <span className="text-[9px] font-black text-slate-400">S/D:</span>
                  <input
                    type="date"
                    value={cashierDetailEndDate}
                    onChange={(e) => setCashierDetailEndDate(e.target.value)}
                    className="bg-transparent text-[10.5px] font-bold text-indigo-950 outline-none cursor-pointer focus:ring-0"
                  />
                </div>
              </div>
            </div>

            {/* Metrics Breakdown Content */}
            <div className="p-6 overflow-y-auto flex-1 space-y-5 scrollbar-thin">
              {(() => {
                const breakdown = getCashierActivityBreakdown(
                  selectedActiveCashier.id,
                  cashierDetailStartDate,
                  cashierDetailEndDate
                );

                const activities = [
                  { 
                    label: "Membuat Transaksi Baru", 
                    count: breakdown.newTransactionsCount, 
                    color: "bg-emerald-500", 
                    textColor: "text-emerald-700",
                    bgClass: "bg-emerald-50/60",
                    borderClass: "border-emerald-100",
                    icon: "📝"
                  },
                  { 
                    label: "Cuci Pakaian", 
                    count: breakdown.cuciCount, 
                    color: "bg-sky-500", 
                    textColor: "text-sky-700",
                    bgClass: "bg-sky-50/60",
                    borderClass: "border-sky-100",
                    icon: "🧼"
                  },
                  { 
                    label: "Setrika / Lipat", 
                    count: breakdown.setrikaCount, 
                    color: "bg-amber-500", 
                    textColor: "text-amber-700",
                    bgClass: "bg-amber-50/60",
                    borderClass: "border-amber-100",
                    icon: "👔"
                  },
                  { 
                    label: "Packing / Pengemasan", 
                    count: breakdown.packingCount, 
                    color: "bg-indigo-500", 
                    textColor: "text-indigo-700",
                    bgClass: "bg-indigo-50/60",
                    borderClass: "border-indigo-100",
                    icon: "📦"
                  },
                  { 
                    label: "Menyelesaikan Layanan (Ambil)", 
                    count: breakdown.selesaiCount, 
                    color: "bg-violet-500", 
                    textColor: "text-violet-700",
                    bgClass: "bg-violet-50/60",
                    borderClass: "border-violet-100",
                    icon: "✅"
                  },
                ];

                return (
                  <div className="space-y-4">
                    {/* Top Total Count Box */}
                    <div className="p-4 bg-slate-900 text-white rounded-2xl flex items-center justify-between">
                      <div>
                        <span className="text-[10px] font-black uppercase text-slate-400 tracking-wider">Total Produktivitas Kerja Beres</span>
                        <h4 className="text-lg font-black font-mono mt-0.5">{breakdown.totalActivities} Operasi Kerja</h4>
                      </div>
                      <span className="p-1 px-3 bg-indigo-600 rounded-full text-[10px] font-black uppercase">
                        Sektor Active
                      </span>
                    </div>

                    <div className="text-xs font-extrabold text-slate-500 uppercase tracking-widest pt-1">
                      Rincian Proses Aktivitas Kerja
                    </div>

                    {/* Progress Metrics list */}
                    <div className="space-y-3">
                      {activities.map((act) => {
                        const percent = breakdown.totalActivities > 0 
                          ? Math.round((act.count / breakdown.totalActivities) * 100) 
                           : 0;

                        // Map activity to actual list
                        let activeList: Order[] = [];
                        if (act.label === "Membuat Transaksi Baru") activeList = breakdown.newTransactionsList || [];
                        else if (act.label === "Cuci Pakaian") activeList = breakdown.cuciList || [];
                        else if (act.label === "Setrika / Lipat") activeList = breakdown.setrikaList || [];
                        else if (act.label === "Packing / Pengemasan") activeList = breakdown.packingList || [];
                        else if (act.label === "Menyelesaikan Layanan (Ambil)") activeList = breakdown.selesaiList || [];

                        const isExpanded = selectedActivityDetailLabel === act.label;

                        return (
                          <div 
                            key={act.label} 
                            onClick={() => setSelectedActivityDetailLabel(isExpanded ? null : act.label)}
                            className={`p-3.5 border ${act.borderClass} ${act.bgClass} hover:shadow-sm active:scale-[0.99] cursor-pointer rounded-2xl flex flex-col gap-1.5 transition-all duration-200`}
                          >
                            <div 
                              className="flex items-center justify-between text-xs select-none"
                            >
                              <span className="font-extrabold flex items-center gap-2 text-slate-800">
                                <span className="text-sm shrink-0">{act.icon}</span>
                                <span>{act.label}</span>
                                <span className="text-[9px] px-1.5 py-0.5 bg-slate-200/80 text-slate-600 rounded-md font-medium">
                                  {isExpanded ? "▲ Tutup" : "▼ Lihat Rincian"}
                                </span>
                              </span>
                              <strong className={`${act.textColor} text-sm font-mono`}>
                                {act.count} <span className="text-[10px] font-semibold text-slate-400">({percent}%)</span>
                              </strong>
                            </div>
                            {/* Bar segment */}
                            <div className="w-full h-2 bg-slate-200/60 rounded-full overflow-hidden">
                              <div 
                                className={`h-full ${act.color} transition-all duration-500`}
                                style={{ width: `${percent}%` }}
                              />
                            </div>

                            {/* Collapsible details of completed transactions */}
                            {isExpanded && (
                              <div 
                                onClick={(e) => e.stopPropagation()} 
                                className="mt-3 pt-2.5 border-t border-slate-200/60 space-y-2 animate-fadeIn cursor-default"
                              >
                                <div className="text-[9.5px] uppercase font-black text-slate-400 tracking-wider mb-1.5 flex items-center justify-between">
                                  <span>DAFTAR TRANSAKSI YANG DITANGANI ({activeList.length})</span>
                                  <span className="text-[8px] font-medium text-slate-400 font-sans italic">*Dideteksi otomatis</span>
                                </div>
                                {activeList.length === 0 ? (
                                  <div className="text-[10px] text-slate-400 italic py-2 text-center bg-white/60 rounded-xl border border-dashed border-slate-200">
                                    Tidak ditemukan rincian transaksi dalam rentang tanggal ini.
                                  </div>
                                ) : (
                                  <div className="max-h-56 overflow-y-auto space-y-1.5 pr-1 scrollbar-thin">
                                    {activeList.map((item) => {
                                      const itemType = (item.items && item.items[0]) ? item.items[0].serviceName : "Layanan Laundry";
                                      return (
                                        <div key={item.id} className="bg-white/80 p-2 rounded-xl border border-slate-150 flex items-center justify-between gap-2 shadow-[2xs] text-[10px] hover:bg-white transition-all">
                                          <div className="min-w-0">
                                            <div className="flex items-center gap-1.5">
                                              <span className="font-extrabold text-slate-900 font-mono text-[10.5px]">#{item.invoiceNumber}</span>
                                              <span className={`text-[8.5px] px-1 py-0.2 rounded-md font-bold uppercase ${
                                                item.status === 'Selesai' ? 'bg-emerald-50 text-emerald-600 border border-emerald-150' : 'bg-indigo-50 text-indigo-600 border border-indigo-150'
                                              }`}>{item.status}</span>
                                            </div>
                                            <div className="text-[9px] text-slate-500 truncate mt-0.5">
                                              Pelanggan: <strong className="text-slate-700">{item.customerName}</strong> • {itemType}
                                            </div>
                                          </div>
                                          <div className="text-right shrink-0">
                                            <strong className="text-slate-800 font-mono">Rp {item.totalAmount.toLocaleString('id-ID')}</strong>
                                            <div className="text-[8px] font-mono text-slate-400 block">{new Date(item.createdAt).toLocaleDateString('id-ID', {day: 'numeric', month: 'short'})}</div>
                                          </div>
                                        </div>
                                      );
                                    })}
                                  </div>
                                )}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                );
              })()}
            </div>

            {/* Footer */}
            <div className="p-4 bg-slate-50 border-t border-slate-100 flex justify-end">
              <button
                onClick={() => setSelectedActiveCashier(null)}
                className="px-4 py-2 bg-[#0D1B2A] hover:bg-slate-800 text-white rounded-xl text-xs font-bold transition cursor-pointer"
              >
                Kembali ke Dashboard
              </button>
            </div>

          </div>
        </div>
      )}

      {/* 1. MODAL DETAIL OMZET AKUMULASI DENGAN DATE PICKER */}
      {showAccumulatedOmzetModal && (
        <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-sm flex items-center justify-center p-4 z-50 animate-fadeIn text-slate-800 font-sans">
          <div className="bg-white rounded-3xl max-w-4xl w-full border border-slate-200 shadow-2xl flex flex-col max-h-[90vh] overflow-hidden animate-scaleIn">
            
            {/* Header */}
            <div className="p-6 bg-indigo-950 text-white flex items-center justify-between border-b border-indigo-900">
              <div>
                <h3 className="text-base font-bold flex items-center gap-2">
                  <DollarSign className="w-5 h-5 text-indigo-400 animate-pulse" />
                  Rincian Omzet Akumulasi (Lunas)
                </h3>
              </div>
              <button
                onClick={() => setShowAccumulatedOmzetModal(false)}
                className="p-1.5 hover:bg-indigo-900 rounded-lg text-indigo-200 hover:text-white transition"
              >
                ✕ Tutup
              </button>
            </div>

            {/* Date Pickers Filter Bar */}
            <div className="p-4 bg-indigo-50 text-indigo-900 border-b border-indigo-100 flex flex-wrap items-center justify-between gap-4 text-xs">
              <div className="flex flex-wrap items-center gap-3">
                <span className="font-extrabold text-indigo-850">📅 Filter Rentang Tanggal:</span>
                <div className="flex items-center gap-1.5 bg-white px-2 py-1 rounded-lg border border-indigo-200">
                  <span className="text-slate-400">Dari:</span>
                  <input
                    type="date"
                    value={accumulatedStartDate}
                    onChange={(e) => setAccumulatedStartDate(e.target.value)}
                    className="bg-transparent font-bold outline-none text-indigo-950 focus:ring-0 text-[11px]"
                  />
                </div>
                <div className="flex items-center gap-1.5 bg-white px-2 py-1 rounded-lg border border-indigo-200">
                  <span className="text-slate-400">Sampai:</span>
                  <input
                    type="date"
                    value={accumulatedEndDate}
                    onChange={(e) => setAccumulatedEndDate(e.target.value)}
                    className="bg-transparent font-bold outline-none text-indigo-950 focus:ring-0 text-[11px]"
                  />
                </div>
              </div>

              {/* Real-time Total sum based on dates */}
              {(() => {
                const filtered = filteredOrders.filter(o => {
                  const oDate = getOrderLocalDate(o.paymentDate || o.createdAt);
                  return oDate >= accumulatedStartDate && oDate <= accumulatedEndDate && o.paymentStatus === 'Lunas' && o.status !== OrderStatus.DIBATALKAN && o.status !== OrderStatus.DIHAPUS;
                });
                const totalFilteredOmzet = filtered.reduce((acc, o) => acc + o.totalAmount, 0);

                return (
                  <div className="flex items-center gap-2 bg-indigo-100 border border-indigo-250 text-indigo-800 px-3 py-1.5 rounded-xl">
                    <span>Total Terfilter:</span>
                    <strong className="text-indigo-950 font-mono text-sm">
                      Rp {totalFilteredOmzet.toLocaleString('id-ID')}
                    </strong>
                    <span className="text-[10px] bg-indigo-200/60 px-1.5 py-0.5 rounded-md font-bold text-indigo-700">{filtered.length} Trx</span>
                  </div>
                );
              })()}
            </div>

            {/* List Body */}
            <div className="p-6 overflow-y-auto flex-1">
              {(() => {
                const filtered = filteredOrders.filter(o => {
                  const oDate = getOrderLocalDate(o.paymentDate || o.createdAt);
                  return oDate >= accumulatedStartDate && oDate <= accumulatedEndDate && o.paymentStatus === 'Lunas' && o.status !== OrderStatus.DIBATALKAN && o.status !== OrderStatus.DIHAPUS;
                });

                const itemsPerPage = 5;
                const totalPages = Math.ceil(filtered.length / itemsPerPage) || 1;
                const safePage = Math.min(accumulatedOmzetPage, totalPages);
                const paginatedOrders = filtered.slice((safePage - 1) * itemsPerPage, safePage * itemsPerPage);

                if (filtered.length === 0) {
                  return (
                    <div className="text-center py-16 text-slate-400 text-xs font-medium">
                      Tidak ada transaksi lunas dalam rentang tanggal terpilih.
                    </div>
                  );
                }

                return (
                  <div className="space-y-4">
                    <div className="overflow-x-auto">
                      <table className="w-full text-left border-collapse text-xs">
                        <thead>
                          <tr className="border-b border-slate-200 text-slate-500 font-bold uppercase tracking-wider text-[10px] pb-2">
                            <th className="pb-3 text-left">No Nota</th>
                            <th className="pb-3 text-left">Tanggal Bayar</th>
                            <th className="pb-3 text-left">Nama Pelanggan</th>
                            <th className="pb-3 text-left">Layanan</th>
                            <th className="pb-3 text-center">Metode</th>
                            <th className="pb-3 text-right">Biaya Akhir</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 text-slate-700">
                          {paginatedOrders.map(order => {
                            const paymentTime = order.paymentDate || order.createdAt;
                            return (
                              <tr key={order.id} className="hover:bg-slate-50/60 transition duration-150 animate-fadeIn">
                                <td className="py-3 font-mono font-bold text-slate-900">{order.invoiceNumber}</td>
                                <td className="py-3 text-[10px] text-slate-500">
                                  {new Date(paymentTime).toLocaleString('id-ID', { dateStyle: 'medium', timeStyle: 'short' })}
                                </td>
                                <td className="py-3 font-medium">
                                  <div>{order.customerName}</div>
                                  <div className="text-[10px] text-slate-400 font-mono">{order.customerPhone}</div>
                                </td>
                                <td className="py-3">
                                  <div className="max-w-[180px] truncate" title={order.items.map(it => `${it.serviceName} (${it.quantity}x)`).join(', ')}>
                                    {order.items.map(it => `${it.serviceName} (${it.quantity}x)`).join(', ')}
                                  </div>
                                </td>
                                <td className="py-3 text-center whitespace-nowrap">
                                  <span className="px-2 py-0.5 rounded bg-slate-100 border border-slate-200 text-[9px] font-bold uppercase text-slate-600">
                                    {order.paymentMethod}
                                  </span>
                                </td>
                                <td className="py-3 text-right font-bold text-slate-850">Rp {order.totalAmount.toLocaleString('id-ID')}</td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>

                    {/* Pagination Nav */}
                    {totalPages > 1 && (
                      <div className="flex flex-col sm:flex-row items-center justify-between gap-3 pt-3 border-t border-slate-100">
                        <div className="text-[10.5px] text-slate-500 font-semibold font-sans">
                          Menampilkan <span className="font-bold text-[#0D1B2A]">{(safePage - 1) * itemsPerPage + 1}-{Math.min(filtered.length, safePage * itemsPerPage)}</span> dari <span className="font-bold text-slate-700">{filtered.length}</span> transaksi
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0 bg-slate-50 p-1 rounded-xl border border-slate-150">
                          <button
                            type="button"
                            onClick={() => setAccumulatedOmzetPage(prev => Math.max(1, prev - 1))}
                            className={`w-7 h-7 rounded-lg text-[10px] font-bold transition-all cursor-pointer flex items-center justify-center ${
                              safePage <= 1
                                ? 'text-slate-300 cursor-not-allowed'
                                : 'text-slate-700 hover:bg-white hover:text-black border border-slate-150/40 shadow-2xs bg-white/70 active:scale-90'
                            }`}
                            title="Sebelumnya"
                          >
                            ◀
                          </button>
                          <span className="text-[10.5px] font-extrabold text-[#0D1B2A] px-2 min-w-[40px] text-center font-sans">
                            {safePage} / {totalPages}
                          </span>
                          <button
                            type="button"
                            onClick={() => setAccumulatedOmzetPage(prev => Math.min(totalPages, prev + 1))}
                            className={`w-7 h-7 rounded-lg text-[10px] font-bold transition-all cursor-pointer flex items-center justify-center ${
                              safePage >= totalPages
                                ? 'text-slate-300 cursor-not-allowed'
                                : 'text-slate-700 hover:bg-white hover:text-black border border-slate-150/40 shadow-2xs bg-white/70 active:scale-90'
                            }`}
                            title="Berikutnya"
                          >
                            ▶
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })()}
            </div>

            {/* Footer */}
            <div className="p-4 bg-slate-50 border-t border-slate-100 flex justify-between items-center sm:flex-row flex-col gap-3">
              <div className="flex items-center gap-2 w-full sm:w-auto">
                <button
                  onClick={() => handleDownloadLunasPDFReport(accumulatedStartDate, accumulatedEndDate)}
                  className="w-full sm:w-auto px-4 py-2 bg-sky-600 hover:bg-sky-550 text-white rounded-xl text-xs font-black transition cursor-pointer flex items-center justify-center gap-1.5 active:scale-95 shadow-sm"
                >
                  <FileText className="w-4 h-4" />
                  Unduh Laporan PDF
                </button>
                <button
                  onClick={() => handleDownloadLunasSummaryReport(accumulatedStartDate, accumulatedEndDate)}
                  className="w-full sm:w-auto px-4 py-2 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl text-xs font-extrabold transition cursor-pointer flex items-center justify-center gap-1.5 active:scale-95 shadow-sm"
                >
                  <Download className="w-4 h-4" />
                  Unduh Excel (.xlsx)
                </button>
              </div>
              <button
                onClick={() => setShowAccumulatedOmzetModal(false)}
                className="w-full sm:w-auto px-5 py-2 bg-slate-950 text-white rounded-xl text-xs font-bold hover:bg-slate-800 transition cursor-pointer active:scale-95"
              >
                Tutup
              </button>
            </div>

          </div>
        </div>
      )}

      {/* 2. MODAL DETAIL PIUTANG PELANGGAN YANG MASIH ADA */}
      {showPiutangModal && (
        <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-sm flex items-center justify-center p-4 z-50 animate-fadeIn text-slate-800 font-sans">
          <div className="bg-white rounded-3xl max-w-4xl w-full border border-slate-200 shadow-2xl flex flex-col max-h-[90vh] overflow-hidden animate-scaleIn">
            
            {/* Header */}
            <div className="p-6 bg-rose-950 text-white flex items-center justify-between border-b border-rose-900">
              <div>
                <h3 className="text-base font-bold flex items-center gap-2">
                  <TrendingDown className="w-5 h-5 text-rose-400 animate-pulse" />
                  Rincian Piutang Pelanggan (Belum Lunas)
                </h3>
              </div>
              <button
                onClick={() => setShowPiutangModal(false)}
                className="p-1.5 hover:bg-rose-900 rounded-lg text-rose-200 hover:text-white transition"
              >
                ✕ Tutup
              </button>
            </div>

            {/* Summary Bar */}
            <div className="p-4 bg-rose-50 text-rose-900 border-b border-rose-100 flex items-center justify-between gap-4 text-xs">
              <div className="flex items-center gap-1.5">
                <span className="font-extrabold text-rose-850">⚠️ Status Piutang Aktif</span>
              </div>
              <div className="flex items-center gap-2 bg-rose-100 border border-rose-250 text-rose-800 px-3 py-1.5 rounded-xl">
                <span>Total Buku Piutang Berjalan:</span>
                <strong className="text-rose-950 font-mono text-sm">
                  Rp {totalPiutang.toLocaleString('id-ID')}
                </strong>
                <span className="text-[10px] bg-rose-200/60 px-1.5 py-0.5 rounded-md font-bold text-rose-700">
                  {filteredOrders.filter(o => o.paymentStatus !== 'Lunas' && o.status !== OrderStatus.DIBATALKAN && o.status !== OrderStatus.DIHAPUS).length} Transaksi
                </span>
              </div>
            </div>

            {/* List Body */}
            <div className="p-6 overflow-y-auto flex-1">
              {(() => {
                const unfulfilled = filteredOrders.filter(o => o.paymentStatus !== 'Lunas' && o.status !== OrderStatus.DIBATALKAN && o.status !== OrderStatus.DIHAPUS);

                const itemsPerPage = 5;
                const totalPages = Math.ceil(unfulfilled.length / itemsPerPage) || 1;
                const safePage = Math.min(piutangPage, totalPages);
                const paginatedOrders = unfulfilled.slice((safePage - 1) * itemsPerPage, safePage * itemsPerPage);

                if (unfulfilled.length === 0) {
                  return (
                    <div className="text-center py-16 text-slate-400 text-xs font-medium">
                      Hebat! Seluruh piutang pelanggan lunas terbayar 🎉
                    </div>
                  );
                }

                return (
                  <div className="space-y-4">
                    <div className="overflow-x-auto">
                      <table className="w-full text-left border-collapse text-xs">
                        <thead>
                          <tr className="border-b border-slate-200 text-slate-500 font-bold uppercase tracking-wider text-[10px] pb-2">
                            <th className="pb-3 text-left">No Nota</th>
                            <th className="pb-3 text-left">Tanggal Masuk</th>
                            <th className="pb-3 text-left">Nama Pelanggan</th>
                            <th className="pb-3 text-left">Layanan</th>
                            <th className="pb-3 text-center">Status Cucian</th>
                            <th className="pb-3 text-center font-bold text-rose-600">Terutang</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 text-slate-700">
                          {paginatedOrders.map(order => {
                            return (
                              <tr key={order.id} className="hover:bg-slate-50/60 transition duration-150 animate-fadeIn">
                                <td className="py-3 font-mono font-bold text-slate-900">{order.invoiceNumber}</td>
                                <td className="py-3 text-[10px] text-slate-500">
                                  {new Date(order.createdAt).toLocaleString('id-ID', { dateStyle: 'medium', timeStyle: 'short' })}
                                </td>
                                <td className="py-3 font-medium">
                                  <div>{order.customerName}</div>
                                  <div className="text-[10px] text-rose-600 font-mono font-semibold flex items-center gap-1.5 mt-0.5">
                                    <span>📞 {order.customerPhone}</span>
                                    <a 
                                      href={`https://wa.me/${order.customerPhone.replace(/[^0-9]/g, '')}`} 
                                      target="_blank" 
                                      rel="noreferrer" 
                                      className="px-1 py-0.5 bg-emerald-50 text-emerald-700 rounded border border-emerald-150 text-[8px] active:scale-95 font-bold uppercase cursor-pointer"
                                      title="Hubungi via WA"
                                    >
                                      WA ➔
                                    </a>
                                  </div>
                                </td>
                                <td className="py-3">
                                  <div className="max-w-[180px] truncate" title={order.items.map(it => `${it.serviceName} (${it.quantity}x)`).join(', ')}>
                                    {order.items.map(it => `${it.serviceName} (${it.quantity}x)`).join(', ')}
                                  </div>
                                </td>
                                <td className="py-3 text-center">
                                  <div className="flex flex-col items-center gap-1">
                                    <span className={`px-2 py-0.5 text-[8.5px] font-extrabold uppercase rounded border ${
                                      order.status === OrderStatus.DISERAHKAN_BELUM_LUNAS || order.itemHandedOver
                                        ? 'bg-orange-100 text-orange-900 border-orange-300'
                                        : 'bg-amber-50 text-amber-700 border-amber-150'
                                    }`}>
                                      {order.status}
                                    </span>
                                    {(order.status === OrderStatus.DISERAHKAN_BELUM_LUNAS || order.itemHandedOver) ? (
                                      <span className="text-[8px] font-black text-orange-700 bg-orange-50 px-1.5 py-0.25 rounded border border-orange-200">
                                        📤 Barang Keluar ({order.handoverMethod || 'Diambil'})
                                      </span>
                                    ) : (
                                      <span className="text-[8px] font-bold text-slate-400">
                                        🏠 Barang Masih di Laundry
                                      </span>
                                    )}
                                  </div>
                                </td>
                                <td className="py-3 text-right font-black text-rose-600">Rp {order.totalAmount.toLocaleString('id-ID')}</td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>

                    {/* Pagination Nav */}
                    {totalPages > 1 && (
                      <div className="flex flex-col sm:flex-row items-center justify-between gap-3 pt-3 border-t border-slate-100">
                        <div className="text-[10.5px] text-slate-500 font-semibold font-sans">
                          Menampilkan <span className="font-bold text-rose-950">{(safePage - 1) * itemsPerPage + 1}-{Math.min(unfulfilled.length, safePage * itemsPerPage)}</span> dari <span className="font-bold text-slate-700">{unfulfilled.length}</span> piutang
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0 bg-slate-50 p-1 rounded-xl border border-slate-150">
                          <button
                            type="button"
                            onClick={() => setPiutangPage(prev => Math.max(1, prev - 1))}
                            className={`w-7 h-7 rounded-lg text-[10px] font-bold transition-all cursor-pointer flex items-center justify-center ${
                              safePage <= 1
                                ? 'text-slate-300 cursor-not-allowed'
                                : 'text-slate-700 hover:bg-white hover:text-black border border-slate-150/40 shadow-2xs bg-white/70 active:scale-90'
                            }`}
                            title="Sebelumnya"
                          >
                            ◀
                          </button>
                          <span className="text-[10.5px] font-extrabold text-[#0D1B2A] px-2 min-w-[40px] text-center font-sans">
                            {safePage} / {totalPages}
                          </span>
                          <button
                            type="button"
                            onClick={() => setPiutangPage(prev => Math.min(totalPages, prev + 1))}
                            className={`w-7 h-7 rounded-lg text-[10px] font-bold transition-all cursor-pointer flex items-center justify-center ${
                              safePage >= totalPages
                                ? 'text-slate-300 cursor-not-allowed'
                                : 'text-slate-700 hover:bg-white hover:text-black border border-slate-150/40 shadow-2xs bg-white/70 active:scale-90'
                            }`}
                            title="Berikutnya"
                          >
                            ▶
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })()}
            </div>

            {/* Footer */}
            <div className="p-4 bg-slate-50 border-t border-slate-100 flex justify-end">
              <button
                onClick={() => setShowPiutangModal(false)}
                className="px-4 py-2 bg-slate-950 text-white rounded-xl text-xs font-bold hover:bg-slate-800 transition cursor-pointer active:scale-95"
              >
                Tutup
              </button>
            </div>

          </div>
        </div>
      )}

      {/* 3. MODAL DETAIL PENGELUARAN (OPEX) DENGAN DATE PICKER */}
      {showOPEXModal && (
        <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-sm flex items-center justify-center p-4 z-50 animate-fadeIn text-slate-800 font-sans">
          <div className="bg-white rounded-3xl max-w-4xl w-full border border-slate-200 shadow-2xl flex flex-col max-h-[90vh] overflow-hidden animate-scaleIn">
            
            {/* Header */}
            <div className="p-6 bg-red-950 text-white flex items-center justify-between border-b border-red-900">
              <div>
                <h3 className="text-base font-bold flex items-center gap-2">
                  <TrendingDown className="w-5 h-5 text-red-400 animate-pulse" />
                  Rincian Pengeluaran Operasional (OPEX)
                </h3>
              </div>
              <button
                onClick={() => setShowOPEXModal(false)}
                className="p-1.5 hover:bg-red-900 rounded-lg text-red-200 hover:text-white transition"
              >
                ✕ Tutup
              </button>
            </div>

            {/* Date Pickers Filter Bar */}
            <div className="p-4 bg-red-50 text-red-900 border-b border-red-100 flex flex-wrap items-center justify-between gap-4 text-xs">
              <div className="flex flex-wrap items-center gap-3">
                <span className="font-extrabold text-red-850">📅 Filter Rentang Tanggal:</span>
                <div className="flex items-center gap-1.5 bg-white px-2 py-1 rounded-lg border border-red-200">
                  <span className="text-slate-400">Dari:</span>
                  <input
                    type="date"
                    value={opexFilterStartDate}
                    onChange={(e) => setOpexFilterStartDate(e.target.value)}
                    className="bg-transparent font-bold outline-none text-red-950 focus:ring-0 text-[11px]"
                  />
                </div>
                <div className="flex items-center gap-1.5 bg-white px-2 py-1 rounded-lg border border-red-200">
                  <span className="text-slate-400">Sampai:</span>
                  <input
                    type="date"
                    value={opexFilterEndDate}
                    onChange={(e) => setOpexFilterEndDate(e.target.value)}
                    className="bg-transparent font-bold outline-none text-red-950 focus:ring-0 text-[11px]"
                  />
                </div>
              </div>

              {/* Real-time Total sum based on dates */}
              {(() => {
                const startLimit = opexFilterStartDate;
                const endLimit = opexFilterEndDate + 'T23:59:59';
                const filtered = expenses.filter(e => {
                  return e.date >= startLimit && e.date <= endLimit;
                });
                const totalFilteredOPEX = filtered.reduce((acc, e) => acc + e.amount, 0);

                return (
                  <div className="flex items-center gap-2 bg-red-100 border border-red-250 text-red-800 px-3 py-1.5 rounded-xl">
                    <span>Total Pengeluaran Terfilter:</span>
                    <strong className="text-red-950 font-mono text-sm">
                      Rp {totalFilteredOPEX.toLocaleString('id-ID')}
                    </strong>
                    <span className="text-[10px] bg-red-200/60 px-1.5 py-0.5 rounded-md font-bold text-red-700">{filtered.length} Catatan</span>
                  </div>
                );
              })()}
            </div>

            {/* List Body */}
            <div className="p-6 overflow-y-auto flex-1">
              {(() => {
                const startLimit = opexFilterStartDate;
                const endLimit = opexFilterEndDate + 'T23:59:59';
                const filtered = sortExpenseItems(
                  expenses.filter(e => {
                    return e.date >= startLimit && e.date <= endLimit;
                  }),
                  opexSortBy,
                  opexSortDir
                );

                const itemsPerPage = 5;
                const totalPages = Math.ceil(filtered.length / itemsPerPage) || 1;
                const safePage = Math.min(opexPage, totalPages);
                const paginatedExpenses = filtered.slice((safePage - 1) * itemsPerPage, safePage * itemsPerPage);

                if (filtered.length === 0) {
                  return (
                    <div className="text-center py-16 text-slate-400 text-xs font-medium">
                      Tidak ada catatan pengeluaran operasional dalam rentang tanggal terpilih.
                    </div>
                  );
                }

                return (
                  <div className="space-y-4">
                    <div className="flex items-center justify-end gap-1.5">
                      <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">Sort by:</span>
                      {[
                        { key: 'date' as const, label: 'Tanggal' },
                        { key: 'amount' as const, label: 'Jumlah' },
                        { key: 'category' as const, label: 'Kategori' }
                      ].map(opt => {
                        const isActive = opexSortBy === opt.key;
                        return (
                          <button
                            key={opt.key}
                            type="button"
                            onClick={() => handleOpexSortChange(opt.key)}
                            className={`px-2 py-1 rounded-lg text-[10px] font-bold transition cursor-pointer border flex items-center gap-1 ${
                              isActive
                                ? 'bg-slate-800 text-white border-slate-800'
                                : 'bg-slate-50 hover:bg-slate-100 text-slate-600 border-slate-200'
                            }`}
                          >
                            <span>{opt.label}</span>
                            {isActive && <span className="text-[9px] text-sky-300">{opexSortDir === 'desc' ? '↓' : '↑'}</span>}
                          </button>
                        );
                      })}
                    </div>

                    <div className="overflow-x-auto">
                      <table className="w-full text-left border-collapse text-xs">
                        <thead>
                          <tr className="border-b border-slate-200 text-slate-500 font-bold uppercase tracking-wider text-[10px] pb-2">
                            <th className="pb-3 text-left cursor-pointer hover:text-slate-900 select-none" onClick={() => handleOpexSortChange('date')}>
                              Tanggal {opexSortBy === 'date' ? (opexSortDir === 'desc' ? '↓' : '↑') : ''}
                            </th>
                            <th className="pb-3 text-left">Deskripsi Pengeluaran</th>
                            <th className="pb-3 text-left cursor-pointer hover:text-slate-900 select-none" onClick={() => handleOpexSortChange('category')}>
                              Kategori {opexSortBy === 'category' ? (opexSortDir === 'desc' ? '↓' : '↑') : ''}
                            </th>
                            <th className="pb-3 text-left">Disimpan Oleh</th>
                            <th className="pb-3 text-right cursor-pointer hover:text-slate-900 select-none" onClick={() => handleOpexSortChange('amount')}>
                              Jumlah Biaya {opexSortBy === 'amount' ? (opexSortDir === 'desc' ? '↓' : '↑') : ''}
                            </th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 text-slate-700">
                          {paginatedExpenses.map(exp => {
                            return (
                              <tr key={exp.id} className="hover:bg-slate-50/60 transition duration-150 animate-fadeIn overflow-hidden">
                                <td className="py-3 font-mono text-slate-500">
                                  {new Date(exp.date).toLocaleDateString('id-ID', { dateStyle: 'medium' })}
                                </td>
                                <td className="py-3 font-semibold text-slate-900">{exp.description}</td>
                                <td className="py-3 text-left">
                                  <span className="px-2 py-0.5 text-[8.5px] font-bold rounded bg-red-50 text-red-700 border border-red-150 uppercase">
                                    {exp.category}
                                  </span>
                                </td>
                                <td className="py-3 text-slate-500 font-mono text-[10.5px]">{exp.recordedBy || 'Owner'}</td>
                                <td className="py-3 text-right font-black text-rose-600">Rp {exp.amount.toLocaleString('id-ID')}</td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>

                    {/* Pagination Nav */}
                    {totalPages > 1 && (
                      <div className="flex flex-col sm:flex-row items-center justify-between gap-3 pt-3 border-t border-slate-100">
                        <div className="text-[10.5px] text-slate-500 font-semibold font-sans">
                          Menampilkan <span className="font-bold text-red-950">{(safePage - 1) * itemsPerPage + 1}-{Math.min(filtered.length, safePage * itemsPerPage)}</span> dari <span className="font-bold text-slate-700">{filtered.length}</span> catatan operasional
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0 bg-slate-50 p-1 rounded-xl border border-slate-150">
                          <button
                            type="button"
                            onClick={() => setOpexPage(prev => Math.max(1, prev - 1))}
                            className={`w-7 h-7 rounded-lg text-[10px] font-bold transition-all cursor-pointer flex items-center justify-center ${
                              safePage <= 1
                                ? 'text-slate-300 cursor-not-allowed'
                                : 'text-slate-700 hover:bg-white hover:text-black border border-slate-150/40 shadow-2xs bg-white/70 active:scale-90'
                            }`}
                            title="Sebelumnya"
                          >
                            ◀
                          </button>
                          <span className="text-[10.5px] font-extrabold text-[#0D1B2A] px-2 min-w-[40px] text-center font-sans">
                            {safePage} / {totalPages}
                          </span>
                          <button
                            type="button"
                            onClick={() => setOpexPage(prev => Math.min(totalPages, prev + 1))}
                            className={`w-7 h-7 rounded-lg text-[10px] font-bold transition-all cursor-pointer flex items-center justify-center ${
                              safePage >= totalPages
                                ? 'text-slate-300 cursor-not-allowed'
                                : 'text-slate-700 hover:bg-white hover:text-black border border-slate-150/40 shadow-2xs bg-white/70 active:scale-90'
                            }`}
                            title="Berikutnya"
                          >
                            ▶
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })()}
            </div>

            {/* Footer */}
            <div className="p-4 bg-slate-50 border-t border-slate-100 flex justify-end">
              <button
                onClick={() => setShowOPEXModal(false)}
                className="px-4 py-2 bg-slate-950 text-white rounded-xl text-xs font-bold hover:bg-slate-800 transition cursor-pointer active:scale-95"
              >
                Tutup
              </button>
            </div>

          </div>
        </div>
      )}

      {/* MODAL 1: SERVICE DEACTIVATION CONFIRMATION */}
      {deleteConfirmService && (
        <div className="fixed inset-0 bg-slate-900/65 backdrop-blur-sm flex items-center justify-center p-4 z-50 animate-fadeIn font-sans">
          <div className="bg-white rounded-3xl max-w-md w-full border border-slate-100 shadow-2xl p-6 text-slate-800 animate-scaleIn">
            <div className="text-center space-y-3">
              <div className="w-12 h-12 bg-amber-50 text-amber-600 rounded-full flex items-center justify-center mx-auto text-xl font-bold animate-pulse">
                ⚠️
              </div>
              <h3 className="text-sm font-black text-slate-905">Apakah Anda ingin menonaktifkan layanan ini?</h3>
              <p className="text-xs text-slate-500 leading-relaxed text-left bg-slate-50 p-4 rounded-xl border border-slate-100 font-mono">
                Layanan: <strong className="text-slate-805 text-xs">{deleteConfirmService.name}</strong><br/>
                Kategori: <span className="capitalize">{deleteConfirmService.category}</span><br/>
                Tarif: <span>Rp {deleteConfirmService.price.toLocaleString()} / {deleteConfirmService.unit}</span>
              </p>
              <p className="text-[11px] text-rose-500 font-semibold text-left">
                *Layanan yang dinonaktifkan tidak akan muncul lagi pada menu input transaksi kasir, namun histori transaksi terdahulu akan tetap aman.
              </p>
            </div>
            <div className="flex gap-2.5 mt-5">
              <button
                onClick={() => setDeleteConfirmService(null)}
                className="flex-1 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold rounded-xl text-xs transition"
              >
                Batal
              </button>
              <button
                onClick={() => executeDeleteService(deleteConfirmService.id)}
                className="flex-1 py-2 bg-red-600 hover:bg-red-700 text-white font-bold rounded-xl text-xs transition shadow-sm"
              >
                Ya, Nonaktifkan
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL 2: CASHIER ACCOUNT DELETION CONFIRMATION */}
      {deleteConfirmCashier && (
        <div className="fixed inset-0 bg-slate-900/65 backdrop-blur-sm flex items-center justify-center p-4 z-50 animate-fadeIn font-sans">
          <div className="bg-white rounded-3xl max-w-md w-full border border-slate-100 shadow-2xl p-6 text-slate-800 animate-scaleIn">
            <div className="text-center space-y-3">
              <div className="w-12 h-12 bg-red-50 text-red-600 rounded-full flex items-center justify-center mx-auto text-xl font-bold animate-pulse">
                👤
              </div>
              <h3 className="text-sm font-black text-slate-905">Apakah Anda ingin menghapus akun kasir ini?</h3>
              <p className="text-xs text-slate-500 leading-relaxed text-left bg-slate-50 p-4 rounded-xl border border-slate-100">
                Nama Kasir: <strong className="text-slate-805 text-xs font-mono">{deleteConfirmCashier.name}</strong><br/>
                Username: <span className="font-mono bg-slate-100 px-1 rounded text-red-600">{deleteConfirmCashier.username}</span><br/>
                Cabang: <span>{branches.find(b => b.id === deleteConfirmCashier.branchId)?.name || 'Cabang Utama'}</span>
              </p>
              <p className="text-[11px] text-rose-500 font-semibold text-left">
                *Akun ini tidak akan dapat login lagi ke sistem kasir karyawan POS Laugh Dry. Tindakan ini tidak dapat dibatalkan.
              </p>
            </div>
            <div className="flex gap-2.5 mt-5">
              <button
                onClick={() => setDeleteConfirmCashier(null)}
                className="flex-1 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold rounded-xl text-xs transition"
              >
                Batal
              </button>
              <button
                onClick={() => executeDeleteCashier(deleteConfirmCashier.id)}
                className="flex-1 py-2 bg-red-600 hover:bg-red-700 text-white font-bold rounded-xl text-xs transition shadow-sm"
              >
                Ya, Hapus Akun
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL 2.5: BRANCH DELETION CONFIRMATION */}
      {deleteConfirmBranch && (
        <div className="fixed inset-0 bg-slate-900/65 backdrop-blur-sm flex items-center justify-center p-4 z-50 animate-fadeIn font-sans">
          <div className="bg-white rounded-3xl max-w-md w-full border border-slate-100 shadow-2xl p-6 text-slate-800 animate-scaleIn">
            <div className="text-center space-y-3">
              <div className="w-12 h-12 bg-rose-50 text-rose-600 rounded-full flex items-center justify-center mx-auto text-xl font-bold animate-pulse">
                🏢
              </div>
              <h3 className="text-sm font-black text-rose-600">Apakah data akan benar dihapus?</h3>
              <p className="text-xs text-slate-500 leading-relaxed text-left bg-slate-50 p-4 rounded-xl border border-slate-100">
                Nama Cabang: <strong className="text-slate-800 text-xs font-mono">{deleteConfirmBranch.name}</strong><br/>
                Alamat: <span className="text-slate-600">{deleteConfirmBranch.address}</span><br/>
                Telepon: <span className="font-mono text-slate-600">{deleteConfirmBranch.phone}</span>
              </p>
              <p className="text-[11px] text-rose-500 font-semibold text-left">
                *Peringatan: Menghapus cabang ini akan memutuskan integrasi dengan kasir POS atau transaksi yang sebelumnya ditugaskan ke cabang ini.
              </p>
            </div>
            <div className="flex gap-2.5 mt-5">
              <button
                onClick={() => setDeleteConfirmBranch(null)}
                className="flex-1 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold rounded-xl text-xs transition"
              >
                Batal
              </button>
              <button
                onClick={executeDeleteBranch}
                className="flex-1 py-2 bg-red-600 hover:bg-red-700 text-white font-bold rounded-xl text-xs transition shadow-sm"
              >
                Iya
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL 3: OPEX EXPENSE DELETION CONFIRMATION */}
      {deleteConfirmExpense && (
        <div className="fixed inset-0 bg-slate-900/65 backdrop-blur-sm flex items-center justify-center p-4 z-50 animate-fadeIn font-sans">
          <div className="bg-white rounded-3xl max-w-md w-full border border-slate-100 shadow-2xl p-6 text-slate-800 animate-scaleIn">
            <div className="text-center space-y-3">
              <div className="w-12 h-12 bg-rose-50 text-rose-600 rounded-full flex items-center justify-center mx-auto text-xl font-bold">
                💸
              </div>
              <h3 className="text-sm font-black text-slate-905">Konfirmasi Hapus Catatan Pengeluaran</h3>
              <p className="text-xs text-slate-500 leading-relaxed text-left bg-slate-50 p-4 rounded-xl border border-slate-100">
                Deskripsi: <strong className="text-slate-805">{deleteConfirmExpense.description}</strong><br/>
                Jumlah: <span className="text-red-650 font-black">Rp {deleteConfirmExpense.amount.toLocaleString()}</span><br/>
                Kategori: <span className="font-mono">{deleteConfirmExpense.category}</span>
              </p>
              <p className="text-[11px] text-slate-500 leading-relaxed text-left">
                Tindakan ini akan mengoreksi laporan keuangan owner dan mengembalikan alokasi kas terpakai pada jurnal pengeluaran cabang.
              </p>
            </div>
            <div className="flex gap-2.5 mt-5">
              <button
                onClick={() => setDeleteConfirmExpense(null)}
                className="flex-1 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold rounded-xl text-xs transition"
              >
                Batal
              </button>
              <button
                onClick={() => executeDeleteExpense(deleteConfirmExpense.id)}
                className="flex-1 py-2 bg-red-600 hover:bg-red-700 text-white font-bold rounded-xl text-xs transition shadow-sm"
              >
                Hapus Jurnal
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL 4: FULL DATABASE RE-SEED/RESET CONFIRMATION */}
      {showResetDbConfirm && (
        <div className="fixed inset-0 bg-slate-950/75 backdrop-blur-sm flex items-center justify-center p-4 z-50 animate-fadeIn font-sans">
          <div className="bg-white rounded-3xl max-w-md w-full border border-slate-150 shadow-2xl p-6 text-slate-800 animate-scaleIn border-t-4 border-t-red-600">
            <div className="text-center space-y-3">
              <div className="w-12 h-12 bg-red-100 text-red-650 rounded-full flex items-center justify-center mx-auto text-2xl font-bold animate-bounce">
                🚨
              </div>
              <h3 className="text-base font-black text-slate-900 tracking-tight">🚨 Peringatan Keamanan Owner</h3>
              <h4 className="text-xs font-bold text-slate-700">Apakah Anda yakin ingin me-reset seluruh database?</h4>
              
              <div className="text-xs text-left text-slate-500 leading-relaxed space-y-2 bg-slate-50 p-4 rounded-xl border border-slate-100 font-sans">
                <p>Tindakan sistem ini akan:</p>
                <ul className="list-disc list-inside space-y-1 text-[11px]">
                  <li>Menghapus seluruh <strong className="text-rose-600">transaksi cucian baru</strong> yang telah diinput kasir.</li>
                  <li>Mengosongkan riwayat deposit saldo & poin member.</li>
                  <li>Mengembalikan setelan template WA & struk cetak ke data bawaan pabrik.</li>
                </ul>
              </div>
              <p className="text-[10px] text-red-600 font-black uppercase tracking-wide">
                *Tindakan ini mutlak bersifat IRREVERSIBLE (tidak bisa dikembalikan)!
              </p>
            </div>
            <div className="flex gap-2.5 mt-5">
              <button
                onClick={() => setShowResetDbConfirm(false)}
                disabled={isResetting}
                className="flex-1 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold rounded-xl text-xs transition disabled:opacity-50"
              >
                Batal, Amankan DB
              </button>
              <button
                onClick={() => {
                  requestDoubleVerification({
                    title: 'Verifikasi Keamanan Reset Database',
                    description: 'Anda akan mengosongkan dan me-reset seluruh database transaksi pesanan laundry. Masukkan email dan kata sandi untuk verifikasi ganda.',
                    actionButtonText: 'Verifikasi & Kosongkan DB',
                    actionButtonVariant: 'danger',
                    onSuccess: async () => {
                      await executeResetDatabase();
                    }
                  });
                }}
                disabled={isResetting}
                className="flex-1 py-2 bg-red-600 hover:bg-red-700 text-white font-bold rounded-xl text-xs transition shadow-sm font-mono disabled:opacity-50"
              >
                {isResetting ? "⏳ Menyeka..." : "Ya, Kosongkan DB"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ========================================================= */}
      {/* POP-UP SELECTOR FOR SERVICES FORM (CATEGORY, UNIT, ETC.) */}
      {/* ========================================================= */}
      {activePopupField && (
        <div className="fixed inset-0 bg-slate-950/70 backdrop-blur-xs flex items-center justify-center p-4 z-50">
          <div className="bg-white rounded-3xl p-6 max-w-sm w-full border border-slate-150 shadow-2xl space-y-4 animate-fadeIn relative">
            <button
              type="button"
              onClick={() => setActivePopupField(null)}
              className="absolute top-4 right-4 text-slate-400 hover:text-slate-650 font-black text-xs cursor-pointer bg-slate-100 w-6 h-6 rounded-full flex items-center justify-center"
            >
              ✕
            </button>

            {activePopupField === 'category' && (
              <div className="space-y-4 text-center">
                <div className="w-12 h-12 bg-emerald-50 rounded-2xl flex items-center justify-center mx-auto text-emerald-600">
                  <span className="text-xl">🧺</span>
                </div>
                <div className="space-y-1">
                  <h4 className="font-extrabold text-[#0F172A] text-sm">Pilih Kategori Model</h4>
                  <p className="text-slate-500 font-semibold text-[10.5px] leading-tight">Tentukan format dasar pengukuran jasa:</p>
                </div>
                <div className="flex flex-col gap-2 pt-2">
                  <button
                    type="button"
                    onClick={() => {
                      setServiceForm({ ...serviceForm, category: 'kiloan', unit: 'kg' });
                      setActivePopupField(null);
                    }}
                    className={`p-3.5 border rounded-2xl text-left font-bold text-xs transition cursor-pointer flex gap-3 items-center ${
                      serviceForm.category === 'kiloan' ? 'border-emerald-600 bg-emerald-50/45 text-emerald-900' : 'border-slate-200 hover:bg-slate-50 text-slate-700'
                    }`}
                  >
                    <span className="text-lg">🧺</span>
                    <div>
                      <span className="block font-black text-[11px]">Laundry Kiloan</span>
                      <span className="text-[9.5px] font-normal text-slate-400 block">Dihitung berdasarkan berat (kg) pakaian</span>
                    </div>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setServiceForm({ ...serviceForm, category: 'satuan', unit: 'pcs' });
                      setActivePopupField(null);
                    }}
                    className={`p-3.5 border rounded-2xl text-left font-bold text-xs transition cursor-pointer flex gap-3 items-center ${
                      serviceForm.category === 'satuan' ? 'border-emerald-600 bg-emerald-50/45 text-emerald-950' : 'border-slate-200 hover:bg-slate-50 text-slate-700'
                    }`}
                  >
                    <span className="text-lg">🧥</span>
                    <div>
                      <span className="block font-black text-[11px]">Laundry Satuan</span>
                      <span className="text-[9.5px] font-normal text-slate-400 block">Dihitung per biji/pcs pakaian atau karpet</span>
                    </div>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setServiceForm({ ...serviceForm, category: 'antar_jemput', unit: 'trip' });
                      setActivePopupField(null);
                    }}
                    className={`p-3.5 border rounded-2xl text-left font-bold text-xs transition cursor-pointer flex gap-3 items-center ${
                      serviceForm.category === 'antar_jemput' ? 'border-emerald-600 bg-emerald-50/45 text-emerald-950' : 'border-slate-200 hover:bg-slate-50 text-slate-700'
                    }`}
                  >
                    <span className="text-lg">🛵</span>
                    <div>
                      <span className="block font-black text-[11px]">Tarif Antar Jemput</span>
                      <span className="text-[9.5px] font-normal text-slate-400 block">Dihitung per trip penjemputan/pengantaran, km, atau per order</span>
                    </div>
                  </button>
                </div>
              </div>
            )}

            {activePopupField === 'unit' && (
              <div className="space-y-4">
                <div className="w-12 h-12 bg-emerald-50 rounded-2xl flex items-center justify-center mx-auto text-emerald-600">
                  <span className="text-xl">📦</span>
                </div>
                <div className="text-center space-y-1">
                  <h4 className="font-extrabold text-[#0F172A] text-sm">Pilih Unit Pengukuran</h4>
                  <p className="text-slate-500 font-semibold text-[10.5px] leading-tight">Gunakan standar ukuran pengali transaksi:</p>
                </div>
                <div className="grid grid-cols-3 gap-2 pt-2">
                  {['kg', 'pcs', 'trip', 'km', 'order', 'lembar', 'pasang', 'meter', 'lusin'].map(u => (
                    <button
                      key={u}
                      type="button"
                      onClick={() => {
                        setServiceForm({ ...serviceForm, unit: u });
                        setActivePopupField(null);
                      }}
                      className={`p-2.5 border rounded-xl text-center font-black text-[11px] transition cursor-pointer capitalize ${
                        serviceForm.unit === u ? 'border-emerald-650 bg-emerald-50/45 text-emerald-900' : 'border-slate-200 hover:bg-slate-50 text-slate-700'
                      }`}
                    >
                      {u}
                    </button>
                  ))}
                </div>
                <div className="pt-2 border-t border-slate-100 space-y-1">
                  <span className="text-[9.5px] font-semibold text-slate-405 block">Masukkan unit kustom jika tidak ada di atas:</span>
                  <input
                    type="text"
                    value={serviceForm.unit}
                    onChange={(e) => setServiceForm({ ...serviceForm, unit: e.target.value })}
                    placeholder="Contoh: box / kg-dry"
                    className="w-full bg-white border border-slate-250 rounded-xl p-2 text-xs focus:border-emerald-600 focus:outline-none"
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        setActivePopupField(null);
                      }
                    }}
                  />
                  <button
                    type="button"
                    onClick={() => setActivePopupField(null)}
                    className="w-full py-1.5 mt-1 bg-slate-900 hover:bg-slate-800 text-white font-bold text-[10px] rounded-lg cursor-pointer"
                  >
                    Simpan Unit Kustom
                  </button>
                </div>
              </div>
            )}

            {activePopupField === 'sizeOption' && (
              <div className="space-y-4 text-center">
                <div className="w-12 h-12 bg-amber-50 rounded-2xl flex items-center justify-center mx-auto text-amber-600">
                  <span className="text-xl">📏</span>
                </div>
                <div className="space-y-1">
                  <h4 className="font-extrabold text-slate-900 text-sm">Pilih Klasifikasi Ukuran</h4>
                  <p className="text-slate-500 font-semibold text-[10.5px] leading-tight">Pilih ukuran barang satuan yang sesuai:</p>
                </div>
                <div className="grid grid-cols-2 gap-2 pt-2 max-h-56 overflow-y-auto">
                  {['Kecil', 'Sedang', 'Besar', 'Tebal', 'Tipis', 'Panjang', 'Pendek'].map(opt => (
                    <button
                      key={opt}
                      type="button"
                      onClick={() => {
                        setServiceForm({ ...serviceForm, sizeOption: opt });
                        setActivePopupField(null);
                      }}
                      className={`p-2.5 border rounded-xl text-center font-black text-[11px] transition cursor-pointer ${
                        serviceForm.sizeOption === opt ? 'border-amber-500 bg-amber-50/45 text-amber-900' : 'border-slate-200 hover:bg-slate-50 text-slate-700'
                      }`}
                    >
                      {opt}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {activePopupField === 'promiseDurationUnit' && (
              <div className="space-y-4 text-center">
                <div className="w-12 h-12 bg-emerald-50 rounded-2xl flex items-center justify-center mx-auto text-emerald-600">
                  <span className="text-xl">⏱️</span>
                </div>
                <div className="space-y-1">
                  <h4 className="font-extrabold text-[#0F172A] text-sm">Pilih Satuan Estimasi</h4>
                  <p className="text-slate-500 font-semibold text-[10.5px] leading-tight">Pilih format estimasi durasi penyelesaian:</p>
                </div>
                <div className="grid grid-cols-2 gap-3 pt-2">
                  <button
                    type="button"
                    onClick={() => {
                      setServiceForm({ ...serviceForm, promiseDurationUnit: 'Jam' });
                      setActivePopupField(null);
                    }}
                    className={`p-3 border rounded-xl text-center font-black text-xs transition cursor-pointer ${
                      serviceForm.promiseDurationUnit === 'Jam' ? 'border-emerald-600 bg-emerald-55/35 text-emerald-950' : 'border-slate-200 hover:bg-slate-50 text-slate-700'
                    }`}
                  >
                    <span className="block text-lg">⚡</span>
                    <span>Jam (Hours)</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setServiceForm({ ...serviceForm, promiseDurationUnit: 'Hari' });
                      setActivePopupField(null);
                    }}
                    className={`p-3 border rounded-xl text-center font-black text-xs transition cursor-pointer ${
                      serviceForm.promiseDurationUnit === 'Hari' ? 'border-emerald-600 bg-emerald-55/35 text-emerald-950' : 'border-slate-200 hover:bg-slate-50 text-slate-700'
                    }`}
                  >
                    <span className="block text-lg">📅</span>
                    <span>Hari (Days)</span>
                  </button>
                </div>
              </div>
            )}

          </div>
        </div>
      )}

      {/* 🏞️ DRAG BOUNDARY CONTAINER FOR FIXED MENU */}
      <div 
        ref={dragContainerRef} 
        className="fixed inset-4 md:inset-6 pointer-events-none z-40" 
      />

      {/* 🍔 FIXED DRAGGABLE HAMBURGER MENU (POJOK KIRI/KANAN/ATAS/BAWAH, MENGIKUTI SCROLL, BISA DIPINDAH SECARA FLEKSIBEL) */}
      <motion.div 
        drag
        dragConstraints={dragContainerRef}
        dragMomentum={false}
        dragElastic={0.1}
        onDrag={(event, info) => {
          if (info.point.y > window.innerHeight / 2) {
            setIsMenuAtBottom(true);
          } else {
            setIsMenuAtBottom(false);
          }
          if (info.point.x > window.innerWidth / 2) {
            setIsMenuAtRight(true);
          } else {
            setIsMenuAtRight(false);
          }
        }}
        className={`fixed top-28 left-4 md:left-6 z-50 flex ${isMenuAtBottom ? 'flex-col-reverse' : 'flex-col'} ${isMenuAtRight ? 'items-end' : 'items-start'} gap-3 font-sans cursor-grab active:cursor-grabbing`}
        style={{ touchAction: 'none' }}
      >
        <button
          onClick={() => setShowKebabMenu(!showKebabMenu)}
          id="hamburger-menu-owner-btn"
          className={`flex h-12 w-12 items-center justify-center rounded-full text-white shadow-2xl transition-all duration-300 transform active:scale-90 cursor-pointer ${
            showKebabMenu 
              ? 'bg-rose-500 rotate-90 scale-105 border border-rose-400' 
              : 'bg-slate-900 border border-slate-700 hover:bg-slate-800'
          }`}
          title="Buka Menu Navigasi"
        >
          {showKebabMenu ? '✕' : <Menu className="w-5 h-5 animate-pulse" />}
        </button>

        <AnimatePresence>
          {showKebabMenu && (
            <motion.div
              initial={{ opacity: 0, scale: 0.85, x: isMenuAtRight ? 20 : -20, y: isMenuAtBottom ? 20 : -20 }}
              animate={{ opacity: 1, scale: 1, x: 0, y: 0 }}
              exit={{ opacity: 0, scale: 0.85, x: isMenuAtRight ? 20 : -20, y: isMenuAtBottom ? 20 : -20 }}
              style={{ transformOrigin: `${isMenuAtBottom ? 'bottom' : 'top'} ${isMenuAtRight ? 'right' : 'left'}` }}
              className="bg-white/95 backdrop-blur-md border border-slate-200 shadow-2xl rounded-3xl p-4 w-72 max-h-[85vh] overflow-y-auto space-y-3 scrollbar-thin"
            >
              {/* Header */}
              <div className="border-b border-slate-100 pb-2 flex items-center justify-between">
                <div>
                  <h5 className="font-extrabold text-slate-850 text-[11px] uppercase tracking-wider">Navigasi Owner</h5>
                  <p className="text-[9px] text-slate-400">Pilih menu untuk berpindah tampilan</p>
                </div>
                <button 
                  onClick={() => setShowKebabMenu(false)}
                  className="text-slate-400 hover:text-slate-600 font-extrabold text-xs cursor-pointer h-5 w-5 flex items-center justify-center rounded-full bg-slate-50 hover:bg-slate-100"
                >
                  ✕
                </button>
              </div>

              {/* Menu list */}
              <div className="space-y-1">
                {[
                  { key: 'analytics', icon: '📈', label: 'Ringkasan Analytics' },
                  { key: 'services', icon: '⚙️', label: 'Kelola Jasa & Layanan' },
                  { key: 'expenses', icon: '💸', label: 'Pengeluaran Usaha' },
                  { key: 'cashiers', icon: '👥', label: 'Atur Akun Kasir' },
                  { key: 'branches', icon: '🏢', label: 'Master Data & Cabang' },
                  { key: 'settings', icon: '🔧', label: 'Pengaturan & WA Templates' },
                  { key: 'attendance', icon: '📅', label: 'Rekap Absensi Karyawan' },
                  { key: 'customers', icon: '👤', label: 'Daftar Pelanggan (CRM)' },
                  { key: 'owner_mgmt', icon: '👑', label: 'Owner & Staff Management' }
                ].map((item) => {
                  const isActive = activeSubTab === item.key;
                  return (
                    <button
                      key={item.key}
                      onClick={() => {
                        setActiveSubTab(item.key);
                        setShowKebabMenu(false);
                      }}
                      className={`w-full flex items-center justify-start gap-2.5 p-2 rounded-xl text-left font-bold transition text-xs cursor-pointer ${
                        isActive
                          ? 'bg-slate-900 text-sky-400 shadow-md font-black scale-[1.02]'
                          : 'bg-slate-50 hover:bg-slate-100 text-slate-700'
                      }`}
                    >
                      <span className="text-sm">{item.icon}</span>
                      <span>{item.label}</span>
                    </button>
                  );
                })}
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </motion.div>

      {/* MODAL: DAFTAR PESANAN TERARSIP & RESTORE */}
      {showArchivedOrdersModal && (
        <div className="fixed inset-0 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4 z-50 animate-fadeIn">
          <div className="bg-white rounded-3xl p-6 max-w-2xl w-full border border-slate-150 shadow-2xl space-y-4 max-h-[85vh] flex flex-col font-sans">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div>
                <h4 className="font-extrabold text-slate-900 text-sm flex items-center gap-2">
                  <span>📦</span> Daftar Pesanan Diarsipkan ({archivedOrdersList.length})
                </h4>
                <p className="text-[10.5px] text-slate-400 mt-0.5">
                  Pesanan selesai yang telah diarsipkan untuk menjaga performa antrean tetap ringan.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowArchivedOrdersModal(false)}
                className="w-7 h-7 rounded-full bg-slate-100 hover:bg-slate-200 text-slate-500 font-bold flex items-center justify-center text-xs cursor-pointer"
              >
                ✕
              </button>
            </div>

            <div className="flex-1 overflow-y-auto space-y-2 pr-1 min-h-[160px]">
              {archivedOrdersList.length === 0 ? (
                <div className="py-12 text-center text-slate-400 text-xs bg-slate-50 rounded-2xl border border-dashed border-slate-200">
                  Belum ada pesanan yang diarsipkan.
                </div>
              ) : (
                archivedOrdersList.map(o => (
                  <div key={o.id} className="p-3 bg-slate-50/70 border border-slate-150 rounded-xl flex items-center justify-between gap-3 text-xs">
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <span className="font-mono font-bold text-slate-800 text-[11px]">{o.invoiceNumber}</span>
                        <span className="text-[10px] text-slate-400">&bull;</span>
                        <span className="font-bold text-slate-700 truncate">{o.customerName}</span>
                        <span className={`text-[8.5px] font-black px-1.5 py-0.2 rounded uppercase ${
                          o.status === OrderStatus.SELESAI ? 'bg-emerald-100 text-emerald-800' : 'bg-rose-100 text-rose-800'
                        }`}>
                          {o.status}
                        </span>
                      </div>
                      <div className="text-[10px] text-slate-400 mt-1 flex items-center gap-2">
                        <span>💰 Rp {o.totalAmount.toLocaleString('id-ID')}</span>
                        <span>&bull;</span>
                        <span>📅 {new Date(o.createdAt).toLocaleDateString('id-ID')}</span>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        requestDoubleVerification({
                          title: 'Verifikasi Restore / Pulihkan Pesanan',
                          description: `Anda akan memulihkan pesanan [${o.invoiceNumber}] milik pelanggan ${o.customerName} dari orders_archive kembali ke daftar antrean aktif. Masukkan email dan password untuk verifikasi.`,
                          actionButtonText: 'Verifikasi & Pulihkan',
                          actionButtonVariant: 'primary',
                          onSuccess: async () => {
                            try {
                              const success = await LaughDryDatabase.restoreArchivedOrderFromFirestore(o.id);
                              if (success) {
                                loadDatabaseState();
                                setArchivedOrdersList(LaughDryDatabase.getArchivedOrders());
                                setStorageStats(LaughDryDatabase.getStorageMetrics());
                                triggerToast(`✅ Pesanan [${o.invoiceNumber}] dipulihkan ke daftar aktif!`);
                              } else {
                                triggerToast(`⚠️ Pesanan [${o.invoiceNumber}] tidak ditemukan di orders_archive.`);
                              }
                            } catch (err: any) {
                              triggerToast(`❌ Gagal memulihkan: ${err?.message || err}`);
                            }
                          }
                        });
                      }}
                      className="px-3 py-1.5 bg-sky-500 hover:bg-sky-600 text-white font-bold text-[10.5px] rounded-lg transition shrink-0 cursor-pointer shadow-3xs"
                    >
                      Pulihkan ke Aktif ➔
                    </button>
                  </div>
                ))
              )}
              {archivedHasMore && archivedOrdersList.length > 0 && (
                <button
                  type="button"
                  disabled={isLoadingArchived}
                  onClick={async () => {
                    setIsLoadingArchived(true);
                    try {
                      const page = await LaughDryDatabase.loadArchivedOrdersPage(false, 50);
                      setArchivedHasMore(page.hasMore);
                      setArchivedOrdersList(LaughDryDatabase.getArchivedOrders());
                    } finally {
                      setIsLoadingArchived(false);
                    }
                  }}
                  className="w-full py-2 mt-2 rounded-xl border border-purple-200 bg-purple-50 hover:bg-purple-100 text-purple-800 text-xs font-bold cursor-pointer disabled:opacity-60"
                >
                  {isLoadingArchived ? 'Memuat arsip...' : 'Muat 50 Arsip Berikutnya'}
                </button>
              )}
            </div>

            <div className="pt-3 border-t border-slate-100 flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-2.5">
              <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
                <label
                  className="px-3 py-2 bg-emerald-50 hover:bg-emerald-100 text-emerald-700 font-bold text-xs rounded-xl border border-emerald-200 cursor-pointer flex items-center justify-center gap-1.5 transition shadow-3xs"
                  title="Unggah file cadangan arsip pesanan (.json)"
                >
                  <span>📤 Unggah Backup Arsip (.json)</span>
                  <input
                    type="file"
                    accept=".json,application/json"
                    onChange={handleImportArchivedJSON}
                    className="hidden"
                  />
                </label>
                <button
                  type="button"
                  onClick={() => {
                    const jsonStr = LaughDryDatabase.exportArchivedOrdersJSON();
                    const blob = new Blob([jsonStr], { type: 'application/json' });
                    const url = URL.createObjectURL(blob);
                    const a = document.createElement('a');
                    a.href = url;
                    a.download = `laughdry_arsip_pesanan_${new Date().toISOString().split('T')[0]}.json`;
                    a.click();
                    URL.revokeObjectURL(url);
                    triggerToast("📥 File cadangan arsip berhasil diunduh!");
                  }}
                  className="px-3 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold text-xs rounded-xl transition flex items-center justify-center gap-1.5 cursor-pointer shadow-3xs"
                >
                  <span>📥 Unduh Backup JSON</span>
                </button>
              </div>
              <button
                type="button"
                onClick={() => setShowArchivedOrdersModal(false)}
                className="px-4 py-2 bg-slate-200 hover:bg-slate-300 text-slate-800 font-bold rounded-xl text-xs cursor-pointer text-center"
              >
                Tutup
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL RESET PABRIK: TAHAP 1 DARI 2 (PERINGATAN & RISIKO) */}
      {showFactoryResetStep1 && (
        <div className="fixed inset-0 bg-slate-950/70 backdrop-blur-xs flex items-center justify-center p-4 z-50 animate-fadeIn">
          <div className="bg-white rounded-3xl p-6 max-w-md w-full border border-rose-200 shadow-2xl space-y-4 font-sans text-left animate-scaleIn">
            <div className="flex items-center gap-3 border-b border-rose-100 pb-3">
              <div className="w-10 h-10 rounded-2xl bg-rose-100 text-rose-600 flex items-center justify-center text-xl shrink-0">
                🚨
              </div>
              <div>
                <span className="text-[9.5px] font-black uppercase text-rose-600 tracking-wider">Tahap 1 dari 2</span>
                <h4 className="font-black text-slate-900 text-sm">Peringatan Risiko Reset Pabrik</h4>
              </div>
            </div>

            <p className="text-slate-600 text-xs leading-relaxed">
              Tindakan ini akan <strong>menghapus seluruh data aplikasi secara permanen</strong> dan mengembalikannya ke kondisi bersih awal (pabrik):
            </p>

            <div className="p-3 bg-rose-50/60 border border-rose-150 rounded-xl space-y-1.5 text-xs text-rose-900 font-medium">
              <div className="flex items-center gap-2">
                <span>❌</span>
                <span>Seluruh pesanan aktif &amp; antrean cucian dihapus.</span>
              </div>
              <div className="flex items-center gap-2">
                <span>❌</span>
                <span>Seluruh transaksi selesai &amp; data arsip dihapus.</span>
              </div>
              <div className="flex items-center gap-2">
                <span>❌</span>
                <span>Seluruh daftar pelanggan, deposit, &amp; poin member dihapus.</span>
              </div>
              <div className="flex items-center gap-2">
                <span>❌</span>
                <span>Seluruh jurnal pengeluaran operasional dihapus.</span>
              </div>
              <div className="flex items-center gap-2">
                <span>❌</span>
                <span>Seluruh riwayat absensi &amp; log jejak aktivitas dihapus.</span>
              </div>
              <div className="flex items-center gap-2">
                <span>⚙️</span>
                <span>Pengaturan nota struk &amp; WA direset ke setelan awal default.</span>
              </div>
            </div>

            <div className="bg-slate-50 p-2.5 rounded-xl border border-slate-200 flex items-center justify-between text-xs">
              <span className="text-[10.5px] text-slate-500 font-semibold">Disarankan unduh cadangan dulu:</span>
              <button
                type="button"
                onClick={handleExportBackup}
                className="px-2.5 py-1 bg-white hover:bg-slate-100 border border-slate-200 rounded-lg text-[10.5px] font-bold text-slate-700 cursor-pointer shadow-3xs"
              >
                📥 Unduh Backup JSON
              </button>
            </div>

            <div className="flex gap-2 pt-2 border-t border-slate-100 text-xs">
              <button
                type="button"
                onClick={() => setShowFactoryResetStep1(false)}
                className="flex-1 py-2.5 bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold rounded-xl transition cursor-pointer"
              >
                Batal
              </button>
              <button
                type="button"
                onClick={() => {
                  setShowFactoryResetStep1(false);
                  setShowFactoryResetStep2(true);
                  setResetConfirmInput('');
                  setResetRiskAgreed(false);
                }}
                className="flex-1 py-2.5 bg-rose-600 hover:bg-rose-700 text-white font-black rounded-xl transition cursor-pointer shadow-sm text-center"
              >
                Lanjut ke Tahap 2 ➔
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL RESET PABRIK: TAHAP 2 DARI 2 (VERIFIKASI KEAMANAN AKHIR) */}
      {showFactoryResetStep2 && (
        <div className="fixed inset-0 bg-slate-950/75 backdrop-blur-xs flex items-center justify-center p-4 z-50 animate-fadeIn">
          <div className="bg-white rounded-3xl p-6 max-w-md w-full border-2 border-rose-400 shadow-2xl space-y-4 font-sans text-left animate-scaleIn">
            <div className="flex items-center gap-3 border-b border-rose-100 pb-3">
              <div className="w-10 h-10 rounded-2xl bg-rose-600 text-white flex items-center justify-center text-xl shrink-0 font-black">
                ⚠️
              </div>
              <div>
                <span className="text-[9.5px] font-black uppercase text-rose-600 tracking-wider">Tahap 2 dari 2</span>
                <h4 className="font-black text-rose-950 text-sm">Verifikasi Keamanan Konfirmasi Akhir</h4>
              </div>
            </div>

            <p className="text-slate-600 text-xs leading-relaxed">
              Ini adalah langkah verifikasi terakhir. Setelah Anda mengonfirmasi, seluruh data transaksi toko akan langsung disapu bersih dan tidak bisa dikembalikan.
            </p>

            <label className="flex items-start gap-2.5 p-3 bg-amber-50/60 border border-amber-200 rounded-xl cursor-pointer">
              <input
                type="checkbox"
                checked={resetRiskAgreed}
                onChange={(e) => setResetRiskAgreed(e.target.checked)}
                className="w-4 h-4 mt-0.5 accent-rose-600 cursor-pointer rounded"
              />
              <span className="text-[11px] font-bold text-amber-900 leading-snug">
                Saya menyadari penuh dan menyetujui bahwa seluruh database akan dikosongkan total kembali ke setelan pabrik.
              </span>
            </label>

            <div className="space-y-1.5">
              <label className="text-[11px] font-bold text-slate-700 block">
                Ketik teks <strong className="text-rose-600 font-mono font-black select-all">RESET PABRIK</strong> di bawah untuk membuka kunci tombol:
              </label>
              <input
                type="text"
                value={resetConfirmInput}
                onChange={(e) => setResetConfirmInput(e.target.value)}
                placeholder="Ketik persis: RESET PABRIK"
                className="w-full bg-slate-50 border border-slate-300 focus:border-rose-600 focus:bg-white rounded-xl p-2.5 text-xs font-mono font-bold text-slate-900 uppercase tracking-wider outline-none"
              />
            </div>

            <div className="flex gap-2 pt-2 border-t border-slate-100 text-xs">
              <button
                type="button"
                onClick={() => {
                  setShowFactoryResetStep2(false);
                  setResetConfirmInput('');
                  setResetRiskAgreed(false);
                }}
                disabled={isFactoryResetting}
                className="flex-1 py-2.5 bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold rounded-xl transition cursor-pointer disabled:opacity-50"
              >
                Batal / Urungkan
              </button>
              <button
                type="button"
                disabled={!resetRiskAgreed || resetConfirmInput.trim() !== 'RESET PABRIK' || isFactoryResetting}
                onClick={() => {
                  requestDoubleVerification({
                    title: 'Verifikasi Keamanan Reset Pabrik Total',
                    description: 'Anda akan melakukan RESET PABRIK total. Seluruh database transaksi, pelanggan, pengeluaran, dan pengaturan akan dihapus bersih ke kondisi pabrik. Masukkan email dan kata sandi untuk verifikasi akhir.',
                    actionButtonText: 'Verifikasi & Reset Pabrik',
                    actionButtonVariant: 'danger',
                    onSuccess: async () => {
                      try {
                        setIsFactoryResetting(true);
                        await LaughDryDatabase.executeFactoryReset();
                        await loadDatabaseState();
                        setShowFactoryResetStep2(false);
                        triggerToast("🎉 APLIKASI BERHASIL DIRESET PABRIK KE SETELAN AWAL BERSIH!");
                      } catch (e) {
                        triggerToast("❌ Gagal melakukan reset pabrik.");
                      } finally {
                        setIsFactoryResetting(false);
                      }
                    }
                  });
                }}
                className="flex-1 py-2.5 bg-rose-600 hover:bg-rose-700 disabled:bg-slate-300 disabled:text-slate-500 disabled:cursor-not-allowed text-white font-black rounded-xl transition cursor-pointer shadow-md text-center active:scale-95"
              >
                {isFactoryResetting ? "⏳ Mereset..." : "🚨 RESET PABRIK SEKARANG"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL VERIFIKASI GANDA KEAMANAN OWNER (RESET & RESTORE) */}
      <DoubleVerificationModal
        isOpen={doubleVerificationState.isOpen}
        onClose={() => setDoubleVerificationState(prev => ({ ...prev, isOpen: false }))}
        onSuccess={doubleVerificationState.onSuccess}
        title={doubleVerificationState.title}
        description={doubleVerificationState.description}
        actionButtonText={doubleVerificationState.actionButtonText}
        actionButtonVariant={doubleVerificationState.actionButtonVariant}
        defaultEmail={auth.currentUser?.email || 'owner@laughdry.co.id'}
      />

    </div>
  );
}

// Global Help formatting function
const formatCompletionDate = (isoStr: string) => {
  if (!isoStr) return '-';
  const d = new Date(isoStr);
  const months = ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'];
  return `${d.getDate()} ${months[d.getMonth()]} ${d.getFullYear()}`;
};
