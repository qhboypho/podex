const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
(async () => {
  const browser = await chromium.launch();
  try {
    const seller = await browser.newPage();
    const ids = ['587000000000000101', '587000000000000102', '587000000000000103'];
    await seller.setContent(ids.map((id, i) => `<article><header>ID đơn hàng: <span>${id}</span></header>
      <div>Áo khoác</div><div>${['245.180₫', '233.928đ', '50.000₫ 60.000₫'][i]}</div>
      <div>Thanh toán khi giao hàng</div></article>`).join(''));
    await seller.evaluate(() => {
      window.chrome = { runtime: { id: 'test', onMessage: { addListener: fn => window.read = fn } },
        storage: { local: { get: async () => ({ wmConfig: { showOrderTotal: true } }) }, onChanged: { addListener() {} } } };
    });
    await seller.addScriptTag({ path: path.resolve(__dirname, '../seller-totals.js') });
    const result = await seller.evaluate(ids => new Promise(resolve =>
      window.read({ type: 'PW_READ_TOTALS', ids }, { id: 'test' }, resolve)), ids);
    assert.deepEqual(result, [[ids[0], 245180], [ids[1], 233928], [ids[2], null]]);
    await seller.evaluate(id => {
      window.chrome.runtime.sendMessage = async msg => { window.cached = msg.changes; };
      document.body.innerHTML = `<article><header>ID đơn hàng: ${id}</header>
        <div>Giá sản phẩm 300.000₫</div><div>245.180 ₫</div><div>Thanh toán khi giao hàng</div>
        <button> Sắp xếp vận chuyển và in </button></article>`;
      document.querySelector('button').click();
      document.body.replaceChildren();
    }, '587000000000000008');
    assert.deepEqual(await seller.evaluate(() => window.cached), [['587000000000000008', 245180]]);
    const tableResults = await seller.evaluate(async ids => {
      const header = id => `<tr><td>ID đơn hàng: <a href="https://seller-vn.tiktok.com/order/detail?order_no=${id}&shop_region=VN">${id}</a></td></tr>`;
      const detail = price => `<tr><td>Áo 300.000₫</td><td><div>${price}₫</div><div>Thanh toán khi giao hàng</div></td></tr>`;
      document.body.innerHTML = `<table><tbody>${header(ids[0])}${detail('262.650')}<tr><td></td></tr>
        ${header(ids[1])}${header(ids[2])}${detail('245.180')}</tbody></table>`;
      return new Promise(resolve => window.read({ type: 'PW_READ_TOTALS', ids }, { id: 'test' }, resolve));
    }, ['587000000000000008', '587000000000000009', '587000000000000010']);
    assert.deepEqual(tableResults, [['587000000000000008', 262650], ['587000000000000010', 245180]]);
    const page = await browser.newPage();
    await page.addInitScript(result => {
      window.chrome = { runtime: { getURL: s => new URL('../' + s, location.href).href },
        tabs: { query: async () => [{ id: 1 }, { id: 2 }], sendMessage: async id => id === 1 ? result : [[result[1][0], 1]] },
        storage: { local: { get: async d => d, set: async () => {} }, sync: { get: async d => d } } };
    }, result);
    await page.goto(pathToFileURL(path.resolve(__dirname, '../viewer/viewer.html')).href);
    await page.waitForFunction(() => !!configStore);
    const drawn = await page.evaluate(async ids => {
      cfg.showOrderTotal = true;
      pages = ids.map(orderId => ({ orderId, hasShippingLayout: true, compactPlan: { W: 630, H: 900, products: [{}], rowHeight: 90, shipBottom: 450 } }));
      await readOrderTotals();
      const labels = [];
      const ctx = { save() {}, restore() {}, fillText: text => labels.push(text) };
      for (const p of pages) drawOrderTotal(ctx, p);
      return labels;
    }, ids);
    assert.deepEqual(drawn, ['245.180']);
    await seller.route('https://seller-vn.tiktok.com/**', route => route.fulfill({ contentType: 'text/html', body: '<body></body>' }));
    await seller.goto('https://seller-vn.tiktok.com/order/detail?order_no=' + ids[0]);
    await seller.evaluate(() => {
      window.chrome = { runtime: { id: 'test', onMessage: { addListener: fn => window.read = fn } },
        storage: { local: { get: async () => ({}) }, onChanged: { addListener() {} } } };
    });
    await seller.addScriptTag({ path: path.resolve(__dirname, '../seller-totals.js') });
    const income = (id, line) => seller.evaluate(([id, line]) => {
      document.body.innerText = [id, 'Tổng cộng', '255.087₫', 'Số tiền bạn kiếm được', 'Phí dịch vụ SFR ước tính', '3.255₫', line].join('\n');
      return new Promise(resolve => window.read({ type: 'PW_READ_INCOME' }, { id: 'test' }, resolve));
    }, [id, line]);
    const estimate = await income(ids[0], 'Thu nhập ước tính\n180.697₫');
    assert.deepEqual(estimate, { id: ids[0], value: 180697, settled: false, orderTotal: 255087 });
    const final = await income(ids[0], 'Đã quyết toán vào 15/12/2026\n133.252₫');
    assert.deepEqual(final, { id: ids[0], value: 133252, settled: true, orderTotal: 255087 });
    assert.equal(await income(ids[1], 'Thu nhập ước tính\n180.697₫'), null);
    assert.equal(await income(ids[0], ''), null);
    await page.evaluate(items => {
      chrome.tabs.sendMessage = async id => items[id - 1];
      const refresh = PWProfit.refresh;
      PWProfit.refresh = data => {
        window.selectedIncome = data.get(items[0].id);
        refresh(data);
      };
      return PWIncome.start();
    }, [estimate, final]);
    assert.deepEqual(await page.evaluate(()=>window.selectedIncome),final);
    await page.evaluate(() => {
      cfg.showOrderTotal = false;
      cfg.printProfit = true;
      cfg.enabled = cfg.footerNameEnabled = cfg.footerMessageEnabled = false;
      cfg.sizeBadge = cfg.qtyBadge = null;
      chrome.tabs.query = async () => [];
      const base = document.createElement('canvas');
      base.width = 630; base.height = 900;
      pages = [Object.assign(pages[0], {profit: 70200, base, ovl:base.cloneNode(), rendered:true,
        el:document.createElement('div'), scale:2, ptW:315, ptH:450})];
      window.labels = [];
      const original = CanvasRenderingContext2D.prototype.fillText;
      CanvasRenderingContext2D.prototype.fillText = function(t,x,y,...args) {
        if (this === pages[0].ovl.getContext('2d')) window.labels.push([t,x,y]);
        original.call(this,t,x,y,...args);
      };
    });
    await page.click('#btnToggleWm',{timeout:3000});
    for (const on of [true,false,true]) {
      await page.evaluate(()=>{window.labels=[];});
      await page.click('#showOrderTotal',{timeout:3000});
      await page.waitForFunction(()=>window.labels.length>0,null,{timeout:2500});
      const labels = await page.evaluate(()=>window.labels);
      assert.deepEqual(labels.filter(r=>r[0]==='70.200').pop(),['70.200',630*.74,450+900*.0575+90]);
      assert.equal(labels.some(r=>r[0]==='255.087'),on);
    }
    const positions = await page.evaluate(()=>{
      return [74,95,30,null].map(x=>{
        cfg.printProfit = x !== null;
        cfg.profitX = x;
        window.labels = [];
        drawOverlayForPage(pages[0]);
        return window.labels;
      });
    });
    assert.equal(positions[1].find(r=>r[0]==='70.200')[1],630*.95);
    for (const labels of positions)
      assert.deepEqual(labels.find(r=>r[0]==='255.087'),['255.087',630*.958,450+900*.0575+90]);
    console.log('PASS: matched VND by order ID, omitted ambiguous and conflicting totals');
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
