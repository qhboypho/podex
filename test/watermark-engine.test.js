import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
const source=readFileSync(new URL('../watermark-engine.js',import.meta.url),'utf8');
function harness(){
  const calls=[];
  class Image {constructor(){this.naturalWidth=400;this.naturalHeight=100;}set src(value){queueMicrotask(()=>this.onload());}}
  const sandbox={Image,document:{fonts:{load:async()=>[]}}};vm.createContext(sandbox);vm.runInContext(source,sandbox);
  const context=new Proxy({}, {get:(_,name)=>(...args)=>calls.push([name,...args])});
  return {calls,context,draw:sandbox.FormWatermarkEngine.draw};
}
test('single watermark preserves multiline text and uses percentage coordinates at export size',async()=>{
  const {calls,context,draw}=harness();
  await draw(context,2000,1000,{wmType:'text',mode:'single',textContent:'MY BRAND\n© 2026',textSize:20,x:25,y:75,opacity:.5});
  assert.deepEqual(calls.find(c=>c[0]==='translate'),['translate',500,750]);
  const text=calls.filter(c=>c[0]==='fillText');
  assert.equal(text.length,2);assert.equal(text[0][1],'MY BRAND');
  assert.equal(text[1][3]-text[0][3],125);
});
test('non-square logos retain their aspect ratio',async()=>{
  const {calls,context,draw}=harness();
  await draw(context,400,400,{wmType:'logo',mode:'single',src:'logo.png',logoSizePx:80,x:50,y:50,opacity:1});
  const [,img,x,y,w,h]=calls.find(c=>c[0]==='drawImage');
  assert.equal(w,80);assert.equal(h,20);assert.equal(x,-40);assert.equal(y,-10);
});
for(const gridType of ['diagonal','straight','brick','radial','scatter','cross']){
  test(`${gridType} pattern renders without invalid coordinates`,async()=>{
    const {calls,context,draw}=harness();
    await draw(context,1200,800,{wmType:'text',mode:'grid',gridType,gridCols:3,gridRows:4,textContent:'© TEST',textSize:12,opacity:.3,rotation:-30});
    assert.ok(calls.filter(c=>c[0]==='fillText').length>=12);
    for(const call of calls)for(const value of call.slice(1))if(typeof value==='number')assert.ok(Number.isFinite(value));
  });
}
