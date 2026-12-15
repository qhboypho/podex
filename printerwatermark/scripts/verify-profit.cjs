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
      window.chrome = { runtime: { getURL: s => new URL('../' + s, location.href).href },
        storage: { local: { get: async d => ({ ...d, ...JSON.parse(localStorage.getItem('mock') || '{}') }),
          set: async data => localStorage.setItem('mock', JSON.stringify({ ...JSON.parse(localStorage.getItem('mock') || '{}'), ...data })) },
          sync: { get: async d => d } } };
    });
    await page.goto(pathToFileURL(path.resolve(__dirname, '../viewer/viewer.html')).href);
    for (const size of ['M','XL']) {
      await page.waitForFunction(() => !!document.querySelector('#editCosts').onclick);
      await page.evaluate(size => {
        pages = [{ hasShippingLayout:true, orderId:'abc', compactProducts:[
          {product:'Áo khoác dài', variant:'Gió thường', size, qty:2},
          {product:'Áo B', variant:'Đen', size, qty:1}
        ] }];
        document.querySelector('#editCosts').click();
      },size);
      await page.waitForSelector('#costDialog[open]');
      if (size === 'M') {
        await page.fill('#catalogText','Áo A\tNhựa\t50.000\nÁo B\tĐen\t60000');
        await page.click('#applyCatalog');
        await page.locator('#costPairs select').first().selectOption({index:1});
        await page.click('#saveCosts');
        await page.waitForSelector('#costDialog', {state:'hidden'});
      }
      const output = await page.evaluate(() => {
        const p = pages[0];
        p.compactPlan = {W:600,H:900,shipBottom:450,rowHeight:60,products:p.compactProducts};
        const amounts = [];
        cfg.printProfit = cfg.compactLayout = true;
        PWProfit.refresh(new Map([['abc',{value:180697,settled:false}]]));
        PWProfit.draw({save(){},restore(){},fillText(t){amounts.push(t)}},p);
        p.compactProducts[1].variant='Khác';
        PWProfit.refresh();
        return [amounts,p.profit];
      });
      assert.deepEqual(output,[['20.697'],null]);
      if (size === 'XL') {
        const profits = await page.evaluate(async () => {
          const first = pages[0];
          first.compactProducts[1].variant = 'Đen';
          pages.push({...first,orderId:'def',compactProducts:[first.compactProducts[1]]});
          PWProfit.refresh(new Map([['abc',{value:180697}],['def',{value:120000}]]));
          const values = () => pages.map(p => p.profit);
          const toggle = document.querySelector('#deductAds');
          const input = document.querySelector('#adsPerOrder');
          const before = values();
          toggle.click();
          input.value = '25.000';
          input.dispatchEvent(new Event('input'));
          const after = values();
          PWProfit.refresh();
          const again = values();
          toggle.click();
          const restored = values();
          pages.pop();
          await configStore.flush();
          return [before,after,again,restored];
        });
        assert.deepEqual(profits,[[20697,60000],[-4303,35000],[-4303,35000],[20697,60000]]);
      }
      if (size === 'M') await page.reload();
    }
    await page.evaluate(() => {
      document.querySelector('#costDialog').close();
      editing = true;
      Object.assign(cfg,{enabled:false,footerNameEnabled:false,footerMessageEnabled:false,sizeBadge:null,qtyBadge:null});
      const el = document.createElement('div');
      el.className = 'page';
      el.style.cssText = 'position:fixed;left:30px;top:80px;width:400px;height:600px;z-index:1000';
      document.querySelector('#pages').classList.remove('hidden');
      document.querySelector('#pages').append(el);
      const base = document.createElement('canvas');
      base.width = 600; base.height = 900;
      Object.assign(pages[0],{el,base,ovl:base.cloneNode(),scale:2,profit:20697,orderTotal:255087,rendered:true});
      cfg.showOrderTotal = true;
      orderTotalLabel.syncFields();
      PWProfit.syncFields();
      for(const [id,value] of Object.entries({profitFontSize:16,profitX:65,profitY:50,orderTotalFontSize:12,orderTotalX:80,orderTotalY:40})) {
        const input = document.getElementById(id);
        input.value = value;
        input.dispatchEvent(new Event('input'));
      }
      buildHandles();
    });
    const box = await page.locator('.profit-handle').boundingBox();
    await page.mouse.move(box.x+11,box.y+11);
    await page.mouse.down();
    await page.mouse.move(box.x+51,box.y+71);
    await page.mouse.up();
    const total = await page.locator('.orderTotal-handle').boundingBox();
    await page.mouse.move(total.x+11,total.y+11);
    await page.mouse.down();
    await page.mouse.move(total.x-29,total.y-49);
    await page.mouse.up();
    const drawn = await page.evaluate(async () => {
      await configStore.flush();
      const out = [], original = CanvasRenderingContext2D.prototype.fillText;
      CanvasRenderingContext2D.prototype.fillText = function(t,x,y) { out.push([this.font,x,y]); };
      drawOverlayForPage(pages[0]);
      composePageCanvas(pages[0]);
      CanvasRenderingContext2D.prototype.fillText = original;
      return out;
    });
    const expected = [['bold 24px Arial',420,270],['bold 32px Arial',450,540]];
    assert.deepEqual(drawn,[...expected,...expected]);
    await page.reload();
    await page.waitForFunction(()=>!!document.querySelector('#resetProfit').onclick);
    assert.deepEqual(await page.evaluate(()=>[cfg.profitFontSize,cfg.profitX,cfg.profitY]),[16,75,60]);
    assert.deepEqual(await page.evaluate(()=>[cfg.deductAds,cfg.adsPerOrder]),[false,25000]);
    assert.deepEqual(await page.evaluate(()=>[cfg.orderTotalFontSize,cfg.orderTotalX,cfg.orderTotalY]),[12,70,30]);
    assert.deepEqual(await page.evaluate(()=>{
      document.querySelector('#resetOrderTotal').click();
      return [cfg.orderTotalFontSize,cfg.orderTotalX,cfg.orderTotalY,cfg.profitFontSize,cfg.profitX,cfg.profitY];
    }),[null,null,null,16,75,60]);
    assert.deepEqual(await page.evaluate(()=>{
      document.querySelector('#resetProfit').click();
      return [cfg.profitFontSize,cfg.profitX,cfg.profitY];
    }),[null,null,null]);
    async function openPrices(size) {
      await page.waitForFunction(() => !!document.querySelector('#editCosts').onclick);
      await page.evaluate(size => {
        pages = [{hasShippingLayout:true,orderId:'test',compactProducts:[
          {product:'Áo B',variant:'Mới',size,qty:2},
          {product:'Áo B',variant:'Đen',size,qty:1}
        ]}];
        PWProfit.refresh(new Map([['test',{value:300000}]]));
        document.querySelector('#editCosts').click();
      }, size);
      await page.waitForSelector('#costDialog[open]');
    }
    await openPrices('S');
    const inputs = page.locator('#costPairs input');
    await inputs.first().fill('85.00');
    await page.click('#saveCosts');
    await page.waitForSelector('#costError:not(:empty)');
    await inputs.first().fill('85.000');
    await inputs.last().fill('70000');
    await page.click('#saveCosts');
    await page.waitForSelector('#costDialog',{state:'hidden'});
    assert.equal(await page.evaluate(()=>pages[0].profit),60000);
    await page.evaluate(()=>chrome.storage.local.set({pwNganSync:{time:Date.now()+1000,rows:[['Áo B','Đen',65000]]}}));
    await page.reload();
    await openPrices('XL');
    assert.equal(await inputs.first().inputValue(),'85.000');
    assert.equal(await page.evaluate(()=>pages[0].profit),60000);
    await inputs.last().fill('');
    await page.click('#saveCosts');
    await page.waitForSelector('#costDialog',{state:'hidden'});
    assert.equal(await page.evaluate(()=>pages[0].profit),65000);
    assert.deepEqual(errors,[]);
    console.log('PASS: remembered mapping, changed size, two SKUs, quantity, missing price, estimated profit');
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
