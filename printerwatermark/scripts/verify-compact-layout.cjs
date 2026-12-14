const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const { pathToFileURL } = require('node:url');
(async () => {
  const output = path.resolve(__dirname, '../../output/compact-layout');
  fs.mkdirSync(output, { recursive: true });
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 1600 } });
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.addInitScript(() => {
      const local = {};
      window.chrome = {
        runtime: { getURL: s => new URL('../' + s, location.href).href },
        storage: { local: { get: async defaults => ({ ...defaults, ...local }), set: async data => Object.assign(local, data) }, sync: { get: async defaults => defaults } }
      };
    });
    await page.goto(pathToFileURL(path.resolve(__dirname, '../viewer/viewer.html')).href);
    await page.waitForFunction(() => typeof cfg !== 'undefined' && !!document.querySelector('#compactLayout'));
    const multi = process.argv.includes('--message') ? 'message' : process.argv.includes('--multi');
    const sellerNote = process.argv.includes('--seller-note');
    const totalsOnly = process.argv.includes('--totals-only');
    const sourcePageCount = 1 + Number(Boolean(multi)) + Number(sellerNote) + Number(totalsOnly);
    const result = await page.evaluate(async ({ multi, sellerNote, totalsOnly, legacyQty, legacySize }) => {
      const item = (str, x, y, size = 12) => ({ str, width: str.length * size * .5, transform: [size, 0, 0, size, x, 900 - y] });
      const items = [item('TikTok Shop', 40, 30, 22), item('J&T EXPRESS', 300, 30, 20), item('ET', 550, 30, 22),
        item('862700000001', 160, 140, 36), item('Người gửi: Boypho LM', 40, 180), item('Người nhận: Vàng A Toán', 40, 225, 20),
        item('(+84)84****87', 170, 265, 18), item('Trung Tâm Y Tế Huyện Phong Thổ', 40, 310, 16), item('Ql.12, Nhà nghỉ anh tú', 40, 340, 16),
        item('Xã Phong Thổ, Lai Châu', 40, 440, 16), item('340', 470, 225, 30), item('C213B01', 450, 275, 24), item('014', 470, 320, 30),
        item('ĐƯỢC ĐỒNG KIỂM', 200, 520), item('0.500 KG', 490, 560), item('Order ID: 587000000000005722', 310, 585),
        item('Product Name', 35, 650), item('SKU', 285, 650), item('Seller SKU', 390, 650), item('Qty', 555, 650),
        item('(Hot) Áo khoác gió thêu Khủng Long 2 lớp bó gấu cho nam nữ', 35, 680), item('Gió 2 lớp khoá thường, M', 285, 680), item('GIKLT', 390, 680), item('1', 555, 680),
        item('Qty Total: 1', 490, 750), item('M', 35, 850, 30)];
      items.push({ str: '862700000001', width: 50, transform: [0, 7, -7, 0, 12, 600] },
        { str: '862700000001', width: 50, transform: [0, -7, 7, 0, 600, 800] });
      const sourcePage = {
        getTextContent: async () => ({ items }),
        getViewport: ({ scale }) => ({ width: 630 * scale, height: 900 * scale, scale, transform: [scale, 0, 0, -scale, 0, 900 * scale] }),
        render({ canvasContext: c, viewport: v }) {
          return { promise: Promise.resolve().then(() => {
            c.save(); c.scale(v.scale, v.scale); c.fillStyle = '#fff'; c.fillRect(0, 0, 630, 900); c.fillStyle = '#000';
            for (const it of items) {
              if (!it.transform[0]) {
                c.save(); c.translate(it.transform[4], 900 - it.transform[5]);
                c.rotate(it.transform[1] > 0 ? -Math.PI / 2 : Math.PI / 2);
                c.font = `${Math.abs(it.transform[1])}px Arial`; c.fillText(it.str, 0, 0); c.restore();
              } else { c.font = `${it.transform[0]}px Arial`; c.fillText(it.str, it.transform[4], 900 - it.transform[5]); }
            }
            for (let x = 100; x < 540; x += 7) c.fillRect(x, 48, x % 3 + 2, 48);
            for (let x = 450; x < 550; x += 9) for (let y = 360; y < 460; y += 9) if ((x + y) % 4) c.fillRect(x, y, 7, 7);
            c.restore();
          }) };
        }
      };
      cfg = Object.assign(defaultCfg(), { autoSort: false, thermal: true, compactLayout: true, layers: [{ ...newTextLayer(), text: 'Hiếu Quỳnh\nXin đừng dán đè lên tên', x: 50, y: 45, fontSize: 23, rotation: 0, color: '#ff0000' }] });
      const qtyDraws = [];
      const originalQtyDraw = drawQtyBadgeSync;
      drawQtyBadgeSync = (...args) => { qtyDraws.push(args[1]); return originalQtyDraw(...args); };
      cfg.qtyBadge.enabled = legacyQty;
      const sizeDraws = [];
      const originalSizeDraw = drawSizeBadgeSync;
      drawSizeBadgeSync = (...args) => { sizeDraws.push(args[1]); return originalSizeDraw(...args); };
      if (legacySize) Object.assign(cfg.sizeBadge, { enabled: true, x: 10, y: 93, fontSize: 30, bold: true });
      const savedSize = JSON.stringify(cfg.sizeBadge);
      const savedLayers = JSON.stringify(cfg.layers);
      const continuationItems = [
        item('Product Name', 35, 650), item('SKU', 285, 650), item('Seller SKU', 390, 650), item('Qty', 555, 650),
        item('Áo khoác Royar trần bông', 35, 680), item('Gió trần bông Đỏ mận, XL', 285, 680), item('GIOTC4', 390, 680), item('2', 555, 680),
        item('Qty Total: 3', 490, 750), item('Order ID: 587000000000005722', 35, 800)];
      const messageItems = [item('In transit by: 14/11/2026 23:59', 35, 30),
        item('Product Name', 35, 50), item('SKU', 285, 50), item('Seller SKU', 390, 50), item('Qty', 555, 50),
        item('Order ID: 587000000000005722', 35, 70), item('Customer Message : Giao thứ 5 ngày 19/11', 45, 85),
        item('Order ID: 587000000000005722', 350, 110)];
      const continuation = { ...sourcePage, getTextContent: async () => ({ items: multi === 'message' ? messageItems : continuationItems }) };
      const fixturePages = [sourcePage];
      if (totalsOnly) {
        // Hai sản phẩm nằm ở trang chính, TikTok đẩy riêng dòng tổng sang trang sau.
        items.splice(items.findIndex(it => it.str === 'Qty Total: 1'), 1,
          ...continuationItems.slice(4, 8).map(it => item(it.str === '2' ? '1' : it.str, it.transform[4], 725)));
        const totals = [...messageItems.slice(0, 5), item('Qty Total:', 490, 70), item('2', 555, 70),
          item('TikTok Shop', 35, 92), item('Order ID: 587000000000005722', 350, 92)];
        fixturePages.push({ ...sourcePage, getTextContent: async () => ({ items: totals }) });
      }
      if (multi) fixturePages.push(continuation);
      if (sellerNote) {
        const noteOnly = [...messageItems.slice(0, 5),
          item('Seller', 45, 85), item('Note: 1m60', 85, 85), item('40kg', 45, 99),
          item('TikTok Shop', 35, 119), item('Order ID: 587000000000005722', 350, 119)];
        fixturePages.push({ ...sourcePage, getTextContent: async () => ({ items: noteOnly }) });
      }
      pdfDoc = { numPages: fixturePages.length, getPage: async i => fixturePages[i - 1] }; docName = 'layout-fixture.pdf';
      await renderAllPages();
      if (!pages[0].compactPlan) throw Error('Fixture was not recognized as compact');
      if (pages[0].compactPlan.sender !== 'Boypho LM' || pages[0].compactPlan.sideBands.length !== 2) throw Error('Sender name/edge strips not detected');
      const productRows = pages[0].compactPlan.products;
      if (totalsOnly && (pages.length !== 1 || productRows.length !== 2 || pages[0].qty !== 2)) {
        throw Error('Two products and their trailing total must print on one label');
      }
      if (multi === true && (!pages[0].skuText.includes('khoá thường') || pages[0].skuText.includes('Đỏ mận'))) throw Error('Sorting metadata contains a secondary product SKU');
      if (multi === true && (pages.length !== 1 || productRows.length !== 2 || productRows[1].size !== 'XL' || productRows[1].qty !== 2)) throw Error('Continuation product not merged correctly');
      if (multi === 'message' && (pages.length !== 1 || productRows.length !== 1 || !pages[0].compactPlan.messageRows.join(' ').includes('Giao thứ 5 ngày 19/11'))) throw Error('Customer message page not merged correctly');
      if (sellerNote) {
        const label = pages[0], plan = label.compactPlan;
        if (pages.length !== 1 || !plan.messageRows.includes('Seller Note: 1m60 40kg')) throw Error('Seller note must stay on the matching label');
        const capture = candidate => {
          let frame;
          const draw = drawFooterFrame;
          drawFooterFrame = (ctx, box) => { frame = box; draw(ctx, box); };
          try {
            composePageCanvas(candidate);
            return frame;
          } finally { drawFooterFrame = draw; }
        };
        const originalCfg = cfg;
        try {
          cfg = { ...cfg, footerFrameStyle: 'pattern', footerFrameText: '♥', footerFrameSize: 20,
            footerMessageFontSize: 40, footerMessageText: cfg.footerMessageText.repeat(3) };
          const normal = capture({ ...label, compactPlan: { ...plan, footerY: plan.footerY - plan.messageRows.length * plan.noteLineHeight } });
          const tight = capture(label);
          if (!tight || tight.size >= normal.size || tight.top < plan.footerY || tight.top + tight.height > label.base.height) {
            throw Error('The framed footer must shrink into the space left by order notes');
          }
        } finally { cfg = originalCfg; }
      }
      await preparePrintRoot(true, null, [pages[0]]);
      const printCount = document.querySelectorAll('.print-page').length;
      if (legacySize && sizeDraws.filter(s => s === 'M').length < 2) throw Error('Automatic size badge missing from compact preview/print');
      if (legacyQty && multi === true && !qtyDraws.includes(3)) throw Error('Legacy total-quantity badge missing from compact preview/print');
      if (document.querySelector('.print-page img').src !== composePageCanvas(pages[0]).toDataURL('image/jpeg', .90)) throw Error('Print differs from preview composition');
      document.querySelector('#printRoot').remove();
      const footer = pages[0].compactPlan.footerY / pages[0].base.height;
      const copies = document.querySelectorAll('.copy-code').length;
      cfg.compactLayout = false; await renderAllPages();
      const original = !pages[0].compactPlan;
      if (pages.length !== fixturePages.length) throw Error('Original mode lost continuation page');
      cfg.compactLayout = true; await renderAllPages();
      if (savedSize !== JSON.stringify(cfg.sizeBadge)) throw Error('Size badge settings changed while switching layouts');
      return { footer, copies, printCount, original, products: productRows.length, configPreserved: savedLayers === JSON.stringify(cfg.layers) };
    }, { multi, sellerNote, totalsOnly, legacyQty: process.argv.includes('--legacy-qty'), legacySize: process.argv.includes('--legacy-size') });
    assert(result.footer < (sellerNote ? .88 : multi || totalsOnly ? .84 : .73)); assert.equal(result.copies, 1); assert.equal(result.printCount, 1);
    assert(result.original); assert(result.configPreserved);
    if (process.argv.includes('--side-settings')) {
      await page.click('#btnToggleWm');
      await page.fill('#sideShopLeftText', 'Shop bên trái');
      await page.selectOption('#sideShopLeftDirection', 'bottom-up');
      await page.fill('#sideShopRightText', 'Shop bên phải');
      await page.fill('#sideShopRightFontSize', '22');
      const separate = await page.evaluate(() => ({ left: getSideShopSettings('left'), right: getSideShopSettings('right') }));
      assert.equal(separate.left.text, 'Shop bên trái'); assert.equal(separate.left.direction, 'bottom-up');
      assert.equal(separate.right.text, 'Shop bên phải'); assert.equal(separate.right.direction, 'top-down'); assert.equal(separate.right.fontSize, 22);
      await page.fill('#sideShopRightText', '');
      assert.equal(await page.evaluate(() => getSideShopSettings('right').text), '');
      await page.locator('#sideShopSettings fieldset').first().getByRole('button', { name: 'Dùng mặc định' }).click();
      assert.equal(await page.evaluate(() => cfg.sideShopLeft), null);
      await page.click('#sbClose');
    }
    if (process.argv.includes('--legacy-qty')) {
      await page.click('#btnToggleWm');
      await page.fill('#qtyBadgeFontSize', '44');
      await page.locator('#qtyBadgeFontSize').dispatchEvent('change');
      await page.fill('#qtyBadgeX', '75'); await page.locator('#qtyBadgeX').dispatchEvent('change');
      await page.fill('#qtyBadgeY', '60'); await page.locator('#qtyBadgeY').dispatchEvent('change');
      const settings = await page.evaluate(() => ({ fontSize: cfg.qtyBadge.fontSize, x: cfg.qtyBadge.x, y: cfg.qtyBadge.y }));
      assert.deepEqual(settings, { fontSize: 44, x: 75, y: 60 });
      await page.click('#sbClose');
    }
    if (await page.locator('#sidebar').evaluate(el => el.classList.contains('hidden'))) await page.click('#btnToggleWm');
    const newSettings = await page.evaluate(() => ({ text: cfg.footerMessageText, font: cfg.footerMessageFontSize, side: cfg.sideShopFontSize, layers: JSON.stringify(cfg.layers) }));
    await page.uncheck('#compactLayout');
    await page.waitForFunction(() => !document.querySelector('#compactLayout').disabled && !pages[0].compactPlan);
    assert(await page.locator('#footerMessageFontSize').isDisabled());
    assert.equal(await page.evaluate(() => pages.length), sourcePageCount);
    await page.check('#compactLayout');
    await page.waitForFunction(() => !document.querySelector('#compactLayout').disabled && !!pages[0].compactPlan);
    assert(!(await page.locator('#footerMessageFontSize').isDisabled()));
    assert.deepEqual(await page.evaluate(() => ({ text: cfg.footerMessageText, font: cfg.footerMessageFontSize, side: cfg.sideShopFontSize, layers: JSON.stringify(cfg.layers) })), newSettings);
    if (process.argv.includes('--footer-frame')) {
      // Đặt riêng khung lời nhắn, không để layer watermark mẫu che vùng cần đối chiếu.
      await page.uncheck('#wmEnabled');
      await page.evaluate(() => drawOverlays());
      const overlay = () => page.evaluate(() => pages[0].ovl.toDataURL());
      const frames = new Set([await overlay()]);
      for (const style of ['solid', 'dashed', 'dotted', 'pattern']) {
        await page.selectOption('#footerFrameStyle', style);
        if (style === 'pattern') {
          await page.fill('#footerFrameText', '🌟 Cảm ơn');
          assert(await page.locator('#footerFrameThickness').isHidden());
        } else {
          assert(await page.locator('#footerFrameText').isHidden());
        }
        await page.evaluate(() => drawOverlays());
        frames.add(await overlay());
      }
      assert.equal(frames.size, 5, 'Every style should produce its own preview');
      assert(await page.evaluate(async () => {
        const calls = [];
        const draw = drawFooterFrame;
        drawFooterFrame = (ctx, frame) => { calls.push(frame); draw(ctx, frame); };
        try {
          await drawOverlays();
          await preparePrintRoot(true);
          const [preview, printed] = calls;
          return calls.length === 2 && printed.style === 'pattern' && printed.text === '🌟 Cảm ơn' &&
            JSON.stringify(preview) === JSON.stringify(printed) &&
            document.querySelector('.print-page img').src === composePageCanvas(pages[0]).toDataURL('image/jpeg', .90);
        } finally {
          drawFooterFrame = draw;
        }
      }), 'Printed frame should match the preview');
      await page.evaluate(() => {
        window.exportedFrame = null;
        const draw = drawFooterFrame;
        drawFooterFrame = (ctx, frame) => { window.exportedFrame = frame; draw(ctx, frame); };
      });
    }
    await page.click('#sbClose');
    await page.locator('.page').screenshot({ path: path.join(output, 'compact-preview.png') });
    const downloaded = page.waitForEvent('download');
    await page.click('#btnDownload');
    const download = await downloaded;
    if (process.argv.includes('--footer-frame')) {
      assert.equal(await page.evaluate(() => window.exportedFrame?.text), '🌟 Cảm ơn');
    }
    await download.saveAs(path.join(output, 'compact-output.pdf'));
    const pdfBytes = [...fs.readFileSync(path.join(output, 'compact-output.pdf'))];
    const dimensions = await page.evaluate(async bytes => {
      const pdf = await PDFLib.PDFDocument.load(new Uint8Array(bytes));
      return { count: pdf.getPageCount(), ...pdf.getPage(0).getSize() };
    }, pdfBytes);
    assert.deepEqual(dimensions, { count: 1, width: 630, height: 900 });
    // Kiểm tra phân trang bằng chính CSS in của Chromium, không chỉ đếm phần tử DOM.
    for (const [width, height] of [[288, 432], [283.46, 425.2]]) {
      await page.evaluate(async ({ width, height }) => {
        const template = pages[0];
        pages = Array.from({ length: 6 }, (_, i) => ({ ...template, index: i + 1, originalIndex: i + 1, ptW: width, ptH: height }));
        preparePrintStyle();
        await preparePrintRoot(true);
      }, { width, height });
      const printPdf = await page.pdf({ preferCSSPageSize: true, printBackground: true });
      const count = await page.evaluate(async bytes => (await PDFLib.PDFDocument.load(new Uint8Array(bytes))).getPageCount(), [...printPdf]);
      assert.equal(count, 6, 'Six labels must print on exactly six sheets');
      fs.writeFileSync(path.join(output, `print-six-${width}.pdf`), printPdf);
    }
    assert.deepEqual(errors, []);
    console.log(JSON.stringify({ ...result, errors, output }));
  } finally { await browser.close(); }
})().catch(e => { console.error(e); process.exitCode = 1; });
