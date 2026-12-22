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
} from 'lucide-react';
import { OrderStatus } from '../types';
import { LaughDryDatabase } from '../data/mockDatabase';
import {
  getPublicTrackingByInvoice,
  getPublicTrackingSnapshot,
  isValidTrackingToken,
  PublicTrackingSnapshot,
  submitPublicTrackingRating,
} from '../services/trackingService';
import CloudImage from './CloudImage';
import logoImg from '../assets/images/logo_laughdry_1781839107009.jpg';

export default function CustomerTracking() {
  const getInitialQuery = () => {
    if (typeof window === 'undefined') return '';
    const params = new URLSearchParams(window.location.search);
    return (
      params.get('t')?.trim() ||
      params.get('invoice')?.trim() ||
      params.get('nota')?.trim() ||
      ''
    );
  };

  const [queryInput, setQueryInput] = useState<string>(getInitialQuery);
  const [activeQuery, setActiveQuery] = useState<string>(getInitialQuery);
  const [activeToken, setActiveToken] = useState<string>(() => {
    if (typeof window === 'undefined') return '';
    return new URLSearchParams(window.location.search).get('t')?.trim() || '';
  });
  const [snapshot, setSnapshot] = useState<PublicTrackingSnapshot | null>(null);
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

  const showToast = (msg: string) => {
    setToastMessage(msg);
    setTimeout(() => setToastMessage(null), 3500);
  };

  const fetchSnapshot = useCallback(async (rawQuery: string, silent = false) => {
    const cleanQuery = (rawQuery || '').trim();
    if (!cleanQuery) return;

    if (!silent) {
      setIsLoading(true);
      setLookupError(null);
    }

    try {
      let result: { snapshot: PublicTrackingSnapshot | null; existingRating: { rating: number; feedback: string; createdAt: string } | null } = {
        snapshot: null,
        existingRating: null,
      };

      if (isValidTrackingToken(cleanQuery)) {
        result = await getPublicTrackingSnapshot(cleanQuery);
        if (!result.snapshot) {
          result = await getPublicTrackingByInvoice(cleanQuery);
        }
      } else {
        result = await getPublicTrackingByInvoice(cleanQuery);
      }

      const { snapshot: snap, existingRating } = result;
      if (!snap) {
        if (!silent) {
          setSnapshot(null);
          setActiveToken('');
          setLookupError(
            'Pesanan tidak ditemukan. Pastikan Nomor Nota (contoh: LK-261221-0001) atau tautan tracking dari struk/WhatsApp sudah benar.'
          );
        }
        return;
      }

      setSnapshot(snap);
      setActiveQuery(cleanQuery);
      setActiveToken(isValidTrackingToken(snap.token) ? snap.token : '');
      if (existingRating) {
        setSubmittedRating(existingRating.rating);
        setSubmittedFeedback(existingRating.feedback || '');
      } else if (typeof snap.rating === 'number' && snap.rating >= 1) {
        setSubmittedRating(snap.rating);
        setSubmittedFeedback(snap.feedback || '');
      } else {
        setSubmittedRating(0);
        setSubmittedFeedback('');
      }
      setLookupError(null);
    } catch {
      if (!silent) {
        setLookupError('Gagal memuat status pesanan. Periksa koneksi internet Anda dan coba lagi.');
      }
    } finally {
      if (!silent) setIsLoading(false);
    }
  }, []);

  // Auto-load from ?t=TOKEN, ?invoice=NO_NOTA, or ?nota=NO_NOTA on mount
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    const paramValue =
      params.get('t')?.trim() ||
      params.get('invoice')?.trim() ||
      params.get('nota')?.trim() ||
      '';
    if (paramValue) {
      setQueryInput(paramValue);
      fetchSnapshot(paramValue);
    }
  }, [fetchSnapshot]);

  const handleLookupSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = queryInput.trim();
    if (!cleaned) return;

    // Support pasting full URL containing ?t=, ?invoice=, or ?nota= as well as raw invoice/token
    let extracted = cleaned;
    try {
      if (cleaned.startsWith('http://') || cleaned.startsWith('https://')) {
        const parsed = new URL(cleaned);
        extracted =
          parsed.searchParams.get('t')?.trim() ||
          parsed.searchParams.get('invoice')?.trim() ||
          parsed.searchParams.get('nota')?.trim() ||
          cleaned;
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
      showToast('Terima kasih! Ulasan Anda telah tersimpan.');
    } catch (err: any) {
      setLookupError(err?.message || 'Ulasan sudah pernah dikirim atau gagal disimpan.');
    } finally {
      setIsSubmittingRating(false);
    }
  };

  const outletPhoneForWa = (() => {
    const localSettings = LaughDryDatabase.getSettings();
    const rawPhone = snapshot?.outletPhone || localSettings.branchPhone || '';
    const digits = rawPhone.replace(/\D/g, '');
    if (!digits) return '';
    return digits.startsWith('0') ? `62${digits.slice(1)}` : digits;
  })();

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
              placeholder="Masukkan Nomor Nota (misal: LK-261221-0001) atau tempel link tracking..."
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
            className="px-5 py-2.5 bg-slate-900 hover:bg-slate-800 disabled:opacity-60 text-white font-bold rounded-xl text-xs transition flex items-center justify-center gap-1.5 shadow-sm cursor-pointer"
            id="btn-trigger-tracking-lookup"
          >
            {isLoading ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                Memuat...
              </>
            ) : (
              <>
                Lacak Nota <ArrowRight className="w-4 h-4" />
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

      {/* Main Public Snapshot Display (No Phone/Address/Deposit PII) */}
      {snapshot ? (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 animate-fadeIn">
          {/* Left: Outlet & Minimal Customer Card */}
          <div className="lg:col-span-4 space-y-4">
            <div className="bg-white p-5 rounded-2xl border border-slate-200 shadow-sm space-y-4">
              <div className="flex items-center gap-3">
                <div className="w-12 h-12 rounded-xl overflow-hidden bg-slate-900 border border-slate-200 shrink-0 p-1">
                  <CloudImage
                    src={snapshot.logoUrl || logoImg}
                    fallbackSrc={logoImg}
                    alt={snapshot.outletName}
                    className="w-full h-full object-contain rounded-lg"
                  />
                </div>
                <div>
                  <span className="text-[10px] text-slate-400 font-bold uppercase tracking-wider block">
                    Gerai Laundry
                  </span>
                  <h3 className="font-black text-sm text-slate-900">{snapshot.outletName}</h3>
                  <div className="text-[11px] text-slate-500 font-semibold flex items-center gap-1">
                    <Store className="w-3 h-3 text-sky-500" />
                    <span>{snapshot.branchName}</span>
                  </div>
                </div>
              </div>

              {snapshot.branchAddress && (
                <div className="text-[11px] text-slate-500 flex items-start gap-1.5 bg-slate-50 p-2.5 rounded-xl border border-slate-100">
                  <MapPin className="w-3.5 h-3.5 text-slate-400 shrink-0 mt-0.5" />
                  <span>{snapshot.branchAddress}</span>
                </div>
              )}

              <div className="pt-2 border-t border-slate-100 space-y-1">
                <span className="text-[10px] text-slate-400 font-bold uppercase tracking-wider block">
                  Pesanan Atas Nama
                </span>
                <div className="text-base font-black text-slate-800">{snapshot.customerFirstName}</div>
                <span className="inline-block text-[10px] bg-emerald-50 text-emerald-700 font-bold px-2 py-0.5 rounded-lg border border-emerald-200">
                  Privasi Terlindungi (Hanya Nama Depan)
                </span>
              </div>
            </div>
          </div>

          {/* Right: Timeline, Items Summary, Payment Status & One-time Rating */}
          <div className="lg:col-span-8 space-y-5">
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
          </div>
        </div>
      ) : (
        /* Friendly guidance card — zero login or admin approval required */
        <div className="bg-white p-6 rounded-2xl border border-slate-200 shadow-sm space-y-4 max-w-2xl">
          <div className="flex items-center gap-2 text-xs font-extrabold text-slate-800">
            <Search className="w-4 h-4 text-sky-600" />
            <span>Cara Cek Status Cucian Anda</span>
          </div>
          <p className="text-xs text-slate-500 leading-relaxed">
            Masukkan <strong>Nomor Nota</strong> yang tertera pada struk cetak atau pesan WhatsApp Anda ke kolom
            pencarian di atas (contoh: <code className="font-mono text-slate-700">LK-261221-0001</code>), lalu klik{' '}
            <strong>Lacak Nota</strong>. Tidak perlu login atau persetujuan admin.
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
