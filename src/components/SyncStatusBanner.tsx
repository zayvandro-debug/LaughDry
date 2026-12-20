/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  CloudOff,
  RefreshCw,
  Wifi,
  ChevronDown,
  ChevronUp,
  Trash2,
} from 'lucide-react';
import {
  SyncMonitorService,
  SyncStatusSnapshot,
} from '../services/syncMonitorService';

interface SyncStatusBannerProps {
  onRetryConnection?: () => Promise<void> | void;
}

export default function SyncStatusBanner({ onRetryConnection }: SyncStatusBannerProps) {
  const [snap, setSnap] = useState<SyncStatusSnapshot>(() => SyncMonitorService.getSnapshot());
  const [expanded, setExpanded] = useState(false);
  const [retrying, setRetrying] = useState(false);

  useEffect(() => {
    return SyncMonitorService.subscribe(setSnap);
  }, []);

  const handleRetry = async () => {
    if (retrying || !onRetryConnection) return;
    setRetrying(true);
    try {
      await onRetryConnection();
    } finally {
      setRetrying(false);
    }
  };

  // Show banner whenever not in clean online_synced state, OR when user explicitly opened diagnostics
  const hasVisibleAlert =
    snap.isQuotaExceeded ||
    !snap.isOnline ||
    snap.fromCache ||
    snap.pendingQueueCount > 0 ||
    snap.hasPendingWrites ||
    snap.state === 'error';

  if (!hasVisibleAlert && !expanded) {
    return null;
  }

  let wrapperClass = 'bg-slate-900 text-white border-b border-slate-700';
  let icon = <Wifi className="w-4 h-4 text-emerald-400 shrink-0" />;
  let headline = 'Terhubung & Tersinkron';
  let subtext = '';

  if (snap.isQuotaExceeded) {
    wrapperClass = 'bg-rose-700 text-white border-b border-rose-800';
    icon = <AlertTriangle className="w-4 h-4 text-amber-200 shrink-0" />;
    headline = 'KUOTA HARIAN FIRESTORE HABIS (resource-exhausted)';
    subtext =
      'Jaringan Firestore sementara dihentikan agar tidak menambah beban. Data baru tetap aman di cache lokal perangkat.';
  } else if (!snap.isOnline) {
    wrapperClass = 'bg-amber-600 text-white border-b border-amber-700';
    icon = <CloudOff className="w-4 h-4 text-white shrink-0" />;
    headline = 'MODE OFFLINE (Cache Lokal Aktif)';
    subtext = 'Transaksi tersimpan di cache lokal Firestore dan otomatis dikirim saat online kembali.';
  } else if (snap.fromCache) {
    wrapperClass = 'bg-amber-500 text-slate-950 border-b border-amber-600';
    icon = <CloudOff className="w-4 h-4 text-slate-950 shrink-0" />;
    headline = 'Menampilkan Data Cache Lokal';
    subtext = 'Menunggu konfirmasi server Firestore untuk pembaruan terbaru.';
  } else if (snap.pendingQueueCount > 0 || snap.hasPendingWrites || snap.isSyncing) {
    wrapperClass = 'bg-sky-700 text-white border-b border-sky-800';
    icon = <RefreshCw className="w-4 h-4 text-sky-200 animate-spin shrink-0" />;
    headline = 'Menyinkronkan Perubahan...';
    subtext = `${snap.pendingQueueCount} antrean lokal${snap.hasPendingWrites ? ' + penulisan cache tertunda' : ''}.`;
  } else if (snap.state === 'error' && snap.lastError) {
    wrapperClass = 'bg-rose-600 text-white border-b border-rose-700';
    icon = <AlertTriangle className="w-4 h-4 text-amber-100 shrink-0" />;
    headline = 'Kendala Sinkronisasi Terdeteksi';
    subtext = snap.lastError.message;
  }

  return (
    <div className={`sticky top-0 z-[95] px-3 md:px-6 py-2 text-xs shadow-sm ${wrapperClass}`} role="status">
      <div className="max-w-7xl mx-auto flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0 flex-1">
          {icon}
          <div className="min-w-0">
            <span className="font-black tracking-wide uppercase text-[10.5px] md:text-[11px] block truncate">
              {headline}
            </span>
            {subtext && (
              <span className="text-[10.5px] opacity-90 block leading-snug">
                {subtext}
              </span>
            )}
          </div>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {onRetryConnection && (snap.isQuotaExceeded || snap.state === 'error' || snap.fromCache) && (
            <button
              type="button"
              onClick={handleRetry}
              disabled={retrying}
              className="px-2.5 py-1 rounded-lg bg-white/20 hover:bg-white/30 text-white font-bold text-[10px] flex items-center gap-1 cursor-pointer disabled:opacity-50"
            >
              <RefreshCw className={`w-3 h-3 ${retrying ? 'animate-spin' : ''}`} />
              <span>{retrying ? 'Menghubungkan...' : 'Coba Sambungkan Ulang'}</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => setExpanded((v) => !v)}
            className="px-2 py-1 rounded-lg bg-black/20 hover:bg-black/30 font-bold text-[10px] flex items-center gap-1 cursor-pointer"
          >
            <span>Log ({snap.recentEvents.length})</span>
            {expanded ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
          </button>
        </div>
      </div>

      {expanded && (
        <div className="max-w-7xl mx-auto mt-2 rounded-xl bg-slate-950/85 text-slate-100 p-3 border border-white/15 space-y-2">
          <div className="flex items-center justify-between gap-2 text-[10px]">
            <div className="flex flex-wrap gap-3 font-mono opacity-85">
              <span>Online: {snap.isOnline ? 'Ya' : 'Tidak'}</span>
              <span>Cache: {snap.fromCache ? 'Ya' : 'Tidak'}</span>
              <span>Antrean: {snap.pendingQueueCount}</span>
              {snap.lastSyncedAt && (
                <span>
                  Terakhir Sinkron:{' '}
                  {new Date(snap.lastSyncedAt).toLocaleTimeString('id-ID', {
                    hour: '2-digit',
                    minute: '2-digit',
                    second: '2-digit',
                  })}
                </span>
              )}
            </div>
            <button
              type="button"
              onClick={() => SyncMonitorService.clearErrors()}
              className="flex items-center gap-1 px-2 py-0.5 rounded bg-white/10 hover:bg-white/20 text-[10px] cursor-pointer"
            >
              <Trash2 className="w-3 h-3" />
              <span>Bersihkan Log</span>
            </button>
          </div>
          {snap.isQuotaExceeded && (
            <p className="text-[10.5px] text-amber-200 leading-relaxed">
              Tips: Paket Firebase Spark memiliki batas baca/tulis harian. Periksa penggunaan kuota
              di Firebase Console &rarr; Usage and billing, atau arsipkan transaksi lama ke
              koleksi <code>orders_archive</code> dan kurangi pembacaan ulang manual.
            </p>
          )}
          <div className="max-h-40 overflow-y-auto space-y-1 font-mono text-[10px]">
            {snap.recentEvents.length === 0 ? (
              <div className="text-slate-400">Belum ada catatan gangguan sinkronisasi.</div>
            ) : (
              snap.recentEvents.map((ev) => (
                <div
                  key={ev.id}
                  className={`px-2 py-1 rounded border ${
                    ev.level === 'quota'
                      ? 'bg-rose-950/80 border-rose-500/40 text-rose-100'
                      : ev.level === 'error'
                      ? 'bg-red-950/60 border-red-500/30 text-red-100'
                      : ev.level === 'warn'
                      ? 'bg-amber-950/50 border-amber-500/30 text-amber-100'
                      : 'bg-slate-900 border-slate-800 text-slate-300'
                  }`}
                >
                  <span className="opacity-70">
                    [{new Date(ev.timestamp).toLocaleTimeString('id-ID')}] [{ev.level.toUpperCase()}] [{ev.source}]
                  </span>{' '}
                  {ev.path ? <span className="text-sky-300">{ev.path}: </span> : null}
                  <span>{ev.message}</span>
                </div>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
}
