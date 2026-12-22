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
  };

  return snapshot;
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
  }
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

  const invoiceDocId = sanitizeTrackingInvoiceId(snapshot.invoiceNumber);
  if (isValidTrackingInvoiceId(invoiceDocId)) {
    try {
      await setDoc(doc(db, 'tracking_by_invoice', invoiceDocId), cleanData);
    } catch (err) {
      console.warn(`[trackingService] Gagal sinkron tracking_by_invoice (${invoiceDocId}):`, err);
    }
  }
  return snapshot.token;
}

export async function deleteTrackingSnapshot(token?: string | null): Promise<void> {
  if (!isValidTrackingToken(token)) return;
  if (isFirebaseQuotaExceeded()) return;
  if (!auth.currentUser) return;
  try {
    await deleteDoc(doc(db, 'tracking', token!.trim()));
  } catch (err) {
    console.warn('[trackingService] Gagal menghapus tracking token doc:', err);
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
