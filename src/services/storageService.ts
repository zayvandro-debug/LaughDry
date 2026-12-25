/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { auth, db, doc, getDoc, setDoc, isFirebaseQuotaExceeded, sanitizeFirestoreData } from '../lib/firebase';
import type { SystemSettings } from '../types';

export type BrandMediaKind = 'logo' | 'receipt_header' | 'receipt_logo' | 'qris_static';

const FSMEDIA_PUBLIC_PREFIX = 'fsmedia://public/';
const FSMEDIA_TENANT_PREFIX = 'fsmedia://tenant/';
const MEDIA_CACHE_PREFIX = 'laughdry_media_cache_';

// Memory + persistent localStorage cache for resolved fsmedia:// URLs
const resolvedMediaCache = new Map<string, string>();
const inflightResolutions = new Map<string, Promise<string | null>>();

function getLocalMediaCacheKey(uri: string): string {
  return `${MEDIA_CACHE_PREFIX}${uri.trim()}`;
}

function readLocalMediaCache(uri: string): string | null {
  try {
    if (typeof localStorage === 'undefined') return null;
    const val = localStorage.getItem(getLocalMediaCacheKey(uri));
    return val && val.startsWith('data:image/') ? val : null;
  } catch {
    return null;
  }
}

function writeLocalMediaCache(uri: string, dataUrl: string): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(getLocalMediaCacheKey(uri), dataUrl);
  } catch {
    // Ignore storage quota errors on smaller WebViews; memory cache still works
  }
}

function removeLocalMediaCache(uri?: string): void {
  try {
    if (typeof localStorage === 'undefined') return;
    if (uri) {
      localStorage.removeItem(getLocalMediaCacheKey(uri));
      return;
    }
    const toDelete: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && k.startsWith(MEDIA_CACHE_PREFIX)) {
        toDelete.push(k);
      }
    }
    toDelete.forEach((k) => localStorage.removeItem(k));
  } catch {
    // ignore
  }
}

function notifyMediaUpdated(mediaUri?: string): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent('laughdry_media_updated', { detail: { mediaUri } }));
}

function normalizeDataUrl(raw: string, fallbackMime: string): { dataUrl: string; mimeType: string } {
  const match = raw.match(/^data:(image\/(?:png|jpeg|jpg|webp|gif));base64,([\s\S]+)$/i);
  if (!match) {
    return { dataUrl: raw.trim(), mimeType: fallbackMime };
  }
  const mime = match[1].toLowerCase() === 'image/jpg' ? 'image/jpeg' : match[1].toLowerCase();
  const cleanPayload = match[2].replace(/\s+/g, '');
  return { dataUrl: `data:${mime};base64,${cleanPayload}`, mimeType: mime };
}

export function isBase64DataUrl(src?: string | null): boolean {
  if (!src || typeof src !== 'string') return false;
  return /^data:image\/[a-z0-9.+-]+;base64,/i.test(src.trim()) || src.trim().startsWith('data:');
}

export function isFirestoreMediaRef(src?: string | null): boolean {
  if (!src || typeof src !== 'string') return false;
  const trimmed = src.trim();
  return trimmed.startsWith(FSMEDIA_PUBLIC_PREFIX) || trimmed.startsWith(FSMEDIA_TENANT_PREFIX);
}

export function sanitizeMediaFieldForFirestore(src?: string | null): string {
  if (!src || typeof src !== 'string') return '';
  const trimmed = src.trim();
  if (!trimmed || isBase64DataUrl(trimmed)) return '';
  if (trimmed.length > 1000) return '';
  return trimmed;
}

/**
 * Remove any raw base64 data URLs before persisting SystemSettings to Firestore
 * so Firestore docs always stay tiny and strictly comply with Free-Tier security rules.
 */
export function sanitizeSettingsForFirestore(settings: SystemSettings): SystemSettings {
  const clean: Record<string, any> = sanitizeFirestoreData({
    ...settings,
    logoUrl: sanitizeMediaFieldForFirestore(settings.logoUrl),
    customReceiptLogoImg: sanitizeMediaFieldForFirestore(settings.customReceiptLogoImg),
    customReceiptHeaderLogoImg: sanitizeMediaFieldForFirestore(settings.customReceiptHeaderLogoImg),
    qrisStaticQrUrl: sanitizeMediaFieldForFirestore(settings.qrisStaticQrUrl),
  });

  // Remove optional keys that are undefined
  for (const key of Object.keys(clean)) {
    if (clean[key] === undefined) {
      delete clean[key];
    }
  }

  return clean as SystemSettings;
}

export function parseFirestoreMediaRef(
  src?: string | null
):
  | { scope: 'public'; assetId: string }
  | { scope: 'tenant'; ownerUid: string; assetId: string }
  | null {
  if (!src || typeof src !== 'string') return null;
  const trimmed = src.trim();
  if (trimmed.startsWith(FSMEDIA_PUBLIC_PREFIX)) {
    const assetId = trimmed.slice(FSMEDIA_PUBLIC_PREFIX.length).trim();
    if (!assetId || assetId.includes('/')) return null;
    return { scope: 'public', assetId };
  }
  if (trimmed.startsWith(FSMEDIA_TENANT_PREFIX)) {
    const rest = trimmed.slice(FSMEDIA_TENANT_PREFIX.length).trim();
    const parts = rest.split('/').filter(Boolean);
    if (parts.length !== 2) return null;
    return { scope: 'tenant', ownerUid: parts[0], assetId: parts[1] };
  }
  return null;
}

export function invalidateMediaCache(uri?: string): void {
  if (!uri) {
    resolvedMediaCache.clear();
    removeLocalMediaCache();
    notifyMediaUpdated();
    return;
  }
  const trimmed = uri.trim();
  resolvedMediaCache.delete(trimmed);
  removeLocalMediaCache(trimmed);
  notifyMediaUpdated(trimmed);
}

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Gagal membaca file gambar.'));
    reader.readAsDataURL(file);
  });
}

function loadImageElement(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    let settled = false;
    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        reject(new Error('Waktu muat gambar habis.'));
      }
    }, 10000);
    // Only set crossOrigin for http(s) URLs; setting it on data:/blob: URIs breaks some Android WebViews
    if (/^https?:\/\//i.test(src)) {
      img.crossOrigin = 'anonymous';
    }
    img.onload = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (!img.naturalWidth && !img.width) {
        reject(new Error('Dimensi gambar tidak valid.'));
        return;
      }
      resolve(img);
    };
    img.onerror = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(new Error('Gagal memuat gambar untuk kompresi.'));
    };
    img.src = src;
  });
}

/**
 * Compress & resize image in the browser using Canvas so Firestore Free-Tier media
 * documents remain lightweight (under maxBytes) without requiring Firebase Storage upgrade.
 */
export async function compressImageToDataUrl(
  input: File | string,
  options?: {
    maxDimension?: number;
    maxBytes?: number;
    mimeType?: 'image/jpeg' | 'image/webp' | 'image/png';
    initialQuality?: number;
  }
): Promise<{ dataUrl: string; mimeType: string; byteLength: number }> {
  const maxDimension = options?.maxDimension ?? 520;
  const maxBytes = options?.maxBytes ?? 280 * 1024;
  const targetMime = options?.mimeType ?? 'image/webp';
  const initialQuality = options?.initialQuality ?? 0.82;

  const MAX_PRE_READ_BYTES = 10 * 1024 * 1024;
  if (typeof input !== 'string') {
    if (input.size > MAX_PRE_READ_BYTES) {
      throw new Error('Ukuran file gambar terlalu besar (maksimal 10MB).');
    }
    if (!/^image\/(jpeg|jpg|png|webp|gif)$/i.test(input.type || '')) {
      throw new Error('Format file harus berupa gambar (JPEG, PNG, WebP, atau GIF).');
    }
  } else if (!/^data:image\/(jpeg|jpg|png|webp|gif);base64,/i.test(input.trim()) && !/^https?:\/\//i.test(input.trim())) {
    throw new Error('Sumber gambar tidak valid.');
  }

  const rawDataUrl = typeof input === 'string' ? input : await readFileAsDataUrl(input);
  if (!rawDataUrl) {
    throw new Error('Data gambar kosong.');
  }

  // If Canvas is unavailable (e.g. Node unit tests), pass through if small
  if (typeof document === 'undefined') {
    return { dataUrl: rawDataUrl, mimeType: targetMime, byteLength: rawDataUrl.length };
  }

  const img = await loadImageElement(rawDataUrl);
  const ratio = Math.min(1, maxDimension / Math.max(img.width || 1, img.height || 1));
  const width = Math.max(1, Math.round((img.width || 1) * ratio));
  const height = Math.max(1, Math.round((img.height || 1) * ratio));

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Canvas browser tidak tersedia untuk kompresi gambar.');
  }

  if (targetMime === 'image/jpeg') {
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, width, height);
  }
  ctx.drawImage(img, 0, 0, width, height);

  let chosenMime = targetMime;
  let quality = initialQuality;
  let result = canvas.toDataURL(chosenMime, quality);

  // WebP fallback check for older WebViews
  if (!result.startsWith(`data:${chosenMime}`)) {
    chosenMime = 'image/jpeg';
    result = canvas.toDataURL(chosenMime, quality);
  }

  while (result.length > maxBytes && quality > 0.32) {
    quality = Math.max(0.3, quality - 0.12);
    result = canvas.toDataURL(chosenMime, quality);
  }

  // Final dimension downscale pass if still large
  if (result.length > maxBytes) {
    const smallCanvas = document.createElement('canvas');
    smallCanvas.width = Math.max(1, Math.round(width * 0.65));
    smallCanvas.height = Math.max(1, Math.round(height * 0.65));
    const smallCtx = smallCanvas.getContext('2d');
    if (smallCtx) {
      if (chosenMime === 'image/jpeg') {
        smallCtx.fillStyle = '#FFFFFF';
        smallCtx.fillRect(0, 0, smallCanvas.width, smallCanvas.height);
      }
      smallCtx.drawImage(canvas, 0, 0, smallCanvas.width, smallCanvas.height);
      result = smallCanvas.toDataURL(chosenMime, 0.7);
    }
  }

  const normalized = normalizeDataUrl(result, chosenMime);
  return {
    dataUrl: normalized.dataUrl,
    mimeType: normalized.mimeType,
    byteLength: normalized.dataUrl.length,
  };
}

function getEffectiveOwnerUid(explicitOwnerUid?: string): string {
  if (explicitOwnerUid && explicitOwnerUid.trim()) return explicitOwnerUid.trim();
  if (typeof localStorage !== 'undefined') {
    const shared = localStorage.getItem('laughdry_shared_database_id')?.trim();
    if (shared) return shared;
    const saved = localStorage.getItem('laughdry_firebase_uid')?.trim();
    if (saved) return saved;
  }
  return auth.currentUser?.uid || '';
}

function safeIdSegment(raw: string, fallback: string): string {
  const clean = (raw || '').replace(/[^a-zA-Z0-9_-]/g, '_');
  return clean || fallback;
}

/**
 * Upload compressed brand image (logo, header receipt logo, static QRIS) to Free-Tier
 * Firestore collection /public_branding/{assetId} and return fsmedia://public/{assetId}.
 */
export async function uploadBrandMedia(
  kind: BrandMediaKind,
  input: File | string,
  explicitOwnerUid?: string
): Promise<{ mediaUri: string; previewDataUrl: string }> {
  const ownerUid = getEffectiveOwnerUid(explicitOwnerUid);
  if (!ownerUid || ownerUid.startsWith('offline_')) {
    throw new Error('Silakan masuk ke akun Cloud terlebih dahulu untuk mengunggah media.');
  }

  const maxDim = kind === 'qris_static' ? 600 : 420;
  const maxBytes = kind === 'qris_static' ? 360 * 1024 : 260 * 1024;
  // Use JPEG with white background for all brand/receipt media so logos render reliably
  // on Android WebView and convert cleanly to 1-bit ESC/POS thermal bitmaps (no black alpha).
  const preferredMime = 'image/jpeg';

  const { dataUrl, mimeType, byteLength } = await compressImageToDataUrl(input, {
    maxDimension: maxDim,
    maxBytes,
    mimeType: preferredMime,
    initialQuality: 0.85,
  });

  if (byteLength > 450 * 1024) {
    throw new Error('Ukuran gambar setelah kompresi masih terlalu besar. Pilih gambar yang lebih kecil.');
  }

  const assetId = `${safeIdSegment(ownerUid, 'owner')}_${kind}`;
  const mediaUri = `${FSMEDIA_PUBLIC_PREFIX}${assetId}`;

  if (import.meta.env.DEV && typeof localStorage !== 'undefined' && localStorage.getItem('laughdry_firebase_disabled') === 'true') {
    resolvedMediaCache.set(mediaUri, dataUrl);
    writeLocalMediaCache(mediaUri, dataUrl);
    notifyMediaUpdated(mediaUri);
    return { mediaUri, previewDataUrl: dataUrl };
  }

  if (isFirebaseQuotaExceeded()) {
    throw new Error('Kuota cloud sedang penuh. Coba lagi beberapa saat lagi.');
  }

  await setDoc(
    doc(db, 'public_branding', assetId),
    sanitizeFirestoreData({
      id: assetId,
      ownerUid,
      kind,
      mimeType,
      dataUrl,
      byteLength,
      updatedAt: new Date().toISOString(),
    })
  );

  resolvedMediaCache.set(mediaUri, dataUrl);
  writeLocalMediaCache(mediaUri, dataUrl);
  notifyMediaUpdated(mediaUri);
  return { mediaUri, previewDataUrl: dataUrl };
}

/**
 * Upload compressed staff attendance selfie to tenant-private collection
 * /users_db/{ownerUid}/media_assets/{assetId} and return fsmedia://tenant/{ownerUid}/{assetId}.
 */
export async function uploadAttendanceSelfie(
  attendanceId: string,
  input: File | string,
  explicitOwnerUid?: string
): Promise<string> {
  const ownerUid = getEffectiveOwnerUid(explicitOwnerUid);
  if (!ownerUid || ownerUid.startsWith('offline_')) {
    return '';
  }

  if (typeof input === 'string') {
    const trimmed = input.trim();
    if (!/^data:image\/(jpeg|jpg|png|webp);base64,/i.test(trimmed)) {
      throw new Error('Foto absensi wajib berasal dari tangkapan kamera valid (JPEG/PNG/WebP).');
    }
  } else if (!/^image\/(jpeg|jpg|png|webp)$/i.test(input.type || '')) {
    throw new Error('Format foto absensi tidak didukung.');
  }

  const { dataUrl, mimeType, byteLength } = await compressImageToDataUrl(input, {
    maxDimension: 420,
    maxBytes: 180 * 1024,
    mimeType: 'image/jpeg',
    initialQuality: 0.72,
  });

  const assetId = `att_${safeIdSegment(attendanceId, String(Date.now()))}`;
  const mediaUri = `${FSMEDIA_TENANT_PREFIX}${ownerUid}/${assetId}`;

  if (import.meta.env.DEV && typeof localStorage !== 'undefined' && localStorage.getItem('laughdry_firebase_disabled') === 'true') {
    resolvedMediaCache.set(mediaUri, dataUrl);
    return mediaUri;
  }

  if (isFirebaseQuotaExceeded()) {
    throw new Error('Kuota cloud penuh, foto absensi belum dapat diunggah.');
  }

  await setDoc(
    doc(db, `users_db/${ownerUid}/media_assets`, assetId),
    sanitizeFirestoreData({
      id: assetId,
      ownerUid,
      kind: 'attendance_selfie',
      mimeType,
      dataUrl,
      byteLength,
      updatedAt: new Date().toISOString(),
    })
  );

  resolvedMediaCache.set(mediaUri, dataUrl);
  return mediaUri;
}

/**
 * Resolve any media URI (fsmedia://public/..., fsmedia://tenant/..., https://..., static import, data:...)
 * into a browser-renderable <img src>.
 */
export async function resolveMediaSource(
  src?: string | null,
  forceRefresh: boolean = false
): Promise<string | null> {
  if (!src || typeof src !== 'string') return null;
  const trimmed = src.trim();
  if (!trimmed) return null;

  if (!isFirestoreMediaRef(trimmed)) {
    return trimmed;
  }

  if (!forceRefresh) {
    const cached = resolvedMediaCache.get(trimmed);
    if (cached) return cached;

    const localCached = readLocalMediaCache(trimmed);
    if (localCached) {
      resolvedMediaCache.set(trimmed, localCached);
      return localCached;
    }
  }

  const existingInflight = inflightResolutions.get(trimmed);
  if (existingInflight) return existingInflight;

  const promise = (async () => {
    try {
      const parsed = parseFirestoreMediaRef(trimmed);
      if (!parsed) return null;
      if (isFirebaseQuotaExceeded()) {
        return readLocalMediaCache(trimmed);
      }

      const docRef =
        parsed.scope === 'public'
          ? doc(db, 'public_branding', parsed.assetId)
          : doc(db, `users_db/${parsed.ownerUid}/media_assets`, parsed.assetId);

      const snap = await getDoc(docRef);
      if (snap.exists()) {
        const data = snap.data();
        const resolved = typeof data?.dataUrl === 'string' ? data.dataUrl : null;
        if (resolved) {
          resolvedMediaCache.set(trimmed, resolved);
          writeLocalMediaCache(trimmed, resolved);
          return resolved;
        }
      }
      return readLocalMediaCache(trimmed);
    } catch (err) {
      console.warn('[mediaVault] Gagal memuat media:', trimmed, err);
      return readLocalMediaCache(trimmed);
    } finally {
      inflightResolutions.delete(trimmed);
    }
  })();

  inflightResolutions.set(trimmed, promise);
  return promise;
}

/**
 * Migrate any legacy inline base64 data URLs in SystemSettings to Free-Tier Firestore Media Vault.
 * Safe to invoke on owner login.
 */
export async function migrateInlineSettingsMedia(
  ownerUid: string,
  settings: SystemSettings
): Promise<{ updated: boolean; settings: SystemSettings }> {
  let updated = false;
  const next: SystemSettings = { ...settings };

  const fieldMap: Array<{ key: keyof SystemSettings; kind: BrandMediaKind }> = [
    { key: 'logoUrl', kind: 'logo' },
    { key: 'customReceiptHeaderLogoImg', kind: 'receipt_header' },
    { key: 'customReceiptLogoImg', kind: 'receipt_logo' },
    { key: 'qrisStaticQrUrl', kind: 'qris_static' },
  ];

  for (const { key, kind } of fieldMap) {
    const val = next[key];
    if (typeof val === 'string' && isBase64DataUrl(val)) {
      try {
        const { mediaUri } = await uploadBrandMedia(kind, val, ownerUid);
        (next as any)[key] = mediaUri;
        updated = true;
      } catch (err) {
        console.warn(`[mediaVault] Gagal migrasi ${String(key)}, strip base64 agar Firestore aman:`, err);
        (next as any)[key] = '';
        updated = true;
      }
    }
  }

  return { updated, settings: next };
}
