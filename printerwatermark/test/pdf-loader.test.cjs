const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
function loader(fetch) {
  class Reader {
    readAsDataURL(blob) { blob.arrayBuffer().then(bytes => { this.result = `data:${blob.type};base64,` + Buffer.from(bytes).toString('base64'); this.onload(); }); }
  }
  const context = { fetch, Blob, Uint8Array, FileReader: Reader };
  vm.createContext(context);
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../viewer/pdf-loader.js'), 'utf8') + '\nglobalThis.loader = PWPDFLoader;', context);
  return context.loader;
}
test('direct PDF loading preserves every original byte and normalizes MIME for archive dedupe', async () => {
  const bytes = Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.from([0, 128, 255, 10])]);
  const calls = [];
  const l = loader(async (_, options) => { calls.push(options.credentials); return { ok: true, blob: async () => new Blob([bytes], { type: 'application/octet-stream' }) }; });
  const result = await l.fetchData('https://fixture.test/label');
  assert.deepEqual(calls, ['include']);
  assert(result.data.startsWith('data:application/pdf;base64,'));
  assert.deepEqual(Buffer.from(result.data.split(',')[1], 'base64'), bytes);
});
test('credential-free retry is retained; HTML responses never pass as PDF', async () => {
  const calls = [];
  const l = loader(async (_, options) => {
    calls.push(options.credentials);
    return options.credentials === 'include' ? { ok: false, status: 403 } : { ok: true, blob: async () => new Blob(['%PDF-1.4']) };
  });
  assert((await l.fetchData('https://fixture.test/label')).ok);
  assert.deepEqual(calls, ['include', 'omit']);
  const html = loader(async () => ({ ok: true, blob: async () => new Blob(['<html>Login</html>']) }));
  await assert.rejects(html.fetchData('https://fixture.test/login'), /không phải PDF/);
});
test('metadata prefetch overlaps work but stays bounded to three pages and does not abort on one text error', async () => {
  let active = 0, maximum = 0;
  const read = [];
  const l = loader();
  await l.prefetchText({ numPages: 30, getPage: async index => ({ index }) }, async page => {
    read.push(page.index); active++; maximum = Math.max(maximum, active);
    await new Promise(resolve => setImmediate(resolve)); active--;
    if (page.index === 4) throw Error('text error');
  });
  assert.equal(maximum, 3); assert.equal(active, 0); assert.equal(new Set(read).size, 30);
});
test('viewer keeps worker fallback when direct fetch fails, and avoids worker transfer when direct fetch succeeds', async () => {
  const source = fs.readFileSync(path.join(__dirname, '../viewer/viewer.js'), 'utf8');
  const calls = [], loaded = [];
  const context = { $: () => ({ classList: { add() {} } }), setBusy() {}, showLoadError: (_, error) => { throw Error(error); },
    guessNameFromUrl: () => 'label.pdf', loadPdfDataUrl: async data => loaded.push(data),
    PWPDFLoader: { fetchData: async () => { throw Error('direct blocked'); } },
    chrome: { runtime: { sendMessage: async message => { calls.push(message.type); return { ok: true, data: 'worker-pdf' }; } } } };
  vm.createContext(context);
  vm.runInContext(source.slice(source.indexOf('async function loadPdfUrl('), source.indexOf('async function loadPdfFile(')), context);
  await context.loadPdfUrl('https://fixture.test/label');
  assert.deepEqual(calls, ['PW_FETCH_PDF']); assert.deepEqual(loaded, ['worker-pdf']);
  context.PWPDFLoader.fetchData = async () => ({ ok: true, data: 'direct-pdf' });
  await context.loadPdfUrl('https://fixture.test/label');
  assert.equal(calls.length, 1); assert.equal(loaded[1], 'direct-pdf');
});
