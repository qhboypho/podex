const PWProfit = (() => {
  const clean = s => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd').replace(/[^a-z0-9]+/g, ' ').trim();
  const key = (name, variant) => JSON.stringify([clean(name), clean(variant)]);
  const source = p => key(p.product, p.variant || '');
  const target = row => key(row[0], row[1]);
  const money = n => n.toLocaleString('vi-VN');
  let catalog = [], aliases = {}, incomes = new Map(), draft, choices, ready;
  let syncing, lastSync = 0, openedCatalog;
  let localCosts = {}, edits;
  const api = 'https://qh-spnote.pages.dev/api/';
  async function readSpnote(path, signal) {
    const response = await fetch(api + path, {
      credentials: 'include', cache: 'no-store', redirect: 'error', referrerPolicy: 'no-referrer', signal
    });
    if (!response.ok) throw Error('SPNote ' + response.status);
    return response.json();
  }
  function syncCosts() {
    if (syncing) return syncing;
    const status = $('#costSyncStatus');
    $('#syncCosts').disabled = true;
    status.textContent = 'Đang đồng bộ giá gốc…';
    syncing = ready.then(async () => {
      const signal = AbortSignal.timeout(8000);
      const directory = await readSpnote('directory', signal);
      const matches = directory.clients?.filter(c => c.name?.normalize('NFC').trim().toLowerCase() === 'ngần');
      if (!directory.admin || matches?.length !== 1 || !matches[0].fileId) throw Error('Không xác định được bảng giá gốc.');
      const data = await readSpnote('admin/customer-prices?fileId=' + encodeURIComponent(matches[0].fileId), signal);
      if (data.customer?.name?.normalize('NFC').trim().toLowerCase() !== 'ngần' || data.custom !== true)
        throw Error('Sai bảng giá');
      const rows = validate(data.prices.map(({product, sku, base, price}) => [product, sku, price ?? base]));
      const time = Date.now();
      await chrome.storage.local.set({ pwNganSync: { rows, time } });
      lastSync = time;
      status.textContent = 'Đã đồng bộ ' + rows.length + ' phân loại · ' + new Date(time).toLocaleString('vi-VN');
      if (JSON.stringify(rows) !== JSON.stringify(catalog)) {
        catalog = rows;
        refresh();
        if ($('#costDialog').open) $('#costError').textContent = 'Giá vừa cập nhật. Mở lại bảng để kiểm tra trước khi lưu.';
        await drawOverlays();
      }
      return true;
    }).catch(() => {
      status.textContent = 'Chưa đồng bộ. Kiểm tra mạng và đăng nhập chủ shop SPNote trong trình duyệt này. ' +
        (lastSync ? 'Giá lưu ngày ' + new Date(lastSync).toLocaleString('vi-VN') : catalog.length ? 'Đang dùng giá cục bộ.' : 'Chưa có giá.');
      return false;
    }).finally(() => {
      syncing = null;
      $('#syncCosts').disabled = false;
    });
    return syncing;
  }
  const index = rows => new Map(rows.map(row => [target(row), row]));
  // Chỉ tự ghép khi nhận diện được cả mẫu áo và phân loại. Không gán giá theo điểm gợi ý.
  function resolveSku(p, prices, dictionary) {
    const id = source(p);
    if (Object.hasOwn(dictionary, id)) return dictionary[id];
    if (prices.has(id)) return id;
    const [name, variant] = JSON.parse(id);
    const models = ['chua', 'cay thong', 'tau', 'tokyo', 'dsq', 'lv', 'kl', 'dyo']
      .filter(word => (' ' + name + ' ').includes(' ' + word + ' '));
    if (/\bkhung long\b/.test(name) && !models.includes('kl')) models.push('kl');
    if (models.length !== 1 || /\blv hoa\b/.test(name)) return '';
    const model = models[0] === 'dyo' ? 'dyo hoa' : models[0];
    const types = [];
    if (/\bkhoa sat\b/.test(variant)) types.push('khoa sat');
    if (/\bkhoa nhua\b/.test(variant)) types.push('khoa nhua');
    if (/\b(tran bong|tr b)\b/.test(variant)) {
      types.push('tr b' + (/\bdo\b/.test(variant) ? ' do' : '') + (/\bmu ni\b/.test(variant) ? ' mu ni' : ''));
    }
    if (types.length !== 1) return '';
    const match = key('gio ' + model, types[0]);
    return prices.has(match) ? match : '';
  }
  function validate(rows) {
    if (!rows.length || rows.some(r => r.length !== 3 || !clean(r[0]) || !clean(r[1]) ||
      !Number.isSafeInteger(r[2]) || r[2] <= 0) || index(rows).size !== rows.length)
      throw Error('Kiểm tra tên và phân loại bị trùng hoặc thiếu. Giá gốc phải là số nguyên dương.');
    return rows;
  }
  function parseAmount(text) {
    const amount = text?.trim().replace(/\s*[₫đ]$/, '');
    return /^(?:\d+|\d{1,3}(?:,\d{3})+|\d{1,3}(?:\.\d{3})+)$/.test(amount) ? Number(amount.replace(/[.,]/g,'')) : NaN;
  }
  function parse(text) {
    return validate(text.trim().split(/\r?\n/).map(line => {
      const row = line.split('\t').map(v => v.trim());
      row[2] = parseAmount(row[2]);
      return row;
    }));
  }
  function adsAmount() {
    return Number.isSafeInteger(cfg.adsPerOrder) && cfg.adsPerOrder >= 0 ? cfg.adsPerOrder : 0;
  }
  function unitCost(item, prices, dictionary) {
    const own = localCosts[source(item)];
    return Number.isSafeInteger(own) && own > 0 ? own : prices.get(resolveSku(item, prices, dictionary))?.[2];
  }
  function profit(products, income, prices, dictionary, ads = 0) {
    if (!products?.length || !Number.isSafeInteger(income?.value) || income.conflict) return null;
    let value = income.value - ads;
    for (const p of products) {
      const cost = unitCost(p, prices, dictionary);
      if (!cost || !Number.isSafeInteger(p.qty) || p.qty <= 0) return null;
      value -= cost * p.qty;
    }
    return Number.isSafeInteger(value) ? value : null;
  }
  function refresh(results = incomes) {
    incomes = results;
    const prices = index(catalog), seen = new Set(), repeated = new Set();
    for (const p of pages) {
      if (seen.has(p.orderId)) repeated.add(p.orderId);
      seen.add(p.orderId);
    }
    let count = 0, total = 0, unmatched = 0;
    for (const p of pages) {
      p.profit = null;
      if (!p.hasShippingLayout || !p.orderId) continue;
      total++;
      if (p.compactProducts?.some(item => !unitCost(item, prices, aliases))) unmatched++;
      if (repeated.has(p.orderId)) continue;
      const income = incomes.get(p.orderId);
      p.profit = profit(p.compactProducts, income, prices, aliases, cfg.deductAds ? adsAmount() : 0);
      if (p.profit !== null) {
        p.estimatedProfit = !income.settled;
        count++;
      }
    }
    $('#profitStatus').textContent = !catalog.length && !Object.keys(localCosts).length ? 'Chưa tải được bảng giá gốc.' :
      'Đã tính lãi ' + count + '/' + total + ' phiếu' + (unmatched ? ' · ' + unmatched + ' phiếu cần ghép SKU' : '');
  }
  const label = createMoneyLabel('profit', 'printProfit', 'tiền lãi', .74, .025, .19,
    p => money(p.profit));
  const { draw, updateHandle } = label;
  function syncFields() {
    label.syncFields();
    $('#deductAds').checked = !!cfg.deductAds;
    $('#adsFields').hidden = !cfg.deductAds;
    $('#adsPerOrder').value = adsAmount() ? money(adsAmount()) : '';
  }
  function render() {
    const pairs = $('#costPairs');
    pairs.replaceChildren();
    $('#catalogSummary').textContent = 'Giá gốc · ' + draft.length + ' phân loại';
    const unique = new Map();
    for (const p of pages) for (const item of p.compactProducts || []) unique.set(source(item), item);
    if (!unique.size) pairs.textContent = 'Mở PDF có sản phẩm để ghép SKU.';
    const prices = index(draft);
    for (const [id, item] of unique) {
      const label = document.createElement('div');
      label.className = 'cost-pair';
      label.textContent = [item.product, item.variant].filter(Boolean).join(' · ');
      const select = document.createElement('select');
      select.add(new Option('Chưa ghép', ''));
      const words = new Set(clean(item.product + ' ' + item.variant).split(' '));
      const score = r => clean(r[0] + ' ' + r[1]).split(' ').filter(w => words.has(w)).length;
      for (const row of [...draft].sort((a,b) => score(b) - score(a)))
        select.add(new Option(row[0] + ' · ' + row[1] + ' · ' + money(row[2]), target(row)));
      select.value = resolveSku(item, prices, choices);
      if (select.selectedIndex < 0) select.selectedIndex = 0;
      select.onchange = () => { choices[id] = select.value; };
      select.setAttribute('aria-label', 'Ghép SKU · ' + label.textContent);
      const input = document.createElement('input');
      input.inputMode = 'numeric';
      input.placeholder = 'Giá riêng (đ)';
      input.setAttribute('aria-label', 'Giá riêng · ' + label.textContent);
      input.value = edits.get(id) ?? (localCosts[id] ? money(localCosts[id]) : '');
      select.disabled = !!input.value.trim();
      input.oninput = () => {
        edits.set(id, input.value.trim());
        select.disabled = !!input.value.trim();
        input.setCustomValidity('');
      };
      input.onblur = () => {
        const value = parseAmount(input.value);
        if (Number.isSafeInteger(value) && value > 0) input.value = money(value);
      };
      const name = document.createElement('span');
      name.textContent = label.textContent;
      label.replaceChildren(name, select, input);
      pairs.append(label);
    }
  }
  function init() {
    const dialog = $('#costDialog');
    ready = chrome.storage.local.get({ pwCosts: null, pwNganCosts: null, pwNganSync: null, pwProductCosts: {} }).then(async ({ pwCosts, pwNganCosts, pwNganSync, pwProductCosts }) => {
      localCosts = pwProductCosts || {};
      const synced = pwNganSync && pwNganSync.time >= (pwNganCosts?.time || 0);
      lastSync = synced ? pwNganSync.time : 0;
      aliases = pwNganCosts?.aliases || {};
      try {
        catalog = validate((synced ? pwNganSync.rows : pwNganCosts?.rows) ?? await (await fetch('../ngan.local.json')).json());
      } catch {
        catalog = [];
      }
      if (lastSync) $('#costSyncStatus').textContent = 'Đồng bộ lần cuối · ' + new Date(lastSync).toLocaleString('vi-VN');
      const prices = index(catalog);
      // Giữ nguyên bảng Master và từ điển cũ, chỉ kế thừa các cặp còn tồn tại.
      aliases = pwNganCosts?.aliases ?? Object.fromEntries(Object.entries(pwCosts?.aliases || {})
        .filter(([, pair]) => !pair || prices.has(pair)));
      refresh();
      if (incomes.size) await drawOverlays();
    }).catch(() => { $('#profitStatus').textContent = 'Không đọc được bảng giá.'; });
    $('#syncCosts').onclick = syncCosts;
    setInterval(() => {
      if (cfg.printProfit && cfg.compactLayout && pages.length && !document.hidden && !dialog.open) syncCosts();
    }, 300000);
    label.init();
    function applyAds() {
      saveCfg();
      refresh();
      scheduleRedraw();
    }
    $('#deductAds').onchange = e => {
      cfg.deductAds = e.target.checked;
      syncFields();
      applyAds();
    };
    const adsInput = $('#adsPerOrder');
    adsInput.oninput = () => {
      const raw = adsInput.value.trim();
      const amount = Number(raw.replace(/[.,]/g, ''));
      if ((raw && !/^(?:\d+|\d{1,3}(?:\.\d{3})+|\d{1,3}(?:,\d{3})+)$/.test(raw)) || !Number.isSafeInteger(amount)) {
        adsInput.setCustomValidity('Nhập số tiền nguyên không âm, ví dụ 15.000.');
        adsInput.reportValidity();
        return;
      }
      adsInput.setCustomValidity('');
      cfg.adsPerOrder = amount;
      applyAds();
    };
    adsInput.onblur = () => {
      if (!adsInput.validity.valid) toast('Chi phí không hợp lệ. Giữ mức ' + money(adsAmount()) + ' ₫ mỗi đơn.');
      adsInput.setCustomValidity('');
      syncFields();
    };
    $('#printProfit').onchange = async e => {
      cfg.printProfit = e.target.checked;
      syncFields();
      saveCfg();
      if (!cfg.printProfit) PWIncome.stop();
      else if (pages.length) await Promise.all([syncCosts(), PWIncome.start()]);
      drawOverlays();
    };
    $('#editCosts').onclick = async () => {
      await ready;
      if (location.protocol === 'chrome-extension:' && Date.now() - lastSync > 300000) await syncCosts();
      else if (syncing) await syncing;
      openedCatalog = catalog;
      draft = catalog;
      choices = { ...aliases };
      edits = new Map();
      $('#catalogText').value = draft.map(r => r.join('\t')).join('\n');
      $('#catalogSummary').parentElement.open = !catalog.length;
      $('#costError').textContent = '';
      render();
      dialog.showModal();
    };
    $('#cancelCosts').onclick = () => dialog.close();
    $('#applyCatalog').onclick = () => {
      try { draft = parse($('#catalogText').value); render(); $('#costError').textContent = ''; }
      catch (e) { $('#costError').textContent = e.message; }
    };
    $('#saveCosts').onclick = async () => {
      try {
        if (openedCatalog !== catalog) throw Error('Giá vừa cập nhật. Đóng rồi mở lại bảng để ghép SKU.');
        const text = $('#catalogText').value;
        const rows = !catalog.length && !text.trim() ? [] : parse(text);
        if (JSON.stringify(rows) !== JSON.stringify(draft)) {
          draft = rows;
          render();
          throw Error('Bảng giá đã đổi. Kiểm tra ghép SKU rồi lưu lại.');
        }
        const manual = JSON.stringify(rows) !== JSON.stringify(catalog);
        const changes = {};
        if (edits.size) {
          const { pwProductCosts } = await chrome.storage.local.get({ pwProductCosts: {} });
          const next = { ...pwProductCosts };
          for (const [id, raw] of edits) {
            if (!raw) { delete next[id]; continue; }
            const value = parseAmount(raw);
            if (!Number.isSafeInteger(value) || value <= 0) {
              const field = [...dialog.querySelectorAll('#costPairs input')].find(el => el.value.trim() === raw);
              field?.focus();
              field?.setCustomValidity('Nhập giá nguyên dương, ví dụ 85.000.');
              field?.reportValidity();
              throw Error('Giá riêng phải là số nguyên dương.');
            }
            next[id] = value;
          }
          changes.pwProductCosts = next;
        }
        if (rows.length) changes.pwNganCosts = { rows, aliases: choices, time: manual ? Date.now() : lastSync || Date.now() };
        await chrome.storage.local.set(changes);
        localCosts = changes.pwProductCosts ?? localCosts;
        if (manual) {
          lastSync = 0;
          $('#costSyncStatus').textContent = 'Lần đồng bộ tiếp theo sẽ thay giá nhập tay bằng giá từ SPNote.';
        }
        catalog = rows;
        aliases = choices;
        dialog.close();
        refresh();
        await drawOverlays();
      } catch (e) { $('#costError').textContent = e.message; }
    };
  }
  return { init, syncCosts, syncFields, updateHandle, refresh, draw, reset: () => refresh(new Map()), parse, profit, index, source, target };
})();
