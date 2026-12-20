import { initializeApp } from 'firebase/app';
import { getAuth } from 'firebase/auth';
import {
  getFirestore,
  initializeFirestore,
  persistentLocalCache,
  persistentMultipleTabManager,
  doc as rawDoc,
  getDocFromServer as rawGetDocFromServer,
  disableNetwork as rawDisableNetwork,
  enableNetwork as rawEnableNetwork,
  collection as rawCollection,
  onSnapshot as rawOnSnapshot,
  setDoc as rawSetDoc,
  getDoc as rawGetDoc,
  getDocs as rawGetDocs,
  updateDoc as rawUpdateDoc,
  deleteDoc as rawDeleteDoc,
  query as rawQuery,
  where as rawWhere,
  orderBy as rawOrderBy,
  limit as rawLimit,
  startAfter as rawStartAfter,
  runTransaction as rawRunTransaction,
  writeBatch as rawWriteBatch,
  increment as rawIncrement,
  serverTimestamp as rawServerTimestamp,
  deleteField as rawDeleteField,
  setLogLevel,
  type DocumentSnapshot,
  type QueryDocumentSnapshot,
  type Firestore,
} from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';
import { isQuotaErrorMessage, SyncMonitorService } from '../services/syncMonitorService';

const app = initializeApp(firebaseConfig);
setLogLevel('error');

function createPersistentFirestore(): Firestore {
  const canUseIndexedDb =
    typeof window !== 'undefined' && typeof indexedDB !== 'undefined';

  if (canUseIndexedDb) {
    try {
      return initializeFirestore(
        app,
        {
          localCache: persistentLocalCache({
            tabManager: persistentMultipleTabManager(),
          }),
        },
        firebaseConfig.firestoreDatabaseId
      );
    } catch (err) {
      // Fallback for duplicate init (HMR) or restricted storage modes
      console.warn('[Firestore] persistentLocalCache fallback to getFirestore:', err);
      return getFirestore(app, firebaseConfig.firestoreDatabaseId);
    }
  }
  return getFirestore(app, firebaseConfig.firestoreDatabaseId);
}

export const db: Firestore = createPersistentFirestore(); /* CRITICAL: The app will break without this line */
export const auth = getAuth();

export const isOfflineSentinelUid = (uid?: string | null): boolean =>
  Boolean(uid && uid.startsWith('offline_'));

// In production builds, immediately strip any legacy offline/bypass flags
if (typeof localStorage !== 'undefined') {
  if (!import.meta.env.DEV) {
    localStorage.removeItem('laughdry_firebase_disabled');
    localStorage.removeItem('laughdry_owner_logged_in');
    if (isOfflineSentinelUid(localStorage.getItem('laughdry_firebase_uid'))) {
      localStorage.removeItem('laughdry_firebase_uid');
    }
  }
  const quotaTS = localStorage.getItem('laughdry_firebase_quota_exceeded_timestamp');
  if (quotaTS) {
    const elapsed = Date.now() - parseInt(quotaTS, 10);
    if (elapsed < 10800000) {
      SyncMonitorService.markQuotaExceeded(
        'startup',
        'Flag kuota harian Firestore masih aktif (< 3 jam). Jaringan sementara dinonaktifkan untuk melindungi kuota.'
      );
      rawDisableNetwork(db).catch((err) => {
        SyncMonitorService.recordError('startup.disableNetwork', err);
      });
    } else {
      localStorage.removeItem('laughdry_firebase_quota_exceeded_timestamp');
    }
  }
}

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
) {
  const errorMessage = error instanceof Error ? error.message : String(error);
  const isQuota = isQuotaErrorMessage(error);

  if (isQuota) {
    setFirebaseQuotaExceeded(errorMessage, path);
  } else {
    SyncMonitorService.recordError(`firestore.${operationType}`, error, path);
  }

  const errInfo: FirestoreErrorInfo = {
    error: errorMessage,
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));

  if (isQuota) {
    return;
  }

  const wrappedError = new Error(JSON.stringify(errInfo)) as Error & { code?: string };
  const rawCode = (error as { code?: unknown } | null)?.code;
  if (typeof rawCode === 'string') {
    wrappedError.code = rawCode;
  }
  throw wrappedError;
}

export function sanitizeFirestoreData<T>(data: T): T {
  if (data === undefined) {
    return null as unknown as T;
  }
  if (data === null) {
    return null as unknown as T;
  }
  if (Array.isArray(data)) {
    return data.map((item) => sanitizeFirestoreData(item)) as unknown as T;
  }
  if (typeof data === 'object') {
    if (data instanceof Date) {
      return data as unknown as T;
    }
    const copy: Record<string, any> = {};
    for (const key of Object.keys(data as any)) {
      const val = (data as any)[key];
      if (val !== undefined) {
        copy[key] = sanitizeFirestoreData(val);
      }
    }
    return copy as T;
  }
  return data;
}

const activeListeners: Set<() => void> = new Set();

export function setFirebaseQuotaExceeded(detailMessage?: string, path?: string | null) {
  SyncMonitorService.markQuotaExceeded(
    'firestore',
    detailMessage || 'Kuota baca/tulis harian Firestore terlampaui (resource-exhausted).',
    path ?? null
  );
  rawDisableNetwork(db).catch((err) => {
    SyncMonitorService.recordError('disableNetwork', err);
  });

  // Stop active listeners immediately to stop further read/retry consumption
  const listenersToStop = Array.from(activeListeners);
  activeListeners.clear();
  listenersToStop.forEach((unsub) => {
    try {
      unsub();
    } catch {
      // ignore teardown errors
    }
  });

  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('laughdry_data_changed'));
  }
}

export async function retryFirebaseConnection(): Promise<void> {
  SyncMonitorService.clearQuotaFlag();
  try {
    await rawEnableNetwork(db);
    SyncMonitorService.setOnline(typeof navigator !== 'undefined' ? navigator.onLine : true);
    SyncMonitorService.recordEvent('info', 'network', 'Koneksi jaringan Firestore diaktifkan kembali.');
  } catch (err) {
    SyncMonitorService.recordError('enableNetwork', err);
  }
}

export function isFirebaseQuotaExceeded(): boolean {
  if (typeof localStorage === 'undefined') return false;
  const quotaTS = localStorage.getItem('laughdry_firebase_quota_exceeded_timestamp');
  if (quotaTS) {
    const elapsed = Date.now() - parseInt(quotaTS, 10);
    if (elapsed < 10800000) {
      return true;
    } else {
      localStorage.removeItem('laughdry_firebase_quota_exceeded_timestamp');
    }
  }
  return false;
}

export function isOfflineOrQuota(): boolean {
  if (typeof window === 'undefined') return true;
  if (import.meta.env.DEV && localStorage.getItem('laughdry_firebase_disabled') === 'true') return true;
  if (isFirebaseQuotaExceeded()) return true;

  const tokenParam = new URLSearchParams(window.location.search).get('t');
  if (tokenParam && tokenParam.trim() !== '') return false;

  const uid = auth?.currentUser?.uid || localStorage.getItem('laughdry_firebase_uid');
  if (uid && uid !== 'default') return false;

  return true;
}

// Proxied Firestore function implementations
export function collection(...args: any[]): any {
  return (rawCollection as any)(...args);
}

export function doc(...args: any[]): any {
  return (rawDoc as any)(...args);
}

export function query(...args: any[]): any {
  return (rawQuery as any)(...args);
}

export function where(...args: any[]): any {
  return (rawWhere as any)(...args);
}

export function orderBy(...args: any[]): any {
  return (rawOrderBy as any)(...args);
}

export function limit(...args: any[]): any {
  return (rawLimit as any)(...args);
}

export function startAfter(...args: any[]): any {
  return (rawStartAfter as any)(...args);
}

export function increment(n: number): any {
  return rawIncrement(n);
}

export function serverTimestamp(): any {
  return rawServerTimestamp();
}

export function deleteField(): any {
  return rawDeleteField();
}

export function writeBatch(firestoreInstance: Firestore = db): ReturnType<typeof rawWriteBatch> {
  return rawWriteBatch(firestoreInstance);
}

export function runTransaction<T>(
  firestoreInstance: Firestore,
  updateFunction: Parameters<typeof rawRunTransaction>[1]
): Promise<T> {
  return (rawRunTransaction as any)(firestoreInstance, updateFunction);
}

export async function setDoc(...args: any[]): Promise<any> {
  if (isOfflineOrQuota()) return;
  try {
    return await (rawSetDoc as any)(...args);
  } catch (err: any) {
    if (isQuotaErrorMessage(err)) {
      setFirebaseQuotaExceeded(err?.message, args[0]?.path || null);
      return;
    }
    SyncMonitorService.recordError('setDoc', err, args[0]?.path || null);
    throw err;
  }
}

export async function getDoc(...args: any[]): Promise<any> {
  if (isOfflineOrQuota()) return { exists: () => false, data: () => null };
  try {
    return await (rawGetDoc as any)(...args);
  } catch (err: any) {
    if (isQuotaErrorMessage(err)) {
      setFirebaseQuotaExceeded(err?.message, args[0]?.path || null);
      return { exists: () => false, data: () => null };
    }
    SyncMonitorService.recordError('getDoc', err, args[0]?.path || null);
    throw err;
  }
}

export async function getDocs(...args: any[]): Promise<any> {
  if (isOfflineOrQuota()) return { docs: [], empty: true, size: 0, forEach: () => {} };
  try {
    return await (rawGetDocs as any)(...args);
  } catch (err: any) {
    if (isQuotaErrorMessage(err)) {
      setFirebaseQuotaExceeded(err?.message, args[0]?.path || null);
      return { docs: [], empty: true, size: 0, forEach: () => {} };
    }
    SyncMonitorService.recordError('getDocs', err, args[0]?.path || null);
    throw err;
  }
}

export async function updateDoc(...args: any[]): Promise<any> {
  if (isOfflineOrQuota()) return;
  try {
    return await (rawUpdateDoc as any)(...args);
  } catch (err: any) {
    if (isQuotaErrorMessage(err)) {
      setFirebaseQuotaExceeded(err?.message, args[0]?.path || null);
      return;
    }
    SyncMonitorService.recordError('updateDoc', err, args[0]?.path || null);
    throw err;
  }
}

export async function deleteDoc(...args: any[]): Promise<any> {
  if (isOfflineOrQuota()) return;
  try {
    return await (rawDeleteDoc as any)(...args);
  } catch (err: any) {
    if (isQuotaErrorMessage(err)) {
      setFirebaseQuotaExceeded(err?.message, args[0]?.path || null);
      return;
    }
    SyncMonitorService.recordError('deleteDoc', err, args[0]?.path || null);
    throw err;
  }
}

export function onSnapshot(...args: any[]): any {
  if (isOfflineOrQuota()) {
    return () => {};
  }
  const updateMetadata = (snapshot: any) => {
    if (snapshot && snapshot.metadata) {
      SyncMonitorService.setSnapshotMetadata(
        Boolean(snapshot.metadata.fromCache),
        Boolean(snapshot.metadata.hasPendingWrites)
      );
    }
  };
  try {
    const queryRef = args[0];

    if (args[1] && typeof args[1] === 'object' && ('next' in args[1] || 'error' in args[1])) {
      const observer = { ...args[1] };
      const originalNext = observer.next;
      const originalError = observer.error;

      observer.next = (snapshot: any) => {
        updateMetadata(snapshot);
        if (originalNext) {
          try {
            originalNext(snapshot);
          } catch (e) {
            SyncMonitorService.recordError('onSnapshot.next', e);
          }
        }
      };

      observer.error = (error: any) => {
        if (isQuotaErrorMessage(error)) {
          setFirebaseQuotaExceeded(error?.message);
        } else {
          SyncMonitorService.recordError('onSnapshot', error);
        }
        if (originalError) {
          try {
            originalError(error);
          } catch (e) {
            console.error('Error in onSnapshot error callback:', e);
          }
        }
      };

      const rawUnsub = rawOnSnapshot(queryRef, observer);
      const trackedUnsub = () => {
        activeListeners.delete(trackedUnsub);
        try {
          rawUnsub();
        } catch {
          // ignore
        }
      };
      activeListeners.add(trackedUnsub);
      return trackedUnsub;
    }

    let options: any = undefined;
    let onNext: any = undefined;
    let onError: any = undefined;

    if (typeof args[1] === 'function') {
      onNext = args[1];
      onError = args[2];
    } else if (typeof args[1] === 'object' && typeof args[2] === 'function') {
      options = args[1];
      onNext = args[2];
      onError = args[3];
    } else {
      return () => {};
    }

    const wrappedOnNext = (snapshot: any) => {
      updateMetadata(snapshot);
      if (onNext) {
        try {
          onNext(snapshot);
        } catch (e) {
          SyncMonitorService.recordError('onSnapshot.next', e);
        }
      }
    };

    const wrappedOnError = (error: any) => {
      if (isQuotaErrorMessage(error)) {
        setFirebaseQuotaExceeded(error?.message);
      } else {
        SyncMonitorService.recordError('onSnapshot', error);
      }
      if (onError) {
        try {
          onError(error);
        } catch (e) {
          console.error('Error in onSnapshot error callback:', e);
        }
      }
    };

    const rawUnsub =
      options !== undefined
        ? rawOnSnapshot(queryRef, options, wrappedOnNext, wrappedOnError)
        : rawOnSnapshot(queryRef, wrappedOnNext, wrappedOnError);

    const trackedUnsub = () => {
      activeListeners.delete(trackedUnsub);
      try {
        rawUnsub();
      } catch {
        // ignore
      }
    };
    activeListeners.add(trackedUnsub);
    return trackedUnsub;
  } catch (err: any) {
    if (isQuotaErrorMessage(err)) {
      setFirebaseQuotaExceeded(err?.message);
    } else {
      SyncMonitorService.recordError('onSnapshot.setup', err);
    }
    return () => {};
  }
}

export { rawDisableNetwork as disableNetwork, rawEnableNetwork as enableNetwork };
export { rawGetDocFromServer as getDocFromServer };
export type { DocumentSnapshot, QueryDocumentSnapshot };

export function waitForAuthReady(): Promise<void> {
  return new Promise((resolve) => {
    const uid = auth?.currentUser?.uid || localStorage.getItem('laughdry_firebase_uid');
    if (uid && uid !== 'default') {
      resolve();
      return;
    }
    const timeout = setTimeout(() => resolve(), 5000);
    const unsubscribe = auth.onAuthStateChanged(() => {
      clearTimeout(timeout);
      unsubscribe();
      resolve();
    });
  });
}

export function persistAuthUid(uid: string | null): void {
  if (uid) {
    localStorage.setItem('laughdry_firebase_uid', uid);
  }
}

export { onAuthStateChanged } from 'firebase/auth';

export {
  GoogleAuthProvider,
  EmailAuthProvider,
  reauthenticateWithCredential,
  reauthenticateWithPopup,
  updatePassword,
  signInWithPopup,
  signInWithRedirect,
  getRedirectResult,
  createUserWithEmailAndPassword,
  signInWithEmailAndPassword,
  signOut,
} from 'firebase/auth';
