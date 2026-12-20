/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import type { User } from '../types';

export type StaffPermission =
  | 'create_order'
  | 'view_reports'
  | 'manage_expenses'
  | 'manage_attendance'
  | 'manage_deposit'
  | 'cross_branch'
  | 'all';

export type EmployeeTabKey =
  | 'input_transaksi'
  | 'antrean_cucian'
  | 'transaksi_selesai'
  | 'manajemen_pelanggan'
  | 'input_pengeluaran'
  | 'absensi_harian';

export type AppRole = 'owner' | 'karyawan';

export const STAFF_PERMISSION_LABELS: Record<Exclude<StaffPermission, 'all'>, string> = {
  create_order: 'Buat/Proses Order',
  view_reports: 'Lihat Keuangan/Laporan',
  manage_expenses: 'Tulis Pengeluaran',
  manage_attendance: 'Kelola Absensi',
  manage_deposit: 'Kelola Top-Up Deposit',
  cross_branch: 'Akses Lintas Cabang',
};

export const STAFF_EMAIL_DOMAIN = 'staff.laughdry.app';

export function normalizeUsername(raw: string): string {
  return (raw || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._-]/g, '');
}

/**
 * Derive a deterministic Firebase Auth email for a cashier username scoped to a tenant owner UID.
 * Prevents cross-tenant username collisions in Firebase Auth on Starter Tier.
 */
export function staffEmailForUsername(username: string, ownerUid: string): string {
  const cleanUser = normalizeUsername(username);
  const shortOwner = (ownerUid || 'default').trim().toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 10) || 'default';
  return `${cleanUser}.${shortOwner}@${STAFF_EMAIL_DOMAIN}`;
}

export interface LegacyUserLike extends User {
  password?: string;
}

/**
 * Strip any plaintext password field before persisting User objects to localStorage or Firestore.
 */
export function sanitizeUserForStorage<T extends Partial<LegacyUserLike>>(user: T): Omit<T, 'password'> {
  if (!user || typeof user !== 'object') return user;
  const copy = { ...user } as T & { password?: unknown };
  delete copy.password;
  return copy;
}

export function sanitizeUserListForStorage<T extends Partial<LegacyUserLike>>(users: T[]): Array<Omit<T, 'password'>> {
  if (!Array.isArray(users)) return [];
  return users.map(u => sanitizeUserForStorage(u));
}

export interface ResolveRoleInput {
  authUid: string | null;
  authEmail?: string | null;
  tenantOwnerUid: string | null;
  staffDirectoryRole?: AppRole | null;
  memberDocRole?: AppRole | null;
  isAuthorizedDevice?: boolean;
  isDevMode: boolean;
  isDevOfflineBypass?: boolean;
}

/**
 * Resolve authoritative application role strictly from authenticated identity and Firestore directory/member docs.
 * Ignores client storage tampering (sessionStorage/localStorage) in production.
 */
export function resolveEffectiveRole(input: ResolveRoleInput): AppRole | null {
  if (input.isDevMode && input.isDevOfflineBypass) {
    return 'owner';
  }

  if (!input.authUid || input.authUid.startsWith('offline_')) {
    return null;
  }

  // Explicit staff record always locks user to 'karyawan' even if localStorage was tampered
  if (input.staffDirectoryRole === 'karyawan' || input.memberDocRole === 'karyawan') {
    return 'karyawan';
  }

  // Tenant owner matches their own users_db/{ownerUid} path, or an authorized linked device
  if (!input.tenantOwnerUid || input.authUid === input.tenantOwnerUid || input.isAuthorizedDevice) {
    return 'owner';
  }

  return null;
}

export function hasPermission(
  user: Pick<User, 'role' | 'permissions'> | null | undefined,
  permission: Exclude<StaffPermission, 'all'>,
  effectiveRole?: AppRole | null
): boolean {
  if (effectiveRole === 'karyawan') {
    const perms = user?.permissions || [];
    return perms.includes('all') || perms.includes(permission);
  }
  if (effectiveRole === 'owner' || user?.role === 'owner') {
    return true;
  }
  const perms = user?.permissions || [];
  return perms.includes('all') || perms.includes(permission);
}

export function canAccessEmployeeTab(
  tab: EmployeeTabKey,
  user: Pick<User, 'role' | 'permissions'> | null | undefined,
  effectiveRole?: AppRole | null
): boolean {
  switch (tab) {
    case 'input_transaksi':
      return hasPermission(user, 'create_order', effectiveRole);
    case 'input_pengeluaran':
      return hasPermission(user, 'manage_expenses', effectiveRole);
    case 'absensi_harian':
      return hasPermission(user, 'manage_attendance', effectiveRole);
    case 'antrean_cucian':
    case 'transaksi_selesai':
    case 'manajemen_pelanggan':
      return true;
    default:
      return false;
  }
}

export function getFirstAllowedEmployeeTab(
  user: Pick<User, 'role' | 'permissions'> | null | undefined,
  effectiveRole?: AppRole | null
): EmployeeTabKey {
  if (canAccessEmployeeTab('input_transaksi', user, effectiveRole)) {
    return 'input_transaksi';
  }
  return 'antrean_cucian';
}
