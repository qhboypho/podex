// Chỉ đọc giao diện Seller Center đã đăng nhập. Mỗi lượt dùng tối đa ba tab nền.
const PWIncome = (() => {
  const valid = id => typeof id === 'string' && /^\d{15,22}$/.test(id);
  const urlFor = id => 'https://seller-vn.tiktok.com/order/detail?order_no=' + id + '&shop_region=VN';
  const message = tabId => chrome.tabs.sendMessage(tabId, { type: 'PW_READ_INCOME' }, { frameId: 0 });
  const usable = item => valid(item?.id) && Number.isSafeInteger(item.value) && typeof item.settled === 'boolean';
  const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
  let active, results = new Map();

  function stop() {
    if (active) active.stopped = true;
  }

  function reset() {
    stop();
    active = null;
    results = new Map();
    $('#incomeProgress').hidden = true;
    $('#readIncome').disabled = false;
    $('#readIncome').textContent = 'Đọc thu nhập hàng loạt';
    $('#stopIncome').hidden = true;
    $('#incomeStatus').replaceChildren();
  }

  async function owned(slot) {
    if (slot.tabId == null) return false;
    const tab = await chrome.tabs.get(slot.tabId).catch(() => null);
    if (!tab || tab.active || (tab.pendingUrl || tab.url) !== slot.url) {
      slot.tabId = null;
      return false;
    }
    return true;
  }

  async function release(slot) {
    if (await owned(slot)) await chrome.tabs.remove(slot.tabId).catch(() => {});
    slot.tabId = null;
  }

  async function readOne(job, slot, id) {
    const url = urlFor(id);
    if (slot.tabId != null && !await owned(slot)) {
      job.reason = 'Tab nền đã chuyển trang hoặc được mở. Kiểm tra đăng nhập TikTok Shop.';
      job.stopped = true;
      return;
    }
    if (job.stopped) return;
    if (slot.tabId == null) {
      const tab = await chrome.tabs.create({ url, active: false });
      slot.tabId = tab.id;
    } else {
      await chrome.tabs.update(slot.tabId, { url });
    }
    slot.url = url;
    const until = Date.now() + 15000;
    while (!job.stopped && Date.now() < until) {
      // Tab có thể còn trả lời bằng nội dung của đơn trước khi chuyển trang.
      const item = await message(slot.tabId).catch(() => null);
      if (usable(item) && item.id === id) return item;
      await sleep(450);
    }
  }

  function report(job, finished = false) {
    if (active !== job) return;
    const missing = job.ids.filter(id => !results.has(id) || results.get(id).conflict);
    const summary = 'Thu nhập ' + (job.ids.length - missing.length) + '/' + job.ids.length;
    const badge = $('#incomeProgress');
    badge.hidden = !job.ids.length || (finished && !missing.length);
    badge.textContent = finished ? summary + (missing.length ? ' · Còn thiếu ' + missing.length : '') : summary + ' · Đã kiểm tra ' + job.done;
    const status = $('#incomeStatus');
    status.textContent = badge.textContent + (job.reason ? '. ' + job.reason : '');
    if (!finished) return;
    if (!job.ids.length) status.textContent = 'Không tìm thấy ID đơn trên phiếu gọn.';
    if (missing.length) {
      const list = document.createElement('details');
      const title = document.createElement('summary');
      title.textContent = 'Xem ID thiếu hoặc có số liệu khác nhau';
      list.append(title, document.createTextNode(missing.join(', ')));
      status.append(list);
    }
    const details = document.createElement('details');
    const summaryEl = document.createElement('summary');
    summaryEl.textContent = 'Đối chiếu thu nhập TikTok';
    details.append(summaryEl);
    for (const item of results.values()) {
      if (item.conflict) continue;
      const row = document.createElement('div');
      row.textContent = item.id + ' · ' + (item.settled ? 'Đã quyết toán ' : 'Ước tính ') + item.value.toLocaleString('vi-VN');
      details.append(row);
    }
    if (details.children.length > 1) status.append(details);
    $('#readIncome').textContent = missing.length ? 'Đọc lại đơn còn thiếu' : 'Cập nhật thu nhập hàng loạt';
  }

  async function run(job) {
    const ids = new Set(job.ids);
    const tabs = await chrome.tabs.query({ url: ['https://seller-vn.tiktok.com/order/detail*', 'https://seller.tiktok.com/order/detail*'] });
    const replies = await Promise.allSettled(tabs.map(tab => message(tab.id)));
    if (job.stopped) return;
    for (const { value: item } of replies) {
      if (!usable(item) || !ids.has(item.id)) continue;
      const prev = results.get(item.id);
      if (!prev || (item.settled && !prev.settled)) results.set(item.id, item);
      else if (prev.settled === item.settled && prev.value !== item.value) prev.conflict = true;
    }
    const queue = job.ids.filter(id => !results.has(id));
    job.done = ids.size - queue.length;
    report(job);
    let next = 0, failures = 0;
    async function worker() {
      const slot = {};
      job.slots.add(slot);
      try {
        while (!job.stopped && next < queue.length) {
          const id = queue[next++];
          const item = await readOne(job, slot, id);
          if (job.stopped) break;
          if (item) {
            results.set(id, item);
            failures = 0;
          } else if (++failures >= 3) {
            job.reason = 'Nhiều đơn liên tiếp không đọc được. Kiểm tra đăng nhập hoặc xác minh trên TikTok Shop.';
            job.stopped = true;
          }
          job.done++;
          report(job);
        }
      } catch {
        job.reason = 'Không mở được tab chi tiết TikTok Shop.';
        job.stopped = true;
      } finally {
        await release(slot);
        job.slots.delete(slot);
      }
    }
    await Promise.all(Array.from({length: Math.min(queue.length, 3)}, worker));
  }

  function start() {
    if (active) return active.promise;
    const ids = [...new Set(pages.filter(p => p.hasShippingLayout && valid(p.orderId)).map(p => p.orderId))];
    const job = active = { ids, done: 0, stopped: false, slots: new Set() };
    if (ids.every(id => results.has(id) && !results.get(id).conflict)) results = new Map();
    for (const [id, item] of results) if (item.conflict) results.delete(id);
    $('#readIncome').disabled = true;
    $('#stopIncome').hidden = false;
    report(job);
    job.promise = run(job).catch(() => {
      job.reason = 'Không đọc được tab TikTok Shop.';
    }).then(async () => {
      if (active !== job) return;
      report(job, true);
      $('#readIncome').disabled = false;
      $('#stopIncome').hidden = true;
      active = null;
      for (const p of pages) {
        const item = results.get(p.orderId);
        if (!item?.conflict && Number.isSafeInteger(item?.orderTotal)) {
          p.detailTotal = item.orderTotal;
          p.orderTotal = item.orderTotal;
        }
      }
      if (cfg.showOrderTotal) updateTotalStatus(ids, true);
      PWProfit.refresh(results);
      await drawOverlays();
    });
    return job.promise;
  }

  async function beforeOutput(selected) {
    if (!cfg.printProfit || !cfg.compactLayout) return true;
    const version = progressiveRenderId;
    if (active) {
      toast('Đang đợi thu nhập. Có thể bấm Dừng trong Watermark để in phần đã đọc.');
      await active.promise;
    }
    if (version !== progressiveRenderId) return false;
    const synced = await PWProfit.syncCosts();
    if (version !== progressiveRenderId) return false;
    const missing = selected.filter(p => p.hasShippingLayout && !Number.isSafeInteger(p.profit)).length;
    const warnings = [];
    if (!synced) warnings.push('Chưa đồng bộ được giá gốc. Giá đã lưu có thể đã cũ.');
    if (missing) warnings.push('Có ' + missing + ' phiếu thiếu thu nhập hoặc giá gốc sẽ để trống lãi.');
    return !warnings.length || confirm(warnings.join('\n') + '\nTiếp tục xuất?');
  }
  window.addEventListener('pagehide', () => {
    stop();
    if (active) for (const slot of active.slots) release(slot);
  });
  return { start, reset, stop, beforeOutput };
})();
