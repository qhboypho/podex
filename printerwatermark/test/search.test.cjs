const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');

test('archive extraction recognizes GHN VNGH and existing carrier codes', () => {
  const source = read('viewer/viewer.js');
  const expression = source.match(/const carrierRe = (\/.*\/gi);/)[1];
  const regex = vm.runInNewContext(expression);
  for (const code of ['VNGH80600681319', 'SPXVN123456789', 'GHN123456789', 'JT123456789012']) {
    regex.lastIndex = 0;
    assert.equal(regex.exec(code)?.[1], code);
  }
});

test('history finds yesterday GHN PDF with missing metadata without writing archive', async () => {
  const source = read('history/history.js');
  const record = { id: 'old', savedAt: new Date(2026, 10, 12).getTime(), code: '587000000000000000' };
  let destroyed = 0;
  const storage = {};
  const context = {
    Map, String, Uint8Array, console,
    chrome: { runtime: { getURL: s => s }, storage: { local: {
      get: async defaults => ({ ...defaults, ...storage }),
      set: async values => Object.assign(storage, values)
    } } },
    document: { querySelector: () => ({ value: 'VNGH80600681319' }) },
    PWArchive: { getFull: async id => { assert.equal(id, 'old'); return { data: 'data:application/pdf;base64,AA==' }; } },
    fetch: async () => ({ arrayBuffer: async () => new ArrayBuffer(1) }),
    pdfjsLib: { GlobalWorkerOptions: {}, getDocument: () => ({
      promise: Promise.resolve({ numPages: 1, getPage: async () => ({ getTextContent: async () => ({ items: [{ str: 'VNGH' }, { str: '80600' }, { str: '681319' }] }) }) }),
      destroy: async () => { destroyed++; }
    }) },
    render() {}, toastMsg() {}
  };
  vm.createContext(context);
  vm.runInContext(source.slice(0, source.indexOf('function fmtSize(')), context);
  vm.runInContext(source.slice(source.indexOf('function matchQ('), source.indexOf('function showError(')), context);
  context.record = record;
  vm.runInContext('all = [record];', context);
  assert.equal(vm.runInContext('filtered().length', context), 0);
  await context.searchStoredPdfs(0);
  assert.equal(vm.runInContext('filtered().length', context), 1);
  assert.equal(destroyed, 1);
  assert.equal(record.code, '587000000000000000');
  // Cached query avoids fetching/parsing the same PDF again.
  await context.searchStoredPdfs(0);
  assert.equal(destroyed, 1);
  // Reopening history restores the index; no PDF reads are needed to search.
  vm.runInContext('pdfSearchText.clear(); pdfSearchCacheLoaded = false;', context);
  await context.searchStoredPdfs(0);
  assert.equal(vm.runInContext('filtered().length', context), 1);
  assert.equal(destroyed, 1);
});

test('typing filters immediately without a timer or PDF scan', () => {
  const source = read('history/history.js');
  assert(source.includes("$('#q').addEventListener('input', render);"));
  assert(!source.includes('pdfSearchTimer'));
});

test('PDF viewer search supports a code split into three text runs', async () => {
  const source = read('viewer/viewer.js');
  const context = {
    searchIndex: [{ page: 1, joined: 'vngh 80600 681319', items: ['VNGH', '80600', '681319'].map(str => ({ str })) }],
    pdfDoc: {}, searchHits: [], searchCurrent: -1, searchToken: 0,
    $: () => ({}), drawHighlights() {}, gotoHit() {}, setBusy() {}
  };
  vm.createContext(context);
  vm.runInContext(source.slice(source.indexOf('async function performSearch('), source.indexOf('let lastFailedUrl')), context);
  await context.performSearch('VNGH80600681319');
  assert.equal(context.searchHits.length, 1);
  assert.equal(context.searchHits[0].page, 1);
});
