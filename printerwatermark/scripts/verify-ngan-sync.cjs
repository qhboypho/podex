const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const https = require('node:https');
const crypto = require('node:crypto');
const {execFileSync} = require('node:child_process');
(async () => {
  const root = path.resolve(__dirname, '..');
  const tmp = fs.mkdtempSync(path.join(require('node:os').tmpdir(),'pw-ngan-'));
  const key = path.join(tmp,'key.pem'), cert = path.join(tmp,'cert.pem');
  const winSSL = 'C:/Program Files/Git/usr/bin/openssl.exe';
  execFileSync(fs.existsSync(winSSL)?winSSL:'openssl',['req','-x509','-newkey','rsa:2048','-nodes','-keyout',key,'-out',cert,'-days','1','-subj','/CN=localhost'],{stdio:'ignore'});
  const tls = {key:fs.readFileSync(key),cert:fs.readFileSync(cert)};
  fs.unlinkSync(key); fs.unlinkSync(cert); fs.rmdirSync(tmp);
  const pin = crypto.createHash('sha256').update(crypto.createPublicKey(tls.key).export({type:'spki',format:'der'})).digest('base64');
  const server = https.createServer(tls);
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  server.unref();
  const ctx = await chromium.launchPersistentContext('', {
    channel:'chromium', headless:true,
    args:['--disable-extensions-except=' + root, '--load-extension=' + root,'--no-proxy-server',
      '--ignore-certificate-errors-spki-list='+pin,'--host-resolver-rules=MAP qh-spnote.pages.dev 127.0.0.1:'+server.address().port]
  });
  try {
    const sw = ctx.serviceWorkers()[0] || await ctx.waitForEvent('serviceworker',{timeout:6000});
    const page = await ctx.newPage();
    const calls = [], errors = [];
    page.on('pageerror',e=>errors.push(e.message));
    let price = 110000, failure = false, custom = true;
    await ctx.addCookies([{name:'test_session',value:'fixture',url:'https://qh-spnote.pages.dev/',secure:true,httpOnly:true,sameSite:'Lax'}]);
    server.on('request',(req,res) => {
      const route = {fulfill({status=200,json}){ res.writeHead(status,{'Content-Type':'application/json'});res.end(JSON.stringify(json)); }};
      const url = new URL(req.url,'https://localhost');
      calls.push([req.method,url.pathname+url.search,req.headers.cookie === 'test_session=fixture']);
      if (failure) return route.fulfill({status:401,json:{}});
      if (url.pathname === '/api/directory') return route.fulfill({json:{admin:true,clients:[{name:'Khác',fileId:'other'},{name:'Ngần',fileId:'correct'}]}});
      return route.fulfill({json:{customer:{name:'Ngần'},custom,prices:[{product:'Mẫu A',sku:'Đen',base:99000,price}]}});
    });
    await page.goto('chrome-extension://'+new URL(sw.url()).host+'/viewer/viewer.html');
    const setup = async () => {
      await page.waitForFunction(()=>!!document.querySelector('#syncCosts').onclick);
      await page.evaluate(()=>{
        cfg.printProfit = cfg.compactLayout = true;
        pages=[{orderId:'example',hasShippingLayout:true,compactProducts:[{product:'Áo TikTok',variant:'Vải A',qty:2}]}];
        PWProfit.refresh(new Map([['example',{value:300000,settled:false}]]));
      });
    };
    await setup();
    await page.evaluate(()=>chrome.storage.local.set({pwNganCosts:{rows:[['Mẫu A','Đen',90000]],aliases:{'["ao tiktok","vai a"]':'["mau a","den"]'}}}));
    await page.reload();
    await setup();
    const sync = () => page.evaluate(async()=>[await PWProfit.syncCosts(),pages[0].profit]);
    assert.deepEqual(await sync(),[true,80000]);
    price = 120000;
    assert.deepEqual(await page.evaluate(async()=>[await PWIncome.beforeOutput(pages),pages[0].profit]),[true,60000]);
    price = null;
    assert.deepEqual(await sync(),[true,102000]);
    custom = false;
    price = 1;
    assert.deepEqual(await sync(),[false,102000]);
    failure = true;
    await page.reload();
    await setup();
    assert.deepEqual(await sync(),[false,102000]);
    assert.equal(await page.evaluate(()=>PWIncome.beforeOutput(pages)),false);
    assert.ok(calls.every(([method,url,cookie])=>method==='GET' && cookie && ['/api/directory','/api/admin/customer-prices?fileId=correct'].includes(url)),JSON.stringify(calls));
    assert.deepEqual(errors,[]);
    console.log('PASS: authenticated GET, Ngần override, price change before print, base fallback, wrong catalog, offline cache, aliases, print warning');
  } finally {await ctx.close();server.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
