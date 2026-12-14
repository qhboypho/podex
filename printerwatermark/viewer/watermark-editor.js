'use strict';

// Dựng giao diện chỉnh watermark; trạng thái và luồng lưu cấu hình thuộc viewer.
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

  const switchRow = document.createElement('label');
  switchRow.className = 'wm-switch';
  switchRow.style.cursor = 'pointer';
  const cb = document.createElement('input');
  cb.type = 'checkbox';
  cb.checked = !!sb.enabled;
  switchRow.append(cb, document.createTextNode('Size sản phẩm'));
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
  lblBg.append(cbBg, document.createTextNode(' Nền hộp'));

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

  const positionHint = document.createElement('p');
  positionHint.className = 'sb-hint';
  positionHint.textContent = 'Chỉ hiện khi đơn có từ 2 sản phẩm. Kéo chấm số lượng trên phiếu để đổi vị trí.';

  const switchRow = document.createElement('label');
  switchRow.className = 'wm-switch';
  switchRow.style.cursor = 'pointer';
  const cb = document.createElement('input');
  cb.type = 'checkbox';
  cb.checked = !!qb.enabled;
  switchRow.append(cb, document.createTextNode('Số lượng sản phẩm'));
  card.append(switchRow, positionHint);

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
  lblBg.append(cbBg, document.createTextNode(' Nền hộp'));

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
      statusMsg.textContent = countMulti + '/' + pages.length + ' phiếu có từ 2 sản phẩm.';
    } else {
      statusMsg.style.color = '#64748b';
      statusMsg.textContent = 'Cả ' + pages.length + ' phiếu đều có 1 sản phẩm.';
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

function renderSideShopSettings() {
  const container = $('#sideShopSettings');
  container.textContent = '';
  for (const [side, title] of [['left', 'Mép trái'], ['right', 'Mép phải']]) {
    const key = side === 'left' ? 'sideShopLeft' : 'sideShopRight';
    const settings = getSideShopSettings(side);
    const box = document.createElement('fieldset');
    box.className = 'footer-message-settings';
    const form = document.createElement('div');
    form.className = 'side-fields';
    const update = (field, value) => {
      cfg[key] = Object.assign({}, getSideShopSettings(side), { [field]: value });
      saveCfg(); scheduleRedraw();
    };
    const field = (caption, control, name, event, read) => {
      const label = document.createElement('label');
      control.id = key + name;
      label.htmlFor = control.id;
      if (name === 'Enabled') {
        label.className = 'wm-switch';
        label.append(control, caption);
        box.append(label, form);
      } else {
        label.className = 'side-' + name;
        label.append(caption, control);
        form.append(label);
      }
      control.addEventListener(event, () => update(name[0].toLowerCase() + name.slice(1), read(control)));
    };
    const enabled = document.createElement('input'); enabled.type = 'checkbox'; enabled.checked = settings.enabled;
    field(title, enabled, 'Enabled', 'change', el => el.checked);
    const text = document.createElement('input'); text.type = 'text'; text.value = settings.text || '';
    text.placeholder = 'Tên người gửi'; text.className = 'side-shop-text';
    field('Nội dung', text, 'Text', 'input', el => el.value);
    const size = num(settings.fontSize, 6, 32, 1);
    field('Cỡ chữ', size, 'FontSize', 'input', el => clamp(Number(el.value) || 18, 6, 32));
    const bold = document.createElement('input'); bold.type = 'checkbox'; bold.checked = settings.bold;
    field('In đậm', bold, 'Bold', 'change', el => el.checked);
    const direction = document.createElement('select');
    for (const [value, caption] of [['top-down', 'Trên xuống dưới'], ['bottom-up', 'Dưới lên trên']]) {
      const option = document.createElement('option'); option.value = value; option.textContent = caption; direction.append(option);
    }
    direction.value = settings.direction;
    field('Chiều đọc', direction, 'Direction', 'change', el => el.value);
    const reset = document.createElement('button'); reset.type = 'button'; reset.className = 'tb-btn'; reset.textContent = 'Dùng mặc định';
    reset.addEventListener('click', () => { cfg[key] = null; saveCfg(); renderSideShopSettings(); scheduleRedraw(); });
    form.append(reset); container.append(box);
  }
}

function updateFooterFrameOptions() {
  const style = $('#footerFrameStyle').value;
  $('#footerFrameOptions').hidden = style === 'none';
  $('#footerFrameStrokeOptions').hidden = style === 'pattern';
  $('#footerFramePatternOptions').hidden = style !== 'pattern';
}

function updateCompactFields() {
  $$('#sidebar .compact-only').forEach(box => { box.disabled = cfg.compactLayout === false; });
}

function initSettingsNav() {
  const area = $('#settingsScroll');
  const buttons = $$('#settingsNav button');
  const sections = buttons.map(button => document.getElementById(button.getAttribute('aria-controls')));
  const highlight = () => {
    const top = area.getBoundingClientRect().top;
    let active = sections.findLastIndex(section => section.getBoundingClientRect().top <= top + 12);
    if (area.scrollTop > 0 && area.scrollTop + area.clientHeight >= area.scrollHeight - 2) active = sections.length - 1;
    buttons.forEach((button, i) => {
      if (i === Math.max(0, active)) button.setAttribute('aria-current', 'location');
      else button.removeAttribute('aria-current');
    });
  };
  buttons.forEach((button, i) => {
    button.onclick = () => {
      const section = sections[i];
      section.tabIndex = -1;
      section.focus({ preventScroll: true });
      area.scrollTop += section.getBoundingClientRect().top - area.getBoundingClientRect().top;
      highlight();
    };
  });
  area.addEventListener('scroll', highlight, { passive: true });
  new ResizeObserver(highlight).observe(area);
}

function renderSidebar() {
  orderTotalLabel.syncFields();
  PWProfit.syncFields();
  $('#refreshOrderTotals').hidden = !cfg.showOrderTotal;
  $('#orderTotalStatus').hidden = !cfg.showOrderTotal;
  $('#groupCountEnabled').checked = !!cfg.groupCountEnabled;
  $('#groupCountFontSize').value = cfg.groupCountFontSize || 28;
  $('#groupCountX').value = cfg.groupCountX === undefined ? 10 : cfg.groupCountX;
  $('#groupCountY').value = cfg.groupCountY === undefined ? 75 : cfg.groupCountY;
  $('#compactLayout').checked = cfg.compactLayout !== false;
  updateCompactFields();
  renderSideShopSettings();
  $('#footerMessageAlign').value = cfg.footerMessageAlign || 'center';
  $('#footerMessageX').value = cfg.footerMessageX === undefined ? 50 : cfg.footerMessageX;
  $('#footerMessageY').value = cfg.footerMessageY === undefined ? 100 : cfg.footerMessageY;
  $('#footerMessageWidth').value = cfg.footerMessageWidth || 94;
  $('#footerMessageEnabled').checked = cfg.footerMessageEnabled !== false;
  $('#footerMessageText').value = cfg.footerMessageText === undefined ? defaultCfg().footerMessageText : cfg.footerMessageText;
  $('#footerMessageFontSize').value = cfg.footerMessageFontSize || 16;
  $('#footerMessageBold').checked = cfg.footerMessageBold !== false;
  const frameDefaults = defaultCfg();
  for (const id of ['footerFrameStyle', 'footerFrameThickness', 'footerFrameOpacity',
    'footerFramePadding', 'footerFrameText', 'footerFrameSize']) {
    $('#' + id).value = cfg[id] ?? frameDefaults[id];
  }
  if (!$('#footerFrameStyle').value) $('#footerFrameStyle').value = 'none';
  updateFooterFrameOptions();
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
    d.textContent = 'Thêm chữ hoặc logo để tạo lớp watermark đầu tiên.';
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
  n.setAttribute('aria-label', labelText + (unit ? ' (' + unit + ')' : ''));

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
  lblBg.append(cbBg, document.createTextNode(' Nền chữ'));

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
