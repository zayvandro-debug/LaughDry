/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import type { User as FirebaseUser } from 'firebase/auth';
import {
  auth,
  db,
  collection,
  doc,
  getDoc,
  getDocs,
  setDoc,
  deleteDoc,
  isFirebaseQuotaExceeded,
  sanitizeFirestoreData,
} from '../lib/firebase';

export interface AuthorizedAccessEntry {
  id: string;
  label?: string;
  grantedAt?: string;
  grantedBy?: string;
}

export interface TenantMemberEntry {
  authUid: string;
  userId: string;
  username: string;
  role: 'karyawan';
  branchId: string;
  permissions: string[];
  active: boolean;
  updatedAt?: string;
}

export async function ensureOwnEmailMapping(user: FirebaseUser | null): Promise<void> {
  if (!user || !user.email || !user.emailVerified) return;
  if (isFirebaseQuotaExceeded()) return;
  try {
    const emailClean = user.email.toLowerCase().trim();
    await setDoc(doc(db, 'email_mappings', emailClean), { uid: user.uid });
  } catch (err) {
    console.warn('[tenantAccess] Register own email_mapping skipped:', err);
  }
}

export async function listAuthorizedUids(ownerUid: string): Promise<AuthorizedAccessEntry[]> {
  if (!ownerUid || ownerUid.startsWith('offline_')) return [];
  const snap = await getDocs(collection(db, `users_db/${ownerUid}/authorized_uids`));
  const items: AuthorizedAccessEntry[] = [];
  snap.forEach((d) => items.push(d.data() as AuthorizedAccessEntry));
  return items;
}

export async function addAuthorizedUid(
  ownerUid: string,
  targetUid: string,
  label?: string
): Promise<void> {
  const cleanUid = (targetUid || '').trim();
  if (!cleanUid || cleanUid.length > 128 || !/^[a-zA-Z0-9_.-]+$/.test(cleanUid)) {
    throw new Error('Format UID perangkat tidak valid.');
  }
  await setDoc(
    doc(db, `users_db/${ownerUid}/authorized_uids`, cleanUid),
    sanitizeFirestoreData({
      id: cleanUid,
      ...(label?.trim() ? { label: label.trim().slice(0, 120) } : {}),
      grantedAt: new Date().toISOString(),
      grantedBy: auth.currentUser?.uid || ownerUid,
    })
  );
}

export async function revokeAuthorizedUid(ownerUid: string, targetUid: string): Promise<void> {
  const cleanUid = (targetUid || '').trim();
  if (!cleanUid) return;
  await deleteDoc(doc(db, `users_db/${ownerUid}/authorized_uids`, cleanUid));
}

export async function listAuthorizedEmails(ownerUid: string): Promise<AuthorizedAccessEntry[]> {
  if (!ownerUid || ownerUid.startsWith('offline_')) return [];
  const snap = await getDocs(collection(db, `users_db/${ownerUid}/authorized_emails`));
  const items: AuthorizedAccessEntry[] = [];
  snap.forEach((d) => items.push(d.data() as AuthorizedAccessEntry));
  return items;
}

export async function addAuthorizedEmail(
  ownerUid: string,
  targetEmail: string,
  label?: string
): Promise<void> {
  const cleanEmail = (targetEmail || '').trim().toLowerCase();
  if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail) || cleanEmail.length > 200) {
    throw new Error('Format email tidak valid.');
  }
  await setDoc(
    doc(db, `users_db/${ownerUid}/authorized_emails`, cleanEmail),
    sanitizeFirestoreData({
      id: cleanEmail,
      ...(label?.trim() ? { label: label.trim().slice(0, 120) } : {}),
      grantedAt: new Date().toISOString(),
      grantedBy: auth.currentUser?.uid || ownerUid,
    })
  );
}

export async function revokeAuthorizedEmail(ownerUid: string, targetEmail: string): Promise<void> {
  const cleanEmail = (targetEmail || '').trim().toLowerCase();
  if (!cleanEmail) return;
  await deleteDoc(doc(db, `users_db/${ownerUid}/authorized_emails`, cleanEmail));
}

export async function listTenantMembers(ownerUid: string): Promise<TenantMemberEntry[]> {
  if (!ownerUid || ownerUid.startsWith('offline_')) return [];
  const snap = await getDocs(collection(db, `users_db/${ownerUid}/members`));
  const items: TenantMemberEntry[] = [];
  snap.forEach((d) => items.push(d.data() as TenantMemberEntry));
  return items;
}

export async function updateTenantMemberAccess(
  ownerUid: string,
  member: TenantMemberEntry,
  updates: { active?: boolean; permissions?: string[]; branchId?: string }
): Promise<void> {
  const nextActive = updates.active !== undefined ? updates.active : member.active;
  const nextPerms = updates.permissions !== undefined ? updates.permissions : member.permissions;
  const nextBranch = updates.branchId !== undefined ? updates.branchId : member.branchId;
  const nowIso = new Date().toISOString();

  await setDoc(
    doc(db, `users_db/${ownerUid}/members`, member.authUid),
    sanitizeFirestoreData({
      authUid: member.authUid,
      userId: member.userId,
      username: member.username,
      role: 'karyawan',
      branchId: nextBranch,
      permissions: nextPerms,
      active: nextActive,
      updatedAt: nowIso,
    })
  );

  // Keep global staff_directory in sync when deactivating or adjusting branch/permissions
  const dirSnap = await getDoc(doc(db, 'staff_directory', member.authUid));
  if (dirSnap.exists()) {
    const existing = dirSnap.data();
    await setDoc(
      doc(db, 'staff_directory', member.authUid),
      sanitizeFirestoreData({
        ...existing,
        branchId: nextBranch,
        permissions: nextPerms,
        active: nextActive,
        updatedAt: nowIso,
      })
    );
  }
}
