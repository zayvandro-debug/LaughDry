/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect, useCallback } from 'react';
import {
  Timer,
  CheckCircle,
  Star,
  MapPin,
  MessageSquare,
  Phone,
  Search,
  ArrowRight,
  Loader2,
  ShieldCheck,
  Store,
  RefreshCw,
  Gift,
  History,
  Award,
} from 'lucide-react';
import { OrderStatus } from '../types';
import { LaughDryDatabase } from '../data/mockDatabase';
import {
  getPublicTrackingByInvoice,
  getPublicTrackingByPhone,
  getPublicTrackingRatingsMap,
  getPublicTrackingSnapshot,
  isValidTrackingToken,
  looksLikePhoneNumber,
  PublicPhoneTrackingOrderSummary,
  PublicPhoneTrackingRecord,
  PublicTrackingSnapshot,
  submitPublicTrackingRating,
} from '../services/trackingService';
import CloudImage from './CloudImage';
import logoImg from '../assets/images/logo_laughdry_1781839107009.jpg';

function buildSnapshotFromPhoneOrder(
  record: PublicPhoneTrackingRecord,
  order: PublicPhoneTrackingOrderSummary
): PublicTrackingSnapshot {
  return {
    token: order.token,
    orderId: order.orderId,
    ownerUid: record.ownerUid,
    invoiceNumber: order.invoiceNumber,
    status: order.status,
    paymentStatus: order.paymentStatus,
    paymentMethod: order.paymentMethod,
    totalAmount: order.totalAmount,
    ...(typeof order.paidAmount === 'number' ? { paidAmount: order.paidAmount } : {}),
    ...(typeof order.remainingAmount === 'number' ? { remainingAmount: order.remainingAmount } : {}),
    itemsSummary: order.itemsSummary || [],
    ...(order.perfume ? { perfume: order.perfume } : {}),
    ...(order.handoverMethod ? { handoverMethod: order.handoverMethod } : {}),
    ...(typeof order.itemHandedOver === 'boolean' ? { itemHandedOver: order.itemHandedOver } : {}),
    customerFirstName: record.customerFirstName,
    outletName: record.outletName,
    branchName: record.branchName,
    ...(record.branchAddress ? { branchAddress: record.branchAddress } : {}),
    ...(record.outletPhone ? { outletPhone: record.outletPhone } : {}),
    ...(record.logoUrl ? { logoUrl: record.logoUrl } : {}),
    estimatedCompletion: order.estimatedCompletion,
    createdAt: order.createdAt,
    updatedAt: order.updatedAt,
    ...(order.completedAt ? { completedAt: order.completedAt } : {}),
    ...(typeof order.rating === 'number' ? { rating: order.rating } : {}),
    ...(order.feedback ? { feedback: order.feedback } : {}),
    phoneKey: record.phoneKey,
    loyaltyPoints: record.loyaltyPoints,
    loyaltyStampsPerFreeWash: record.loyaltyStampsPerFreeWash,
  };
}

function pickInitialOrder(orders: PublicPhoneTrackingOrderSummary[]): PublicPhoneTrackingOrderSummary | null {
  if (!orders || orders.length === 0) return null;
  const active = orders.find(
    (o) =>
      o.status !== OrderStatus.SELESAI &&
      o.status !== OrderStatus.DIBATALKAN &&
      o.status !== OrderStatus.DIHAPUS
  );
  return active || orders[0];
}

function extractQueryFromSearchParams(params: URLSearchParams): string {
  return (
    params.get('t')?.trim() ||
    params.get('phone')?.trim() ||
    params.get('invoice')?.trim() ||
    params.get('nota')?.trim() ||
    ''
  );
}

export default function CustomerTracking() {
  const getInitialQuery = () => {
    if (typeof window === 'undefined') return '';
    return extractQueryFromSearchParams(new URLSearchParams(window.location.search));
  };

  const [queryInput, setQueryInput] = useState<string>(getInitialQuery);
  const [activeQuery, setActiveQuery] = useState<string>(getInitialQuery);
  const [activeToken, setActiveToken] = useState<string>(() => {
    if (typeof window === 'undefined') return '';
    return new URLSearchParams(window.location.search).get('t')?.trim() || '';
  });
  const [snapshot, setSnapshot] = useState<PublicTrackingSnapshot | null>(null);
  const [phoneRecord, setPhoneRecord] = useState<PublicPhoneTrackingRecord | null>(null);
  const [selectedOrderId, setSelectedOrderId] = useState<string>('');
  const [submittedRating, setSubmittedRating] = useState<number>(0);
  const [submittedFeedback, setSubmittedFeedback] = useState<string>('');
  const [ratingDraft, setRatingDraft] = useState<number>(0);
  const [feedbackDraft, setFeedbackDraft] = useState<string>('');
  const [isSubmittingRating, setIsSubmittingRating] = useState<boolean>(false);
  const [isLoading, setIsLoading] = useState<boolean>(false);
  const [lookupError, setLookupError] = useState<string | null>(null);
  const [toastMessage, setToastMessage] = useState<string | null>(null);

  const [waRequestPhone, setWaRequestPhone] = useState<string>('');
  const [waRequestInvoice, setWaRequestInvoice] = useState<string>('');
  const [inlinePhoneInput, setInlinePhoneInput] = useState<string>('');
  const [inlinePhoneLoading, setInlinePhoneLoading] = useState<boolean>(false);
  const [inlinePhoneError, setInlinePhoneError] = useState<string | null>(null);

  const showToast = (msg: string) => {
    setToastMessage(msg);
    setTimeout(() => setToastMessage(null), 3500);
  };

  const hydrateRecordRatings = useCallback(
    async (
      record: PublicPhoneTrackingRecord,
      knownActive?: { orderId?: string; invoiceNumber?: string; token?: string; rating: number; feedback: string }
    ): Promise<PublicPhoneTrackingRecord> => {
      const tokensNeedingLookup = record.orders
        .filter((o) => isValidTrackingToken(o.token) && !(typeof o.rating === 'number' && o.rating >= 1))
        .map((o) => o.token);

      const ratingsMap =
        tokensNeedingLookup.length > 0 ? await getPublicTrackingRatingsMap(tokensNeedingLookup, 10) : {};

      const enrichedOrders = record.orders.map((o) => {
        if (
          knownActive &&
          knownActive.rating >= 1 &&
          ((knownActive.orderId && o.orderId === knownActive.orderId) ||
            (knownActive.invoiceNumber && o.invoiceNumber === knownActive.invoiceNumber) ||
            (knownActive.token && o.token === knownActive.token))
        ) {
          return { ...o, rating: knownActive.rating, feedback: knownActive.feedback || o.feedback || '' };
        }
        const fetched = o.token ? ratingsMap[o.token] : undefined;
        if (fetched && fetched.rating >= 1) {
          return { ...o, rating: fetched.rating, feedback: fetched.feedback || o.feedback || '' };
        }
        return o;
      });

      return { ...record, orders: enrichedOrders };
    },
    []
  );

  const applyRatingState = useCallback(
    (
      snap: PublicTrackingSnapshot | null,
      existingRating: { rating: number; feedback: string; createdAt: string } | null
    ) => {
      if (existingRating && existingRating.rating >= 1) {
        setSubmittedRating(existingRating.rating);
        setSubmittedFeedback(existingRating.feedback || '');
      } else if (snap && typeof snap.rating === 'number' && snap.rating >= 1) {
        setSubmittedRating(snap.rating);
        setSubmittedFeedback(snap.feedback || '');
      } else {
        setSubmittedRating(0);
        setSubmittedFeedback('');
      }
      setRatingDraft(0);
      setFeedbackDraft('');
    },
    []
  );

  const handleSelectHistoryOrder = useCallback(
    async (order: PublicPhoneTrackingOrderSummary) => {
      if (!phoneRecord) return;
      const nextSnap = buildSnapshotFromPhoneOrder(phoneRecord, order);
      setSelectedOrderId(order.orderId || order.invoiceNumber);
      setSnapshot(nextSnap);
      setActiveToken(isValidTrackingToken(order.token) ? order.token : '');
      applyRatingState(nextSnap, null);
      setLookupError(null);

      if (isValidTrackingToken(order.token)) {
        try {
          const fresh = await getPublicTrackingSnapshot(order.token);
          if (fresh.existingRating || fresh.snapshot) {
            applyRatingState(fresh.snapshot || nextSnap, fresh.existingRating);
            if (fresh.existingRating && fresh.existingRating.rating >= 1) {
              setPhoneRecord((prev) =>
                prev
                  ? {
                      ...prev,
                      orders: prev.orders.map((o) =>
                        (order.orderId && o.orderId === order.orderId) || o.invoiceNumber === order.invoiceNumber
                          ? { ...o, rating: fresh.existingRating!.rating, feedback: fresh.existingRating!.feedback || o.feedback || '' }
                          : o
                      ),
                    }
                  : prev
              );
            }
            if (fresh.snapshot) {
              setSnapshot((prev) =>
                prev && prev.orderId === order.orderId ? { ...prev, ...fresh.snapshot } : prev
              );
            }
          }
        } catch {
          // keep summary snapshot already displayed
        }
      }
    },
    [phoneRecord, applyRatingState]
  );

  const fetchSnapshot = useCallback(
    async (rawQuery: string, silent = false) => {
      const cleanQuery = (rawQuery || '').trim();
      if (!cleanQuery) return;

      if (!silent) {
        setIsLoading(true);
        setLookupError(null);
      }

      try {
        // 1) Direct tracking token lookup (+ optional linked phone history)
        if (isValidTrackingToken(cleanQuery)) {
          let result = await getPublicTrackingSnapshot(cleanQuery);
          if (!result.snapshot) {
            result = await getPublicTrackingByInvoice(cleanQuery);
          }

          const { snapshot: snap, existingRating } = result;
          if (!snap) {
            if (!silent) {
              setSnapshot(null);
              setPhoneRecord(null);
              setSelectedOrderId('');
              setActiveToken('');
              setLookupError(
                'Pesanan tidak ditemukan. Pastikan Nomor HP (contoh: 081234567890), Nomor Nota (contoh: LK-261221-0001), atau tautan tracking sudah benar.'
              );
            }
            return;
          }

          setSnapshot(snap);
          setSelectedOrderId(snap.orderId || snap.invoiceNumber);
          setActiveQuery(cleanQuery);
          setActiveToken(isValidTrackingToken(snap.token) ? snap.token : '');
          applyRatingState(snap, existingRating);
          setLookupError(null);
          setInlinePhoneError(null);

          if (snap.phoneKey) {
            try {
              const linkedHistory = await getPublicTrackingByPhone(snap.phoneKey);
              if (linkedHistory) {
                const knownRating = existingRating?.rating ?? snap.rating ?? 0;
                const knownFeedback = existingRating?.feedback ?? snap.feedback ?? '';
                const hydrated = await hydrateRecordRatings(
                  linkedHistory,
                  knownRating >= 1
                    ? {
                        orderId: snap.orderId,
                        invoiceNumber: snap.invoiceNumber,
                        token: snap.token,
                        rating: knownRating,
                        feedback: knownFeedback,
                      }
                    : undefined
                );
                setPhoneRecord(hydrated);
              } else {
                setPhoneRecord(null);
              }
            } catch {
              setPhoneRecord(null);
            }
          } else {
            setPhoneRecord(null);
          }
          return;
        }

        // 2) Phone number lookup -> full history + loyalty points + latest order timeline
        if (looksLikePhoneNumber(cleanQuery)) {
          const record = await getPublicTrackingByPhone(cleanQuery);
          if (!record) {
            if (!silent) {
              setSnapshot(null);
              setPhoneRecord(null);
              setSelectedOrderId('');
              setActiveToken('');
              setLookupError(
                'Riwayat pelanggan dengan nomor HP tersebut belum ditemukan. Pastikan nomor HP yang dimasukkan sesuai dengan nomor yang terdaftar di kasir.'
              );
            }
            return;
          }

          const hydrated = await hydrateRecordRatings(record);
          setPhoneRecord(hydrated);
          setActiveQuery(cleanQuery);
          setInlinePhoneError(null);
          const preferredOrder =
            hydrated.orders.find((o) => (o.orderId || o.invoiceNumber) === selectedOrderId) ||
            pickInitialOrder(hydrated.orders);

          if (preferredOrder) {
            const nextSnap = buildSnapshotFromPhoneOrder(hydrated, preferredOrder);
            setSelectedOrderId(preferredOrder.orderId || preferredOrder.invoiceNumber);
            setSnapshot(nextSnap);
            setActiveToken(isValidTrackingToken(preferredOrder.token) ? preferredOrder.token : '');
            applyRatingState(
              nextSnap,
              typeof preferredOrder.rating === 'number' && preferredOrder.rating >= 1
                ? { rating: preferredOrder.rating, feedback: preferredOrder.feedback || '', createdAt: preferredOrder.updatedAt }
                : null
            );

            if (isValidTrackingToken(preferredOrder.token)) {
              try {
                const detail = await getPublicTrackingSnapshot(preferredOrder.token);
                if (detail.existingRating || detail.snapshot) {
                  applyRatingState(detail.snapshot || nextSnap, detail.existingRating);
                }
              } catch {
                // ignore background rating lookup error
              }
            }
          } else {
            setSnapshot(null);
            setSelectedOrderId('');
            setActiveToken('');
            applyRatingState(null, null);
          }

          setLookupError(null);
          return;
        }

        // 3) Invoice number lookup (+ optional linked phone history)
        const result = await getPublicTrackingByInvoice(cleanQuery);
        const { snapshot: snap, existingRating } = result;
        if (!snap) {
          if (!silent) {
            setSnapshot(null);
            setPhoneRecord(null);
            setSelectedOrderId('');
            setActiveToken('');
            setLookupError(
              'Pesanan tidak ditemukan. Pastikan Nomor HP (contoh: 081234567890), Nomor Nota (contoh: LK-261221-0001), atau tautan tracking dari struk/WhatsApp sudah benar.'
            );
          }
          return;
        }

        setSnapshot(snap);
        setSelectedOrderId(snap.orderId || snap.invoiceNumber);
        setActiveQuery(cleanQuery);
        setActiveToken(isValidTrackingToken(snap.token) ? snap.token : '');
        applyRatingState(snap, existingRating);
        setLookupError(null);
        setInlinePhoneError(null);

        if (snap.phoneKey) {
          try {
            const linkedHistory = await getPublicTrackingByPhone(snap.phoneKey);
            if (linkedHistory) {
              const knownRating = existingRating?.rating ?? snap.rating ?? 0;
              const knownFeedback = existingRating?.feedback ?? snap.feedback ?? '';
              const hydrated = await hydrateRecordRatings(
                linkedHistory,
                knownRating >= 1
                  ? {
                      orderId: snap.orderId,
                      invoiceNumber: snap.invoiceNumber,
                      token: snap.token,
                      rating: knownRating,
                      feedback: knownFeedback,
                    }
                  : undefined
              );
              setPhoneRecord(hydrated);
            } else {
              setPhoneRecord(null);
            }
          } catch {
            setPhoneRecord(null);
          }
        } else {
          setPhoneRecord(null);
        }
      } catch {
        if (!silent) {
          setLookupError('Gagal memuat status pesanan. Periksa koneksi internet Anda dan coba lagi.');
        }
      } finally {
        if (!silent) setIsLoading(false);
      }
    },
    [applyRatingState, hydrateRecordRatings, selectedOrderId]
  );

  // Auto-load from ?t=TOKEN, ?phone=NO_HP, ?invoice=NO_NOTA, or ?nota=NO_NOTA on mount
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const paramValue = extractQueryFromSearchParams(new URLSearchParams(window.location.search));
    if (paramValue) {
      setQueryInput(paramValue);
      fetchSnapshot(paramValue);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleLookupSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = queryInput.trim();
    if (!cleaned) return;

    // Support pasting full URL containing ?t=, ?phone=, ?invoice=, or ?nota= as well as raw phone/invoice/token
    let extracted = cleaned;
    try {
      if (cleaned.startsWith('http://') || cleaned.startsWith('https://')) {
        const parsed = new URL(cleaned);
        extracted = extractQueryFromSearchParams(parsed.searchParams) || cleaned;
      }
    } catch {
      // treat as raw input
    }

    setQueryInput(extracted);
    fetchSnapshot(extracted);
  };

  const handleSubmitRating = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeToken || !snapshot) return;
    if (ratingDraft < 1 || ratingDraft > 5) {
      setLookupError('Harap pilih bintang penilaian (1–5) terlebih dahulu.');
      return;
    }

    setIsSubmittingRating(true);
    setLookupError(null);
    try {
      const saved = await submitPublicTrackingRating(activeToken, ratingDraft, feedbackDraft);
      setSubmittedRating(saved.rating);
      setSubmittedFeedback(saved.feedback);
      setSnapshot((prev) => (prev ? { ...prev, rating: saved.rating, feedback: saved.feedback } : prev));
      setPhoneRecord((prev) => {
        if (!prev) return prev;
        return {
          ...prev,
          orders: prev.orders.map((o) =>
            (snapshot.orderId && o.orderId === snapshot.orderId) ||
            (snapshot.invoiceNumber && o.invoiceNumber === snapshot.invoiceNumber) ||
            (activeToken && o.token === activeToken)
              ? { ...o, rating: saved.rating, feedback: saved.feedback }
              : o
          ),
        };
      });
      showToast('Terima kasih! Ulasan Anda telah tersimpan.');
    } catch (err: any) {
      setLookupError(err?.message || 'Ulasan sudah pernah dikirim atau gagal disimpan.');
    } finally {
      setIsSubmittingRating(false);
    }
  };

  const handleInlinePhoneSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = inlinePhoneInput.trim();
    if (!looksLikePhoneNumber(cleaned)) {
      setInlinePhoneError('Masukkan nomor HP yang valid (contoh: 081234567890).');
      return;
    }

    setInlinePhoneLoading(true);
    setInlinePhoneError(null);
    try {
      const record = await getPublicTrackingByPhone(cleaned);
      if (!record) {
        setInlinePhoneError('Riwayat untuk nomor HP tersebut belum ditemukan. Pastikan sesuai dengan nomor di kasir.');
        return;
      }
      const hydrated = await hydrateRecordRatings(
        record,
        snapshot && submittedRating >= 1
          ? {
              orderId: snapshot.orderId,
              invoiceNumber: snapshot.invoiceNumber,
              token: snapshot.token,
              rating: submittedRating,
              feedback: submittedFeedback,
            }
          : undefined
      );
      setPhoneRecord(hydrated);
      setInlinePhoneInput('');
      showToast('Riwayat transaksi & poin berhasil ditampilkan!');
    } catch {
      setInlinePhoneError('Gagal memuat riwayat. Periksa koneksi internet Anda.');
    } finally {
      setInlinePhoneLoading(false);
    }
  };

  const outletPhoneForWa = (() => {
    const localSettings = LaughDryDatabase.getSettings();
    const rawPhone = snapshot?.outletPhone || phoneRecord?.outletPhone || localSettings.branchPhone || '';
    const digits = rawPhone.replace(/\D/g, '');
    if (!digits) return '';
    return digits.startsWith('0') ? `62${digits.slice(1)}` : digits;
  })();

  const loyaltyPoints = (() => {
    if (phoneRecord && typeof phoneRecord.loyaltyPoints === 'number') {
      return Math.max(0, Math.floor(phoneRecord.loyaltyPoints));
    }
    if (snapshot && typeof snapshot.loyaltyPoints === 'number') {
      return Math.max(0, Math.floor(snapshot.loyaltyPoints));
    }
    return null;
  })();

  const loyaltyTarget = (() => {
    const raw =
      phoneRecord?.loyaltyStampsPerFreeWash ||
      snapshot?.loyaltyStampsPerFreeWash ||
      LaughDryDatabase.getSettings().loyaltyStampsPerFreeWash ||
      10;
    return raw >= 1 && raw <= 100 ? raw : 10;
  })();

  const freeWashCount = loyaltyPoints !== null ? Math.floor(loyaltyPoints / loyaltyTarget) : 0;
  const currentCycleStamps = loyaltyPoints !== null ? loyaltyPoints % loyaltyTarget : 0;
  const stampProgressPct = loyaltyTarget > 0 ? Math.min(100, (currentCycleStamps / loyaltyTarget) * 100) : 0;

  const displayProfile = snapshot || phoneRecord;

  const customerReviews = (() => {
    const items: Array<{
      id: string;
      invoiceNumber: string;
      dateLabel: string;
      rating: number;
      feedback: string;
    }> = [];
    const seen = new Set<string>();

    if (phoneRecord && phoneRecord.orders.length > 0) {
      phoneRecord.orders.forEach((o) => {
        if (typeof o.rating === 'number' && o.rating >= 1) {
          const key = o.invoiceNumber || o.orderId;
          seen.add(key);
          items.push({
            id: key,
            invoiceNumber: o.invoiceNumber,
            dateLabel: o.createdAt
              ? new Date(o.createdAt).toLocaleDateString('id-ID', {
                  day: '2-digit',
                  month: 'short',
                  year: 'numeric',
                })
              : '-',
            rating: o.rating,
            feedback: o.feedback || '',
          });
        }
      });
    }

    if (snapshot && submittedRating >= 1) {
      const key = snapshot.invoiceNumber || snapshot.orderId;
      if (!seen.has(key)) {
        items.unshift({
          id: key,
          invoiceNumber: snapshot.invoiceNumber,
          dateLabel: snapshot.createdAt
            ? new Date(snapshot.createdAt).toLocaleDateString('id-ID', {
                day: '2-digit',
                month: 'short',
                year: 'numeric',
              })
            : '-',
          rating: submittedRating,
          feedback: submittedFeedback || '',
        });
      }
    }

    return items;
  })();

  const averageReviewRating =
    customerReviews.length > 0
      ? (customerReviews.reduce((sum, r) => sum + r.rating, 0) / customerReviews.length).toFixed(1)
      : null;

  const handleRequestLinkViaWhatsApp = (e: React.FormEvent) => {
    e.preventDefault();
    if (!outletPhoneForWa) {
      showToast('Nomor WhatsApp outlet belum dikonfigurasi. Hubungi gerai terdekat.');
      return;
    }
    const msg = [
      'Halo Admin Laundry, saya ingin meminta tautan tracking cucian saya:',
      waRequestInvoice.trim() ? `- No. Nota: ${waRequestInvoice.trim()}` : '',
      waRequestPhone.trim() ? `- No. HP Terdaftar: ${waRequestPhone.trim()}` : '',
      'Terima kasih!',
    ]
      .filter(Boolean)
      .join('\n');

    const waUrl = `https://wa.me/${outletPhoneForWa}?text=${encodeURIComponent(msg)}`;
    window.location.href = waUrl;
  };

  const workflowSteps = [
    OrderStatus.ANTRI,
    OrderStatus.DICUCI,
    OrderStatus.DISETRIKA_DILIPAT,
    OrderStatus.DIKEMAS,
    OrderStatus.SIAP_DIAMBIL,
  ];

  const isHandedUnpaid =
    snapshot?.status === OrderStatus.DISERAHKAN_BELUM_LUNAS ||
    (Boolean(snapshot?.itemHandedOver) && snapshot?.paymentStatus !== 'Lunas');

  const currentIdx = (() => {
    if (!snapshot) return 0;
    if (isHandedUnpaid) return workflowSteps.length - 1;
    if (snapshot.status === OrderStatus.SELESAI) return workflowSteps.length - 1;
    const idx = workflowSteps.indexOf(snapshot.status as OrderStatus);
    return idx >= 0 ? idx : 0;
  })();

  const isCanceledOrDeleted =
    snapshot?.status === OrderStatus.DIBATALKAN || snapshot?.status === OrderStatus.DIHAPUS;

  return (
    <div className="space-y-6" id="customer-tracking-root">
      {/* Toast Alert */}
      {toastMessage && (
        <div className="fixed top-5 right-5 z-50 flex items-center gap-2 bg-[#0F172A] border border-slate-800 text-[#38BDF8] px-4 py-3 rounded-xl shadow-2xl">
          <CheckCircle className="w-5 h-5 text-[#38BDF8]" />
          <span className="text-xs font-semibold text-white">{toastMessage}</span>
        </div>
      )}

      {/* Direct Tracking Lookup Bar */}
      <div className="bg-white p-5 rounded-2xl border border-slate-200 shadow-sm space-y-4">
        <div className="flex items-center justify-between flex-wrap gap-2">
          <div className="flex items-center gap-2 text-xs font-extrabold text-slate-800">
            <ShieldCheck className="w-4 h-4 text-emerald-600" />
            <span>Cek Status Cucian Anda</span>
          </div>
          {activeQuery && (
            <button
              type="button"
              onClick={() => fetchSnapshot(activeQuery)}
              disabled={isLoading}
              className="flex items-center gap-1.5 text-[11px] font-bold text-sky-700 bg-sky-50 hover:bg-sky-100 px-3 py-1.5 rounded-lg border border-sky-200 transition cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isLoading ? 'animate-spin' : ''}`} />
              Muat Ulang Status
            </button>
          )}
        </div>

        <form onSubmit={handleLookupSubmit} className="flex flex-col md:flex-row gap-2 max-w-2xl">
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-3.5" />
            <input
              type="text"
              required
              placeholder="Masukkan No. HP (08...), Nomor Nota (LK-...), atau link tracking..."
              value={queryInput}
              onChange={(e) => setQueryInput(e.target.value)}
              className="w-full bg-slate-50 border border-slate-200 pl-10 pr-4 py-2.5 rounded-xl text-xs focus:bg-white focus:outline-none focus:border-[#38BDF8] focus:ring-1 focus:ring-[#38BDF8] font-mono font-semibold"
              id="customer-tracking-token-input"
              disabled={isLoading}
            />
          </div>
          <button
            type="submit"
            disabled={isLoading}
            className="px-5 py-2.5 bg-slate-900 hover:bg-slate-800 disabled:opacity-60 text-white font-bold rounded-xl text-xs transition flex items-center justify-center gap-1.5 shadow-sm cursor-pointer shrink-0"
            id="btn-trigger-tracking-lookup"
          >
            {isLoading ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                Memuat...
              </>
            ) : (
              <>
                Cek Cucian & Poin <ArrowRight className="w-4 h-4" />
              </>
            )}
          </button>
        </form>

        {lookupError && !isLoading && (
          <div className="p-3 bg-rose-50 border border-rose-200 rounded-xl text-xs text-rose-700 font-semibold">
            {lookupError}
          </div>
        )}
      </div>

      {/* Main Public Snapshot Display (No Raw Phone/Address/Deposit PII) */}
      {displayProfile ? (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 animate-fadeIn">
          {/* Left: Outlet, Minimal Customer Card & Loyalty Points Card */}
          <div className="lg:col-span-4 space-y-4">
            <div className="bg-white p-5 rounded-2xl border border-slate-200 shadow-sm space-y-4">
              <div className="flex items-center gap-3">
                <div className="w-12 h-12 rounded-xl overflow-hidden bg-slate-900 border border-slate-200 shrink-0 p-1">
                  <CloudImage
                    src={displayProfile.logoUrl || logoImg}
                    fallbackSrc={logoImg}
                    alt={displayProfile.outletName}
                    className="w-full h-full object-contain rounded-lg"
                  />
                </div>
                <div>
                  <span className="text-[10px] text-slate-400 font-bold uppercase tracking-wider block">
                    Gerai Laundry
                  </span>
                  <h3 className="font-black text-sm text-slate-900">{displayProfile.outletName}</h3>
                  <div className="text-[11px] text-slate-500 font-semibold flex items-center gap-1">
                    <Store className="w-3 h-3 text-sky-500" />
                    <span>{displayProfile.branchName}</span>
                  </div>
                </div>
              </div>

              {displayProfile.branchAddress && (
                <div className="text-[11px] text-slate-500 flex items-start gap-1.5 bg-slate-50 p-2.5 rounded-xl border border-slate-100">
                  <MapPin className="w-3.5 h-3.5 text-slate-400 shrink-0 mt-0.5" />
                  <span>{displayProfile.branchAddress}</span>
                </div>
              )}

              <div className="pt-2 border-t border-slate-100 space-y-1">
                <span className="text-[10px] text-slate-400 font-bold uppercase tracking-wider block">
                  Pesanan Atas Nama
                </span>
                <div className="text-base font-black text-slate-800">{displayProfile.customerFirstName}</div>
                <span className="inline-block text-[10px] bg-emerald-50 text-emerald-700 font-bold px-2 py-0.5 rounded-lg border border-emerald-200">
                  Privasi Terlindungi (Hanya Nama Depan)
                </span>
              </div>
            </div>

            {/* Loyalty Points & Stamp Card */}
            {loyaltyPoints !== null && (
              <div
                className="bg-gradient-to-br from-slate-900 via-slate-800 to-sky-950 text-white p-5 rounded-2xl border border-slate-700/80 shadow-md space-y-4"
                id="customer-loyalty-points-card"
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <span className="text-[10px] uppercase tracking-wider font-bold text-sky-300 flex items-center gap-1">
                      <Award className="w-3.5 h-3.5" />
                      Poin & Stamp Loyalitas
                    </span>
                    <div className="mt-1 flex items-baseline gap-1.5">
                      <span className="text-3xl font-black text-white tabular-nums">{loyaltyPoints}</span>
                      <span className="text-xs font-semibold text-slate-300">Poin Terkumpul</span>
                    </div>
                  </div>
                  <div className="w-10 h-10 rounded-xl bg-sky-500/20 border border-sky-400/30 flex items-center justify-center shrink-0">
                    <Gift className="w-5 h-5 text-sky-300" />
                  </div>
                </div>

                {/* Progress toward next free wash */}
                <div className="space-y-2">
                  <div className="flex items-center justify-between text-[11px] font-semibold">
                    <span className="text-slate-300">Progres Cuci Gratis</span>
                    <span className="text-sky-300 font-mono">
                      {currentCycleStamps}/{loyaltyTarget} stamp
                    </span>
                  </div>
                  <div className="w-full h-2 bg-slate-700/80 rounded-full overflow-hidden">
                    <div
                      className="h-full bg-gradient-to-r from-sky-400 to-emerald-400 rounded-full transition-all duration-500"
                      style={{ width: `${stampProgressPct}%` }}
                    />
                  </div>
                  {loyaltyTarget <= 15 && (
                    <div className="flex flex-wrap gap-1.5 pt-1">
                      {Array.from({ length: loyaltyTarget }).map((_, idx) => {
                        const filled = idx < currentCycleStamps;
                        return (
                          <div
                            key={idx}
                            className={`w-6 h-6 rounded-full flex items-center justify-center text-[10px] font-black border transition ${
                              filled
                                ? 'bg-sky-400 text-slate-950 border-sky-300 shadow-sm'
                                : 'bg-slate-800/70 text-slate-500 border-slate-600'
                            }`}
                          >
                            {filled ? '✓' : idx + 1}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>

                {freeWashCount > 0 ? (
                  <div className="bg-emerald-500/20 border border-emerald-400/40 rounded-xl px-3 py-2 text-[11px] font-bold text-emerald-200 flex items-center gap-2">
                    <Gift className="w-4 h-4 shrink-0 text-emerald-300" />
                    <span>
                      Selamat! Anda punya <strong>{freeWashCount}x</strong> voucher Cuci Gratis yang siap ditukarkan di kasir.
                    </span>
                  </div>
                ) : (
                  <p className="text-[11px] text-slate-300 leading-relaxed">
                    Kumpulkan <strong className="text-white">{Math.max(1, loyaltyTarget - currentCycleStamps)}</strong> poin lagi untuk mendapatkan 1x Cuci Gratis.
                  </p>
                )}
              </div>
            )}

            {/* Inline fallback when an older tracking link hasn't been synced with phoneKey yet */}
            {snapshot && !phoneRecord && (
              <div
                className="bg-sky-50/70 p-4 rounded-2xl border border-sky-200 shadow-sm space-y-2.5"
                id="customer-inline-phone-fallback"
              >
                <div className="flex items-center gap-1.5 text-xs font-extrabold text-sky-900">
                  <History className="w-4 h-4 text-sky-600 shrink-0" />
                  <span>Lihat Riwayat Transaksi & Poin</span>
                </div>
                <p className="text-[11px] text-sky-800/80 leading-relaxed">
                  Link nota ini belum terhubung otomatis ke riwayat Anda. Masukkan nomor HP terdaftar di kasir untuk menampilkan seluruh riwayat, ulasan, dan poin.
                </p>
                <form onSubmit={handleInlinePhoneSubmit} className="space-y-2">
                  <div className="relative">
                    <Phone className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-2.5" />
                    <input
                      type="tel"
                      required
                      placeholder="Contoh: 081234567890"
                      value={inlinePhoneInput}
                      onChange={(e) => setInlinePhoneInput(e.target.value)}
                      className="w-full bg-white border border-sky-200 pl-8 pr-3 py-2 rounded-xl text-xs font-mono focus:outline-none focus:border-sky-500"
                      disabled={inlinePhoneLoading}
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={inlinePhoneLoading}
                    className="w-full py-2 bg-sky-700 hover:bg-sky-800 disabled:opacity-60 text-white font-bold rounded-xl text-[11px] transition flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    {inlinePhoneLoading ? (
                      <>
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        Memuat Riwayat...
                      </>
                    ) : (
                      <>
                        Tampilkan Riwayat & Poin <ArrowRight className="w-3.5 h-3.5" />
                      </>
                    )}
                  </button>
                </form>
                {inlinePhoneError && (
                  <p className="text-[11px] text-rose-700 font-semibold">{inlinePhoneError}</p>
                )}
              </div>
            )}
          </div>

          {/* Right: Timeline, Items Summary, One-time Rating & Transaction History */}
          <div className="lg:col-span-8 space-y-5">
            {snapshot ? (
            <div className="bg-white p-5 rounded-2xl border border-slate-200 shadow-sm space-y-5">
              <div className="flex flex-col md:flex-row md:items-center justify-between gap-2 border-b border-slate-100 pb-3">
                <div>
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="text-sky-400 font-extrabold bg-slate-900 rounded-xl px-3 py-1 text-xs">
                      {snapshot.invoiceNumber}
                    </span>
                    <span
                      className={`text-[11px] font-black px-2.5 py-0.5 rounded-xl border ${
                        isCanceledOrDeleted
                          ? 'bg-rose-50 text-rose-700 border-rose-200'
                          : snapshot.status === OrderStatus.SELESAI
                          ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                          : 'bg-sky-50 text-sky-700 border-sky-200'
                      }`}
                    >
                      {snapshot.status}
                    </span>
                    {isHandedUnpaid && (
                      <span className="bg-orange-600 text-white text-[10px] font-black px-2.5 py-0.5 rounded-xl">
                        Barang Diserahkan • Menunggu Pelunasan
                      </span>
                    )}
                  </div>
                  <div className="text-[11px] text-slate-500 font-mono mt-1.5 flex items-center gap-1.5">
                    <Timer className="w-3.5 h-3.5 text-sky-500" />
                    <span>Estimasi Selesai: {new Date(snapshot.estimatedCompletion).toLocaleString('id-ID')}</span>
                  </div>
                </div>

                <div className="text-left md:text-right">
                  <div className="font-black text-slate-900 text-sm">
                    Total: Rp {Number(snapshot.totalAmount || 0).toLocaleString('id-ID')}
                  </div>
                  <div
                    className={`text-[11px] font-bold ${
                      snapshot.paymentStatus === 'Lunas' ? 'text-emerald-600' : 'text-amber-600'
                    }`}
                  >
                    Status Bayar: {snapshot.paymentStatus}
                    {snapshot.paymentStatus === 'Lunas' || snapshot.paymentStatus === 'Bayar DP'
                      ? ` (${snapshot.paymentMethod})`
                      : ''}
                  </div>
                </div>
              </div>

              {/* Progress Steps */}
              {!isCanceledOrDeleted && (
                <div className="relative pt-3 pb-2 text-[10.5px]">
                  <div className="absolute top-[23px] left-4 right-4 h-1 bg-slate-200 rounded pointer-events-none" />
                  <div
                    className="absolute top-[23px] left-4 h-1 bg-sky-500 transition-all duration-500 rounded pointer-events-none"
                    style={{ width: `${(Math.max(0, currentIdx) / (workflowSteps.length - 1)) * 96}%` }}
                  />
                  <div className="flex justify-between relative z-10 text-center font-sans">
                    {workflowSteps.map((step, i) => {
                      const isDone = i <= currentIdx;
                      const isCurrent = i === currentIdx && snapshot.status !== OrderStatus.SELESAI;
                      return (
                        <div key={step} className="flex flex-col items-center flex-1">
                          <div
                            className={`w-6 h-6 rounded-full flex items-center justify-center font-bold text-[10px] transition-all duration-300 ${
                              isCurrent
                                ? 'bg-[#1E293B] text-[#38BDF8] ring-4 ring-sky-100 scale-110 shadow-sm'
                                : isDone
                                ? 'bg-sky-500 text-slate-950 font-black shadow-sm'
                                : 'bg-white text-slate-400 border border-slate-200'
                            }`}
                          >
                            {isDone && !isCurrent ? '✓' : i + 1}
                          </div>
                          <span
                            className={`text-[9.5px] mt-2 block font-semibold leading-tight max-w-[68px] ${
                              isCurrent ? 'text-slate-900 font-extrabold' : isDone ? 'text-sky-600' : 'text-slate-400'
                            }`}
                          >
                            {step}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Compact Items Summary */}
              <div className="p-3.5 bg-slate-50 rounded-xl border border-slate-200 text-xs space-y-2">
                <div className="font-bold text-slate-700">Ringkasan Layanan</div>
                <div className="font-mono text-[11px] text-slate-600">
                  {snapshot.itemsSummary && snapshot.itemsSummary.length > 0
                    ? snapshot.itemsSummary.map((it) => `${it.serviceName} (${it.quantity})`).join(', ')
                    : 'Layanan Laundry'}
                </div>
                {snapshot.perfume && (
                  <div className="text-[11px] text-slate-600 pt-1 border-t border-slate-200/70">
                    Pilihan Aroma:{' '}
                    <span className="font-bold text-sky-700 bg-sky-50 px-2 py-0.5 rounded-lg border border-sky-200">
                      {snapshot.perfume}
                    </span>
                  </div>
                )}
              </div>

              {/* One-Time Rating Module */}
              {!isCanceledOrDeleted && (
                <div className="p-4 bg-slate-50 rounded-xl border border-slate-200 space-y-3">
                  {submittedRating > 0 ? (
                    <div className="space-y-1.5">
                      <div className="flex items-center gap-2 text-xs font-bold text-slate-800">
                        <span>Penilaian Anda Telah Tercatat:</span>
                        <div className="flex gap-0.5 text-amber-500">
                          {[1, 2, 3, 4, 5].map((star) => (
                            <Star
                              key={star}
                              className={`w-4 h-4 ${star <= submittedRating ? 'fill-current' : 'text-slate-300'}`}
                            />
                          ))}
                        </div>
                      </div>
                      {submittedFeedback && (
                        <p className="text-xs text-slate-600 italic">&quot;{submittedFeedback}&quot;</p>
                      )}
                    </div>
                  ) : (
                    <form onSubmit={handleSubmitRating} className="space-y-3">
                      <div className="font-bold text-xs text-slate-800">
                        Berikan Nilai Layanan Kami (1x Pengisian)
                      </div>
                      <div className="flex items-center gap-2">
                        <div className="flex gap-1">
                          {[1, 2, 3, 4, 5].map((star) => (
                            <button
                              key={star}
                              type="button"
                              onClick={() => setRatingDraft(star)}
                              className="text-amber-500 p-0.5 hover:scale-110 transition cursor-pointer"
                            >
                              <Star
                                className={`w-6 h-6 ${star <= ratingDraft ? 'fill-current' : 'text-slate-300'}`}
                              />
                            </button>
                          ))}
                        </div>
                        <span className="text-[11px] font-bold text-slate-500">({ratingDraft}/5 bintang)</span>
                      </div>
                      <textarea
                        rows={2}
                        maxLength={300}
                        placeholder="Tulis ulasan singkat Anda (maksimal 300 karakter)..."
                        value={feedbackDraft}
                        onChange={(e) => setFeedbackDraft(e.target.value)}
                        className="w-full bg-white border border-slate-200 p-2.5 rounded-xl text-xs focus:outline-none focus:border-sky-500"
                      />
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[10px] text-slate-400 font-mono">
                          {feedbackDraft.length}/300 karakter
                        </span>
                        <button
                          type="submit"
                          disabled={isSubmittingRating || ratingDraft < 1}
                          className="px-4 py-2 bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white font-bold rounded-xl text-xs transition cursor-pointer"
                        >
                          {isSubmittingRating ? 'Mengirim...' : 'Kirim Ulasan'}
                        </button>
                      </div>
                    </form>
                  )}
                </div>
              )}
            </div>
            ) : (
              <div className="bg-white p-6 rounded-2xl border border-slate-200 shadow-sm text-center space-y-2">
                <History className="w-8 h-8 text-slate-300 mx-auto" />
                <div className="text-sm font-bold text-slate-700">Belum Ada Riwayat Transaksi</div>
                <p className="text-xs text-slate-500">
                  Akun Anda sudah terdaftar dengan poin di samping, namun belum ada transaksi cucian yang tercatat untuk nomor HP ini.
                </p>
              </div>
            )}

            {/* Transaction History List by Phone Number */}
            {phoneRecord && phoneRecord.orders.length > 0 && (
              <div
                className="bg-white p-5 rounded-2xl border border-slate-200 shadow-sm space-y-4"
                id="customer-transaction-history-card"
              >
                <div className="flex items-center justify-between flex-wrap gap-2 border-b border-slate-100 pb-3">
                  <div className="flex items-center gap-2 text-xs font-extrabold text-slate-800">
                    <History className="w-4 h-4 text-sky-600" />
                    <span>Riwayat Transaksi Anda</span>
                  </div>
                  <span className="text-[11px] font-bold text-slate-500 bg-slate-100 px-2.5 py-0.5 rounded-lg">
                    {phoneRecord.orders.length} Transaksi
                  </span>
                </div>

                <div className="space-y-2.5 max-h-[420px] overflow-y-auto pr-1">
                  {phoneRecord.orders.map((order) => {
                    const rowKey = order.orderId || order.invoiceNumber;
                    const isSelected =
                      selectedOrderId === rowKey ||
                      (Boolean(snapshot?.invoiceNumber) && snapshot?.invoiceNumber === order.invoiceNumber);
                    const isOrderCanceled =
                      order.status === OrderStatus.DIBATALKAN || order.status === OrderStatus.DIHAPUS;
                    const serviceLine =
                      order.itemsSummary && order.itemsSummary.length > 0
                        ? order.itemsSummary.map((it) => `${it.serviceName} (${it.quantity})`).join(', ')
                        : 'Layanan Laundry';
                    const dateLabel = order.createdAt
                      ? new Date(order.createdAt).toLocaleDateString('id-ID', {
                          day: '2-digit',
                          month: 'short',
                          year: 'numeric',
                        })
                      : '-';

                    return (
                      <button
                        key={rowKey}
                        type="button"
                        onClick={() => handleSelectHistoryOrder(order)}
                        className={`w-full text-left p-3.5 rounded-xl border transition cursor-pointer ${
                          isSelected
                            ? 'bg-sky-50/70 border-sky-400 ring-1 ring-sky-200 shadow-sm'
                            : 'bg-slate-50/70 border-slate-200 hover:bg-white hover:border-slate-300'
                        }`}
                      >
                        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                          <div className="min-w-0 space-y-1">
                            <div className="flex items-center gap-2 flex-wrap">
                              <span className="font-mono text-xs font-extrabold text-slate-900">
                                {order.invoiceNumber}
                              </span>
                              <span className="text-[10px] font-semibold text-slate-400">{dateLabel}</span>
                              {isSelected && (
                                <span className="text-[9.5px] font-bold bg-sky-600 text-white px-2 py-0.5 rounded-md">
                                  Sedang Dilihat
                                </span>
                              )}
                            </div>
                            <div className="text-[11px] text-slate-600 truncate">{serviceLine}</div>
                            {typeof order.rating === 'number' && order.rating >= 1 && (
                              <div className="flex items-center gap-1.5 flex-wrap pt-0.5">
                                <span className="inline-flex items-center gap-0.5 text-[10px] font-bold text-amber-700 bg-amber-50 border border-amber-200 px-1.5 py-0.5 rounded-md">
                                  <Star className="w-2.5 h-2.5 fill-amber-500 text-amber-500" />
                                  {order.rating}/5
                                </span>
                                {order.feedback && (
                                  <span className="text-[10.5px] text-slate-500 italic truncate max-w-[260px]">
                                    &quot;{order.feedback}&quot;
                                  </span>
                                )}
                              </div>
                            )}
                          </div>

                          <div className="flex sm:flex-col items-center sm:items-end justify-between gap-1 shrink-0">
                            <span className="text-xs font-black text-slate-900 tabular-nums">
                              Rp {Number(order.totalAmount || 0).toLocaleString('id-ID')}
                            </span>
                            <div className="flex items-center gap-1.5 flex-wrap justify-end">
                              <span
                                className={`text-[10px] font-bold px-2 py-0.5 rounded-md border ${
                                  isOrderCanceled
                                    ? 'bg-rose-50 text-rose-700 border-rose-200'
                                    : order.status === OrderStatus.SELESAI
                                    ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                    : 'bg-sky-50 text-sky-700 border-sky-200'
                                }`}
                              >
                                {order.status}
                              </span>
                              <span
                                className={`text-[10px] font-bold px-2 py-0.5 rounded-md border ${
                                  order.paymentStatus === 'Lunas'
                                    ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                    : 'bg-amber-50 text-amber-700 border-amber-200'
                                }`}
                              >
                                {order.paymentStatus}
                              </span>
                            </div>
                          </div>
                        </div>
                      </button>
                    );
                  })}
                </div>
                <p className="text-[10.5px] text-slate-400">
                  Klik salah satu transaksi di atas untuk melihat progres cucian lengkap atau memberikan penilaian layanan.
                </p>
              </div>
            )}

            {/* Customer Reviews History Card */}
            {customerReviews.length > 0 && (
              <div
                className="bg-white p-5 rounded-2xl border border-slate-200 shadow-sm space-y-4"
                id="customer-reviews-history-card"
              >
                <div className="flex items-center justify-between flex-wrap gap-2 border-b border-slate-100 pb-3">
                  <div className="flex items-center gap-2 text-xs font-extrabold text-slate-800">
                    <Star className="w-4 h-4 text-amber-500 fill-amber-500" />
                    <span>Ulasan Anda</span>
                  </div>
                  <div className="flex items-center gap-2">
                    {averageReviewRating && (
                      <span className="text-[11px] font-bold text-amber-700 bg-amber-50 border border-amber-200 px-2.5 py-0.5 rounded-lg">
                        Rata-rata {averageReviewRating}/5
                      </span>
                    )}
                    <span className="text-[11px] font-bold text-slate-500 bg-slate-100 px-2.5 py-0.5 rounded-lg">
                      {customerReviews.length} Ulasan
                    </span>
                  </div>
                </div>

                <div className="space-y-2.5 max-h-[300px] overflow-y-auto pr-1">
                  {customerReviews.map((rev) => (
                    <div
                      key={rev.id}
                      className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 space-y-1.5"
                    >
                      <div className="flex items-center justify-between gap-2 flex-wrap">
                        <div className="flex items-center gap-2">
                          <span className="font-mono text-[11px] font-extrabold text-slate-800">
                            {rev.invoiceNumber}
                          </span>
                          <span className="text-[10px] font-semibold text-slate-400">{rev.dateLabel}</span>
                        </div>
                        <div className="flex items-center gap-0.5 text-amber-500">
                          {[1, 2, 3, 4, 5].map((star) => (
                            <Star
                              key={star}
                              className={`w-3.5 h-3.5 ${star <= rev.rating ? 'fill-current' : 'text-slate-300'}`}
                            />
                          ))}
                        </div>
                      </div>
                      {rev.feedback ? (
                        <p className="text-xs text-slate-600 italic">&quot;{rev.feedback}&quot;</p>
                      ) : (
                        <p className="text-[11px] text-slate-400">Tanpa komentar tertulis.</p>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      ) : (
        /* Friendly guidance card — zero login or admin approval required */
        <div className="bg-white p-6 rounded-2xl border border-slate-200 shadow-sm space-y-4 max-w-2xl">
          <div className="flex items-center gap-2 text-xs font-extrabold text-slate-800">
            <Search className="w-4 h-4 text-sky-600" />
            <span>Cara Cek Status Cucian, Riwayat & Poin</span>
          </div>
          <p className="text-xs text-slate-500 leading-relaxed">
            Masukkan <strong>Nomor HP</strong> yang terdaftar di kasir (contoh:{' '}
            <code className="font-mono text-slate-700">081234567890</code>) untuk melihat seluruh{' '}
            <strong>riwayat transaksi & jumlah poin loyalitas</strong> Anda, atau masukkan{' '}
            <strong>Nomor Nota</strong> dari struk (contoh:{' '}
            <code className="font-mono text-slate-700">LK-261221-0001</code>). Tidak perlu login atau persetujuan admin.
          </p>
          {outletPhoneForWa && (
            <details className="pt-2 border-t border-slate-100">
              <summary className="text-[11px] font-bold text-emerald-700 cursor-pointer hover:underline">
                Lupa Nomor Nota? Hubungi WhatsApp Outlet
              </summary>
              <form onSubmit={handleRequestLinkViaWhatsApp} className="grid grid-cols-1 md:grid-cols-2 gap-3 mt-3">
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-3" />
                  <input
                    type="text"
                    placeholder="Nomor Nota (jika ingat)"
                    value={waRequestInvoice}
                    onChange={(e) => setWaRequestInvoice(e.target.value)}
                    className="w-full bg-slate-50 border border-slate-200 pl-9 pr-3 py-2 rounded-xl text-xs font-mono"
                  />
                </div>
                <div className="relative">
                  <Phone className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-3" />
                  <input
                    type="text"
                    placeholder="Nomor HP Terdaftar"
                    value={waRequestPhone}
                    onChange={(e) => setWaRequestPhone(e.target.value)}
                    className="w-full bg-slate-50 border border-slate-200 pl-9 pr-3 py-2 rounded-xl text-xs font-mono"
                  />
                </div>
                <div className="md:col-span-2">
                  <button
                    type="submit"
                    className="px-4 py-2 bg-emerald-600 hover:bg-emerald-700 text-white font-bold rounded-xl text-xs transition flex items-center gap-2 cursor-pointer"
                  >
                    <MessageSquare className="w-4 h-4" />
                    Tanya Status via WhatsApp Outlet
                  </button>
                </div>
              </form>
            </details>
          )}
        </div>
      )}
    </div>
  );
}
