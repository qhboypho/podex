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
let saveTimer = null;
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
    footerMessageEnabled: true,
    footerMessageText: '★ Nếu chim ưng hãy cho shop đánh giá 5 sao nhé ^_^\n★ Cần hoàn nhanh cứ nhắn shop hỗ trợ đừng đánh rá 1 sao nhé khách yêu !',
    footerMessageFontSize: 16,
    footerMessageBold: true,
    footerMessageAlign: 'center',
    footerMessageX: 50,
    footerMessageY: 100,
    footerMessageWidth: 94,
    layers: [],
    zoom: 'fit',
    thermal: false,
    compactLayout: true,
    sideShopEnabled: true,
    sideShopFontSize: 18,
    sideShopFontVersion: 2,
    sideShopBold: true,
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

function extractTableColumnsFromItems(rawItems) {
  if (!Array.isArray(rawItems) || !rawItems.length) return null;

  // 1. Chuẩn hóa items với x, y, w, text
  const items = [];
  for (const it of rawItems) {
    if (!it || !it.str || !it.str.trim()) continue;
    const tx = it.transform ? it.transform[4] : (it.x || 0);
    const ty = it.transform ? it.transform[5] : (it.y || 0);
    const w = it.width || (it.str.length * 5.5);
    items.push({ str: it.str.trim(), x: tx, y: ty, w });
  }
  if (!items.length) return null;

  // 2. Nhóm items theo các dòng ngang (cùng y sai số <= 3.5pt)
  const lineMap = new Map();
  for (const it of items) {
    let matchedKey = null;
    for (const key of lineMap.keys()) {
      if (Math.abs(key - it.y) <= 3.5) {
        matchedKey = key;
        break;
      }
    }
    if (matchedKey !== null) {
      lineMap.get(matchedKey).push(it);
    } else {
      lineMap.set(it.y, [it]);
    }
  }

  // 3. Tìm dòng Header của bảng đơn hàng
  let headerY = null;
  let headerTokens = [];

  for (const [y, rowItems] of lineMap.entries()) {
    rowItems.sort((a, b) => a.x - b.x);

    // Gộp các từ liền kề trên cùng dòng nếu khoảng cách nhỏ (< 15pt)
    const merged = [];
    for (const it of rowItems) {
      const prev = merged[merged.length - 1];
      const prevW = (prev && prev.w > 0) ? prev.w : (prev ? prev.str.length * 5.5 : 0);
      if (prev && (it.x - (prev.x + prevW)) < 15) {
        prev.str += ' ' + it.str;
        prev.w = (it.x + it.w) - prev.x;
      } else {
        merged.push({ str: it.str, x: it.x, w: it.w, y: it.y });
      }
    }

    const rowText = merged.map(m => m.str).join(' ').toLowerCase();

    const hasProd = /(?:product\s*name|t[êe]n\s*(?:s[aả]n\s*ph[aẩ]m|h[aà]ng|sp)|m[oô]\s*t[aả]\s*h[aà]ng)/i.test(rowText);
    const hasSku = /\b(?:sku|ph[aâ]n\s*lo[aạ]i(?:\s*h[aà]ng)?|bi[eế]n\s*th[eể]|variation|variant|m[ãa]\s*h[aà]ng)\b/i.test(rowText);
    const hasQty = /\b(?:qty|quantity|sl\b|s[oố]\s*l[uư][oợ]ng)\b/i.test(rowText);

    if ((hasProd && hasSku) || (hasSku && hasQty) || (hasProd && hasQty)) {
      headerY = y;
      headerTokens = merged;
      break;
    }
  }

  if (headerY === null) return null;

  // 4. Xác định toạ độ các cột
  let xProd = null, xSku = null, xSellerSku = null, xQty = null;

  for (const token of headerTokens) {
    const s = token.str.toLowerCase();
    if (/(?:seller\s*sku|sku\s*ng[uư][oờ]i\s*b[aá]n|m[ãa]\s*sku\s*ng[uư][oờ]i\s*b[aá]n)/i.test(s)) {
      xSellerSku = token.x;
    } else if (/\b(?:sku|ph[aâ]n\s*lo[aạ]i|bi[eế]n\s*th[eể]|variation|variant|m[ãa]\s*h[aà]ng)\b/i.test(s)) {
      if (xSku === null) xSku = token.x;
    } else if (/(?:product\s*name|t[êe]n\s*(?:s[aả]n\s*ph[aẩ]m|h[aà]ng|sp)|m[oô]\s*t[aả])/i.test(s)) {
      if (xProd === null) xProd = token.x;
    } else if (/\b(?:qty|quantity|sl\b|s[oố]\s*l[uư][oợ]ng)\b/i.test(s)) {
      if (xQty === null) xQty = token.x;
    }
  }

  if (xSku === null && xProd === null) return null;

  // 5. Xác định giới hạn dưới của bảng (yFooter)
  let yFooter = Math.max(0, headerY - 140);
  for (const it of items) {
    if (it.y < headerY - 5) {
      if (/(?:qty\s*total|total\s*qty|t[oổ]ng\s*(?:sl|s[oố]\s*l[uư][oợ]ng)|order\s*id|m[ãa]\s*[đd][oơ]n|nickname|recipient|ng[uư][oờ]i\s*nh[aậ]n|in\s+transit|ghi\s*ch[uú])/i.test(it.str)) {
        if (it.y > yFooter) yFooter = it.y;
      }
    }
  }

  // 6. Gom text theo từng cột trong phạm vi bảng (yFooter < y < headerY - 2)
  const prodItems = [];
  const skuItems = [];
  const sellerSkuItems = [];
  const qtyItems = [];

  const rightBoundProd = xSku !== null ? xSku - 4 : (xQty !== null ? xQty - 4 : 9999);
  const rightBoundSku = xSellerSku !== null ? xSellerSku - 4 : (xQty !== null ? xQty - 4 : 9999);
  const rightBoundSellerSku = xQty !== null ? xQty - 4 : 9999;

  for (const it of items) {
    if (it.y >= headerY - 3 || it.y <= yFooter + 2) continue;

    if (xSku !== null && it.x >= xSku - 8 && it.x < rightBoundSku) {
      skuItems.push(it);
    } else if (xSellerSku !== null && it.x >= xSellerSku - 8 && it.x < rightBoundSellerSku) {
      sellerSkuItems.push(it);
    } else if (xQty !== null && it.x >= xQty - 8) {
      qtyItems.push(it);
    } else if (it.x < rightBoundProd) {
      prodItems.push(it);
    }
  }

  const formatCol = colItems => {
    if (!colItems.length) return '';
    colItems.sort((a, b) => {
      if (Math.abs(a.y - b.y) > 3.5) return b.y - a.y;
      return a.x - b.x;
    });
    return colItems.map(it => it.str).join(' ').replace(/\s+/g, ' ').trim();
  };

  const prodStr = formatCol(prodItems);
  const skuStr = formatCol(skuItems);
  const sellerSkuStr = formatCol(sellerSkuItems);
  const qtyStr = formatCol(qtyItems);

  return {
    headerY,
    yFooter,
    productName: prodStr,
    skuText: skuStr,
    sellerSkuText: sellerSkuStr,
    qtyText: qtyStr
  };
}

function getTableCols(items) {
  if (!Array.isArray(items) || !items.length) return null;
  if (items._tableCols !== undefined) return items._tableCols;
  try {
    items._tableCols = extractTableColumnsFromItems(items);
  } catch (e) {
    items._tableCols = null;
  }
  return items._tableCols;
}

function extractCarrierFromText(text, items) {
  if (!text && (!items || !items.length)) return '';

  let combined = String(text || '');
  if (Array.isArray(items) && items.length) {
    const itemStrs = items
      .filter(it => it && it.str && it.str.trim())
      .map(it => it.str.trim());
    combined += ' ' + itemStrs.join(' ');
  }
  const t = combined.replace(/\s+/g, ' ').toLowerCase();

  // 1. SPX Express / Shopee Xpress
  if (/\b(?:spx\s*express|spx|shopee\s*xpress|shopee\s*express)\b/i.test(t) || /\bspx[a-z0-9]{6,25}\b/i.test(t)) {
    return 'SPX Express';
  }

  // 2. J&T Express (tên hãng, mã JT/JV, hoặc mã TikTok 12 số 86xxx)
  if (/\b(?:j&t\s*express|j\s*&\s*t|jnt\s*express|jnt)\b/i.test(t) || /\b(?:jt|jv)\d{8,20}\b/i.test(t)) {
    return 'J&T Express';
  }

  // 3. Giao Hàng Nhanh (GHN)
  if (/\b(?:giaohangnhanh|giao\s*hàng\s*nhanh|giao\s*hang\s*nhanh|ghn\s*express|ghn)\b/i.test(t) || /\bvng[a-z0-9]{6,25}\b/i.test(t) || /\bghn\d{7,20}\b/i.test(t)) {
    return 'Giao Hàng Nhanh';
  }

  // 4. Giao Hàng Tiết Kiệm (GHTK)
  if (/\b(?:giaohangtietkiem|giao\s*hàng\s*tiết\s*kiệm|giao\s*hang\s*tiet\s*kiem|ghtk)\b/i.test(t) || /\bghtk\d{8,20}\b/i.test(t)) {
    return 'Giao Hàng Tiết Kiệm';
  }

  // 5. Viettel Post
  if (/\b(?:viettel\s*post|viettelpost|vtpost|vtp)\b/i.test(t)) {
    return 'Viettel Post';
  }

  // 6. Ninja Van
  if (/\b(?:ninja\s*van|ninjavan)\b/i.test(t) || /\bnivn\d{8,20}\b/i.test(t)) {
    return 'Ninja Van';
  }

  // 7. Best Express
  if (/\b(?:best\s*express|bestexpress)\b/i.test(t)) {
    return 'Best Express';
  }

  // 8. Vietnam Post / VNPost / EMS
  if (/\b(?:vietnam\s*post|vnpost|buu\s*dien\s*viet\s*nam|bưu\s*điện\s*việt\s*nam|ems\s*vietnam)\b/i.test(t)) {
    return 'Vietnam Post';
  }

  // 9. Hỏa tốc / Instant (Grab, Be, Ahamove, ShopeeFood)
  if (/\b(?:grab(?:express)?|ahamove|be(?:delivery)?|shopeefood|hỏa\s*tốc)\b/i.test(t)) {
    return 'Hỏa Tốc';
  }

  // 10. Dự phòng qua mã vận đơn đặc trưng TikTok Shop nếu logo hãng bị chèn ảnh thuần túy
  if (/\btiktok\b/i.test(t) && /\b86\d{10}\b/.test(t)) {
    return 'J&T Express';
  }

  return '';
}

function extractSizeFromText(text, items) {
  if (!text && (!items || !items.length)) return '';

  const cleanSize = s => {
    s = String(s || '').trim().toUpperCase();
    if (s === 'FREESIZE' || s === 'FREE SIZE') return 'FS';
    if (s === 'OVERSIZE' || s === 'OVER SIZE') return 'OS';
    return s;
  };

  const extractFromStr = str => {
    if (!str) return [];
    const found = [];
    const add = s => {
      const v = cleanSize(s);
      if (!v) return;
      if (/^(TOT|TOTAL|ORDER|SKU|QTY|NAME|SP|DON|HANG|TIEN|SHIP|VND|VN|COD|HCM|HN)$/i.test(v)) return;
      if (!found.includes(v) && found.length < 4) found.push(v);
    };

    const findSizesInSegment = seg => {
      if (!seg) return;
      // 1. Size kèm cân nặng trong ngoặc: 2XL (75kg-85kg), S (40kg-48kg)
      const weightMatches = seg.matchAll(/(?:^|[^\p{L}\p{N}])([2-7]XL|XXXL|XXL|XL|XS|XXS|[SML])\s*\(\s*\d+\s*(?:kg|g|-|–)/giu);
      for (const m of weightMatches) add(m[1]);

      // 2. Từ khóa Size: Size: 2XL, Size S, Cỡ 39
      const kwMatches = seg.matchAll(/(?:size|cỡ|kích\s*(?:cỡ|thước))\s*[:\-\s]?\s*([2-7]XL|XXXL|XXL|XL|XS|XXS|[SML]|FREESIZE|FS|OS|3[5-9]|4[0-6]|2[8-9]|3[0-4])(?:$|[^\p{L}\p{N}])/giu);
      for (const m of kwMatches) add(m[1]);

      // 3. Multi-character size: 2XL..7XL, XXXL, XXL, XL, XS, XXS, FS, OS
      const multiMatches = seg.matchAll(/(?:^|[^\p{L}\p{N}])([2-7]XL|XXXL|XXL|XL|XS|XXS|FREESIZE|FS|OVERSIZE|OS)(?:$|[^\p{L}\p{N}])/giu);
      for (const m of multiMatches) add(m[1]);

      // 4. Single-char sau dấu phân cách: Đen, S | Trắng / M | Xanh - L
      const singleMatches = seg.matchAll(/[,/|–\-]\s*([SML])(?:$|[^\p{L}\p{N}])/giu);
      for (const m of singleMatches) add(m[1]);

      // 5. Size số giày dép/quần sau dấu phân cách trong SKU: Trắng, 39 | Jean, 31
      const numMatches = seg.matchAll(/[,/|–\-]\s*(3[5-9]|4[0-6]|2[8-9]|3[0-4])(?:$|[^\p{L}\p{N}])/giu);
      for (const m of numMatches) add(m[1]);
    };

    // ƯU TIÊN 1: Tìm size kèm khoảng cân nặng: '2XL (75kg-85kg)', 'S (40kg-48kg)', 'M (50-60kg)'
    const weightMatches = str.matchAll(/(?:^|[^\p{L}\p{N}])([2-7]XL|XXXL|XXL|XL|XS|XXS|[SML])\s*\(\s*\d+\s*(?:kg|g|-|–)/giu);
    for (const m of weightMatches) add(m[1]);
    if (found.length) return found;

    // ƯU TIÊN 2: Bóc tách từ cột/dòng SKU hoặc Phân loại hàng (TikTok Shop, Shopee, Lazada)
    // Ví dụ TikTok: 'SKU Thêu - Khoá Sắt, 2XL (75kg-85kg) Seller SKU'
    // Ví dụ Shopee: 'Phân loại hàng: Đen, XL' hoặc 'Phân loại: Trắng, M'
    const skuSectionRegex = /(?:sku|ph[aâ]n\s*lo[aạ]i(?:\s*h[aà]ng)?|variation|variant)\s*[:\-]?\s*([^:\n\r]{2,120}?)(?=(?:seller\s*sku|mã\s*sku|qty|sl|số\s*lượng|đơn\s*giá|price|tổng|$))/giu;
    let secMatch;
    while ((secMatch = skuSectionRegex.exec(str))) {
      findSizesInSegment(secMatch[1]);
    }
    if (found.length) return found;

    // ƯU TIÊN 3: Từ khoá Size / Cỡ / Kích thước rõ ràng: 'Size: 2XL', 'Size S', 'Cỡ 42'
    const kwMatches = str.matchAll(/(?:size|cỡ|kích\s*(?:cỡ|thước))\s*[:\-\s]?\s*([2-7]XL|XXXL|XXL|XL|XS|XXS|[SML]|FREESIZE|FS|OS|3[5-9]|4[0-6]|2[8-9]|3[0-4])(?:$|[^\p{L}\p{N}])/giu);
    for (const m of kwMatches) add(m[1]);
    if (found.length) return found;

    // ƯU TIÊN 4: Mã SKU gạch nối/gạch dưới: 'GILVT15-2XL', 'ATN_S', 'SP01-XL'
    const codeMatches = str.matchAll(/(?:^|[^\p{L}\p{N}])[a-zA-Z0-9]+[_\-]([2-7]XL|XXXL|XXL|XL|XS|XXS|[SML]|3[5-9]|4[0-6])(?:$|[^\p{L}\p{N}])/giu);
    for (const m of codeMatches) add(m[1]);
    if (found.length) return found;

    // ƯU TIÊN 5: Size nhiều ký tự độc lập (2XL, 3XL, XL, XXL... KHÔNG quét S, M, L hay số đơn lẻ để tránh nhầm)
    const multiMatches = str.matchAll(/(?:^|[^\p{L}\p{N}])([2-7]XL|XXXL|XXL|XL|XS|XXS|FREESIZE|FS|OVERSIZE|OS)(?:$|[^\p{L}\p{N}])/giu);
    for (const m of multiMatches) add(m[1]);
    if (found.length) return found;

    // ƯU TIÊN 6: Size đơn S, M, L đứng sau dấu phẩy hoặc gạch chéo: ', S', '/ M', '- L'
    const singleMatches = str.matchAll(/[,/|–\-]\s*([SML])(?:$|[^\p{L}\p{N}])/giu);
    for (const m of singleMatches) add(m[1]);

    return found;
  };

  // 1. Thử bóc tách trực tiếp từ cột SKU của bảng đơn hàng (chính xác 100%, không lẫn các cột khác)
  if (Array.isArray(items) && items.length) {
    try {
      const tbl = getTableCols(items);
      if (tbl && tbl.skuText) {
        const res = extractFromStr(tbl.skuText);
        if (res && res.length) return res.join(', ');
      }
    } catch (e) { }
  }

  // 2. Thử bóc tách từ danh sách item đã sắp xếp theo thứ tự dòng đọc (y giảm dần, x tăng dần)
  if (Array.isArray(items) && items.length) {
    try {
      const sorted = items.slice().sort((a, b) => {
        const yA = a.transform ? a.transform[5] : 0;
        const yB = b.transform ? b.transform[5] : 0;
        if (Math.abs(yA - yB) > 3) return yB - yA;
        const xA = a.transform ? a.transform[4] : 0;
        const xB = b.transform ? b.transform[4] : 0;
        return xA - xB;
      });
      const structuredStr = sorted.map(it => it.str || '').join(' ');
      const res = extractFromStr(structuredStr);
      if (res && res.length) return res.join(', ');
    } catch (e) { }
  }

  // 2. Fallback bóc tách từ toàn bộ text chuỗi
  const fallbackRes = extractFromStr(text);
  return fallbackRes ? fallbackRes.join(', ') : '';
}

function extractQuantityFromText(text, items) {
  if (!text && (!items || !items.length)) return 1;

  let structuredStr = '';
  if (Array.isArray(items) && items.length) {
    try {
      const sorted = items.slice().sort((a, b) => {
        const yA = a.transform ? a.transform[5] : (a.y || 0);
        const yB = b.transform ? b.transform[5] : (b.y || 0);
        if (Math.abs(yA - yB) > 3) return yB - yA;
        const xA = a.transform ? a.transform[4] : (a.x || 0);
        const xB = b.transform ? b.transform[4] : (b.x || 0);
        return xA - xB;
      });
      structuredStr = sorted.map(it => it.str || '').join(' ');
    } catch (e) { }
  }

  const searchTexts = [structuredStr, String(text || '')].filter(Boolean);

  // 1. ƯU TIÊN 1: Tìm dòng Qty Total / Total Qty / Tổng SL / Tổng số lượng ở chân bảng đơn hàng
  const totalQtyRegex = /(?:qty\s*total|total\s*qty|total\s*quantity|total\s*items?|t[oổ]ng\s*(?:s[oố]\s*l[uư][oợ]ng|sl|c[oộ]ng|s[oố]\s*m[oó]n)(?:\s*(?:s[aả]n\s*ph[aẩ]m|h[aà]ng|sp|m[oó]n))?)\s*[:\-]?\s*(\d{1,4})/iu;
  for (const str of searchTexts) {
    const m = str.match(totalQtyRegex);
    if (m && m[1]) {
      const val = parseInt(m[1], 10);
      if (val > 0 && val < 1000) return val;
    }
  }

  // 2. ƯU TIÊN 2: Bóc tách từ cột Qty của bảng đơn hàng nếu có
  if (Array.isArray(items) && items.length) {
    try {
      const tbl = getTableCols(items);
      if (tbl && tbl.qtyText) {
        const nums = tbl.qtyText.match(/\b\d+\b/g);
        if (nums && nums.length) {
          const sum = nums.reduce((acc, v) => acc + parseInt(v, 10), 0);
          if (sum > 0 && sum < 1000) return sum;
        }
      }
    } catch (e) { }
  }

  // 3. ƯU TIÊN 3: Dự phòng tìm nhãn Qty / SL đơn lẻ
  const singleQtyRegex = /\b(?:qty|quantity|sl\b|s[oố]\s*l[uư][oợ]ng)\s*[:\-]?\s*(\d{1,4})/iu;
  for (const str of searchTexts) {
    const m = str.match(singleQtyRegex);
    if (m && m[1]) {
      const val = parseInt(m[1], 10);
      if (val > 0 && val < 1000) return val;
    }
  }

  return 1;
}

let metadataScanned = false;
let isSorted = false;
let orderGroupsCount = 0;
let carrierGroupsCount = 0;

function getSizeRank(sizeStr) {
  if (!sizeStr) return 999;
  const first = String(sizeStr).split(/[,/|–\-]/)[0].trim().toUpperCase();
  const map = {
    'XXS': 1,
    'XS': 2,
    'S': 3,
    'M': 4,
    'L': 5,
    'XL': 6,
    '2XL': 7,
    'XXL': 7,
    '3XL': 8,
    'XXXL': 8,
    '4XL': 9,
    '5XL': 10,
    '6XL': 11,
    '7XL': 12,
    'FS': 50,
    'FREESIZE': 50,
    'FREE SIZE': 50,
    'OS': 51,
    'OVERSIZE': 51,
    'OVER SIZE': 51
  };
  if (map[first]) return map[first];
  const num = parseInt(first, 10);
  if (!isNaN(num) && num >= 15 && num <= 60) {
    return 100 + num; // Size số quần/giày: 28 -> 128, 29 -> 129
  }
  return 500;
}

function extractProductFromText(text, items) {
  if (!text && (!items || !items.length)) return '';

  const cleanProd = s => {
    if (!s) return '';
    return String(s)
      .replace(/[\r\n\t]+/g, ' ')
      .replace(/^[\s\d\-.,#:|]+/g, '')
      .replace(/\s+/g, ' ')
      .trim();
  };

  const isInvalidProd = p => {
    if (!p || p.length < 3) return true;
    return /^(product\s*name|tên\s*sản\s*phẩm|tên\s*hàng|seller\s*sku|sku|qty|sl|số\s*lượng|phân\s*loại|biến\s*thể|order\s*id|mã\s*đơn|tracking|spx|ghn|ghtk|j&t|shopee|tiktok|lazada|seller)$/i.test(p);
  };

  // Ưu tiên 1: Lấy từ cột Product Name của bảng (chống bị trộn chữ giữa các cột)
  if (Array.isArray(items) && items.length) {
    try {
      const tbl = getTableCols(items);
      if (tbl && tbl.productName) {
        const p = cleanProd(tbl.productName);
        if (!isInvalidProd(p)) return p;
      }
    } catch (e) { }
  }

  const extractFromStr = str => {
    if (!str) return '';

    // 1. Nhãn từ khóa rõ ràng: 'Tên sản phẩm: Áo polo...', 'Product Name: ...'
    const explicitRe = /(?:product\s*name|t[êe]n\s*(?:s[aả]n\s*ph[aẩ]m|h[aà]ng(?:\s*h[oó]a)?|sp)|m[oô]\s*t[aả]\s*h[aà]ng\s*h[oó]a)\s*[:\-]?\s*([^:\n\r]{3,150}?)(?=\s+(?:seller\s+)?sku\b|\s+m[ãa]\s*(?:sku|sp|s[aả]n\s*ph[aẩ]m)|\s+qty\b|\s+sl\b|\s+s[oố]\s*l[uư][oợ]ng|\s+ph[aâ]n\s*lo[aạ]i|\s+bi[eế]n\s*th[eể]|\s+variation|\s+variant|\s+order\s*id|\s+đơn\s*giá|\s+price|[\r\n]|$)/iu;
    const em = str.match(explicitRe);
    if (em) {
      const p = cleanProd(em[1]);
      if (!isInvalidProd(p)) return p;
    }

    // 2. Định dạng bảng đơn hàng TikTok Shop / Shopee / Lazada
    const tblMatch = str.match(/(?:product\s*name|t[êe]n\s*s[aả]n\s*ph[aẩ]m|t[êe]n\s*h[aà]ng)\s+(?:seller\s+sku|sku|ph[aâ]n\s*lo[aạ]i|qty|sl)[\s\S]*?(?:^|\n|\s)(\d{1,2}\s+)?(.{4,150}?)(?=\s+(?:seller\s+)?sku\b|\s+qty\b|\s+sl\b|\s+ph[aâ]n\s*lo[aạ]i|$)/iu);
    if (tblMatch && tblMatch[2]) {
      const p = cleanProd(tblMatch[2]);
      if (!isInvalidProd(p)) return p;
    }

    // 3. Quét quanh từ khóa Qty / SL
    const qIdx = str.search(/\bqty\b|\bsố\s*lượng\b|\bsl\s*:\s*\d+/i);
    if (qIdx !== -1) {
      let seg = str.slice(qIdx);
      const stopM = seg.match(/qty\s*total|order\s*id|nickname|in\s+transit|ph[aâ]n\s*lo[aạ]i/i);
      if (stopM) seg = seg.slice(0, stopM.index);
      seg = seg
        .replace(/^qty\b/i, ' ')
        .replace(/\b(sku|seller|total|sl)\b/gi, ' ')
        .replace(/\s+/g, ' ')
        .trim();
      const parts = seg.split(' ').filter(Boolean);
      while (parts.length > 1 && /^\d+$/.test(parts[parts.length - 1])) parts.pop();
      const p = cleanProd(parts.join(' '));
      if (!isInvalidProd(p) && p.length >= 6) return p;
    }

    // 4. Quét SKU cha (Parent SKU): ví dụ SKU: POLO01-XL -> POLO01
    const skuMatch = str.match(/(?:seller\s*sku|sku|m[ãa]\s*sku)\s*[:\-]?\s*([a-zA-Z0-9_\-]+)/i);
    if (skuMatch && skuMatch[1]) {
      const parentSku = skuMatch[1].replace(/[_\-]([2-7]XL|XXXL|XXL|XL|XS|XXS|[SML]|\d{2})$/i, '').trim();
      if (!isInvalidProd(parentSku) && parentSku.length >= 3) return parentSku;
    }

    return '';
  };

  if (Array.isArray(items) && items.length) {
    try {
      const sorted = items.slice().sort((a, b) => {
        const yA = a.transform ? a.transform[5] : 0;
        const yB = b.transform ? b.transform[5] : 0;
        if (Math.abs(yA - yB) > 3) return yB - yA;
        const xA = a.transform ? a.transform[4] : 0;
        const xB = b.transform ? b.transform[4] : 0;
        return xA - xB;
      });
      const structuredStr = sorted.map(it => it.str || '').join(' ');
      const res = extractFromStr(structuredStr);
      if (res) return res;
    } catch (e) { }
  }

  return extractFromStr(text);
}

function extractSkuFromText(text, items) {
  if (!text && (!items || !items.length)) return '';

  const cleanSku = s => {
    if (!s) return '';
    return String(s)
      .replace(/[\r\n\t]+/g, ' ')
      .replace(/^[\s\-.,#:|]+/g, '')
      .replace(/\s+/g, ' ')
      .trim();
  };

  const isInvalidSku = s => {
    if (!s || s.length < 2) return true;
    return /^(qty|sl|số\s*lượng|đơn\s*giá|price|tổng|total|order\s*id|mã\s*đơn|tracking|spx|ghn|ghtk|j&t|shopee|tiktok|lazada|seller|seller\s*sku|mã\s*sku|sku)$/i.test(s);
  };

  // Ưu tiên 1: Lấy từ cột SKU (Phân loại) hoặc Seller SKU của bảng
  if (Array.isArray(items) && items.length) {
    try {
      const tbl = getTableCols(items);
      if (tbl) {
        if (tbl.skuText) {
          const v = cleanSku(tbl.skuText);
          if (!isInvalidSku(v)) return v;
        }
        if (tbl.sellerSkuText) {
          const v = cleanSku(tbl.sellerSkuText);
          if (!isInvalidSku(v)) return v;
        }
      }
    } catch (e) { }
  }

  const extractFromStr = str => {
    if (!str) return '';

    // 1. Quét Seller SKU / Mã SKU trước (ví dụ: 'Seller SKU: AK-KHOASAT-S')
    const sellerSkuRe = /(?:seller\s*sku|m[ãa]\s*(?:seller\s*)?sku)\s*[:\-]?\s*([^:\n\r]{2,100}?)(?=\s+(?:qty\b|sl\b|số\s*lượng|đơn\s*giá|price|tổng|total|order\s*id)|[\r\n]|$)/iu;
    const sm = str.match(sellerSkuRe);
    if (sm) {
      const v = cleanSku(sm[1]);
      if (!isInvalidSku(v)) return v;
    }

    // 2. Quét Phân loại hàng / Biến thể / Variation (ví dụ: 'Phân loại hàng: Gió khoá sắt, S')
    const varRe = /(?:ph[aâ]n\s*lo[aạ]i(?:\s*h[aà]ng)?|bi[eế]n\s*th[eể]|variation|variant)\s*[:\-]?\s*([^:\n\r]{2,100}?)(?=\s+(?:seller\s*sku|m[ãa]\s*sku|qty\b|sl\b|số\s*lượng|đơn\s*giá|price|tổng|total|order\s*id)|[\r\n]|$)/iu;
    const vm = str.match(varRe);
    if (vm) {
      const v = cleanSku(vm[1]);
      if (!isInvalidSku(v)) return v;
    }

    // 3. Quét SKU chung
    const skuRe = /\bsku\s*[:\-]?\s*([^:\n\r]{2,100}?)(?=\s+(?:qty\b|sl\b|số\s*lượng|đơn\s*giá|price|tổng|total|order\s*id)|[\r\n]|$)/iu;
    const m = str.match(skuRe);
    if (m) {
      const v = cleanSku(m[1]);
      if (!isInvalidSku(v)) return v;
    }

    return '';
  };

  if (Array.isArray(items) && items.length) {
    try {
      const sorted = items.slice().sort((a, b) => {
        const yA = a.transform ? a.transform[5] : 0;
        const yB = b.transform ? b.transform[5] : 0;
        if (Math.abs(yA - yB) > 3) return yB - yA;
        const xA = a.transform ? a.transform[4] : 0;
        const xB = b.transform ? b.transform[4] : 0;
        return xA - xB;
      });
      const structuredStr = sorted.map(it => it.str || '').join(' ');
      const res = extractFromStr(structuredStr);
      if (res) return res;
    } catch (e) { }
  }

  return extractFromStr(text);
}

function cleanBaseSku(skuText, sizeText) {
  if (!skuText) return '';
  let s = String(skuText).trim();
  // Bỏ phần cân nặng trong ngoặc ví dụ: (75kg-85kg)
  s = s.replace(/\s*\(\s*\d+\s*(?:kg|g|-|–)[^)]*\)/gi, '').trim();
  // Bỏ chính xác size nếu được truyền vào (tránh so sánh lệch size)
  if (sizeText) {
    const escaped = String(sizeText).trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    if (escaped) {
      s = s.replace(new RegExp('(?:^|[,/|–\\-_:\\s]+)' + escaped + '(?:$|[,/|–\\-_:\\s]+)', 'giu'), ' ').trim();
    }
  }
  // Bỏ phần size có từ khóa 'size: S' hoặc 'cỡ 39'
  s = s.replace(/(?:^|[^\p{L}\p{N}])(?:size|cỡ|kích\s*cỡ)\s*[:\-\s]*([2-7]XL|XXXL|XXL|XL|XS|XXS|[SML]|FREESIZE|FS|OS|\d{2})(?:$|[^\p{L}\p{N}])/giu, ' ').trim();
  // Bỏ phần size đứng sau dấu phân cách ở cuối chuỗi: ', S' | '- M' | '/ 2XL' | '_XL'
  s = s.replace(/[,/|–\-_]\s*([2-7]XL|XXXL|XXL|XL|XS|XXS|[SML]|FREESIZE|FS|OS|\d{2})\s*$/giu, '').trim();
  // Bỏ từ khoá size/cỡ thừa ở cuối chuỗi
  s = s.replace(/(?:^|[^\p{L}\p{N}])(?:size|cỡ|kích\s*cỡ)\s*$/giu, '').trim();
  // Bỏ ký tự phân cách thừa ở đầu cuối
  s = s.replace(/^[,/|–\-_:\s]+|[,/|–\-_:\s]+$/g, '').trim();
  return s;
}

function groupPagesIntoOrders(pageList) {
  const groups = [];
  let currentGroup = null;

  for (const p of pageList) {
    if (currentGroup && p.orderId && currentGroup.orderId === p.orderId) {
      currentGroup.pages.push(p);
    } else {
      currentGroup = {
        orderId: p.orderId,
        carrier: p.carrier || '',
        productName: p.productName || '',
        skuText: p.skuText || '',
        sizeText: p.sizeText || '',
        sizeRank: getSizeRank(p.sizeText),
        originalIndex: p.originalIndex,
        pages: [p]
      };
      groups.push(currentGroup);
    }
  }

  for (const g of groups) {
    if (!g.carrier) {
      const foundC = g.pages.find(pg => pg.carrier);
      if (foundC) g.carrier = foundC.carrier;
    }
    if (!g.productName) {
      const foundP = g.pages.find(pg => pg.productName);
      if (foundP) g.productName = foundP.productName;
    }
    if (!g.skuText) {
      const foundSku = g.pages.find(pg => pg.skuText);
      if (foundSku) g.skuText = foundSku.skuText;
    }
    if (!g.sizeText) {
      const foundS = g.pages.find(pg => pg.sizeText);
      if (foundS) {
        g.sizeText = foundS.sizeText;
        g.sizeRank = getSizeRank(foundS.sizeText);
      }
    }
  }

  return groups;
}

function sortOrderGroups(groups) {
  groups.sort((a, b) => {
    // 1. Nhóm theo Đơn vị vận chuyển (Carrier: J&T, GHN, SPX...) nếu có lẫn lộn nhiều hãng
    const cA = (a.carrier || '').toLowerCase().trim();
    const cB = (b.carrier || '').toLowerCase().trim();
    if (cA && !cB) return -1;
    if (!cA && cB) return 1;
    if (cA && cB && cA !== cB) {
      return cA.localeCompare(cB, 'vi', { sensitivity: 'base' });
    }

    // 2. Nhóm theo Tên sản phẩm
    const pA = (a.productName || '').toLowerCase().trim();
    const pB = (b.productName || '').toLowerCase().trim();
    if (pA && !pB) return -1;
    if (!pA && pB) return 1;
    if (pA && pB && pA !== pB) {
      return pA.localeCompare(pB, 'vi', { sensitivity: 'base' });
    }

    // 3. Nhóm theo SKU cơ sở (Base SKU: ví dụ gió khoá sắt vs gió khoá thường)
    const baseA = cleanBaseSku(a.skuText, a.sizeText).toLowerCase();
    const baseB = cleanBaseSku(b.skuText, b.sizeText).toLowerCase();
    if (baseA && !baseB) return -1;
    if (!baseA && baseB) return 1;
    if (baseA && baseB && baseA !== baseB) {
      return baseA.localeCompare(baseB, 'vi', { sensitivity: 'base' });
    }

    // 4. Thứ tự Size từ nhỏ tới lớn (XS -> S -> M -> L -> XL -> 2XL...)
    if (a.sizeRank !== b.sizeRank) {
      return a.sizeRank - b.sizeRank;
    }

    // 5. Nếu cùng size, so sánh toàn bộ chuỗi SKU đầy đủ để các đơn cùng SKU đứng liền nhau
    const sA = (a.skuText || '').toLowerCase().trim();
    const sB = (b.skuText || '').toLowerCase().trim();
    if (sA && !sB) return -1;
    if (!sA && sB) return 1;
    if (sA && sB && sA !== sB) {
      return sA.localeCompare(sB, 'vi', { sensitivity: 'base' });
    }

    // 6. Thứ tự gốc ban đầu
    return a.originalIndex - b.originalIndex;
  });

  const sortedPages = [];
  for (const g of groups) {
    for (const p of g.pages) {
      sortedPages.push(p);
    }
  }
  return sortedPages;
}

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
        const tbl = getTableCols(tc.items);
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

  const container = $('#pages');
  for (const p of pages) {
    container.append(p.el);
  }

  updateSortButtonUI();

  if (notifyUser) {
    const vcMsg = distinctCarriers > 1 ? ('theo ' + distinctCarriers + ' hãng vận chuyển và ') : '';
    toast('Đã gom nhóm ' + pages.length + ' tem ' + vcMsg + 'thành ' + distinctGroups + ' nhóm SP & SKU!');
  }
}

function resetPagesToOriginalOrder() {
  if (!pages.length) return;
  pages.sort((a, b) => a.originalIndex - b.originalIndex);
  isSorted = false;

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
async function loadCfg() {
  try {
    const o = await chrome.storage.local.get({ wmConfig: null });
    if (o.wmConfig && typeof o.wmConfig === 'object') {
      cfg = Object.assign(defaultCfg(), o.wmConfig);
      // Cập nhật một lần cỡ mặc định cũ theo yêu cầu tăng chữ tên shop.
      if (!o.wmConfig.sideShopFontVersion && o.wmConfig.sideShopFontSize === 12) {
        cfg.sideShopFontSize = 18;
        cfg.sideShopFontVersion = 2;
        saveCfg();
      }
      // Mặc định tự động gom nhóm SP & SKU khi mở file cho tất cả người dùng
      if (!o.wmConfig.autoSortMigrated) {
        cfg.autoSort = true;
        cfg.autoSortMigrated = true;
        saveCfg();
      }
      if (o.wmConfig.sizeBadge && typeof o.wmConfig.sizeBadge === 'object') {
        cfg.sizeBadge = Object.assign(defaultCfg().sizeBadge, o.wmConfig.sizeBadge);
      } else {
        cfg.sizeBadge = defaultCfg().sizeBadge;
      }
      if (o.wmConfig.qtyBadge && typeof o.wmConfig.qtyBadge === 'object') {
        cfg.qtyBadge = Object.assign(defaultCfg().qtyBadge, o.wmConfig.qtyBadge);
      } else {
        cfg.qtyBadge = defaultCfg().qtyBadge;
      }
    } else {
      cfg = defaultCfg();
    }
  } catch (e) { /* ignore */ }
}

function saveCfg() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    try { chrome.storage.local.set({ wmConfig: cfg }); } catch (e) { /* ignore */ }
  }, 250);
}

window.addEventListener('pagehide', () => {
  clearTimeout(saveTimer);
  try { chrome.storage.local.set({ wmConfig: cfg }); } catch (e) { /* ignore */ }
});

function exportConfig() {
  try {
    const now = new Date();
    const stamp = String(now.getFullYear()) +
      String(now.getMonth() + 1).padStart(2, '0') +
      String(now.getDate()).padStart(2, '0');
    const data = {
      version: 1,
      app: 'watermark-in-don-hang',
      exportedAt: now.toISOString(),
      wmConfig: cfg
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
      await chrome.storage.local.set({ wmConfig: cfg });
      renderSidebar();
      if (layoutChanged && pdfDoc) await renderAllPages();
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
    const resp = await chrome.runtime.sendMessage({ type: 'PW_FETCH_PDF', url });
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
    const rows = PWCompactLayout.productRows(tc.items, table).map(row =>
      PWCompactLayout.describeRow(row, extractSizeFromText(row.skuText, null) || '—'));
    const text = tc.items.map(it => it.str || '').join(' ');
    const order = text.match(/order\s*id\s*[:#]?\s*(\d{8,25})/i);
    p.orderId = order ? order[1] : '';
    p.customerMessage = PWCompactLayout.customerMessage(tc.items);
    p.compactProducts = rows;
    if (rows.length) p.qty = rows.reduce((sum, row) => sum + row.qty, 0);
    if (rows.length) { p.sizeText = rows[0].size; p.productName = rows[0].product; }
    const viewport = page.getViewport({ scale: p.scale });
    const ownPlan = PWCompactLayout.plan(tc.items, viewport, table, { ...p, productRows: rows });
    p.compactSource = { items: tc.items, viewport, table };
    p.hasShippingLayout = !!ownPlan;
    const combinedMessage = [...new Set([previous && previous.customerMessage, p.customerMessage].filter(Boolean))].join(' · ');
    const mergedPlan = previous && PWCompactLayout.plan(previous.compactSource.items,
      previous.compactSource.viewport, previous.compactSource.table,
      { ...previous, productRows: [...previous.compactProducts, ...rows], customerMessage: combinedMessage });
    // Chỉ gom trang tiếp liền kề có cùng Order ID, bảng đọc đủ và không có khối vận chuyển.
    if (!ownPlan && mergedPlan && previous && p.orderId && p.orderId === previous.orderId && (rows.length || p.customerMessage) &&
      !/người\s*nhận|recipient/i.test(text) && previous.compactProducts.length + rows.length <= 2) {
      previous.compactProducts.push(...rows);
      previous.qty = previous.compactProducts.reduce((sum, row) => sum + row.qty, 0);
      previous.customerMessage = combinedMessage;
      mergedPageTargets.set(p.originalIndex, previous.originalIndex);
      p.el.remove();
      p.base.width = 0; p.base.height = 0; p.ovl.width = 0; p.ovl.height = 0;
    } else {
      previous = ownPlan ? p : null;
    }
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
  const width = Math.min(W - padding * 2, W * clamp(Number(options.width) || 94, 10, 95) / 100);
  const center = clamp(W * options.x / 100, padding + width / 2, W - padding - width / 2);
  const available = Math.max(0, bottom - top);
  const measure = size => {
    ctx.font = `${bold ? 'bold ' : ''}${size}px Arial`;
    const lines = wrapText(ctx, text, width);
    return { lines, height: lines.length * size * 1.15, size };
  };
  let result = measure(requestedSize * scale);
  if (result.height > available) {
    let low = 0, high = result.size;
    for (let i = 0; i < 24; i++) {
      const mid = (low + high) / 2;
      const candidate = measure(mid);
      if (candidate.height <= available) low = mid;
      else high = mid;
    }
    result = measure(low);
  }
  const align = ['left', 'center', 'right'].includes(options.align) ? options.align : 'center';
  return { ...result, width, align, x: center + (align === 'left' ? -width / 2 : align === 'right' ? width / 2 : 0),
    y: top + Math.max(0, available - result.height) * clamp(options.y, 0, 100) / 100 };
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
      bold: cfg.footerMessageBold !== false, align: cfg.footerMessageAlign,
      width: cfg.footerMessageWidth, x: cfg.footerMessageX === undefined ? 50 : cfg.footerMessageX,
      y: cfg.footerMessageY === undefined ? 100 : cfg.footerMessageY });
    ctx.font = `${cfg.footerMessageBold !== false ? 'bold ' : ''}${layout.size}px Arial`;
    ctx.textAlign = layout.align;
    ctx.textBaseline = 'top';
    layout.lines.forEach((line, i) => ctx.fillText(line, layout.x, layout.y + i * layout.size * 1.15));
  }
  ctx.restore();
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
}

function drawSideShopNames(ctx, p) {
  if (!cfg.compactLayout || !p.compactPlan) return;
  PWCompactLayout.drawSideNames(ctx, p.compactPlan, {
    enabled: cfg.sideShopEnabled !== false, fontSize: clamp(Number(cfg.sideShopFontSize) || 18, 6, 32),
    bold: cfg.sideShopBold !== false, scale: p.scale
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
  ++progressiveRenderId;
  const container = $('#pages');
  container.innerHTML = '';
  pages = [];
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

  await prepareCompactOrders();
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
  const immediateCount = Math.min(3, total);
  for (let i = 0; i < immediateCount; i++) {
    await renderSinglePage(pages[i]);
  }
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

// ---------- sidebar ----------
function fontOptions(selected) {
  return FONT_LIST.map(f => '<option value="' + f + '"' + (f === selected ? ' selected' : '') + '>' + f + '</option>').join('');
}

function renderSizeBadgeCard() {
  const container = $('#sizeBadgeBox');
  if (!container) return;
  container.innerHTML = '';

  const sb = cfg.sizeBadge || (cfg.sizeBadge = defaultCfg().sizeBadge);
  const card = document.createElement('div');
  card.className = 'card size-card';
  card.id = 'sizeBadgeCard';

  const head = document.createElement('div');
  head.className = 'card-head';
  const badge = document.createElement('span');
  badge.className = 'badge size';
  badge.textContent = 'SIZE';
  const headTitle = document.createElement('span');
  headTitle.style.fontWeight = '600';
  headTitle.style.fontSize = '12.5px';
  headTitle.textContent = 'Hiện Size sản phẩm';
  head.append(badge, headTitle);
  card.append(head);

  const switchRow = document.createElement('label');
  switchRow.className = 'wm-switch';
  switchRow.style.fontSize = '12px';
  switchRow.style.cursor = 'pointer';
  const cb = document.createElement('input');
  cb.type = 'checkbox';
  cb.checked = !!sb.enabled;
  switchRow.append(cb, document.createTextNode(' Bật hiển thị Size tự động'));
  card.append(switchRow);

  const opts = document.createElement('div');
  opts.className = 'size-opts' + (sb.enabled ? '' : ' hidden');

  // Font size slider & number
  const rowFs = document.createElement('div');
  rowFs.className = 'row';
  const fsFld = sliderFld('Cỡ chữ', 10, 120, sb.fontSize || 26, 'px', v => {
    sb.fontSize = v;
    saveCfg();
    scheduleRedraw();
  });
  rowFs.append(fsFld);

  const lblBold = document.createElement('label');
  const cbBold = document.createElement('input');
  cbBold.type = 'checkbox';
  cbBold.checked = !!sb.bold;
  cbBold.addEventListener('change', () => {
    sb.bold = cbBold.checked;
    saveCfg();
    scheduleRedraw();
  });
  lblBold.append(cbBold, document.createTextNode(' Đậm'));
  rowFs.append(lblBold);
  opts.append(rowFs);

  // Background toggle & color
  const rowBg = document.createElement('div');
  rowBg.className = 'row row-bg';
  const lblBg = document.createElement('label');
  const cbBg = document.createElement('input');
  cbBg.type = 'checkbox';
  cbBg.checked = !!sb.bgEnabled;
  lblBg.append(cbBg, document.createTextNode(' Nền hộp (Background)'));

  const bgWrap = document.createElement('div');
  bgWrap.className = 'bg-color-wrap' + (sb.bgEnabled ? '' : ' hidden');
  const lblBgColor = document.createElement('span');
  lblBgColor.className = 'lbl-sm';
  lblBgColor.textContent = 'Màu nền:';
  const inBgColor = document.createElement('input');
  inBgColor.type = 'color';
  inBgColor.value = sb.bgColor || '#ffffff';
  inBgColor.title = 'Chọn màu nền';
  bgWrap.append(lblBgColor, inBgColor);

  cbBg.addEventListener('change', () => {
    sb.bgEnabled = cbBg.checked;
    bgWrap.classList.toggle('hidden', !cbBg.checked);
    saveCfg();
    scheduleRedraw();
  });

  inBgColor.addEventListener('input', () => {
    sb.bgColor = inBgColor.value;
    saveCfg();
    scheduleRedraw();
  });

  rowBg.append(lblBg, bgWrap);
  opts.append(rowBg);

  // X % and Y % inputs
  const rowPos = document.createElement('div');
  rowPos.className = 'row';
  const lx = document.createElement('label');
  lx.append(document.createTextNode('X % '));
  const inX = num(sb.x, 0, 100, 0.5);
  inX.className = 'f-sb-x';
  inX.addEventListener('change', () => {
    sb.x = clampPct(+inX.value);
    buildHandles();
    saveCfg();
    scheduleRedraw();
  });
  lx.append(inX);

  const ly = document.createElement('label');
  ly.append(document.createTextNode('Y % '));
  const inY = num(sb.y, 0, 100, 0.5);
  inY.className = 'f-sb-y';
  inY.addEventListener('change', () => {
    sb.y = clampPct(+inY.value);
    buildHandles();
    saveCfg();
    scheduleRedraw();
  });
  ly.append(inY);
  rowPos.append(lx, ly);
  opts.append(rowPos);

  cb.addEventListener('change', () => {
    sb.enabled = cb.checked;
    opts.classList.toggle('hidden', !cb.checked);
    saveCfg();
    buildHandles();
    scheduleRedraw();
  });

  card.append(opts);
  container.append(card);
}

function renderQtyBadgeCard() {
  const container = $('#qtyBadgeBox');
  if (!container) return;
  container.innerHTML = '';

  const qb = cfg.qtyBadge || (cfg.qtyBadge = defaultCfg().qtyBadge);
  const card = document.createElement('div');
  card.className = 'card qty-card';
  card.id = 'qtyBadgeCard';

  const head = document.createElement('div');
  head.className = 'card-head';
  const badge = document.createElement('span');
  badge.className = 'badge qty';
  badge.textContent = 'QTY';
  const headTitle = document.createElement('span');
  headTitle.style.fontWeight = '600';
  headTitle.style.fontSize = '12.5px';
  headTitle.textContent = 'Số lượng lớn (2, 3…)';
  head.append(badge, headTitle);
  card.append(head);

  const positionHint = document.createElement('p');
  positionHint.className = 'sb-hint';
  positionHint.textContent = 'Chỉnh con số lớn đặt riêng trên phiếu. X/Y tính theo toàn bộ phiếu; cũng có thể kéo điểm số lượng trên bản xem trước.';
  card.append(positionHint);

  const switchRow = document.createElement('label');
  switchRow.className = 'wm-switch';
  switchRow.style.fontSize = '12px';
  switchRow.style.cursor = 'pointer';
  const cb = document.createElement('input');
  cb.type = 'checkbox';
  cb.checked = !!qb.enabled;
  switchRow.append(cb, document.createTextNode(' Bật hiển thị Số lượng tự động (> 1)'));
  card.append(switchRow);

  const opts = document.createElement('div');
  opts.className = 'qty-opts' + (qb.enabled ? '' : ' hidden');

  // Tiền tố (Prefix)
  const rowPrefix = document.createElement('div');
  rowPrefix.className = 'row';
  const lblPre = document.createElement('span');
  lblPre.className = 'lbl-sm';
  lblPre.style.fontSize = '12px';
  lblPre.textContent = 'Tiền tố:';
  const inPre = document.createElement('input');
  inPre.type = 'text';
  inPre.value = qb.prefix !== undefined ? qb.prefix : 'SL: ';
  inPre.placeholder = 'Ví dụ: SL: hoặc x';
  inPre.style.flex = '1';
  inPre.style.padding = '4px 8px';
  inPre.style.fontSize = '12px';
  inPre.addEventListener('input', () => {
    qb.prefix = inPre.value;
    saveCfg();
    scheduleRedraw();
  });
  rowPrefix.append(lblPre, inPre);
  opts.append(rowPrefix);

  // Cỡ chữ & Đậm
  const rowFs = document.createElement('div');
  rowFs.className = 'row';
  const fsFld = sliderFld('Cỡ số lớn', 10, 120, qb.fontSize || 28, 'px', v => {
    qb.fontSize = v;
    saveCfg();
    scheduleRedraw();
  });
  rowFs.append(fsFld);
  const fontInput = fsFld.querySelector('input[type="number"]');
  if (fontInput) { fontInput.id = 'qtyBadgeFontSize'; fontInput.setAttribute('aria-label', 'Cỡ chữ số lượng lớn'); }

  const lblBold = document.createElement('label');
  const cbBold = document.createElement('input');
  cbBold.type = 'checkbox';
  cbBold.checked = !!qb.bold;
  cbBold.addEventListener('change', () => {
    qb.bold = cbBold.checked;
    saveCfg();
    scheduleRedraw();
  });
  lblBold.append(cbBold, document.createTextNode(' Đậm'));
  rowFs.append(lblBold);
  opts.append(rowFs);

  // Màu chữ
  const rowColor = document.createElement('div');
  rowColor.className = 'row';
  const lblColor = document.createElement('span');
  lblColor.className = 'lbl-sm';
  lblColor.style.fontSize = '12px';
  lblColor.textContent = 'Màu chữ:';
  const inColor = document.createElement('input');
  inColor.type = 'color';
  inColor.value = qb.color || '#e11d48';
  inColor.title = 'Chọn màu chữ';
  inColor.addEventListener('input', () => {
    qb.color = inColor.value;
    saveCfg();
    scheduleRedraw();
  });
  rowColor.append(lblColor, inColor);
  opts.append(rowColor);

  // Nền hộp & Màu nền
  const rowBg = document.createElement('div');
  rowBg.className = 'row row-bg';
  const lblBg = document.createElement('label');
  const cbBg = document.createElement('input');
  cbBg.type = 'checkbox';
  cbBg.checked = !!qb.bgEnabled;
  lblBg.append(cbBg, document.createTextNode(' Nền hộp (Background)'));

  const bgWrap = document.createElement('div');
  bgWrap.className = 'bg-color-wrap' + (qb.bgEnabled ? '' : ' hidden');
  const lblBgColor = document.createElement('span');
  lblBgColor.className = 'lbl-sm';
  lblBgColor.textContent = 'Màu nền:';
  const inBgColor = document.createElement('input');
  inBgColor.type = 'color';
  inBgColor.value = qb.bgColor || '#ffffff';
  inBgColor.title = 'Chọn màu nền';
  bgWrap.append(lblBgColor, inBgColor);

  cbBg.addEventListener('change', () => {
    qb.bgEnabled = cbBg.checked;
    bgWrap.classList.toggle('hidden', !cbBg.checked);
    saveCfg();
    scheduleRedraw();
  });

  inBgColor.addEventListener('input', () => {
    qb.bgColor = inBgColor.value;
    saveCfg();
    scheduleRedraw();
  });

  rowBg.append(lblBg, bgWrap);
  opts.append(rowBg);

  // X % and Y % inputs
  const rowPos = document.createElement('div');
  rowPos.className = 'row';
  const lx = document.createElement('label');
  lx.append(document.createTextNode('X % '));
  const inX = num(qb.x, 0, 100, 0.5);
  inX.className = 'f-qb-x';
  inX.id = 'qtyBadgeX';
  inX.setAttribute('aria-label', 'Vị trí X số lượng lớn (%)');
  inX.addEventListener('change', () => {
    qb.x = clampPct(+inX.value);
    buildHandles();
    saveCfg();
    scheduleRedraw();
  });
  lx.append(inX);

  const ly = document.createElement('label');
  ly.append(document.createTextNode('Y % '));
  const inY = num(qb.y, 0, 100, 0.5);
  inY.className = 'f-qb-y';
  inY.id = 'qtyBadgeY';
  inY.setAttribute('aria-label', 'Vị trí Y số lượng lớn (%)');
  inY.addEventListener('change', () => {
    qb.y = clampPct(+inY.value);
    buildHandles();
    saveCfg();
    scheduleRedraw();
  });
  ly.append(inY);
  rowPos.append(lx, ly);
  opts.append(rowPos);

  const hint = document.createElement('p');
  hint.className = 'sb-hint';
  hint.style.color = '#e11d48';
  hint.style.fontSize = '11.5px';
  hint.style.margin = '4px 0 0 0';
  hint.textContent = '⚠️ Chỉ hiển thị nổi bật với đơn có số lượng > 1 (đơn 1 sản phẩm sẽ tự động ẩn).';
  opts.append(hint);

  // Thống kê số tem có số lượng > 1 trong file hiện tại
  if (pages && pages.length > 0) {
    const countMulti = pages.filter(p => p.qty > 1).length;
    const statusMsg = document.createElement('div');
    statusMsg.style.fontSize = '11.5px';
    statusMsg.style.marginTop = '4px';
    statusMsg.style.lineHeight = '1.4';
    if (countMulti > 0) {
      statusMsg.style.color = '#16a34a';
      statusMsg.style.fontWeight = '600';
      statusMsg.textContent = '✅ Phát hiện ' + countMulti + '/' + pages.length + ' tem có số lượng > 1 (đang hiển thị).';
    } else {
      statusMsg.style.color = '#64748b';
      statusMsg.textContent = 'ℹ️ File hiện tại: Cả ' + pages.length + ' tem đều có SL = 1 nên tự động ẩn.';
    }
    opts.append(statusMsg);
  }

  // Tùy chọn xem mẫu vị trí trên tem 1 (mặc định tắt)
  const rowSample = document.createElement('label');
  rowSample.style.display = 'flex';
  rowSample.style.alignItems = 'center';
  rowSample.style.gap = '6px';
  rowSample.style.fontSize = '11.5px';
  rowSample.style.cursor = 'pointer';
  rowSample.style.marginTop = '6px';
  rowSample.style.color = '#475569';
  const cbSample = document.createElement('input');
  cbSample.type = 'checkbox';
  cbSample.checked = !!qb.samplePreview;
  cbSample.addEventListener('change', () => {
    qb.samplePreview = cbSample.checked;
    buildHandles();
    scheduleRedraw();
  });
  rowSample.append(cbSample, document.createTextNode(' Hiện mẫu vị trí (SL: 2) trên tem 1 để kéo thả'));
  opts.append(rowSample);

  cb.addEventListener('change', () => {
    qb.enabled = cb.checked;
    opts.classList.toggle('hidden', !cb.checked);
    saveCfg();
    buildHandles();
    scheduleRedraw();
  });

  card.append(opts);
  container.append(card);
}

function renderSidebar() {
  $('#compactLayout').checked = cfg.compactLayout !== false;
  $('#newLayoutOptions').disabled = cfg.compactLayout === false;
  $('#sideShopEnabled').checked = cfg.sideShopEnabled !== false;
  $('#sideShopFontSize').value = cfg.sideShopFontSize || 18;
  $('#sideShopBold').checked = cfg.sideShopBold !== false;
  $('#footerMessageAlign').value = cfg.footerMessageAlign || 'center';
  $('#footerMessageX').value = cfg.footerMessageX === undefined ? 50 : cfg.footerMessageX;
  $('#footerMessageY').value = cfg.footerMessageY === undefined ? 100 : cfg.footerMessageY;
  $('#footerMessageWidth').value = cfg.footerMessageWidth || 94;
  $('#footerMessageEnabled').checked = cfg.footerMessageEnabled !== false;
  $('#footerMessageText').value = cfg.footerMessageText === undefined ? defaultCfg().footerMessageText : cfg.footerMessageText;
  $('#footerMessageFontSize').value = cfg.footerMessageFontSize || 16;
  $('#footerMessageBold').checked = cfg.footerMessageBold !== false;
  $('#footerNameEnabled').checked = cfg.footerNameEnabled !== false;
  if ($('#autoSortEnabled')) $('#autoSortEnabled').checked = !!cfg.autoSort;
  $('#wmEnabled').checked = !!cfg.enabled;
  $('#thermalMode').checked = !!cfg.thermal;
  renderSizeBadgeCard();
  renderQtyBadgeCard();
  const list = $('#layerList');
  list.innerHTML = '';

  if (!cfg.layers.length) {
    const d = document.createElement('div');
    d.className = 'empty-layers';
    d.innerHTML = 'Chưa có watermark nào.<br>Bấm <b>+ Thêm chữ</b> hoặc <b>+ Thêm logo</b> bên dưới.';
    list.append(d);
    return;
  }

  for (const layer of cfg.layers) {
    list.append(layer.type === 'text' ? buildTextCard(layer) : buildImageCard(layer));
  }
}

function cardHead(layer, label, img) {
  const head = document.createElement('div');
  head.className = 'card-head';
  const badge = document.createElement('span');
  badge.className = 'badge' + (img ? ' img' : '');
  badge.textContent = label;
  const spacer = document.createElement('div');
  spacer.className = 'spacer';
  const dup = document.createElement('button');
  dup.className = 'mini-btn';
  dup.textContent = 'Nhân bản';
  dup.onclick = () => {
    const copy = JSON.parse(JSON.stringify(layer));
    copy.id = uid();
    const idx = cfg.layers.findIndex(l => l.id === layer.id);
    cfg.layers.splice(idx + 1, 0, copy);
    saveCfg(); renderSidebar(); buildHandles(); drawOverlays();
  };
  const del = document.createElement('button');
  del.className = 'mini-btn del';
  del.textContent = 'Xóa';
  del.onclick = () => {
    cfg.layers = cfg.layers.filter(l => l.id !== layer.id);
    saveCfg(); renderSidebar(); buildHandles(); drawOverlays();
  };
  head.append(badge, spacer, dup, del);
  return head;
}

function fld(labelText, input, valueEl) {
  const l = document.createElement('label');
  l.className = 'fld';
  const s = document.createElement('span');
  s.className = 'lbl';
  s.textContent = labelText;
  l.append(s, input);
  if (valueEl) l.append(valueEl);
  return l;
}

function range(min, max, value) {
  const r = document.createElement('input');
  r.type = 'range';
  r.min = min; r.max = max; r.value = value;
  return r;
}

function num(value, min, max, step) {
  const n = document.createElement('input');
  n.type = 'number';
  n.value = value;
  if (min !== undefined) n.min = min;
  if (max !== undefined) n.max = max;
  if (step !== undefined) n.step = step;
  return n;
}

function sliderFld(labelText, min, max, value, unit, onUpdate, cls) {
  const l = document.createElement('label');
  l.className = 'fld fld-slider';
  const s = document.createElement('span');
  s.className = 'lbl';
  s.textContent = labelText;

  const r = range(min, max, value);
  if (cls) r.classList.add(cls);

  const wrap = document.createElement('div');
  wrap.className = 'slider-val-wrap';

  const n = num(value, min, max, 1);
  n.className = 'f-slider-num';

  const u = document.createElement('span');
  u.className = 'slider-unit';
  u.textContent = unit || '';

  wrap.append(n, u);
  l.append(s, r, wrap);

  r.addEventListener('input', () => {
    n.value = r.value;
    onUpdate(+r.value);
  });

  const handleNumChange = () => {
    let val = clamp(+n.value || 0, min, max);
    n.value = val;
    r.value = val;
    onUpdate(val);
  };

  n.addEventListener('input', () => {
    if (n.value === '' || n.value === '-') return;
    let val = clamp(+n.value || 0, min, max);
    r.value = val;
    onUpdate(val);
  });
  n.addEventListener('change', handleNumChange);

  return l;
}

function bindCommon(layer, card) {
  const bind = (sel, key, transform) => {
    const el = card.querySelector(sel);
    if (!el) return;
    const ev = el.type === 'range' || el.type === 'color' ? 'input' : 'change';
    el.addEventListener(ev, () => {
      let v = el.type === 'checkbox' ? el.checked : el.value;
      if (transform) v = transform(v);
      layer[key] = v;
      if (key === 'x' || key === 'y') {
        $$('.wm-handle[data-layer="' + layer.id + '"]').forEach(hh => {
          hh.style.left = layer.x + '%';
          hh.style.top = layer.y + '%';
        });
      }
      saveCfg();
      scheduleRedraw();
    });
  };
  bind('.f-opacity', 'opacity', v => +v);
  bind('.f-rotation', 'rotation', v => +v);
  bind('.f-x', 'x', v => clampPct(+v));
  bind('.f-y', 'y', v => clampPct(+v));
  bind('.f-repeat', 'repeat');
  bind('.f-tileX', 'tileX', v => +v);
  bind('.f-tileY', 'tileY', v => +v);
}

function buildTextCard(layer) {
  const card = document.createElement('div');
  card.className = 'card';
  card.dataset.layerCard = layer.id;
  card.append(cardHead(layer, 'Chữ', false));

  const ta = document.createElement('textarea');
  ta.className = 'f-text';
  ta.rows = 2;
  ta.value = layer.text || '';
  ta.placeholder = 'Nhập nội dung watermark...';
  ta.addEventListener('input', () => {
    layer.text = ta.value;
    const h = $('.wm-handle[data-layer="' + layer.id + '"]');
    if (h) h.title = ta.value || 'Chữ';
    saveCfg(); scheduleRedraw();
  });
  card.append(ta);

  const row1 = document.createElement('div');
  row1.className = 'row';
  const font = document.createElement('select');
  font.className = 'f-font';
  font.innerHTML = fontOptions(layer.fontFamily);
  font.addEventListener('change', () => { layer.fontFamily = font.value; saveCfg(); scheduleRedraw(); });
  const size = num(layer.fontSize, 6, 300, 1);
  size.style.maxWidth = '84px';
  size.addEventListener('change', () => { layer.fontSize = clamp(+size.value || 20, 6, 300); size.value = layer.fontSize; saveCfg(); scheduleRedraw(); });
  row1.append(font, size);
  card.append(row1);

  const row2 = document.createElement('div');
  row2.className = 'row';
  const color = document.createElement('input');
  color.type = 'color';
  color.className = 'f-color';
  color.value = layer.color || '#e11d48';
  color.style.flex = '0 0 40px';
  color.style.height = '30px';
  color.style.padding = '2px';
  color.style.border = '1px solid var(--border)';
  color.style.borderRadius = '6px';
  color.addEventListener('input', () => { layer.color = color.value; saveCfg(); scheduleRedraw(); });
  const lblBold = document.createElement('label');
  const cbBold = document.createElement('input');
  cbBold.type = 'checkbox';
  cbBold.className = 'f-bold';
  cbBold.checked = !!layer.bold;
  cbBold.addEventListener('change', () => { layer.bold = cbBold.checked; saveCfg(); scheduleRedraw(); });
  lblBold.append(cbBold, document.createTextNode(' Đậm'));
  const lblItalic = document.createElement('label');
  const cbItalic = document.createElement('input');
  cbItalic.type = 'checkbox';
  cbItalic.className = 'f-italic';
  cbItalic.checked = !!layer.italic;
  cbItalic.addEventListener('change', () => { layer.italic = cbItalic.checked; saveCfg(); scheduleRedraw(); });
  lblItalic.append(cbItalic, document.createTextNode(' Nghiêng'));
  row2.append(color, lblBold, lblItalic);
  card.append(row2);

  const rowAlign = document.createElement('div');
  rowAlign.className = 'row row-align';
  const lblAlign = document.createElement('span');
  lblAlign.className = 'lbl';
  lblAlign.textContent = 'Căn lề';

  const alignGrp = document.createElement('div');
  alignGrp.className = 'align-btn-group';

  const alignOptions = [
    { id: 'left', label: 'Trái', icon: '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"><line x1="3" y1="6" x2="21" y2="6"/><line x1="3" y1="12" x2="15" y2="12"/><line x1="3" y1="18" x2="19" y2="18"/></svg>' },
    { id: 'center', label: 'Giữa', icon: '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"><line x1="3" y1="6" x2="21" y2="6"/><line x1="6" y1="12" x2="18" y2="12"/><line x1="4" y1="18" x2="20" y2="18"/></svg>' },
    { id: 'right', label: 'Phải', icon: '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"><line x1="3" y1="6" x2="21" y2="6"/><line x1="9" y1="12" x2="21" y2="12"/><line x1="5" y1="18" x2="21" y2="18"/></svg>' }
  ];

  const currentAlign = layer.align || 'center';
  alignOptions.forEach(opt => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'btn-align' + (currentAlign === opt.id ? ' active' : '');
    btn.innerHTML = opt.icon + '<span>' + opt.label + '</span>';
    btn.title = 'Căn ' + opt.label.toLowerCase();
    btn.addEventListener('click', () => {
      alignGrp.querySelectorAll('.btn-align').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      layer.align = opt.id;
      saveCfg();
      scheduleRedraw();
    });
    alignGrp.append(btn);
  });

  rowAlign.append(lblAlign, alignGrp);
  card.append(rowAlign);

  const rowBg = document.createElement('div');
  rowBg.className = 'row row-bg';
  const lblBg = document.createElement('label');
  const cbBg = document.createElement('input');
  cbBg.type = 'checkbox';
  cbBg.className = 'f-bg-on';
  cbBg.checked = !!layer.bgEnabled;
  lblBg.append(cbBg, document.createTextNode(' Nền chữ (Background)'));

  const bgWrap = document.createElement('div');
  bgWrap.className = 'bg-color-wrap' + (layer.bgEnabled ? '' : ' hidden');
  const lblBgColor = document.createElement('span');
  lblBgColor.className = 'lbl-sm';
  lblBgColor.textContent = 'Màu nền:';
  const inBgColor = document.createElement('input');
  inBgColor.type = 'color';
  inBgColor.className = 'f-bg-color';
  inBgColor.value = layer.bgColor || '#ffffff';
  inBgColor.title = 'Chọn màu nền';
  bgWrap.append(lblBgColor, inBgColor);

  cbBg.addEventListener('change', () => {
    layer.bgEnabled = cbBg.checked;
    bgWrap.classList.toggle('hidden', !cbBg.checked);
    saveCfg();
    scheduleRedraw();
  });

  inBgColor.addEventListener('input', () => {
    layer.bgColor = inBgColor.value;
    saveCfg();
    scheduleRedraw();
  });

  rowBg.append(lblBg, bgWrap);
  card.append(rowBg);

  card.append(sliderFld('Độ mờ', 5, 100, layer.opacity, '%', v => {
    layer.opacity = v;
    saveCfg();
    scheduleRedraw();
  }, 'f-opacity'));

  card.append(sliderFld('Xoay', -180, 180, layer.rotation, '°', v => {
    layer.rotation = v;
    saveCfg();
    scheduleRedraw();
  }, 'f-rotation'));

  card.append(sliderFld('Rộng tối đa', 20, 100, layer.maxWidth || 92, '%', v => {
    layer.maxWidth = v;
    saveCfg();
    scheduleRedraw();
  }, 'f-max-width'));

  const rowPos = document.createElement('div');
  rowPos.className = 'row';
  const lx = document.createElement('label');
  lx.append(document.createTextNode('X % '));
  const inX = num(layer.x, 0, 100, 0.5);
  inX.className = 'f-x';
  lx.append(inX);
  const ly = document.createElement('label');
  ly.append(document.createTextNode('Y % '));
  const inY = num(layer.y, 0, 100, 0.5);
  inY.className = 'f-y';
  ly.append(inY);
  rowPos.append(lx, ly);
  card.append(rowPos);

  const rep = document.createElement('select');
  rep.className = 'f-repeat';
  rep.innerHTML = '<option value="none">Không lặp - 1 dấu</option><option value="tile">Lặp kín trang</option>';
  rep.value = layer.repeat || 'none';
  card.append(fld('Chế độ', rep));

  const rowTile = document.createElement('div');
  rowTile.className = 'row';
  const ltx = document.createElement('label');
  ltx.append(document.createTextNode('Cách X % '));
  const inTx = num(layer.tileX, 24, 100, 1);
  inTx.className = 'f-tileX';
  ltx.append(inTx);
  const lty = document.createElement('label');
  lty.append(document.createTextNode('Cách Y % '));
  const inTy = num(layer.tileY, 24, 100, 1);
  inTy.className = 'f-tileY';
  lty.append(inTy);
  rowTile.append(ltx, lty);
  card.append(rowTile);

  bindCommon(layer, card);
  return card;
}

function buildImageCard(layer) {
  const card = document.createElement('div');
  card.className = 'card';
  card.dataset.layerCard = layer.id;
  card.append(cardHead(layer, 'Logo', true));

  const wrap = document.createElement('div');
  wrap.className = 'thumb-wrap';
  const thumb = document.createElement('img');
  if (layer.dataUrl) thumb.src = layer.dataUrl;
  const btn = document.createElement('button');
  btn.className = 'tb-btn';
  btn.textContent = layer.dataUrl ? 'Đổi ảnh' : 'Chọn ảnh logo';
  btn.onclick = () => {
    currentImgLayerId = layer.id;
    $('#imgInput').value = '';
    $('#imgInput').click();
  };
  wrap.append(thumb, btn);
  card.append(wrap);

  card.append(sliderFld('Rộng', 2, 100, layer.width, '%', v => {
    layer.width = v;
    saveCfg();
    scheduleRedraw();
  }, 'f-width'));

  card.append(sliderFld('Độ mờ', 5, 100, layer.opacity, '%', v => {
    layer.opacity = v;
    saveCfg();
    scheduleRedraw();
  }, 'f-opacity'));

  card.append(sliderFld('Xoay', -180, 180, layer.rotation, '°', v => {
    layer.rotation = v;
    saveCfg();
    scheduleRedraw();
  }, 'f-rotation'));

  const rowPos = document.createElement('div');
  rowPos.className = 'row';
  const lx = document.createElement('label');
  lx.append(document.createTextNode('X % '));
  const inX = num(layer.x, 0, 100, 0.5);
  inX.className = 'f-x';
  lx.append(inX);
  const ly = document.createElement('label');
  ly.append(document.createTextNode('Y % '));
  const inY = num(layer.y, 0, 100, 0.5);
  inY.className = 'f-y';
  ly.append(inY);
  rowPos.append(lx, ly);
  card.append(rowPos);

  const rep = document.createElement('select');
  rep.className = 'f-repeat';
  rep.innerHTML = '<option value="none">Không lặp - 1 dấu</option><option value="tile">Lặp kín trang</option>';
  rep.value = layer.repeat || 'none';
  card.append(fld('Chế độ', rep));

  const rowTile = document.createElement('div');
  rowTile.className = 'row';
  const ltx = document.createElement('label');
  ltx.append(document.createTextNode('Cách X % '));
  const inTx = num(layer.tileX, 24, 100, 1);
  inTx.className = 'f-tileX';
  ltx.append(inTx);
  const lty = document.createElement('label');
  lty.append(document.createTextNode('Cách Y % '));
  const inTy = num(layer.tileY, 24, 100, 1);
  inTy.className = 'f-tileY';
  lty.append(inTy);
  rowTile.append(ltx, lty);
  card.append(rowTile);

  bindCommon(layer, card);
  return card;
}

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
  // Nút in toàn bộ có thể truyền MouseEvent: chỉ nhận danh sách trang tường minh.
  const printPages = Array.isArray(selectedPages) ? selectedPages : pages;
  if (!printPages.length) { toast('Chưa có file PDF để in.'); return; }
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
  if (!pages.length) { toast('Chưa có file PDF để tải.'); return; }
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
  for (const [id, event, read] of [
    ['sideShopEnabled', 'change', el => el.checked],
    ['sideShopFontSize', 'input', el => clamp(Number(el.value) || 18, 6, 32)],
    ['sideShopBold', 'change', el => el.checked],
    ['footerMessageAlign', 'change', el => el.value],
    ['footerMessageX', 'input', el => clamp(Number(el.value) || 0, 0, 100)],
    ['footerMessageY', 'input', el => clamp(Number(el.value) || 0, 0, 100)],
    ['footerMessageWidth', 'input', el => clamp(Number(el.value) || 94, 10, 95)],
    ['footerMessageEnabled', 'change', el => el.checked],
    ['footerMessageText', 'input', el => el.value],
    ['footerMessageFontSize', 'change', el => clamp(Number(el.value) || 16, 8, 40)],
    ['footerMessageBold', 'change', el => el.checked]
  ]) {
    $('#' + id).addEventListener(event, e => {
      cfg[id] = read(e.target); saveCfg(); drawOverlays();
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
      $('#newLayoutOptions').disabled = !cfg.compactLayout;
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
    $('#btnToggleWm').classList.toggle('primary', editing);
    renderSidebar();
    buildHandles();
    if (editing) applyZoom();
  };
  $('#sbClose').onclick = () => {
    editing = false;
    $('#sidebar').classList.add('hidden');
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
    if (!confirm('Xóa toàn bộ watermark đã cấu hình?')) return;
    cfg = defaultCfg();
    saveCfg(); renderSidebar(); buildHandles(); drawOverlays();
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
