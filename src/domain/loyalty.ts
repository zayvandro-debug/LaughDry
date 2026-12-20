/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import type { Order, OrderItem, SystemSettings } from '../types';
import { isKiloanItem, roundQty, toIntRupiah } from './pricing';

export const DEFAULT_POINTS_MULTIPLIER = 10000;
export const DEFAULT_POINTS_VALUE = 100;
export const DEFAULT_STAMPS_PER_FREE_WASH = 10;
export const DEFAULT_FREE_WASH_KG = 3;

export interface LoyaltySettingsLike {
  pointsMultiplier?: number;
  pointsValue?: number;
  loyaltyStampsPerFreeWash?: number;
  loyaltyFreeKg?: number;
}

export function getLoyaltyConfig(settings?: LoyaltySettingsLike | Partial<SystemSettings>) {
  const multiplier =
    settings?.pointsMultiplier && settings.pointsMultiplier > 0
      ? toIntRupiah(settings.pointsMultiplier)
      : DEFAULT_POINTS_MULTIPLIER;
  const pointsValue =
    settings?.pointsValue !== undefined && settings.pointsValue >= 0
      ? toIntRupiah(settings.pointsValue)
      : DEFAULT_POINTS_VALUE;
  const stampsPerFreeWash =
    settings?.loyaltyStampsPerFreeWash && settings.loyaltyStampsPerFreeWash > 0
      ? Math.max(1, Math.round(settings.loyaltyStampsPerFreeWash))
      : DEFAULT_STAMPS_PER_FREE_WASH;
  const freeKg =
    settings?.loyaltyFreeKg && settings.loyaltyFreeKg > 0
      ? roundQty(settings.loyaltyFreeKg)
      : DEFAULT_FREE_WASH_KG;

  return { multiplier, pointsValue, stampsPerFreeWash, freeKg };
}

/**
 * Calculate loyalty points earned from an order's payable total (integer IDR).
 */
export function calcEarnedPoints(
  orderTotalRupiah: number,
  settings?: LoyaltySettingsLike | Partial<SystemSettings>
): number {
  const safeTotal = Math.max(0, toIntRupiah(orderTotalRupiah));
  const { multiplier } = getLoyaltyConfig(settings);
  if (safeTotal <= 0 || multiplier <= 0) return 0;
  return Math.floor(safeTotal / multiplier);
}

/**
 * Calculate the loyalty free-wash discount (default: 10 stamps = free up to 3 kg kiloan).
 * Returns 0 if no kiloan item exists in the cart, automatically cancelling invalid redemptions.
 */
export function calcFreeWashDiscount(
  items: OrderItem[],
  settings?: LoyaltySettingsLike | Partial<SystemSettings>
): { discountAmount: number; eligibleKg: number; unitPrice: number; serviceName: string | null } {
  const { freeKg } = getLoyaltyConfig(settings);
  const kiloanItems = (items || []).filter((it) => isKiloanItem(it) && toIntRupiah(it.price) > 0);
  if (kiloanItems.length === 0) {
    return { discountAmount: 0, eligibleKg: 0, unitPrice: 0, serviceName: null };
  }

  // Pick the cheapest kiloan line so the discount never exceeds real item cost unpredictably
  const bestItem = kiloanItems.reduce((lowest, cur) =>
    toIntRupiah(cur.price) < toIntRupiah(lowest.price) ? cur : lowest
  );

  const itemBilledQty =
    bestItem.billedQty !== undefined && bestItem.billedQty > 0
      ? roundQty(bestItem.billedQty)
      : Math.max(freeKg, roundQty(bestItem.actualQty ?? bestItem.quantity));

  const eligibleKg = Math.min(freeKg, itemBilledQty);
  const unitPrice = toIntRupiah(bestItem.price);
  const discountAmount = Math.round(eligibleKg * unitPrice);

  return {
    discountAmount,
    eligibleKg,
    unitPrice,
    serviceName: bestItem.serviceName || null,
  };
}

export function canRedeemFreeWash(
  customerPoints: number,
  items: OrderItem[],
  settings?: LoyaltySettingsLike | Partial<SystemSettings>
): boolean {
  const { stampsPerFreeWash } = getLoyaltyConfig(settings);
  if ((Math.floor(Number(customerPoints) || 0)) < stampsPerFreeWash) return false;
  return calcFreeWashDiscount(items, settings).discountAmount > 0;
}

export function computeRedeemPointsCost(
  settings?: LoyaltySettingsLike | Partial<SystemSettings>
): number {
  return getLoyaltyConfig(settings).stampsPerFreeWash;
}

/**
 * Calculate net loyalty point adjustment required when an order is voided/refunded.
 * Earned points are subtracted back, redeemed points are restored to the customer.
 */
export function calcOrderPointsReversal(
  order: Pick<Order, 'pointsEarned' | 'pointsRedeemed'>
): { earnedToDeduct: number; redeemedToRestore: number; netDelta: number } {
  const earnedToDeduct = Math.max(0, Math.floor(Number(order.pointsEarned) || 0));
  const redeemedToRestore = Math.max(0, Math.floor(Number(order.pointsRedeemed) || 0));
  return {
    earnedToDeduct,
    redeemedToRestore,
    netDelta: redeemedToRestore - earnedToDeduct,
  };
}

export function formatStampProgress(
  points: number,
  settings?: LoyaltySettingsLike | Partial<SystemSettings>
): { currentStamps: number; targetStamps: number; availableVouchers: number } {
  const { stampsPerFreeWash } = getLoyaltyConfig(settings);
  const safePoints = Math.max(0, Math.floor(Number(points) || 0));
  return {
    currentStamps: safePoints % stampsPerFreeWash,
    targetStamps: stampsPerFreeWash,
    availableVouchers: Math.floor(safePoints / stampsPerFreeWash),
  };
}
