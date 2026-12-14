const { chromium } = require('playwright');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const assert = require('node:assert/strict');
(async () => {
  const root = path.resolve(__dirname, '..');
  let pdfBytes, requests = 0;
  const server = http.createServer((req, res) => {
    const pathname = new URL(req.url, 'http://localhost').pathname;
    if (pathname === '/label.pdf') {
      requests++; res.setHeader('Content-Type', 'application/pdf'); res.end(pdfBytes); return;
    }
    const file = path.resolve(root, '.' + pathname);
    if (!file.startsWith(root + path.sep)) { res.writeHead(403).end(); return; }
    fs.readFile(file, (error, data) => {
      if (error) { res.writeHead(404).end(); return; }
      res.setHeader('Content-Type', file.endsWith('.js') ? 'text/javascript' : file.endsWith('.css') ? 'text/css' : file.endsWith('.html') ? 'text/html' : 'application/octet-stream');
      res.end(data);
    });
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.addInitScript(() => {
      const local = {};
      window.workerFetches = 0;
      window.chrome = { runtime: { getURL: s => location.origin + '/' + s,
        sendMessage: async () => { window.workerFetches++; throw Error('Worker fallback should not be needed'); } },
        storage: { local: { get: async d => ({ ...d, ...local }), set: async d => Object.assign(local, d) }, sync: { get: async d => d } } };
    });
    const origin = `http://127.0.0.1:${server.address().port}`;
    await page.goto(origin + '/viewer/viewer.html');
    pdfBytes = Buffer.from(await page.evaluate(async () => {
      const doc = await PDFLib.PDFDocument.create();
      for (let i = 0; i < 6; i++) {
        const p = doc.addPage([298, 420]);
        p.drawText('Order ID: ' + (587000000000000000n + BigInt(i)).toString(), { x: 20, y: 350, size: 10 });
      }
      return [...await doc.save()];
    }));
    await page.goto(origin + '/viewer/viewer.html?src=url&url=' + encodeURIComponent(origin + '/label.pdf'));
    await page.waitForFunction(() => typeof pdfDoc !== 'undefined' && pdfDoc && pages.length === 6 && pages.every(p => p.rendered));
    let archived;
    const deadline = Date.now() + 15000;
    do {
      archived = await page.evaluate(async () => {
        const records = await PWArchive.list();
        if (!records.length) return null;
        const saved = await PWArchive.getFull(records[0].id);
        return saved ? { data: saved.data, workerFetches, count: records.length } : null;
      });
      if (!archived) await new Promise(resolve => setTimeout(resolve, 50));
    } while (!archived && Date.now() < deadline);
    assert(archived, 'PDF must be saved to history');
    assert.deepEqual(Buffer.from(archived.data.split(',')[1], 'base64'), pdfBytes);
    assert.equal(archived.workerFetches, 0); assert.equal(requests, 1);
    await page.evaluate(async () => { preparePrintStyle(); await preparePrintRoot(true); });
    const print = await page.pdf({ preferCSSPageSize: true });
    const count = await page.evaluate(async bytes => (await PDFLib.PDFDocument.load(new Uint8Array(bytes))).getPageCount(), [...print]);
    assert.equal(count, 6);
    const benchmark = await page.evaluate(async () => {
      const total = 120, doc = { numPages: total, getPage: async i => ({ index: i }) };
      const read = async () => new Promise(resolve => setTimeout(resolve, 5));
      let start = performance.now();
      for (let i = 1; i <= total; i++) await read(await doc.getPage(i));
      const sequentialMs = performance.now() - start;
      start = performance.now(); await PWPDFLoader.prefetchText(doc, read);
      return { pages: total, simulatedReadDelayMs: 5, sequentialMs: Math.round(sequentialMs), parallelMs: Math.round(performance.now() - start) };
    });
    assert.deepEqual(errors, []);
    console.log(JSON.stringify({ directRequests: requests, workerTransfers: archived.workerFetches,
      archivedBytesPreserved: true, printPages: count, benchmark, errors }));
  } finally { await browser.close(); await new Promise(resolve => server.close(resolve)); }
})().catch(error => { console.error(error); process.exitCode = 1; });
