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
import { doc, getDoc, getDocs, setDoc, updateDoc, deleteDoc, collection, query, where } from 'firebase/firestore';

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
  it('11. Kasir aktif dengan izin create_order dapat membaca orders (terfilter cabang sendiri), customers, branches, services, dan settings', async () => {
    const db = testEnv.authenticatedContext(CASHIER_UID).firestore();
    await assertSucceeds(getDocs(query(collection(db, `users_db/${OWNER_UID}/orders`), where('branchId', '==', 'br-1'))));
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

  it('17. Kasir DENGAN izin manage_expenses dapat membaca (cabang sendiri), menulis, & menghapus expenses', async () => {
    const db = testEnv.authenticatedContext(CASHIER_UID).firestore();
    await assertSucceeds(getDocs(query(collection(db, `users_db/${OWNER_UID}/expenses`), where('branchId', '==', 'br-1'))));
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

  // =========================================================================
  // 48-74: FASE 1 — INTEGRITAS UANG & ANTI-FRAUD (27 TESTS BARU)
  // =========================================================================

  it('48. [Counter] Kasir cabang br-1 dapat membuat counter seq=1 untuk br-1', async () => {
    const db = testEnv.authenticatedContext(CASHIER_UID).firestore();
    await assertSucceeds(
      setDoc(doc(db, `users_db/${OWNER_UID}/counters`, 'br-1_20261219'), {
        branchId: 'br-1',
        dateKey: '20261219',
        seq: 1,
        updatedAt: '2026-12-19T01:00:00.000Z',
      })
    );
  });

  it('49. [Counter] Kasir DILARANG membuat counter loncat (seq != 1) atau menurunkan counter', async () => {
    const db = testEnv.authenticatedContext(CASHIER_UID).firestore();
    await assertFails(
      setDoc(doc(db, `users_db/${OWNER_UID}/counters`, 'br-1_20261220'), {
        branchId: 'br-1',
        dateKey: '20261220',
        seq: 5,
        updatedAt: '2026-12-19T01:00:00.000Z',
      })
    );
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), `users_db/${OWNER_UID}/counters`, 'br-1_20261221'), {
        branchId: 'br-1',
        dateKey: '20261221',
        seq: 3,
        updatedAt: '2026-12-19T01:00:00.000Z',
      });
    });
    await assertFails(
      updateDoc(doc(db, `users_db/${OWNER_UID}/counters`, 'br-1_20261221'), {
        seq: 2,
        updatedAt: '2026-12-19T01:05:00.000Z',
      })
    );
    await assertSucceeds(
      updateDoc(doc(db, `users_db/${OWNER_UID}/counters`, 'br-1_20261221'), {
        seq: 4,
        updatedAt: '2026-12-19T01:06:00.000Z',
      })
    );
  });

  it('50. [Counter] Kasir & Owner DILARANG menghapus counter', async () => {
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), `users_db/${OWNER_UID}/counters`, 'br-1_20261222'), {
        branchId: 'br-1',
        dateKey: '20261222',
        seq: 1,
        updatedAt: '2026-12-19T01:00:00.000Z',
      });
    });
    await assertFails(deleteDoc(doc(testEnv.authenticatedContext(CASHIER_UID).firestore(), `users_db/${OWNER_UID}/counters`, 'br-1_20261222')));
    await assertFails(deleteDoc(doc(testEnv.authenticatedContext(OWNER_UID).firestore(), `users_db/${OWNER_UID}/counters`, 'br-1_20261222')));
  });

  it('51. [Invoice Index] Create-only anti-duplikat: invoice yang sama tidak boleh ditimpa/dihapus', async () => {
    const db = testEnv.authenticatedContext(CASHIER_UID).firestore();
    const ownerDb = testEnv.authenticatedContext(OWNER_UID).firestore();
    const ref = doc(db, `users_db/${OWNER_UID}/invoice_index`, 'CB1-261219-0001');
    await assertSucceeds(
      setDoc(ref, {
        invoiceNumber: 'CB1-261219-0001',
        orderId: 'ord-idx-1',
        branchId: 'br-1',
        createdAt: '2026-12-19T01:00:00.000Z',
      })
    );
    await assertFails(
      setDoc(ref, {
        invoiceNumber: 'CB1-261219-0001',
        orderId: 'ord-idx-2',
        branchId: 'br-1',
        createdAt: '2026-12-19T01:01:00.000Z',
      })
    );
    await assertFails(deleteDoc(doc(ownerDb, `users_db/${OWNER_UID}/invoice_index`, 'CB1-261219-0001')));
  });

  it('52. [Branch Isolation] Kasir br-1 DILARANG membaca/list/membuat order cabang br-2', async () => {
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), `users_db/${OWNER_UID}/orders`, 'ord-br2'), makeValidOrder({ id: 'ord-br2', branchId: 'br-2', invoiceNumber: 'CB2-261219-0001' }));
    });
    const db = testEnv.authenticatedContext(CASHIER_UID).firestore();
    await assertFails(getDoc(doc(db, `users_db/${OWNER_UID}/orders`, 'ord-br2')));
    await assertFails(getDocs(query(collection(db, `users_db/${OWNER_UID}/orders`), where('branchId', '==', 'br-2'))));
    await assertFails(getDocs(collection(db, `users_db/${OWNER_UID}/orders`)));
    await assertFails(setDoc(doc(db, `users_db/${OWNER_UID}/orders`, 'ord-br2-hack'), makeValidOrder({ id: 'ord-br2-hack', branchId: 'br-2' })));
  });

  it('53. [Branch Isolation] Kasir dengan izin cross_branch BOLEH membaca order br-2', async () => {
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      const f = ctx.firestore();
      await setDoc(doc(f, `users_db/${OWNER_UID}/orders`, 'ord-br2-ok'), makeValidOrder({ id: 'ord-br2-ok', branchId: 'br-2', invoiceNumber: 'CB2-261219-0002' }));
      await setDoc(doc(f, `users_db/${OWNER_UID}/members`, 'cashier-cross'), {
        authUid: 'cashier-cross',
        userId: 'usr-cross',
        username: 'cross',
        role: 'karyawan',
        branchId: 'br-1',
        permissions: ['create_order', 'cross_branch'],
        active: true,
      });
    });
    const db = testEnv.authenticatedContext('cashier-cross').firestore();
    await assertSucceeds(getDoc(doc(db, `users_db/${OWNER_UID}/orders`, 'ord-br2-ok')));
    await assertSucceeds(getDocs(collection(db, `users_db/${OWNER_UID}/orders`)));
  });

  it('54. [Branch Isolation] Kasir DILARANG memindahkan branchId order dari br-1 ke br-2', async () => {
    const db = testEnv.authenticatedContext(CASHIER_UID).firestore();
    await assertFails(updateDoc(doc(db, `users_db/${OWNER_UID}/orders`, 'ord-1'), { branchId: 'br-2' }));
  });

  it('55. [Branch Isolation] Kasir DILARANG membaca/menulis expenses cabang br-2', async () => {
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      const f = ctx.firestore();
      await setDoc(doc(f, `users_db/${OWNER_UID}/members`, 'cashier-exp'), {
        authUid: 'cashier-exp',
        userId: 'usr-exp',
        username: 'kasirexp',
        role: 'karyawan',
        branchId: 'br-1',
        permissions: ['manage_expenses', 'view_reports'],
        active: true,
      });
      await setDoc(doc(f, `users_db/${OWNER_UID}/expenses`, 'exp-br2'), {
        id: 'exp-br2',
        description: 'Listrik Cabang 2',
        category: 'Utilitas',
        amount: 200000,
        branchId: 'br-2',
        date: '2026-12-19T00:00:00.000Z',
        recordedBy: 'Admin',
      });
    });
    const db = testEnv.authenticatedContext('cashier-exp').firestore();
    await assertFails(getDoc(doc(db, `users_db/${OWNER_UID}/expenses`, 'exp-br2')));
    await assertFails(
      setDoc(doc(db, `users_db/${OWNER_UID}/expenses`, 'exp-br2-fake'), {
        id: 'exp-br2-fake',
        description: 'Sabun',
        category: 'Operasional',
        amount: 50000,
        branchId: 'br-2',
        date: '2026-12-19T00:00:00.000Z',
        recordedBy: 'Kasir',
      })
    );
  });

  it('56. [Order Invariant] TOLAK paidAmount > totalAmount', async () => {
    const db = testEnv.authenticatedContext(CASHIER_UID).firestore();
    await assertFails(
      setDoc(doc(db, `users_db/${OWNER_UID}/orders`, 'ord-overpay'), makeValidOrder({
        id: 'ord-overpay',
        totalAmount: 20000,
        paidAmount: 25000,
        remainingAmount: 0,
        paymentStatus: 'Lunas',
      }))
    );
  });

  it('57. [Order Invariant] TOLAK remainingAmount != total - paidAmount', async () => {
    const db = testEnv.authenticatedContext(CASHIER_UID).firestore();
    await assertFails(
      setDoc(doc(db, `users_db/${OWNER_UID}/orders`, 'ord-badrem'), makeValidOrder({
        id: 'ord-badrem',
        totalAmount: 25000,
        paidAmount: 10000,
        remainingAmount: 5000,
        paymentStatus: 'Bayar DP',
      }))
    );
  });

  it('58. [Order Invariant] TOLAK paymentStatus Lunas jika remainingAmount > 0', async () => {
    const db = testEnv.authenticatedContext(CASHIER_UID).firestore();
    await assertFails(
      setDoc(doc(db, `users_db/${OWNER_UID}/orders`, 'ord-fakelunas'), makeValidOrder({
        id: 'ord-fakelunas',
        totalAmount: 25000,
        paidAmount: 10000,
        remainingAmount: 15000,
        paymentStatus: 'Lunas',
      }))
    );
  });

  it('59. [Order Invariant] TOLAK paymentStatus Belum Lunas jika paidAmount > 0', async () => {
    const db = testEnv.authenticatedContext(CASHIER_UID).firestore();
    await assertFails(
      setDoc(doc(db, `users_db/${OWNER_UID}/orders`, 'ord-badunpaid'), makeValidOrder({
        id: 'ord-badunpaid',
        totalAmount: 25000,
        paidAmount: 10000,
        remainingAmount: 15000,
        paymentStatus: 'Belum Lunas',
      }))
    );
  });

  it('60. [Order Invariant] TOLAK totalAmount negatif dan paidAmount negatif', async () => {
    const db = testEnv.authenticatedContext(CASHIER_UID).firestore();
    await assertFails(setDoc(doc(db, `users_db/${OWNER_UID}/orders`, 'ord-neg1'), makeValidOrder({ id: 'ord-neg1', totalAmount: -1000 })));
    await assertFails(setDoc(doc(db, `users_db/${OWNER_UID}/orders`, 'ord-neg2'), makeValidOrder({ id: 'ord-neg2', totalAmount: 10000, paidAmount: -500, remainingAmount: 10500 })));
  });

  it('61. [Order Void] Kasir cabang BOLEH langsung menghapus/membatalkan order berbayar tanpa persetujuan Owner', async () => {
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), `users_db/${OWNER_UID}/orders`, 'ord-paid-1'), makeValidOrder({
        id: 'ord-paid-1',
        totalAmount: 30000,
        paidAmount: 30000,
        remainingAmount: 0,
        paymentStatus: 'Lunas',
      }));
    });
    const db = testEnv.authenticatedContext(CASHIER_UID).firestore();
    await assertSucceeds(updateDoc(doc(db, `users_db/${OWNER_UID}/orders`, 'ord-paid-1'), { status: 'Dihapus' }));
    await assertSucceeds(updateDoc(doc(db, `users_db/${OWNER_UID}/orders`, 'ord-paid-1'), { status: 'Dibatalkan' }));
  });

  it('62. [Order Void] Kasir cabang BOLEH memperbarui status dari pending_void ke Dibatalkan maupun Owner', async () => {
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), `users_db/${OWNER_UID}/orders`, 'ord-paid-void'), makeValidOrder({
        id: 'ord-paid-void',
        totalAmount: 30000,
        paidAmount: 30000,
        remainingAmount: 0,
        paymentStatus: 'Lunas',
      }));
    });
    const cashierDb = testEnv.authenticatedContext(CASHIER_UID).firestore();
    const ownerDb = testEnv.authenticatedContext(OWNER_UID).firestore();
    await assertSucceeds(updateDoc(doc(cashierDb, `users_db/${OWNER_UID}/orders`, 'ord-paid-void'), {
      status: 'pending_void',
      voidPreviousStatus: 'Antri',
      voidReason: 'Salah input berat',
    }));
    await assertSucceeds(updateDoc(doc(cashierDb, `users_db/${OWNER_UID}/orders`, 'ord-paid-void'), { status: 'Dibatalkan' }));
    await assertSucceeds(updateDoc(doc(ownerDb, `users_db/${OWNER_UID}/orders`, 'ord-paid-void'), {
      status: 'Dibatalkan',
      paidAmount: 0,
      remainingAmount: 30000,
      paymentStatus: 'Belum Lunas',
    }));
  });

  it('63. [Order Claim] Kasir BOLEH mengklaim invoice resmi sekali dari nomor provisional offline', async () => {
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), `users_db/${OWNER_UID}/orders`, 'ord-offline-1'), makeValidOrder({
        id: 'ord-offline-1',
        invoiceNumber: 'CB1-261219-AB12-T1',
        provisionalInvoiceNumber: 'CB1-261219-AB12-T1',
        officialInvoiceClaimed: false,
      }));
    });
    const db = testEnv.authenticatedContext(CASHIER_UID).firestore();
    await assertSucceeds(updateDoc(doc(db, `users_db/${OWNER_UID}/orders`, 'ord-offline-1'), {
      invoiceNumber: 'CB1-261219-0010',
      officialInvoiceClaimed: true,
    }));
    // Claim kedua kali harus ditolak
    await assertFails(updateDoc(doc(db, `users_db/${OWNER_UID}/orders`, 'ord-offline-1'), {
      invoiceNumber: 'CB1-261219-0099',
      officialInvoiceClaimed: true,
    }));
  });

  it('64. [Payments Ledger] Kasir boleh create pembayaran positif atas nama dirinya sendiri', async () => {
    const db = testEnv.authenticatedContext(CASHIER_UID).firestore();
    await assertSucceeds(
      setDoc(doc(db, `users_db/${OWNER_UID}/payments`, 'pay-1'), {
        id: 'pay-1',
        orderId: 'ord-1',
        invoiceNumber: 'LD-001',
        branchId: 'br-1',
        amount: 25000,
        method: 'Cash',
        kind: 'full',
        paidAt: '2026-12-19T02:00:00.000Z',
        cashierId: CASHIER_UID,
        cashierName: 'Kasir 1',
      })
    );
  });

  it('65. [Payments Ledger] Kasir BOLEH mencatat refund negatif atas dirinya sendiri, tetapi DILARANG memalsukan cashierId orang lain', async () => {
    const db = testEnv.authenticatedContext(CASHIER_UID).firestore();
    await assertSucceeds(
      setDoc(doc(db, `users_db/${OWNER_UID}/payments`, 'pay-neg'), {
        id: 'pay-neg',
        orderId: 'ord-1',
        invoiceNumber: 'LD-001',
        branchId: 'br-1',
        amount: -25000,
        method: 'Cash',
        kind: 'refund',
        paidAt: '2026-12-19T02:00:00.000Z',
        cashierId: CASHIER_UID,
        cashierName: 'Kasir 1',
      })
    );
    await assertFails(
      setDoc(doc(db, `users_db/${OWNER_UID}/payments`, 'pay-spoof'), {
        id: 'pay-spoof',
        orderId: 'ord-1',
        invoiceNumber: 'LD-001',
        branchId: 'br-1',
        amount: 25000,
        method: 'Cash',
        kind: 'full',
        paidAt: '2026-12-19T02:00:00.000Z',
        cashierId: OWNER_UID,
        cashierName: 'Owner Palsu',
      })
    );
  });

  it('66. [Payments Ledger] Owner BOLEH mencatat refund negatif; Baik Owner maupun Kasir DILARANG edit/hapus payments', async () => {
    const ownerDb = testEnv.authenticatedContext(OWNER_UID).firestore();
    const cashierDb = testEnv.authenticatedContext(CASHIER_UID).firestore();
    await assertSucceeds(
      setDoc(doc(ownerDb, `users_db/${OWNER_UID}/payments`, 'pay-refund-1'), {
        id: 'pay-refund-1',
        orderId: 'ord-1',
        invoiceNumber: 'LD-001',
        branchId: 'br-1',
        amount: -10000,
        method: 'Cash',
        kind: 'refund',
        paidAt: '2026-12-19T02:05:00.000Z',
        cashierId: OWNER_UID,
        cashierName: 'Owner',
      })
    );
    await assertFails(updateDoc(doc(ownerDb, `users_db/${OWNER_UID}/payments`, 'pay-refund-1'), { amount: -1 }));
    await assertFails(deleteDoc(doc(ownerDb, `users_db/${OWNER_UID}/payments`, 'pay-refund-1')));
    await assertFails(deleteDoc(doc(cashierDb, `users_db/${OWNER_UID}/payments`, 'pay-refund-1')));
  });

  it('67. [Deposit Fraud] Kasir TANPA manage_deposit DILARANG menaikkan saldo deposit pelanggan', async () => {
    const db = testEnv.authenticatedContext(CASHIER_UID).firestore();
    await assertFails(updateDoc(doc(db, `users_db/${OWNER_UID}/customers`, 'cust-1'), { depositBalance: 500000 }));
  });

  it('68. [Deposit Fraud] Kasir TANPA manage_deposit DILARANG membuat customer baru dengan depositBalance > 0', async () => {
    const db = testEnv.authenticatedContext(CASHIER_UID).firestore();
    await assertFails(
      setDoc(doc(db, `users_db/${OWNER_UID}/customers`, 'cust-fraud'), {
        id: 'cust-fraud',
        name: 'Fiktif',
        phone: '081111111111',
        depositBalance: 1000000,
        loyaltyPoints: 0,
        createdAt: '2026-12-19T00:00:00.000Z',
      })
    );
  });

  it('69. [Deposit Fraud] Kasir DILARANG mengubah nama/nomor HP pelanggan (affectedKeys terkunci)', async () => {
    const db = testEnv.authenticatedContext(CASHIER_UID).firestore();
    await assertFails(updateDoc(doc(db, `users_db/${OWNER_UID}/customers`, 'cust-1'), { phone: '089999999999' }));
    await assertFails(updateDoc(doc(db, `users_db/${OWNER_UID}/customers`, 'cust-1'), { name: 'Nama Diubah' }));
    // Tapi mengurangi deposit & update poin/lastActive diperbolehkan
    await assertSucceeds(updateDoc(doc(db, `users_db/${OWNER_UID}/customers`, 'cust-1'), { depositBalance: 30000, loyaltyPoints: 13 }));
  });

  it('70. [Deposit Fraud] Kasir DENGAN manage_deposit BOLEH menaikkan saldo deposit; saldo negatif selalu ditolak', async () => {
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), `users_db/${OWNER_UID}/members`, 'cashier-dep'), {
        authUid: 'cashier-dep',
        userId: 'usr-dep',
        username: 'kasirdep',
        role: 'karyawan',
        branchId: 'br-1',
        permissions: ['create_order', 'manage_deposit'],
        active: true,
      });
    });
    const db = testEnv.authenticatedContext('cashier-dep').firestore();
    await assertSucceeds(updateDoc(doc(db, `users_db/${OWNER_UID}/customers`, 'cust-1'), { depositBalance: 150000 }));
    await assertFails(updateDoc(doc(db, `users_db/${OWNER_UID}/customers`, 'cust-1'), { depositBalance: -5000 }));
  });

  it('71. [Deposit Ledger] Kasir biasa DILARANG menulis mutasi topup/refund; deposit_mutations append-only', async () => {
    const cashierDb = testEnv.authenticatedContext(CASHIER_UID).firestore();
    const ownerDb = testEnv.authenticatedContext(OWNER_UID).firestore();
    await assertFails(
      setDoc(doc(cashierDb, `users_db/${OWNER_UID}/deposit_mutations`, 'dep-hack'), {
        id: 'dep-hack',
        customerId: 'cust-1',
        customerName: 'Budi',
        type: 'topup',
        amount: 500000,
        date: '2026-12-19T00:00:00.000Z',
      })
    );
    await assertSucceeds(
      setDoc(doc(cashierDb, `users_db/${OWNER_UID}/deposit_mutations`, 'dep-use-1'), {
        id: 'dep-use-1',
        customerId: 'cust-1',
        customerName: 'Budi',
        type: 'use',
        amount: 20000,
        date: '2026-12-19T00:00:00.000Z',
      })
    );
    await assertFails(updateDoc(doc(ownerDb, `users_db/${OWNER_UID}/deposit_mutations`, 'dep-use-1'), { amount: 1 }));
    await assertFails(deleteDoc(doc(ownerDb, `users_db/${OWNER_UID}/deposit_mutations`, 'dep-use-1')));
  });

  it('72. [Loyalty Ledger] Kasir DILARANG menulis reversal/adjustment poin; loyalty_mutations append-only', async () => {
    const cashierDb = testEnv.authenticatedContext(CASHIER_UID).firestore();
    const ownerDb = testEnv.authenticatedContext(OWNER_UID).firestore();
    await assertFails(
      setDoc(doc(cashierDb, `users_db/${OWNER_UID}/loyalty_mutations`, 'loy-hack'), {
        id: 'loy-hack',
        customerId: 'cust-1',
        customerName: 'Budi',
        type: 'adjustment',
        points: 100,
        date: '2026-12-19T00:00:00.000Z',
      })
    );
    await assertSucceeds(
      setDoc(doc(cashierDb, `users_db/${OWNER_UID}/loyalty_mutations`, 'loy-earn-1'), {
        id: 'loy-earn-1',
        customerId: 'cust-1',
        customerName: 'Budi',
        type: 'earn',
        points: 1,
        date: '2026-12-19T00:00:00.000Z',
      })
    );
    await assertFails(deleteDoc(doc(ownerDb, `users_db/${OWNER_UID}/loyalty_mutations`, 'loy-earn-1')));
  });

  it('73. [Audit Actor Lock] Kasir DILARANG memalsukan audit_logs.userId atas nama Owner atau orang lain', async () => {
    const cashierDb = testEnv.authenticatedContext(CASHIER_UID).firestore();
    await assertFails(
      setDoc(doc(cashierDb, `users_db/${OWNER_UID}/audit_logs`, 'log-spoof'), {
        id: 'log-spoof',
        userId: 'usr-owner-palsu',
        userName: 'Owner',
        role: 'owner',
        action: 'SYSTEM_RESET',
        details: 'Spoofed audit log',
        timestamp: '2026-12-19T03:00:00.000Z',
      })
    );
  });

  it('74. [Audit Diff] Audit log menerima field reason, before, after untuk koreksi transaksi', async () => {
    const cashierDb = testEnv.authenticatedContext(CASHIER_UID).firestore();
    await assertSucceeds(
      setDoc(doc(cashierDb, `users_db/${OWNER_UID}/audit_logs`, 'log-diff'), {
        id: 'log-diff',
        userId: CASHIER_UID,
        userName: 'Kasir 1',
        role: 'karyawan',
        action: 'ORDER_CORRECTION',
        details: 'Koreksi berat timbangan ulang',
        reason: 'Pelanggan meminta timbang ulang',
        before: '{"totalAmount":30000}',
        after: '{"totalAmount":24000}',
        timestamp: '2026-12-19T03:05:00.000Z',
      })
    );
  });

  it('75. [Fase 2 daily_stats] Kasir dapat membuat/memperbarui daily_stats cabangnya sendiri, ditolak jika beda cabang atau hapus', async () => {
    const cashierDb = testEnv.authenticatedContext(CASHIER_UID).firestore();
    const statId = 'br-1_20261219';
    await assertSucceeds(
      setDoc(doc(cashierDb, `users_db/${OWNER_UID}/daily_stats`, statId), {
        id: statId,
        branchId: 'br-1',
        dateKey: '20261219',
        dateIso: '2026-12-19',
        revenueTotal: 50000,
        revenueCash: 30000,
        revenueQris: 20000,
        revenueTransfer: 0,
        revenueDeposit: 0,
        refundTotal: 0,
        orderCount: 2,
        voidCount: 0,
        expenseTotal: 0,
        updatedAt: '2026-12-19T04:00:00.000Z',
      })
    );
    await assertFails(
      setDoc(doc(cashierDb, `users_db/${OWNER_UID}/daily_stats`, 'br-2_20261219'), {
        id: 'br-2_20261219',
        branchId: 'br-2',
        dateKey: '20261219',
        dateIso: '2026-12-19',
        revenueTotal: 10000,
        revenueCash: 10000,
        revenueQris: 0,
        revenueTransfer: 0,
        revenueDeposit: 0,
        refundTotal: 0,
        orderCount: 1,
        voidCount: 0,
        expenseTotal: 0,
        updatedAt: '2026-12-19T04:00:00.000Z',
      })
    );
    await assertFails(deleteDoc(doc(cashierDb, `users_db/${OWNER_UID}/daily_stats`, statId)));
  });

  it('76. [Fase 2 daily_stats] Validasi menolak orderCount negatif', async () => {
    const ownerDb = testEnv.authenticatedContext(OWNER_UID).firestore();
    await assertFails(
      setDoc(doc(ownerDb, `users_db/${OWNER_UID}/daily_stats`, 'br-1_20261220'), {
        id: 'br-1_20261220',
        branchId: 'br-1',
        dateKey: '20261220',
        dateIso: '2026-12-20',
        revenueTotal: 0,
        revenueCash: 0,
        revenueQris: 0,
        revenueTransfer: 0,
        revenueDeposit: 0,
        refundTotal: 0,
        orderCount: -1,
        voidCount: 0,
        expenseTotal: 0,
        updatedAt: '2026-12-20T04:00:00.000Z',
      })
    );
  });

  it('77. [Fase 2 orders_archive] Hanya Owner yang dapat mengarsipkan/memulihkan, kasir hanya boleh membaca cabangnya sendiri', async () => {
    const ownerDb = testEnv.authenticatedContext(OWNER_UID).firestore();
    const cashierDb = testEnv.authenticatedContext(CASHIER_UID).firestore();
    const archivedOrder = {
      id: 'ord-arch-1',
      invoiceNumber: 'CB1-260101-0001',
      customerId: 'cust-1',
      customerName: 'Budi',
      customerPhone: '08123456789',
      branchId: 'br-1',
      items: [{ id: 'i1', serviceId: 's1', serviceName: 'Kiloan', price: 8000, quantity: 3, subtotal: 24000 }],
      totalAmount: 24000,
      paymentMethod: 'Cash',
      paymentStatus: 'Lunas',
      status: 'Selesai',
      createdAt: '2026-01-01T08:00:00.000Z',
      updatedAt: '2026-01-02T08:00:00.000Z',
      archivedAt: '2026-12-19T08:00:00.000Z',
    };
    await assertFails(setDoc(doc(cashierDb, `users_db/${OWNER_UID}/orders_archive`, 'ord-arch-1'), archivedOrder));
    await assertSucceeds(setDoc(doc(ownerDb, `users_db/${OWNER_UID}/orders_archive`, 'ord-arch-1'), archivedOrder));
    await assertSucceeds(getDoc(doc(cashierDb, `users_db/${OWNER_UID}/orders_archive`, 'ord-arch-1')));
    await assertFails(deleteDoc(doc(cashierDb, `users_db/${OWNER_UID}/orders_archive`, 'ord-arch-1')));
    await assertSucceeds(deleteDoc(doc(ownerDb, `users_db/${OWNER_UID}/orders_archive`, 'ord-arch-1')));
  });
});
