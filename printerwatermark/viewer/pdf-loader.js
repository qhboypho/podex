'use strict';

const PWPDFLoader = (() => {
  function dataUrl(blob) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = () => reject(reader.error || new Error('Không đọc được PDF'));
      reader.readAsDataURL(blob);
    });
  }
  async function fetchData(url) {
    let lastError;
    for (const credentials of ['include', 'omit']) {
      try {
        const response = await fetch(url, { credentials });
        if (!response.ok) throw new Error('HTTP ' + response.status);
        const blob = await response.blob();
        const header = new Uint8Array(await blob.slice(0, 5).arrayBuffer());
        if (header.length < 5 || header[0] !== 0x25 || header[1] !== 0x50 || header[2] !== 0x44 || header[3] !== 0x46) {
          throw new Error('Server trả về nội dung không phải PDF (có thể link đã hết hạn)');
        }
        // FileReader mã hoá native, không ghép từng byte thành chuỗi trong service worker.
        return { ok: true, data: await dataUrl(blob.type === 'application/pdf' ? blob : new Blob([blob], { type: 'application/pdf' })) };
      } catch (error) { lastError = error; }
    }
    throw lastError || new Error('Không tải được PDF');
  }
  async function prefetchText(doc, readText, concurrency = 3) {
    let next = 1;
    const run = async () => {
      while (next <= doc.numPages) {
        const index = next++;
        try { await readText(await doc.getPage(index)); } catch (error) { /* Luồng đọc chính sẽ thử lại và báo lỗi như cũ. */ }
      }
    };
    await Promise.all(Array.from({ length: Math.min(concurrency, doc.numPages) }, run));
  }
  return { fetchData, prefetchText };
})();
