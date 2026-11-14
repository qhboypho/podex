import test from 'node:test';
import assert from 'node:assert/strict';
import '../watermark-zip.js';
test('batch archive stores each filename and original bytes with CRC and correct directory offsets',async()=>{
  const files=[{name:'01-ảnh.png',blob:new Blob(['123456789'])},{name:'02-photo.jpg',blob:new Blob(['second-image'])}];
  const zip=await FormWatermarkZip.pack(files),bytes=new Uint8Array(await zip.arrayBuffer()),view=new DataView(bytes.buffer);
  assert.equal(zip.type,'application/zip');
  let offset=0;
  for(const file of files){
    assert.equal(view.getUint32(offset,true),0x04034b50);
    const length=view.getUint16(offset+26,true),size=view.getUint32(offset+18,true);
    assert.equal(new TextDecoder().decode(bytes.slice(offset+30,offset+30+length)),file.name);
    assert.deepEqual(bytes.slice(offset+30+length,offset+30+length+size),new Uint8Array(await file.blob.arrayBuffer()));
    if(offset===0)assert.equal(view.getUint32(offset+14,true),0xcbf43926);
    offset+=30+length+size;
  }
  const end=bytes.length-22;
  assert.equal(view.getUint32(offset,true),0x02014b50);
  assert.equal(view.getUint32(end,true),0x06054b50);
  assert.equal(view.getUint16(end+10,true),2);
  assert.equal(view.getUint32(end+16,true),offset);
});
