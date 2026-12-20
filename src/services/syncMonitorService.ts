/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

export type SyncConnectionState =
  | 'online_synced'
  | 'syncing'
  | 'offline_cache'
  | 'quota_exceeded'
  | 'error';

export type MonitoringEventLevel = 'info' | 'warn' | 'error' | 'quota';

export interface MonitoringEvent {
  id: string;
  timestamp: string;
  level: MonitoringEventLevel;
  source: string;
  message: string;
  path?: string | null;
  code?: string;
}

export interface SyncStatusSnapshot {
  state: SyncConnectionState;
  isOnline: boolean;
  isQuotaExceeded: boolean;
  quotaExceededAt: number | null;
  isSyncing: boolean;
  fromCache: boolean;
  hasPendingWrites: boolean;
  pendingQueueCount: number;
  lastSyncedAt: string | null;
  lastError: MonitoringEvent | null;
  recentEvents: MonitoringEvent[];
}

const MAX_EVENTS = 25;
const QUOTA_FLAG_KEY = 'laughdry_firebase_quota_exceeded_timestamp';
const QUOTA_COOLDOWN_MS = 3 * 60 * 60 * 1000; // 3 hours

export function isQuotaErrorMessage(raw: unknown): boolean {
  const msg = String(
    raw instanceof Error ? raw.message : (raw as any)?.message || raw || ''
  ).toLowerCase();
  const code = String((raw as any)?.code || '').toLowerCase();
  return (
    code === 'resource-exhausted' ||
    msg.includes('quota') ||
    msg.includes('resource-exhausted') ||
    msg.includes('limit exceeded') ||
    msg.includes('exhausted')
  );
}

class SyncMonitorServiceImpl {
  private isOnline = typeof navigator !== 'undefined' ? navigator.onLine : true;
  private isSyncing = false;
  private fromCache = false;
  private hasPendingWrites = false;
  private pendingQueueCount = 0;
  private lastSyncedAt: string | null = null;
  private quotaExceededAt: number | null = this.readPersistedQuotaTs();
  private events: MonitoringEvent[] = [];
  private listeners = new Set<(snap: SyncStatusSnapshot) => void>();

  private readPersistedQuotaTs(): number | null {
    if (typeof localStorage === 'undefined') return null;
    const raw = localStorage.getItem(QUOTA_FLAG_KEY);
    if (!raw) return null;
    const parsed = parseInt(raw, 10);
    if (!Number.isFinite(parsed)) return null;
    if (Date.now() - parsed >= QUOTA_COOLDOWN_MS) {
      localStorage.removeItem(QUOTA_FLAG_KEY);
      return null;
    }
    return parsed;
  }

  public getSnapshot(): SyncStatusSnapshot {
    // Re-evaluate cooldown expiry dynamically
    if (this.quotaExceededAt && Date.now() - this.quotaExceededAt >= QUOTA_COOLDOWN_MS) {
      this.quotaExceededAt = null;
      if (typeof localStorage !== 'undefined') {
        localStorage.removeItem(QUOTA_FLAG_KEY);
      }
    }

    const isQuotaExceeded = this.quotaExceededAt !== null;
    const lastError =
      this.events.find((e) => e.level === 'quota' || e.level === 'error') || null;

    let state: SyncConnectionState = 'online_synced';
    if (isQuotaExceeded) {
      state = 'quota_exceeded';
    } else if (!this.isOnline || this.fromCache) {
      state = 'offline_cache';
    } else if (this.isSyncing || this.hasPendingWrites || this.pendingQueueCount > 0) {
      state = 'syncing';
    } else if (lastError && this.events[0]?.level === 'error') {
      state = 'error';
    }

    return {
      state,
      isOnline: this.isOnline,
      isQuotaExceeded,
      quotaExceededAt: this.quotaExceededAt,
      isSyncing: this.isSyncing,
      fromCache: this.fromCache,
      hasPendingWrites: this.hasPendingWrites,
      pendingQueueCount: this.pendingQueueCount,
      lastSyncedAt: this.lastSyncedAt,
      lastError,
      recentEvents: [...this.events],
    };
  }

  public subscribe(listener: (snap: SyncStatusSnapshot) => void): () => void {
    this.listeners.add(listener);
    try {
      listener(this.getSnapshot());
    } catch {
      // ignore subscriber render error
    }
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emit(): void {
    const snap = this.getSnapshot();
    this.listeners.forEach((fn) => {
      try {
        fn(snap);
      } catch {
        // ignore subscriber error
      }
    });
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('laughdry_sync_status_changed', { detail: snap }));
    }
  }

  public setOnline(online: boolean): void {
    if (this.isOnline === online) return;
    this.isOnline = online;
    this.recordEvent(
      online ? 'info' : 'warn',
      'network',
      online
        ? 'Koneksi internet pulih. Sinkronisasi otomatis diaktifkan.'
        : 'Koneksi internet terputus. Aplikasi menggunakan cache lokal Firestore.'
    );
    this.emit();
  }

  public setSyncing(syncing: boolean): void {
    if (this.isSyncing === syncing) return;
    this.isSyncing = syncing;
    if (!syncing && this.isOnline && this.quotaExceededAt === null) {
      this.lastSyncedAt = new Date().toISOString();
    }
    this.emit();
  }

  public setSnapshotMetadata(fromCache: boolean, hasPendingWrites: boolean): void {
    const changed = this.fromCache !== fromCache || this.hasPendingWrites !== hasPendingWrites;
    this.fromCache = fromCache;
    this.hasPendingWrites = hasPendingWrites;
    if (!fromCache && !hasPendingWrites) {
      this.lastSyncedAt = new Date().toISOString();
    }
    if (changed) {
      this.emit();
    }
  }

  public setPendingQueueCount(count: number): void {
    const safeCount = Math.max(0, Math.floor(count));
    if (this.pendingQueueCount === safeCount) return;
    this.pendingQueueCount = safeCount;
    this.emit();
  }

  public markQuotaExceeded(source: string, message?: string, path?: string | null): void {
    const now = Date.now();
    this.quotaExceededAt = now;
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(QUOTA_FLAG_KEY, String(now));
    }
    this.recordEvent(
      'quota',
      source,
      message || 'Kuota baca/tulis harian Firestore terlampaui (resource-exhausted).',
      path
    );
    this.emit();
  }

  public clearQuotaFlag(): void {
    this.quotaExceededAt = null;
    if (typeof localStorage !== 'undefined') {
      localStorage.removeItem(QUOTA_FLAG_KEY);
    }
    this.recordEvent('info', 'quota', 'Mencoba menghubungkan kembali jaringan Firestore.');
    this.emit();
  }

  public recordEvent(
    level: MonitoringEventLevel,
    source: string,
    message: string,
    path?: string | null,
    code?: string
  ): void {
    const entry: MonitoringEvent = {
      id: `evt-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      timestamp: new Date().toISOString(),
      level,
      source,
      message: String(message || '').slice(0, 500),
      path: path ?? null,
      code,
    };
    this.events = [entry, ...this.events].slice(0, MAX_EVENTS);

    // Always surface quota & error events explicitly to console/monitoring
    if (level === 'quota') {
      console.error('[LaughDry Monitoring][QUOTA]', entry);
    } else if (level === 'error') {
      console.error('[LaughDry Monitoring][ERROR]', entry);
    }

    this.emit();
  }

  public recordError(source: string, err: unknown, path?: string | null): void {
    const msg = err instanceof Error ? err.message : String(err || 'Unknown error');
    const code = (err as any)?.code ? String((err as any).code) : undefined;
    if (isQuotaErrorMessage(err)) {
      this.markQuotaExceeded(source, msg, path);
      return;
    }
    this.recordEvent('error', source, msg, path, code);
  }

  public clearErrors(): void {
    this.events = this.events.filter((e) => e.level === 'info');
    this.emit();
  }
}

export const SyncMonitorService = new SyncMonitorServiceImpl();
