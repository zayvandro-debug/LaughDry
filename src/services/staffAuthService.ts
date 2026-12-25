/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { initializeApp, deleteApp, getApps } from 'firebase/app';
import {
  getAuth,
  createUserWithEmailAndPassword,
  signInWithEmailAndPassword,
  signOut as rawSignOut,
  User as FirebaseUser,
} from 'firebase/auth';
import { deleteField, writeBatch } from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';
import { auth, db, doc, getDoc, setDoc, isOfflineSentinelUid, sanitizeFirestoreData } from '../lib/firebase';
import type { User } from '../types';
import {
  AppRole,
  normalizeUsername,
  resolveEffectiveRole,
  sanitizeUserForStorage,
  staffEmailForUsername,
} from '../utils/rbac';

export interface StaffDirectoryRecord {
  authUid: string;
  ownerUid: string;
  userId: string;
  username: string;
  authEmail: string;
  role: 'karyawan';
  branchId: string;
  permissions: string[];
  active: boolean;
  updatedAt: string;
}

export interface SessionAuthorizationResult {
  role: AppRole;
  tenantOwnerUid: string;
  staffUser: User | null;
  permissions: string[];
}

const PROVISION_APP_NAME = 'laughdry-staff-provisioner';

/**
 * Create or verify a staff Firebase Auth user on a temporary secondary Firebase App instance
 * so the active Owner session is never interrupted or signed out.
 */
export async function provisionStaffFirebaseAuth(
  email: string,
  password: string
): Promise<{ uid: string; email: string; createdNew: boolean }> {
  const cleanEmail = email.trim().toLowerCase();
  if (!password || password.length < 6) {
    throw new Error('Password staf minimal 6 karakter agar valid di Firebase Auth.');
  }

  const existing = getApps().find((a) => a.name === PROVISION_APP_NAME);
  if (existing) {
    try {
      await deleteApp(existing);
    } catch {
      // ignore cleanup error
    }
  }

  const secondaryApp = initializeApp(firebaseConfig, PROVISION_APP_NAME);
  const secondaryAuth = getAuth(secondaryApp);

  try {
    try {
      const cred = await createUserWithEmailAndPassword(secondaryAuth, cleanEmail, password);
      return { uid: cred.user.uid, email: cleanEmail, createdNew: true };
    } catch (err: any) {
      if (err?.code === 'auth/email-already-in-use') {
        const signInCred = await signInWithEmailAndPassword(secondaryAuth, cleanEmail, password);
        return { uid: signInCred.user.uid, email: cleanEmail, createdNew: false };
      }
      throw err;
    }
  } finally {
    try {
      await rawSignOut(secondaryAuth);
    } catch {
      // ignore
    }
    try {
      await deleteApp(secondaryApp);
    } catch {
      // ignore
    }
  }
}

/**
 * Publish authoritative Firestore RBAC directory & tenant membership documents for a cashier.
 * Firestore rules permit writing these ONLY by the tenant owner.
 */
export async function publishStaffAccessRecords(
  ownerUid: string,
  staffUser: User,
  staffAuthUid: string,
  staffAuthEmail: string
): Promise<void> {
  const cleanUsername = normalizeUsername(staffUser.username);
  const nowIso = new Date().toISOString();
  const permissions = Array.isArray(staffUser.permissions) ? staffUser.permissions : [];

  const directoryPayload: StaffDirectoryRecord = {
    authUid: staffAuthUid,
    ownerUid,
    userId: staffUser.id,
    username: cleanUsername,
    authEmail: staffAuthEmail,
    role: 'karyawan',
    branchId: staffUser.branchId || 'br-1',
    permissions,
    active: true,
    updatedAt: nowIso,
  };

  await setDoc(doc(db, 'staff_directory', staffAuthUid), sanitizeFirestoreData(directoryPayload));

  await setDoc(
    doc(db, `users_db/${ownerUid}/members`, staffAuthUid),
    sanitizeFirestoreData({
      authUid: staffAuthUid,
      userId: staffUser.id,
      username: cleanUsername,
      role: 'karyawan',
      branchId: staffUser.branchId || 'br-1',
      permissions,
      active: true,
      updatedAt: nowIso,
    })
  );

  await setDoc(
    doc(db, `users_db/${ownerUid}/staff_usernames`, cleanUsername),
    sanitizeFirestoreData({
      username: cleanUsername,
      authEmail: staffAuthEmail,
      authUid: staffAuthUid,
      userId: staffUser.id,
      ownerUid,
      updatedAt: nowIso,
    })
  );

  // NOTE: Cashiers MUST NEVER be added to users_db/{ownerUid}/authorized_uids.
  // authorized_uids is strictly reserved for secondary Owner device UIDs so a
  // partial revocation or missing staff_directory doc can never escalate a cashier to Owner.

  // Persist sanitized user doc (never store plaintext password)
  const cleanUser = sanitizeUserForStorage({
    ...staffUser,
    authUid: staffAuthUid,
    authEmail: staffAuthEmail,
    migratedToAuth: true,
    needsPasswordActivation: false,
  });

  await setDoc(
    doc(db, `users_db/${ownerUid}/users`, staffUser.id),
    {
      ...sanitizeFirestoreData(cleanUser),
      password: deleteField(),
    },
    { merge: true }
  );
}

/**
 * Atomically revoke cashier access documents in Firestore when Owner deletes a cashier.
 * Deletes legacy authorized_uids, members, staff_usernames, and staff_directory in one batch
 * so a partial failure can never leave a revoked cashier with Owner privileges.
 */
export async function revokeStaffAccessRecords(
  ownerUid: string,
  staffUser: Pick<User, 'id' | 'username' | 'authUid'>
): Promise<void> {
  const cleanUsername = normalizeUsername(staffUser.username);
  const batch = writeBatch(db);
  let hasOps = false;

  if (staffUser.authUid) {
    // Delete legacy authorized_uids entry first (if one was created by older versions)
    batch.delete(doc(db, `users_db/${ownerUid}/authorized_uids`, staffUser.authUid));
    batch.delete(doc(db, `users_db/${ownerUid}/members`, staffUser.authUid));
    batch.delete(doc(db, 'staff_directory', staffUser.authUid));
    hasOps = true;
  }

  if (cleanUsername) {
    batch.delete(doc(db, `users_db/${ownerUid}/staff_usernames`, cleanUsername));
    hasOps = true;
  }

  if (!hasOps) return;

  await batch.commit();
}

/**
 * Resolve tenant owner UID from direct UID string (ID Toko) or caller's own email_mappings doc.
 * Under Fase 2 privacy rules, /email_mappings/{email} is strictly readable by its verified email owner only.
 */
export async function resolveOwnerUidFromInput(ownerEmailOrId: string): Promise<string | null> {
  const trimmed = (ownerEmailOrId || '').trim();
  if (!trimmed) return null;
  if (!trimmed.includes('@')) {
    return trimmed;
  }
  const cleanEmail = trimmed.toLowerCase();
  const signedInEmail = auth.currentUser?.email?.toLowerCase().trim();
  if (!signedInEmail || signedInEmail !== cleanEmail) {
    throw new Error(
      'Demi privasi, pencarian lintas akun via email ditutup. Masukkan ID Toko (UID Owner) yang dapat disalin di Dasbor Owner.'
    );
  }
  const snap = await getDoc(doc(db, 'email_mappings', cleanEmail));
  if (snap.exists() && snap.data()?.uid) {
    return String(snap.data().uid);
  }
  return null;
}

/**
 * Authenticate a cashier via Firebase Auth using username + password (+ optional owner email/ID on fresh devices).
 */
export async function signInCashierWithUsername(params: {
  username: string;
  password: string;
  ownerEmailOrId?: string;
}): Promise<{ firebaseUser: FirebaseUser; authResult: SessionAuthorizationResult }> {
  const cleanUsername = normalizeUsername(params.username);
  if (!cleanUsername) {
    throw new Error('Username kasir tidak valid.');
  }
  if (!params.password) {
    throw new Error('Password kasir wajib diisi.');
  }

  let tenantOwnerUid =
    (typeof localStorage !== 'undefined' ? localStorage.getItem('laughdry_shared_database_id')?.trim() : '') ||
    auth.currentUser?.uid ||
    (typeof localStorage !== 'undefined' ? localStorage.getItem('laughdry_firebase_uid')?.trim() : '') ||
    '';

  if (params.ownerEmailOrId && params.ownerEmailOrId.trim()) {
    const resolved = await resolveOwnerUidFromInput(params.ownerEmailOrId);
    if (!resolved) {
      throw new Error('Email Owner atau ID Toko tidak ditemukan di database cloud.');
    }
    tenantOwnerUid = resolved;
  }

  if (!tenantOwnerUid || isOfflineSentinelUid(tenantOwnerUid)) {
    throw new Error('Perangkat belum terhubung ke toko Owner. Masukkan Email Owner toko Anda terlebih dahulu.');
  }

  // Check if owner saved a specific staff_usernames email mapping or fallback to deterministic email
  let targetAuthEmail = staffEmailForUsername(cleanUsername, tenantOwnerUid);
  try {
    const usernameSnap = await getDoc(doc(db, `users_db/${tenantOwnerUid}/staff_usernames`, cleanUsername));
    if (usernameSnap.exists() && usernameSnap.data()?.authEmail) {
      targetAuthEmail = String(usernameSnap.data().authEmail).trim().toLowerCase();
    }
  } catch {
    // Unauthenticated callers on fresh devices cannot read staff_usernames under private rules;
    // deterministic staffEmailForUsername(cleanUsername, tenantOwnerUid) works directly!
  }

  const cred = await signInWithEmailAndPassword(auth, targetAuthEmail, params.password);

  // Immediately bind tenant database path to the store owner UID
  if (typeof localStorage !== 'undefined') {
    localStorage.setItem('laughdry_shared_database_id', tenantOwnerUid);
    localStorage.setItem('laughdry_firebase_uid', cred.user.uid);
    localStorage.removeItem('laughdry_owner_logged_in');
  }
  if (typeof sessionStorage !== 'undefined') {
    sessionStorage.setItem('laughdry_active_role', 'karyawan');
  }

  const authResult = await fetchSessionAuthorization(cred.user);
  if (authResult.role !== 'karyawan') {
    throw new Error('Akun ini tidak terdaftar sebagai kasir aktif di toko ini. Hubungi Owner Anda.');
  }

  if (typeof sessionStorage !== 'undefined' && authResult.staffUser) {
    const perms = Array.isArray(authResult.permissions) && authResult.permissions.length > 0
      ? authResult.permissions
      : (authResult.staffUser.permissions || []);
    const crossBranch = perms.includes('cross_branch') || perms.includes('all') || Boolean(authResult.staffUser.allowCrossBranch);
    sessionStorage.setItem('laughdry_session_role', 'karyawan');
    sessionStorage.setItem('laughdry_active_role', 'karyawan');
    sessionStorage.setItem('laughdry_active_branch_id', authResult.staffUser.branchId || '');
    sessionStorage.setItem('laughdry_active_cross_branch', crossBranch ? 'true' : 'false');
    sessionStorage.setItem('laughdry_active_permissions', JSON.stringify(perms));
  }

  return { firebaseUser: cred.user, authResult };
}

/**
 * Authoritatively fetch the caller's role, tenantOwnerUid, and staff profile from Firestore.
 */
export async function fetchSessionAuthorization(
  firebaseUser: FirebaseUser | null,
  isDevOfflineBypass: boolean = false
): Promise<SessionAuthorizationResult> {
  if (import.meta.env.DEV && isDevOfflineBypass) {
    return {
      role: 'owner',
      tenantOwnerUid: 'offline_local_owner',
      staffUser: null,
      permissions: ['all'],
    };
  }

  if (!firebaseUser || isOfflineSentinelUid(firebaseUser.uid)) {
    throw new Error('Sesi autentikasi Firebase tidak valid.');
  }

  const isDevMode = import.meta.env.DEV;

  const sharedDbId =
    typeof localStorage !== 'undefined' ? localStorage.getItem('laughdry_shared_database_id')?.trim() || '' : '';

  // 1. Check root staff_directory/{authUid} first — authoritative record of whether this UID is a cashier
  let staffDir: StaffDirectoryRecord | null = null;
  try {
    const dirSnap = await getDoc(doc(db, 'staff_directory', firebaseUser.uid));
    if (dirSnap.exists()) {
      staffDir = dirSnap.data() as StaffDirectoryRecord;
    }
  } catch (err) {
    console.warn('staff_directory lookup note:', err);
  }

  if (staffDir && staffDir.active !== false && staffDir.role === 'karyawan') {
    const ownerUid = staffDir.ownerUid;
    if (typeof localStorage !== 'undefined' && ownerUid) {
      localStorage.setItem('laughdry_shared_database_id', ownerUid);
    }

    // Fetch live member doc inside tenant for freshest permissions & branch
    let liveMemberPerms = staffDir.permissions || [];
    let liveBranchId = staffDir.branchId || 'br-1';
    let memberRole: AppRole = 'karyawan';
    try {
      const memberSnap = await getDoc(doc(db, `users_db/${ownerUid}/members`, firebaseUser.uid));
      if (memberSnap.exists()) {
        const memberData = memberSnap.data();
        if (memberData?.active === false) {
          throw new Error('Akun kasir Anda telah dinonaktifkan oleh Owner.');
        }
        liveMemberPerms = Array.isArray(memberData?.permissions) ? memberData.permissions : liveMemberPerms;
        liveBranchId = memberData?.branchId || liveBranchId;
        memberRole = memberData?.role === 'karyawan' ? 'karyawan' : 'karyawan';
      }
    } catch (err: any) {
      if (String(err?.message || '').includes('dinonaktifkan')) {
        throw err;
      }
    }

    // Load staff display record from users/{userId}
    let staffUser: User = {
      id: staffDir.userId,
      name: staffDir.username,
      role: 'karyawan',
      email: staffDir.authEmail,
      authEmail: staffDir.authEmail,
      authUid: firebaseUser.uid,
      username: staffDir.username,
      branchId: liveBranchId,
      permissions: liveMemberPerms,
      migratedToAuth: true,
    };

    try {
      const userDocSnap = await getDoc(doc(db, `users_db/${ownerUid}/users`, staffDir.userId));
      if (userDocSnap.exists()) {
        const rawUser = userDocSnap.data() as User;
        staffUser = sanitizeUserForStorage({
          ...rawUser,
          role: 'karyawan',
          branchId: liveBranchId,
          permissions: liveMemberPerms,
          authUid: firebaseUser.uid,
          authEmail: staffDir.authEmail,
          migratedToAuth: true,
        });
      }
    } catch {
      // keep directory-derived fallback
    }

    const effectiveRole = resolveEffectiveRole({
      authUid: firebaseUser.uid,
      authEmail: firebaseUser.email,
      tenantOwnerUid: ownerUid,
      staffDirectoryRole: 'karyawan',
      memberDocRole: memberRole,
      isDevMode,
    });

    return {
      role: effectiveRole || 'karyawan',
      tenantOwnerUid: ownerUid,
      staffUser,
      permissions: liveMemberPerms,
    };
  }

  // 2. If a sharedDbId exists (e.g., authorized secondary Owner device or Kasir without staff_directory doc yet)
  const targetOwnerUid = sharedDbId || firebaseUser.uid;
  let memberRoleFromDb: AppRole | null = null;
  let memberDataFromDb: any = null;
  let isAuthorizedDevice = firebaseUser.uid === targetOwnerUid;

  if (targetOwnerUid && targetOwnerUid !== firebaseUser.uid) {
    try {
      const memberSnap = await getDoc(doc(db, `users_db/${targetOwnerUid}/members`, firebaseUser.uid));
      if (memberSnap.exists()) {
        memberDataFromDb = memberSnap.data();
        if (memberDataFromDb?.role === 'karyawan') {
          memberRoleFromDb = 'karyawan';
        }
      }
    } catch {
      // ignore if not a member
    }

    if (!memberRoleFromDb) {
      try {
        const uidAuthSnap = await getDoc(doc(db, `users_db/${targetOwnerUid}/authorized_uids`, firebaseUser.uid));
        if (uidAuthSnap.exists() && uidAuthSnap.data()?.role !== 'karyawan') {
          isAuthorizedDevice = true;
        }
      } catch {
        // ignore if unauthorized
      }

      if (!isAuthorizedDevice && firebaseUser.email && firebaseUser.emailVerified) {
        try {
          const emailAuthSnap = await getDoc(
            doc(db, `users_db/${targetOwnerUid}/authorized_emails`, firebaseUser.email.toLowerCase().trim())
          );
          if (emailAuthSnap.exists()) {
            isAuthorizedDevice = true;
          }
        } catch {
          // ignore if unauthorized
        }
      }
    }
  }

  const isOwnerSession = isAuthorizedDevice && memberRoleFromDb !== 'karyawan';

  const effectiveRole = resolveEffectiveRole({
    authUid: firebaseUser.uid,
    authEmail: firebaseUser.email,
    tenantOwnerUid: targetOwnerUid,
    staffDirectoryRole: staffDir?.role || null,
    memberDocRole: memberRoleFromDb,
    isAuthorizedDevice,
    isDevMode,
  });

  if (effectiveRole === 'karyawan' && memberDataFromDb) {
    const perms = Array.isArray(memberDataFromDb.permissions) ? memberDataFromDb.permissions : [];
    const staffUser: User = {
      id: memberDataFromDb.userId || firebaseUser.uid,
      name: memberDataFromDb.username || firebaseUser.email || 'Kasir',
      role: 'karyawan',
      email: firebaseUser.email || '',
      authUid: firebaseUser.uid,
      username: memberDataFromDb.username || 'kasir',
      branchId: memberDataFromDb.branchId || 'br-1',
      permissions: perms,
      migratedToAuth: true,
    };
    return {
      role: 'karyawan',
      tenantOwnerUid: targetOwnerUid,
      staffUser,
      permissions: perms,
    };
  }

  if (effectiveRole === 'owner') {
    return {
      role: 'owner',
      tenantOwnerUid: isOwnerSession ? targetOwnerUid : firebaseUser.uid,
      staffUser: null,
      permissions: ['all'],
    };
  }

  // Signed-in Firebase user trying to access an unrelated sharedDbId they don't own or belong to:
  // Reset sharedDbId to their own isolated UID so they are only owner of their own empty workspace!
  if (typeof localStorage !== 'undefined' && sharedDbId && sharedDbId !== firebaseUser.uid) {
    localStorage.removeItem('laughdry_shared_database_id');
    localStorage.removeItem('laughdry_shared_database_email');
  }

  return {
    role: 'owner',
    tenantOwnerUid: firebaseUser.uid,
    staffUser: null,
    permissions: ['all'],
  };
}
