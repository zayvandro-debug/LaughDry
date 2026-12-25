/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { Order, OrderStatus, Service } from '../types';

export const STANDARD_WORKFLOW_STEPS: OrderStatus[] = [
  OrderStatus.ANTRI,
  OrderStatus.DICUCI,
  OrderStatus.DISETRIKA_DILIPAT,
  OrderStatus.DIKEMAS,
  OrderStatus.SIAP_DIAMBIL,
  OrderStatus.SELESAI,
];

function normalizeServiceLabel(value?: string | null): string {
  return (value || '').trim().toLowerCase().replace(/\s+/g, ' ');
}

function stripPromiseSuffix(value?: string | null): string {
  const norm = normalizeServiceLabel(value);
  if (!norm) return '';
  return norm.split(/\s*[-–—(]\s*/)[0].trim();
}

function findMatchingService(
  item: { serviceId?: string; serviceName?: string },
  services: Service[]
): Service | undefined {
  if (!Array.isArray(services) || services.length === 0) return undefined;

  if (item.serviceId) {
    const byId = services.find((s) => s.id === item.serviceId);
    if (byId) return byId;
  }

  const itemNameNorm = normalizeServiceLabel(item.serviceName);
  if (!itemNameNorm) return undefined;

  // Exact match on name or "name-promiseName" / "name - promiseName" / "name (promiseName)"
  const exact = services.find((s) => {
    const sName = normalizeServiceLabel(s.name);
    const pName = normalizeServiceLabel(s.promiseName);
    if (sName === itemNameNorm) return true;
    if (pName) {
      if (`${sName}-${pName}` === itemNameNorm) return true;
      if (`${sName} - ${pName}` === itemNameNorm) return true;
      if (`${sName} (${pName})` === itemNameNorm) return true;
    }
    return false;
  });
  if (exact) return exact;

  // Base name fallback (e.g., "Setrika Saja-Reguler" -> "Setrika Saja")
  const itemBase = stripPromiseSuffix(item.serviceName);
  if (itemBase) {
    const byBase = services.find((s) => normalizeServiceLabel(s.name) === itemBase);
    if (byBase) return byBase;
  }

  return undefined;
}

/**
 * Resolve the effective ordered workflow steps for an order from its items' services.
 * If all matched items explicitly omit OrderStatus.DICUCI (e.g. "Setrika Saja"),
 * DICUCI will NOT be included in the returned workflow.
 */
export function resolveOrderWorkflowSteps(
  order: Pick<Order, 'items'> | null | undefined,
  services: Service[]
): OrderStatus[] {
  const items = order?.items || [];
  if (items.length === 0 || !Array.isArray(services) || services.length === 0) {
    return [...STANDARD_WORKFLOW_STEPS];
  }

  const matchedCustomWorkflows: OrderStatus[][] = [];
  let hasMatchedServiceWithoutCustom = false;

  for (const item of items) {
    const matched = findMatchingService(item, services);
    if (!matched) continue;
    if (Array.isArray(matched.workflowSteps) && matched.workflowSteps.length > 0) {
      matchedCustomWorkflows.push(matched.workflowSteps as OrderStatus[]);
    } else {
      hasMatchedServiceWithoutCustom = true;
    }
  }

  // If no custom workflow exists on any matched service (or an unmatched item uses default), fall back to standard
  if (matchedCustomWorkflows.length === 0 || hasMatchedServiceWithoutCustom) {
    return [...STANDARD_WORKFLOW_STEPS];
  }

  // Union all matched items' workflow steps in standard lifecycle order
  const allowedSteps = new Set<OrderStatus>();
  for (const wf of matchedCustomWorkflows) {
    for (const step of wf) {
      allowedSteps.add(step);
    }
  }

  const ordered = STANDARD_WORKFLOW_STEPS.filter((step) => allowedSteps.has(step));
  if (ordered.length === 0) {
    return [...STANDARD_WORKFLOW_STEPS];
  }

  // Preserve any custom step order if the caller had a single service with non-standard steps
  if (matchedCustomWorkflows.length === 1) {
    return [...matchedCustomWorkflows[0]];
  }

  return ordered;
}

export function orderIncludesWashStage(
  order: Pick<Order, 'items'> | null | undefined,
  services: Service[]
): boolean {
  return resolveOrderWorkflowSteps(order, services).includes(OrderStatus.DICUCI);
}

export function getNextWorkflowStep(
  order: Pick<Order, 'status' | 'items'> | null | undefined,
  services: Service[]
): {
  nextStatus: OrderStatus | null;
  steps: OrderStatus[];
  includesWash: boolean;
} {
  const steps = resolveOrderWorkflowSteps(order, services);
  const includesWash = steps.includes(OrderStatus.DICUCI);
  if (!order) {
    return { nextStatus: null, steps, includesWash };
  }

  const curStatus = order.status;
  if (curStatus === OrderStatus.DISERAHKAN_BELUM_LUNAS) {
    return { nextStatus: OrderStatus.SELESAI, steps, includesWash };
  }

  const curIdx = steps.indexOf(curStatus);
  if (curIdx !== -1 && curIdx < steps.length - 1) {
    return { nextStatus: steps[curIdx + 1], steps, includesWash };
  }

  // If current status is not in the custom workflow list, jump forward to the nearest subsequent step in that workflow
  const stdCurIdx = STANDARD_WORKFLOW_STEPS.indexOf(curStatus);
  if (stdCurIdx !== -1) {
    for (let i = stdCurIdx + 1; i < STANDARD_WORKFLOW_STEPS.length; i++) {
      const candidate = STANDARD_WORKFLOW_STEPS[i];
      if (steps.includes(candidate)) {
        return { nextStatus: candidate, steps, includesWash };
      }
    }
  }

  return { nextStatus: null, steps, includesWash };
}

export function getNextStepActionLabel(
  currentStatus: OrderStatus,
  nextStatus: OrderStatus | null
): string {
  if (currentStatus === OrderStatus.DISERAHKAN_BELUM_LUNAS) {
    return 'Lunasi & Selesai 💳';
  }
  switch (nextStatus) {
    case OrderStatus.DICUCI:
      return 'Cuci 💦';
    case OrderStatus.DISETRIKA_DILIPAT:
      return 'Setrika/Lipat 👔';
    case OrderStatus.DIKEMAS:
      return 'Kemas 📦';
    case OrderStatus.SIAP_DIAMBIL:
      return 'Siap Ambil ✅';
    case OrderStatus.SELESAI:
      return 'Serahkan 🎉';
    default:
      return '';
  }
}
