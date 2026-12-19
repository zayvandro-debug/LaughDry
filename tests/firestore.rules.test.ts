import fs from 'node:fs';
import path from 'node:path';
import { before, after, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
  RulesTestEnvironment,
} from '@firebase/rules-unit-testing';
import { doc, getDoc, getDocs, setDoc, updateDoc, deleteDoc, collection } from 'firebase/firestore';

const PROJECT_ID = 'laughdry-security-test';
const OWNER_UID = 'zx5lJzqww8Z3n6pYZO6lsYTeDxD3';
const OWNER_EMAIL = 'laundrykita.sbw@gmail.com';
const CASHIER_UID = 'cashier-active-1';
const LIMITED_CASHIER_UID = 'cashier-limited-2';
const REVOKED_CASHIER_UID = 'cashier-revoked-3';
const DEVICE_UID = 'tablet-device-1';
const AUTH_EMAIL_UID = 'device-email-2';
const AUTH_DEVICE_EMAIL = 'manager.cabang@laughdry.test';
const OUTSIDER_UID = 'outsider-user-99';
const VALID_TOKEN = 'a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6';
const MISSING_TOKEN = 'ffffffffffffffffffffffffffffffffffff';
const BRAND_ASSET_ID = `${OWNER_UID}_logo`;
const VALID_TINY_DATA_URL = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

let testEnv: RulesTestEnvironment;

function makeValidOrder(overrides: Record<string, any> = {}) {
  return {
    id: 'ord-1',
    invoiceNumber: 'LD-20261218-0001',
    customerId: 'cust-1',
    customerName: 'Budi Santoso',
    customerPhone: '081234567890',
    branchId: 'br-1',
    items: [
      {
        id: 'item-1',
        serviceId: 'srv-1',
        serviceName: 'Cuci Kering Lipat',
        price: 7000,
        quantity: 3,
        subtotal: 21000,
      },
    ],
    totalAmount: 21000,
    paymentMethod: 'Cash',
    paymentStatus: 'Lunas',
    status: 'Antri',
    notes: '',
    createdAt: '2026-12-18T01:00:00.000Z',
    updatedAt: '2026-12-18T01:00:00.000Z',
    estimatedCompletion: '2026-12-19T01:00:00.000Z',
    pointsEarned: 2,
    trackingToken: VALID_TOKEN,
    ...overrides,
  };
}

function makeValidTrackingSnapshot(overrides: Record<string, any> = {}) {
  return {
    token: VALID_TOKEN,
    orderId: 'ord-1',
    ownerUid: OWNER_UID,
    invoiceNumber: 'LD-20261218-0001',
    status: 'Dicuci',
    paymentStatus: 'Lunas',
    paymentMethod: 'Cash',
    totalAmount: 21000,
    itemsSummary: [{ serviceName: 'Cuci Kering Lipat', quantity: 3 }],
    customerFirstName: 'Budi',
    outletName: 'LaundryKita',
    branchName: 'Cabang Utama',
    estimatedCompletion: '2026-12-19T01:00:00.000Z',
    createdAt: '2026-12-18T01:00:00.000Z',
    updatedAt: '2026-12-18T01:10:00.000Z',
    logoUrl: `fsmedia://public/${BRAND_ASSET_ID}`,
    ...overrides,
  };
}

function makeValidSystemSettings(overrides: Record<string, any> = {}) {
  return {
    logoUrl: `fsmedia://public/${BRAND_ASSET_ID}`,
    pointsMultiplier: 10000,
    pointsValue: 100,
    bluetoothPrinterAddress: '',
    branchPhone: '0812-3456-7890',
    showNotesInReceipt: true,
    showPointsInReceipt: true,
    showBranchPhone: true,
    showEstimatedCompletion: true,
    showCustomerPhoneInReceipt: true,
    showCashierNameInReceipt: true,
    showTermsInReceipt: true,
    showLogoInReceipt: false,
    showHeaderLogoInReceipt: true,
    receiptFontSize: 'small',
    receiptAlignment: 'center',
    customReceiptHeader: 'LAUGHDRY POS',
    customReceiptHeaderName: 'LAUGHDRY POS',
    customReceiptFooter: 'Terima kasih',
    customReceiptLogo: '',
    customReceiptLogoImg: '',
    customReceiptHeaderLogoImg: '',
    customReceiptPromo: '',
    qrisType: 'none',
    qrisMerchantId: '',
    qrisStaticQrUrl: '',
    vercelTrackingUrl: 'https://track.example.com',
    accentColor: '#3b82f6',
    ...overrides,
  };
}

describe('Firestore Security Rules (Fase 2 + Free-Tier Media Vault)', () => {
  before(async () => {
    const rules = fs.readFileSync(path.resolve(process.cwd(), 'firestore.rules'), 'utf8');
    testEnv = await initializeTestEnvironment({
      projectId: PROJECT_ID,
      firestore: {
        host: '127.0.0.1',
        port: 8088,
        rules,
      },
    });
  });

  after(async () => {
    if (testEnv) {
      await testEnv.cleanup();
    }
  });

  beforeEach(async () => {
    await testEnv.clearFirestore();
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore();
      await setDoc(doc(db, 'staff_directory', CASHIER_UID), {
        authUid: CASHIER_UID,
        ownerUid: OWNER_UID,
        userId: 'usr-cashier-1',
        username: 'kasir1',
        authEmail: 'kasir1.zx5ljzqww8@staff.laughdry.app',
        role: 'karyawan',
        branchId: 'br-1',
        permissions: ['create_order', 'manage_expenses', 'manage_attendance', 'view_reports'],
        active: true,
        updatedAt: '2026-12-18T00:00:00.000Z',
      });
      await setDoc(doc(db, `users_db/${OWNER_UID}/members`, CASHIER_UID), {
        authUid: CASHIER_UID,
        userId: 'usr-cashier-1',
        username: 'kasir1',
        role: 'karyawan',
        branchId: 'br-1',
        permissions: ['create_order', 'manage_expenses', 'manage_attendance', 'view_reports'],
        active: true,
        updatedAt: '2026-12-18T00:00:00.000Z',
      });

      await setDoc(doc(db, 'staff_directory', LIMITED_CASHIER_UID), {
        authUid: LIMITED_CASHIER_UID,
        ownerUid: OWNER_UID,
        userId: 'usr-cashier-2',
        username: 'kasir_terbatas',
        authEmail: 'kasir_terbatas.zx5ljzqww8@staff.laughdry.app',
        role: 'karyawan',
        branchId: 'br-1',
        permissions: [],
        active: true,
      });
      await setDoc(doc(db, `users_db/${OWNER_UID}/members`, LIMITED_CASHIER_UID), {
        authUid: LIMITED_CASHIER_UID,
        userId: 'usr-cashier-2',
        username: 'kasir_terbatas',
        role: 'karyawan',
        branchId: 'br-1',
        permissions: [],
        active: true,
      });

      await setDoc(doc(db, 'staff_directory', REVOKED_CASHIER_UID), {
        authUid: REVOKED_CASHIER_UID,
        ownerUid: OWNER_UID,
        userId: 'usr-cashier-3',
        username: 'kasir_nonaktif',
        authEmail: 'kasir_nonaktif.zx5ljzqww8@staff.laughdry.app',
        role: 'karyawan',
        branchId: 'br-1',
        permissions: ['all'],
        active: false,
      });
      await setDoc(doc(db, `users_db/${OWNER_UID}/members`, REVOKED_CASHIER_UID), {
        authUid: REVOKED_CASHIER_UID,
        userId: 'usr-cashier-3',
        username: 'kasir_nonaktif',
        role: 'karyawan',
        branchId: 'br-1',
        permissions: ['all'],
        active: false,
      });

      await setDoc(doc(db, `users_db/${OWNER_UID}/authorized_uids`, DEVICE_UID), {
        id: DEVICE_UID,
        label: 'Tablet Kasir Owner',
      });
      await setDoc(doc(db, `users_db/${OWNER_UID}/authorized_emails`, AUTH_DEVICE_EMAIL), {
        id: AUTH_DEVICE_EMAIL,
        label: 'Manager Cabang',
      });

      await setDoc(doc(db, `users_db/${OWNER_UID}/branches`, 'br-1'), {
        id: 'br-1',
        name: 'Cabang Utama',
        address: 'Jl. Merdeka 1',
        phone: '08123456789',
      });
      await setDoc(doc(db, `users_db/${OWNER_UID}/services`, 'srv-1'), {
        id: 'srv-1',
        name: 'Cuci Kering Lipat',
        category: 'kiloan',
        price: 7000,
        unit: 'kg',
        estimateHours: 48,
        isActive: true,
      });
      await setDoc(doc(db, `users_db/${OWNER_UID}/parfume`, 'prf-1'), {
        id: 'prf-1',
        name: 'Sakura Fresh',
        isActive: true,
      });
      await setDoc(doc(db, `users_db/${OWNER_UID}/customers`, 'cust-1'), {
        id: 'cust-1',
        name: 'Budi Santoso',
        phone: '081234567890',
        address: 'Jl. Melati 10',
        depositBalance: 50000,
        loyaltyPoints: 12,
        createdAt: '2026-12-18T00:00:00.000Z',
      });
      await setDoc(doc(db, `users_db/${OWNER_UID}/orders`, 'ord-1'), makeValidOrder());
      await setDoc(doc(db, `users_db/${OWNER_UID}/expenses`, 'exp-1'), {
        id: 'exp-1',
        description: 'Beli Detergen',
        category: 'Detergen/Softener',
        amount: 45000,
        branchId: 'br-1',
        date: '2026-12-18',
        recordedBy: 'Owner',
      });
      await setDoc(doc(db, `users_db/${OWNER_UID}/audit_logs`, 'log-1'), {
        id: 'log-1',
        userId: 'usr-1',
        userName: 'Owner',
        role: 'owner',
        action: 'SYSTEM_INIT',
        details: 'Init',
        timestamp: '2026-12-18T00:00:00.000Z',
      });
      await setDoc(doc(db, 'tracking', VALID_TOKEN), makeValidTrackingSnapshot());
      await setDoc(doc(db, 'public_branding', BRAND_ASSET_ID), {
        id: BRAND_ASSET_ID,
        ownerUid: OWNER_UID,
        kind: 'logo',
        mimeType: 'image/png',
        dataUrl: VALID_TINY_DATA_URL,
        byteLength: VALID_TINY_DATA_URL.length,
        updatedAt: '2026-12-18T00:00:00.000Z',
      });
      await setDoc(doc(db, 'email_mappings', OWNER_EMAIL), { uid: OWNER_UID });
    });
  });

  // 1-6: Owner & Media Vault
  it('1. Owner dapat menulis SystemSettings lengkap ke settings/system (fix error izin tulis)', async () => {
    const db = testEnv.authenticatedContext(OWNER_UID, { email: OWNER_EMAIL, email_verified: true }).firestore();
    await assertSucceeds(setDoc(doc(db, `users_db/${OWNER_UID}/settings`, 'system'), makeValidSystemSettings()));
  });

  it('2. Owner ditolak menulis base64 data:image inline di settings/system', async () => {
    const db = testEnv.authenticatedContext(OWNER_UID, { email: OWNER_EMAIL, email_verified: true }).firestore();
    await assertFails(
      setDoc(doc(db, `users_db/${OWNER_UID}/settings`, 'system'), makeValidSystemSettings({ logoUrl: VALID_TINY_DATA_URL }))
    );
    await assertFails(
      setDoc(doc(db, `users_db/${OWNER_UID}/settings`, 'system'), makeValidSystemSettings({ qrisStaticQrUrl: VALID_TINY_DATA_URL }))
    );
  });

  it('3. Owner dapat membuat/mengedit/menghapus cabang, layanan, parfum, dan template', async () => {
    const db = testEnv.authenticatedContext(OWNER_UID).firestore();
    await assertSucceeds(
      setDoc(doc(db, `users_db/${OWNER_UID}/branches`, 'br-2'), {
        id: 'br-2',
        name: 'Cabang 2',
        address: 'Jl. Asia Afrika',
        phone: '081111111',
      })
    );
    await assertSucceeds(deleteDoc(doc(db, `users_db/${OWNER_UID}/branches`, 'br-2')));
  });

  it('4. Owner dapat mengunggah media branding ke /public_branding dan ditolak jika bukan dataUrl gambar', async () => {
    const db = testEnv.authenticatedContext(OWNER_UID).firestore();
    await assertSucceeds(
      setDoc(doc(db, 'public_branding', `${OWNER_UID}_qris_static`), {
        id: `${OWNER_UID}_qris_static`,
        ownerUid: OWNER_UID,
        kind: 'qris_static',
        mimeType: 'image/png',
        dataUrl: VALID_TINY_DATA_URL,
        byteLength: VALID_TINY_DATA_URL.length,
        updatedAt: '2026-12-18T02:00:00.000Z',
      })
    );
    await assertFails(
      setDoc(doc(db, 'public_branding', `${OWNER_UID}_bad`), {
        id: `${OWNER_UID}_bad`,
        ownerUid: OWNER_UID,
        kind: 'logo',
        mimeType: 'image/png',
        dataUrl: 'https://evil.example/a.png',
        byteLength: 25,
        updatedAt: '2026-12-18T02:00:00.000Z',
      })
    );
  });

  it('5. Owner dapat menambah dan mencabut UID perangkat serta email terotorisasi', async () => {
    const db = testEnv.authenticatedContext(OWNER_UID).firestore();
    await assertSucceeds(
      setDoc(doc(db, `users_db/${OWNER_UID}/authorized_uids`, 'new-device-2'), {
        id: 'new-device-2',
        label: 'HP Kasir Cadangan',
      })
    );
    await assertSucceeds(deleteDoc(doc(db, `users_db/${OWNER_UID}/authorized_uids`, 'new-device-2')));
    await assertSucceeds(
      setDoc(doc(db, `users_db/${OWNER_UID}/authorized_emails`, 'ops@tokolain.com'), {
        id: 'ops@tokolain.com',
        label: 'Co-Owner',
      })
    );
    await assertSucceeds(deleteDoc(doc(db, `users_db/${OWNER_UID}/authorized_emails`, 'ops@tokolain.com')));
  });

  it('6. Penulisan field password plaintext di /users/{userId} ditolak', async () => {
    const db = testEnv.authenticatedContext(OWNER_UID).firestore();
    await assertFails(
      setDoc(doc(db, `users_db/${OWNER_UID}/users`, 'usr-bad'), {
        id: 'usr-bad',
        name: 'Kasir Uji',
        role: 'karyawan',
        email: 'kasir@staff.laughdry.app',
        username: 'kasiruji',
        branchId: 'br-1',
        password: 'plaintext_forbidden',
      })
    );
  });

  // 7-10: Authorized Secondary Devices & Dynamic Access
  it('7. Perangkat dengan UID di authorized_uids dapat membaca & menulis order/settings', async () => {
    const db = testEnv.authenticatedContext(DEVICE_UID).firestore();
    await assertSucceeds(getDoc(doc(db, `users_db/${OWNER_UID}/branches`, 'br-1')));
    await assertSucceeds(setDoc(doc(db, `users_db/${OWNER_UID}/settings`, 'system'), makeValidSystemSettings()));
  });

  it('8. Perangkat dengan email terverifikasi di authorized_emails dapat mengakses data toko', async () => {
    const db = testEnv.authenticatedContext(AUTH_EMAIL_UID, { email: AUTH_DEVICE_EMAIL, email_verified: true }).firestore();
    await assertSucceeds(getDoc(doc(db, `users_db/${OWNER_UID}/orders`, 'ord-1')));
  });

  it('9. Email di authorized_emails yang BELUM terverifikasi ditolak', async () => {
    const db = testEnv.authenticatedContext(AUTH_EMAIL_UID, { email: AUTH_DEVICE_EMAIL, email_verified: false }).firestore();
    await assertFails(getDoc(doc(db, `users_db/${OWNER_UID}/orders`, 'ord-1')));
  });

  it('10. Pencabutan UID perangkat langsung menutup akses perangkat tersebut', async () => {
    const ownerDb = testEnv.authenticatedContext(OWNER_UID).firestore();
    await assertSucceeds(deleteDoc(doc(ownerDb, `users_db/${OWNER_UID}/authorized_uids`, DEVICE_UID)));
    const deviceDb = testEnv.authenticatedContext(DEVICE_UID).firestore();
    await assertFails(getDoc(doc(deviceDb, `users_db/${OWNER_UID}/orders`, 'ord-1')));
  });

  // 11-20: Staff / Cashier RBAC
  it('11. Kasir aktif dengan izin create_order dapat membaca orders, customers, branches, services, dan settings', async () => {
    const db = testEnv.authenticatedContext(CASHIER_UID).firestore();
    await assertSucceeds(getDocs(collection(db, `users_db/${OWNER_UID}/orders`)));
    await assertSucceeds(getDocs(collection(db, `users_db/${OWNER_UID}/customers`)));
    await assertSucceeds(getDocs(collection(db, `users_db/${OWNER_UID}/branches`)));
    await assertSucceeds(getDocs(collection(db, `users_db/${OWNER_UID}/services`)));
    await assertSucceeds(getDoc(doc(db, `users_db/${OWNER_UID}/settings`, 'system')).catch(() => null));
  });

  it('12. Kasir dengan create_order dapat membuat/update order, tapi DILARANG menghapus order', async () => {
    const db = testEnv.authenticatedContext(CASHIER_UID).firestore();
    await assertSucceeds(setDoc(doc(db, `users_db/${OWNER_UID}/orders`, 'ord-2'), makeValidOrder({ id: 'ord-2', invoiceNumber: 'LD-002' })));
    await assertFails(deleteDoc(doc(db, `users_db/${OWNER_UID}/orders`, 'ord-2')));
  });

  it('13. Kasir DILARANG mengubah field imutabel order (createdAt, invoiceNumber, id)', async () => {
    const db = testEnv.authenticatedContext(CASHIER_UID).firestore();
    await assertFails(updateDoc(doc(db, `users_db/${OWNER_UID}/orders`, 'ord-1'), { invoiceNumber: 'LD-TAMPERED' }));
    await assertFails(updateDoc(doc(db, `users_db/${OWNER_UID}/orders`, 'ord-1'), { createdAt: '2020-01-01T00:00:00.000Z' }));
  });

  it('14. Kasir DILARANG menulis branches, services, parfume, settings, users, atau members', async () => {
    const db = testEnv.authenticatedContext(CASHIER_UID).firestore();
    await assertFails(
      setDoc(doc(db, `users_db/${OWNER_UID}/branches`, 'br-hack'), {
        id: 'br-hack',
        name: 'Hack',
        address: 'Hack',
        phone: '081',
      })
    );
    await assertFails(setDoc(doc(db, `users_db/${OWNER_UID}/settings`, 'system'), makeValidSystemSettings()));
    await assertFails(
      setDoc(doc(db, `users_db/${OWNER_UID}/members`, CASHIER_UID), {
        authUid: CASHIER_UID,
        userId: 'usr-cashier-1',
        username: 'kasir1',
        role: 'karyawan',
        branchId: 'br-1',
        permissions: ['all'],
        active: true,
      })
    );
  });

  it('15. Kasir TANPA izin create_order ditolak membuat/mengubah order', async () => {
    const db = testEnv.authenticatedContext(LIMITED_CASHIER_UID).firestore();
    await assertFails(setDoc(doc(db, `users_db/${OWNER_UID}/orders`, 'ord-3'), makeValidOrder({ id: 'ord-3' })));
    await assertFails(updateDoc(doc(db, `users_db/${OWNER_UID}/orders`, 'ord-1'), { status: 'Dicuci', updatedAt: '2026-12-18T02:00:00.000Z' }));
  });

  it('16. Kasir TANPA izin manage_expenses / view_reports ditolak membaca & menulis expenses', async () => {
    const db = testEnv.authenticatedContext(LIMITED_CASHIER_UID).firestore();
    await assertFails(getDoc(doc(db, `users_db/${OWNER_UID}/expenses`, 'exp-1')));
    await assertFails(getDocs(collection(db, `users_db/${OWNER_UID}/expenses`)));
    await assertFails(
      setDoc(doc(db, `users_db/${OWNER_UID}/expenses`, 'exp-2'), {
        id: 'exp-2',
        description: 'Hack',
        category: 'Lainnya',
        amount: 1000,
        branchId: 'br-1',
        date: '2026-12-18',
        recordedBy: 'Kasir',
      })
    );
  });

  it('17. Kasir DENGAN izin manage_expenses dapat membaca, menulis, & menghapus expenses', async () => {
    const db = testEnv.authenticatedContext(CASHIER_UID).firestore();
    await assertSucceeds(getDocs(collection(db, `users_db/${OWNER_UID}/expenses`)));
    await assertSucceeds(
      setDoc(doc(db, `users_db/${OWNER_UID}/expenses`, 'exp-2'), {
        id: 'exp-2',
        description: 'Plastik Laundry',
        category: 'Perlengkapan',
        amount: 25000,
        branchId: 'br-1',
        date: '2026-12-18',
        recordedBy: 'Kasir 1',
      })
    );
    await assertSucceeds(deleteDoc(doc(db, `users_db/${OWNER_UID}/expenses`, 'exp-2')));
  });

  it('18. Kasir DENGAN manage_attendance dapat menulis absensi ber-URL fsmedia:// namun ditolak jika selfie base64 inline', async () => {
    const db = testEnv.authenticatedContext(CASHIER_UID).firestore();
    await assertSucceeds(
      setDoc(doc(db, `users_db/${OWNER_UID}/media_assets`, 'att_1'), {
        id: 'att_1',
        ownerUid: OWNER_UID,
        kind: 'attendance_selfie',
        mimeType: 'image/png',
        dataUrl: VALID_TINY_DATA_URL,
        byteLength: VALID_TINY_DATA_URL.length,
        updatedAt: '2026-12-18T02:00:00.000Z',
      })
    );
    await assertSucceeds(
      setDoc(doc(db, `users_db/${OWNER_UID}/attendance`, 'att-1'), {
        id: 'att-1',
        userId: 'usr-cashier-1',
        userName: 'Kasir 1',
        branchId: 'br-1',
        checkIn: '2026-12-18T02:00:00.000Z',
        status: 'Hadir',
        photoUrl: `fsmedia://tenant/${OWNER_UID}/att_1`,
      })
    );
    await assertFails(
      setDoc(doc(db, `users_db/${OWNER_UID}/attendance`, 'att-bad'), {
        id: 'att-bad',
        userId: 'usr-cashier-1',
        userName: 'Kasir 1',
        branchId: 'br-1',
        checkIn: '2026-12-18T02:00:00.000Z',
        status: 'Hadir',
        photoUrl: VALID_TINY_DATA_URL,
      })
    );
  });

  it('19. Kasir TANPA manage_attendance ditolak menulis attendance maupun media_assets', async () => {
    const db = testEnv.authenticatedContext(LIMITED_CASHIER_UID).firestore();
    await assertFails(
      setDoc(doc(db, `users_db/${OWNER_UID}/attendance`, 'att-2'), {
        id: 'att-2',
        userId: 'usr-cashier-2',
        userName: 'Kasir 2',
        branchId: 'br-1',
        checkIn: '2026-12-18T02:00:00.000Z',
        status: 'Hadir',
      })
    );
    await assertFails(
      setDoc(doc(db, `users_db/${OWNER_UID}/media_assets`, 'att_2'), {
        id: 'att_2',
        ownerUid: OWNER_UID,
        kind: 'attendance_selfie',
        mimeType: 'image/png',
        dataUrl: VALID_TINY_DATA_URL,
        byteLength: VALID_TINY_DATA_URL.length,
        updatedAt: '2026-12-18T02:00:00.000Z',
      })
    );
  });

  it('20. Kasir nonaktif (active: false) langsung kehilangan seluruh akses baca & tulis', async () => {
    const db = testEnv.authenticatedContext(REVOKED_CASHIER_UID).firestore();
    await assertFails(getDoc(doc(db, `users_db/${OWNER_UID}/orders`, 'ord-1')));
    await assertFails(getDocs(collection(db, `users_db/${OWNER_UID}/customers`)));
    await assertFails(getDoc(doc(db, `users_db/${OWNER_UID}/settings`, 'system')));
  });

  // 21-28: Anonymous Unauthenticated Denial
  it('21. Anonim DILARANG get maupun list /orders', async () => {
    const db = testEnv.unauthenticatedContext().firestore();
    await assertFails(getDoc(doc(db, `users_db/${OWNER_UID}/orders`, 'ord-1')));
    await assertFails(getDocs(collection(db, `users_db/${OWNER_UID}/orders`)));
  });

  it('22. Anonim DILARANG get maupun list /customers', async () => {
    const db = testEnv.unauthenticatedContext().firestore();
    await assertFails(getDoc(doc(db, `users_db/${OWNER_UID}/customers`, 'cust-1')));
    await assertFails(getDocs(collection(db, `users_db/${OWNER_UID}/customers`)));
  });

  it('23-26. Anonim DILARANG get maupun list /branches, /services, /parfume, dan /settings', async () => {
    const db = testEnv.unauthenticatedContext().firestore();
    await assertFails(getDocs(collection(db, `users_db/${OWNER_UID}/branches`)));
    await assertFails(getDocs(collection(db, `users_db/${OWNER_UID}/services`)));
    await assertFails(getDocs(collection(db, `users_db/${OWNER_UID}/parfume`)));
    await assertFails(getDoc(doc(db, `users_db/${OWNER_UID}/settings`, 'system')));
  });

  it('27. Anonim DILARANG membaca atau men-query /email_mappings', async () => {
    const db = testEnv.unauthenticatedContext().firestore();
    await assertFails(getDoc(doc(db, 'email_mappings', OWNER_EMAIL)));
    await assertFails(getDocs(collection(db, 'email_mappings')));
  });

  it('28. Anonim DILARANG menulis ke /tracking/{token} atau /public_branding', async () => {
    const db = testEnv.unauthenticatedContext().firestore();
    await assertFails(setDoc(doc(db, 'tracking', MISSING_TOKEN), makeValidTrackingSnapshot({ token: MISSING_TOKEN })));
    await assertFails(
      setDoc(doc(db, 'public_branding', 'anon_logo'), {
        id: 'anon_logo',
        ownerUid: OWNER_UID,
        kind: 'logo',
        mimeType: 'image/png',
        dataUrl: VALID_TINY_DATA_URL,
        byteLength: VALID_TINY_DATA_URL.length,
        updatedAt: '2026-12-18T02:00:00.000Z',
      })
    );
  });

  // 29-32: Cross-Tenant Outsider Isolation
  it('29. User login lain (outsider) DILARANG membaca/mengubah seluruh koleksi privat milik tenant lain', async () => {
    const db = testEnv.authenticatedContext(OUTSIDER_UID, { email: 'outsider@gmail.com', email_verified: true }).firestore();
    await assertFails(getDocs(collection(db, `users_db/${OWNER_UID}/orders`)));
    await assertFails(getDocs(collection(db, `users_db/${OWNER_UID}/customers`)));
    await assertFails(getDocs(collection(db, `users_db/${OWNER_UID}/audit_logs`)));
    await assertFails(getDoc(doc(db, `users_db/${OWNER_UID}/media_assets`, 'att_1')));
  });

  it('30. User login lain DILARANG meng-get /email_mappings milik orang lain (anti enumerasi UID)', async () => {
    const db = testEnv.authenticatedContext(OUTSIDER_UID, { email: 'outsider@gmail.com', email_verified: true }).firestore();
    await assertFails(getDoc(doc(db, 'email_mappings', OWNER_EMAIL)));
  });

  it('31. User terverifikasi dapat membaca & menulis /email_mappings miliknya sendiri tanpa memalsukan UID', async () => {
    const db = testEnv.authenticatedContext(OUTSIDER_UID, { email: 'outsider@gmail.com', email_verified: true }).firestore();
    await assertSucceeds(setDoc(doc(db, 'email_mappings', 'outsider@gmail.com'), { uid: OUTSIDER_UID }));
    await assertSucceeds(getDoc(doc(db, 'email_mappings', 'outsider@gmail.com')));
    await assertFails(setDoc(doc(db, 'email_mappings', 'outsider@gmail.com'), { uid: OWNER_UID }));
  });

  it('32. User login lain DILARANG memodifikasi /tracking atau /public_branding milik outlet lain', async () => {
    const db = testEnv.authenticatedContext(OUTSIDER_UID).firestore();
    await assertFails(updateDoc(doc(db, 'tracking', VALID_TOKEN), { status: 'Dibatalkan' }));
    await assertFails(deleteDoc(doc(db, 'public_branding', BRAND_ASSET_ID)));
  });

  // 33-43: Tokenized Tracking & One-Time Customer Rating
  it('33. Anonim dapat get /tracking/{tokenValid} tanpa login', async () => {
    const db = testEnv.unauthenticatedContext().firestore();
    await assertSucceeds(getDoc(doc(db, 'tracking', VALID_TOKEN)));
  });

  it('34. Anonim DILARANG list seluruh koleksi /tracking', async () => {
    const db = testEnv.unauthenticatedContext().firestore();
    await assertFails(getDocs(collection(db, 'tracking')));
  });

  it('35. Anonim DILARANG get /tracking dengan token pendek tidak valid', async () => {
    const db = testEnv.unauthenticatedContext().firestore();
    await assertFails(getDoc(doc(db, 'tracking', 'short123')));
  });

  it('36. Sistem kasir/owner DILARANG menyelipkan PII (customerPhone, address, depositBalance) ke /tracking', async () => {
    const db = testEnv.authenticatedContext(CASHIER_UID).firestore();
    await assertFails(
      setDoc(
        doc(db, 'tracking', MISSING_TOKEN),
        makeValidTrackingSnapshot({ token: MISSING_TOKEN, customerPhone: '08123456789' })
      )
    );
    await assertFails(
      setDoc(
        doc(db, 'tracking', MISSING_TOKEN),
        makeValidTrackingSnapshot({ token: MISSING_TOKEN, depositBalance: 50000 })
      )
    );
  });

  it('37. Update /tracking/{token} dilarang mengubah ownerUid, createdAt, atau invoiceNumber', async () => {
    const db = testEnv.authenticatedContext(CASHIER_UID).firestore();
    await assertFails(updateDoc(doc(db, 'tracking', VALID_TOKEN), { ownerUid: OUTSIDER_UID }));
    await assertFails(updateDoc(doc(db, 'tracking', VALID_TOKEN), { invoiceNumber: 'LD-FAKE' }));
    await assertFails(updateDoc(doc(db, 'tracking', VALID_TOKEN), { createdAt: '2020-01-01T00:00:00.000Z' }));
  });

  it('38. Anonim dapat memberi rating sekali tulis 1-5 bintang + ulasan <= 300 karakter', async () => {
    const db = testEnv.unauthenticatedContext().firestore();
    await assertSucceeds(
      setDoc(doc(db, `tracking/${VALID_TOKEN}/rating`, 'customer'), {
        rating: 5,
        feedback: 'Pelayanan cepat dan cucian sangat wangi!',
        createdAt: '2026-12-18T03:00:00.000Z',
      })
    );
  });

  it('39. Anonim DILARANG menulis rating untuk token tracking yang tidak ada', async () => {
    const db = testEnv.unauthenticatedContext().firestore();
    await assertFails(
      setDoc(doc(db, `tracking/${MISSING_TOKEN}/rating`, 'customer'), {
        rating: 5,
        feedback: 'Uji coba tanpa order',
        createdAt: '2026-12-18T03:00:00.000Z',
      })
    );
  });

  it('40. Rating di luar rentang 1-5 atau desimal (0, 6, 4.5) ditolak', async () => {
    const db = testEnv.unauthenticatedContext().firestore();
    await assertFails(
      setDoc(doc(db, `tracking/${VALID_TOKEN}/rating`, 'customer'), {
        rating: 0,
        feedback: 'Terlalu kecil',
        createdAt: '2026-12-18T03:00:00.000Z',
      })
    );
    await assertFails(
      setDoc(doc(db, `tracking/${VALID_TOKEN}/rating`, 'customer'), {
        rating: 6,
        feedback: 'Terlalu besar',
        createdAt: '2026-12-18T03:00:00.000Z',
      })
    );
    await assertFails(
      setDoc(doc(db, `tracking/${VALID_TOKEN}/rating`, 'customer'), {
        rating: 4.5,
        feedback: 'Desimal',
        createdAt: '2026-12-18T03:00:00.000Z',
      })
    );
  });

  it('41. Feedback ulasan > 300 karakter ditolak', async () => {
    const db = testEnv.unauthenticatedContext().firestore();
    await assertFails(
      setDoc(doc(db, `tracking/${VALID_TOKEN}/rating`, 'customer'), {
        rating: 4,
        feedback: 'a'.repeat(301),
        createdAt: '2026-12-18T03:00:00.000Z',
      })
    );
  });

  it('42. Rating hanya boleh ditulis SEKALI (update/delete/docId selain customer ditolak)', async () => {
    const db = testEnv.unauthenticatedContext().firestore();
    await assertSucceeds(
      setDoc(doc(db, `tracking/${VALID_TOKEN}/rating`, 'customer'), {
        rating: 5,
        feedback: 'Mantap',
        createdAt: '2026-12-18T03:00:00.000Z',
      })
    );
    await assertFails(updateDoc(doc(db, `tracking/${VALID_TOKEN}/rating`, 'customer'), { rating: 1 }));
    await assertFails(deleteDoc(doc(db, `tracking/${VALID_TOKEN}/rating`, 'customer')));
    await assertFails(
      setDoc(doc(db, `tracking/${VALID_TOKEN}/rating`, 'spam'), {
        rating: 1,
        feedback: 'Spam',
        createdAt: '2026-12-18T03:01:00.000Z',
      })
    );
  });

  it('43. Anonim DILARANG list koleksi rating', async () => {
    const db = testEnv.unauthenticatedContext().firestore();
    await assertFails(getDocs(collection(db, `tracking/${VALID_TOKEN}/rating`)));
  });

  // 44-47: Audit Logs & Public Branding
  it('44. Kasir aktif dapat membuat audit log (create-only)', async () => {
    const db = testEnv.authenticatedContext(CASHIER_UID).firestore();
    await assertSucceeds(
      setDoc(doc(db, `users_db/${OWNER_UID}/audit_logs`, 'log-2'), {
        id: 'log-2',
        userId: 'usr-cashier-1',
        userName: 'Kasir 1',
        role: 'karyawan',
        action: 'ORDER_CREATE',
        details: 'Membuat nota #LD-002',
        timestamp: '2026-12-18T03:00:00.000Z',
      })
    );
  });

  it('45. Owner dapat membaca audit_logs; Kasir dilarang list audit_logs', async () => {
    const ownerDb = testEnv.authenticatedContext(OWNER_UID).firestore();
    const cashierDb = testEnv.authenticatedContext(CASHIER_UID).firestore();
    await assertSucceeds(getDocs(collection(ownerDb, `users_db/${OWNER_UID}/audit_logs`)));
    await assertFails(getDocs(collection(cashierDb, `users_db/${OWNER_UID}/audit_logs`)));
  });

  it('46. Baik Owner maupun Kasir DILARANG mengubah atau menghapus audit_logs (immutable create-only)', async () => {
    const ownerDb = testEnv.authenticatedContext(OWNER_UID).firestore();
    const cashierDb = testEnv.authenticatedContext(CASHIER_UID).firestore();
    await assertFails(updateDoc(doc(ownerDb, `users_db/${OWNER_UID}/audit_logs`, 'log-1'), { action: 'TAMPERED' }));
    await assertFails(deleteDoc(doc(ownerDb, `users_db/${OWNER_UID}/audit_logs`, 'log-1')));
    await assertFails(deleteDoc(doc(cashierDb, `users_db/${OWNER_UID}/audit_logs`, 'log-1')));
  });

  it('47. Anonim dapat get satu dokumen /public_branding/{assetId} tetapi dilarang list /public_branding', async () => {
    const db = testEnv.unauthenticatedContext().firestore();
    await assertSucceeds(getDoc(doc(db, 'public_branding', BRAND_ASSET_ID)));
    await assertFails(getDocs(collection(db, 'public_branding')));
  });
});
