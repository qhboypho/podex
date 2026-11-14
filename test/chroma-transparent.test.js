import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
const source=readFileSync(new URL('../chroma-key.js',import.meta.url),'utf8');
function harness(alpha) {
  const width=12,height=12,data=new Uint8ClampedArray(width*height*4);
  for(let i=0;i<data.length;i+=4) data.set([0,220,10,255],i);
  data[3]=alpha;
  let encoded=false;
  const context={drawImage(){},getImageData:()=>({data,width,height}),putImageData(){}};
  const sandbox={createImageBitmap:async()=>({width,height,close(){}}),document:{createElement:()=>({getContext:()=>context,toBlob:callback=>{encoded=true;callback(new Blob(['processed']));}})}};
  vm.createContext(sandbox);vm.runInContext(source,sandbox);
  return {process:sandbox.FormChromaKey.processBlob,data,encoded:()=>encoded};
}
for(const alpha of [0,128,254]) {
 for(const mode of ['auto','auto-all']) {
  test(`${mode} preserves original green image with alpha ${alpha}`,async()=>{
    const h=harness(alpha),original=h.data.slice(),blob=new Blob(['transparent-artwork']);
    const result=await h.process(blob,{mode,shadowGreen:true});
    assert.equal(result.blob,blob);assert.equal(result.changed,false);
    assert.deepEqual(h.data,original);assert.equal(h.encoded(),false);
  });
 }
}
test('opaque green backgrounds are still removed automatically',async()=>{
  const h=harness(255),result=await h.process(new Blob(['opaque']),{mode:'auto'});
  assert.equal(result.changed,true);assert.equal(h.encoded(),true);
});
test('explicit manual green removal remains available on a transparent image',async()=>{
  const h=harness(0),result=await h.process(new Blob(['manual']),{mode:'green',force:true});
  assert.equal(result.changed,true);assert.equal(h.encoded(),true);
});
