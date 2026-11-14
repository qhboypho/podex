const { chromium } = require('playwright');
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { pathToFileURL } = require('node:url');
(async () => {
  const input = process.argv[2];
  if (!input) throw Error('Usage: node scripts/verify-actual-label.cjs <local PDF>');
  const output = path.resolve(__dirname, '../../output/compact-layout');
  fs.mkdirSync(output, { recursive: true });
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 1600 } });
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.addInitScript(() => {
      const local = {};
      window.chrome = { runtime: { getURL: s => new URL('../' + s, location.href).href },
        storage: { local: { get: async d => ({ ...d, ...local }), set: async d => Object.assign(local, d) }, sync: { get: async d => d } } };
    });
    await page.goto(pathToFileURL(path.resolve(__dirname, '../viewer/viewer.html')).href);
    await page.setInputFiles('#fileInput', input);
    await page.waitForFunction(() => pages.length > 0 && pages.every(p => p.rendered), null, { timeout: 60000 });
    const report = await page.evaluate(() => ({ count: pages.length, compact: pages.filter(p => p.compactPlan).length,
      status: document.querySelector('#compactStatus').textContent,
      layouts: pages.map(p => ({ page: p.originalIndex, size: p.compactPlan?.size, qty: p.compactPlan?.qty,
        footer: p.compactPlan?.footerY / p.base.height, qrGain: p.compactPlan?.qrPreview?.gain })) }));
    assert.equal(report.compact, report.count, 'Every actual label must use compact layout');
    assert(report.layouts.every(p => p.qrGain > 1), 'Each shipping QR must be larger than the source QR at layout scale');
    await page.locator('.page').first().screenshot({ path: path.join(output, 'actual-compact-preview.png') });
    await page.locator('.page').nth(3).screenshot({ path: path.join(output, 'actual-compact-preview-4.png') });
    const downloading = page.waitForEvent('download');
    await page.click('#btnDownload');
    await (await downloading).saveAs(path.join(output, 'actual-compact.pdf'));
    const exportedBytes = fs.readFileSync(path.join(output, 'actual-compact.pdf'));
    const png = await page.evaluate(async bytes => {
      const pdf = await pdfjsLib.getDocument({ data: new Uint8Array(bytes) }).promise;
      const first = await pdf.getPage(1);
      const viewport = first.getViewport({ scale: 2.5 });
      const canvas = document.createElement('canvas');
      canvas.width = viewport.width; canvas.height = viewport.height;
      await first.render({ canvasContext: canvas.getContext('2d'), viewport }).promise;
      return canvas.toDataURL('image/png').split(',')[1];
    }, [...exportedBytes]);
    fs.writeFileSync(path.join(output, 'actual-export-preview.png'), Buffer.from(png, 'base64'));
    await page.evaluate(async () => { preparePrintStyle(); await preparePrintRoot(true); });
    const printBytes = await page.pdf({ preferCSSPageSize: true, printBackground: true });
    fs.writeFileSync(path.join(output, 'actual-print.pdf'), printBytes);
    const readCount = bytes => page.evaluate(async b => (await PDFLib.PDFDocument.load(new Uint8Array(b))).getPageCount(), [...bytes]);
    assert.equal(await readCount(printBytes), report.count, 'No extra print sheets');
    assert.equal(await readCount(fs.readFileSync(path.join(output, 'actual-compact.pdf'))), report.count);
    assert.deepEqual(errors, []);
    console.log(JSON.stringify({ ...report, printedPages: report.count, errors, output }));
  } finally { await browser.close(); }
})().catch(e => { console.error(e); process.exitCode = 1; });
