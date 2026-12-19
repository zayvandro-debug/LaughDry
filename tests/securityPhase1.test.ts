import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  canAccessEmployeeTab,
  getFirstAllowedEmployeeTab,
  hasPermission,
  normalizeUsername,
  resolveEffectiveRole,
  sanitizeUserForStorage,
  sanitizeUserListForStorage,
  staffEmailForUsername,
} from '../src/utils/rbac';
import {
  checkRateLimit,
  formatLockoutMessage,
  recordFailedAttempt,
  resetRateLimit,
} from '../src/utils/authRateLimiter';

test('RBAC: normalizeUsername and deterministic staff email derivation', () => {
  assert.equal(normalizeUsername('  Rian.Kasir#1  '), 'rian.kasir1');
  const email1 = staffEmailForUsername('kasir_01', 'OwnerUidABC12345');
  const email2 = staffEmailForUsername('KASIR_01', 'OwnerUidABC12345');
  assert.equal(email1, email2);
  assert.ok(email1.endsWith('@staff.laughdry.app'));
});

test('RBAC: sanitizeUserForStorage strips plaintext password permanently', () => {
  const dirtyUser = {
    id: 'usr-2',
    name: 'Staf Satu',
    role: 'karyawan' as const,
    email: 'staf@laughdry.co.id',
    username: 'staf1',
    branchId: 'br-1',
    password: 'secret_plaintext_password',
    permissions: ['create_order'],
  };

  const clean = sanitizeUserForStorage(dirtyUser);
  assert.equal('password' in clean, false);
  assert.equal(clean.username, 'staf1');

  const cleanList = sanitizeUserListForStorage([dirtyUser]);
  assert.equal('password' in cleanList[0], false);
});

test('RBAC: resolveEffectiveRole blocks offline bypass in production and locks cashiers', () => {
  // Production must reject offline bypass & sentinel UIDs
  const devSentinelUid = ['offline', 'local', 'owner'].join('_');
  assert.equal(
    resolveEffectiveRole({
      authUid: devSentinelUid,
      tenantOwnerUid: devSentinelUid,
      isDevMode: false,
      isDevOfflineBypass: true,
    }),
    null
  );

  // Staff directory or member doc always locks user to 'karyawan'
  assert.equal(
    resolveEffectiveRole({
      authUid: 'staff-uid-123',
      authEmail: 'kasir.owner@staff.laughdry.app',
      tenantOwnerUid: 'owner-uid-999',
      staffDirectoryRole: 'karyawan',
      memberDocRole: 'karyawan',
      isDevMode: false,
    }),
    'karyawan'
  );

  // True owner UID receives 'owner'
  assert.equal(
    resolveEffectiveRole({
      authUid: 'owner-uid-999',
      authEmail: 'owner@example.com',
      tenantOwnerUid: 'owner-uid-999',
      isDevMode: false,
    }),
    'owner'
  );

  // Authorized secondary device listed by owner receives 'owner'
  assert.equal(
    resolveEffectiveRole({
      authUid: 'other-device-uid',
      authEmail: 'secondary-owner@example.com',
      tenantOwnerUid: 'owner-uid-999',
      isAuthorizedDevice: true,
      isDevMode: false,
    }),
    'owner'
  );

  // Mismatched non-staff UID is denied owner access
  assert.equal(
    resolveEffectiveRole({
      authUid: 'attacker-uid',
      authEmail: 'attacker@example.com',
      tenantOwnerUid: 'victim-owner-uid',
      isDevMode: false,
    }),
    null
  );
});

test('RBAC: cashier permissions restrict EmployeeConsole tabs & actions', () => {
  const limitedCashier = {
    role: 'karyawan' as const,
    permissions: ['manage_attendance'],
  };

  assert.equal(hasPermission(limitedCashier, 'create_order', 'karyawan'), false);
  assert.equal(hasPermission(limitedCashier, 'manage_expenses', 'karyawan'), false);
  assert.equal(hasPermission(limitedCashier, 'view_reports', 'karyawan'), false);
  assert.equal(hasPermission(limitedCashier, 'manage_attendance', 'karyawan'), true);

  assert.equal(canAccessEmployeeTab('input_transaksi', limitedCashier, 'karyawan'), false);
  assert.equal(canAccessEmployeeTab('input_pengeluaran', limitedCashier, 'karyawan'), false);
  assert.equal(canAccessEmployeeTab('absensi_harian', limitedCashier, 'karyawan'), true);
  assert.equal(canAccessEmployeeTab('antrean_cucian', limitedCashier, 'karyawan'), true);
  assert.equal(getFirstAllowedEmployeeTab(limitedCashier, 'karyawan'), 'antrean_cucian');

  // Owner retains full access
  const ownerUser = { role: 'owner' as const, permissions: [] };
  assert.equal(hasPermission(ownerUser, 'view_reports', 'owner'), true);
  assert.equal(canAccessEmployeeTab('input_transaksi', ownerUser, 'owner'), true);
  assert.equal(getFirstAllowedEmployeeTab(ownerUser, 'owner'), 'input_transaksi');
});

test('Rate limiter: locks out after 5 failed attempts and resets on success', () => {
  const scope = `test:cashier:${Date.now()}`;
  const t0 = 1_700_000_000_000;
  resetRateLimit(scope);

  for (let i = 1; i <= 4; i++) {
    const status = recordFailedAttempt(scope, t0 + i * 1000, 5);
    assert.equal(status.allowed, true);
    assert.equal(status.attempts, i);
  }

  const locked = recordFailedAttempt(scope, t0 + 5000, 5);
  assert.equal(locked.allowed, false);
  assert.equal(locked.remainingSeconds, 60);
  assert.match(formatLockoutMessage(locked.remainingSeconds), /1 menit 0 detik/);

  const midLockout = checkRateLimit(scope, t0 + 30_000);
  assert.equal(midLockout.allowed, false);
  assert.ok(midLockout.remainingSeconds > 0);

  // Escalating multiplier on next failure cycle after cooldown
  const afterCooldown = checkRateLimit(scope, t0 + 70_000);
  assert.equal(afterCooldown.allowed, true);

  resetRateLimit(scope);
  const afterReset = checkRateLimit(scope, t0 + 71_000);
  assert.equal(afterReset.allowed, true);
  assert.equal(afterReset.attempts, 0);
});

test('Security regression check: firestore rules & compiled dist bundle', () => {
  const rulesText = fs.readFileSync(path.resolve(process.cwd(), 'firestore.rules'), 'utf8');
  assert.ok(rulesText.includes("!('password' in data)"), 'firestore.rules must forbid password field in /users');
  assert.ok(rulesText.includes('match /staff_directory/{authUid}'), 'firestore.rules must secure /staff_directory');
  assert.ok(rulesText.includes('match /members/{authUid}'), 'firestore.rules must secure /members');

  const distDir = path.resolve(process.cwd(), 'dist');
  if (fs.existsSync(distDir)) {
    const assetsDir = path.join(distDir, 'assets');
    const jsFiles = fs.existsSync(assetsDir)
      ? fs.readdirSync(assetsDir).filter((f) => f.endsWith('.js')).map((f) => path.join(assetsDir, f))
      : [];

    for (const filePath of jsFiles) {
      const content = fs.readFileSync(filePath, 'utf8');
      assert.equal(content.includes('rian123'), false, `Production bundle ${filePath} must not contain rian123`);
      assert.equal(
        content.includes('offline_local_owner'),
        false,
        `Production bundle ${filePath} must not contain offline_local_owner`
      );
    }
  }
});
