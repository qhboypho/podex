const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');
const ctx = { pdfjsLib: { Util: { transform: (_, t) => t } } };
vm.createContext(ctx);
vm.runInContext(fs.readFileSync(path.join(__dirname, '../viewer/compact-layout.js'), 'utf8') + '\nglobalThis.layout = PWCompactLayout;', ctx);
const item = (str, y, h = 12) => ({ str, transform: [h, 0, 0, h, 20, y] });
const items = [item('TikTok Shop', 20), item('862700000001', 110, 30), item('ĐƯỢC ĐỒNG KIỂM', 520), item('Order ID: 587000000000005722', 570), item('0.500 KG', 580)];
const table = { productName: 'Áo khoác gió thêu Khủng Long 2 lớp bó gấu cho nam nữ rất dài', qtyText: '1' };
test('recognize a totals-only TikTok continuation without dropping pages with extra data', () => {
  const order = '587000000000005722';
  const total = item('Qty Total:', 790);
  const count = item('2', 790); count.transform[4] = 140;
  const footer = [item('In transit by: 12/12/2026 23:59', 870),
    item('Product Name   SKU   Seller SKU   Qty', 845), total, count,
    item('TikTok Shop    Order ID: ' + order, 765)];
  assert(ctx.layout.isTotalsOnlyPage(footer, order, 2));
  assert(!ctx.layout.isTotalsOnlyPage(footer, order, 3));
  assert(!ctx.layout.isTotalsOnlyPage(footer, '587000000000005723', 2));
  assert(!ctx.layout.isTotalsOnlyPage([...footer, item('Sản phẩm khác', 818)], order, 2));
  assert(!ctx.layout.isTotalsOnlyPage([...footer, item('Order ID: 587000000000005723', 740)], order, 2));
});
test('extract customer message without the repeated footer Order ID or branding', () => {
  const source = [item('Customer Message : Giao thứ 5 ngày 19/11', 220), item('Order ID: 587168300342937322', 200), item('TikTok Shop', 190)];
  assert.equal(ctx.layout.customerMessage(source), 'Giao thứ 5 ngày 19/11');
  const p = ctx.layout.plan(items, { width: 630, height: 900, transform: [] }, table, { sizeText: 'M', customerMessage: 'Giao thứ 5 ngày 19/11' });
  assert(p.messageRows[0].includes('Giao thứ 5 ngày 19/11'));
});
test('extract split Seller Note and Buyer Message, preserving their labels and wrapped content', () => {
  const source = [
    item('Seller', 220), { ...item('Note: 1m60', 220), transform: [12, 0, 0, 12, 60, 220] },
    item('40kg', 206), item('Buyer Message: Gọi trước khi giao', 192),
    item('TikTok Shop    Order ID: 587000000000005722', 170), item('không thuộc ghi chú', 160)
  ];
  assert.deepEqual(JSON.parse(JSON.stringify(ctx.layout.orderNotes(source))), [
    { label: 'Seller Note', text: '1m60 40kg' },
    { label: 'Buyer Message', text: 'Gọi trước khi giao' }
  ]);
});
test('long notes and two products fit on one compact label and leave room for the frame', () => {
  const viewport = { width: 630, height: 900, transform: [] };
  const productRows = [ctx.layout.describeRow(table, 'M'), ctx.layout.describeRow(table, 'L')];
  const noNote = ctx.layout.plan(items, viewport, table, { productRows });
  const note = 'Vui lòng gọi trước khi giao hàng. '.repeat(20).trim();
  const withNote = ctx.layout.plan(items, viewport, table, { productRows, orderNotes: [{ label: 'Seller Note', text: note }] });
  assert(withNote.footerY > noNote.footerY && withNote.footerY <= viewport.height * .88);
  assert(withNote.noteLineHeight < viewport.height * .024);
  assert.equal(withNote.messageRows.join(' '), 'Seller Note: ' + note);
});
test('two products align to their own SKU and quantity using PDF column coordinates', () => {
  const at = (str, x, y) => { const t = item(str, y); t.transform[4] = x; return t; };
  const source = [at('Product Name', 10, 300), at('SKU', 150, 300), at('Seller SKU', 230, 300), at('Qty', 280, 300),
    at('Áo gió', 10, 280), at('Khoá thường, M', 150, 280), at('1', 280, 280),
    at('Áo Royar', 10, 210), at('Trần bông đỏ mận, XL', 150, 210), at('2', 280, 210)];
  const rows = ctx.layout.productRows(source, { ...table, headerY: 300, yFooter: 150, qtyText: '1 2' });
  assert.equal(rows.length, 2);
  assert.equal(rows[0].productName, 'Áo gió'); assert.equal(rows[0].qtyText, '1');
  assert.equal(rows[1].productName, 'Áo Royar'); assert.equal(rows[1].skuText, 'Trần bông đỏ mận, XL'); assert.equal(rows[1].qtyText, '2');
  const products = [ctx.layout.describeRow(rows[0], 'M'), ctx.layout.describeRow(rows[1], 'XL')];
  const p = ctx.layout.plan(items, { width: 630, height: 900, transform: [] }, table, { productRows: products });
  assert(p); assert.equal(p.products.length, 2); assert(p.footerY < p.H * .84);
});
test('keep variant description while removing only seller code and repeated size/weight suffix', () => {
  const p = ctx.layout.plan(items, { width: 630, height: 900, transform: [] },
    { ...table, skuText: 'Gió 2 Lớp - khoá thường, M (45kg- 55kg)', sellerSkuText: 'GIKLT' }, { sizeText: 'M' });
  assert.equal(p.variant, 'Gió 2 Lớp - khoá thường');
  assert.equal(p.size, 'M');
  assert(!p.variant.includes('GIKLT'));
});
test('TikTok actual geometry: missing inspection caption and KIÊM typo both retain full shipping block', () => {
  const sample = [item('TikTok.', 246), item('862700000001', 78.7841, 22.7338), item('Trọng lượng:', 239.7353, 5.7312), item('Order ID: 587000000000005722', 249)];
  sample[2].transform[4] = 147.2669;
  for (const caption of [null, item('ĐƯỢC ĐỒNG KIÊM', 229.1774, 8.0237)]) {
    const p = ctx.layout.plan(caption ? [...sample, caption] : sample, { width: 298, height: 420, transform: [] }, table, { sizeText: 'M' });
    assert(p); assert(p.shipEnd > 230 && p.shipEnd < 236);
    assert(p.footerY / p.H < .67);
  }
});
test('PDF text runs split shipping marker and tracking number; logo may be an image', () => {
  const split = [item('Product Name', 660), item('Seller SKU', 660), item('Order ID: 587000000000005722', 580)];
  ['ĐƯỢC', 'ĐỒNG', 'KIỂM'].forEach((s, i) => { const it = item(s, 520); it.transform[4] = 200 + i * 50; split.push(it); });
  ['8627', '5649', '6234'].forEach((s, i) => { const it = item(s, 110, 30); it.transform[4] = 150 + i * 70; split.push(it); });
  assert(ctx.layout.plan(split, { width: 630, height: 900, transform: [] }, table, { sizeText: 'M' }));
});
test('recognized single-product label leaves at least 27% for watermark and keeps QR aspect ratio', () => {
  const p = ctx.layout.plan(items, { width: 630, height: 900, transform: [] }, table, { sizeText: '2XL' });
  assert(p); assert(p.footerY < p.H * .73);
  assert.equal(p.size, '2XL'); assert.equal(p.qty, 1);
  assert.equal(p.order, '587000000000005722');
  const a = ctx.layout.mapPoint(p, 100, 250), b = ctx.layout.mapPoint(p, 200, 350);
  assert.equal(Math.round(b.x - a.x), Math.round(b.y - a.y));
});
test('unsupported or multiple-product pages retain original layout', () => {
  assert.equal(ctx.layout.plan(items, { width: 630, height: 900 }, { ...table, qtyText: '1 2' }, {}), null);
  const product = ctx.layout.describeRow(table, 'M');
  assert.equal(ctx.layout.plan(items, { width: 630, height: 900 }, table, { productRows: [product, product, product] }), null);
  assert.equal(ctx.layout.plan(items.slice(0, 2), { width: 630, height: 900 }, table, {}), null);
  assert.equal(ctx.layout.plan(items, { width: 630, height: 900 }, null, {}), null);
});
test('product truncation stays inside two measured lines', () => {
  const measure = { measureText: s => ({ width: Array.from(s).length * 10 }) };
  const lines = ctx.layout.twoLines(measure, table.productName, 200);
  assert.equal(lines.length, 2); assert(lines[1].endsWith('…'));
  assert(lines.every(s => measure.measureText(s).width <= 200));
});
test('table quantities retain regular equal font sizes; highlighting belongs to separate badge', () => {
  const fonts = [];
  for (const qty of [1, 2, 10]) {
    const canvas = {
      font: '', fillRect() {}, drawImage() {}, beginPath() {}, moveTo() {}, lineTo() {}, stroke() {},
      measureText(text) { return { width: text.length * parseFloat(this.font.replace('bold ', '')) * .5 }; },
      fillText(text) { if (text === String(qty)) fonts.push(this.font); }
    };
    const p = ctx.layout.plan(items, { width: 630, height: 900, transform: [] }, { ...table, qtyText: String(qty) }, { sizeText: 'M' });
    ctx.layout.draw(canvas, {}, p);
  }
  assert(!fonts[0].startsWith('bold'));
  assert(!fonts[1].startsWith('bold')); assert(!fonts[2].startsWith('bold'));
  assert.equal(fonts[0], fonts[1]); assert.equal(fonts[1], fonts[2]);
});
test('TikTok-style table keeps bold two-line product name and SKU/size, without seller code or parenthesized weight', () => {
  const painted = [];
  const canvas = { font: '', fillRect() {}, drawImage() {}, beginPath() {}, moveTo() {}, lineTo() {}, stroke() {},
    measureText(text) { return { width: Array.from(text).length * parseFloat(this.font.replace('bold ', '')) * .5 }; },
    fillText(text) { painted.push({ text, font: this.font }); } };
  const p = ctx.layout.plan(items, { width: 630, height: 900, transform: [] },
    { ...table, skuText: 'Gió 2 Lớp - khoá thường, M (45kg- 55kg)', sellerSkuText: 'GIKLT' }, { sizeText: 'M' });
  ctx.layout.draw(canvas, {}, p);
  assert(painted.some(t => t.text === 'Product Name'));
  assert(painted.some(t => t.text === 'SKU'));
  assert(painted.some(t => t.text === 'Qty'));
  assert(!painted.some(t => /Seller SKU|GIKLT|45kg|55kg|Size:/.test(t.text)));
  const nameLines = painted.filter(t => t.text.startsWith('Áo khoác') || t.text.includes('nam nữ'));
  assert(nameLines.length > 0); assert(nameLines.every(t => t.font.startsWith('bold')));
});
