// Chạy trong Chromium mới, chỉ tạo dữ liệu fixture; không mở profile Chrome của người dùng.
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
(async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.addInitScript(() => {
      const local = {
        wmConfig: { enabled: true, compactLayout: false, autoSortMigrated: true, sideShopFontVersion: 2,
          sideShopFontSize: 21, footerMessageEnabled: false, customSetting: 'preserve',
          sizeBadge: { enabled: true, x: 10, y: 90, fontSize: 31 },
          qtyBadge: { enabled: true, x: 75, y: 65, fontSize: 44 },
          layers: [{ id: 'old-text', type: 'text', text: 'Watermark cũ', x: 15, y: 65,
            fontSize: 22, opacity: 45, rotation: -30, color: '#ff0000', bold: true }] },
        tg: { enabled: false, botToken: 'fixture-only', chatId: 'fixture-chat' }, pwLastSweep: Date.now()
      };
      window.chrome = { runtime: { getURL: s => new URL('../' + s, location.href).href },
        storage: { local: { get: async d => ({ ...d, ...local }), set: async d => Object.assign(local, d) }, sync: { get: async d => d } } };
    });
    const url = file => pathToFileURL(path.resolve(__dirname, '../', file)).href;
    await page.goto(url('viewer/viewer.html'));
    await page.waitForFunction(() => typeof cfg !== 'undefined' && cfg.customSetting === 'preserve');
    const config = await page.evaluate(() => ({ layers: cfg.layers, compact: cfg.compactLayout,
      side: cfg.sideShopFontSize, message: cfg.footerMessageEnabled, size: cfg.sizeBadge, qty: cfg.qtyBadge }));
    assert.equal(config.compact, false); assert.equal(config.message, false); assert.equal(config.side, 21);
    assert.equal(config.layers[0].rotation, -30); assert.equal(config.layers[0].opacity, 45);
    assert.equal(config.size.fontSize, 31); assert.equal(config.qty.fontSize, 44);
    await page.evaluate(async () => {
      const pdf = await PDFLib.PDFDocument.create(); pdf.addPage([298, 420]);
      const bytes = await pdf.save();
      const data = 'data:application/pdf;base64,' + btoa(String.fromCharCode(...bytes));
      await new Promise((resolve, reject) => {
        const request = indexedDB.open('pw_archive', 1);
        request.onupgradeneeded = () => {
          const meta = request.result.createObjectStore('meta', { keyPath: 'id' });
          meta.createIndex('savedAt', 'savedAt'); meta.createIndex('url', 'url');
          request.result.createObjectStore('data', { keyPath: 'id' });
        };
        request.onerror = () => reject(request.error);
        request.onsuccess = () => {
          const db = request.result, tx = db.transaction(['meta', 'data'], 'readwrite');
          tx.objectStore('meta').put({ id: 'old-fixture', savedAt: Date.now(), expiresAt: Date.now() + 86400000,
            name: 'old-fixture.pdf', code: '862756496234', count: 1, size: bytes.length, customField: 'keep' });
          tx.objectStore('data').put({ id: 'old-fixture', data });
          tx.oncomplete = () => { db.close(); resolve(); }; tx.onerror = () => reject(tx.error);
        };
      });
    });
    await page.goto(url('history/history.html'));
    await page.waitForFunction(() => document.querySelectorAll('.item').length === 1);
    assert((await page.locator('.item').innerText()).includes('old-fixture.pdf'));
    const stored = await page.evaluate(async () => {
      const record = await PWArchive.getFull('old-fixture');
      return { id: record.id, customField: record.customField, isPdf: record.data.startsWith('data:application/pdf;base64,') };
    });
    assert.deepEqual(stored, { id: 'old-fixture', customField: 'keep', isPdf: true });
    await page.goto(url('viewer/viewer.html') + '?src=archive&id=old-fixture');
    await page.waitForFunction(() => pages.length === 1 && pages[0].rendered);
    assert(await page.evaluate(() => skipArchive && cfg.customSetting === 'preserve' && !cfg.compactLayout));
    assert.deepEqual(errors, []);
    console.log('PASS: old watermark config, unknown fields, history metadata/PDF and reopen-from-history are preserved; no page errors');
  } finally { await browser.close(); }
})().catch(e => { console.error(e); process.exitCode = 1; });
