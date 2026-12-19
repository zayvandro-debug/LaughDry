/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { deleteField } from 'firebase/firestore';
import { db, collection, doc, getDocs, setDoc, isOfflineSentinelUid, sanitizeFirestoreData } from '../lib/firebase';
import type { User } from '../types';
import {
  LegacyUserLike,
  normalizeUsername,
  sanitizeUserForStorage,
  sanitizeUserListForStorage,
  staffEmailForUsername,
} from '../utils/rbac';
import { provisionStaffFirebaseAuth, publishStaffAccessRecords } from './staffAuthService';

export interface MigrationSummary {
  migratedCount: number;
  alreadyMigratedCount: number;
  strippedPasswordCount: number;
  needsActivationUsernames: string[];
  errors: string[];
}

/**
 * Idempotent migration script for legacy localStorage & Firestore user accounts:
 * 1. Creates Firebase Auth accounts for legacy cashiers using their existing username + legacy password
 *    (so cashiers do NOT need a new password when legacy password >= 6 chars).
 * 2. Publishes /staff_directory and /users_db/{ownerUid}/members documents for RBAC enforcement.
 * 3. Permanently strips plaintext `password` fields from both Firestore (/users_db/{ownerUid}/users) and localStorage.
 * 4. Cleans insecure legacy flags (laughdry_owner_logged_in, etc.).
 */
export async function migrateLegacyAccountsToFirebaseAuth(ownerUid: string): Promise<MigrationSummary> {
  const summary: MigrationSummary = {
    migratedCount: 0,
    alreadyMigratedCount: 0,
    strippedPasswordCount: 0,
    needsActivationUsernames: [],
    errors: [],
  };

  if (!ownerUid || isOfflineSentinelUid(ownerUid) || ownerUid === 'default') {
    return summary;
  }

  // Always strip obsolete insecure session flags
  if (typeof localStorage !== 'undefined') {
    localStorage.removeItem('laughdry_owner_logged_in');
    if (!import.meta.env.DEV) {
      localStorage.removeItem('laughdry_firebase_disabled');
      if (isOfflineSentinelUid(localStorage.getItem('laughdry_firebase_uid'))) {
        localStorage.setItem('laughdry_firebase_uid', ownerUid);
      }
    }
  }

  const legacyUsersMap = new Map<string, LegacyUserLike>();

  // 1. Read raw Firestore user docs before local sanitization
  try {
    const snap = await getDocs(collection(db, `users_db/${ownerUid}/users`));
    snap.forEach((docSnap: any) => {
      const data = docSnap.data() as LegacyUserLike;
      if (data && data.id) {
        legacyUsersMap.set(data.id, data);
      }
    });
  } catch (err: any) {
    summary.errors.push(`Gagal membaca Firestore users saat migrasi: ${err?.message || err}`);
  }

  // 2. Merge any legacy users still present only in localStorage
  if (typeof localStorage !== 'undefined') {
    try {
      const rawLocal = localStorage.getItem('laughdry_users');
      if (rawLocal) {
        const parsedLocal = JSON.parse(rawLocal) as LegacyUserLike[];
        if (Array.isArray(parsedLocal)) {
          for (const localUser of parsedLocal) {
            if (!localUser || !localUser.id) continue;
            const existing = legacyUsersMap.get(localUser.id);
            if (!existing) {
              legacyUsersMap.set(localUser.id, localUser);
            } else if (!existing.password && localUser.password) {
              legacyUsersMap.set(localUser.id, { ...existing, password: localUser.password });
            }
          }
        }
      }
    } catch {
      // ignore invalid JSON
    }
  }

  const updatedCleanUsers: User[] = [];

  for (const legacyUser of legacyUsersMap.values()) {
    const hasPlaintextPassword = typeof legacyUser.password === 'string' && legacyUser.password.length > 0;

    if (legacyUser.role === 'owner') {
      const cleanOwner: User = sanitizeUserForStorage({
        ...legacyUser,
        authUid: legacyUser.authUid || ownerUid,
        migratedToAuth: true,
        needsPasswordActivation: false,
      });
      updatedCleanUsers.push(cleanOwner);

      if (hasPlaintextPassword || !legacyUser.migratedToAuth) {
        try {
          await setDoc(
            doc(db, `users_db/${ownerUid}/users`, cleanOwner.id),
            {
              ...sanitizeFirestoreData(cleanOwner),
              password: deleteField(),
            },
            { merge: true }
          );
          if (hasPlaintextPassword) summary.strippedPasswordCount++;
        } catch (err: any) {
          summary.errors.push(`Owner cleanup gagal: ${err?.message || err}`);
        }
      }
      continue;
    }

    // Cashier ('karyawan') migration
    const cleanUsername = normalizeUsername(legacyUser.username || legacyUser.id);
    const derivedEmail = legacyUser.authEmail || staffEmailForUsername(cleanUsername, ownerUid);

    if (legacyUser.migratedToAuth && legacyUser.authUid && !hasPlaintextPassword) {
      summary.alreadyMigratedCount++;
      updatedCleanUsers.push(sanitizeUserForStorage(legacyUser));
      continue;
    }

    if (legacyUser.migratedToAuth && legacyUser.authUid && hasPlaintextPassword) {
      // Only strip leftover password field & refresh RBAC docs
      const cleanUser: User = sanitizeUserForStorage(legacyUser);
      updatedCleanUsers.push(cleanUser);
      try {
        await publishStaffAccessRecords(ownerUid, cleanUser, legacyUser.authUid, derivedEmail);
        summary.strippedPasswordCount++;
      } catch (err: any) {
        summary.errors.push(`Strip password [${cleanUsername}] gagal: ${err?.message || err}`);
      }
      continue;
    }

    const legacyPass = (legacyUser.password || '').trim();

    if (legacyPass.length >= 6) {
      try {
        const provisioned = await provisionStaffFirebaseAuth(derivedEmail, legacyPass);
        const migratedUser: User = sanitizeUserForStorage({
          ...legacyUser,
          username: cleanUsername,
          email: legacyUser.email || derivedEmail,
          authUid: provisioned.uid,
          authEmail: provisioned.email,
          migratedToAuth: true,
          needsPasswordActivation: false,
        });

        await publishStaffAccessRecords(ownerUid, migratedUser, provisioned.uid, provisioned.email);
        updatedCleanUsers.push(migratedUser);
        summary.migratedCount++;
        if (hasPlaintextPassword) summary.strippedPasswordCount++;
      } catch (err: any) {
        const cleanFallback: User = sanitizeUserForStorage({
          ...legacyUser,
          username: cleanUsername,
          authEmail: derivedEmail,
          migratedToAuth: false,
          needsPasswordActivation: true,
        });
        updatedCleanUsers.push(cleanFallback);
        summary.needsActivationUsernames.push(cleanUsername);
        summary.errors.push(`Migrasi Auth kasir [${cleanUsername}] gagal: ${err?.message || err}`);

        // Still strip plaintext password immediately so zero passwords remain stored
        try {
          await setDoc(
            doc(db, `users_db/${ownerUid}/users`, cleanFallback.id),
            { ...sanitizeFirestoreData(cleanFallback), password: deleteField() },
            { merge: true }
          );
          if (hasPlaintextPassword) summary.strippedPasswordCount++;
        } catch {
          // ignore
        }
      }
    } else {
      // Legacy password < 6 chars cannot be imported into Firebase Auth directly; strip plaintext immediately & flag for Owner activation
      const needsResetUser: User = sanitizeUserForStorage({
        ...legacyUser,
        username: cleanUsername,
        authEmail: derivedEmail,
        migratedToAuth: false,
        needsPasswordActivation: true,
      });
      updatedCleanUsers.push(needsResetUser);
      summary.needsActivationUsernames.push(cleanUsername);

      try {
        await setDoc(
          doc(db, `users_db/${ownerUid}/users`, needsResetUser.id),
          { ...sanitizeFirestoreData(needsResetUser), password: deleteField() },
          { merge: true }
        );
        if (hasPlaintextPassword) summary.strippedPasswordCount++;
      } catch (err: any) {
        summary.errors.push(`Pembersihan akun [${cleanUsername}] gagal: ${err?.message || err}`);
      }
    }
  }

  // Persist sanitized user list to localStorage without any password field
  if (typeof localStorage !== 'undefined' && updatedCleanUsers.length > 0) {
    localStorage.setItem('laughdry_users', JSON.stringify(sanitizeUserListForStorage(updatedCleanUsers)));
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('laughdry_data_changed'));
    }
  }

  return summary;
}
