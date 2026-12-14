const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const source = fs.readFileSync(path.join(__dirname, '../viewer/viewer.js'), 'utf8');
const context = { clamp: (v, a, b) => Math.min(b, Math.max(a, v)), Math, Number };
vm.createContext(context);
vm.runInContext(source.slice(source.indexOf('function wrapText('), source.indexOf('function drawLayerSync(')), context);
vm.runInContext(source.slice(source.indexOf('function fitFooterMessage('), source.indexOf('function drawFooterShopName(')), context);
const canvas = { font: '', measureText(text) { return { width: Array.from(text).length * parseFloat(this.font.replace('bold ', '')) * .54 }; } };
const base = { text: '★ Nếu chim ưng hãy cho shop đánh giá 5 sao nhé ^_^\n★ Cần hoàn nhanh cứ nhắn shop hỗ trợ đừng đánh rá 1 sao nhé khách yêu !', W: 900,
  top: 900, bottom: 1200, scale: 3, requestedSize: 16, bold: true, width: 94, x: 50, y: 100, align: 'center' };
test('message dynamically shrinks between table and shop name, without changing configured size', () => {
  const single = context.fitFooterMessage(canvas, base);
  const multi = context.fitFooterMessage(canvas, { ...base, top: 1050 });
  assert(multi.size < single.size);
  for (const [layout, top] of [[single, 900], [multi, 1050]]) {
    assert(layout.y >= top);
    assert(layout.y + layout.height <= 1200 + .001);
    assert(layout.lines.join(' ').includes('đừng đánh rá 1 sao'));
  }
  assert.equal(base.requestedSize, 16);
});
test('left/center/right alignment and edge positions stay inside safe footer bounds', () => {
  for (const align of ['left', 'center', 'right']) for (const x of [0, 50, 100]) for (const y of [0, 100]) {
    const layout = context.fitFooterMessage(canvas, { ...base, align, x, y, width: 60 });
    const left = layout.x - (align === 'center' ? layout.width / 2 : align === 'right' ? layout.width : 0);
    assert(left >= 22.5 - .001); assert(left + layout.width <= 877.5 + .001);
    assert(layout.y >= base.top); assert(layout.y + layout.height <= base.bottom + .001);
  }
});
test('border hugs the rendered lines and fits even in a short footer at either edge', () => {
  const frame = { style: 'solid', thickness: 3, padding: 5, opacity: 100 };
  for (const [align, x] of [['left', 0], ['center', 50], ['right', 100]]) {
    const short = context.fitFooterMessage(canvas, { ...base, text: 'Một dòng', align, x, frame });
    assert(short.frame.width < 300, 'A short message should not use the full wrap width');
    const tight = context.fitFooterMessage(canvas, { ...base, align, x, top: 1100, frame });
    assert(tight.size < base.requestedSize * base.scale);
    assert(tight.frame.left >= 22.5 - .001);
    assert(tight.frame.left + tight.frame.width <= 877.5 + .001);
    assert(tight.frame.top >= 1100 - .001);
    assert(tight.frame.top + tight.frame.height <= 1200 + .001);
    assert(tight.lines.join(' ').includes('đừng đánh rá 1 sao'));
  }
});
