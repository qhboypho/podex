function createMoneyLabel(type, toggle, title, defaultX, fontRatio, widthRatio, format) {
  const xKey = type + 'X', yKey = type + 'Y', fontKey = type + 'FontSize';
  function visible(p) {
    return cfg[toggle] && cfg.compactLayout && p.compactPlan && Number.isSafeInteger(p[type]);
  }
  function layout(ctx, p) {
    const l = p.compactPlan;
    const text = format(p);
    const auto = cfg[fontKey] == null && cfg[xKey] == null && cfg[yKey] == null;
    const font = cfg[fontKey] == null ? l.W * fontRatio : clamp(cfg[fontKey], 4, 120) * p.scale;
    const maxWidth = l.W * (auto ? widthRatio : .98);
    ctx.font = 'bold ' + font + 'px Arial';
    const width = Math.min(maxWidth, ctx.measureText?.(text).width ?? maxWidth);
    const x = cfg[xKey] == null ? l.W * defaultX : l.W * cfg[xKey] / 100;
    const y = cfg[yKey] == null ? l.shipBottom + l.H * .0575 + l.rowHeight * l.products.length : l.H * cfg[yKey] / 100;
    return { text, maxWidth, x: clamp(x, width + l.W * .01, l.W * .99), y: clamp(y, font * .6, l.H - font * .6) };
  }
  function draw(ctx, p) {
    if (!visible(p)) return;
    ctx.save();
    const pos = layout(ctx, p);
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#000000';
    ctx.fillText(pos.text, pos.x, pos.y, pos.maxWidth);
    ctx.restore();
  }
  function updateHandle(p) {
    if (!editing || !p.el) return;
    let h = p.el.querySelector('.' + type + '-handle');
    if (!visible(p)) return h?.remove();
    if (!h) {
      h = document.createElement('div');
      h.className = 'wm-handle ' + type + '-handle';
      h.dataset.type = type;
      h.textContent = '₫';
      h.title = 'Kéo để đặt vị trí ' + title;
      p.el.append(h);
    }
    const ctx = p.ovl.getContext('2d');
    ctx.save();
    const pos = layout(ctx, p);
    ctx.restore();
    h.style.left = pos.x / p.compactPlan.W * 100 + '%';
    h.style.top = pos.y / p.compactPlan.H * 100 + '%';
  }
  const fields = [fontKey, xKey, yKey];
  function syncFields() {
    $('#' + toggle).checked = !!cfg[toggle];
    $('#' + type + 'Fields').hidden = !cfg[toggle];
    for (const id of fields) $('#' + id).value = cfg[id] ?? '';
  }
  function init() {
    syncFields();
    for (const id of fields) {
      const input = $('#' + id);
      input.oninput = () => {
        cfg[id] = input.value === '' ? null : clamp(input.valueAsNumber, Number(input.min), Number(input.max));
        saveCfg();
        scheduleRedraw();
      };
      input.onchange = syncFields;
    }
    $('#reset' + type[0].toUpperCase() + type.slice(1)).onclick = () => {
      for (const id of fields) cfg[id] = null;
      syncFields();
      saveCfg();
      scheduleRedraw();
    };
  }
  return { init, draw, updateHandle, syncFields };
}

const orderTotalLabel = createMoneyLabel('orderTotal', 'showOrderTotal', 'tổng tiền khách đặt',
  .958, .026, .34, p => p.orderTotal.toLocaleString('vi-VN'));
const drawOrderTotal = orderTotalLabel.draw;
