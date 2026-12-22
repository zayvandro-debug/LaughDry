/**
 * PrinterManager Service for LaughDry POS
 *
 * CHANGELOG:
 * - [FIX] fontSize px dari receiptElements dipetakan ke ESC/POS size command
 * - [FIX] Logo header (base64) dikonversi ke raster bitmap ESC/POS
 * - [FIX] QR verifikasi hardcoded dihapus; QRIS dibaca dari settings
 * - [FIX] order_status: cetak status laundry + metode/status bayar secara terpisah & konsisten
 * - [FIX] Parfum: dicetak meski string kosong dicegah dengan trim check
 * - [FIX] Notes: dicetak sebagai blok mandiri setelah total_charge, ikuti showNotesInReceipt
 * - [FIX] Alamat outlet dicetak tepat di bawah nama outlet (sebelum nomor telepon)
 */

import { GlobalBluetoothManager, ConnectionType, PaperSize } from '../lib/bluetoothManager';
import { LaughDryDatabase } from '../data/mockDatabase';
import { resolveMediaSource } from '../services/storageService';
import {
  createReceiptDividerTracker,
  formatReceiptDateTime,
  formatReceiptRupiah,
  getPaperColumns,
  getSafeDividerColumns,
  RECEIPT_DEFAULT_ELEMENTS,
  resolvePaperSize,
  toSafeThermalAscii,
  wrapReceiptText,
} from '../domain/receiptLayout';

export interface PrinterDevice {
  name: string;
  address: string;
  paired: boolean;
  type?: ConnectionType;
}

const ESC = 0x1B;
const GS  = 0x1D;
const LF  = 0x0A;

export const ESC_POS_COMMANDS = {
  INIT:             [ESC, 0x40],
  ALIGN_LEFT:       [ESC, 0x61, 0x00],
  ALIGN_CENTER:     [ESC, 0x61, 0x01],
  ALIGN_RIGHT:      [ESC, 0x61, 0x02],
  BOLD_ON:          [ESC, 0x45, 0x01],
  BOLD_OFF:         [ESC, 0x45, 0x00],
  FONT_SIZE_NORMAL: [GS,  0x21, 0x00],
  FONT_SIZE_LARGE:  [GS,  0x21, 0x11],
  FONT_SIZE_DBL_H:  [GS,  0x21, 0x01],
  FONT_SIZE_DBL_W:  [GS,  0x21, 0x10],
  FEED_AND_CUT:     [GS,  0x56, 0x42, 0x00],
};

// ─── Font size mapping: px dari UI → ESC/POS size ────────────────────────────
type EscFontSize = 'normal' | 'double-width' | 'double-height' | 'large';

function mapFontSizePxToEsc(px: number): EscFontSize {
  if (px <= 11) return 'normal';
  if (px <= 15) return 'double-height';
  if (px <= 19) return 'double-width';
  return 'large';
}

// ─── Konversi base64 PNG/JPG → raster bitmap ESC/POS ─────────────────────────
async function base64ImageToEscPosRaster(
  base64Src: string,
  targetWidthDots: number = 200
): Promise<Uint8Array> {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (bytes: Uint8Array) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(bytes);
    };
    const timer = setTimeout(() => {
      console.warn('[PRINTER] Waktu muat logo habis, dilewati.');
      finish(new Uint8Array(0));
    }, 5000);

    try {
      const img = new Image();
      if (/^https?:\/\//i.test(base64Src)) {
        img.crossOrigin = 'anonymous';
      }
      img.onload = () => {
        try {
          const srcW = img.naturalWidth || img.width;
          const srcH = img.naturalHeight || img.height;
          if (!srcW || !srcH) {
            finish(new Uint8Array(0));
            return;
          }
          const scale = targetWidthDots / srcW;
          const w = targetWidthDots;
          const h = Math.max(1, Math.floor(srcH * scale));
          const canvas = document.createElement('canvas');
          canvas.width  = w;
          canvas.height = h;
          const ctx = canvas.getContext('2d');
          if (!ctx) {
            finish(new Uint8Array(0));
            return;
          }
          ctx.fillStyle = '#FFFFFF';
          ctx.fillRect(0, 0, w, h);
          ctx.drawImage(img, 0, 0, w, h);
          const { data } = ctx.getImageData(0, 0, w, h);
          const bytesPerRow = Math.ceil(w / 8);
          const rasterBytes: number[] = [];
          for (let row = 0; row < h; row++) {
            for (let byteIdx = 0; byteIdx < bytesPerRow; byteIdx++) {
              let byte = 0;
              for (let bit = 0; bit < 8; bit++) {
                const px = byteIdx * 8 + bit;
                if (px < w) {
                  const idx = (row * w + px) * 4;
                  const gray = 0.299 * data[idx] + 0.587 * data[idx + 1] + 0.114 * data[idx + 2];
                  if (gray < 140) byte |= (0x80 >> bit);
                }
              }
              rasterBytes.push(byte);
            }
          }
          const xL = bytesPerRow & 0xFF;
          const xH = (bytesPerRow >> 8) & 0xFF;
          const yL = h & 0xFF;
          const yH = (h >> 8) & 0xFF;
          finish(new Uint8Array([GS, 0x76, 0x30, 0x00, xL, xH, yL, yH, ...rasterBytes]));
        } catch (err) {
          console.warn('[PRINTER] Gagal rasterisasi gambar:', err);
          finish(new Uint8Array(0));
        }
      };
      img.onerror = () => {
        console.warn('[PRINTER] Gagal memuat gambar, dilewati.');
        finish(new Uint8Array(0));
      };
      img.src = base64Src;
    } catch (e) {
      console.warn('[PRINTER] Error konversi gambar:', e);
      finish(new Uint8Array(0));
    }
  });
}

// ─── Helper: normalize discount lines across new & legacy orders ─────────────
function getOrderDiscountDetails(order: any): {
  lines: Array<{ label: string; amount: number }>;
  totalDiscount: number;
  subtotal: number;
  finalTotal: number;
} {
  const finalTotal = Math.round(Number(order?.total ?? order?.totalAmount ?? 0)) || 0;
  let lines: Array<{ label: string; amount: number }> = [];
  if (Array.isArray(order?.discounts) && order.discounts.length > 0) {
    lines = order.discounts
      .map((d: any) => ({
        label: String(d?.label || 'Diskon').trim(),
        amount: Math.round(Number(d?.amount || 0)) || 0,
      }))
      .filter((d: { label: string; amount: number }) => d.amount > 0);
  } else if (Number(order?.totalDiscount || 0) > 0) {
    lines = [{
      label: String(order?.discountNote || 'Diskon').trim() || 'Diskon',
      amount: Math.round(Number(order.totalDiscount)),
    }];
  } else if (Number(order?.pointsRedeemed || 0) > 0) {
    lines = [{
      label: 'Diskon Member',
      amount: Math.round(Number(order.pointsRedeemed) * 100),
    }];
  }
  const sumLines = lines.reduce((acc, d) => acc + d.amount, 0);
  const totalDiscount = sumLines > 0 ? sumLines : Math.max(0, Math.round(Number(order?.totalDiscount || 0)));
  const rawSubtotal = Number(order?.subtotal);
  const subtotal = Number.isFinite(rawSubtotal) && rawSubtotal >= finalTotal
    ? Math.round(rawSubtotal)
    : finalTotal + totalDiscount;
  return { lines, totalDiscount, subtotal, finalTotal };
}

function formatSafeReceiptDate(raw: any): string {
  return formatReceiptDateTime(raw);
}

// ─── Default elements (single source of truth dari domain/receiptLayout) ────
const DEFAULT_RECEIPT_ELEMENTS = RECEIPT_DEFAULT_ELEMENTS;

// ─── ESCPosGenerator ──────────────────────────────────────────────────────────
export class ESCPosGenerator {
  private paperSize: PaperSize;
  private maxColumns: number;

  constructor(paperSize: PaperSize = 58) {
    this.paperSize = resolvePaperSize(paperSize);
    this.maxColumns = getPaperColumns(this.paperSize);
  }

  public setPaperSize(size: PaperSize) {
    this.paperSize = resolvePaperSize(size);
    this.maxColumns = getPaperColumns(this.paperSize);
  }

  public getMaxColumns(): number { return this.maxColumns; }
  public getPaperSize(): PaperSize { return this.paperSize; }

  public stringToBytes(str: string): Uint8Array {
    const r = new Uint8Array(str.length);
    for (let i = 0; i < str.length; i++) {
      const c = str.charCodeAt(i);
      r[i] = c < 128 ? c : 63;
    }
    return r;
  }

  public init(): Uint8Array { return new Uint8Array(ESC_POS_COMMANDS.INIT); }

  public align(type: 'left' | 'center' | 'right'): Uint8Array {
    if (type === 'center') return new Uint8Array(ESC_POS_COMMANDS.ALIGN_CENTER);
    if (type === 'right')  return new Uint8Array(ESC_POS_COMMANDS.ALIGN_RIGHT);
    return new Uint8Array(ESC_POS_COMMANDS.ALIGN_LEFT);
  }

  public bold(on: boolean): Uint8Array {
    return new Uint8Array(on ? ESC_POS_COMMANDS.BOLD_ON : ESC_POS_COMMANDS.BOLD_OFF);
  }

  public fontSizeCmd(escSize: EscFontSize): Uint8Array {
    if (escSize === 'large')         return new Uint8Array(ESC_POS_COMMANDS.FONT_SIZE_LARGE);
    if (escSize === 'double-width')  return new Uint8Array(ESC_POS_COMMANDS.FONT_SIZE_DBL_W);
    if (escSize === 'double-height') return new Uint8Array(ESC_POS_COMMANDS.FONT_SIZE_DBL_H);
    return new Uint8Array(ESC_POS_COMMANDS.FONT_SIZE_NORMAL);
  }

  public text(
    content: string,
    options?: { align?: 'left' | 'center' | 'right'; bold?: boolean; escSize?: EscFontSize }
  ): Uint8Array {
    const bytes: number[] = [];
    if (options?.align)            bytes.push(...this.align(options.align));
    if (options?.bold !== undefined) bytes.push(...this.bold(options.bold));
    if (options?.escSize)          bytes.push(...this.fontSizeCmd(options.escSize));
    bytes.push(...Array.from(this.stringToBytes(content)));
    if (options?.escSize)          bytes.push(...this.fontSizeCmd('normal'));
    if (options?.bold)             bytes.push(...this.bold(false));
    if (options?.align)            bytes.push(...this.align('left'));
    return new Uint8Array(bytes);
  }

  public line(char: string = '-'): Uint8Array {
    // 30 cols on 58mm & 46 cols on 80mm prevents hardware auto-wrap from creating 2-layer borders
    const safeCols = getSafeDividerColumns(this.paperSize);
    const bytes: number[] = [];
    bytes.push(...this.align('center'));
    bytes.push(...Array.from(this.stringToBytes(char.repeat(safeCols) + '\n')));
    bytes.push(...this.align('left'));
    return new Uint8Array(bytes);
  }

  public keyValue(key: string, value: string): Uint8Array {
    const cleanKey = toSafeThermalAscii(key);
    const cleanVal = toSafeThermalAscii(value);
    const spaces = this.maxColumns - cleanKey.length - cleanVal.length;
    if (spaces <= 0) {
      const maxKeyLen = Math.max(4, this.maxColumns - cleanVal.length - 1);
      return this.stringToBytes(cleanKey.substring(0, maxKeyLen) + ' ' + cleanVal + '\n');
    }
    return this.stringToBytes(cleanKey + ' '.repeat(spaces) + cleanVal + '\n');
  }

  public itemRow(
    name: string,
    qty: string | number,
    price: number,
    subtotal: number,
    unit: string = ''
  ): Uint8Array {
    const fp  = `Rp ${Math.round(Number(price) || 0).toLocaleString('id-ID')}`;
    const fs  = `Rp ${Math.round(Number(subtotal) || 0).toLocaleString('id-ID')}`;
    const unitLabel = unit ? ` ${unit.trim()}` : '';
    const qxp = `${qty}${unitLabel} x @${fp}`;
    const nameLines = wrapReceiptText(toSafeThermalAscii(name || 'Layanan'), this.maxColumns);
    const bytes: number[] = [];
    nameLines.forEach((nl) => {
      bytes.push(...Array.from(this.stringToBytes(nl + '\n')));
    });
    bytes.push(...Array.from(this.keyValue(qxp, fs)));
    return new Uint8Array(bytes);
  }

  public qrCode(data: string): Uint8Array {
    if (this.paperSize === 80) {
      const bytes: number[] = [];
      const len = data.length + 3;
      bytes.push(GS, 0x28, 0x6B, 0x03, 0x00, 0x31, 0x43, 0x04);
      bytes.push(GS, 0x28, 0x6B, 0x03, 0x00, 0x31, 0x45, 0x30);
      bytes.push(GS, 0x28, 0x6B, len & 0xFF, (len >> 8) & 0xFF, 0x31, 0x50, 0x30);
      for (let i = 0; i < data.length; i++) bytes.push(data.charCodeAt(i));
      bytes.push(GS, 0x28, 0x6B, 0x03, 0x00, 0x31, 0x51, 0x30, LF);
      return new Uint8Array(bytes);
    }
    // 58mm: cetak sebagai teks URL (aman untuk semua printer)
    return this.stringToBytes(`\n${data}\n\n`);
  }

  public feedAndCut(): Uint8Array {
    return this.paperSize === 80
      ? new Uint8Array([LF, LF, LF, LF, ...ESC_POS_COMMANDS.FEED_AND_CUT])
      : new Uint8Array([LF, LF, LF, LF, LF, LF]);
  }
}

// ─── PrinterManager ───────────────────────────────────────────────────────────
export class PrinterManager {
  private escposGenerator: ESCPosGenerator;
  private debugLogs: string[] = [];
  private logCallbacks: Set<(logs: string[]) => void> = new Set();

  public isConnectedState   = localStorage.getItem('laughdry_printer_connected') === 'true';
  public connectedName      = localStorage.getItem('laughdry_printer_name') || '';
  public connectedAddress   = localStorage.getItem('laughdry_printer_address') || '';
  public activeConnectionType: ConnectionType = (localStorage.getItem('laughdry_connection_type') as ConnectionType) || 'bluetooth';
  public paperSize: PaperSize = (parseInt(localStorage.getItem('laughdry_paper_size') || '58') as PaperSize);

  constructor() { this.escposGenerator = new ESCPosGenerator(this.paperSize); }

  public subscribeLogs(cb: (logs: string[]) => void) {
    this.logCallbacks.add(cb);
    cb([...this.debugLogs]);
    return () => this.logCallbacks.delete(cb);
  }

  private addLog(step: string) {
    const msg = `[${new Date().toLocaleTimeString('id-ID')}] ${step}`;
    this.debugLogs.push(msg);
    if (this.debugLogs.length > 50) this.debugLogs.shift();
    console.log(`[PRINTER_LOG] ${step}`);
    this.logCallbacks.forEach(cb => cb([...this.debugLogs]));
  }

  public getLogs() { return this.debugLogs; }
  public clearLogs() { this.debugLogs = []; this.logCallbacks.forEach(cb => cb([])); }
  public isConnected() { return this.isConnectedState; }
  public setPaperSize(size: PaperSize) {
    this.paperSize = size;
    this.escposGenerator.setPaperSize(size);
  }

  public async connect(
    device: { name: string; address: string },
    connectionType: ConnectionType = 'bluetooth',
    paperSize: PaperSize = 58
  ): Promise<{ success: boolean; message: string }> {
    this.addLog(`🔗 Menghubungkan ke [${device.name}] via ${connectionType} (${paperSize}mm)`);
    this.activeConnectionType = connectionType;
    this.paperSize = paperSize;
    this.escposGenerator.setPaperSize(paperSize);
    localStorage.setItem('laughdry_connection_type', connectionType);
    localStorage.setItem('laughdry_paper_size', paperSize.toString());

    if (connectionType !== 'bluetooth') {
      this.isConnectedState = true;
      this.connectedName    = device.name;
      this.connectedAddress = device.address;
      localStorage.setItem('laughdry_printer_connected', 'true');
      localStorage.setItem('laughdry_printer_name', device.name);
      localStorage.setItem('laughdry_printer_address', device.address);
      return { success: true, message: `Terhubung ke ${connectionType} printer` };
    }

    try {
      const avail = await GlobalBluetoothManager.isBluetoothAvailable();
      if (avail.available && !avail.enabled) this.addLog('⚠️ Bluetooth mati, harap aktifkan.');
      const result = await GlobalBluetoothManager.connectDevice(device.address);
      if (!result?.success) throw new Error('Gagal menyambung via BluetoothManager');
      this.isConnectedState = true;
      this.connectedName    = result.name || device.name;
      this.connectedAddress = result.address || device.address;
      localStorage.setItem('laughdry_printer_connected', 'true');
      localStorage.setItem('laughdry_printer_name', this.connectedName);
      localStorage.setItem('laughdry_printer_address', this.connectedAddress);
      return { success: true, message: `Terhubung ke ${this.connectedName}` };
    } catch (err: any) {
      this.addLog(`❌ Gagal: ${err.message}`);
      return { success: false, message: err.message || 'Gagal menyambung' };
    }
  }

  public async disconnect(): Promise<void> {
    this.addLog('🔌 Disconnect...');
    try {
      if (this.activeConnectionType === 'bluetooth') await GlobalBluetoothManager.disconnectDevice();
    } catch (e) { console.warn('Disconnect failed:', e); }
    finally {
      this.isConnectedState = false;
      this.connectedName    = '';
      this.connectedAddress = '';
      localStorage.setItem('laughdry_printer_connected', 'false');
      localStorage.removeItem('laughdry_printer_name');
      localStorage.removeItem('laughdry_printer_address');
      this.addLog('Status: Terputus');
    }
  }

  public async reconnect(): Promise<boolean> {
    const addr  = localStorage.getItem('laughdry_printer_address');
    const name  = localStorage.getItem('laughdry_printer_name') || 'Printer';
    const type  = (localStorage.getItem('laughdry_connection_type') as ConnectionType) || 'bluetooth';
    const paper = (parseInt(localStorage.getItem('laughdry_paper_size') || '58') as PaperSize);
    if (!addr) return false;
    return (await this.connect({ name, address: addr }, type, paper)).success;
  }

  private async transmitRawData(bytes: Uint8Array): Promise<void> {
    this.addLog('Mengirim data');
    if (this.activeConnectionType === 'bluetooth' && this.connectedAddress) {
      await GlobalBluetoothManager.transmitRaw(this.connectedAddress, bytes);
    } else {
      this.addLog(`[MOCK] ${bytes.length} bytes`);
    }
    this.addLog('Flush');
    await new Promise(r => setTimeout(r, 500));
    this.addLog('Selesai');
  }

  public async testPrint(): Promise<void> {
    this.addLog('⚡ Test Print...');
    const gen = this.escposGenerator;
    const buf: number[] = [];
    const add = (a: Uint8Array) => buf.push(...Array.from(a));
    add(gen.init());
    add(gen.text('LAUGHDRY TEST PRINT\n', { align: 'center', bold: true, escSize: 'large' }));
    add(gen.text(`Kertas: ${this.paperSize}mm | ${this.activeConnectionType.toUpperCase()}\n`, { align: 'center' }));
    add(gen.line());
    add(gen.text('TEST ELEMEN STRUK\n', { align: 'center', bold: true }));
    add(gen.line());
    add(gen.itemRow('Cuci Kilat', '1.5 kg', 12000, 18000));
    add(gen.itemRow('Setrika Express', '1 Pcs', 5000, 5000));
    add(gen.line());
    add(gen.bold(true));
    add(gen.keyValue('TOTAL AKHIR', 'Rp23.000'));
    add(gen.bold(false));
    add(gen.line());
    add(gen.text('SIAP UNTUK TRANSAKSI!\n', { align: 'center', bold: true }));
    add(gen.feedAndCut());
    await this.transmitRawData(new Uint8Array(buf));
  }

  // ── printReceipt ────────────────────────────────────────────────────────────
  public async printReceipt(
    order: any,
    settings: any,
    cashierName: string,
    printMode: 'full' | 'inti' = 'full'
  ): Promise<void> {
    const effectivePaperSize: PaperSize = settings?.paperSize !== undefined && settings?.paperSize !== null
      ? resolvePaperSize(settings.paperSize)
      : resolvePaperSize(this.paperSize);
    this.paperSize = effectivePaperSize;
    const gen = this.escposGenerator;
    gen.setPaperSize(effectivePaperSize);
    const maxCols = gen.getMaxColumns();
    this.addLog(`📋 Cetak: ${order.invoiceNumber} (${printMode}, ${effectivePaperSize}mm/${maxCols} kol)`);
    const buf: number[] = [];
    const add = (a: Uint8Array) => buf.push(...Array.from(a));

    // ── Resolve element config ───────────────────────────────────────────────
    const elements: any[] = (settings.receiptElements?.length > 0)
      ? settings.receiptElements
      : DEFAULT_RECEIPT_ELEMENTS;

    const getEl = (id: string): any =>
      elements.find((e: any) => e.id === id)
      || DEFAULT_RECEIPT_ELEMENTS.find(e => e.id === id)
      || { isVisible: true, isVisibleInti: true, isBold: false, alignment: 'left', showPrefix: true, fontSize: 10 };

    const isVisible = (id: string): boolean => {
      const el = getEl(id);
      return printMode === 'inti'
        ? el.isVisible !== false && el.isVisibleInti !== false
        : el.isVisible !== false;
    };

    // ── Helpers formatting ───────────────────────────────────────────────────
    const applyEl = (el: any) => {
      const s = mapFontSizePxToEsc(el.fontSize || 10);
      if (el.alignment === 'center')     add(gen.align('center'));
      else if (el.alignment === 'right') add(gen.align('right'));
      else                               add(gen.align('left'));
      if (el.isBold)    add(gen.bold(true));
      if (s !== 'normal') add(gen.fontSizeCmd(s));
    };

    const resetEl = (el: any) => {
      const s = mapFontSizePxToEsc(el.fontSize || 10);
      if (s !== 'normal') add(gen.fontSizeCmd('normal'));
      if (el.isBold)      add(gen.bold(false));
      add(gen.align('left'));
    };

    const printEl = (id: string, content: string) => {
      if (!isVisible(id)) return;
      const el = getEl(id);
      const escSize = mapFontSizePxToEsc(el.fontSize || 10);
      const cols = (escSize === 'double-width' || escSize === 'large')
        ? Math.max(12, Math.floor(maxCols / 2))
        : maxCols;
      applyEl(el);
      const safeLines = wrapReceiptText(toSafeThermalAscii(content), cols);
      safeLines.forEach((line) => add(gen.stringToBytes(line + '\n')));
      resetEl(el);
    };

    const justify = (left: string, right: string, cols: number = maxCols): string => {
      const l = toSafeThermalAscii(left);
      const r = toSafeThermalAscii(right);
      const sp = cols - l.length - r.length;
      if (sp <= 0) {
        const maxLeft = Math.max(4, cols - r.length - 1);
        return l.substring(0, maxLeft) + ' ' + r;
      }
      return l + ' '.repeat(sp) + r;
    };

    const divider = createReceiptDividerTracker();
    const emitDividerBefore = (blockId: string) => {
      if (divider.shouldEmitBefore(blockId)) {
        add(gen.line());
      }
    };
    const emitDividerAfter = (blockId: string) => {
      if (divider.shouldEmitAfter(blockId)) {
        add(gen.line());
      }
    };

    // ════════════════════════════════════════════════════════════════════════
    // BUILD STRUK
    // ════════════════════════════════════════════════════════════════════════
    add(gen.init());

    // ── Logo header (fallback ke logoUrl utama jika logo header struk kosong) ──
    const headerLogoSrc = (settings.customReceiptHeaderLogoImg || settings.logoUrl || '').trim();
    if (settings.showHeaderLogoInReceipt !== false && headerLogoSrc) {
      this.addLog('🖼️ Memproses logo...');
      try {
        const resolvedLogo = await resolveMediaSource(headerLogoSrc);
        if (resolvedLogo) {
          const logoW = gen.getPaperSize() === 80 ? 300 : 200;
          const logoBytes = await base64ImageToEscPosRaster(resolvedLogo, logoW);
          if (logoBytes.length > 0) {
            add(gen.align('center'));
            add(logoBytes);
            add(new Uint8Array([LF]));
            add(gen.align('left'));
            this.addLog(`🖼️ Logo OK: ${logoBytes.length} bytes`);
          } else {
            this.addLog('⚠️ Raster logo kosong, dilewati.');
          }
        } else {
          this.addLog('⚠️ Media logo tidak ditemukan di cache/cloud.');
        }
      } catch { this.addLog('⚠️ Logo gagal, dilanjutkan.'); }
    }

    // ── Iterasi receiptElements sesuai urutan owner ──────────────────────────
    for (const elementConfig of elements) {
      const { id } = elementConfig;
      if (!isVisible(id)) continue;
      const el = getEl(id);

      switch (id) {

        // ── NAMA OUTLET ────────────────────────────────────────────────────
        // [FIX] Urutan: nama → alamat → telepon
        case 'outlet_name': {
          const headerName = (settings.customReceiptHeader || 'LAUGHDRY EXPRESS').toUpperCase();
          const escSize = mapFontSizePxToEsc(el.fontSize || 10);
          const headerCols = (escSize === 'double-width' || escSize === 'large')
            ? Math.max(12, Math.floor(maxCols / 2))
            : maxCols;
          applyEl(el);
          wrapReceiptText(toSafeThermalAscii(headerName), headerCols).forEach((line) => {
            add(gen.stringToBytes(line + '\n'));
          });
          resetEl(el);

          if (settings.branchAddress?.trim()) {
            add(gen.align('center'));
            wrapReceiptText(toSafeThermalAscii(settings.branchAddress.trim()), maxCols).forEach((line) => {
              add(gen.stringToBytes(line + '\n'));
            });
            add(gen.align('left'));
          }

          if (settings.showBranchPhone !== false && settings.branchPhone?.trim()) {
            add(gen.align('center'));
            wrapReceiptText(`TELP BRANCH: ${toSafeThermalAscii(settings.branchPhone.trim())}`, maxCols).forEach((line) => {
              add(gen.stringToBytes(line + '\n'));
            });
            add(gen.align('left'));
          }

          divider.markContent();
          emitDividerAfter('outlet_name');
          break;
        }

        // ── NOMOR NOTA ─────────────────────────────────────────────────────
        case 'invoice_number': {
          const prefix = el.showPrefix !== false ? 'Nota  : ' : '';
          printEl(id, `${prefix}${order.invoiceNumber}`);
          divider.markContent();
          break;
        }

        // ── NAMA PELANGGAN ─────────────────────────────────────────────────
        case 'customer_name': {
          const prefix = el.showPrefix !== false ? 'Cust  : ' : '';
          printEl(id, `${prefix}${order.customerName}`);
          divider.markContent();
          break;
        }

        // ── HP PELANGGAN ───────────────────────────────────────────────────
        case 'customer_phone': {
          if (!order.customerPhone?.trim()) break;
          if (settings.showCustomerPhoneInReceipt === false) break;
          const prefix = el.showPrefix !== false ? 'Telp  : ' : '';
          printEl(id, `${prefix}${order.customerPhone}`);
          divider.markContent();
          break;
        }

        // ── TANGGAL ────────────────────────────────────────────────────────
        case 'order_date': {
          const tgl    = formatSafeReceiptDate(order.createdAt);
          const prefix = el.showPrefix !== false ? 'Tgl   : ' : '';
          printEl(id, `${prefix}${tgl}`);
          divider.markContent();
          break;
        }

        // ── INFO KASIR ─────────────────────────────────────────────────────
        case 'cashier_info': {
          if (settings.showCashierNameInReceipt === false) break;
          const prefix = el.showPrefix !== false ? 'Kasir : ' : '';
          printEl(id, `${prefix}${cashierName || order.cashierName || 'Karyawan'}`);
          divider.markContent();
          break;
        }

        // ── STATUS PEMBAYARAN & SELESAI (selaras dengan preview Owner & Kasir) ─
        case 'order_status': {
          applyEl(el);
          const showPfx = el.showPrefix !== false;
          const isLunasOrDP = order.paymentStatus === 'Lunas' || order.paymentStatus === 'Bayar DP';
          const statusLabel = (order.paymentStatus || 'Belum Lunas').toUpperCase();
          const statusText = isLunasOrDP && order.paymentMethod
            ? `${statusLabel} via ${order.paymentMethod}`
            : statusLabel;
          add(gen.stringToBytes((showPfx ? 'Status: ' : '') + statusText + '\n'));

          if (order.status === 'Selesai' || order.completedAt) {
            const doneTs = formatSafeReceiptDate(order.completedAt || order.updatedAt || order.createdAt);
            add(gen.stringToBytes((showPfx ? 'Selesai: ' : '') + doneTs + '\n'));
          }

          resetEl(el);
          divider.markContent();
          break;
        }

        // ── ESTIMASI AMBIL ─────────────────────────────────────────────────
        case 'estimated_time': {
          if (!order.estimatedCompletion) break;
          if (settings.showEstimatedCompletion === false) break;
          const est    = formatSafeReceiptDate(order.estimatedCompletion);
          const prefix = el.showPrefix !== false ? 'Estim : ' : '';
          printEl(id, `${prefix}${est}`);
          divider.markContent();
          break;
        }

        // ── AROMA PARFUM ───────────────────────────────────────────────────
        case 'perfume_fragrance': {
          const parfumVal = (order.perfume || '').trim();
          if (!parfumVal) break;
          const prefix = el.showPrefix !== false ? 'Aroma : ' : '';
          printEl(id, `${prefix}${parfumVal.toUpperCase()}`);
          divider.markContent();
          break;
        }

        // ── DAFTAR ITEM ────────────────────────────────────────────────────
        case 'item_list': {
          emitDividerBefore('item_list');
          const items = order.items || [];
          if (items.length > 0) {
            items.forEach((it: any) => {
              add(gen.itemRow(
                it.serviceName || it.name || 'Layanan',
                it.billedQty ?? it.quantity ?? it.qty ?? 1,
                Math.round(Number(it.price || 0)),
                Math.round(Number(it.subtotal || it.amount || 0)),
                it.unit || ''
              ));
            });
          } else {
            add(gen.keyValue('Layanan Laundry', formatReceiptRupiah(order.totalAmount || 0)));
          }
          divider.markContent();
          break;
        }

        // ── INFORMASI DISKON ───────────────────────────────────────────────
        case 'discount_info': {
          const { lines, totalDiscount } = getOrderDiscountDetails(order);
          if (totalDiscount <= 0) break;
          applyEl(el);
          if (el.showPrefix !== false) {
            add(gen.stringToBytes('RINCIAN DISKON:\n'));
          }
          if (lines.length > 0) {
            lines.forEach((d) => {
              const label = d.label.length > 18 ? d.label.substring(0, 18) : d.label;
              add(gen.stringToBytes(justify(label, `-${formatReceiptRupiah(d.amount)}`) + '\n'));
            });
            if (lines.length > 1) {
              add(gen.stringToBytes(justify('Total Diskon', `-${formatReceiptRupiah(totalDiscount)}`) + '\n'));
            }
          } else {
            add(gen.stringToBytes(justify('Total Diskon', `-${formatReceiptRupiah(totalDiscount)}`) + '\n'));
          }
          resetEl(el);
          divider.markContent();
          break;
        }

        // ── TOTAL TAGIHAN ──────────────────────────────────────────────────
        case 'total_charge': {
          emitDividerBefore('total_charge');
          const { lines, totalDiscount, subtotal, finalTotal } = getOrderDiscountDetails(order);
          const hasDiscountEl = elements.some((item: any) => item.id === 'discount_info') && isVisible('discount_info');
          const showPfx = el.showPrefix !== false;

          if (totalDiscount > 0) {
            add(gen.stringToBytes(justify('SUBTOTAL:', formatReceiptRupiah(subtotal)) + '\n'));
            if (!hasDiscountEl) {
              if (lines.length > 0) {
                lines.forEach((d) => {
                  const label = d.label.length > 18 ? d.label.substring(0, 18) : d.label;
                  add(gen.stringToBytes(justify(label, `-${formatReceiptRupiah(d.amount)}`) + '\n'));
                });
              } else {
                add(gen.stringToBytes(justify('Total Diskon', `-${formatReceiptRupiah(totalDiscount)}`) + '\n'));
              }
            }
          }

          const totalEscSize = mapFontSizePxToEsc(el.fontSize || 10);
          const totalCols = (totalEscSize === 'double-width' || totalEscSize === 'large')
            ? Math.max(12, Math.floor(maxCols / 2))
            : maxCols;
          const totalValStr = formatReceiptRupiah(finalTotal);
          applyEl(el);
          if (showPfx) {
            add(gen.stringToBytes(justify('TOTAL BIAYA:', totalValStr, totalCols) + '\n'));
          } else {
            add(gen.align(el.alignment || 'center'));
            add(gen.stringToBytes(totalValStr + '\n'));
          }
          resetEl(el);

          const dpVal = Math.round(Number(order.paidAmount ?? order.downPaymentAmount ?? 0));
          const remaining = Math.max(0, Math.round(Number(order.remainingAmount ?? (finalTotal - dpVal))));
          const paidStateText = order.paymentStatus === 'Lunas'
            ? 'LUNAS (Rp 0)'
            : order.paymentStatus === 'Bayar DP'
              ? `DP (Sisa ${formatReceiptRupiah(remaining)})`
              : `BILL (${formatReceiptRupiah(finalTotal)})`;
          if (showPfx) {
            add(gen.stringToBytes(justify('PAID STATE:', paidStateText) + '\n'));
          } else {
            add(gen.align(el.alignment || 'center'));
            add(gen.stringToBytes(paidStateText + '\n'));
            add(gen.align('left'));
          }

          if (order.paymentStatus === 'Bayar DP') {
            add(gen.stringToBytes(justify('BAYAR DP:', formatReceiptRupiah(dpVal)) + '\n'));
            add(gen.bold(true));
            add(gen.stringToBytes(justify('SISA TAGIHAN:', formatReceiptRupiah(remaining)) + '\n'));
            add(gen.bold(false));
          }

          if (settings.showNotesInReceipt !== false) {
            const notesVal = toSafeThermalAscii((order.notes || '').trim());
            if (notesVal) {
              wrapReceiptText(`Notes: "${notesVal}"`, maxCols).forEach((line) => {
                add(gen.stringToBytes(line + '\n'));
              });
            }
          }

          add(gen.align('left'));
          divider.markContent();
          break;
        }

        // ── POIN MEMBER ────────────────────────────────────────────────────
        case 'member_points': {
          if (settings.showPointsInReceipt === false) break;
          const pts    = order.pointsEarned ?? Math.floor((order.totalAmount || 0) / 10000);
          const showPfx = el.showPrefix !== false;
          applyEl(el);
          if (showPfx) {
            add(gen.stringToBytes(justify('POIN MEMBER:', `+${pts} Poin`) + '\n'));
          } else {
            add(gen.align(el.alignment || 'center'));
            add(gen.stringToBytes(`+${pts} Poin\n`));
          }
          resetEl(el);
          divider.markContent();
          break;
        }

        // ── FOOTER / SYARAT ────────────────────────────────────────────────
        case 'footer_terms': {
          if (settings.showTermsInReceipt === false) break;
          emitDividerBefore('footer_terms');
          const footer = (settings.customReceiptFooter || 'TERIMA KASIH ATAS KUNJUNGAN ANDA!\nSIMPAN STRUK INI SEBAGAI BUKTI.').trim();
          const fEsc = mapFontSizePxToEsc(el.fontSize || 10);
          const fCols = (fEsc === 'double-width' || fEsc === 'large')
            ? Math.max(12, Math.floor(maxCols / 2))
            : maxCols;
          applyEl(el);
          wrapReceiptText(toSafeThermalAscii(footer), fCols).forEach((line) => {
            add(gen.stringToBytes(line + '\n'));
          });
          resetEl(el);
          divider.markContent();
          break;
        }

        // ── PESAN WA TEMPLATE / CRM ─────────────────────────────────────────
        case 'whatsapp_template': {
          const templates = LaughDryDatabase.getTemplates();
          const tmpl = templates.find(t => t.category === 'nota_layanan') || templates[0];
          if (tmpl && tmpl.body) {
            emitDividerBefore('whatsapp_template');
            const dbCustomer = order.customerName || 'Pelanggan';
            const isLunasOrDP = order.paymentStatus === 'Lunas' || order.paymentStatus === 'Bayar DP';
            const { lines, totalDiscount, finalTotal } = getOrderDiscountDetails(order);
            const discountInfoText = totalDiscount > 0
              ? (lines.length > 0
                  ? lines.map(d => `${d.label}: -Rp ${d.amount.toLocaleString('id-ID')}`).join(', ')
                  : `-Rp ${totalDiscount.toLocaleString('id-ID')}`)
              : 'Tidak ada diskon';
            const qtyText = (order.items || [])
              .map((i: any) => `${i.billedQty ?? i.quantity ?? i.qty ?? 1}`)
              .join(' + ');
            const paidVal = Math.round(Number(order.paidAmount ?? order.downPaymentAmount ?? 0));
            const remaining = Math.max(0, Math.round(Number(order.remainingAmount ?? (finalTotal - paidVal))));
            const paymentDueText = order.paymentStatus === 'Lunas'
              ? 'Lunas / Rp 0'
              : order.paymentStatus === 'Bayar DP'
                ? `Sisa Rp ${remaining.toLocaleString('id-ID')}`
                : `Rp ${finalTotal.toLocaleString('id-ID')}`;
            const trackingUrl = LaughDryDatabase.getTrackingUrl(order, order.invoiceNumber);

            const waText = tmpl.body
              .replace(/\{\{customer_name\}\}/g, dbCustomer)
              .replace(/\{\{invoice_number\}\}/g, order.invoiceNumber)
              .replace(/\{\{total_amount\}\}/g, `Rp ${finalTotal.toLocaleString('id-ID')}`)
              .replace(/\{\{services_list\}\}/g, (order.items || []).map((i: any) => i.serviceName).join(', '))
              .replace(/\{\{total_quantity\}\}/g, qtyText)
              .replace(/\{\{discount_info\}\}/g, discountInfoText)
              .replace(/\{\{diskon\}\}/g, discountInfoText)
              .replace(/\{\{total_diskon\}\}/g, totalDiscount > 0 ? `-Rp ${totalDiscount.toLocaleString('id-ID')}` : 'Rp 0')
              .replace(/\{\{payment_method\}\}/g, isLunasOrDP ? (order.paymentMethod || 'Cash') : '-')
              .replace(/\{\{payment_status\}\}/g, order.paymentStatus || 'Lunas')
              .replace(/\{\{payment_due\}\}/g, paymentDueText)
              .replace(/\{\{estimated_completion\}\}/g, formatSafeReceiptDate(order.estimatedCompletion))
              .replace(/\{\{perfume\}\}/g, order.perfume || 'Biasa / Tanpa Parfum')
              .replace(/\{\{branch_name\}\}/g, settings.branchName || 'LaughDry POS')
              .replace(/\{\{branch_address\}\}/g, settings.branchAddress || '')
              .replace(/\{\{tracking_url\}\}/g, trackingUrl);

            applyEl(el);
            if (el.showPrefix !== false) {
              add(gen.stringToBytes('PESAN WA CRM / NOTA:\n'));
            }
            wrapReceiptText(toSafeThermalAscii(waText), maxCols).forEach((line) => {
              add(gen.stringToBytes(line + '\n'));
            });
            resetEl(el);
            divider.markContent();
          }
          break;
        }

        default: break;
      }
    }

    // ── CUSTOM RECEIPT PROMO FOOTER (selaras dengan preview Owner & Kasir) ────
    if (settings.customReceiptPromo?.trim()) {
      emitDividerBefore('promo_footer');
      add(gen.align('center'));
      add(gen.bold(true));
      wrapReceiptText(`PROMO: ${toSafeThermalAscii(settings.customReceiptPromo.trim())}`, maxCols).forEach((line) => {
        add(gen.stringToBytes(line + '\n'));
      });
      add(gen.bold(false));
      add(gen.align('left'));
      divider.markContent();
    }

    // ── QRIS dari settings (tidak hardcoded) ─────────────────────────────────
    const qrisType = settings.qrisType || 'none';

    if (qrisType === 'static' && settings.qrisStaticQrUrl) {
      this.addLog('📱 Memproses QRIS statis...');
      try {
        const resolvedQris = await resolveMediaSource(settings.qrisStaticQrUrl);
        if (resolvedQris) {
          const qrisW = gen.getPaperSize() === 80 ? 250 : 180;
          const qrisBytes = await base64ImageToEscPosRaster(resolvedQris, qrisW);
          if (qrisBytes.length > 0) {
            emitDividerBefore('qris_block');
            add(gen.align('center'));
            add(gen.bold(true));
            add(gen.stringToBytes('SCAN QRIS UNTUK PEMBAYARAN\n'));
            add(gen.bold(false));
            add(qrisBytes);
            add(new Uint8Array([LF]));
            if (settings.qrisMerchantId?.trim()) {
              add(gen.stringToBytes(`ID: ${settings.qrisMerchantId.trim()}\n`));
            }
            add(gen.align('left'));
            divider.markContent();
            this.addLog(`📱 QRIS statis OK: ${qrisBytes.length} bytes`);
          }
        }
      } catch { this.addLog('⚠️ QRIS gagal diproses.'); }

    } else if (qrisType === 'dynamic' && settings.qrisMerchantId?.trim()) {
      emitDividerBefore('qris_block');
      add(gen.align('center'));
      add(gen.bold(true));
      add(gen.stringToBytes('PEMBAYARAN QRIS\n'));
      add(gen.bold(false));
      add(gen.stringToBytes(`Merchant ID:\n${settings.qrisMerchantId.trim()}\n`));
      add(gen.stringToBytes('Scan via aplikasi mobile banking\natau dompet digital Anda.\n'));
      add(gen.align('left'));
      divider.markContent();
    }
    // qrisType === 'none': tidak cetak apapun

    add(gen.feedAndCut());
    await this.transmitRawData(new Uint8Array(buf));
  }
}

export const GlobalPrinterManager = new PrinterManager();
