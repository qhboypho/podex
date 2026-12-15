const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const path = require('node:path');
(async () => {
  const root = path.resolve(process.argv[2] || path.join(__dirname,'..'));
  const ctx = await chromium.launchPersistentContext('', {
    channel:'chromium', headless:true,
    args:['--disable-extensions-except=' + root, '--load-extension=' + root]
  });
  try {
    const worker = ctx.serviceWorkers()[0] || await ctx.waitForEvent('serviceworker');
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', e=>errors.push(e.message));
    let calls = 0;
    function release(v) {
      const tag_name = 'printerwatermark-v'+v;
      return {tag_name,assets:[{browser_download_url:'https://github.com/qhboypho/podex/releases/download/'+tag_name+'/printerwatermark-'+v+'.zip'}]};
    }
    const version = await worker.evaluate(()=>chrome.runtime.getManifest().version);
    const next = (+version.split('.')[0]+1)+'.10.0';
    let data = [release(version),release(next),{...release('99.0.0'),prerelease:true},{...release('100.0.0'),assets:[]}];
    await ctx.route('https://api.github.com/**', route=>{
      calls++;
      return data ? route.fulfill({json:data}) : route.abort();
    });
    const open = async file=>{
      await page.goto(new URL(file,worker.url()).href);
      await page.waitForSelector('#pwUpdates button:enabled',{state:'attached',timeout:5000});
    };
    const link = page.locator('#pwUpdates a');
    await open('popup/popup.html');
    assert.equal(await link.getAttribute('href'),release(next).assets[0].browser_download_url);
    await open('viewer/viewer.html');
    assert.equal(await link.evaluate(el=>el.hidden),false);
    assert.equal(calls,1);
    data = null;
    const check = async ()=>{
      await page.locator('#pwUpdates button').evaluate(el=>el.click());
      await page.waitForFunction(()=>!document.querySelector('#pwUpdates button').disabled);
    };
    await check();
    assert.equal(await link.evaluate(el=>el.hidden),false);
    data = [release(version)];
    await check();
    assert.equal(await link.evaluate(el=>el.hidden),true);
    assert.equal(calls,3);
    assert.deepEqual(errors,[]);
    console.log('PASS updates, offline, cache, manual check, stable ZIP only');
  } finally {await ctx.close();}
})().catch(e=>{console.error(e);process.exitCode=1});
