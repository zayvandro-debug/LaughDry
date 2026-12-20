import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createReceiptDividerTracker,
  getSafeDividerColumns,
  RECEIPT_DEFAULT_ELEMENTS,
} from '../src/domain/receiptLayout';

test('getSafeDividerColumns returns non-wrapping widths for 58mm and 80mm thermal paper', () => {
  assert.equal(getSafeDividerColumns(58), 30);
  assert.equal(getSafeDividerColumns(80), 46);
  assert.equal(getSafeDividerColumns(), 30);
});

test('RECEIPT_DEFAULT_ELEMENTS includes discount_info and whatsapp_template in expected order', () => {
  const ids = RECEIPT_DEFAULT_ELEMENTS.map((el) => el.id);
  assert.ok(ids.includes('outlet_name'));
  assert.ok(ids.includes('item_list'));
  assert.ok(ids.includes('discount_info'));
  assert.ok(ids.includes('total_charge'));
  assert.ok(ids.includes('whatsapp_template'));
  assert.ok(ids.indexOf('discount_info') < ids.indexOf('total_charge'));
});

test('createReceiptDividerTracker prevents leading, consecutive, and trailing duplicate dividers', () => {
  const tracker = createReceiptDividerTracker();
  const emitted: string[] = [];

  // Leading divider before any content must NOT emit
  assert.equal(tracker.shouldEmitBefore('item_list'), false);

  // Outlet name -> single divider after
  tracker.markContent();
  emitted.push('outlet_name');
  if (tracker.shouldEmitAfter('outlet_name')) emitted.push('---');

  // If item_list immediately follows outlet_name, must NOT emit a second divider
  if (tracker.shouldEmitBefore('item_list')) emitted.push('---');
  tracker.markContent();
  emitted.push('item_list');

  // total_charge after item_list -> single divider
  if (tracker.shouldEmitBefore('total_charge')) emitted.push('---');
  tracker.markContent();
  emitted.push('total_charge');

  // footer_terms -> single divider
  if (tracker.shouldEmitBefore('footer_terms')) emitted.push('---');
  tracker.markContent();
  emitted.push('footer_terms');

  // promo_footer -> single divider
  if (tracker.shouldEmitBefore('promo_footer')) emitted.push('---');
  tracker.markContent();
  emitted.push('promo_footer');

  // qris_block -> single divider
  if (tracker.shouldEmitBefore('qris_block')) emitted.push('---');
  tracker.markContent();
  emitted.push('qris_block');

  // Ensure no two consecutive dividers and neither first nor last item is a divider
  assert.notEqual(emitted[0], '---');
  assert.notEqual(emitted[emitted.length - 1], '---');
  for (let i = 1; i < emitted.length; i++) {
    assert.equal(
      emitted[i] === '---' && emitted[i - 1] === '---',
      false,
      `Found consecutive dividers at index ${i}: ${JSON.stringify(emitted)}`,
    );
  }
  assert.deepEqual(emitted, [
    'outlet_name',
    '---',
    'item_list',
    '---',
    'total_charge',
    '---',
    'footer_terms',
    '---',
    'promo_footer',
    '---',
    'qris_block',
  ]);
});
