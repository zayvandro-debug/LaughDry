/**
 * ESC/POS Command Helper Utility for 58mm Thermal Printers
 * Re-exports real ESC/POS generation utilities.
 * Note: simulated connectBluetooth() has been removed for production integrity.
 * Use src/lib/printerManager.ts for actual hardware Bluetooth/BLE connections.
 */

import {
  ReceiptItem,
  ReceiptData,
  ESC_POS_COMMANDS,
  stringToBytes,
  formatKeyValue,
  formatItemRow,
  convertJsonToEscPos,
  uint8ArrayToBase64,
  mapOrderToReceiptData
} from './escPosGenerator';
import { convertHtmlToEscPos } from './htmlEscposCompiler';

export type { ReceiptItem, ReceiptData };

export {
  ESC_POS_COMMANDS,
  stringToBytes,
  formatKeyValue,
  formatItemRow,
  convertJsonToEscPos,
  uint8ArrayToBase64,
  mapOrderToReceiptData,
  convertHtmlToEscPos
};
