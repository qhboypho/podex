'use strict';

const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => Array.from(el.querySelectorAll(s));

const FONT_LIST = ['Arial', 'Segoe UI', 'Tahoma', 'Verdana', 'Times New Roman', 'Georgia', 'Courier New', 'Impact'];

let pdfDoc = null;
let docName = '';
let pages = [];
let zoom = 'fit';
let editing = false;
let cfg = { enabled: true, layers: [] };
let skipArchive = false;
let searchIndex = null;
let searchHits = [];
let searchCurrent = -1;
let searchToken = 0;

const imgCache = new Map();
// pdf.js dùng lại PDFPageProxy: chia sẻ text giữa gom đơn, tìm kiếm và render.
const pageTextCache = new WeakMap();
function getPageText(page) {
  if (!pageTextCache.has(page)) {
    const pending = page.getTextContent().catch(e => {
      pageTextCache.delete(page);
      throw e;
    });
    pageTextCache.set(page, pending);
  }
  return pageTextCache.get(page);
}
let drag = null;
let redrawQueued = false;
let configStore = null;
let currentImgLayerId = null;

const uid = () => 'l' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const clampPct = v => Math.round(clamp(v, 0, 100) * 10) / 10;

function isDarkColor(hex) {
  let c = String(hex || '').replace('#', '').trim();
  if (c.length === 3) c = c.split('').map(x => x + x).join('');
  if (c.length !== 6) return false;
  const num = parseInt(c, 16);
  if (isNaN(num)) return false;
  const r = (num >> 16) & 255;
  const g = (num >> 8) & 255;
  const b = num & 255;
  return (0.299 * r + 0.587 * g + 0.114 * b) < 128;
}

function defaultCfg() {
  return {
    enabled: true,
    footerNameEnabled: true,
    showOrderTotal: false,
    orderTotalFontSize: null,
    orderTotalX: null,
    orderTotalY: null,
    profitFontSize: null,
    deductAds: false,
    adsPerOrder: 0,
    profitX: null,
    profitY: null,
    footerMessageEnabled: true,
    footerMessageText: '★ Nếu chim ưng hãy cho shop đánh giá 5 sao nhé ^_^\n★ Cần hoàn nhanh cứ nhắn shop hỗ trợ đừng đánh rá 1 sao nhé khách yêu !',
    footerMessageFontSize: 16,
    footerMessageBold: true,
    footerMessageAlign: 'center',
    footerMessageX: 50,
    footerMessageY: 100,
    footerMessageWidth: 94,
    footerFrameStyle: 'none',
    footerFrameThickness: 1,
    footerFrameOpacity: 100,
    footerFramePadding: 3,
    footerFrameText: '★',
    footerFrameSize: 8,
    layers: [],
    zoom: 'fit',
    thermal: false,
    compactLayout: true,
    sideShopEnabled: true,
    sideShopFontSize: 18,
    sideShopFontVersion: 2,
    sideShopBold: true,
    sideShopLeft: null,
    sideShopRight: null,
    groupCountEnabled: false,
    groupCountFontSize: 28,
    groupCountX: 10,
    groupCountY: 75,
    autoSort: true,
    autoSortMigrated: true,
    sizeBadge: {
      enabled: false,
      fontSize: 26,
      bold: true,
      x: 82,
      y: 12,
      color: '#000000',
      bgEnabled: true,
      bgColor: '#ffffff',
      prefix: ''
    },
    qtyBadge: {
      enabled: false,
      fontSize: 28,
      bold: true,
      x: 82,
      y: 22,
      color: '#e11d48',
      bgEnabled: true,
      bgColor: '#ffffff',
      prefix: 'SL: ',
      samplePreview: false
    }
  };
}

let metadataScanned = false;
let isSorted = false;
let orderGroupsCount = 0;
let carrierGroupsCount = 0;

async function ensurePagesMetadataScanned(showProgress = false) {
  if (metadataScanned) return;
  const total = pages.length;
  if (!total) return;

  if (showProgress && total > 15) {
    setBusy('Đang quét thông tin đơn: 0/' + total + ' tem...');
  }

  for (const p of pages) {
    const i = p.originalIndex;
    if (!p.sizeText || !p.productName || !p.skuText || !p.orderId || !p.carrier || p.qty === undefined) {
      try {
        const page = await pdfDoc.getPage(i);
        const tc = await getPageText(page);
        const t = tc.items.map(it => it.str || '').join(' ');
        if (!p.carrier) p.carrier = extractCarrierFromText(t, tc.items);
        const allRows = getTableCols(tc.items);
        const tbl = PWCompactLayout.productRows(tc.items, allRows)[0] || allRows;
        if (tbl) {
          if (tbl.productName && !p.productName) p.productName = tbl.productName;
          if (tbl.skuText && !p.skuText) p.skuText = tbl.skuText;
          else if (tbl.sellerSkuText && !p.skuText) p.skuText = tbl.sellerSkuText;
          if (tbl.skuText) {
            const sz = extractSizeFromText(tbl.skuText, null);
            if (sz) p.sizeText = sz;
          }
        }
        if (!p.sizeText) p.sizeText = extractSizeFromText(t, tc.items);
        if (!p.productName) p.productName = extractProductFromText(t, tc.items);
        if (!p.skuText) p.skuText = extractSkuFromText(t, tc.items);
        if (!p.qty || p.qty === 1) p.qty = extractQuantityFromText(t, tc.items);
        if (!p.orderId) {
          const om = t.match(/order[\s_-]*id[:\s#]*([0-9]{8,25})/i);
          if (om) p.orderId = om[1];
          else {
            const cm = t.match(/\b(spx[a-z0-9]{6,25}|vngh[a-z0-9]{6,25}|ghn\d{8,20}|ghtk\d{8,20}|jv\d{8,20}|jt\d{10,22})\b/i);
            if (cm) p.orderId = cm[1];
          }
        }
        p.sizeRank = getSizeRank(p.sizeText);
      } catch (e) { }
    }
    if (showProgress && total > 20 && i % 25 === 0) {
      setBusy('Đang quét thông tin VC, SP & SKU: ' + i + '/' + total + ' tem...');
      await new Promise(r => setTimeout(r, 0));
    }
  }

  metadataScanned = true;
  if (showProgress) setBusy(null);
}

function updateSortButtonUI() {
  const btn = $('#btnSortOrders');
  if (!btn) return;
  if (pages.length <= 1) {
    btn.classList.add('hidden');
    return;
  }
  btn.classList.remove('hidden');
  if (isSorted) {
    btn.classList.add('active');
    const carrierPrefix = carrierGroupsCount > 1 ? (carrierGroupsCount + ' bên VC & ') : '';
    btn.innerHTML = '🔀 Đã gom ' + carrierPrefix + 'SP & SKU (' + orderGroupsCount + ')';
    btn.title = 'Bấm để quay về thứ tự gốc ban đầu của sàn';
    $('#docPages').textContent = pages.length + ' trang (Đã gom ' + carrierPrefix + orderGroupsCount + ' nhóm SP & SKU)';
  } else {
    btn.classList.remove('active');
    btn.innerHTML = '🔀 Sắp xếp theo VC, SP & Size';
    btn.title = 'Gom nhóm các tem theo hãng vận chuyển, cùng tên sản phẩm, SKU và size đứng liền nhau để dễ soạn hàng';
    $('#docPages').textContent = pages.length + ' trang';
  }
}

async function applyOrderSorting(notifyUser = false) {
  if (!pages.length) return;
  await ensurePagesMetadataScanned(true);

  const groups = groupPagesIntoOrders(pages);
  const distinctGroups = new Set(groups.map(g => (g.carrier || 'KXD') + '___' + (g.productName || 'KXD') + '___' + cleanBaseSku(g.skuText, g.sizeText) + '___' + (g.sizeText || 'KXD'))).size;
  const distinctCarriers = new Set(groups.map(g => g.carrier).filter(Boolean)).size;
  orderGroupsCount = distinctGroups;
  carrierGroupsCount = distinctCarriers;

  pages = sortOrderGroups(groups);
  isSorted = true;
  if (cfg.groupCountEnabled) await refreshGroupCounts();

  const container = $('#pages');
  for (const p of pages) {
    container.append(p.el);
  }

  updateSortButtonUI();

  if (cfg.groupCountEnabled) await drawOverlays();

  if (notifyUser) {
    const vcMsg = distinctCarriers > 1 ? ('theo ' + distinctCarriers + ' hãng vận chuyển và ') : '';
    toast('Đã gom nhóm ' + pages.length + ' tem ' + vcMsg + 'thành ' + distinctGroups + ' nhóm SP & SKU!');
  }
}

function resetPagesToOriginalOrder() {
  if (!pages.length) return;
  pages.sort((a, b) => a.originalIndex - b.originalIndex);
  isSorted = false;
  if (cfg.groupCountEnabled) {
    assignGroupCounts();
    drawOverlays();
  }

  const container = $('#pages');
  for (const p of pages) {
    container.append(p.el);
  }

  updateSortButtonUI();
}

async function toggleSortOrders() {
  if (!pages.length) return;
  if (isSorted) {
    resetPagesToOriginalOrder();
    toast('Đã chuyển về thứ tự gốc ban đầu của sàn.');
  } else {
    await applyOrderSorting(true);
  }
}

function newTextLayer() {
  return {
    id: uid(), type: 'text',
    text: 'ĐÃ XỬ LÝ ĐƠN HÀNG',
    fontFamily: 'Arial', fontSize: 22, bold: true, italic: false,
    color: '#e11d48', opacity: 45, rotation: -30,
    x: 50, y: 45, repeat: 'none', tileX: 45, tileY: 30,
    bgEnabled: false, bgColor: '#ffffff',
    maxWidth: 92,
    align: 'center'
  };
}

function newImageLayer() {
  return {
    id: uid(), type: 'image', dataUrl: '',
    width: 28, opacity: 60, rotation: 0,
    x: 50, y: 12, repeat: 'none', tileX: 45, tileY: 30
  };
}

pdfjsLib.GlobalWorkerOptions.workerSrc = chrome.runtime.getURL('pdfjs/pdf.worker.min.js');

// ---------- config ----------
function setConfigSaveStatus(state, error) {
  const status = $('#configSaveStatus');
  if (status) {
    status.textContent = state === 'saving' ? 'Đang lưu…' : state === 'saved' ? 'Đã lưu' : 'Lỗi lưu cài đặt';
    status.dataset.error = String(state === 'error');
    status.title = error ? String(error.message || error) : '';
  }
  if (error) console.warn('[PW] Lưu/đọc cấu hình lỗi:', error);
}

async function loadCfg() {
  try {
    const o = await PWConfigStore.read(chrome.storage.local);
    const old = o.wmConfig && typeof o.wmConfig === 'object' ? o.wmConfig : null;
    cfg = Object.assign(defaultCfg(), old || {});
    cfg.sizeBadge = Object.assign(defaultCfg().sizeBadge, old && old.sizeBadge || {});
    cfg.qtyBadge = Object.assign(defaultCfg().qtyBadge, old && old.qtyBadge || {});
    configStore = PWConfigStore.create({ storage: chrome.storage.local, getConfig: () => cfg, onStatus: setConfigSaveStatus });
    let migrated = false;
    // Cập nhật một lần cỡ mặc định cũ theo yêu cầu tăng chữ tên shop.
    if (old && !old.sideShopFontVersion && old.sideShopFontSize === 12) {
      cfg.sideShopFontSize = 18; cfg.sideShopFontVersion = 2; migrated = true;
    }
    // Mặc định tự động gom nhóm SP & SKU khi mở file cho tất cả người dùng
    if (old && !old.autoSortMigrated) {
      cfg.autoSort = true; cfg.autoSortMigrated = true; migrated = true;
    }
    if (migrated) await saveCfg();
  } catch (error) {
    cfg = defaultCfg();
    setConfigSaveStatus('error', error);
  }
}

function saveCfg(replace = false) {
  if (!configStore) return Promise.resolve(false);
  return replace ? configStore.replace() : configStore.save();
}

window.addEventListener('pagehide', () => {
  // Tab cũ không có chỉnh sửa không được ghi đè snapshot lên cấu hình mới.
  if (configStore) configStore.flush();
});

async function exportConfig() {
  try {
    if (configStore) await configStore.flush();
    const persisted = await PWConfigStore.read(chrome.storage.local);
    const now = new Date();
    const stamp = String(now.getFullYear()) +
      String(now.getMonth() + 1).padStart(2, '0') +
      String(now.getDate()).padStart(2, '0');
    const data = {
      version: 1,
      app: 'watermark-in-don-hang',
      exportedAt: now.toISOString(),
      wmConfig: persisted.wmConfig || cfg
    };
    const json = JSON.stringify(data, null, 2);
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'watermark-cai-dat-' + stamp + '.json';
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
    toast('Đã xuất file cài đặt (' + (cfg.layers ? cfg.layers.length : 0) + ' watermark)!');
  } catch (e) {
    toast('Lỗi khi xuất cài đặt: ' + (e && e.message || e));
  }
}

function importConfigFile(file) {
  if (!file) return;
  const reader = new FileReader();
  reader.onload = async () => {
    try {
      const parsed = JSON.parse(String(reader.result));
      if (!parsed || typeof parsed !== 'object') {
        throw new Error('Định dạng file không hợp lệ');
      }

      const rawCfg = (parsed.wmConfig && typeof parsed.wmConfig === 'object') ? parsed.wmConfig : parsed;

      if (!Array.isArray(rawCfg.layers)) {
        throw new Error('File không chứa danh sách lớp watermark (layers)');
      }

      const merged = Object.assign(defaultCfg(), rawCfg);
      if (rawCfg.sizeBadge && typeof rawCfg.sizeBadge === 'object') {
        merged.sizeBadge = Object.assign(defaultCfg().sizeBadge, rawCfg.sizeBadge);
      } else {
        merged.sizeBadge = defaultCfg().sizeBadge;
      }
      if (rawCfg.qtyBadge && typeof rawCfg.qtyBadge === 'object') {
        merged.qtyBadge = Object.assign(defaultCfg().qtyBadge, rawCfg.qtyBadge);
      } else {
        merged.qtyBadge = defaultCfg().qtyBadge;
      }
      merged.layers = Array.isArray(rawCfg.layers) ? rawCfg.layers : [];

      const layoutChanged = cfg.compactLayout !== merged.compactLayout;
      if (layoutChanged) {
        ++progressiveRenderId;
        await Promise.allSettled(pages.map(p => p.renderPromise).filter(Boolean));
        searchIndex = null; searchHits = [];
        const printRoot = $('#printRoot');
        if (printRoot) printRoot.remove();
      }
      cfg = merged;
      PWProfit.refresh();
      if (!await saveCfg(true)) throw new Error('Không lưu được cấu hình vừa nhập');
      renderSidebar();
      if (layoutChanged && pdfDoc) await renderAllPages();
      else if (cfg.groupCountEnabled && pdfDoc) await refreshGroupCounts();
      drawOverlays();
      buildHandles();
      toast('Đã nhập cài đặt thành công (' + cfg.layers.length + ' watermark)!');
    } catch (e) {
      toast('Lỗi khi nhập cài đặt: ' + (e && e.message || e));
    }
  };
  reader.onerror = () => {
    toast('Không đọc được file cài đặt.');
  };
  reader.readAsText(file);
}

// ---------- busy / toast ----------
function setBusy(text) {
  const b = $('#busy');
  if (!text) { b.classList.add('hidden'); return; }
  $('#busyText').textContent = text;
  b.classList.remove('hidden');
}

let toastTimer = null;
function toast(msg) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.add('hidden'), 2600);
}

// ---------- load pdf ----------
function dataUrlToBytes(dataUrl) {
  const b64 = dataUrl.split(',')[1];
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

function guessNameFromUrl(url) {
  try {
    const p = new URL(decodeURIComponent(url)).pathname.split('/').pop();
    return p || 'don-hang.pdf';
  } catch (e) { return 'don-hang.pdf'; }
}

async function loadPdfBytes(bytes, name) {
  setBusy('Đang mở PDF...');
  let ok = false;
  try {
    pdfDoc = await pdfjsLib.getDocument({ data: bytes }).promise;
    docName = name || 'don-hang.pdf';
    searchIndex = null;
    searchHits = [];
    searchCurrent = -1;
    await renderAllPages();
    ok = true;
  } catch (e) {
    showDropzone(true);
    toast('Không mở được file PDF này.');
  }
  setBusy(null);
  return ok;
}

async function extractOrderInfo() {
  try {
    let allText = '';
    let firstText = '';
    const max = pdfDoc.numPages || 1;
    for (let i = 1; i <= max; i++) {
      const page = await pdfDoc.getPage(i);
      const tc = await getPageText(page);
      const t = tc.items.map(it => it.str || '').join(' ');
      if (i === 1) firstText = t;
      allText += t + '\n';
      const p = pages.find(pg => pg.originalIndex === i);
      if (p) {
        if (!p.carrier) p.carrier = extractCarrierFromText(t, tc.items);
        const firstProduct = PWCompactLayout.productRows(tc.items, getTableCols(tc.items))[0];
        if (firstProduct) {
          p.productName = firstProduct.productName;
          p.skuText = firstProduct.skuText || firstProduct.sellerSkuText || '';
          p.sizeText = extractSizeFromText(firstProduct.skuText, null) || p.sizeText;
        }
        if (!p.sizeText) p.sizeText = extractSizeFromText(t, tc.items);
        if (!p.productName) p.productName = extractProductFromText(t, tc.items);
        if (!p.skuText) p.skuText = extractSkuFromText(t, tc.items);
        if (!p.qty || p.qty === 1) p.qty = extractQuantityFromText(t, tc.items);
        if (!p.orderId) {
          const om = t.match(/order[\s_-]*id[:\s#]*([0-9]{8,25})/i);
          if (om) p.orderId = om[1];
          else {
            const cm = t.match(/\b(spx[a-z0-9]{6,25}|vngh[a-z0-9]{6,25}|ghn\d{8,20}|ghtk\d{8,20}|jv\d{8,20}|jt\d{10,22})\b/i);
            if (cm) p.orderId = cm[1];
          }
        }
        p.sizeRank = getSizeRank(p.sizeText);
      }
      if (i % 20 === 0 && max > 30) {
        setBusy('Đang đọc mã đơn: ' + i + '/' + max + ' trang...');
        await new Promise(r => setTimeout(r, 0));
      }
    }
    metadataScanned = true;
    const found = [];
    const orderIds = [];
    const CODE_CAP = 500;
    const push = s => {
      if (s && found.indexOf(s) === -1 && found.length < CODE_CAP) found.push(s);
    };
    let m;
    const orderIdRe = /order[\s_-]*id[:\s#]*([0-9]{8,25})/gi;
    while ((m = orderIdRe.exec(allText)) && found.length < CODE_CAP) {
      if (orderIds.indexOf(m[1]) === -1) orderIds.push(m[1]);
      push(m[1]);
    }
    const carrierRe = /\b(spx[a-z0-9]{6,25}|vngh[a-z0-9]{6,25}|ghn\d{8,20}|ghtk\d{8,20}|jv\d{8,20}|jt\d{10,22})\b/gi;
    while ((m = carrierRe.exec(allText)) && found.length < CODE_CAP) push(m[1].toUpperCase());
    const digitRe = /\b([0-9]{12,22})\b/g;
    while ((m = digitRe.exec(allText)) && found.length < CODE_CAP) push(m[1]);

    // Đếm số đơn bằng số GIÁ TRỊ Order ID duy nhất (nhãn in Order ID 2 vị trí
    // mỗi phiếu nên đếm occurrence sẽ x2; đơn tràn trang cũng không ảnh hưởng).
    let count = 0;
    const idSet = new Set();
    const idRe = /order[\s_-]*id[:\s#]*([0-9]{8,25})/gi;
    while ((m = idRe.exec(allText))) idSet.add(m[1]);
    if (idSet.size) {
      count = idSet.size;
    } else {
      const pnCount = allText.match(/product\s+name/gi);
      count = pnCount ? pnCount.length : 0;
    }

    let prod = '';
    try {
      const qIdx = firstText.search(/\bqty\b/i);
      if (qIdx !== -1) {
        let seg = firstText.slice(qIdx);
        const stopM = seg.match(/qty\s*total|order\s*id|nickname|in\s+transit|ph[aâ]n\s*lo[aạ]i/i);
        if (stopM) seg = seg.slice(0, stopM.index);
        seg = seg
          .replace(/^qty\b/i, ' ')
          .replace(/\b(sku|seller|total)\b/gi, ' ')
          .replace(/\s+/g, ' ')
          .trim();
        const parts = seg.split(' ').filter(Boolean);
        while (parts.length > 1 && /^\d+$/.test(parts[parts.length - 1])) parts.pop();
        prod = parts.join(' ').trim();
        if (prod.length < 8) prod = '';
        if (prod.length > 150) prod = prod.slice(0, 150).trim();
      }
      if (!prod) {
        const prodRe = /(?:product\s*name|t[êe]n\s*s[aả]n\s*ph[aẩ]m)\s*[:\-]?\s*(.{4,150}?)(?=\s+(?:seller\s+)?sku\b|\s+qty\b|\s+order\s+id\b|\s+nickname\b|\s+m[ãa]\s*(?:sp|s[aả]n\s*ph[aẩ]m)|\s+ph[aâ]n\s*lo[aạ]i|$)/i;
        const pm = firstText.match(prodRe);
        if (pm) {
          const v = pm[1].replace(/\s+/g, ' ').trim();
          if (!/^(sku|seller\s*sku|qty)$/i.test(v)) prod = v;
        }
      }
    } catch (e) { }
    return { codes: found, orderIds, prod, count };
  } catch (e) {
    return { codes: [], prod: '' };
  }
}

async function loadPdfDataUrl(dataUrl, name, srcUrl) {
  const ok = await loadPdfBytes(dataUrlToBytes(dataUrl), name);
  if (!ok || skipArchive || !dataUrl) return;
  try {
    const info = await (async () => {
      setBusy('Đang đọc mã đơn trong file...');
      try { return await extractOrderInfo(); } finally { setBusy(null); }
    })();
    console.info('[PW] Lưu lịch sử:', name || docName, srcUrl || '(không có link)');
    PWArchive.save(dataUrl, name || docName, srcUrl || '', info.codes.join(' '), name || docName, info.prod, info.count, info.orderIds.join(' '))
      .then(r => {
        if (r && r.ok && r.subset) toast('Các đơn trong file này đã nằm trong lịch sử — không lưu lại.');
        else if (r && r.ok && r.dup) toast('Đã có trong lịch sử: ' + (r.name || 'đơn') + ' — không lưu trùng.');
        else if (r && r.ok) toast('Đã lưu lịch sử: ' + (r.name || 'đơn'));
        else toast('Không lưu được lịch sử: ' + (r && r.error || 'lỗi không rõ'));
      })
      .catch(e => {
        toast('Không lưu được lịch sử: ' + (e && e.message || e));
        try { console.error('[PW] archive save failed', e); } catch (e2) { }
      });
  } catch (e) { /* ignore */ }
}

// ---------- tìm kiếm trong PDF ----------
async function buildSearchIndex() {
  const out = [];
  for (let i = 1; i <= pdfDoc.numPages; i++) {
    const page = await pdfDoc.getPage(i);
    const tc = await getPageText(page);
    const p = pages.find(pg => pg.originalIndex === (mergedPageTargets.get(i) || i));
    const vp = page.getViewport({ scale: p ? p.scale : 1.5 });
    const items = [];
    for (const it of tc.items) {
      if (!it.str || !it.str.trim()) continue;
      const tx = pdfjsLib.Util.transform(vp.transform, it.transform);
      const h = Math.hypot(tx[2], tx[3]) || 10;
      items.push({
        str: it.str,
        x: tx[4],
        y: tx[5] - h,
        w: (it.width || 0) * vp.scale,
        h
      });
    }
    out.push({
      page: i,
      items,
      joined: items.map(x => x.str).join(' ').toLowerCase()
    });
  }
  return out;
}

function drawHighlights() {
  for (const p of pages) {
    if (!p.hl) continue;
    // Chỉ cấp phát lớp highlight cho trang khớp tìm kiếm, tránh giữ hàng trăm bitmap trống.
    p.hl.width = 0;
    p.hl.height = 0;
  }
  for (let i = 0; i < searchHits.length; i++) {
    const hit = searchHits[i];
    const p = pages.find(pg => pg.originalIndex === (mergedPageTargets.get(hit.page) || hit.page)) || pages[hit.page - 1];
    if (!p || !p.hl) continue;
    if (!p.hl.width) {
      p.hl.width = p.base.width;
      p.hl.height = p.base.height;
    }
    const c = p.hl.getContext('2d');
    const cur = i === searchCurrent;
    c.fillStyle = cur ? 'rgba(255,152,0,.62)' : 'rgba(255,235,59,.5)';
    c.strokeStyle = cur ? '#e65100' : '#f9a825';
    c.lineWidth = 2;
    if (hit.whole || p.compactPlan) {
      c.strokeRect(5, 5, p.hl.width - 10, p.hl.height - 10);
      continue;
    }
    const pad = 2;
    c.fillRect(hit.x - pad, hit.y - pad, hit.w + pad * 2, hit.h + pad * 2);
    c.strokeRect(hit.x - pad, hit.y - pad, hit.w + pad * 2, hit.h + pad * 2);
  }
}

function gotoHit(i) {
  if (!searchHits.length) return;
  searchCurrent = (i + searchHits.length) % searchHits.length;
  const hit = searchHits[searchCurrent];
  drawHighlights();
  $('#searchCount').textContent = (searchCurrent + 1) + '/' + searchHits.length;
  const p = pages.find(pg => pg.originalIndex === (mergedPageTargets.get(hit.page) || hit.page)) || pages[hit.page - 1];
  const el = p && p.el;
  if (el) el.scrollIntoView({ behavior: 'smooth', block: 'center' });
}

async function performSearch(qRaw) {
  const q = (qRaw || '').trim().toLowerCase();
  searchHits = [];
  searchCurrent = -1;
  const count = $('#searchCount');
  if (!q) {
    drawHighlights();
    count.textContent = '';
    return;
  }
  if (!pdfDoc) return;
  const myToken = ++searchToken;
  if (!searchIndex) {
    setBusy('Đang quét nội dung PDF...');
    try {
      searchIndex = await buildSearchIndex();
    } catch (e) {
      searchIndex = [];
    }
    setBusy(null);
  }
  if (myToken !== searchToken) return;

  for (const pg of searchIndex) {
    const pageHits = [];
    for (const it of pg.items) {
      const s = it.str.toLowerCase();
      let pos = s.indexOf(q);
      while (pos !== -1) {
        const start = it.str.length ? pos / it.str.length : 0;
        const frac = it.str.length ? q.length / it.str.length : 1;
        pageHits.push({
          page: pg.page,
          x: it.x + it.w * start,
          y: it.y,
          w: Math.max(it.w * frac, 8),
          h: it.h
        });
        pos = s.indexOf(q, pos + q.length);
      }
    }
    if (!pageHits.length) {
      for (let i = 0; i + 1 < pg.items.length; i++) {
        const comb = (pg.items[i].str + pg.items[i + 1].str).toLowerCase();
        if (comb.includes(q)) {
          for (const it of [pg.items[i], pg.items[i + 1]]) {
            pageHits.push({ page: pg.page, x: it.x, y: it.y, w: it.w, h: it.h });
          }
        }
      }
    }
    if (pageHits.length) searchHits.push(...pageHits);
    else if (pg.joined.includes(q) || (/^[a-z0-9]{6,}$/i.test(q) && pg.items.map(it => it.str).join('').replace(/\s+/g, '').toLowerCase().includes(q))) searchHits.push({ page: pg.page, whole: true });
  }

  drawHighlights();
  if (!searchHits.length) {
    count.textContent = '0 kết quả';
    return;
  }
  gotoHit(0);
}

let lastFailedUrl = '';

function showLoadError(url, msg) {
  lastFailedUrl = url;
  showDropzone(true);
  $('#loadError').classList.remove('hidden');
  $('#loadErrorMsg').textContent = msg || 'Lỗi không rõ';
}

async function loadPdfUrl(url) {
  $('#loadError').classList.add('hidden');
  setBusy('Đang tải PDF...');
  try {
    let resp;
    try {
      resp = await PWPDFLoader.fetchData(url);
    } catch (directError) {
      // Giữ luồng service worker cũ làm dự phòng cho link không tải trực tiếp được.
      resp = await chrome.runtime.sendMessage({ type: 'PW_FETCH_PDF', url });
    }
    if (resp && resp.ok) {
      await loadPdfDataUrl(resp.data, guessNameFromUrl(url), url);
    } else {
      showLoadError(url, (resp && resp.error) || 'Lỗi không rõ');
    }
  } catch (e) {
    showLoadError(url, String(e && e.message || e));
  }
  setBusy(null);
}

async function loadPdfFile(file) {
  if (!file) return;
  const buf = await file.arrayBuffer();
  await loadPdfBytes(new Uint8Array(buf), file.name);
}

async function initFromParams() {
  const q = new URLSearchParams(location.search);
  const src = q.get('src');
  if (src === 'data') {
    const id = q.get('id');
    try {
      const resp = await chrome.runtime.sendMessage({ type: 'PW_GET_PDF', id });
      if (resp && resp.ok && resp.payload && resp.payload.data) {
        await loadPdfDataUrl(resp.payload.data, resp.payload.name, resp.payload.url || '');
        chrome.runtime.sendMessage({ type: 'PW_CLEAN_PDF', id }).catch(() => { });
        return;
      }
    } catch (e) { /* ignore */ }
  } else if (src === 'archive') {
    const id = q.get('id');
    if (id) {
      try {
        const rec = await PWArchive.getFull(id);
        if (rec && rec.data) {
          skipArchive = true;
          await loadPdfBytes(dataUrlToBytes(rec.data), rec.name);
          return;
        }
        showLoadError('', 'Không tìm thấy đơn trong lịch sử (có thể đã bị xoá)');
      } catch (e) {
        showLoadError('', String(e && e.message || e));
      }
    }
  } else if (src === 'url') {
    const id = q.get('id');
    if (id) {
      try {
        const resp = await chrome.runtime.sendMessage({ type: 'PW_GET_PDF_URL', id });
        if (resp && resp.ok && resp.url) {
          await loadPdfUrl(resp.url);
          return;
        }
      } catch (e) { /* ignore */ }
    }
    const url = q.get('url') || '';
    if (url) { await loadPdfUrl(decodeURIComponent(url)); return; }
  }
  showDropzone(true);
}

// ---------- render ----------
function showDropzone(show) {
  $('#dropzone').classList.toggle('hidden', !show);
  $('#pages').classList.toggle('hidden', show);
  if (!show) {
    $('#dropzone').classList.add('hidden');
    $('#loadError').classList.add('hidden');
  }
  if (show) {
    $('#docName').textContent = 'Chưa có file PDF';
    $('#docPages').textContent = '';
  }
}

let progressiveRenderId = 0;
const mergedPageTargets = new Map();

async function prepareCompactOrders() {
  mergedPageTargets.clear();
  if (!cfg.compactLayout) return;
  let previous = null;
  for (const p of pages) {
    const page = await pdfDoc.getPage(p.originalIndex);
    const tc = await getPageText(page);
    const table = getTableCols(tc.items);
    const productTables = PWCompactLayout.productRows(tc.items, table);
    const rows = productTables.map(row =>
      PWCompactLayout.describeRow(row, extractSizeFromText(row.skuText, null) || '—'));
    const text = tc.items.map(it => it.str || '').join(' ');
    const order = text.match(/order\s*id\s*[:#]?\s*(\d{8,25})/i);
    p.orderId = order ? order[1] : '';
    p.orderNotes = PWCompactLayout.orderNotes(tc.items);
    p.compactProducts = rows;
    if (rows.length) p.qty = rows.reduce((sum, row) => sum + row.qty, 0);
    if (rows.length) {
      p.sizeText = rows[0].size; p.productName = rows[0].product;
      p.skuText = productTables[0].skuText || productTables[0].sellerSkuText || '';
    }
    const viewport = page.getViewport({ scale: p.scale });
    const ownPlan = PWCompactLayout.plan(tc.items, viewport, table, { ...p, productRows: rows });
    p.compactSource = { items: tc.items, viewport, table };
    p.hasShippingLayout = !!ownPlan;
    // Chỉ gom trang liền kề cùng Order ID, không có khối vận chuyển.
    if (!ownPlan && previous && p.orderId && p.orderId === previous.orderId &&
      !tc.items.some(item => /^(?:người\s*nhận|recipient)\b/i.test((item.str || '').trim())) &&
      previous.compactProducts.length + rows.length <= 2 &&
      (rows.length || p.orderNotes.length || PWCompactLayout.isTotalsOnlyPage(tc.items, p.orderId, previous.qty))) {
      const productRows = [...previous.compactProducts, ...rows];
      const orderNotes = [...previous.orderNotes];
      for (const note of p.orderNotes) {
        if (!orderNotes.some(existing => existing.label === note.label && existing.text === note.text)) orderNotes.push(note);
      }
      const { items, viewport: sourceViewport, table: sourceTable } = previous.compactSource;
      if (PWCompactLayout.plan(items, sourceViewport, sourceTable, { ...previous, productRows, orderNotes })) {
        previous.compactProducts = productRows;
        previous.qty = productRows.reduce((sum, row) => sum + row.qty, 0);
        previous.orderNotes = orderNotes;
        mergedPageTargets.set(p.originalIndex, previous.originalIndex);
        p.el.remove();
        p.base.width = 0; p.base.height = 0; p.ovl.width = 0; p.ovl.height = 0;
        continue;
      }
    }
    previous = ownPlan ? p : null;
  }
  pages = pages.filter(p => !mergedPageTargets.has(p.originalIndex));
}

function updateCompactStatus() {
  const status = $('#compactStatus');
  if (!status) return;
  if (!cfg.compactLayout || !pages.length) { status.textContent = ''; return; }
  const ready = pages.filter(p => p.rendered);
  const compact = ready.filter(p => p.compactPlan).length;
  const failed = ready.filter(p => !p.compactPlan);
  status.dataset.warning = String(failed.length > 0);
  status.textContent = compact + '/' + pages.length + ' phiếu gọn' +
    (failed.length ? ' · ' + failed.length + ' giữ gốc' : '') +
    (ready.length < pages.length ? ' · đang đọc' : '');
  status.title = [...new Set(failed.map(p => p.compactFailure))].filter(Boolean).join('\n');
}

function drawPageWatermark(ctx, layer, p, image) {
  if (!cfg.compactLayout || !p.compactPlan) return drawLayerSync(ctx, layer, p.ptW, p.ptH, p.scale, image);
  const top = p.compactPlan.footerY;
  const height = p.base.height - top;
  ctx.save();
  ctx.beginPath(); ctx.rect(0, top, p.base.width, height); ctx.clip();
  ctx.translate(0, top);
  drawLayerSync(ctx, layer, p.ptW, height / p.scale, p.scale, image);
  ctx.restore();
}

function watermarkPageY(p, percent) {
  return p.compactPlan ? (p.compactPlan.footerY + (p.base.height - p.compactPlan.footerY) * percent / 100) / p.base.height * 100 : percent;
}

function fitFooterMessage(ctx, options) {
  const { text, W, top, bottom, scale, requestedSize, bold } = options;
  const padding = W * .025;
  const safeWidth = W - padding * 2;
  const wrapWidth = Math.min(safeWidth, W * clamp(Number(options.width) || 94, 10, 95) / 100);
  const available = Math.max(0, bottom - top);
  const align = ['left', 'center', 'right'].includes(options.align) ? options.align : 'center';
  const frame = options.frame;
  const requestedPx = requestedSize * scale;
  const isPattern = frame && frame.style === 'pattern';
  let patternSize, patternWidth, patternHeight;
  if (isPattern) {
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    patternSize = frame.size * scale;
    ctx.font = `bold ${patternSize}px Arial`;
    const metrics = ctx.measureText(frame.text);
    patternWidth = Math.max(metrics.width, 2 * (metrics.actualBoundingBoxLeft || 0), 2 * (metrics.actualBoundingBoxRight || 0));
    patternHeight = Math.max(patternSize, 2 * (metrics.actualBoundingBoxAscent || 0), 2 * (metrics.actualBoundingBoxDescent || 0));
    const ratio = Math.min(1, safeWidth * .22 / Math.max(1, patternWidth));
    patternSize *= ratio;
    patternWidth *= ratio;
    patternHeight *= ratio;
  }
  ctx.textAlign = align;
  ctx.textBaseline = 'top';
  const measure = size => {
    if (size <= 0) return { lines: [], size: 0, height: 0, width: wrapWidth };
    ctx.font = `${bold ? 'bold ' : ''}${size}px Arial`;
    const ratio = size / requestedPx;
    const thickness = frame ? frame.thickness * scale * ratio : 0;
    const gap = frame ? frame.padding * scale * ratio : 0;
    const edgeX = isPattern ? patternWidth * ratio : thickness;
    const edgeY = isPattern ? patternHeight * ratio : thickness;
    const insetX = gap + edgeX;
    const insetY = gap + edgeY;
    const width = frame ? Math.min(wrapWidth, Math.max(1, safeWidth - insetX * 2)) : wrapWidth;
    const lines = wrapText(ctx, text, width);
    const lineHeight = size * 1.15;
    const result = { lines, height: lines.length * lineHeight, size, width };
    if (!frame) return result;

    // Đo nét chữ thực tế, kể cả dấu tiếng Việt và phần chữ nhô khỏi vị trí căn lề.
    let left = Infinity, right = -Infinity, upper = Infinity, lower = -Infinity;
    lines.forEach((line, i) => {
      if (!line) return;
      const metrics = ctx.measureText(line);
      const advance = align === 'center' ? metrics.width / 2 : align === 'right' ? metrics.width : 0;
      const baseline = i * lineHeight;
      left = Math.min(left, -(metrics.actualBoundingBoxLeft ?? advance));
      right = Math.max(right, metrics.actualBoundingBoxRight ?? metrics.width - advance);
      upper = Math.min(upper, baseline - (metrics.actualBoundingBoxAscent ?? 0));
      lower = Math.max(lower, baseline + (metrics.actualBoundingBoxDescent ?? size));
    });
    result.height = lower - upper + 2 * insetY;
    result.frame = { ...frame, left: left - insetX, top: upper - insetY, width: right - left + 2 * insetX,
      height: result.height, thickness, size: patternSize * ratio, edgeX, edgeY };
    return result;
  };
  const fits = result => result.height <= available && (!result.frame || result.frame.width <= safeWidth);
  let result = measure(requestedPx);
  if (!fits(result)) {
    let low = 0, high = result.size;
    for (let i = 0; i < 24; i++) {
      const mid = (low + high) / 2;
      if (fits(measure(mid))) low = mid;
      else high = mid;
    }
    result = measure(low);
  }
  const { width } = result;
  const center = clamp(W * options.x / 100, padding + width / 2, W - padding - width / 2);
  let x = center + (align === 'left' ? -width / 2 : align === 'right' ? width / 2 : 0);
  let y = top + Math.max(0, available - result.height) * clamp(options.y, 0, 100) / 100;
  if (result.frame) {
    const box = result.frame;
    x = clamp(x, padding - box.left, W - padding - box.left - box.width);
    box.left += x;
    y -= box.top;
    box.top += y;
  }
  return { ...result, align, x, y };
}

function drawFooterShopName(ctx, p) {
  if (cfg.compactLayout === false) return;
  // Tên shop mặc định độc lập với công tắc của các layer watermark tuỳ chỉnh.
  if (cfg.footerNameEnabled === false && cfg.footerMessageEnabled === false) return;
  const W = p.base.width, H = p.base.height;
  const freeHeight = p.compactPlan ? H - p.compactPlan.footerY : H * .2;
  let fontSize = Math.min(W * .12, freeHeight * .32);
  ctx.save();
  const message = cfg.footerMessageEnabled === false ? '' : (cfg.footerMessageText === undefined ? defaultCfg().footerMessageText : String(cfg.footerMessageText));
  const gap = W * .018, padding = Math.max(4, W * .025);
  ctx.fillStyle = '#000000'; ctx.textAlign = 'center'; ctx.textBaseline = 'bottom';
  do {
    ctx.font = `bold ${fontSize}px Arial`;
    if (ctx.measureText('Hiếu Quỳnh').width <= W * .9) break;
    fontSize--;
  } while (fontSize > 8);
  const nameHeight = cfg.footerNameEnabled !== false ? fontSize : 0;
  if (nameHeight) ctx.fillText('Hiếu Quỳnh', W / 2, H - padding);
  if (message.trim()) {
    const layout = fitFooterMessage(ctx, { text: message, W,
      top: (p.compactPlan ? p.compactPlan.footerY : H - freeHeight) + padding,
      bottom: H - padding - nameHeight * 1.2 - (nameHeight ? gap : 0),
      scale: p.scale, requestedSize: clamp(Number(cfg.footerMessageFontSize) || 16, 8, 40),
      bold: cfg.footerMessageBold !== false, align: cfg.footerMessageAlign, frame: getFooterFrameSettings(),
      width: cfg.footerMessageWidth, x: cfg.footerMessageX === undefined ? 50 : cfg.footerMessageX,
      y: cfg.footerMessageY === undefined ? 100 : cfg.footerMessageY });
    if (layout.frame) drawFooterFrame(ctx, layout.frame);
    ctx.font = `${cfg.footerMessageBold !== false ? 'bold ' : ''}${layout.size}px Arial`;
    ctx.textAlign = layout.align;
    ctx.textBaseline = 'top';
    layout.lines.forEach((line, i) => ctx.fillText(line, layout.x, layout.y + i * layout.size * 1.15));
  }
  ctx.restore();
}

function getFooterFrameSettings() {
  const style = cfg.footerFrameStyle;
  if (!['solid', 'dashed', 'dotted', 'pattern'].includes(style)) return null;
  return {
    style,
    thickness: clamp(Number(cfg.footerFrameThickness) || 1, .25, 5),
    opacity: clamp(Number(cfg.footerFrameOpacity) || 100, 10, 100),
    padding: clamp(Number(cfg.footerFramePadding) || 0, 0, 12),
    text: String(cfg.footerFrameText || '').slice(0, 24).trim() || '★',
    size: clamp(Number(cfg.footerFrameSize) || 8, 3, 20)
  };
}

function drawFooterFrame(ctx, frame) {
  const { left, top, width, height, thickness, style, opacity } = frame;
  ctx.save();
  ctx.globalAlpha = opacity / 100;
  if (style === 'pattern') {
    ctx.fillStyle = '#000000';
    // Một số emoji dùng font màu. In chúng thành đen trên máy in nhiệt.
    if (cfg.thermal) ctx.filter = 'grayscale(1) brightness(0)';
    ctx.font = `bold ${frame.size}px Arial`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const x = left + frame.edgeX / 2, y = top + frame.edgeY / 2;
    const dx = width - frame.edgeX, dy = height - frame.edgeY;
    const columns = clamp(Math.floor(dx / (frame.edgeX + frame.size * .35)), 1, 120);
    const rows = clamp(Math.floor(dy / (frame.edgeY + frame.size * .35)), 1, 120);
    for (let i = 0; i <= columns; i++) {
      ctx.fillText(frame.text, x + dx * i / columns, y);
      ctx.fillText(frame.text, x + dx * i / columns, y + dy);
    }
    for (let i = 1; i < rows; i++) {
      ctx.fillText(frame.text, x, y + dy * i / rows);
      ctx.fillText(frame.text, x + dx, y + dy * i / rows);
    }
  } else {
    ctx.strokeStyle = '#000000';
    ctx.lineWidth = thickness;
    if (style === 'dashed') ctx.setLineDash([thickness * 4, thickness * 2]);
    if (style === 'dotted') {
      ctx.lineCap = 'round';
      ctx.setLineDash([0, thickness * 2.5]);
    }
    ctx.strokeRect(left + thickness / 2, top + thickness / 2, width - thickness, height - thickness);
  }
  ctx.restore();
}

function assignGroupCounts() {
  const totals = PWGroupCounts.build(pages, cleanBaseSku, getSizeRank);
  for (const p of pages) p.groupTotals = totals.get(p) || [];
  if (editing) buildHandles();
}

async function refreshGroupCounts() {
  if (!cfg.groupCountEnabled) return;
  await ensurePagesMetadataScanned();
  for (const p of pages) {
    if (p.compactProducts && p.compactProducts.length) p.groupCountRows = p.compactProducts;
    else if (!p.groupCountRows) {
      const text = await getPageText(await pdfDoc.getPage(p.originalIndex));
      p.groupCountRows = PWCompactLayout.productRows(text.items, getTableCols(text.items)).map(row =>
        PWCompactLayout.describeRow(row, extractSizeFromText(row.skuText, null) || '—'));
    }
  }
  assignGroupCounts();
}

function drawGroupCounts(ctx, p) {
  if (!cfg.groupCountEnabled || !p.groupTotals || !p.groupTotals.length) return;
  const fs = clamp(Number(cfg.groupCountFontSize) || 28, 8, 120) * p.scale;
  ctx.save(); ctx.font = `bold ${fs}px Arial`; ctx.fillStyle = '#000000';
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  const x = clamp(Number(cfg.groupCountX) || 0, 0, 100) / 100 * p.base.width;
  const y = clamp(Number(cfg.groupCountY) || 0, 0, 100) / 100 * p.base.height;
  p.groupTotals.forEach((total, i) => ctx.fillText(String(total), x, y + i * fs * 1.2));
  ctx.restore();
}

let totalRequest = 0;
async function readOrderTotals() {
  const request = ++totalRequest;
  const status = $('#orderTotalStatus');
  const ids = [...new Set(pages.filter(p => p.hasShippingLayout && p.orderId).map(p => p.orderId))];
  if (!cfg.showOrderTotal || !cfg.compactLayout || !ids.length) {
    status.textContent = 'Giữ tab danh sách đơn TikTok Shop mở khi in.';
    return;
  }
  status.textContent = 'Đang đọc tổng tiền…';
  const totals = new Map();
  let connected = false;
  try {
    const tabs = await chrome.tabs.query({ url: ['https://seller-vn.tiktok.com/*', 'https://seller.tiktok.com/*'] });
    const replies = await Promise.allSettled(tabs.map(tab =>
      chrome.tabs.sendMessage(tab.id, { type: 'PW_READ_TOTALS', ids }, { frameId: 0 })));
    for (const reply of replies) {
      if (reply.status !== 'fulfilled' || !Array.isArray(reply.value)) continue;
      connected = true;
      for (const [id, value] of reply.value) {
        const conflict = totals.has(id) && totals.get(id) !== value;
        totals.set(id, conflict || !Number.isSafeInteger(value) || value < 0 ? null : value);
      }
    }
  } catch { /* Tab Seller Center có thể đã đóng. */ }
  try {
    const saved = await chrome.storage.session.get(ids.map(id => 'pw_total_' + id));
    for (const id of ids) {
      const entry = saved['pw_total_' + id];
      if (!totals.has(id) && entry && Date.now() - entry.time < 1800000 && Number.isSafeInteger(entry.value)) {
        totals.set(id, entry.value);
      }
    }
  } catch { /* Vẫn dùng kết quả đọc trực tiếp nếu bộ nhớ phiên không khả dụng. */ }
  if (request !== totalRequest || !cfg.showOrderTotal || !cfg.compactLayout) return;
  for (const p of pages) {
    if (Number.isSafeInteger(p.detailTotal)) p.orderTotal = p.detailTotal;
    else if (totals.has(p.orderId)) p.orderTotal = totals.get(p.orderId);
  }
  updateTotalStatus(ids, connected);
}

function updateTotalStatus(ids, connected) {
  const status = $('#orderTotalStatus');
  const found = new Set(pages.filter(p => Number.isSafeInteger(p.orderTotal)).map(p => p.orderId));
  const count = ids.filter(id => found.has(id)).length;
  status.textContent = 'Có giá ' + count + '/' + ids.length + ' đơn.' +
    (count === ids.length ? '' : connected ? ' Cuộn đến đơn còn thiếu trên TikTok Shop rồi bấm đọc lại.'
      : ' Chưa kết nối được tab TikTok Shop. Tải lại trang danh sách đơn rồi bấm đọc lại.');
}

function drawOverlayForPage(p) {
  if (!p || !p.ovl) return;
  const ctx = p.ovl.getContext('2d');
  ctx.clearRect(0, 0, p.ovl.width, p.ovl.height);
  drawSideShopNames(ctx, p);
  if (cfg.enabled) {
    for (const layer of cfg.layers) {
      const ent = layer.type === 'image' ? getCachedImage(layer.dataUrl) : null;
      drawPageWatermark(ctx, layer, p, ent);
    }
  }
  if (cfg.sizeBadge && cfg.sizeBadge.enabled) {
    drawSizeBadgeSync(ctx, p.sizeText, p.ptW, p.ptH, p.scale, true);
  }
  if (cfg.qtyBadge && cfg.qtyBadge.enabled) {
    const isSample = !!(cfg.qtyBadge.samplePreview && p.originalIndex === 1 && editing);
    if (p.qty > 1 || isSample) {
      drawQtyBadgeSync(ctx, p.qty, p.ptW, p.ptH, p.scale, true, isSample);
    }
  }
  drawFooterShopName(ctx, p);
  drawGroupCounts(ctx, p);
  drawOrderTotal(ctx, p);
  orderTotalLabel.updateHandle(p);
  PWProfit.draw(ctx, p);
  PWProfit.updateHandle(p);
}

function getSideShopSettings(side) {
  return Object.assign({
    enabled: cfg.sideShopEnabled !== false,
    text: '', fontSize: clamp(Number(cfg.sideShopFontSize) || 18, 6, 32),
    bold: cfg.sideShopBold !== false, direction: 'top-down'
  }, cfg[side === 'left' ? 'sideShopLeft' : 'sideShopRight'] || {});
}

function drawSideShopNames(ctx, p) {
  if (!cfg.compactLayout || !p.compactPlan) return;
  PWCompactLayout.drawSideNames(ctx, p.compactPlan, {
    scale: p.scale, left: getSideShopSettings('left'), right: getSideShopSettings('right')
  });
}

// Nút copy chỉ nằm trong DOM xem trước, không ghép vào canvas in/tải PDF.
function buildCopyCodeButtons(p, items, viewport) {
  p.el.querySelectorAll('.copy-code').forEach(el => el.remove());
  let mainCode = null;
  for (const item of items) {
    const code = String(item.str || '').trim();
    // Bỏ các bản mã xoay dọc ở mép tem và các chuỗi không phải mã đơn/vận đơn.
    if (!/^(?:\d{10,25}|(?:SPX|VNGH|GHN|GHTK|JV|JT)[A-Z0-9]{6,25})$/i.test(code)) continue;
    const tx = pdfjsLib.Util.transform(viewport.transform, item.transform);
    if (Math.abs(tx[1]) > Math.abs(tx[0])) continue;
    const fontHeight = Math.hypot(tx[2], tx[3]);
    if (!mainCode || fontHeight > mainCode.fontHeight) mainCode = { item, code, tx, fontHeight };
  }
  if (mainCode) {
    const { item, code, tx, fontHeight } = mainCode;
    const right = tx[4] + item.width * viewport.scale;
    const position = p.compactPlan ? PWCompactLayout.mapPoint(p.compactPlan, right, tx[5] - fontHeight / 2)
      : { x: right, y: tx[5] - fontHeight / 2 };
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'copy-code';
    btn.title = 'Copy mã: ' + code;
    btn.setAttribute('aria-label', btn.title);
    btn.innerHTML = '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><rect x="8" y="8" width="12" height="13" rx="2"/><path d="M16 8V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h3"/></svg>';
    btn.style.left = clamp(position.x / viewport.width * 100, 0, 100) + '%';
    btn.style.top = clamp(position.y / viewport.height * 100, 0, 100) + '%';
    btn.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(code);
        toast('Đã copy: ' + code);
      } catch (e) {
        // Cho phép chọn/copy thủ công khi trình duyệt chặn Clipboard API.
        window.prompt('Copy mã (Ctrl+C):', code);
      }
    });
    p.el.append(btn);
  }
}

async function renderSinglePage(p) {
  if (p.rendered) return;
  // In và tải ngầm cùng chờ một tác vụ, không render hai lần lên cùng canvas.
  if (p.renderPromise) return p.renderPromise;
  p.renderPromise = (async () => {
  try {
    const page = await pdfDoc.getPage(p.index);
    const copyText = await getPageText(page).catch(() => ({ items: [] }));
    if (!p.sizeText || !p.carrier || p.qty === undefined) {
      try {
        const tc = copyText;
        const pageText = tc.items.map(it => it.str || '').join(' ');
        if (!p.carrier) p.carrier = extractCarrierFromText(pageText, tc.items);
        if (!p.sizeText) p.sizeText = extractSizeFromText(pageText, tc.items);
        if (!p.qty || p.qty === 1) p.qty = extractQuantityFromText(pageText, tc.items);
      } catch (e) { }
    }
    const vp = page.getViewport({ scale: p.scale });
    await page.render({ canvasContext: p.base.getContext('2d'), viewport: vp }).promise;
    p.compactPlan = null;
    p.compactFailure = '';
    if (cfg.compactLayout && typeof PWCompactLayout !== 'undefined') {
      const table = getTableCols(copyText.items);
      if (!p.productName && table) p.productName = table.productName;
      p.compactPlan = PWCompactLayout.plan(copyText.items, vp, table, { ...p, productRows: p.compactProducts });
      if (!p.compactPlan) {
        p.compactFailure = !copyText.items.some(it => (it.str || '').trim())
          ? 'PDF chỉ có ảnh, không có lớp chữ để dựng phiếu gọn. Hãy mở PDF gốc từ TikTok hoặc Lịch sử in.'
          : 'Chưa nhận diện được mẫu vận chuyển hoặc bảng sản phẩm. Cần kiểm tra PDF gốc.';
      }
      if (p.compactPlan) {
        const composed = document.createElement('canvas');
        composed.width = p.base.width; composed.height = p.base.height;
        PWCompactLayout.draw(composed.getContext('2d'), p.base, p.compactPlan);
        const ctx = p.base.getContext('2d');
        ctx.clearRect(0, 0, p.base.width, p.base.height);
        ctx.drawImage(composed, 0, 0);
        composed.width = 0; composed.height = 0;
      }
      p.el.dataset.layout = p.compactPlan ? 'compact' : 'original';
      p.el.title = p.compactPlan ? 'Phiếu gọn — watermark ở vùng dưới' : p.compactFailure;
      const printButton = p.el.querySelector('.print-order');
      if (printButton && !p.compactPlan) printButton.textContent = 'In đơn này · Phiếu gốc';
    }
    buildCopyCodeButtons(p, copyText.items, vp);
    p.rendered = true;
    if (typeof updateCompactStatus === 'function') updateCompactStatus();
    drawOverlayForPage(p);
  } catch (e) {
    console.warn('[PW] Lỗi render trang', p.index, e);
    throw new Error('Không tải được nội dung gốc trang ' + p.index + ': ' + (e && e.message || e));
  }
  })();
  try {
    await p.renderPromise;
  } finally {
    p.renderPromise = null;
  }
}

async function renderRemainingPagesProgressive(startIndex) {
  const currentRenderId = ++progressiveRenderId;
  const total = pages.length;
  const batchSize = 3;

  for (let i = startIndex; i < total; i += batchSize) {
    if (currentRenderId !== progressiveRenderId) return;
    const end = Math.min(i + batchSize, total);
    // Tối đa ba trang song song để tận dụng worker mà không dồn cả tệp vào GPU.
    await Promise.allSettled(pages.slice(i, end).map(p => renderSinglePage(p)));
    if (total > 10) {
      const done = Math.min(end, total);
      if (done < total) {
        $('#docPages').textContent = total + ' trang (Đang tải ' + done + '/' + total + ')...';
      } else {
        if (isSorted) {
          const carrierPrefix = carrierGroupsCount > 1 ? (carrierGroupsCount + ' bên VC & ') : '';
          $('#docPages').textContent = total + ' trang (Đã gom ' + carrierPrefix + orderGroupsCount + ' nhóm SP & SKU)';
        } else {
          $('#docPages').textContent = total + ' trang';
        }
      }
    }
    await new Promise(r => setTimeout(r, 0));
  }
  if (isSorted) {
    const carrierPrefix = carrierGroupsCount > 1 ? (carrierGroupsCount + ' bên VC & ') : '';
    $('#docPages').textContent = total + ' trang (Đã gom ' + carrierPrefix + orderGroupsCount + ' nhóm SP & SKU)';
  } else {
    $('#docPages').textContent = total + ' trang';
  }
  buildHandles();
}

async function renderAllPages() {
  const renderId = ++progressiveRenderId;
  const container = $('#pages');
  container.innerHTML = '';
  pages = [];
  PWIncome.reset();
  PWProfit.reset();
  updateCompactStatus();
  metadataScanned = false;
  isSorted = false;
  orderGroupsCount = 0;
  carrierGroupsCount = 0;
  const targetW = 900; // Tiết kiệm ~65% RAM, chống tràn bộ nhớ GPU khi in nhiều đơn

  let total = pdfDoc.numPages;
  if (!total) return;

  const firstPage = await pdfDoc.getPage(1);
  const vp1 = firstPage.getViewport({ scale: 1 });
  const scale = targetW / vp1.width;
  const w = Math.floor(vp1.width * scale);
  const h = Math.floor(vp1.height * scale);

  for (let i = 1; i <= total; i++) {
    const pageEl = document.createElement('div');
    pageEl.className = 'page';
    pageEl.dataset.page = i;

    const base = document.createElement('canvas');
    base.width = w;
    base.height = h;

    const hl = document.createElement('canvas');
    hl.className = 'overlay-hl';
    hl.width = 0;
    hl.height = 0;

    const ovl = document.createElement('canvas');
    ovl.className = 'overlay';
    ovl.width = w;
    ovl.height = h;

    pageEl.append(base, hl, ovl);
    container.append(pageEl);

    pages.push({
      index: i,
      originalIndex: i,
      el: pageEl,
      base,
      ovl,
      hl,
      ptW: vp1.width,
      ptH: vp1.height,
      scale,
      carrier: '',
      orderId: '',
      productName: '',
      skuText: '',
      sizeText: '',
      qty: 1,
      sizeRank: 999,
      rendered: false
    });
    const pageRecord = pages[pages.length - 1];
    const printButton = document.createElement('button');
    printButton.type = 'button';
    printButton.className = 'print-order';
    printButton.textContent = 'In đơn này';
    printButton.title = 'In riêng đơn này kèm watermark';
    printButton.addEventListener('click', async () => {
      setBusy('Đang chuẩn bị đơn cần in...');
      try {
        await ensurePagesMetadataScanned();
        // Đơn tràn nhiều trang phải được in đủ, giữ thứ tự trang gốc.
        const selected = pageRecord.orderId
          ? pages.filter(pg => pg.orderId === pageRecord.orderId).sort((a, b) => a.originalIndex - b.originalIndex)
          : [pageRecord];
        await printPdf(selected);
      } catch (e) {
        setBusy(null);
        toast('Không chuẩn bị được đơn để in: ' + (e && e.message || e));
      }
    });
    pageEl.append(printButton);
  }

  if (cfg.compactLayout || cfg.autoSort || cfg.groupCountEnabled) {
    await PWPDFLoader.prefetchText(pdfDoc, getPageText);
    if (renderId !== progressiveRenderId) return;
  }
  await prepareCompactOrders();
  if (renderId !== progressiveRenderId) return;
  PWProfit.refresh();
  if (cfg.showOrderTotal) await readOrderTotals();
  if (renderId !== progressiveRenderId) return;
  total = pages.length;
  showDropzone(false);
  $('#docName').textContent = docName;
  $('#docPages').textContent = total + ' trang';
  applyZoom();
  preparePrintStyle();
  updateSortButtonUI();

  // Nếu người dùng bật tự động gom nhóm VC, SP & SKU và file có từ 2 trang trở lên
  if (cfg.autoSort && total > 1) {
    setBusy('Đang quét và gom nhóm đơn theo Đơn vị vận chuyển & SP...');
    try {
      await applyOrderSorting(false);
    } catch (e) {
      console.warn('[PW] Lỗi tự động gom nhóm', e);
    }
    setBusy(null);
  }

  // Render ngay 3 trang đầu tiên (< 1s) để người dùng xem và tương tác tức thì
  if (renderId !== progressiveRenderId) return;
  if (cfg.compactLayout && cfg.printProfit) {
    PWProfit.syncCosts();
    PWIncome.start();
  }
  if (cfg.groupCountEnabled) await refreshGroupCounts();
  const immediateCount = Math.min(3, total);
  await Promise.all(pages.slice(0, immediateCount).map(p => renderSinglePage(p)));
  buildHandles();

  // Tải ngầm các trang còn lại theo lô nhỏ mà không gây đơ giao diện
  if (total > immediateCount) {
    renderRemainingPagesProgressive(immediateCount).catch(e => console.warn('[PW] Tải ngầm PDF lỗi:', e));
  }
}

function applyZoom() {
  if (!pages.length) return;
  const stage = $('#stage');
  const fitW = Math.max(280, stage.clientWidth - 48);
  for (const p of pages) {
    p.el.style.width = zoom === 'fit'
      ? Math.min(fitW, 860) + 'px'
      : Math.round(fitW * zoom / 100) + 'px';
  }
  $('#zoomLabel').textContent = zoom === 'fit' ? 'Vừa khung' : zoom + '%';
}

function preparePrintStyle() {
  if (!pages.length) return;
  const p0 = pages[0];
  $('#pageStyle').textContent = '@page { size: ' + p0.ptW + 'pt ' + p0.ptH + 'pt; margin: 0; }';
}

// ---------- watermark drawing ----------
function getImage(dataUrl) {
  if (!dataUrl) return Promise.resolve(null);
  if (imgCache.has(dataUrl)) return imgCache.get(dataUrl);
  const entry = { ok: false, img: null, w: 0, h: 0 };
  const p = new Promise(res => {
    const img = new Image();
    img.onload = () => {
      entry.ok = true;
      entry.img = img;
      entry.w = img.naturalWidth;
      entry.h = img.naturalHeight;
      res(entry);
    };
    img.onerror = () => res(entry);
    img.src = dataUrl;
  });
  p.entry = entry;
  imgCache.set(dataUrl, p);
  return p;
}

function getCachedImage(dataUrl) {
  if (!dataUrl) return null;
  const p = imgCache.get(dataUrl);
  return (p && p.entry) || null;
}

function positionsFor(layer, W, H) {
  const cx = (layer.x / 100) * W;
  const cy = (layer.y / 100) * H;
  if (layer.repeat !== 'tile') return [[cx, cy]];
  const sx = Math.max(24, layer.tileX || 45) / 100 * W;
  const sy = Math.max(24, layer.tileY || 30) / 100 * H;
  const nx = Math.ceil(W / sx) + 1;
  const ny = Math.ceil(H / sy) + 1;
  const out = [];
  const m = 260;
  for (let i = -nx; i <= nx; i++) {
    for (let j = -ny; j <= ny; j++) {
      const x = cx + i * sx;
      const y = cy + j * sy;
      if (x < -m || x > W + m || y < -m || y > H + m) continue;
      out.push([x, y]);
    }
  }
  return out;
}

function wrapText(ctx, text, maxWidth) {
  if (!text) return [];
  const paragraphs = String(text).split(/\r?\n/);
  const lines = [];

  for (const para of paragraphs) {
    if (!para.trim()) {
      lines.push('');
      continue;
    }
    const words = para.split(/\s+/);
    let currentLine = '';

    for (const word of words) {
      if (!word) continue;
      const testLine = currentLine ? currentLine + ' ' + word : word;
      const testW = ctx.measureText(testLine).width;

      if (testW <= maxWidth || !currentLine) {
        if (!currentLine && testW > maxWidth) {
          // Từ đơn lẻ quá dài không có khoảng trắng, bẻ theo ký tự
          let sub = '';
          for (const ch of word) {
            if (ctx.measureText(sub + ch).width > maxWidth && sub) {
              lines.push(sub);
              sub = ch;
            } else {
              sub += ch;
            }
          }
          currentLine = sub;
        } else {
          currentLine = testLine;
        }
      } else {
        lines.push(currentLine);
        if (ctx.measureText(word).width > maxWidth) {
          let sub = '';
          for (const ch of word) {
            if (ctx.measureText(sub + ch).width > maxWidth && sub) {
              lines.push(sub);
              sub = ch;
            } else {
              sub += ch;
            }
          }
          currentLine = sub;
        } else {
          currentLine = word;
        }
      }
    }
    if (currentLine) lines.push(currentLine);
  }
  return lines.length ? lines : [''];
}

function drawLayerSync(ctx, layer, ptW, ptH, scale, imgEnt) {
  const W = ptW * scale;
  const H = ptH * scale;
  const thermal = !!cfg.thermal;

  if (layer.type === 'text') {
    const text = String(layer.text || '');
    if (!text.trim()) return;
    ctx.save();
    const baseAlpha = clamp((layer.opacity || 0) / 100, 0.02, 1);
    const fs = (layer.fontSize || 20) * scale;
    ctx.font = (layer.italic ? 'italic ' : '') + (layer.bold ? '700 ' : '400 ') + fs + 'px "' + (layer.fontFamily || 'Arial') + '", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    const maxLinePct = clamp(layer.maxWidth || 92, 10, 100);
    let maxLineWidth = (maxLinePct / 100) * W;
    if (layer.repeat === 'tile') {
      const tileMax = Math.max(80, (layer.tileX || 45) / 100 * W * 0.95);
      maxLineWidth = Math.min(maxLineWidth, tileMax);
    }
    const lines = wrapText(ctx, text, maxLineWidth);
    const lh = fs * 1.25;
    const rot = (layer.rotation || 0) * Math.PI / 180;
    const align = layer.align || 'center';

    let maxW = 0;
    for (const line of lines) {
      const w = ctx.measureText(line).width;
      if (w > maxW) maxW = w;
    }

    const bgOn = !!layer.bgEnabled;
    let boxW = 0, boxH = 0, boxX = 0, boxY = 0;
    let textColor = layer.color || '#000000';
    let bgColor = layer.bgColor || '#ffffff';

    if (bgOn) {
      const padX = fs * 0.45;
      const padY = fs * 0.25;
      const textH = (lines.length - 1) * lh + fs;
      boxW = maxW + padX * 2;
      boxH = textH + padY * 2;
      boxX = -boxW / 2;
      boxY = -boxH / 2;

      if (thermal) {
        if (isDarkColor(bgColor)) {
          bgColor = '#000000';
          textColor = '#ffffff';
        } else {
          bgColor = '#ffffff';
          textColor = '#000000';
        }
      }
    } else {
      if (thermal) textColor = '#000000';
    }

    for (const [cx, cy] of positionsFor(layer, W, H)) {
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(rot);

      if (bgOn) {
        ctx.save();
        ctx.globalAlpha = thermal ? 1.0 : Math.max(baseAlpha, 0.95);
        ctx.fillStyle = bgColor;
        const radius = Math.max(3, 4 * scale);
        if (ctx.roundRect) {
          ctx.beginPath();
          ctx.roundRect(boxX, boxY, boxW, boxH, radius);
          ctx.fill();
        } else {
          ctx.fillRect(boxX, boxY, boxW, boxH);
        }
        ctx.restore();
      }

      ctx.globalAlpha = thermal ? 1.0 : baseAlpha;
      ctx.fillStyle = textColor;
      const y0 = -((lines.length - 1) * lh) / 2;

      let textX = 0;
      if (align === 'left') {
        ctx.textAlign = 'left';
        textX = -maxW / 2;
      } else if (align === 'right') {
        ctx.textAlign = 'right';
        textX = maxW / 2;
      } else {
        ctx.textAlign = 'center';
        textX = 0;
      }

      for (let i = 0; i < lines.length; i++) ctx.fillText(lines[i], textX, y0 + i * lh);
      ctx.restore();
    }
    ctx.restore();
  } else if (layer.type === 'image') {
    if (!imgEnt || !imgEnt.ok) return;
    ctx.save();
    const baseAlpha = clamp((layer.opacity || 0) / 100, 0.02, 1);
    ctx.globalAlpha = thermal ? Math.min(1, baseAlpha + 0.45) : baseAlpha;
    const w = (layer.width || 20) / 100 * W;
    const h = w * (imgEnt.h / imgEnt.w);
    const rot = (layer.rotation || 0) * Math.PI / 180;
    for (const [cx, cy] of positionsFor(layer, W, H)) {
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(rot);
      ctx.drawImage(imgEnt.img, -w / 2, -h / 2, w, h);
      ctx.restore();
    }
    ctx.restore();
  }
}

async function drawLayer(ctx, layer, ptW, ptH, scale) {
  let imgEnt = null;
  if (layer.type === 'image' && layer.dataUrl) {
    imgEnt = await getImage(layer.dataUrl);
  }
  drawLayerSync(ctx, layer, ptW, ptH, scale, imgEnt);
}

function scheduleRedraw() {
  if (redrawQueued) return;
  redrawQueued = true;
  requestAnimationFrame(() => {
    redrawQueued = false;
    drawOverlays();
  });
}

function drawSizeBadgeSync(ctx, sizeText, ptW, ptH, scale, isPreview = false) {
  const sb = cfg.sizeBadge;
  if (!sb || !sb.enabled) return;
  let text = String(sizeText || '').trim();
  if (!text && isPreview && editing) text = 'SIZE';
  if (!text) return;

  if (sb.prefix) text = sb.prefix + text;

  const W = ptW * scale;
  const H = ptH * scale;
  const thermal = !!cfg.thermal;
  const fs = (sb.fontSize || 26) * scale;
  const cx = (sb.x / 100) * W;
  const cy = (sb.y / 100) * H;

  ctx.save();
  ctx.font = (sb.bold ? '700 ' : '400 ') + fs + 'px Arial, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  const lines = wrapText(ctx, text, W * 0.92);
  const lh = fs * 1.25;
  let maxW = 0;
  for (const l of lines) {
    const w = ctx.measureText(l).width;
    if (w > maxW) maxW = w;
  }

  const bgOn = !!sb.bgEnabled;
  let textColor = sb.color || '#000000';
  let bgColor = sb.bgColor || '#ffffff';

  if (bgOn) {
    const padX = fs * 0.45;
    const padY = fs * 0.25;
    const textH = (lines.length - 1) * lh + fs;
    const boxW = maxW + padX * 2;
    const boxH = textH + padY * 2;
    const boxX = -boxW / 2;
    const boxY = -boxH / 2;

    if (thermal) {
      if (isDarkColor(bgColor)) {
        bgColor = '#000000';
        textColor = '#ffffff';
      } else {
        bgColor = '#ffffff';
        textColor = '#000000';
      }
    }

    ctx.save();
    ctx.translate(cx, cy);
    ctx.globalAlpha = 1.0;
    ctx.fillStyle = bgColor;
    const radius = Math.max(3, 4 * scale);
    if (ctx.roundRect) {
      ctx.beginPath();
      ctx.roundRect(boxX, boxY, boxW, boxH, radius);
      ctx.fill();
    } else {
      ctx.fillRect(boxX, boxY, boxW, boxH);
    }

    ctx.fillStyle = textColor;
    const y0 = -((lines.length - 1) * lh) / 2;
    for (let i = 0; i < lines.length; i++) {
      ctx.fillText(lines[i], 0, y0 + i * lh);
    }
    ctx.restore();
  } else {
    if (thermal) textColor = '#000000';
    ctx.save();
    ctx.translate(cx, cy);
    ctx.globalAlpha = 1.0;
    ctx.fillStyle = textColor;
    const y0 = -((lines.length - 1) * lh) / 2;
    for (let i = 0; i < lines.length; i++) {
      ctx.fillText(lines[i], 0, y0 + i * lh);
    }
    ctx.restore();
  }
  ctx.restore();
}

function drawQtyBadgeSync(ctx, qty, ptW, ptH, scale, isPreview = false, isSample = false) {
  const qb = cfg.qtyBadge;
  if (!qb || !qb.enabled) return;

  const numQty = parseInt(qty, 10) || 1;
  // TUYỆT ĐỐI CHỈ HIỂN THỊ KHI SỐ LƯỢNG LỚN HƠN 1 (> 1). ĐƠN CÓ SỐ LƯỢNG = 1 KHÔNG HIỂN THỊ GÌ!
  if (numQty <= 1 && !isSample) return;

  let text = String(isSample ? 2 : numQty);
  const prefix = qb.prefix !== undefined ? qb.prefix : 'SL: ';
  if (prefix) text = prefix + text;

  const W = ptW * scale;
  const H = ptH * scale;
  const thermal = !!cfg.thermal;
  const fs = (qb.fontSize || 28) * scale;
  const cx = (qb.x / 100) * W;
  const cy = (qb.y / 100) * H;

  ctx.save();
  ctx.font = (qb.bold ? '700 ' : '400 ') + fs + 'px Arial, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  const lines = wrapText(ctx, text, W * 0.92);
  const lh = fs * 1.25;
  let maxW = 0;
  for (const l of lines) {
    const w = ctx.measureText(l).width;
    if (w > maxW) maxW = w;
  }

  const bgOn = !!qb.bgEnabled;
  let textColor = qb.color || '#e11d48';
  let bgColor = qb.bgColor || '#ffffff';

  if (bgOn) {
    const padX = fs * 0.45;
    const padY = fs * 0.25;
    const textH = (lines.length - 1) * lh + fs;
    const boxW = maxW + padX * 2;
    const boxH = textH + padY * 2;
    const boxX = -boxW / 2;
    const boxY = -boxH / 2;

    if (thermal) {
      if (isDarkColor(bgColor)) {
        bgColor = '#000000';
        textColor = '#ffffff';
      } else {
        bgColor = '#ffffff';
        textColor = '#000000';
      }
    }

    ctx.save();
    ctx.translate(cx, cy);
    ctx.globalAlpha = 1.0;
    ctx.fillStyle = bgColor;
    const radius = Math.max(3, 4 * scale);
    if (ctx.roundRect) {
      ctx.beginPath();
      ctx.roundRect(boxX, boxY, boxW, boxH, radius);
      ctx.fill();
    } else {
      ctx.fillRect(boxX, boxY, boxW, boxH);
    }

    ctx.fillStyle = textColor;
    const y0 = -((lines.length - 1) * lh) / 2;
    for (let i = 0; i < lines.length; i++) {
      ctx.fillText(lines[i], 0, y0 + i * lh);
    }
    ctx.restore();
  } else {
    if (thermal) textColor = '#000000';
    ctx.save();
    ctx.translate(cx, cy);
    ctx.globalAlpha = 1.0;
    ctx.fillStyle = textColor;
    const y0 = -((lines.length - 1) * lh) / 2;
    for (let i = 0; i < lines.length; i++) {
      ctx.fillText(lines[i], 0, y0 + i * lh);
    }
    ctx.restore();
  }
  ctx.restore();
}

async function drawOverlays() {
  for (const layer of cfg.layers) {
    if (layer.type === 'image' && layer.dataUrl) await getImage(layer.dataUrl);
  }
  for (const p of pages) {
    if (!p.rendered) continue;
    drawOverlayForPage(p);
  }
}

// ---------- handles & drag ----------
function buildHandles() {
  $$('.wm-handle').forEach(h => h.remove());
  if (!editing || !pages.length) return;
  for (const p of pages) {
    for (const layer of cfg.layers) {
      const h = document.createElement('div');
      h.className = 'wm-handle' + (cfg.enabled ? '' : ' off');
      h.dataset.layer = layer.id;
      h.style.left = layer.x + '%';
      h.style.top = watermarkPageY(p, layer.y) + '%';
      h.title = layer.type === 'text' ? (layer.text || 'Chữ') : 'Logo';
      p.el.append(h);
    }
    if (cfg.groupCountEnabled && p.groupTotals && p.groupTotals.length) {
      const h = document.createElement('div');
      h.className = 'wm-handle group-count-handle';
      h.dataset.type = 'groupCount';
      h.style.left = cfg.groupCountX + '%';
      h.style.top = cfg.groupCountY + '%';
      h.title = 'Kéo vị trí số tổng nhóm';
      p.el.append(h);
    }
    orderTotalLabel.updateHandle(p);
    PWProfit.updateHandle(p);
    if (cfg.sizeBadge && cfg.sizeBadge.enabled) {
      const h = document.createElement('div');
      h.className = 'wm-handle size-handle';
      h.dataset.type = 'sizeBadge';
      h.style.left = cfg.sizeBadge.x + '%';
      h.style.top = cfg.sizeBadge.y + '%';
      h.title = 'Size: ' + (p.sizeText || 'Chưa thấy size');
      p.el.append(h);
    }
    if (cfg.qtyBadge && cfg.qtyBadge.enabled) {
      const isSample = !!(cfg.qtyBadge.samplePreview && p.originalIndex === 1 && editing);
      if (p.qty > 1 || isSample) {
        const h = document.createElement('div');
        h.className = 'wm-handle qty-handle';
        h.dataset.type = 'qtyBadge';
        h.style.left = cfg.qtyBadge.x + '%';
        h.style.top = cfg.qtyBadge.y + '%';
        h.title = isSample ? 'Số lượng: Mẫu xem trước' : ('Số lượng: ' + p.qty);
        p.el.append(h);
      }
    }
  }
}

function syncLayerInputs(layer) {
  const card = $('[data-layer-card="' + layer.id + '"]');
  if (!card) return;
  const x = card.querySelector('.f-x');
  const y = card.querySelector('.f-y');
  if (x) x.value = layer.x;
  if (y) y.value = layer.y;
}

$('#pages').addEventListener('pointerdown', e => {
  const h = e.target.closest('.wm-handle');
  if (!h) return;
  if (h.dataset.type === 'profit' || h.dataset.type === 'orderTotal') {
    drag = { type: h.dataset.type, pageEl: h.closest('.page'), startX: e.clientX, startY: e.clientY,
      initX: parseFloat(h.style.left), initY: parseFloat(h.style.top) };
    h.setPointerCapture(e.pointerId);
    e.preventDefault();
    return;
  }
  if (h.dataset.type === 'groupCount') {
    drag = { type: 'groupCount', pageEl: h.closest('.page'), startX: e.clientX, startY: e.clientY,
      initX: cfg.groupCountX, initY: cfg.groupCountY };
    e.preventDefault();
    return;
  }
  if (h.dataset.type === 'sizeBadge') {
    const pageEl = h.closest('.page');
    drag = {
      type: 'sizeBadge',
      pageEl,
      startX: e.clientX,
      startY: e.clientY,
      initX: cfg.sizeBadge.x,
      initY: cfg.sizeBadge.y
    };
    e.preventDefault();
    return;
  }
  if (h.dataset.type === 'qtyBadge') {
    const pageEl = h.closest('.page');
    drag = {
      type: 'qtyBadge',
      pageEl,
      startX: e.clientX,
      startY: e.clientY,
      initX: cfg.qtyBadge.x,
      initY: cfg.qtyBadge.y
    };
    e.preventDefault();
    return;
  }
  const layer = cfg.layers.find(l => l.id === h.dataset.layer);
  if (!layer) return;
  const pageEl = h.closest('.page');
  drag = {
    layer,
    pageEl,
    startX: e.clientX,
    startY: e.clientY,
    initX: layer.x,
    initY: layer.y
  };
  e.preventDefault();
});

window.addEventListener('pointermove', e => {
  if (!drag) return;
  const r = drag.pageEl.getBoundingClientRect();
  const dx = (e.clientX - drag.startX) / r.width * 100;
  const dragPage = pages.find(p => p.el === drag.pageEl);
  const zoneRatio = drag.layer && dragPage && dragPage.compactPlan ? 1 - dragPage.compactPlan.footerY / dragPage.base.height : 1;
  const dy = (e.clientY - drag.startY) / (r.height * zoneRatio) * 100;
  const newX = clampPct(drag.initX + dx);
  const newY = clampPct(drag.initY + dy);

  if (drag.type === 'profit' || drag.type === 'orderTotal') {
    cfg[drag.type + 'X'] = newX;
    cfg[drag.type + 'Y'] = newY;
    (drag.type === 'profit' ? PWProfit : orderTotalLabel).syncFields();
    scheduleRedraw();
    return;
  }
  if (drag.type === 'groupCount') {
    cfg.groupCountX = newX; cfg.groupCountY = newY;
    $$('.wm-handle[data-type="groupCount"]').forEach(handle => {
      handle.style.left = newX + '%'; handle.style.top = newY + '%';
    });
    $('#groupCountX').value = newX;
    $('#groupCountY').value = newY;
    scheduleRedraw();
    return;
  }

  if (drag.type === 'sizeBadge') {
    cfg.sizeBadge.x = newX;
    cfg.sizeBadge.y = newY;
    $$('.wm-handle[data-type="sizeBadge"]').forEach(hh => {
      hh.style.left = newX + '%';
      hh.style.top = newY + '%';
    });
    const inX = document.querySelector('.f-sb-x');
    const inY = document.querySelector('.f-sb-y');
    if (inX) inX.value = newX;
    if (inY) inY.value = newY;
    scheduleRedraw();
    return;
  }
  if (drag.type === 'qtyBadge') {
    cfg.qtyBadge.x = newX;
    cfg.qtyBadge.y = newY;
    $$('.wm-handle[data-type="qtyBadge"]').forEach(hh => {
      hh.style.left = newX + '%';
      hh.style.top = newY + '%';
    });
    const inX = document.querySelector('.f-qb-x');
    const inY = document.querySelector('.f-qb-y');
    if (inX) inX.value = newX;
    if (inY) inY.value = newY;
    scheduleRedraw();
    return;
  }
  drag.layer.x = newX;
  drag.layer.y = newY;
  $$('.wm-handle[data-layer="' + drag.layer.id + '"]').forEach(hh => {
    hh.style.left = drag.layer.x + '%';
    const page = pages.find(p => p.el === hh.closest('.page'));
    hh.style.top = (page ? watermarkPageY(page, drag.layer.y) : drag.layer.y) + '%';
  });
  syncLayerInputs(drag.layer);
  scheduleRedraw();
});

window.addEventListener('pointerup', () => {
  if (drag) { drag = null; saveCfg(); }
});

// ---------- print / download ----------
function composePageCanvas(p) {
  if (!p.rendered) throw new Error('Trang ' + p.index + ' chưa có nội dung gốc để in.');
  const tmp = document.createElement('canvas');
  tmp.width = p.base.width;
  tmp.height = p.base.height;
  const c = tmp.getContext('2d');
  c.fillStyle = '#ffffff';
  c.fillRect(0, 0, tmp.width, tmp.height);
  c.drawImage(p.base, 0, 0);
  drawSideShopNames(c, p);
  if (cfg.enabled) {
    for (const layer of cfg.layers) {
      const ent = layer.type === 'image' ? getCachedImage(layer.dataUrl) : null;
      drawPageWatermark(c, layer, p, ent);
    }
  }
  if (cfg.sizeBadge && cfg.sizeBadge.enabled) {
    drawSizeBadgeSync(c, p.sizeText, p.ptW, p.ptH, p.scale, false);
  }
  if (cfg.qtyBadge && cfg.qtyBadge.enabled) {
    drawQtyBadgeSync(c, p.qty, p.ptW, p.ptH, p.scale, false);
  }
  drawFooterShopName(c, p);
  drawGroupCounts(c, p);
  drawOrderTotal(c, p);
  PWProfit.draw(c, p);
  return tmp;
}

async function preparePrintRoot(force, onProgress, selectedPages = pages) {
  const existing = $('#printRoot');
  if (existing && !force) return;
  if (existing) existing.remove();
  if (!selectedPages.length) return;

  for (const layer of cfg.layers) {
    if (layer.type === 'image' && layer.dataUrl) await getImage(layer.dataUrl);
  }

  const root = document.createElement('div');
  root.id = 'printRoot';
  const total = selectedPages.length;

  for (let i = 0; i < total; i++) {
    const p = selectedPages[i];
    if (!p.rendered) {
      await renderSinglePage(p);
    }
    const wrap = document.createElement('div');
    wrap.className = 'print-page';
    wrap.style.width = p.ptW + 'pt';
    // Chừa 1pt cho sai số quy đổi pixel/point của Chromium và driver máy in nhiệt.
    wrap.style.height = Math.max(1, p.ptH - 1) + 'pt';

    const img = document.createElement('img');
    const pageCanvas = composePageCanvas(p);
    img.src = pageCanvas.toDataURL('image/jpeg', 0.90);
    pageCanvas.width = 0;
    pageCanvas.height = 0;

    // Đợi ảnh decode xong hoàn toàn để Chrome không in ra trang trắng
    try {
      if (img.decode) {
        await img.decode();
      }
    } catch (e) {
      throw new Error('Không chuẩn bị được ảnh in trang ' + p.index + ': ' + (e && e.message || e));
    }

    wrap.append(img);
    root.append(wrap);

    if (onProgress) {
      onProgress(i + 1, total);
    }

    if (i % 5 === 0) {
      await new Promise(r => setTimeout(r, 0));
    }
  }
  document.body.append(root);
}

async function printPdf(selectedPages) {
  if (configStore) await configStore.flush();
  // Nút in toàn bộ có thể truyền MouseEvent: chỉ nhận danh sách trang tường minh.
  const printPages = Array.isArray(selectedPages) ? selectedPages : pages;
  if (!printPages.length) { toast('Chưa có file PDF để in.'); return; }
  if (!await PWIncome.beforeOutput(printPages)) return;
  setBusy('Đang chuẩn bị in: 0/' + printPages.length + ' tem...');
  try {
    preparePrintStyle();
    await preparePrintRoot(true, (cur, total) => {
      setBusy('Đang chuẩn bị in: ' + cur + '/' + total + ' tem...');
    }, printPages);
    setBusy(null);
    setTimeout(() => window.print(), 150);
  } catch (e) {
    setBusy(null);
    toast('Lỗi chuẩn bị in: ' + (e && e.message || e));
  }
}

async function downloadPdf() {
  if (configStore) await configStore.flush();
  if (!pages.length) { toast('Chưa có file PDF để tải.'); return; }
  if (!await PWIncome.beforeOutput(pages)) return;
  const total = pages.length;
  setBusy('Đang tạo PDF: 0/' + total + ' trang...');
  try {
    for (const layer of cfg.layers) {
      if (layer.type === 'image' && layer.dataUrl) await getImage(layer.dataUrl);
    }
    const { PDFDocument } = PDFLib;
    const out = await PDFDocument.create();
    for (let i = 0; i < total; i++) {
      const p = pages[i];
      if (!p.rendered) {
        await renderSinglePage(p);
      }
      setBusy('Đang tạo PDF: ' + (i + 1) + '/' + total + ' trang...');
      const pageCanvas = composePageCanvas(p);
      const jpg = pageCanvas.toDataURL('image/jpeg', 0.90);
      pageCanvas.width = 0;
      pageCanvas.height = 0;
      const img = await out.embedJpg(jpg);
      const page = out.addPage([p.ptW, p.ptH]);
      page.drawImage(img, { x: 0, y: 0, width: p.ptW, height: p.ptH });

      if (i % 5 === 0) {
        await new Promise(r => setTimeout(r, 0));
      }
    }
    setBusy('Đang nén file PDF...');
    const bytes = await out.save();
    const blob = new Blob([bytes], { type: 'application/pdf' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = docName.replace(/\.pdf$/i, '') + '-watermark.pdf';
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
    toast('Đã tạo PDF có watermark.');
  } catch (e) {
    toast('Lỗi khi tạo PDF: ' + (e && e.message || e));
  }
  setBusy(null);
}

// ---------- events ----------
function wireEvents() {
  initSettingsNav();
  orderTotalLabel.init();
  PWProfit.init();
  $('#showOrderTotal').addEventListener('change', async e => {
    cfg.showOrderTotal = e.target.checked;
    orderTotalLabel.syncFields();
    $('#refreshOrderTotals').hidden = !cfg.showOrderTotal;
    $('#orderTotalStatus').hidden = !cfg.showOrderTotal;
    saveCfg();
    if (configStore) await configStore.flush();
    await readOrderTotals();
    await drawOverlays();
  });
  $('#readIncome').onclick = PWIncome.start;
  $('#stopIncome').onclick = PWIncome.stop;
  $('#refreshOrderTotals').onclick = async () => {
    await readOrderTotals();
    await drawOverlays();
  };
  for (const [id, event, read] of [
    ['groupCountEnabled', 'change', el => el.checked],
    ['groupCountFontSize', 'input', el => clamp(Number(el.value) || 28, 8, 120)],
    ['groupCountX', 'input', el => clamp(Number(el.value) || 0, 0, 100)],
    ['groupCountY', 'input', el => clamp(Number(el.value) || 0, 0, 100)]
  ]) {
    $('#' + id).addEventListener(event, async e => {
      cfg[id] = read(e.target); saveCfg();
      try {
        if (id === 'groupCountEnabled' && cfg[id] && pdfDoc) await refreshGroupCounts();
        buildHandles();
        await drawOverlays();
      } catch (error) { toast('Không đọc được tổng nhóm: ' + (error && error.message || error)); }
    });
  }
  for (const [id, event, read] of [
    ['footerMessageAlign', 'change', el => el.value],
    ['footerMessageX', 'input', el => clamp(Number(el.value) || 0, 0, 100)],
    ['footerMessageY', 'input', el => clamp(Number(el.value) || 0, 0, 100)],
    ['footerMessageWidth', 'input', el => clamp(Number(el.value) || 94, 10, 95)],
    ['footerMessageEnabled', 'change', el => el.checked],
    ['footerMessageText', 'input', el => el.value],
    ['footerMessageFontSize', 'change', el => clamp(Number(el.value) || 16, 8, 40)],
    ['footerMessageBold', 'change', el => el.checked],
    ['footerFrameStyle', 'change', el => el.value],
    ['footerFrameThickness', 'change', el => clamp(Number(el.value) || 1, .25, 5)],
    ['footerFrameOpacity', 'change', el => clamp(Number(el.value) || 100, 10, 100)],
    ['footerFramePadding', 'change', el => clamp(Number(el.value) || 0, 0, 12)],
    ['footerFrameText', 'input', el => el.value],
    ['footerFrameSize', 'change', el => clamp(Number(el.value) || 8, 3, 20)]
  ]) {
    $('#' + id).addEventListener(event, e => {
      cfg[id] = read(e.target);
      if (id === 'footerFrameStyle') updateFooterFrameOptions();
      saveCfg(); drawOverlays();
    });
  }
  $('#footerNameEnabled').addEventListener('change', e => {
    cfg.footerNameEnabled = e.target.checked;
    saveCfg();
    drawOverlays();
  });
  const compactToggle = $('#compactLayout');
  compactToggle.checked = cfg.compactLayout !== false;
  compactToggle.addEventListener('change', async () => {
    compactToggle.disabled = true;
    setBusy('Đang đổi bố cục phiếu...');
    try {
      ++progressiveRenderId;
      await Promise.allSettled(pages.map(p => p.renderPromise).filter(Boolean));
      cfg.compactLayout = compactToggle.checked;
      updateCompactFields();
      saveCfg();
      searchIndex = null; searchHits = [];
      const printRoot = $('#printRoot');
      if (printRoot) printRoot.remove();
      if (pdfDoc) await renderAllPages();
    } catch (e) { toast('Không đổi được bố cục: ' + (e && e.message || e)); }
    finally { compactToggle.disabled = false; setBusy(null); }
  });
  $('#btnPrint').onclick = printPdf;
  $('#btnDownload').onclick = downloadPdf;

  let searchTimer = null;
  $('#searchBox').addEventListener('input', () => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => performSearch($('#searchBox').value), 300);
  });
  $('#searchBox').addEventListener('keydown', e => {
    if (e.key === 'Enter') {
      e.preventDefault();
      gotoHit(e.shiftKey ? searchCurrent - 1 : searchCurrent + 1);
    } else if (e.key === 'Escape') {
      $('#searchBox').value = '';
      performSearch('');
    }
  });
  $('#searchNext').onclick = () => gotoHit(searchCurrent + 1);
  $('#searchPrev').onclick = () => gotoHit(searchCurrent - 1);
  document.addEventListener('keydown', e => {
    if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'f') {
      e.preventDefault();
      $('#searchBox').focus();
      $('#searchBox').select();
    } else if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'p') {
      e.preventDefault();
      printPdf();
    }
  });

  $('#btnOpenFile').onclick = () => { $('#fileInput').value = ''; $('#fileInput').click(); };
  $('#btnHistory').onclick = () => {
    try { chrome.tabs.create({ url: chrome.runtime.getURL('history/history.html') }); } catch (e) { }
  };
  $('#fileInput').addEventListener('change', e => {
    const f = e.target.files[0];
    if (f) loadPdfFile(f);
  });

  $('#imgInput').addEventListener('change', e => {
    const f = e.target.files[0];
    if (!f || !currentImgLayerId) return;
    const layer = cfg.layers.find(l => l.id === currentImgLayerId);
    if (!layer) return;
    const r = new FileReader();
    r.onload = () => {
      layer.dataUrl = String(r.result);
      saveCfg();
      renderSidebar();
      drawOverlays();
      toast('Đã thêm logo.');
    };
    r.readAsDataURL(f);
  });

  $('#btnToggleWm').onclick = () => {
    editing = !editing;
    $('#sidebar').classList.toggle('hidden', !editing);
    $('#btnToggleWm').setAttribute('aria-expanded', String(editing));
    $('#btnToggleWm').classList.toggle('primary', editing);
    renderSidebar();
    buildHandles();
    if (editing) applyZoom();
  };
  $('#sbClose').onclick = () => {
    editing = false;
    $('#sidebar').classList.add('hidden');
    $('#btnToggleWm').setAttribute('aria-expanded', 'false');
    $('#btnToggleWm').focus();
    $('#btnToggleWm').classList.remove('primary');
    buildHandles();
    applyZoom();
  };

  const btnSort = $('#btnSortOrders');
  if (btnSort) btnSort.onclick = toggleSortOrders;

  const autoSortCb = $('#autoSortEnabled');
  if (autoSortCb) {
    autoSortCb.addEventListener('change', async e => {
      cfg.autoSort = e.target.checked;
      saveCfg();
      if (cfg.autoSort && !isSorted && pages.length > 1) {
        await applyOrderSorting(true);
      } else if (!cfg.autoSort && isSorted) {
        resetPagesToOriginalOrder();
        toast('Đã chuyển về thứ tự gốc ban đầu.');
      }
    });
  }

  $('#wmEnabled').addEventListener('change', e => {
    cfg.enabled = e.target.checked;
    saveCfg();
    drawOverlays();
    buildHandles();
  });

  $('#thermalMode').addEventListener('change', e => {
    cfg.thermal = e.target.checked;
    saveCfg();
    drawOverlays();
  });

  $('#addText').onclick = () => {
    cfg.layers.push(newTextLayer());
    saveCfg(); renderSidebar(); buildHandles(); drawOverlays();
  };
  $('#addLogo').onclick = () => {
    const l = newImageLayer();
    cfg.layers.push(l);
    saveCfg(); renderSidebar(); buildHandles(); drawOverlays();
    currentImgLayerId = l.id;
    $('#imgInput').value = '';
    $('#imgInput').click();
  };
  $('#resetAll').onclick = () => {
    if (!confirm('Đặt lại toàn bộ cài đặt phiếu in và xóa các lớp watermark đã tạo?')) return;
    cfg = defaultCfg();
    PWProfit.refresh();
    saveCfg(true); renderSidebar(); buildHandles(); drawOverlays();
  };

  $('#btnExportCfg').onclick = exportConfig;
  $('#btnImportCfg').onclick = () => {
    $('#cfgFileInput').value = '';
    $('#cfgFileInput').click();
  };
  $('#cfgFileInput').addEventListener('change', e => {
    const f = e.target.files[0];
    if (f) importConfigFile(f);
  });

  $('#zoomIn').onclick = () => {
    zoom = zoom === 'fit' ? 100 : Math.min(300, zoom + 25);
    cfg.zoom = zoom;
    saveCfg();
    applyZoom();
  };
  $('#zoomOut').onclick = () => {
    zoom = zoom === 'fit' ? 75 : Math.max(25, zoom - 25);
    cfg.zoom = zoom;
    saveCfg();
    applyZoom();
  };
  $('#zoomFit').onclick = () => {
    zoom = 'fit';
    cfg.zoom = 'fit';
    saveCfg();
    applyZoom();
  };

  window.addEventListener('resize', () => { if (zoom === 'fit') applyZoom(); });

  $('#btnRetry').addEventListener('click', () => {
    if (lastFailedUrl) loadPdfUrl(lastFailedUrl);
  });
  $('#btnOpenNormal').addEventListener('click', async () => {
    if (!lastFailedUrl) return;
    try {
      await chrome.runtime.sendMessage({ type: 'PW_OPEN_NORMAL', url: lastFailedUrl });
    } catch (e) {
      chrome.tabs.create({ url: lastFailedUrl });
    }
  });

  const stage = $('#stage');
  stage.addEventListener('dragover', e => { e.preventDefault(); stage.classList.add('dragover'); });
  stage.addEventListener('dragleave', () => stage.classList.remove('dragover'));
  stage.addEventListener('drop', e => {
    e.preventDefault();
    stage.classList.remove('dragover');
    const f = e.dataTransfer.files && e.dataTransfer.files[0];
    if (f) loadPdfFile(f);
  });

  window.addEventListener('beforeprint', () => {
    preparePrintStyle();
    if (!$('#printRoot')) {
      preparePrintRoot(false);
    }
  });
  window.addEventListener('afterprint', () => {
    const r = $('#printRoot');
    if (r) r.remove();
  });
}

// ---------- init ----------
(async function init() {
  await loadCfg();
  zoom = cfg.zoom || 'fit';
  renderSidebar();
  wireEvents();
  await initFromParams();
})();
