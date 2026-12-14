// Storage bridge dùng bản sao giống Chrome, dùng chung giữa các tab thử nghiệm.
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const clone = v => JSON.parse(JSON.stringify(v));
(async () => {
  const root = path.resolve(__dirname, '..');
  const server = http.createServer((req, res) => {
    const file = path.resolve(root, '.' + new URL(req.url, 'http://localhost').pathname);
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
    const context = await browser.newContext();
    let data = { tg: { enabled: false, botToken: 'fixture-only' }, privateField: 'preserve' }, writes = 0;
    await context.exposeBinding('__storageBridge', async (_, operation, args) => {
      if (operation === 'get') return clone({ ...args, ...data });
      writes++; Object.assign(data, clone(args));
    });
    await context.addInitScript(() => {
      window.chrome = { runtime: { getURL: s => location.origin + '/' + s }, storage: {
        local: { get: d => window.__storageBridge('get', d), set: d => window.__storageBridge('set', d) }, sync: { get: async d => d }
      } };
    });
    const url = `http://127.0.0.1:${server.address().port}/viewer/viewer.html`;
    const errors = [];
    const open = async () => {
      const page = await context.newPage(); page.on('pageerror', e => errors.push(e.message));
      await page.goto(url); await page.waitForFunction(() => typeof configStore !== 'undefined' && !!configStore);
      return page;
    };
    const old = await open(), edited = await open();
    await edited.click('#btnToggleWm');
    for (const width of [760,1366]) {
      await edited.setViewportSize({width,height:800});
      for (const id of ['items','prices','marks','general']) {
        const target = edited.locator('#settingsNav [aria-controls="' + id + '"]');
        await target.click();
        assert.equal(await target.getAttribute('aria-current'),'location');
        assert.ok(await edited.locator('#settingsScroll').evaluate(el => el.scrollWidth <= el.clientWidth));
      }
    }
    const fill = async (selector, value, event = 'input') => { await edited.fill(selector, String(value)); await edited.locator(selector).dispatchEvent(event); };
    await edited.check('#groupCountEnabled');
    await fill('#groupCountX', 33); await fill('#groupCountY', 61); await fill('#groupCountFontSize', 41);
    // Mở tab mới ngay, không chờ 250ms.
    const next = await open();
    assert.deepEqual(await next.evaluate(() => [cfg.groupCountEnabled, cfg.groupCountX, cfg.groupCountY, cfg.groupCountFontSize]), [true, 33, 61, 41]);
    await edited.uncheck('#autoSortEnabled'); await edited.uncheck('#wmEnabled'); await edited.check('#thermalMode');
    await edited.uncheck('#footerNameEnabled');
    await fill('#footerMessageText', '★ Lời nhắn đã chỉnh'); await fill('#footerMessageFontSize', 19, 'change');
    await edited.uncheck('#footerMessageBold'); await edited.selectOption('#footerMessageAlign', 'left');
    await fill('#footerMessageX', 40); await fill('#footerMessageY', 20); await fill('#footerMessageWidth', 80);
    await edited.selectOption('#footerFrameStyle', 'solid'); await fill('#footerFrameThickness', 2.5, 'change');
    await edited.selectOption('#footerFrameStyle', 'pattern'); await fill('#footerFrameText', '✦ Cảm ơn');
    await fill('#footerFrameSize', 11, 'change'); await fill('#footerFrameOpacity', 75, 'change');
    await fill('#footerFramePadding', 5, 'change');
    await fill('#sideShopLeftText', 'Shop trái'); await fill('#sideShopRightText', 'Shop phải');
    await fill('#sideShopLeftFontSize', 21); await edited.selectOption('#sideShopRightDirection', 'bottom-up');
    await edited.locator('#sizeBadgeCard input[type=checkbox]').first().check();
    await fill('#sizeBadgeCard .f-slider-num', 35, 'change'); await fill('.f-sb-x', 12, 'change'); await fill('.f-sb-y', 92, 'change');
    await edited.locator('#qtyBadgeCard input[type=checkbox]').first().check();
    await fill('#qtyBadgeFontSize', 47, 'change'); await fill('#qtyBadgeX', 79, 'change'); await fill('#qtyBadgeY', 69, 'change');
    await edited.click('#addText'); await fill('#layerList .f-text', 'Layer cũ cần giữ');
    await edited.click('#addLogo');
    await edited.setInputFiles('#imgInput', { name: 'fixture.png', mimeType: 'image/png', buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jU1sAAAAASUVORK5CYII=', 'base64') });
    await edited.waitForFunction(() => cfg.layers.some(layer => layer.type === 'image' && layer.dataUrl));
    await edited.evaluate(() => configStore.flush());
    const expected = clone(data.wmConfig);
    assert.deepEqual([expected.footerFrameStyle, expected.footerFrameThickness, expected.footerFrameText,
      expected.footerFrameSize, expected.footerFrameOpacity, expected.footerFramePadding], ['pattern', 2.5, '✦ Cảm ơn', 11, 75, 5]);
    const beforeClosing = writes;
    await old.close(); await next.close();
    assert.equal(writes, beforeClosing, 'Closing unchanged stale tabs must not overwrite settings');
    const reopened = await open();
    const actual = await reopened.evaluate(() => JSON.parse(JSON.stringify(cfg)));
    assert.deepEqual(actual, expected, 'All settings must survive opening another viewer');
    const downloading = edited.waitForEvent('download');
    await edited.click('#btnExportCfg');
    const exported = await downloading;
    const exportedConfig = JSON.parse(fs.readFileSync(await exported.path(), 'utf8'));
    assert.deepEqual(exportedConfig.wmConfig, expected);
    await edited.fill('#groupCountX', '18');
    await edited.evaluate(() => configStore.flush());
    await edited.setInputFiles('#cfgFileInput', { name: 'settings.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(exportedConfig)) });
    await edited.waitForFunction(() => cfg.groupCountX === 33);
    await edited.evaluate(() => configStore.flush());
    assert.deepEqual(data.wmConfig, expected, 'Imported settings must be durably saved');
    assert.equal(data.tg.botToken, 'fixture-only'); assert.equal(data.privateField, 'preserve');
    await reopened.reload(); await reopened.waitForFunction(() => typeof configStore !== 'undefined' && !!configStore);
    assert.deepEqual(await reopened.evaluate(() => JSON.parse(JSON.stringify(cfg))), expected);
    assert.deepEqual(errors, []);
    console.log('PASS: all setting categories persist across new tabs/reload; stale tab close causes no writes; private storage preserved');
  } finally { await browser.close(); await new Promise(resolve => server.close(resolve)); }
})().catch(error => { console.error(error); process.exitCode = 1; });
