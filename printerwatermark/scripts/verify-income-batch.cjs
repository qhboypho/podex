const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const path = require('node:path');
(async () => {
  const root = path.resolve(__dirname, '..');
  const context = await chromium.launchPersistentContext('', {
    proxy:{server:'http://127.0.0.1:1'}, channel:'chromium', headless:true,
    args:['--disable-extensions-except=' + root, '--load-extension=' + root]
  });
  try {
    const sw = context.serviceWorkers()[0] || await context.waitForEvent('serviceworker',{timeout:6000});
    const url = new URL(sw.url()).host;
    const seen = new Set(), errors = [];
    let peak = 0, created = 0;
    const ids = Array.from({ length:120 }, (_,i) => '587111111111111' + String(i).padStart(3,'0'));
    await context.route('https://seller-vn.tiktok.com/**', async route => {
      const id = new URL(route.request().url()).searchParams.get('order_no');
      if (!ids.includes(id)) return route.abort();
      seen.add(id);
      await route.fulfill({ contentType:'text/html; charset=utf-8', body:
        '<div>' + id + '</div><div>Số tiền bạn kiếm được</div><div>Thu nhập ước tính</div><div>' +
        (150000 + ids.indexOf(id)).toLocaleString('vi-VN') + '₫</div>' });
    });
    const page = await context.newPage();
    page.on('pageerror',e => errors.push(e.message));
    await page.goto('chrome-extension://' + url + '/viewer/viewer.html');
    await page.waitForFunction(() => !!document.querySelector('#readIncome').onclick);
    const base = context.pages().length;
    async function checkClosed() {
      // Chromium can deliver the page close event after tabs.remove resolves.
      await Promise.all(context.pages().slice(base).map(tab => tab.isClosed() ? null : tab.waitForEvent('close',{timeout:2000})));
      assert.equal(context.pages().length,base);
    }
    context.on('page', () => { created++; peak = Math.max(peak,context.pages().length-base); });
    const result = await page.evaluate(async ids => {
      // Attach the test route before the first navigation of extension-created tabs.
      const create = chrome.tabs.create.bind(chrome.tabs);
      chrome.tabs.create = async ({url,active}) => {
        const tab = await create({url:'about:blank',active});
        await new Promise(resolve => setTimeout(resolve,300));
        return chrome.tabs.update(tab.id,{url});
      };
      pages = [...ids,ids[2],'invalid'].map(orderId => ({orderId,hasShippingLayout:true,
        compactProducts:[{product:'Áo khoác gió thêu Chùa 2 lớp', variant:'Gió trần bông-Đen',qty:1}]}));
      const refresh = PWProfit.refresh;
      PWProfit.refresh = data => {
        if (data) window.received = new Map(data);
        refresh(data);
      };
      await PWIncome.start();
      return document.querySelector('#incomeStatus').textContent;
    },ids);
    console.log({peak,created,read:seen.size,status:result.slice(0,115),errors});
    assert.equal(seen.size,120);
    assert.equal(created,3);
    assert.ok(peak <= 3);
    assert.equal(await page.locator('#incomeStatus details[open]').count(),0);
    assert.equal(await page.evaluate(() => pages[2].profit),null);
    assert.equal(result,'');
    assert.deepEqual(await page.evaluate(ids=>ids.map(id=>window.received.get(id)?.value),ids),ids.map((_,i)=>150000+i));
    assert.deepEqual(errors,[]);
    await checkClosed();
    const resumed = await page.evaluate(async ids => {
      PWIncome.reset();
      pages = ids.map(orderId => ({orderId,hasShippingLayout:true}));
      const sent = new Set();
      const send = chrome.tabs.sendMessage.bind(chrome.tabs);
      let pause = true;
      chrome.tabs.sendMessage = async (...args) => {
        const item = await send(...args);
        if (item && pause) {
          sent.add(item.id);
          if (sent.size === 4) PWIncome.stop();
        }
        return item;
      };
      await PWIncome.start();
      pause = false;
      const saved = [...window.received.keys()];
      const repeated = [];
      chrome.tabs.sendMessage = async (...args) => {
        const item = await send(...args);
        if (item && saved.includes(item.id)) repeated.push(item.id);
        return item;
      };
      await PWIncome.start();
      return {saved:saved.length,repeated, after:document.querySelector('#incomeStatus').textContent};
    },ids.slice(0,9));
    assert.ok(resumed.saved > 0 && resumed.saved < 9);
    assert.deepEqual(resumed.repeated,[]);
    assert.equal(resumed.after,'');
    await checkClosed();
    assert.deepEqual(errors,[]);
    console.log('PASS: stop, retry missing IDs, close background tabs');
  } finally { await context.close(); }
})().catch(e => { console.error(e); process.exitCode = 1; });
