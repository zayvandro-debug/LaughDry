/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect, useRef, FormEvent, TouchEvent } from 'react';
import {
  Sparkles,
  LayoutDashboard,
  Smartphone,
  Globe,
  FileText,
  Clock,
  Github,
  Award,
  BookOpen,
  Info,
  Sun,
  Moon,
  ArrowLeftRight,
  Users
} from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import { Capacitor } from '@capacitor/core';
import { onAuthStateChanged, signOut, User as FirebaseUser } from 'firebase/auth';
import { auth, db, isFirebaseQuotaExceeded, setFirebaseQuotaExceeded, retryFirebaseConnection, doc, setDoc } from './lib/firebase';
import FirebaseGate from './components/FirebaseGate';
import OwnerDashboard from './components/OwnerDashboard';
import EmployeeConsole from './components/EmployeeConsole';
import CustomerTracking from './components/CustomerTracking';
import CloudImage from './components/CloudImage';
import RoleSelectionScreen, { OwnerRoleIllustration, CashierRoleIllustration } from './components/RoleSelectionScreen';
import logoImg from './assets/images/logo_laughdry_1781839107009.jpg';
import { LaughDryDatabase } from './data/mockDatabase';
import { fetchSessionAuthorization, SessionAuthorizationResult } from './services/staffAuthService';
import { migrateLegacyAccountsToFirebaseAuth } from './services/authMigration';
import { uploadBrandMedia } from './services/storageService';
import { ensureOwnEmailMapping } from './services/tenantAccessService';
import { SyncMonitorService } from './services/syncMonitorService';
import { AppRole, sanitizeUserForStorage } from './utils/rbac';
import type { User as AppUser } from './types';

export default function App() {
  const [isAndroidApp] = useState<boolean>(() => {
    return Capacitor.isNativePlatform() || window.location.search.includes('platform=android');
  });
  const [isCustomerOnly, setIsCustomerOnly] = useState<boolean>(() => {
    const queryParams = new URLSearchParams(window.location.search);

    if (queryParams.has('t') || queryParams.has('phone') || queryParams.has('invoice') || queryParams.has('nota')) {
      return true;
    }

    if (typeof window !== 'undefined') {
      const hostname = window.location.hostname;
      const TRACKING_HOSTNAME = 'laughdry-steel.vercel.app';
      if (hostname === TRACKING_HOSTNAME) {
        return true;
      }

      const s = LaughDryDatabase.getSettings();
      if (s.vercelTrackingUrl) {
        try {
          const vercelUrl = new URL(s.vercelTrackingUrl);
          if (vercelUrl.hostname && hostname === vercelUrl.hostname) {
            return true;
          }
        } catch (e) {
          // ignore URL parse error
        }
      }
    }
    return false;
  });

  useEffect(() => {
    // Explicit server-side environment and routing check
    const checkServerEnv = async () => {
      try {
        const queryParams = new URLSearchParams(window.location.search).toString();
        const response = await fetch(`/api/env-check?${queryParams}`);
        if (response.ok) {
          const data = await response.json();
          if (data.isCustomerOnly) {
            setIsCustomerOnly(true);
            setActiveConsole('pelanggan');
          }
        }
      } catch (err) {
        console.warn("Server-side environment check skipped or offline:", err);
      }
    };
    checkServerEnv();
  }, []);
  const [activeConsole, setActiveConsole] = useState<'owner' | 'karyawan' | 'pelanggan'>(() => {
    const queryParams = new URLSearchParams(window.location.search);
    if (queryParams.has('t') || queryParams.has('phone') || queryParams.has('invoice') || queryParams.has('nota')) {
      return 'pelanggan';
    }
    if (typeof window !== 'undefined') {
      const hostname = window.location.hostname;
      const TRACKING_HOSTNAME = 'laughdry-steel.vercel.app';
      let isTrackingDomain = hostname === TRACKING_HOSTNAME;

      if (!isTrackingDomain) {
        const s = LaughDryDatabase.getSettings();
        if (s.vercelTrackingUrl) {
          try {
            const vercelUrl = new URL(s.vercelTrackingUrl);
            if (vercelUrl.hostname && hostname === vercelUrl.hostname) {
              isTrackingDomain = true;
            }
          } catch (e) {
            // ignore
          }
        }
      }
      if (isTrackingDomain) {
        return 'pelanggan';
      }
    }
    const isApp = Capacitor.isNativePlatform() || window.location.search.includes('platform=android');
    return isApp ? 'karyawan' : 'owner';
  });

  // User Role Selection State: strictly constrained by Firebase Auth + Firestore authorization
  const [selectedRole, setSelectedRole] = useState<'owner' | 'karyawan' | null>(() => {
    const queryParams = new URLSearchParams(window.location.search);
    if (queryParams.has('t') || queryParams.has('phone') || queryParams.has('invoice') || queryParams.has('nota')) {
      return null;
    }
    if (typeof window !== 'undefined') {
      const saved = sessionStorage.getItem('laughdry_active_role');
      if (saved === 'owner' || saved === 'karyawan') {
        return saved;
      }
    }
    return null;
  });
  const [sessionAuth, setSessionAuth] = useState<SessionAuthorizationResult | null>(null);
  const [currentTime, setCurrentTime] = useState<string>('');
  const [isSyncing, setIsSyncing] = useState<boolean>(true);
  const [pendingSyncCount, setPendingSyncCount] = useState<number>(0);
  const [isOnline, setIsOnline] = useState<boolean>(() => typeof navigator !== 'undefined' ? navigator.onLine : true);
  const [settings, setSettings] = useState(() => LaughDryDatabase.getSettings());
  const [theme, setTheme] = useState<'light' | 'dark'>(() => {
    return (localStorage.getItem('laughdry_theme') as 'light' | 'dark') || 'light';
  });

  const [logoScale, setLogoScale] = useState<number>(() => {
    if (typeof window !== 'undefined') {
      const saved = localStorage.getItem('laughdry_gate_logo_scale');
      return saved ? parseFloat(saved) : 1.0;
    }
    return 1.0;
  });

  const logoInputRef = useRef<HTMLInputElement>(null);
  const [appToast, setAppToast] = useState<string | null>(null);
  const showAppToast = (message: string) => {
    setAppToast(message);
    window.setTimeout(() => {
      setAppToast((prev) => (prev === message ? null : prev));
    }, 3500);
  };

  const handleLogoClick = () => {
    logoInputRef.current?.click();
  };

  const handleLogoChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    if (file.size > 4 * 1024 * 1024) {
      showAppToast("Ukuran gambar logo tidak boleh melebihi 4MB!");
      return;
    }

    try {
      const ownerUid = sessionAuth?.tenantOwnerUid || firebaseUser?.uid;
      const { mediaUri } = await uploadBrandMedia('receipt_header', file, ownerUid);
      const currentSettings = LaughDryDatabase.getSettings();
      const updatedSettings = {
        ...currentSettings,
        customReceiptHeaderLogoImg: mediaUri,
        logoUrl: currentSettings.logoUrl || mediaUri,
        showHeaderLogoInReceipt: true
      };
      LaughDryDatabase.saveSettings(updatedSettings);
      setSettings(updatedSettings);
      showAppToast("Logo Header berhasil dikompres dan disimpan ke Cloud!");
    } catch (err: any) {
      showAppToast(err?.message || "Gagal mengunggah logo ke Cloud.");
    } finally {
      e.target.value = '';
    }
  };

  // Firebase Authentication State
  const [firebaseUser, setFirebaseUser] = useState<FirebaseUser | null>(null);
  const [isAuthLoading, setIsAuthLoading] = useState<boolean>(true);
  const [showSignOutConfirmModal, setShowSignOutConfirmModal] = useState<boolean>(false);

  useEffect(() => {
    // Offline local mode is ONLY allowed in local Vite development builds
    if (import.meta.env.DEV && localStorage.getItem('laughdry_firebase_disabled') === 'true') {
      const mockUser = {
        uid: 'offline_local_owner',
        email: 'local@laughdry.app',
        emailVerified: true,
        displayName: 'Local Owner (DEV)'
      } as FirebaseUser;
      setFirebaseUser(mockUser);
      setSessionAuth({
        role: 'owner',
        tenantOwnerUid: 'offline_local_owner',
        staffUser: null,
        permissions: ['all'],
      });
      setSettings(LaughDryDatabase.getSettings());
      setIsAuthLoading(false);
      return;
    }

    // Safety timeout to prevent getting stuck on slow Android connections
    const timeoutDuration = isAndroidApp ? 2500 : 4000;
    const safetyTimeout = setTimeout(() => {
      setIsAuthLoading((current) => {
        if (current) {
          console.warn("Firebase Auth state observer timed out. Proceeding to gate...");
          return false;
        }
        return current;
      });
    }, timeoutDuration);

    let unsubscribe = () => {};
    try {
      unsubscribe = onAuthStateChanged(auth, async (user) => {
        clearTimeout(safetyTimeout);
        setFirebaseUser(user);

        if (user) {
          localStorage.setItem('laughdry_firebase_uid', user.uid);

          (async () => {
            try {
              const authRes = await fetchSessionAuthorization(user, false);
              setSessionAuth(authRes);

              // Cashiers are strictly locked to POS Kasir regardless of any tampered sessionStorage/localStorage
              if (authRes.role === 'karyawan') {
                const staffPerms = Array.isArray(authRes.permissions) && authRes.permissions.length > 0
                  ? authRes.permissions
                  : (authRes.staffUser?.permissions || []);
                const hasCrossBranch =
                  staffPerms.includes('cross_branch') ||
                  staffPerms.includes('all') ||
                  Boolean(authRes.staffUser?.allowCrossBranch);
                localStorage.setItem('laughdry_shared_database_id', authRes.tenantOwnerUid);
                sessionStorage.setItem('laughdry_session_role', 'karyawan');
                sessionStorage.setItem('laughdry_active_role', 'karyawan');
                sessionStorage.setItem('laughdry_active_branch_id', authRes.staffUser?.branchId || '');
                sessionStorage.setItem('laughdry_active_cross_branch', hasCrossBranch ? 'true' : 'false');
                sessionStorage.setItem('laughdry_active_permissions', JSON.stringify(staffPerms));
                setSelectedRole('karyawan');
                setActiveConsole((prev) => (prev === 'pelanggan' && isCustomerOnly ? 'pelanggan' : 'karyawan'));
              } else {
                sessionStorage.setItem('laughdry_session_role', 'owner');
                sessionStorage.removeItem('laughdry_active_branch_id');
                sessionStorage.removeItem('laughdry_active_cross_branch');
                sessionStorage.removeItem('laughdry_active_permissions');
                await ensureOwnEmailMapping(user);
                LaughDryDatabase.requeueBlockedSyncsForOwner();
              }

              const customName = localStorage.getItem('laughdry_owner_name_registered');
              if (customName && authRes.role === 'owner') {
                const users = LaughDryDatabase.getUsers();
                const ownerObj = users.find(u => u.role === 'owner');
                if (ownerObj) {
                  ownerObj.name = customName;
                  ownerObj.email = user.email || ownerObj.email;
                  LaughDryDatabase.saveUsers(users);
                }
                localStorage.removeItem('laughdry_owner_name_registered');
              }

              setIsSyncing(true);
              await LaughDryDatabase.syncFromFirestore();

              if (authRes.role === 'owner') {
                await migrateLegacyAccountsToFirebaseAuth(authRes.tenantOwnerUid);
              }

              LaughDryDatabase.startRealtimeListeners();
              setSettings(LaughDryDatabase.getSettings());
            } catch (err) {
              console.error("Gagal sinkronasi latar belakang / otorisasi:", err);
            } finally {
              setIsSyncing(false);
              setIsAuthLoading(false);
            }
          })();
        } else {
          setSessionAuth(null);
          localStorage.removeItem('laughdry_firebase_uid');
          localStorage.removeItem('laughdry_owner_logged_in');
          localStorage.removeItem('laughdry_logged_in_cashier');
          sessionStorage.removeItem('laughdry_active_role');
          sessionStorage.removeItem('laughdry_session_role');
          sessionStorage.removeItem('laughdry_active_branch_id');
          sessionStorage.removeItem('laughdry_active_cross_branch');
          sessionStorage.removeItem('laughdry_active_permissions');
          LaughDryDatabase.stopRealtimeListeners();
          setIsSyncing(false);
          setIsAuthLoading(false);
        }
      });
    } catch (authErr) {
      console.error("Firebase Auth initialization error:", authErr);
      clearTimeout(safetyTimeout);
      setIsAuthLoading(false);
    }

    return () => {
      clearTimeout(safetyTimeout);
      if (unsubscribe) {
        unsubscribe();
      }
      LaughDryDatabase.stopRealtimeListeners();
    };
  }, []);

  // Sync background offline-first transactions, subscribe to settings changes & online status
  useEffect(() => {
    const updateCount = () => {
      const count = LaughDryDatabase.getPendingSyncs().length;
      setPendingSyncCount(count);
      setIsOnline(navigator.onLine);
      SyncMonitorService.setPendingQueueCount(count);
      SyncMonitorService.setOnline(navigator.onLine);
    };

    updateCount();

    const isSyncReady = () => {
      if (!navigator.onLine || !auth.currentUser) return false;
      return Boolean(sessionStorage.getItem('laughdry_session_role'));
    };

    // Event listener for online status to flush pending syncs automatically
    const handleOnline = async () => {
      console.log("Device is online, triggering pending offline sync...");
      setIsOnline(true);
      SyncMonitorService.setOnline(true);
      if (isSyncReady()) {
        await LaughDryDatabase.processPendingSyncs();
        updateCount();
      }
    };

    const handleOffline = () => {
      setIsOnline(false);
      SyncMonitorService.setOnline(false);
      updateCount();
    };

    window.addEventListener('laughdry_sync_queue_updated', updateCount);
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);

    const handleLogoChangedEvent = () => {
      setSettings(LaughDryDatabase.getSettings());
    };
    const handleScaleChangedEvent = (e: Event) => {
      const scale = (e as CustomEvent).detail;
      if (typeof scale === 'number') {
        setLogoScale(scale);
      }
    };
    window.addEventListener('laughdry_logo_changed', handleLogoChangedEvent);
    window.addEventListener('laughdry_logo_scale_changed', handleScaleChangedEvent);

    // Settings live updates listener
    const handleSettingsUpdate = (e: Event) => {
      const detail = (e as CustomEvent).detail;
      if (detail) {
        setSettings(detail);
      } else {
        setSettings(LaughDryDatabase.getSettings());
      }
    };
    window.addEventListener('laughdry_settings_updated', handleSettingsUpdate);

    const handleVisibilityChange = async () => {
      if (document.visibilityState === 'visible' && isSyncReady()) {
        await LaughDryDatabase.processPendingSyncs();
        updateCount();
      }
    };
    document.addEventListener('visibilitychange', handleVisibilityChange);

    // Periodically run pending queues check every 12 seconds
    const interval = setInterval(async () => {
      if (isSyncReady()) {
        await LaughDryDatabase.processPendingSyncs();
        updateCount();
      }
    }, 12000);

    return () => {
      window.removeEventListener('laughdry_sync_queue_updated', updateCount);
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
      window.removeEventListener('laughdry_logo_changed', handleLogoChangedEvent);
      window.removeEventListener('laughdry_logo_scale_changed', handleScaleChangedEvent);
      window.removeEventListener('laughdry_settings_updated', handleSettingsUpdate);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      clearInterval(interval);
    };
  }, []);

  useEffect(() => {
    if (theme === 'dark') {
      document.documentElement.classList.add('dark');
    } else {
      document.documentElement.classList.remove('dark');
    }
    localStorage.setItem('laughdry_theme', theme);
  }, [theme]);

  // Authoritative RBAC enforcement + live user list sync for active session permissions
  const [liveUsers, setLiveUsers] = useState<AppUser[]>(() => LaughDryDatabase.getUsers());

  useEffect(() => {
    const syncUsers = () => setLiveUsers(LaughDryDatabase.getUsers());
    window.addEventListener('laughdry_data_changed', syncUsers);
    window.addEventListener('laughdry_db_synced', syncUsers);
    return () => {
      window.removeEventListener('laughdry_data_changed', syncUsers);
      window.removeEventListener('laughdry_db_synced', syncUsers);
    };
  }, []);

  const authoritativeRole: AppRole | null = sessionAuth?.role ?? null;
  const isCashierSession = authoritativeRole === 'karyawan';

  // Ensure cashiers cannot hijack Owner role/console even via sessionStorage/localStorage tampering
  useEffect(() => {
    if (isCashierSession) {
      if (selectedRole !== 'karyawan') {
        setSelectedRole('karyawan');
        sessionStorage.setItem('laughdry_active_role', 'karyawan');
      }
      if (!isCustomerOnly && activeConsole === 'owner') {
        setActiveConsole('karyawan');
      }
    }
  }, [isCashierSession, selectedRole, activeConsole, isCustomerOnly]);

  const activeOwnerProfile: AppUser = React.useMemo(() => {
    const foundOwner = liveUsers.find((u) => u.role === 'owner');
    return sanitizeUserForStorage({
      id: foundOwner?.id || 'usr-1',
      name: foundOwner?.name || firebaseUser?.displayName || 'Owner',
      role: 'owner',
      email: firebaseUser?.email || foundOwner?.email || '',
      username: foundOwner?.username || 'owner',
      branchId: foundOwner?.branchId || 'br-1',
      permissions: ['all'],
      authUid: firebaseUser?.uid,
    });
  }, [liveUsers, firebaseUser?.displayName, firebaseUser?.email, firebaseUser?.uid]);

  const activeCashierProfile: AppUser | null = React.useMemo(() => {
    if (authoritativeRole === 'owner') {
      return activeOwnerProfile;
    }
    if (authoritativeRole === 'karyawan') {
      const baseStaff = sessionAuth?.staffUser;
      const syncedStaff = liveUsers.find(
        (u) =>
          (firebaseUser?.uid && u.authUid === firebaseUser.uid) ||
          (baseStaff?.id && u.id === baseStaff.id) ||
          (baseStaff?.username && u.username.toLowerCase() === baseStaff.username.toLowerCase())
      );
      if (syncedStaff) {
        return sanitizeUserForStorage({
          ...syncedStaff,
          role: 'karyawan',
        });
      }
      return baseStaff ? sanitizeUserForStorage(baseStaff) : null;
    }
    return null;
  }, [authoritativeRole, activeOwnerProfile, sessionAuth?.staffUser, liveUsers, firebaseUser?.uid]);

  useEffect(() => {
    // Force customer console mode if customer-only mode is active
    if (isCustomerOnly && activeConsole !== 'pelanggan') {
      setActiveConsole('pelanggan');
    }
  }, [isCustomerOnly, activeConsole]);

  useEffect(() => {
    // Standard visual Clock ticking representing true local time
    const updateTime = () => {
      const date = new Date();
      const timeString = date.toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });
      setCurrentTime(timeString);
    };
    updateTime();
    const timer = setInterval(updateTime, 1000);
    return () => clearInterval(timer);
  }, []);

  const brandColor = settings.accentColor || '#3b82f6';
  const brandColorHover = brandColor + 'dd';
  const brandColorLight = brandColor + '15';

  if (isAuthLoading) {
    // [FIX] Jika ini adalah sesi tracking pelanggan, JANGAN tampilkan loading Firebase Auth.
    // Pelanggan tidak perlu login — langsung render CustomerTracking portal.
    // Ini juga mencegah race condition di mana isCustomerOnly benar tapi isAuthLoading
    // menghalangi render guard if (isCustomerOnly) di bawah.
    if (isCustomerOnly) {
      // Akan jatuh ke render isCustomerOnly di bawah — biarkan mengalir
    } else {
      return (
        <div className="min-h-screen bg-slate-950 flex flex-col justify-center items-center">
          <div className="w-10 h-10 border-4 border-slate-700/50 border-t-sky-400 rounded-full animate-spin"></div>
          <p className="text-slate-400 text-xs mt-4 font-semibold tracking-wider animate-pulse">MEMBUAT JALUR TERENKRIPSI CLOUD...</p>
        </div>
      );
    }
  }

  // HARD SEPARATION: If isCustomerOnly is true, ONLY render CustomerTracking portal.
  // This completely eliminates any possibility of showing the OwnerDashboard, EmployeeConsole,
  // or the Firebase authentication gates for operators/owners.
  if (isCustomerOnly) {
    return (
      <div className={`min-h-screen flex flex-col font-sans ${theme === 'dark' ? 'dark bg-slate-950 text-slate-100' : 'bg-[#F8FAFC] text-slate-900'}`} id="app-root-customer-only">
        <header className="bg-[#0F172A] text-white border-b border-slate-800 sticky top-0 z-40 px-4 md:px-8 py-2 md:py-4 shadow-sm select-none">
          <div className="max-w-7xl mx-auto flex flex-row items-center justify-between gap-1.5 md:gap-4">
            <div className="flex items-center gap-1.5 md:gap-3">
              <div className="w-[50px] h-[50px] md:w-[60px] md:h-[60px] rounded-lg md:rounded-xl overflow-hidden shadow-lg bg-slate-900 border border-slate-800 shrink-0 p-0.5 animate-scaleIn">
                <CloudImage
                  src={(settings.customReceiptHeaderLogoImg || settings.logoUrl) && !(settings.customReceiptHeaderLogoImg || settings.logoUrl || '').includes('unsplash.com') ? (settings.customReceiptHeaderLogoImg || settings.logoUrl) : logoImg}
                  fallbackSrc={logoImg}
                  alt="Logo Outlet"
                  className="w-full h-full object-contain rounded-lg"
                />
              </div>
              <div className="flex flex-col">
                <div className="flex items-center gap-1.5">
                  <span className="font-sans font-black text-xs md:text-sm tracking-tight text-white uppercase select-none">
                    {settings.customReceiptHeaderName || 'LaughDry Hub'}
                  </span>
                  <span className="text-[7.5px] md:text-[10px] bg-emerald-500/20 text-[#34D399] font-bold px-1.5 py-0.5 rounded uppercase border border-emerald-500/30">
                    Situs Tracking Pelanggan
                  </span>
                </div>
                <p className="text-[9px] md:text-[10px] text-slate-400 font-medium">
                  Informasi Status Pesanan Anda Secara Real-Time
                </p>
              </div>
            </div>

            {/* Time and Theme Toggler only */}
            <div className="flex items-center gap-1.5 md:gap-3 text-xs text-slate-400">
              <div className="flex items-center gap-1 bg-slate-800 px-2 py-1 rounded-lg border border-slate-700/50">
                <Clock className="w-3.5 h-3.5 text-sky-400 animate-pulse" />
                <span className="font-mono text-[9px] md:text-[10px] font-bold text-white tracking-widest">{currentTime}</span>
              </div>
              <button
                onClick={() => setTheme(prev => prev === 'light' ? 'dark' : 'light')}
                className="p-1 md:p-1.5 rounded-lg bg-slate-800 hover:bg-slate-750 border border-slate-700/50 transition-all text-[#38BDF8] hover:bg-slate-700 cursor-pointer flex items-center justify-center w-7 h-7"
                title={theme === 'light' ? 'Ganti ke Mode Gelap' : 'Ganti ke Mode Terang'}
              >
                {theme === 'light' ? <Moon className="w-3.5 h-3.5" /> : <Sun className="w-3.5 h-3.5" />}
              </button>
            </div>
          </div>
        </header>

        <main className="flex-1 w-full max-w-7xl mx-auto px-4 md:px-8 pt-4 pb-6">
          <CustomerTracking />
        </main>

        <footer className="py-4 text-[11px] text-slate-400 font-sans mt-8 text-center border-t border-slate-200 dark:border-slate-800/50">
          <div className="max-w-7xl mx-auto px-4">
            <span>{settings.customReceiptHeaderName || 'LaughDry'} &copy; 2026 &bull; Tracking Portal</span>
          </div>
        </footer>
      </div>
    );
  }

  if (!firebaseUser && activeConsole !== 'pelanggan') {
    return (
      <FirebaseGate
        onSignedIn={(user) => {
          setFirebaseUser(user);
          setSelectedRole(null);
          sessionStorage.removeItem('laughdry_active_role');
        }}
      />
    );
  }

  // Wait for authoritative role resolution from Firestore before rendering console
  if (firebaseUser && !sessionAuth && activeConsole !== 'pelanggan') {
    return (
      <div className="min-h-screen bg-slate-950 flex flex-col justify-center items-center">
        <div className="w-10 h-10 border-4 border-slate-700/50 border-t-sky-400 rounded-full animate-spin"></div>
        <p className="text-slate-400 text-xs mt-4 font-semibold tracking-wider animate-pulse">MEMVERIFIKASI HAK AKSES PENGGUNA...</p>
      </div>
    );
  }

  // Only authenticated Owners can choose between Dasbor Owner and POS Kasir; Cashiers are locked to POS Kasir
  if (firebaseUser && authoritativeRole === 'owner' && !selectedRole && activeConsole !== 'pelanggan') {
    return (
      <RoleSelectionScreen
        userEmail={firebaseUser.email || 'Pengguna Terverifikasi'}
        onSelectRole={(role) => {
          setSelectedRole(role);
          setActiveConsole(role);
          sessionStorage.setItem('laughdry_active_role', role);
        }}
        onSignOut={() => setShowSignOutConfirmModal(true)}
      />
    );
  }

  return (
    <div 
      className="min-h-screen bg-[#F8FAFC] flex flex-col font-sans select-none" 
      id="laughdry-application-shell"
    >
      {/* Brand Dynamic Highlight Color Injector */}
      <style>{`
        :root {
          --brand-color: ${brandColor};
          --brand-color-hover: ${brandColorHover};
          --brand-color-light: ${brandColorLight};
        }
        
        /* Apply to central highlights */
        .bg-sky-500, 
        .bg-sky-600, 
        .bg-indigo-600,
        .bg-blue-500,
        .bg-blue-600,
        .bg-sky-600\\/10,
        .bg-indigo-600\\/10,
        .bg-blue-600\\/10 {
          background-color: var(--brand-color) !important;
        }

        /* Specific list buttons and components */
        button.bg-slate-900, 
        form button[type="submit"],
        button.bg-brand,
        .bg-indigo-600,
        .bg-sky-600,
        .bg-blue-600 {
          background-color: var(--brand-color) !important;
          color: white !important;
        }

        /* Text colors */
        .text-sky-500,
        .text-[#38BDF8],
        .text-sky-600,
        .text-indigo-600,
        .text-[#1e3a8a],
        .text-sky-700,
        .text-indigo-700,
        .text-blue-500,
        .text-blue-600,
        .text-blue-700 {
          color: var(--brand-color) !important;
        }

        /* Border highlights */
        .border-sky-500,
        .border-indigo-500,
        .border-blue-500,
        .border-sky-200,
        .border-indigo-200,
        .border-blue-200,
        .border-blue-150,
        .focus\\:border-sky-500:focus,
        .focus\\:border-slate-800:focus,
        .focus\\:border-blue-500:focus {
          border-color: var(--brand-color) !important;
        }

        /* Tiny icon badges and alert bubbles */
        .bg-sky-50,
        .bg-indigo-50,
        .bg-blue-50 {
          background-color: var(--brand-color-light) !important;
        }

        /* Hover handlers styling wrapper */
        .hover\\:bg-sky-600:hover,
        .hover\\:bg-sky-700:hover,
        .hover\\:bg-indigo-700:hover,
        .hover\\:bg-blue-600:hover,
        .hover\\:bg-blue-700:hover,
        .hover\\:bg-slate-800:hover {
          background-color: var(--brand-color-hover) !important;
          color: white !important;
        }

        /* Fixed reset settings for header wrapper background */
        #laughdry-application-shell header,
        #laughdry-application-shell header * {
          background-color: transparent;
        }
        #laughdry-application-shell header {
          background-color: #0F172A !important;
        }
        #laughdry-application-shell header button {
          background-color: #1E293B !important;
        }
        #laughdry-application-shell header button:hover {
          background-color: #334155 !important;
        }
      `}</style>

          {/* Universal Workspace Header bar */}
      {isCustomerOnly ? (
        <header className="bg-[#0F172A] text-white border-b border-slate-800 sticky top-0 z-40 px-4 md:px-8 py-2 md:py-4 shadow-sm select-none">
          <div className="max-w-7xl mx-auto flex flex-row items-center justify-between gap-1.5 md:gap-4">
            <div className="flex items-center gap-1.5 md:gap-3">
              <div className="w-[50px] h-[50px] md:w-[60px] md:h-[60px] rounded-lg md:rounded-xl overflow-hidden shadow-lg bg-slate-900 border border-slate-800 shrink-0 p-0.5">
                <CloudImage
                  src={(settings.customReceiptHeaderLogoImg || settings.logoUrl) && !(settings.customReceiptHeaderLogoImg || settings.logoUrl || '').includes('unsplash.com') ? (settings.customReceiptHeaderLogoImg || settings.logoUrl) : logoImg}
                  fallbackSrc={logoImg}
                  alt="Logo Outlet"
                  className="w-full h-full object-contain rounded-lg"
                />
              </div>
              <div>
                <span className="font-extrabold text-[13px] md:text-lg tracking-tight bg-gradient-to-r from-white via-slate-100 to-slate-200 bg-clip-text text-transparent block">
                  LaughDry Customer Portal
                </span>
                <p className="text-[9.5px] md:text-[11px] text-slate-400 font-medium">
                  Status Pelacakan Pesanan & Detail Nota Real-Time
                </p>
              </div>
            </div>

            <div className="flex items-center gap-1.5 md:gap-3">
              <span className="hidden sm:inline-block text-[10px] bg-emerald-500/10 text-emerald-400 border border-emerald-500/20 px-2.5 py-1 rounded-full font-bold">
                🔒 Koneksi Enkripsi Aman
              </span>
              <button
                onClick={() => setTheme(prev => prev === 'light' ? 'dark' : 'light')}
                className="p-1 md:p-2 rounded-lg md:rounded-xl bg-slate-800 hover:bg-slate-750 border border-slate-700/50 transition-all text-[#38BDF8] hover:bg-slate-700 cursor-pointer flex items-center justify-center w-7 h-7 md:w-9 md:h-9"
                title={theme === 'light' ? 'Ganti ke Mode Gelap' : 'Ganti ke Mode Terang'}
                id="theme-toggler"
              >
                {theme === 'light' ? <Moon className="w-3 md:w-4 h-3 md:h-4" /> : <Sun className="w-3.5 h-3.5" />}
              </button>
            </div>
          </div>
        </header>
      ) : (
        <header className="bg-[#0F172A] text-white border-b border-slate-800 sticky top-0 z-40 px-3 md:px-8 py-1.5 md:py-4 shadow-sm">
          <div className="max-w-7xl mx-auto flex flex-row items-center justify-between gap-1.5 md:gap-4">
            
            {/* Logo & Slogan */}
            <div className="flex items-center gap-1.5 md:gap-3">
              <input 
                type="file" 
                ref={logoInputRef} 
                onChange={handleLogoChange} 
                accept="image/*" 
                className="hidden" 
              />
              <div
                onClick={authoritativeRole === 'owner' ? handleLogoClick : undefined}
                className={`w-[60px] h-[60px] rounded-lg md:rounded-xl overflow-hidden shadow-lg flex items-center justify-center bg-slate-900 border border-slate-800 shrink-0 p-0.5 ${
                  authoritativeRole === 'owner'
                    ? 'cursor-pointer hover:ring-1 hover:ring-sky-400 active:scale-95 transition-all'
                    : ''
                }`}
                title={authoritativeRole === 'owner' ? 'Klik untuk mengubah logo header & struk' : 'Logo Outlet'}
              >
                <CloudImage
                  src={(settings.customReceiptHeaderLogoImg || settings.logoUrl) && !(settings.customReceiptHeaderLogoImg || settings.logoUrl || '').includes('unsplash.com') ? (settings.customReceiptHeaderLogoImg || settings.logoUrl) : logoImg}
                  fallbackSrc={logoImg}
                  alt="Logo"
                  className="w-full h-full object-contain rounded-lg transition-transform duration-200"
                  style={{ transform: `scale(${logoScale})` }}
                />
              </div>
              <div>
                <div className="flex items-center gap-1 md:gap-1.5">
                  <span className="font-extrabold text-[11px] md:text-lg tracking-tight bg-gradient-to-r from-white via-slate-100 to-slate-200 bg-clip-text text-transparent">
                    LaughDry
                  </span>
                  <span className="text-[7.5px] md:text-[10px] bg-slate-500/20 text-[#38BDF8] font-bold px-0.75 md:px-1.5 py-0.2 md:py-0.5 rounded uppercase border border-slate-500/30">
                    {isAndroidApp ? 'Android' : 'v2'}
                  </span>
                </div>
                <p className="text-[10px] text-slate-400 font-medium hidden md:block">
                  {isAndroidApp ? 'Aplikasi POS Layanan & Absensi Toko' : 'Sistem POS & Analitik Laundry Kelas Dunia'}
                </p>
              </div>
            </div>

            {/* Real-time header controls */}
            <div className="flex items-center gap-1.5 md:gap-5 text-xs text-slate-400">

              <div className="flex items-center gap-1 bg-slate-800 px-2 py-1 md:px-3 md:py-1.5 rounded-lg md:rounded-xl border border-slate-700/50">
                <Clock className="w-3 h-3 md:w-3.5 md:h-3.5 text-sky-400" />
                <span className="font-mono text-[9px] md:text-[10.5px] font-bold text-white tracking-normal md:tracking-widest">{currentTime}</span>
              </div>

              {/* Switch Role Option Button (Owners only) */}
              {firebaseUser && authoritativeRole === 'owner' && (
                <button
                  onClick={() => {
                    setSelectedRole(null);
                    sessionStorage.removeItem('laughdry_active_role');
                  }}
                  className="flex items-center gap-1.5 bg-slate-800 hover:bg-slate-700 text-sky-300 font-bold text-[9px] md:text-[10px] px-2.5 py-1.5 rounded-xl border border-sky-500/25 cursor-pointer transition select-none"
                  title="Pilih Opsi Pengguna: Owner atau Kasir"
                  id="switch-role-option-header-btn"
                >
                  <ArrowLeftRight className="w-3 h-3 text-sky-400" />
                  <span className="hidden sm:inline">Opsi User</span>
                </button>
              )}

              {/* Sign Out Button */}
              {firebaseUser && (
                <button
                  onClick={() => setShowSignOutConfirmModal(true)}
                  className="flex items-center gap-1 bg-red-500/11 hover:bg-red-500/20 text-rose-400 font-extrabold text-[9px] md:text-[10px] px-2.5 py-1.5 rounded-xl border border-rose-500/15 cursor-pointer transition select-none"
                  title="Keluar dari Akun Firebase"
                  id="signout-cloud-button"
                >
                  <span>Keluar Cloud</span>
                </button>
              )}

              {/* Theme Toggle Button */}
              <button
                onClick={() => setTheme(prev => prev === 'light' ? 'dark' : 'light')}
                className="p-1 md:p-2 rounded-lg md:rounded-xl bg-slate-800 hover:bg-slate-750 border border-slate-700/50 transition-all text-[#38BDF8] hover:bg-slate-700 cursor-pointer flex items-center justify-center w-7 h-7 md:w-9 md:h-9"
                title={theme === 'light' ? 'Ganti ke Mode Gelap' : 'Ganti ke Mode Terang'}
                id="theme-toggler"
              >
                {theme === 'light' ? <Moon className="w-3 md:w-4 h-3 md:h-4" /> : <Sun className="w-3.5 h-3.5" />}
              </button>
            </div>

          </div>
        </header>
      )}

      {/* Navigation Portal Switcher Strip */}
      {!isCustomerOnly && (
        <div className="bg-white border-b border-slate-200 py-1.5 md:py-3.5 px-3 md:px-8 shadow-sm">
          <div className="max-w-7xl mx-auto flex flex-row items-center justify-between gap-2 md:gap-4">
            <div className="space-y-0.5">
              <strong className="text-slate-800 text-[10px] md:text-xs font-black uppercase tracking-wider block">
                {authoritativeRole === 'karyawan' ? 'Portal Kasir Aktif:' : 'Pilih Portal:'}
              </strong>
              <p className="text-[11px] text-slate-400 select-none hidden sm:block">
                {authoritativeRole === 'karyawan'
                  ? `Login sebagai staf kasir (${activeCashierProfile?.name || activeCashierProfile?.username || 'Kasir'}).`
                  : isAndroidApp
                  ? 'Portal Android aktif.'
                  : 'Pilih menu layanan di bawah.'}
              </p>
            </div>


          {/* Action Selector Grid Tab */}
          <div className="flex items-center gap-1.5 md:gap-2 shrink-0">
            {/* Opsi User & Owner Console strictly restricted to authenticated Owner */}
            {authoritativeRole === 'owner' && (
              <>
                <button
                  onClick={() => {
                    setSelectedRole(null);
                    sessionStorage.removeItem('laughdry_active_role');
                  }}
                  className="flex items-center justify-center gap-1.5 py-1.5 px-2 md:py-2 md:px-3 rounded-xl text-[10.5px] md:text-xs font-bold transition-all bg-sky-50 hover:bg-sky-100 text-sky-700 border border-sky-200"
                  title="Kembali ke Layar Pilihan Opsi User (Owner / Kasir)"
                  id="role-switch-choose-options"
                >
                  <ArrowLeftRight className="w-3.5 h-3.5 text-sky-600" />
                  <span className="hidden sm:inline">Opsi User</span>
                </button>

                <button
                  onClick={() => {
                    setActiveConsole('owner');
                    setSelectedRole('owner');
                    sessionStorage.setItem('laughdry_active_role', 'owner');
                  }}
                  className={`flex items-center justify-center gap-1.5 md:gap-2 p-1.5 md:py-1.5 md:px-3.5 rounded-xl text-[10.5px] md:text-xs font-bold transition-all ${
                    activeConsole === 'owner'
                      ? 'bg-[#1E293B] text-[#38BDF8] shadow-md shadow-[#38BDF8]/10 scale-[1.02]'
                      : 'bg-slate-50 text-slate-600 border border-slate-200 hover:bg-slate-100'
                  }`}
                  id="role-switch-owner"
                  title="Opsi Owner: Orang dengan buku catatan dan alat tulis"
                >
                  <OwnerRoleIllustration className="w-5 h-5 shrink-0 rounded-full" />
                  <span className="hidden md:inline">Dasbor Owner</span>
                </button>
              </>
            )}

            {/* Employee/Kasir Button */}
            <button
              onClick={() => {
                setActiveConsole('karyawan');
                setSelectedRole('karyawan');
                sessionStorage.setItem('laughdry_active_role', 'karyawan');
              }}
              className={`flex items-center justify-center gap-1.5 md:gap-2 p-1.5 md:py-1.5 md:px-3.5 rounded-xl text-[10.5px] md:text-xs font-bold transition-all ${
                activeConsole === 'karyawan'
                  ? 'bg-[#1E293B] text-[#38BDF8] shadow-md shadow-[#38BDF8]/10 scale-[1.02]'
                  : 'bg-slate-50 text-slate-600 border border-slate-200 hover:bg-slate-100'
              }`}
              id="role-switch-employee"
              title="Opsi Kasir: Orang dengan mesin kasir dan tumpukan laundry"
            >
              <CashierRoleIllustration className="w-5 h-5 shrink-0 rounded-full" />
              <span className="hidden md:inline">POS Kasir</span>
            </button>

            {/* Customer Tracking Button - Web only */}
            {!isAndroidApp && (
              <button
                onClick={() => setActiveConsole('pelanggan')}
                className={`flex items-center justify-center gap-1 md:gap-2 p-2 md:py-2 md:px-3.5 rounded-xl text-[10.5px] md:text-xs font-bold transition-all ${
                  activeConsole === 'pelanggan'
                    ? 'bg-[#1E293B] text-[#38BDF8] shadow-md shadow-[#38BDF8]/10 scale-[1.02]'
                    : 'bg-slate-50 text-slate-600 border border-slate-200 hover:bg-slate-100'
                }`}
                id="role-switch-customer"
                title="Situs Tracking"
              >
                <Globe className="w-4 h-4 md:w-4 md:h-4" />
                <span className="hidden md:inline">Situs Tracking</span>
              </button>
            )}
          </div>
        </div>
      </div>
      )}

      {/* Main Container Viewport */}
      <main className={`flex-1 w-full max-w-7xl mx-auto px-4 md:px-8 pt-2 flex flex-col ${activeConsole === 'karyawan' && activeCashierProfile ? 'pb-0' : 'pb-6'}`}>

        {/* Dynamic viewport renderer switch */}
        <AnimatePresence mode="wait">
          {activeConsole === 'owner' && !isCustomerOnly && (
            <motion.div
              key="owner-console"
              initial={{ opacity: 0, y: 15 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -15 }}
              transition={{ duration: 0.25, ease: "easeOut" }}
              className="w-full"
            >
              {authoritativeRole === 'owner' ? (
                <OwnerDashboard
                  sessionRole={authoritativeRole}
                  onLogout={() => {
                    setSelectedRole(null);
                    sessionStorage.removeItem('laughdry_active_role');
                  }}
                  onSwitchConsole={(consoleType) => setActiveConsole(consoleType)}
                />
              ) : (
                <div className="max-w-md mx-auto my-8 bg-white p-8 rounded-3xl border border-rose-200 shadow-xl text-center space-y-4 font-sans">
                  <div className="text-3xl">🔒</div>
                  <h3 className="font-black text-slate-900 text-lg">Akses Dasbor Owner Ditolak</h3>
                  <p className="text-xs text-slate-600 leading-relaxed">
                    Akun Anda login dengan hak akses <strong>Kasir (Karyawan)</strong>. Dasbor Owner hanya dapat dibuka oleh akun Owner yang terautentikasi.
                  </p>
                  <button
                    type="button"
                    onClick={() => setActiveConsole('karyawan')}
                    className="px-5 py-2.5 bg-slate-900 text-white rounded-xl text-xs font-extrabold cursor-pointer"
                  >
                    Kembali ke POS Kasir
                  </button>
                </div>
              )}
            </motion.div>
          )}

          {activeConsole === 'karyawan' && !isCustomerOnly && (
            <motion.div
              key="karyawan-console"
              initial={{ opacity: 0, y: 15 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -15 }}
              transition={{ duration: 0.25, ease: "easeOut" }}
              className="w-full flex-1 flex flex-col"
            >
              {activeCashierProfile ? (
                <EmployeeConsole
                  loggedInUser={activeCashierProfile}
                  onLogout={() => {
                    if (authoritativeRole === 'owner') {
                      setSelectedRole(null);
                      sessionStorage.removeItem('laughdry_active_role');
                    } else {
                      setShowSignOutConfirmModal(true);
                    }
                  }}
                />
              ) : (
                <div className="max-w-md mx-auto my-8 bg-white p-8 rounded-3xl border border-slate-200 shadow-xl text-center space-y-3 font-sans">
                  <div className="w-8 h-8 mx-auto border-2 border-slate-300 border-t-sky-500 rounded-full animate-spin" />
                  <p className="text-xs text-slate-500 font-bold">Memuat profil staf kasir...</p>
                </div>
              )}
            </motion.div>
          )}

          {activeConsole === 'pelanggan' && (
            <motion.div
              key="pelanggan-console"
              initial={{ opacity: 0, y: 15 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -15 }}
              transition={{ duration: 0.25, ease: "easeOut" }}
              className="w-full"
            >
              <CustomerTracking />
            </motion.div>
          )}

          {/* End of consoles */}
        </AnimatePresence>

      </main>

      {/* Clean Footer Bar (hidden in active POS Kasir to maximize queue viewport without bottom gap) */}
      {!(activeConsole === 'karyawan' && activeCashierProfile) && (
        <footer className="py-4 text-[11px] text-slate-400 font-sans mt-8 text-center border-t border-slate-100">
          <div className="max-w-7xl mx-auto px-4">
            <span>LaughDry &copy; 2026</span>
          </div>
        </footer>
      )}

      {/* Sign Out Confirmation Modal */}
      {showSignOutConfirmModal && (
        <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4 z-[999] animate-fadeIn" id="modal-signout-cloud-confirm">
          <div className="bg-white rounded-3xl p-6 max-w-sm w-full shadow-2xl space-y-4 text-center select-none overflow-hidden relative border-0">
            <div className="space-y-1">
              <div className="text-4xl">⚠️</div>
              <h4 className="font-extrabold text-slate-900 text-sm">Keluar dari Sesi Cloud?</h4>
              <p className="text-slate-500 font-bold text-xs leading-relaxed">Apakah Anda yakin ingin keluar? Sesi cloud Anda akan dinonaktifkan dan data lokal akan direset untuk proteksi keamanan kredensial.</p>
            </div>
            
            <div className="grid grid-cols-2 gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowSignOutConfirmModal(false)}
                className="w-full py-2 bg-slate-100 hover:bg-slate-205 text-slate-800 font-extrabold rounded-xl text-center text-xs transition cursor-pointer"
              >
                Batal
              </button>
              
              <button
                type="button"
                onClick={async () => {
                  try {
                    await signOut(auth);
                  } catch (err) {
                    console.warn("Authentication signout failed (non-fatal info):", err);
                  }
                  localStorage.removeItem('laughdry_firebase_disabled');
                  localStorage.removeItem('laughdry_firebase_uid');
                  localStorage.removeItem('laughdry_shared_database_id');
                  localStorage.removeItem('laughdry_shared_database_email');
                  localStorage.removeItem('laughdry_owner_logged_in');
                  localStorage.removeItem('laughdry_logged_in_cashier');
                  localStorage.removeItem('laughdry_skip_demo_seeds');
                  localStorage.removeItem('laughdry_owner_name_registered');
                  localStorage.removeItem('laughdry_firebase_quota_exceeded_timestamp');
                  sessionStorage.removeItem('laughdry_active_role');
                  sessionStorage.removeItem('laughdry_session_role');
                  sessionStorage.removeItem('laughdry_active_branch_id');
                  sessionStorage.removeItem('laughdry_active_cross_branch');
                  sessionStorage.removeItem('laughdry_active_permissions');
                  LaughDryDatabase.resetToSeed();
                  setShowSignOutConfirmModal(false);
                  window.location.reload();
                }}
                className="w-full py-2 bg-rose-600 hover:bg-rose-700 text-white font-extrabold rounded-xl text-center text-xs transition cursor-pointer"
              >
                Keluar Cloud
              </button>
            </div>
          </div>
        </div>
      )}

      {appToast && (
        <div className="fixed bottom-5 left-1/2 -translate-x-1/2 z-[120] bg-slate-900 text-white text-xs font-bold px-4 py-2.5 rounded-2xl shadow-2xl border border-slate-700 max-w-[92vw] text-center">
          {appToast}
        </div>
      )}

    </div>
  );
}
