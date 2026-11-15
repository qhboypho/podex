'use strict';

// Đọc metadata PDF và gom/sắp xếp đơn; giữ nguyên API hàm dùng bởi viewer.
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
