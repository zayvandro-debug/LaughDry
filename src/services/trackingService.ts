/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import {
  auth,
  db,
  doc,
  getDoc,
  setDoc,
  deleteDoc,
  isFirebaseQuotaExceeded,
  sanitizeFirestoreData,
} from '../lib/firebase';
import { isBase64DataUrl } from './storageService';
import type { Order, OrderStatus } from '../types';

export interface PublicTrackingItemSummary {
  serviceName: string;
  quantity: number;
}

export interface PublicTrackingSnapshot {
  token: string;
  orderId: string;
  ownerUid: string;
  invoiceNumber: string;
  status: OrderStatus | string;
  paymentStatus: 'Lunas' | 'Belum Lunas' | 'Bayar DP' | string;
  paymentMethod: string;
  totalAmount: number;
  paidAmount?: number;
  remainingAmount?: number;
  itemsSummary: PublicTrackingItemSummary[];
  perfume?: string;
  handoverMethod?: 'Diambil Langsung' | 'Antar-Jemput' | string;
  itemHandedOver?: boolean;
  customerFirstName: string;
  outletName: string;
  branchName: string;
  branchAddress?: string;
  outletPhone?: string;
  logoUrl?: string;
  estimatedCompletion: string;
  createdAt: string;
  updatedAt: string;
  completedAt?: string;
  rating?: number;
  feedback?: string;
  phoneKey?: string;
  loyaltyPoints?: number;
  loyaltyStampsPerFreeWash?: number;
}

export interface PublicPhoneTrackingOrderSummary {
  token: string;
  orderId: string;
  invoiceNumber: string;
  status: OrderStatus | string;
  paymentStatus: 'Lunas' | 'Belum Lunas' | 'Bayar DP' | string;
  paymentMethod: string;
  totalAmount: number;
  paidAmount?: number;
  remainingAmount?: number;
  itemsSummary: PublicTrackingItemSummary[];
  perfume?: string;
  handoverMethod?: 'Diambil Langsung' | 'Antar-Jemput' | string;
  itemHandedOver?: boolean;
  estimatedCompletion: string;
  createdAt: string;
  updatedAt: string;
  completedAt?: string;
  rating?: number;
  feedback?: string;
}

export interface PublicPhoneTrackingRecord {
  phoneKey: string;
  ownerUid: string;
  customerFirstName: string;
  loyaltyPoints: number;
  loyaltyStampsPerFreeWash?: number;
  outletName: string;
  branchName: string;
  branchAddress?: string;
  outletPhone?: string;
  logoUrl?: string;
  orders: PublicPhoneTrackingOrderSummary[];
  updatedAt: string;
}

export interface PublicTrackingRating {
  rating: number;
  feedback: string;
  createdAt: string;
}

/**
 * Generate cryptographically strong >=144-bit token (36 hex chars) for public tracking links.
 */
export function generateTrackingToken(): string {
  const bytes = new Uint8Array(18);
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i++) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

export function isValidTrackingToken(token?: string | null): boolean {
  if (!token || typeof token !== 'string') return false;
  return /^[a-zA-Z0-9_-]{24,64}$/.test(token.trim());
}

/**
 * Normalize an invoice number into a safe Firestore doc ID for /tracking_by_invoice/{invoiceDocId}.
 */
export function sanitizeTrackingInvoiceId(invoiceNumber?: string | null): string {
  if (!invoiceNumber || typeof invoiceNumber !== 'string') return '';
  return invoiceNumber
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9_.\-]/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 128);
}

export function isValidTrackingInvoiceId(invoiceDocId?: string | null): boolean {
  if (!invoiceDocId || typeof invoiceDocId !== 'string') return false;
  return /^[a-zA-Z0-9_.\-]{1,128}$/.test(invoiceDocId);
}

export function isValidPhoneTrackingKey(phoneKey?: string | null): boolean {
  if (!phoneKey || typeof phoneKey !== 'string') return false;
  return /^ph_[a-f0-9]{32}$/.test(phoneKey.trim());
}

/**
 * Normalize Indonesian phone numbers so 0812-xxx, +62 812 xxx, 62812xxx, and 812xxx match identically.
 */
export function normalizePhoneForTracking(phone?: string | null): string {
  if (!phone || typeof phone !== 'string') return '';
  if (/[a-zA-Z]/.test(phone)) return '';
  let digits = phone.replace(/\D/g, '');
  if (!digits) return '';
  if (digits.startsWith('0')) {
    digits = `62${digits.slice(1)}`;
  } else if (digits.startsWith('8')) {
    digits = `62${digits}`;
  }
  return digits.length >= 8 && digits.length <= 16 ? digits : '';
}

/**
 * Detect whether a user lookup query is likely a phone number rather than an invoice or tracking token.
 */
export function looksLikePhoneNumber(input?: string | null): boolean {
  if (!input || typeof input !== 'string') return false;
  const trimmed = input.trim();
  if (!trimmed || /[a-zA-Z]/.test(trimmed)) return false;
  const normalized = normalizePhoneForTracking(trimmed);
  return normalized.length >= 9 && normalized.length <= 15;
}

// Compact pure-JS SHA-256 so hashing works deterministically on HTTP, HTTPS, Android WebView, and Node.
function sha256Hex(message: string): string {
  const bytes: number[] = [];
  for (let i = 0; i < message.length; i++) {
    let code = message.charCodeAt(i);
    if (code < 0x80) bytes.push(code);
    else if (code < 0x800) bytes.push(0xc0 | (code >> 6), 0x80 | (code & 0x3f));
    else bytes.push(0xe0 | (code >> 12), 0x80 | ((code >> 6) & 0x3f), 0x80 | (code & 0x3f));
  }

  const bitLen = bytes.length * 8;
  bytes.push(0x80);
  while (bytes.length % 64 !== 56) bytes.push(0);
  const hi = Math.floor(bitLen / 0x100000000);
  const lo = bitLen >>> 0;
  bytes.push((hi >>> 24) & 0xff, (hi >>> 16) & 0xff, (hi >>> 8) & 0xff, hi & 0xff);
  bytes.push((lo >>> 24) & 0xff, (lo >>> 16) & 0xff, (lo >>> 8) & 0xff, lo & 0xff);

  const K = [
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
  ];
  const rotr = (n: number, b: number) => (n >>> b) | (n << (32 - b));

  let h0 = 0x6a09e667, h1 = 0xbb67ae85, h2 = 0x3c6ef372, h3 = 0xa54ff53a;
  let h4 = 0x510e527f, h5 = 0x9b05688c, h6 = 0x1f83d9ab, h7 = 0x5be0cd19;

  for (let i = 0; i < bytes.length; i += 64) {
    const w = new Array<number>(64);
    for (let t = 0; t < 16; t++) {
      w[t] =
        (bytes[i + t * 4] << 24) |
        (bytes[i + t * 4 + 1] << 16) |
        (bytes[i + t * 4 + 2] << 8) |
        bytes[i + t * 4 + 3];
    }
    for (let t = 16; t < 64; t++) {
      const s0 = rotr(w[t - 15], 7) ^ rotr(w[t - 15], 18) ^ (w[t - 15] >>> 3);
      const s1 = rotr(w[t - 2], 17) ^ rotr(w[t - 2], 19) ^ (w[t - 2] >>> 10);
      w[t] = (w[t - 16] + s0 + w[t - 7] + s1) | 0;
    }
    let a = h0, b = h1, c = h2, d = h3, e = h4, f = h5, g = h6, h = h7;
    for (let t = 0; t < 64; t++) {
      const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + S1 + ch + K[t] + w[t]) | 0;
      const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) | 0;
      h = g; g = f; f = e; e = (d + temp1) | 0;
      d = c; c = b; b = a; a = (temp1 + temp2) | 0;
    }
    h0 = (h0 + a) | 0; h1 = (h1 + b) | 0; h2 = (h2 + c) | 0; h3 = (h3 + d) | 0;
    h4 = (h4 + e) | 0; h5 = (h5 + f) | 0; h6 = (h6 + g) | 0; h7 = (h7 + h) | 0;
  }

  return [h0, h1, h2, h3, h4, h5, h6, h7]
    .map((v) => (v >>> 0).toString(16).padStart(8, '0'))
    .join('');
}

/**
 * Compute privacy-preserving Firestore document ID (ph_ + 32 hex chars of SHA-256)
 * from a normalized Indonesian phone number. Zero raw phone number stored in Firestore.
 */
export function computePhoneTrackingKey(phone?: string | null): string {
  const normalized = normalizePhoneForTracking(phone);
  if (!normalized) return '';
  return `ph_${sha256Hex(`laughdry_track_v1:${normalized}`).slice(0, 32)}`;
}

/**
 * Build public tracking URL carrying ONLY ?t=TOKEN (zero customer phone or owner UID PII).
 */
export function buildTokenTrackingUrl(token: string, baseTrackingUrl?: string): string {
  const cleanToken = (token || '').trim();
  const base = (baseTrackingUrl || '').trim();
  if (!base || !isValidTrackingToken(cleanToken)) {
    return base;
  }
  try {
    const url = new URL(base);
    url.searchParams.delete('owner');
    url.searchParams.delete('phone');
    url.searchParams.delete('invoice');
    url.searchParams.delete('nota');
    url.searchParams.set('t', cleanToken);
    return url.toString();
  } catch {
    return base;
  }
}

/**
 * Build fallback public tracking URL using ?invoice=NO_NOTA (zero phone/owner PII).
 */
export function buildInvoiceTrackingUrl(invoiceNumber: string, baseTrackingUrl?: string): string {
  const cleanInvoice = (invoiceNumber || '').trim();
  const base = (baseTrackingUrl || '').trim();
  if (!base || !cleanInvoice) {
    return base;
  }
  try {
    const url = new URL(base);
    url.searchParams.delete('owner');
    url.searchParams.delete('phone');
    url.searchParams.delete('t');
    url.searchParams.delete('nota');
    url.searchParams.set('invoice', cleanInvoice);
    return url.toString();
  } catch {
    return base;
  }
}

export function extractFirstName(fullName?: string | null): string {
  const clean = (fullName || '').trim();
  if (!clean) return 'Pelanggan';
  const firstWord = clean.split(/\s+/)[0] || 'Pelanggan';
  return firstWord.slice(0, 40);
}

export function buildPublicTrackingSnapshot(
  ownerUid: string,
  order: Order,
  ctx: {
    outletName?: string;
    branchName?: string;
    branchAddress?: string;
    outletPhone?: string;
    logoUrl?: string;
    loyaltyPoints?: number;
    loyaltyStampsPerFreeWash?: number;
  }
): PublicTrackingSnapshot {
  const token = isValidTrackingToken(order.trackingToken) ? order.trackingToken! : generateTrackingToken();
  const rawItems = Array.isArray(order.items) ? order.items : [];
  const itemsSummary: PublicTrackingItemSummary[] = rawItems.slice(0, 30).map((it) => ({
    serviceName: String(it.serviceName || 'Layanan').slice(0, 80),
    quantity: Number(it.quantity) || 0,
  }));

  const safeLogo =
    ctx.logoUrl && typeof ctx.logoUrl === 'string' && !isBase64DataUrl(ctx.logoUrl) && !ctx.logoUrl.includes('unsplash.com')
      ? ctx.logoUrl.slice(0, 500)
      : '';

  const phoneKey = computePhoneTrackingKey(order.customerPhone);
  const safePoints =
    typeof ctx.loyaltyPoints === 'number' && Number.isFinite(ctx.loyaltyPoints) && ctx.loyaltyPoints >= 0
      ? Math.floor(ctx.loyaltyPoints)
      : undefined;
  const safeStampsTarget =
    typeof ctx.loyaltyStampsPerFreeWash === 'number' &&
    Number.isInteger(ctx.loyaltyStampsPerFreeWash) &&
    ctx.loyaltyStampsPerFreeWash >= 1 &&
    ctx.loyaltyStampsPerFreeWash <= 100
      ? ctx.loyaltyStampsPerFreeWash
      : undefined;

  const snapshot: PublicTrackingSnapshot = {
    token,
    orderId: order.id,
    ownerUid,
    invoiceNumber: order.invoiceNumber,
    status: order.status,
    paymentStatus: order.paymentStatus,
    paymentMethod: order.paymentMethod,
    totalAmount: Number(order.totalAmount) || 0,
    ...(typeof order.paidAmount === 'number' ? { paidAmount: order.paidAmount } : {}),
    ...(typeof order.remainingAmount === 'number' ? { remainingAmount: order.remainingAmount } : {}),
    itemsSummary,
    ...(order.perfume ? { perfume: String(order.perfume).slice(0, 80) } : {}),
    ...(order.handoverMethod ? { handoverMethod: order.handoverMethod } : {}),
    ...(typeof order.itemHandedOver === 'boolean' ? { itemHandedOver: order.itemHandedOver } : {}),
    customerFirstName: extractFirstName(order.customerName),
    outletName: (ctx.outletName || 'LaughDry').slice(0, 100),
    branchName: (ctx.branchName || 'Cabang Utama').slice(0, 100),
    ...(ctx.branchAddress ? { branchAddress: ctx.branchAddress.slice(0, 200) } : {}),
    ...(ctx.outletPhone ? { outletPhone: ctx.outletPhone.slice(0, 40) } : {}),
    ...(safeLogo ? { logoUrl: safeLogo } : {}),
    estimatedCompletion: order.estimatedCompletion || order.createdAt || new Date().toISOString(),
    createdAt: order.createdAt || new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    ...(order.completedAt ? { completedAt: order.completedAt } : {}),
    ...(typeof order.rating === 'number' ? { rating: order.rating } : {}),
    ...(order.feedback ? { feedback: String(order.feedback).slice(0, 300) } : {}),
    ...(phoneKey ? { phoneKey } : {}),
    ...(safePoints !== undefined ? { loyaltyPoints: safePoints } : {}),
    ...(safeStampsTarget !== undefined ? { loyaltyStampsPerFreeWash: safeStampsTarget } : {}),
  };

  return snapshot;
}

export function buildPhoneTrackingRecord(
  ownerUid: string,
  phone: string,
  customerOrders: Order[],
  ctx: {
    customerName?: string;
    loyaltyPoints?: number;
    loyaltyStampsPerFreeWash?: number;
    outletName?: string;
    branchName?: string;
    branchAddress?: string;
    outletPhone?: string;
    logoUrl?: string;
  }
): PublicPhoneTrackingRecord | null {
  const phoneKey = computePhoneTrackingKey(phone);
  if (!phoneKey || !ownerUid) return null;

  const safeLogo =
    ctx.logoUrl && typeof ctx.logoUrl === 'string' && !isBase64DataUrl(ctx.logoUrl) && !ctx.logoUrl.includes('unsplash.com')
      ? ctx.logoUrl.slice(0, 500)
      : '';

  const safeMs = (v?: string | null) => {
    const parsed = v ? Date.parse(v) : NaN;
    return Number.isFinite(parsed) ? parsed : 0;
  };
  const sortedOrders = [...customerOrders]
    .filter((o) => o && o.invoiceNumber && String(o.status || '').trim().toLowerCase() !== 'dihapus')
    .sort((a, b) => safeMs(b.createdAt || b.updatedAt || b.completedAt) - safeMs(a.createdAt || a.updatedAt || a.completedAt))
    .slice(0, 50);

  const orders: PublicPhoneTrackingOrderSummary[] = sortedOrders.map((order) => {
    const rawItems = Array.isArray(order.items) ? order.items : [];
    const itemsSummary: PublicTrackingItemSummary[] = rawItems.slice(0, 15).map((it) => ({
      serviceName: String(it.serviceName || 'Layanan').slice(0, 80),
      quantity: Number(it.quantity) || 0,
    }));
    const token = isValidTrackingToken(order.trackingToken) ? order.trackingToken! : '';
    return {
      token,
      orderId: String(order.id || '').slice(0, 128),
      invoiceNumber: String(order.invoiceNumber || '').slice(0, 80),
      status: String(order.status || '').slice(0, 60),
      paymentStatus: order.paymentStatus || 'Belum Lunas',
      paymentMethod: String(order.paymentMethod || 'Cash').slice(0, 40),
      totalAmount: Number(order.totalAmount ?? (order as any).total) || 0,
      ...(typeof order.paidAmount === 'number' ? { paidAmount: order.paidAmount } : {}),
      ...(typeof order.remainingAmount === 'number' ? { remainingAmount: order.remainingAmount } : {}),
      itemsSummary,
      ...(order.perfume ? { perfume: String(order.perfume).slice(0, 80) } : {}),
      ...(order.handoverMethod ? { handoverMethod: order.handoverMethod } : {}),
      ...(typeof order.itemHandedOver === 'boolean' ? { itemHandedOver: order.itemHandedOver } : {}),
      estimatedCompletion: order.estimatedCompletion || order.createdAt || new Date().toISOString(),
      createdAt: order.createdAt || new Date().toISOString(),
      updatedAt: order.updatedAt || order.createdAt || new Date().toISOString(),
      ...(order.completedAt ? { completedAt: order.completedAt } : {}),
      ...(typeof order.rating === 'number' ? { rating: order.rating } : {}),
      ...(order.feedback ? { feedback: String(order.feedback).slice(0, 300) } : {}),
    };
  });

  const inferredName = ctx.customerName || sortedOrders[0]?.customerName || '';
  const safePoints = Math.max(0, Math.floor(Number(ctx.loyaltyPoints) || 0));
  const safeStampsTarget =
    typeof ctx.loyaltyStampsPerFreeWash === 'number' &&
    Number.isInteger(ctx.loyaltyStampsPerFreeWash) &&
    ctx.loyaltyStampsPerFreeWash >= 1 &&
    ctx.loyaltyStampsPerFreeWash <= 100
      ? ctx.loyaltyStampsPerFreeWash
      : 10;

  return {
    phoneKey,
    ownerUid,
    customerFirstName: extractFirstName(inferredName),
    loyaltyPoints: safePoints,
    loyaltyStampsPerFreeWash: safeStampsTarget,
    outletName: (ctx.outletName || 'LaughDry').slice(0, 120),
    branchName: (ctx.branchName || 'Cabang Utama').slice(0, 120),
    ...(ctx.branchAddress ? { branchAddress: ctx.branchAddress.slice(0, 250) } : {}),
    ...(ctx.outletPhone ? { outletPhone: ctx.outletPhone.slice(0, 40) } : {}),
    ...(safeLogo ? { logoUrl: safeLogo } : {}),
    orders,
    updatedAt: new Date().toISOString(),
  };
}

/**
 * Publish or update sanitized public snapshot at /tracking/{token}.
 */
export async function publishTrackingSnapshot(
  ownerUid: string,
  order: Order,
  ctx: {
    outletName?: string;
    branchName?: string;
    branchAddress?: string;
    outletPhone?: string;
    logoUrl?: string;
    loyaltyPoints?: number;
    loyaltyStampsPerFreeWash?: number;
  },
  options?: { skipInvoiceIndex?: boolean }
): Promise<string> {
  if (!ownerUid || ownerUid.startsWith('offline_')) {
    return isValidTrackingToken(order.trackingToken) ? order.trackingToken! : generateTrackingToken();
  }
  const snapshot = buildPublicTrackingSnapshot(ownerUid, order, ctx);

  if (import.meta.env.DEV && typeof localStorage !== 'undefined' && localStorage.getItem('laughdry_firebase_disabled') === 'true') {
    return snapshot.token;
  }

  if (isFirebaseQuotaExceeded()) {
    return snapshot.token;
  }

  const cleanData = sanitizeFirestoreData(snapshot);
  await setDoc(doc(db, 'tracking', snapshot.token), cleanData);

  if (!options?.skipInvoiceIndex) {
    const invoiceDocId = sanitizeTrackingInvoiceId(snapshot.invoiceNumber);
    if (isValidTrackingInvoiceId(invoiceDocId)) {
      try {
        await setDoc(doc(db, 'tracking_by_invoice', invoiceDocId), cleanData);
      } catch (err) {
        console.warn(`[trackingService] Gagal sinkron tracking_by_invoice (${invoiceDocId}):`, err);
      }
    }
  }
  return snapshot.token;
}

/**
 * Publish or update hashed-phone public history & loyalty points at /tracking_by_phone/{phoneKey}.
 */
export async function publishPhoneTrackingHistory(
  ownerUid: string,
  phone: string,
  customerOrders: Order[],
  ctx: {
    customerName?: string;
    loyaltyPoints?: number;
    loyaltyStampsPerFreeWash?: number;
    outletName?: string;
    branchName?: string;
    branchAddress?: string;
    outletPhone?: string;
    logoUrl?: string;
  }
): Promise<string> {
  if (!ownerUid || ownerUid.startsWith('offline_')) return '';
  if (import.meta.env.DEV && typeof localStorage !== 'undefined' && localStorage.getItem('laughdry_firebase_disabled') === 'true') {
    return '';
  }
  if (isFirebaseQuotaExceeded()) return '';

  const record = buildPhoneTrackingRecord(ownerUid, phone, customerOrders, ctx);
  if (!record) return '';

  await setDoc(doc(db, 'tracking_by_phone', record.phoneKey), sanitizeFirestoreData(record));
  return record.phoneKey;
}

export async function deleteTrackingSnapshot(
  token?: string | null,
  invoiceNumber?: string | null,
  ownerUid?: string | null
): Promise<void> {
  if (isFirebaseQuotaExceeded()) return;
  if (!auth.currentUser) return;
  if (ownerUid && ownerUid.startsWith('offline_')) return;

  const tryDeleteExisting = async (colName: 'tracking' | 'tracking_by_invoice', docId: string) => {
    try {
      const ref = doc(db, colName, docId);
      const snap = await getDoc(ref);
      // firestore.rules enforces `resource != null` on delete; skip missing docs to avoid permission-denied noise
      if (!snap.exists()) return;
      const docOwnerUid = snap.data()?.ownerUid;
      if (ownerUid && docOwnerUid && docOwnerUid !== ownerUid) return;
      await deleteDoc(ref);
    } catch (err) {
      console.warn(`[trackingService] Gagal menghapus ${colName} (${docId}):`, err);
    }
  };

  if (isValidTrackingToken(token)) {
    await tryDeleteExisting('tracking', token!.trim());
  }
  const invoiceDocId = sanitizeTrackingInvoiceId(invoiceNumber);
  if (isValidTrackingInvoiceId(invoiceDocId)) {
    await tryDeleteExisting('tracking_by_invoice', invoiceDocId);
  }
}

/**
 * Public unauthenticated GET per exact token ONLY (collection list is strictly forbidden in rules).
 */
export async function getPublicTrackingSnapshot(token: string): Promise<{
  snapshot: PublicTrackingSnapshot | null;
  existingRating: PublicTrackingRating | null;
}> {
  const cleanToken = (token || '').trim();
  if (!isValidTrackingToken(cleanToken)) {
    return { snapshot: null, existingRating: null };
  }

  const snapDoc = await getDoc(doc(db, 'tracking', cleanToken));
  if (!snapDoc.exists()) {
    return { snapshot: null, existingRating: null };
  }

  const snapshot = snapDoc.data() as PublicTrackingSnapshot;
  let existingRating: PublicTrackingRating | null = null;

  try {
    const ratingDoc = await getDoc(doc(db, `tracking/${cleanToken}/rating`, 'customer'));
    if (ratingDoc.exists()) {
      existingRating = ratingDoc.data() as PublicTrackingRating;
    }
  } catch {
    // rating subdoc might not exist yet
  }

  return { snapshot, existingRating };
}

/**
 * Public unauthenticated GET by exact sanitized invoice number (/tracking_by_invoice/{invoiceDocId}).
 * Enables customers to check order status directly with their Nomor Nota without login.
 */
export async function getPublicTrackingByInvoice(invoiceNumber: string): Promise<{
  snapshot: PublicTrackingSnapshot | null;
  existingRating: PublicTrackingRating | null;
}> {
  const invoiceDocId = sanitizeTrackingInvoiceId(invoiceNumber);
  if (!isValidTrackingInvoiceId(invoiceDocId)) {
    return { snapshot: null, existingRating: null };
  }

  const snapDoc = await getDoc(doc(db, 'tracking_by_invoice', invoiceDocId));
  if (!snapDoc.exists()) {
    return { snapshot: null, existingRating: null };
  }

  const snapshot = snapDoc.data() as PublicTrackingSnapshot;
  let existingRating: PublicTrackingRating | null = null;

  if (isValidTrackingToken(snapshot.token)) {
    try {
      const ratingDoc = await getDoc(doc(db, `tracking/${snapshot.token}/rating`, 'customer'));
      if (ratingDoc.exists()) {
        existingRating = ratingDoc.data() as PublicTrackingRating;
      }
    } catch {
      // rating subdoc might not exist yet
    }
  }

  return { snapshot, existingRating };
}

/**
 * Public unauthenticated GET by exact hashed phone key (/tracking_by_phone/{phoneKey}).
 * Accepts either a raw Indonesian phone number or a precomputed ph_... key.
 */
export async function getPublicTrackingByPhone(phoneOrKey: string): Promise<PublicPhoneTrackingRecord | null> {
  const clean = (phoneOrKey || '').trim();
  const phoneKey = isValidPhoneTrackingKey(clean) ? clean : computePhoneTrackingKey(clean);
  if (!isValidPhoneTrackingKey(phoneKey)) {
    return null;
  }

  const snapDoc = await getDoc(doc(db, 'tracking_by_phone', phoneKey));
  if (!snapDoc.exists()) {
    return null;
  }
  return snapDoc.data() as PublicPhoneTrackingRecord;
}

/**
 * One-time public customer rating submission to /tracking/{token}/rating/customer.
 * Enforced by Firestore rules: create-only, 1 <= rating <= 5, feedback <= 300 chars.
 */
export async function submitPublicTrackingRating(
  token: string,
  rating: number,
  feedback: string
): Promise<PublicTrackingRating> {
  const cleanToken = (token || '').trim();
  if (!isValidTrackingToken(cleanToken)) {
    throw new Error('Token tracking tidak valid.');
  }

  const intRating = Math.round(Number(rating));
  if (!Number.isFinite(intRating) || intRating < 1 || intRating > 5) {
    throw new Error('Rating harus antara 1 sampai 5 bintang.');
  }

  const cleanFeedback = String(feedback || '').trim().slice(0, 300);
  const payload: PublicTrackingRating = {
    rating: intRating,
    feedback: cleanFeedback,
    createdAt: new Date().toISOString(),
  };

  await setDoc(doc(db, `tracking/${cleanToken}/rating`, 'customer'), sanitizeFirestoreData(payload));
  return payload;
}

/**
 * Authorized staff/owner sync: copy submitted ratings from /tracking/{token}/rating/customer
 * into matching private Order documents when an order has a trackingToken and no rating yet.
 */
export async function fetchTrackingRatingForOrder(token?: string | null): Promise<PublicTrackingRating | null> {
  if (!isValidTrackingToken(token)) return null;
  if (isFirebaseQuotaExceeded() || !auth.currentUser) return null;
  try {
    const ratingDoc = await getDoc(doc(db, `tracking/${token!.trim()}/rating`, 'customer'));
    if (ratingDoc.exists()) {
      return ratingDoc.data() as PublicTrackingRating;
    }
  } catch {
    // ignore missing or unauthorized
  }
  return null;
}

/**
 * Public unauthenticated lookup of submitted ratings for a bounded list of exact tracking tokens
 * (no collection list permission needed). Returns a map of token -> PublicTrackingRating.
 */
export async function getPublicTrackingRatingsMap(
  tokens: string[],
  maxCount = 10
): Promise<Record<string, PublicTrackingRating>> {
  const uniqueTokens = Array.from(
    new Set(tokens.map((t) => (t || '').trim()).filter((t) => isValidTrackingToken(t)))
  ).slice(0, Math.max(1, Math.min(20, maxCount)));

  const results: Record<string, PublicTrackingRating> = {};
  if (uniqueTokens.length === 0) return results;

  await Promise.all(
    uniqueTokens.map(async (tok) => {
      try {
        const ratingDoc = await getDoc(doc(db, `tracking/${tok}/rating`, 'customer'));
        if (ratingDoc.exists()) {
          results[tok] = ratingDoc.data() as PublicTrackingRating;
        }
      } catch {
        // rating doc might not exist yet
      }
    })
  );

  return results;
}

