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
      const local = {};
      window.chrome = { runtime: { getURL: s => new URL('../' + s, location.href).href },
        storage: { local: { get: async d => ({ ...d, ...local }), set: async d => Object.assign(local, d) }, sync: { get: async d => d } } };
    });
    await page.goto(pathToFileURL(path.resolve(__dirname, '../viewer/viewer.html')).href);
    await page.evaluate(async () => {
      const specs = [[1, 'M', 'Áo gió', 'Khoá thường'], [2, 'M', 'Áo gió', 'Khoá thường'],
        [1, 'L', 'Áo gió', 'Khoá thường'], [1, 'M', 'Áo khác', 'Khoá thường'], [1, 'M', 'Áo gió', 'Khoá sắt'],
        [1, 'M', 'Áo gió', 'Khoá thường', 'GHN']];
      const item = (str, x, y, size = 12) => ({ str, width: str.length * size * .5, transform: [size, 0, 0, size, x, 900 - y] });
      const fakePages = specs.map(([qty, size, product, sku, carrier], i) => {
        const items = [item('TikTok Shop', 40, 30), item(carrier === 'GHN' ? 'VNGH8000000001' : '862700000001', 160, 140, 36), item('ĐƯỢC ĐỒNG KIỂM', 200, 520),
          item('Order ID: ' + (587000000000000000n + BigInt(i)).toString(), 35, 585),
          item('Product Name', 35, 650), item('SKU', 285, 650), item('Seller SKU', 390, 650), item('Qty', 555, 650),
          item(product, 35, 680), item(sku + ', ' + size, 285, 680), item('TEST', 390, 680), item(String(qty), 555, 680), item('Qty Total: ' + qty, 490, 750)];
        return { getTextContent: async () => ({ items }),
          getViewport: ({ scale }) => ({ width: 630 * scale, height: 900 * scale, scale, transform: [scale, 0, 0, -scale, 0, 900 * scale] }),
          render: ({ canvasContext: c, viewport: v }) => ({ promise: Promise.resolve().then(() => { c.fillStyle = '#fff'; c.fillRect(0, 0, v.width, v.height); }) }) };
      });
      cfg = Object.assign(defaultCfg(), { footerMessageEnabled: false, footerNameEnabled: false });
      pdfDoc = { numPages: fakePages.length, getPage: async i => fakePages[i - 1] };
      await renderAllPages();
    });
    await page.waitForFunction(() => pages.length === 6 && pages.every(p => p.rendered));
    await page.click('#btnToggleWm');
    await page.check('#groupCountEnabled');
    await page.waitForFunction(() => pages.some(p => p.groupTotals?.length));
    const counts = () => page.evaluate(() => pages.filter(p => p.groupTotals?.length).map(p => ({ page: p.originalIndex, numbers: p.groupTotals })));
    assert.deepEqual(await counts(), [{ page: 1, numbers: [3] }, { page: 2, numbers: [3] }]);
    await page.fill('#groupCountFontSize', '42'); await page.fill('#groupCountX', '25'); await page.fill('#groupCountY', '80');
    assert.deepEqual(await page.evaluate(() => [cfg.groupCountFontSize, cfg.groupCountX, cfg.groupCountY]), [42, 25, 80]);
    const handles = page.locator('.wm-handle[data-type="groupCount"]');
    const handle = handles.first();
    assert.equal(await handles.count(), 2, 'First and last matching labels have drag handles');
    await handle.scrollIntoViewIfNeeded();
    const box = await handle.boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2 + 60, box.y + box.height / 2 - 30, { steps: 5 });
    await page.mouse.up();
    const moved = await page.evaluate(() => ({ x: cfg.groupCountX, y: cfg.groupCountY,
      inputX: Number(document.querySelector('#groupCountX').value), inputY: Number(document.querySelector('#groupCountY').value) }));
    assert(moved.x > 25); assert(moved.y < 80); assert.equal(moved.x, moved.inputX); assert.equal(moved.y, moved.inputY);
    await page.waitForTimeout(350);
    const saved = await page.evaluate(async () => (await chrome.storage.local.get({ wmConfig: null })).wmConfig);
    assert.equal(saved.groupCountX, moved.x); assert.equal(saved.groupCountY, moved.y);
    const printed = await page.evaluate(async () => {
      await preparePrintRoot(true);
      const numeric = [];
      const fake = { save() {}, restore() {}, fillText: text => numeric.push(text) };
      for (const p of pages) drawGroupCounts(fake, p);
      return { sheets: document.querySelectorAll('.print-page').length, numeric };
    });
    assert.deepEqual(printed, { sheets: 6, numeric: ['3', '3'] });
    await page.uncheck('#compactLayout');
    await page.waitForFunction(() => !document.querySelector('#compactLayout').disabled);
    assert.deepEqual(await counts(), [{ page: 1, numbers: [3] }, { page: 2, numbers: [3] }]);
    await page.uncheck('#groupCountEnabled');
    assert.equal(await handles.count(), 0);
    assert.deepEqual(await page.evaluate(() => {
      const output = [], fake = { save() {}, restore() {}, fillText: text => output.push(text) };
      for (const p of pages) drawGroupCounts(fake, p);
      return output;
    }), []);
    assert.deepEqual(errors, []);
    console.log('PASS: group count threshold, first/last label drag, synchronized/persisted X/Y, print and both layouts verified');
  } finally { await browser.close(); }
})().catch(e => { console.error(e); process.exitCode = 1; });
