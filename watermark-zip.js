(() => {
  const table=Array.from({length:256},(_,n)=>{for(let k=0;k<8;k++) n=n&1?0xedb88320^(n>>>1):n>>>1;return n>>>0;});
  const crc=bytes=>{let c=0xffffffff;for(const b of bytes)c=table[(c^b)&255]^(c>>>8);return (c^0xffffffff)>>>0;};
  const header=(size,values)=>{const a=new Uint8Array(size),v=new DataView(a.buffer);for(const [offset,value,bits] of values) bits===16?v.setUint16(offset,value,true):v.setUint32(offset,value,true);return a;};
  async function pack(files) {
    const chunks=[],central=[];let offset=0,centralSize=0;
    for(const file of files) {
      const name=new TextEncoder().encode(file.name),data=new Uint8Array(await file.blob.arrayBuffer());
      const checksum=crc(data),size=data.length;
      const local=header(30,[[0,0x04034b50],[4,20,16],[6,0x800,16],[14,checksum],[18,size],[22,size],[26,name.length,16]]);
      const dir=header(46,[[0,0x02014b50],[4,20,16],[6,20,16],[8,0x800,16],[16,checksum],[20,size],[24,size],[28,name.length,16],[42,offset]]);
      chunks.push(local,name,data);central.push(dir,name);offset+=30+name.length+size;centralSize+=46+name.length;
    }
    const end=header(22,[[0,0x06054b50],[8,files.length,16],[10,files.length,16],[12,centralSize],[16,offset]]);
    return new Blob([...chunks,...central,end],{type:'application/zip'});
  }
  globalThis.FormWatermarkZip={pack};
})();
