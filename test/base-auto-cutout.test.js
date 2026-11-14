import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
const source=readFileSync(new URL('../app.js',import.meta.url),'utf8');
const helper=source.slice(source.indexOf('  const automaticBaseCutouts'),source.indexOf('  async function applyLibraryBase'));
test('base preparation automatically detects background, caches processing and retains original',async()=>{
  let calls=0;const cutout=new Blob(['cutout']);
  const sandbox={createImageBitmap(){},ChromaKey:{processBlob:async(blob,options)=>{
    calls++;assert.equal(options.mode,'auto-all');assert.equal(options.force,false);
    return {blob:cutout,changed:true};
  }}};
  vm.createContext(sandbox);vm.runInContext(helper,sandbox);
  const original=new Blob(['original']);
  const result=await sandbox.prepareBaseAsset(original,'shirt.jpg',{width:100});
  assert.equal(result.blob,cutout);assert.equal(result.greenSourceBlob,original);
  assert.equal(result.name,'shirt-nensuot.png');
  await sandbox.prepareBaseAsset(original,'shirt.jpg',{});assert.equal(calls,1);
});
test('transparent base keeps its original blob and filename',async()=>{
  const sandbox={createImageBitmap(){},ChromaKey:{processBlob:async blob=>({blob,changed:false})}};
  vm.createContext(sandbox);vm.runInContext(helper,sandbox);
  const blob=new Blob(['transparent']),result=await sandbox.prepareBaseAsset(blob,'cutout.png',{});
  assert.equal(result.blob,blob);assert.equal(result.name,'cutout.png');
});
