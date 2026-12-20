/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import type { Branch } from '../types';

export const DEFAULT_TIMEZONE = 'Asia/Jakarta';

/**
 * Derive a clean uppercase branch code (2-6 chars) from branch.code, branch.name, or branch.id.
 */
export function getBranchCode(branch?: Pick<Branch, 'id' | 'name' | 'code'> | null): string {
  if (!branch) return 'OUT';
  if (branch.code && branch.code.trim()) {
    const cleaned = branch.code.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (cleaned.length >= 2) return cleaned.slice(0, 6);
  }
  const words = (branch.name || '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9\s]/g, '')
    .split(/\s+/)
    .filter(Boolean);

  if (words.length >= 2) {
    const initials = words.map((w) => w[0]).join('').slice(0, 4);
    if (initials.length >= 2) return initials;
  }
  if (words.length === 1 && words[0].length >= 2) {
    return words[0].slice(0, 3);
  }

  const idClean = (branch.id || 'OUT').toUpperCase().replace(/[^A-Z0-9]/g, '');
  return idClean.slice(0, 4) || 'OUT';
}

/**
 * Format YYYYMMDD and YYMMDD using the outlet's configured timezone (default Asia/Jakarta).
 */
export function formatDateKeysInTimezone(
  dateInput: Date | string = new Date(),
  timezone: string = DEFAULT_TIMEZONE
): { yyyymmdd: string; yymmdd: string } {
  const date = typeof dateInput === 'string' ? new Date(dateInput) : dateInput;
  const safeDate = Number.isNaN(date.getTime()) ? new Date() : date;
  const tz = timezone && timezone.trim() ? timezone.trim() : DEFAULT_TIMEZONE;

  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: tz,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(safeDate);
    const yyyy = parts.find((p) => p.type === 'year')?.value || '1970';
    const mm = parts.find((p) => p.type === 'month')?.value || '01';
    const dd = parts.find((p) => p.type === 'day')?.value || '01';
    return {
      yyyymmdd: `${yyyy}${mm}${dd}`,
      yymmdd: `${yyyy.slice(-2)}${mm}${dd}`,
    };
  } catch {
    const yyyy = String(safeDate.getUTCFullYear());
    const mm = String(safeDate.getUTCMonth() + 1).padStart(2, '0');
    const dd = String(safeDate.getUTCDate()).padStart(2, '0');
    return {
      yyyymmdd: `${yyyy}${mm}${dd}`,
      yymmdd: `${yyyy.slice(-2)}${mm}${dd}`,
    };
  }
}

export function buildCounterDocId(branchId: string, yyyymmdd: string): string {
  const cleanBranch = (branchId || 'br-1').trim().replace(/[^a-zA-Z0-9_-]/g, '_');
  return `${cleanBranch}_${yyyymmdd}`;
}

/**
 * Official invoice number: {KODECABANG}-{YYMMDD}-{NNNN}
 */
export function formatOfficialInvoiceNumber(
  branchCode: string,
  yymmdd: string,
  sequence: number
): string {
  const code = (branchCode || 'OUT').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6) || 'OUT';
  const seq = Math.max(1, Math.floor(sequence));
  const padded = seq < 10000 ? String(seq).padStart(4, '0') : String(seq);
  return `${code}-${yymmdd}-${padded}`;
}

/**
 * Offline provisional invoice number: {KODECABANG}-{YYMMDD}-{DEVICE4}-T{seq}
 */
export function formatOfflineTempInvoiceNumber(
  branchCode: string,
  yymmdd: string,
  deviceCode4: string,
  sequence: number
): string {
  const code = (branchCode || 'OUT').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6) || 'OUT';
  const dev = (deviceCode4 || '0000').toUpperCase().replace(/[^A-Z0-9]/g, '').padStart(4, '0').slice(0, 4);
  const seq = Math.max(1, Math.floor(sequence));
  return `${code}-${yymmdd}-${dev}-T${seq}`;
}

export function isOfflineProvisionalInvoice(invoiceNumber?: string | null): boolean {
  if (!invoiceNumber) return false;
  return /^[A-Z0-9]{2,6}-\d{6}-[A-Z0-9]{4}-T\d+$/.test(invoiceNumber.trim());
}

export function sanitizeInvoiceDocId(invoiceNumber: string): string {
  return (invoiceNumber || '').trim().replace(/[^a-zA-Z0-9_.-]/g, '_').slice(0, 128);
}

/**
 * Persistent 4-character alphanumeric device identifier for offline provisional invoices.
 */
export function getOrCreateDeviceCode4(): string {
  if (typeof localStorage === 'undefined') return 'NODE';
  const key = 'laughdry_device_code4';
  const existing = localStorage.getItem(key);
  if (existing && /^[A-Z0-9]{4}$/.test(existing)) return existing;

  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code = '';
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    const buf = new Uint8Array(4);
    crypto.getRandomValues(buf);
    for (let i = 0; i < 4; i++) {
      code += alphabet[buf[i] % alphabet.length];
    }
  } else {
    for (let i = 0; i < 4; i++) {
      code += alphabet[Math.floor(Math.random() * alphabet.length)];
    }
  }
  localStorage.setItem(key, code);
  return code;
}

export function nextLocalOfflineSeq(counterKey: string): number {
  if (typeof localStorage === 'undefined') return 1;
  const storageKey = `laughdry_offline_inv_seq_${counterKey}`;
  const current = parseInt(localStorage.getItem(storageKey) || '0', 10) || 0;
  const next = current + 1;
  localStorage.setItem(storageKey, String(next));
  return next;
}
