const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');
const source = fs.readFileSync(path.join(__dirname, '../viewer/viewer.js'), 'utf8');
function setup(fail = false) {
  let calls = 0, finish;
  const page = { getTextContent: async () => ({ items: [] }), getViewport: () => ({}), render() {
    calls++;
    if (calls > 1) throw Error('Concurrent canvas render');
    return { promise: fail ? Promise.reject(Error('PDF render failed')) : new Promise(r => { finish = r; }) };
  } };
  const ctx = { cfg: { compactLayout: false }, pdfDoc: { getPage: async () => page }, getPageText: p => p.getTextContent(), buildCopyCodeButtons() {}, drawOverlayForPage() {}, console: { warn() {} } };
  vm.createContext(ctx);
  vm.runInContext(source.slice(source.indexOf('async function renderSinglePage('), source.indexOf('async function renderRemainingPagesProgressive(')), ctx);
  const p = { index: 120, rendered: false, sizeText: 'M', carrier: 'JT', qty: 1, base: { getContext: () => ({}) } };
  return { ctx, p, calls: () => calls, finish: () => finish() };
}
test('print waits for the same in-flight preview render instead of composing blank page', async () => {
  const h = setup();
  const background = h.ctx.renderSinglePage(h.p);
  while (!h.calls()) await new Promise(r => setImmediate(r));
  let printFinished = false;
  const print = h.ctx.renderSinglePage(h.p).then(() => { printFinished = true; });
  await new Promise(r => setImmediate(r));
  assert.equal(h.calls(), 1);
  assert.equal(printFinished, false);
  h.finish();
  await Promise.all([background, print]);
  assert.equal(h.p.rendered, true);
});
test('render failure rejects so print cannot silently continue with watermark only', async () => {
  const h = setup(true);
  await assert.rejects(h.ctx.renderSinglePage(h.p), /PDF render failed/);
  assert.equal(h.p.rendered, false);
});

test('150 simultaneous preview/print requests render each page exactly once', async () => {
  let calls = 0;
  const ctx = {
    cfg: { compactLayout: false }, pdfDoc: { getPage: async () => ({ getViewport: () => ({}), render: () => {
      calls++;
      return { promise: new Promise(r => setImmediate(r)) };
    } }) },
    getPageText: async () => ({ items: [] }), buildCopyCodeButtons() {}, drawOverlayForPage() {}, console
  };
  vm.createContext(ctx);
  vm.runInContext(source.slice(source.indexOf('async function renderSinglePage('), source.indexOf('async function renderRemainingPagesProgressive(')), ctx);
  const pages = Array.from({ length: 150 }, (_, i) => ({ index: i + 1, rendered: false, sizeText: 'M', carrier: 'JT', qty: 1, base: { getContext: () => ({}) } }));
  await Promise.all(pages.flatMap(p => [ctx.renderSinglePage(p), ctx.renderSinglePage(p)]));
  assert.equal(calls, 150);
  assert(pages.every(p => p.rendered && !p.renderPromise));
});

test('text extraction is shared between metadata, render and search', async () => {
  const ctx = {};
  vm.createContext(ctx);
  vm.runInContext(source.slice(source.indexOf('const pageTextCache'), source.indexOf('let drag =')), ctx);
  let calls = 0;
  const page = { getTextContent: async () => { calls++; return { items: [] }; } };
  await Promise.all([ctx.getPageText(page), ctx.getPageText(page), ctx.getPageText(page)]);
  assert.equal(calls, 1);
});
