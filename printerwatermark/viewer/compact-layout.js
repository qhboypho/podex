'use strict';

// Bố cục chỉ dùng để hiển thị/xuất; PDF gốc trong lịch sử không thay đổi.
const PWCompactLayout = (() => {
  function senderName(items) {
    const label = items.find(it => /người\s*gửi|sender/i.test(it.str || ''));
    if (!label || !label.transform) return '';
    const tolerance = Math.max(2, Math.abs(label.transform[3]) * .45);
    const line = items.filter(it => it.transform && Math.abs(it.transform[5] - label.transform[5]) <= tolerance)
      .sort((a, b) => a.transform[4] - b.transform[4]).map(it => it.str || '').join(' ');
    const match = line.match(/(?:người\s*gửi|sender)\s*[:：]?\s*(.+)/i);
    return match ? match[1].replace(/\s+/g, ' ').trim() : '';
  }

  function textRows(items) {
    const rows = [];
    for (const it of items.filter(it => it.str && it.transform)) {
      const y = it.transform[5];
      let row = rows.find(r => Math.abs(r.y - y) < 2);
      if (!row) { row = { y, items: [] }; rows.push(row); }
      row.items.push(it);
    }
    rows.sort((a, b) => b.y - a.y);
    return rows.map(row => row.items.sort((a, b) => a.transform[4] - b.transform[4])
      .map(it => it.str).join(' ').replace(/\s+/g, ' ').trim());
  }

  function isTotalsOnlyPage(items, orderId, expectedQty) {
    // Trang chốt đơn chỉ được bỏ khi bảng rỗng và tổng khớp các dòng đã thấy.
    let hasHeader = false, hasTotal = false, hasOrder = false;
    for (const text of textRows(items)) {
      const line = text.toLowerCase().replace(/\s+/g, '');
      if (!line) continue;
      if (line === 'productnameskusellerskuqty') {
        hasHeader = true;
        continue;
      }
      const total = line.match(/^qtytotal[:：]?(\d+)$/);
      if (total && Number(total[1]) === expectedQty) {
        hasTotal = true;
        continue;
      }
      const order = line.match(/^(?:tiktok(?:shop|\.)?)?orderid[:：#]?(\d{8,25})$/);
      if (order && order[1] === orderId) {
        hasOrder = true;
        continue;
      }
      if (/^(?:tiktok(?:shop|\.)?|intransitby[:：]?\d{1,2}[/.-]\d{1,2}[/.-]\d{4}\d{1,2}:\d{2})$/.test(line)) continue;
      return false;
    }
    return hasHeader && hasTotal && hasOrder;
  }

  function orderNotes(items) {
    const labels = { customermessage: 'Customer Message', buyermessage: 'Buyer Message', sellernote: 'Seller Note' };
    const notes = [];
    let note;
    const footer = /\border\s*id\s*[:#]?\s*\d|\bqty\s*total\b|\bproduct\s*name\b|\bseller\s*sku\b|\bin\s*transit\s*by\b|^tik\s*tok\s*shop\b/i;
    for (const text of textRows(items)) {
      const parts = text.split(/\b(customer\s*message|buyer\s*message|seller\s*note)\s*(?:[:：]\s*|$)/i);
      for (let i = 0; i < parts.length; i += 2) {
        const end = parts[i].search(footer);
        const content = (end < 0 ? parts[i] : parts[i].slice(0, end)).trim();
        if (note && content) note.text = [note.text, content].filter(Boolean).join(' ');
        if (end >= 0) note = null;
        if (parts[i + 1]) {
          const label = labels[parts[i + 1].toLowerCase().replace(/\s/g, '')];
          note = { label, text: '' };
          notes.push(note);
        }
      }
    }
    return notes.filter(note => note.text);
  }

  function customerMessage(items) {
    return orderNotes(items).filter(note => note.label === 'Customer Message').map(note => note.text).join(' ');
  }

  function messageLines(message, label = 'Customer Message') {
    if (!message) return [];
    const lines = [];
    let line = '';
    for (const word of (label + ': ' + message).split(/\s+/)) {
      if (line && (line + ' ' + word).length > 58) { lines.push(line); line = ''; }
      if (word.length > 58) {
        if (line) { lines.push(line); line = ''; }
        for (let i = 0; i < word.length; i += 58) lines.push(word.slice(i, i + 58));
      } else line += (line ? ' ' : '') + word;
    }
    if (line) lines.push(line);
    return lines;
  }
  function productRows(items, table) {
    if (!table || !table.productName) return [];
    const qtyHeader = items.find(it => /^qty$/i.test((it.str || '').trim()) && Math.abs(it.transform[5] - table.headerY) < 4);
    const skuHeader = items.find(it => /^sku$/i.test((it.str || '').trim()) && Math.abs(it.transform[5] - table.headerY) < 4);
    const sellerHeader = items.find(it => /^seller\s*sku$/i.test((it.str || '').trim()) && Math.abs(it.transform[5] - table.headerY) < 4);
    if (!qtyHeader || !skuHeader) return /^\s*\d+\s*$/.test(table.qtyText || '') ? [table] : [];
    const quantities = items.filter(it => /^\d+$/.test((it.str || '').trim()) && it.transform[4] >= qtyHeader.transform[4] - 8 &&
      it.transform[5] < table.headerY - 3 && it.transform[5] > table.yFooter + 2).sort((a, b) => b.transform[5] - a.transform[5]);
    if (quantities.length <= 1) return /^\s*\d+\s*$/.test(table.qtyText || '') ? [table] : [];
    const join = list => list.sort((a, b) => Math.abs(a.transform[5] - b.transform[5]) > 3.5 ? b.transform[5] - a.transform[5] : a.transform[4] - b.transform[4])
      .map(it => it.str).join(' ').replace(/\s+/g, ' ').trim();
    return quantities.map((q, i) => {
      const tolerance = Math.max(2, q.height || Math.abs(q.transform[3])) * .6;
      const top = i === 0 ? table.headerY - 3 : q.transform[5] + tolerance;
      const bottom = quantities[i + 1] ? quantities[i + 1].transform[5] + tolerance : table.yFooter + 2;
      const band = items.filter(it => it.transform && it.transform[5] <= top && it.transform[5] > bottom);
      return { productName: join(band.filter(it => it.transform[4] < skuHeader.transform[4] - 8)),
        skuText: join(band.filter(it => it.transform[4] >= skuHeader.transform[4] - 8 && it.transform[4] < (sellerHeader || qtyHeader).transform[4] - 8)),
        qtyText: q.str.trim() };
    }).filter(r => r.productName);
  }

  function describeRow(table, size) {
    const escaped = size.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return { product: table.productName, size, qty: Number(table.qtyText),
      variant: String(table.skuText || '').replace(/\s*\([^)]*kg[^)]*\)\s*$/i, '')
        .replace(new RegExp('[,;\\s-]+' + escaped + '\\s*$', 'i'), '').trim() };
  }

  function plan(items, viewport, table, info) {
    const products = info.productRows || (table && /^\s*\d+\s*$/.test(table.qtyText || '') ? [describeRow(table, info.sizeText || '—')] : []);
    if (!table || !table.productName || !products.length || products.length > 2) return null;
    const text = items.map(it => it.str || '').join(' ');
    // Logo có thể là ảnh, chữ trong PDF có thể tách thành từng glyph.
    const signature = text.replace(/\s+/g, '').toLowerCase();
    if (!/tiktok/.test(signature) && !(/productname/.test(signature) && /sellersku/.test(signature) && /orderid/.test(signature))) return null;
    const boxes = items.filter(it => it.str).map(it => {
      const t = pdfjsLib.Util.transform(viewport.transform, it.transform);
      return { text: it.str, x: t[4], y: t[5], h: Math.hypot(t[2], t[3]),
        left: Math.min(t[4], t[4] + t[2]), right: Math.max(t[4], t[4] + t[2]), vertical: Math.abs(t[1]) > Math.abs(t[0]) };
    });
    const rows = [];
    for (const box of boxes.filter(b => !b.vertical)) {
      let row = rows.find(r => Math.abs(r.y - box.y) <= Math.max(2, box.h * .25));
      if (!row) { row = { y: box.y, parts: [] }; rows.push(row); }
      row.parts.push(box);
    }
    const lines = rows.map(row => {
      row.parts.sort((a, b) => a.x - b.x);
      return { y: row.y, h: Math.max(...row.parts.map(b => b.h)), text: row.parts.map(b => b.text).join(''), vertical: false };
    });
    const normalize = s => s.normalize('NFD').replace(/[\u0300-\u036f\s]/g, '').replace(/đ/gi, 'd').toLowerCase();
    const end = [...boxes, ...lines].find(b => /duocdongkiem/.test(normalize(b.text)));
    // TikTok Giao Nhanh 24H không có dòng đồng kiểm. Ranh giới đầu khối
    // quảng cáo/metadata nằm ngay trên Trọng lượng, phía dưới QR vận chuyển.
    const weightLabel = [...boxes, ...lines].find(b => /trongluong/.test(normalize(b.text)) &&
      b.y > viewport.height * .35 && b.y < viewport.height * .65);
    const tracking = [...boxes, ...lines].filter(b => !b.vertical && /^(?:\d{10,25}|VNGH\w{6,25}|SPX\w{6,25})$/i.test(b.text.replace(/\s+/g, '')) && b.y < viewport.height * .3)
      .sort((a, b) => b.h - a.h)[0];
    if ((!end && !weightLabel) || !tracking) return null;
    const shipEnd = weightLabel ? weightLabel.y - weightLabel.h * 1.45 : end.y + end.h * .35;
    const headerEnd = tracking.y + tracking.h * .35;
    if (shipEnd < viewport.height * .35 || shipEnd > viewport.height * .65 || headerEnd >= shipEnd) return null;
    const W = viewport.width, H = viewport.height;
    // Hai lát giữ nguyên barcode/QR gốc; QR chỉ thu đồng tỷ lệ, không bóp méo.
    const scale = .94, margin = W * .03, headerScaleY = scale * .72;
    const shipBottom = margin + headerEnd * headerScaleY + (shipEnd - headerEnd) * scale;
    const rowHeight = H * (products.length > 1 ? .072 : .10);
    const notes = info.orderNotes ?? (info.customerMessage === undefined
      ? orderNotes(items) : [{ label: 'Customer Message', text: info.customerMessage }]);
    const messageRows = notes.flatMap(note => messageLines(note.text, note.label));
    const metadataBottom = shipBottom + H * .075 + rowHeight * products.length;
    if (metadataBottom >= H * .9) return null;
    // Ghi chú dài vẫn ở cùng tem. Giữ lại vùng trống để lời nhắn và viền tự co.
    const noteLimit = Math.max(H * .88, (metadataBottom + H * .9) / 2);
    const noteLineHeight = Math.min(H * .024, (noteLimit - metadataBottom) / Math.max(1, messageRows.length));
    const footerY = metadataBottom + messageRows.length * noteLineHeight;
    const order = text.match(/order\s*id\s*[:#]?\s*(\d{8,25})/i);
    const weight = text.match(/\d+(?:[.,]\d+)?\s*kg\b/i);
    const size = info.sizeText || '—';
    const escapedSize = size.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const variant = String(table.skuText || '').replace(/\s*\([^)]*kg[^)]*\)\s*$/i, '')
      .replace(new RegExp('[,;\\s-]+' + escapedSize + '\\s*$', 'i'), '').trim();
    const routing = boxes.filter(b => !b.vertical && b.x > W * .6 && b.y > headerEnd && b.y < shipEnd &&
      /^[A-Z0-9]{3,12}$/.test(b.text.trim()) && b.h > H * .025).sort((a, b) => a.y - b.y).slice(0, 3);
    const edgeCodes = boxes.filter(b => b.vertical && /^(?:\d{10,25}|VNGH\w{6,25}|SPX\w{6,25})$/i.test(b.text.trim()));
    const sideBands = [];
    for (const side of ['left', 'right']) {
      const codes = edgeCodes.filter(b => side === 'left' ? b.right < W * .09 : b.left > W * .9);
      if (!codes.length) continue;
      const x1 = side === 'left' ? 0 : margin + Math.min(...codes.map(b => b.left)) * scale - 1;
      const x2 = side === 'left' ? margin + Math.max(...codes.map(b => b.right)) * scale + 1 : W;
      sideBands.push({ side, x1, x2, top: margin + H * .055 * headerScaleY, bottom: shipBottom });
    }
    return { W, H, scale, margin, headerScaleY, headerEnd, shipEnd, shipBottom, footerY,
      sender: senderName(items), sideBands,
      product: table.productName, variant, size, qty: Number(table.qtyText), routing, products, rowHeight, messageRows, noteLineHeight,
      order: order ? order[1] : '', weight: weight ? weight[0] : '' };
  }

  function mapPoint(layout, x, y) {
    return { x: layout.margin + x * layout.scale,
      y: layout.margin + Math.min(y, layout.headerEnd) * layout.headerScaleY + Math.max(0, y - layout.headerEnd) * layout.scale };
  }

  function drawSideNames(ctx, layout, options) {
    if (!layout) return;
    for (const [index, band] of (layout.sideBands || []).entries()) {
      const side = band.side || (index === 0 ? 'left' : 'right');
      const settings = { ...options, ...options[side] };
      const text = String(settings.text || '').replace(/\s+/g, ' ').trim() || layout.sender;
      if (settings.enabled === false || !text) continue;
      const width = band.x2 - band.x1, height = band.bottom - band.top;
      ctx.save();
      ctx.beginPath(); ctx.rect(band.x1, band.top, width, height); ctx.clip();
      ctx.fillStyle = '#ffffff'; ctx.fillRect(band.x1, band.top, width, height);
      let size = Math.min(settings.fontSize * options.scale, width * .94);
      do {
        ctx.font = `${settings.bold !== false ? 'bold ' : ''}${size}px Arial`;
        if (ctx.measureText(text).width <= height * .9) break;
        size *= .95;
      } while (size > 1);
      ctx.translate((band.x1 + band.x2) / 2, (band.top + band.bottom) / 2);
      ctx.rotate(settings.direction === 'bottom-up' ? -Math.PI / 2 : Math.PI / 2);
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillStyle = '#000000';
      ctx.fillText(text, 0, 0);
      ctx.restore();
    }
  }

  function twoLines(ctx, text, width, maxLines = 2) {
    const chars = Array.from(String(text).replace(/\s+/g, ' ').trim());
    const lines = [];
    for (let row = 0; row < maxLines && chars.length; row++) {
      let line = '';
      while (chars.length && ctx.measureText(line + chars[0]).width <= width) line += chars.shift();
      if (!line && chars.length) line = chars.shift();
      // Ưu tiên ngắt theo từ; chỉ bẻ ký tự với một từ dài hơn cả cột.
      const space = line.lastIndexOf(' ');
      if (chars.length && chars[0] !== ' ' && space > 0) {
        chars.unshift(...Array.from(line.slice(space + 1)));
        line = line.slice(0, space);
      }
      while (chars[0] === ' ') chars.shift();
      if (row === maxLines - 1 && chars.length) {
        while (line && ctx.measureText(line + '…').width > width) line = line.slice(0, -1);
        line += '…';
      }
      lines.push(line.trim());
    }
    return lines;
  }

  function draw(ctx, source, l) {
    const { W, H, margin: m, shipBottom: y } = l;
    ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, W, H);
    ctx.drawImage(source, 0, 0, W, l.headerEnd, m, m, W * l.scale, l.headerEnd * l.headerScaleY);
    ctx.drawImage(source, 0, l.headerEnd, W, l.shipEnd - l.headerEnd,
      m, m + l.headerEnd * l.headerScaleY, W * l.scale, (l.shipEnd - l.headerEnd) * l.scale);
    l.qrPreview = enlargeShippingQr(ctx, source, l);
    const top = y + H * .012, head = H * .028, row = l.rowHeight, bottom = top + head + row * l.products.length;
    const x1 = W * .58, x2 = W * .85, right = W - m;
    ctx.strokeStyle = '#000000'; ctx.lineWidth = Math.max(1, W / 600);
    ctx.beginPath();
    for (const yy of [top, ...l.products.map((_, i) => top + head + row * i), bottom, l.footerY]) { ctx.moveTo(m, yy); ctx.lineTo(right, yy); }
    ctx.stroke(); ctx.fillStyle = '#000000'; ctx.textBaseline = 'middle';
    ctx.font = `bold ${W * .026}px Arial`; ctx.textAlign = 'left';
    ctx.fillText('Product Name', m + W * .012, top + head / 2);
    ctx.textAlign = 'center';
    ctx.fillText('SKU', (x1 + x2) / 2, top + head / 2);
    ctx.fillText('Qty', (x2 + right) / 2, top + head / 2);
    for (const [index, product] of l.products.entries()) {
      const rowTop = top + head + index * row;
      const textSize = W * (l.products.length > 1 ? .024 : .026);
      ctx.font = `bold ${textSize}px Arial`; ctx.textAlign = 'left';
      const lines = twoLines(ctx, product.product, x1 - m - W * .024);
      lines.forEach((line, i) => ctx.fillText(line, m + W * .012, rowTop + row / 2 + (i - (lines.length - 1) / 2) * textSize * 1.2));
      ctx.font = `bold ${textSize}px Arial`;
      const sku = [product.variant, product.size === '—' ? '' : product.size].filter(Boolean).join(', ');
      const skuLines = twoLines(ctx, sku, x2 - x1 - W * .024, 3);
      skuLines.forEach((line, i) => ctx.fillText(line, x1 + W * .012, rowTop + row / 2 + (i - (skuLines.length - 1) / 2) * textSize * 1.2));
      ctx.font = `${textSize}px Arial`;
      ctx.textAlign = 'center';
      ctx.fillText(String(product.qty), (x2 + right) / 2, rowTop + row / 2);
    }
    ctx.font = `${W * .022}px Arial`; ctx.textAlign = 'left';
    const metadataY = bottom + H * .0175;
    ctx.fillText([l.order && ('Order ID: ' + l.order), l.weight].filter(Boolean).join(' · '), m + W * .012, metadataY, right - m - W * .024);
    ctx.font = `${Math.min(W * .024, l.noteLineHeight * .86)}px Arial`;
    (l.messageRows || []).forEach((line, i) => ctx.fillText(line, m + W * .012, metadataY + l.noteLineHeight * (i + 1), right - m - W * .024));
  }

  function enlargeShippingQr(ctx, source, l) {
    if (!l.routing || l.routing.length !== 3 || !source.getContext) return;
    // Chỉ lấy pixel của QR gốc; không tái tạo mã và không đổi dữ liệu bên trong.
    const left = Math.ceil(l.W * .645), right = Math.floor(l.W * .915);
    const top = Math.ceil(l.routing[2].y + l.routing[2].h * .05), bottom = Math.floor(l.shipEnd - l.H * .004);
    const w = right - left, h = bottom - top;
    if (w <= 0 || h <= 0) return;
    const pixels = source.getContext('2d').getImageData(left, top, w, h).data;
    let minX = w, minY = h, maxX = -1, maxY = -1;
    for (let y = 0; y < h; y++) {
      const black = [];
      for (let x = 0; x < w; x++) {
        const i = (y * w + x) * 4;
        if (pixels[i + 3] > 128 && pixels[i] < 100 && pixels[i + 1] < 100 && pixels[i + 2] < 100) black.push(x);
      }
      if (black.length > w * .9) continue; // Đường kẻ ngang của phiếu, không phải QR.
      for (const x of black) { minX = Math.min(minX, x); maxX = Math.max(maxX, x); minY = Math.min(minY, y); maxY = Math.max(maxY, y); }
    }
    const side = Math.max(maxX - minX + 1, maxY - minY + 1);
    if (side < l.W * .12 || Math.abs((maxX - minX) - (maxY - minY)) > side * .06) return;
    const a = mapPoint(l, l.W * .63, l.routing[0].y - l.routing[0].h * 1.05);
    const b = mapPoint(l, l.W * .93, l.shipEnd);
    const width = b.x - a.x, height = b.y - a.y;
    const row = height * .095;
    const quiet = width * .065;
    const qrSize = Math.min(width - quiet * 2, height - row * 3 - quiet * 2);
    if (qrSize <= side * l.scale) return;
    ctx.fillStyle = '#ffffff'; ctx.fillRect(a.x, a.y, width, height);
    ctx.fillStyle = '#000000'; ctx.strokeStyle = '#000000'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.strokeRect(a.x, a.y, width, height);
    for (let i = 0; i < 3; i++) {
      let font = row * .88;
      do { ctx.font = `bold ${font}px Arial`; if (ctx.measureText(l.routing[i].text).width < width - quiet) break; font--; } while (font > 4);
      ctx.fillText(l.routing[i].text, a.x + width / 2, a.y + row * (i + .5));
      ctx.beginPath(); ctx.moveTo(a.x, a.y + row * (i + 1)); ctx.lineTo(b.x, a.y + row * (i + 1)); ctx.stroke();
    }
    ctx.save(); ctx.imageSmoothingEnabled = false;
    ctx.drawImage(source, left + minX, top + minY, side, side,
      a.x + (width - qrSize) / 2, a.y + row * 3 + quiet, qrSize, qrSize);
    ctx.restore();
    return { gain: qrSize / (side * l.scale), side: qrSize };
  }
  return { plan, draw, mapPoint, twoLines, productRows, describeRow, orderNotes, isTotalsOnlyPage, customerMessage, messageLines, senderName, drawSideNames };
})();
