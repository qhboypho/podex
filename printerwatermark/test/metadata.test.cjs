const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const viewerPath = path.join(__dirname, '../viewer');
const original = fs.readFileSync(path.join(viewerPath, 'viewer.js'), 'utf8');
const extracted = path.join(viewerPath, 'pdf-metadata.js');
const source = fs.existsSync(extracted) ? fs.readFileSync(extracted, 'utf8') :
  original.slice(original.indexOf('function extractTableColumnsFromItems('), original.indexOf('let metadataScanned')) +
  original.slice(original.indexOf('function getSizeRank('), original.indexOf('async function ensurePagesMetadataScanned('));
const ctx = {};
vm.createContext(ctx);
vm.runInContext(source, ctx);

test('size ordering preserves letter aliases, numeric sizes and unknown fallback', () => {
  const letters = ['XXS', 'XS', 'S', 'M', 'L', 'XL', '2XL', '3XL'];
  for (let i = 1; i < letters.length; i++) assert(ctx.getSizeRank(letters[i]) > ctx.getSizeRank(letters[i - 1]));
  assert.equal(ctx.getSizeRank('XXL'), ctx.getSizeRank('2XL'));
  assert.equal(ctx.getSizeRank('XXXL'), ctx.getSizeRank('3XL'));
  assert.equal(ctx.getSizeRank('28'), 128); assert.equal(ctx.getSizeRank('34'), 134);
  assert.equal(ctx.getSizeRank(''), 999); assert.equal(ctx.getSizeRank('unknown'), 500);
});

test('adjacent pages belonging to one order remain together, including fallback metadata', () => {
  const pages = [{ orderId: 'A', originalIndex: 1 },
    { orderId: 'A', originalIndex: 2, carrier: 'GHN', productName: 'Áo gió', skuText: 'Khoá sắt, M', sizeText: 'M' },
    { orderId: 'B', originalIndex: 3, carrier: 'J&T Express', productName: 'Áo nỉ', sizeText: 'XL' }];
  const groups = ctx.groupPagesIntoOrders(pages);
  assert.equal(groups.length, 2); assert.equal(groups[0].pages.length, 2);
  assert.equal(groups[0].carrier, 'GHN'); assert.equal(groups[0].skuText, 'Khoá sắt, M');
  assert.equal(groups[0].sizeRank, ctx.getSizeRank('M'));
});

test('sorting keeps carrier/product/SKU/size priority and stable source order', () => {
  const make = (id, carrier, productName, sizeText, originalIndex) => ({ orderId: id, carrier, productName, skuText: 'Áo',
    sizeText, sizeRank: ctx.getSizeRank(sizeText), originalIndex, pages: [{ id }] });
  const groups = [make('C', 'J&T Express', 'Áo', 'XL', 3), make('B', 'J&T Express', 'Áo', 'M', 2),
    make('A', 'GHN', 'Áo', 'XL', 1), make('D', 'J&T Express', 'Áo', 'M', 4)];
  assert.deepEqual(Array.from(ctx.sortOrderGroups(groups), p => p.id), ['A', 'B', 'D', 'C']);
});

test('table extraction preserves original product, SKU, seller code, quantity and cache', () => {
  const at = (str, x, y) => ({ str, width: str.length * 4, transform: [8, 0, 0, 8, x, y] });
  const items = [at('Product Name', 10, 300), at('SKU', 150, 300), at('Seller SKU', 230, 300), at('Qty', 300, 300),
    at('Áo gió', 10, 280), at('Khoá sắt, M', 150, 280), at('GIOTC4', 230, 280), at('2', 300, 280), at('Qty Total: 2', 230, 240)];
  const table = ctx.getTableCols(items);
  assert.equal(table.productName, 'Áo gió'); assert.equal(table.skuText, 'Khoá sắt, M');
  assert.equal(table.sellerSkuText, 'GIOTC4'); assert.equal(table.qtyText, '2');
  assert.equal(ctx.getTableCols(items), table);
  assert.equal(ctx.getTableCols([]), null);
});
