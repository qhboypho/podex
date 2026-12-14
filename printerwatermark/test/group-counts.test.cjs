const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const context = {};
vm.createContext(context);
for (const name of ['pdf-metadata.js', 'group-counts.js']) vm.runInContext(fs.readFileSync(path.join(__dirname, '../viewer/', name), 'utf8'), context);
vm.runInContext('globalThis.buildCounts = pages => PWGroupCounts.build(pages, cleanBaseSku, getSizeRank);', context);
const row = (qty = 1, size = 'M', variant = 'Gió khoá thường', product = 'Áo gió') => ({ qty, size, variant, product });
test('first and last labels receive totals; labels between them remain unchanged', () => {
  const pages = [1, 2, 3].map(n => ({ orderId: String(n), groupCountRows: [row()] }));
  const counts = context.buildCounts(pages);
  assert.deepEqual(Array.from(counts.get(pages[0])), [3]);
  assert.deepEqual(Array.from(counts.get(pages[2])), [3]); assert.equal(counts.has(pages[1]), false); assert.equal(counts.size, 2);
  assert.equal(context.buildCounts(pages.slice(0, 2)).size, 0);
  pages[0].groupCountRows[0].qty = 2;
  assert.deepEqual(Array.from(context.buildCounts(pages).get(pages[0])), [4]);
});
test('different SKU, size or product must not be added to the same total', () => {
  const pages = [row(3), row(1, 'L'), row(2, 'M', 'Gió khoá sắt'), row(2, 'M', 'Gió khoá thường', 'Áo khác')]
    .map((r, i) => ({ orderId: String(i), groupCountRows: [r] }));
  const counts = context.buildCounts(pages);
  assert.equal(counts.size, 1); assert.deepEqual(Array.from(counts.get(pages[0])), [3]);
});
test('only first product contributes; repeated continuation is counted only once per order', () => {
  const pages = [{ orderId: 'A', groupCountRows: [row(2), row(1, 'L')] },
    { orderId: 'A', groupCountRows: [row(2)] }, { orderId: 'B', groupCountRows: [row(1), row(2, 'L')] }];
  const counts = context.buildCounts(pages);
  assert.deepEqual(Array.from(counts.get(pages[0])), [3]); assert.deepEqual(Array.from(counts.get(pages[2])), [3]); assert.equal(counts.size, 2);
  const reversed = [pages[2], pages[0], pages[1]];
  assert.deepEqual(Array.from(context.buildCounts(reversed).get(pages[2])), [3]);
});
test('secondary SKU on a continuation page is excluded even if its own quantity meets threshold', () => {
  const pages = [{ orderId: 'A', carrier: 'J&T Express', groupCountRows: [row(1)] },
    { orderId: 'A', carrier: 'J&T Express', groupCountRows: [row(5, 'L', 'SKU thứ hai')] }];
  assert.equal(context.buildCounts(pages).size, 0);
});
test('a single GHN label cannot receive totals from five matching J&T labels', () => {
  const ghn = { orderId: 'GHN-1', carrier: 'Giao Hàng Nhanh', groupCountRows: [row()] };
  const jt = [1, 2, 3, 4, 5].map(n => ({ orderId: 'JT-' + n, carrier: 'J&T Express', groupCountRows: [row()] }));
  const counts = context.buildCounts([ghn, ...jt]);
  assert.equal(counts.has(ghn), false);
  assert.deepEqual(Array.from(counts.get(jt[0])), [5]);
  assert.deepEqual(Array.from(counts.get(jt[4])), [5]);
  assert.equal(counts.size, 2);
});
test('one order containing three units prints the total only once', () => {
  const first = { orderId: 'A', groupCountRows: [row(3)] };
  const continuation = { orderId: 'A', groupCountRows: [row(3)] };
  const counts = context.buildCounts([first, continuation]);
  assert.equal(counts.size, 1); assert.deepEqual(Array.from(counts.get(first)), [3]);
});
test('carrier totals independently meet the threshold, without combining unknown carrier pages', () => {
  const pages = [
    { orderId: 'A', carrier: 'Giao Hàng Nhanh', groupCountRows: [row(3)] },
    { orderId: 'B', carrier: 'J&T Express', groupCountRows: [row(4)] },
    { orderId: 'C', carrier: '', groupCountRows: [row(1)] }
  ];
  const counts = context.buildCounts(pages);
  assert.deepEqual(Array.from(counts.get(pages[0])), [3]);
  assert.deepEqual(Array.from(counts.get(pages[1])), [4]);
  assert.equal(counts.has(pages[2]), false);
});
