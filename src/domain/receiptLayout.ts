/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

export const RECEIPT_DEFAULT_ELEMENTS = [
  { id: 'outlet_name', label: 'Nama Outlet / Cabang', fontSize: 13, alignment: 'center' as const, isBold: true, isVisible: true, showPrefix: true, isItalic: false, isVisibleInti: true, spacing: 4 },
  { id: 'invoice_number', label: 'Nomor Nota Transaksi', fontSize: 11, alignment: 'left' as const, isBold: false, isVisible: true, showPrefix: true, isItalic: false, isVisibleInti: true, spacing: 4 },
  { id: 'customer_name', label: 'Nama Lengkap Pelanggan', fontSize: 13, alignment: 'left' as const, isBold: true, isVisible: true, showPrefix: true, isItalic: false, isVisibleInti: true, spacing: 4 },
  { id: 'customer_phone', label: 'Nomor HP Pelanggan', fontSize: 9, alignment: 'left' as const, isBold: false, isVisible: true, showPrefix: true, isItalic: false, isVisibleInti: false, spacing: 4 },
  { id: 'order_date', label: 'Tanggal Transaksi', fontSize: 10, alignment: 'left' as const, isBold: false, isVisible: true, showPrefix: true, isItalic: false, isVisibleInti: true, spacing: 4 },
  { id: 'cashier_info', label: 'Informasi Kasir', fontSize: 9, alignment: 'left' as const, isBold: false, isVisible: true, showPrefix: true, isItalic: false, isVisibleInti: false, spacing: 4 },
  { id: 'order_status', label: 'Status Pembayaran', fontSize: 9, alignment: 'left' as const, isBold: false, isVisible: true, showPrefix: true, isItalic: false, isVisibleInti: false, spacing: 4 },
  { id: 'estimated_time', label: 'Estimasi Ambil Cucian', fontSize: 9, alignment: 'left' as const, isBold: false, isVisible: true, showPrefix: true, isItalic: false, isVisibleInti: false, spacing: 4 },
  { id: 'perfume_fragrance', label: 'Aroma Parfum Terpilih', fontSize: 10, alignment: 'left' as const, isBold: false, isVisible: true, showPrefix: true, isItalic: false, isVisibleInti: false, spacing: 4 },
  { id: 'item_list', label: 'Daftar Cucian & Harga', fontSize: 10, alignment: 'left' as const, isBold: false, isVisible: true, showPrefix: true, isItalic: false, isVisibleInti: true, spacing: 4 },
  { id: 'discount_info', label: 'Informasi Diskon', fontSize: 10, alignment: 'left' as const, isBold: false, isVisible: true, showPrefix: true, isItalic: false, isVisibleInti: true, spacing: 4 },
  { id: 'total_charge', label: 'Total Tagihan Biaya', fontSize: 12, alignment: 'right' as const, isBold: true, isVisible: true, showPrefix: true, isItalic: false, isVisibleInti: true, spacing: 4 },
  { id: 'member_points', label: 'Poin Member', fontSize: 10, alignment: 'left' as const, isBold: false, isVisible: true, showPrefix: true, isItalic: false, isVisibleInti: false, spacing: 4 },
  { id: 'footer_terms', label: 'Catatan & Ucapan Terima Kasih', fontSize: 9, alignment: 'center' as const, isBold: false, isVisible: true, showPrefix: true, isItalic: false, isVisibleInti: false, spacing: 4 },
  { id: 'whatsapp_template', label: 'Pesan WA Template / CRM', fontSize: 9, alignment: 'left' as const, isBold: false, isVisible: true, showPrefix: true, isItalic: true, isVisibleInti: false, spacing: 4 },
];

export const RECEIPT_DIVIDER_BEFORE_IDS = new Set([
  'item_list',
  'total_charge',
  'footer_terms',
  'whatsapp_template',
  'promo_footer',
  'qris_block',
]);

export const RECEIPT_DIVIDER_AFTER_IDS = new Set([
  'outlet_name',
]);

/**
 * Returns a single-layer divider column width that fits safely on
 * 58mm (30-32 col) and 80mm (46-48 col) thermal printers without wrapping
 * onto a second physical line.
 */
export function getSafeDividerColumns(paperSize: number = 58): number {
  return paperSize === 80 ? 46 : 30;
}

/**
 * Tracks emitted blocks so thermal receipts and UI previews render
 * strictly 1-layer dividers with zero leading, trailing, or duplicate lines.
 */
export function createReceiptDividerTracker() {
  let lastKind: 'none' | 'content' | 'divider' = 'none';

  return {
    shouldEmitBefore(blockId: string): boolean {
      if (RECEIPT_DIVIDER_BEFORE_IDS.has(blockId) && lastKind === 'content') {
        lastKind = 'divider';
        return true;
      }
      return false;
    },
    markContent(): void {
      lastKind = 'content';
    },
    shouldEmitAfter(blockId: string): boolean {
      if (RECEIPT_DIVIDER_AFTER_IDS.has(blockId) && lastKind === 'content') {
        lastKind = 'divider';
        return true;
      }
      return false;
    },
    getLastKind(): 'none' | 'content' | 'divider' {
      return lastKind;
    },
  };
}
