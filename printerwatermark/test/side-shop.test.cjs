const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');
const ctx = {};
vm.createContext(ctx);
vm.runInContext(fs.readFileSync(path.join(__dirname, '../viewer/compact-layout.js'), 'utf8') + '\nglobalThis.layout = PWCompactLayout;', ctx);
test('sender extraction uses sender row and preserves full shop name', () => {
  const it = (str, x, y) => ({ str, transform: [8, 0, 0, 8, x, y] });
  assert.equal(ctx.layout.senderName([it('Người gửi', 10, 300), it('QH Clothes', 50, 300.8), it('Người nhận Tiên Bé', 10, 270)]), 'QH Clothes');
  assert.equal(ctx.layout.senderName([it('Người nhận Tiên Bé', 10, 270)]), '');
});
test('two side labels default top to bottom; disabling does not erase source codes', () => {
  const painted = [], erased = [], rotations = [];
  const canvas = { save() {}, restore() {}, beginPath() {}, rect() {}, clip() {}, translate() {},
    measureText: () => ({ width: 80 }), fillRect: (...a) => erased.push(a), rotate: v => rotations.push(v), fillText: t => painted.push(t) };
  const plan = { sender: 'QH Clothes', sideBands: [{ x1: 0, x2: 24, top: 30, bottom: 500 }, { x1: 876, x2: 900, top: 30, bottom: 500 }] };
  ctx.layout.drawSideNames(canvas, plan, { enabled: true, fontSize: 12, scale: 3, bold: true });
  assert.deepEqual(painted, ['QH Clothes', 'QH Clothes']); assert.equal(erased.length, 2);
  assert(rotations.every(v => v === Math.PI / 2));
  ctx.layout.drawSideNames(canvas, plan, { enabled: false });
  assert.equal(erased.length, 2);
  ctx.layout.drawSideNames(canvas, { ...plan, sender: '' }, { enabled: true });
  assert.equal(erased.length, 2);
});
test('left/right text, direction and visibility are independent; empty text uses sender', () => {
  const painted = [], rotations = [];
  const canvas = { save() {}, restore() {}, beginPath() {}, rect() {}, clip() {}, translate() {}, fillRect() {},
    measureText: () => ({ width: 80 }), rotate: v => rotations.push(v), fillText: t => painted.push(t) };
  const plan = { sender: 'QH Clothes', sideBands: [{ side: 'left', x1: 0, x2: 24, top: 30, bottom: 500 }, { side: 'right', x1: 876, x2: 900, top: 30, bottom: 500 }] };
  const options = { scale: 3, fontSize: 12, left: { text: 'Shop bên trái', direction: 'bottom-up' }, right: { text: ' ' } };
  ctx.layout.drawSideNames(canvas, plan, options);
  assert.deepEqual(painted, ['Shop bên trái', 'QH Clothes']);
  assert.deepEqual(rotations, [-Math.PI / 2, Math.PI / 2]);
  options.left.enabled = false;
  ctx.layout.drawSideNames(canvas, plan, options);
  assert.deepEqual(painted, ['Shop bên trái', 'QH Clothes', 'QH Clothes']);
});
