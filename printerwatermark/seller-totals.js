// Chỉ giữ tổng tiền của các thẻ đơn đã hiện trong tab Seller Center này.
(() => {
  const cache = new Map();
  let timer, enabled = false;
  const idPattern = /ID\s*đơn\s*hàng\s*[:：]?\s*(\d{15,22})(?!\d)/gi;
  const pricePattern = /(?:^|[^\d.,])(\d{1,3}(?:[.,]\d{3})+|\d+)\s*(?:₫|đ|VND)/giu;
  const payment = /thanh\s*toán|đã\s*trả|trả\s*trước|\bCOD\b|tiền mặt|ví điện tử|chuyển khoản/i;

  // Seller Center dùng chung một bảng, hàng ID và hàng thanh toán là hai tr khác nhau.
  function scanTables(record) {
    for (const table of document.querySelectorAll('table')) {
      let current = '';
      const totals = new Map();
      for (const row of table.rows) {
        const links = row.querySelectorAll('a[href*="order_no="]');
        if (links.length || /ID\s*đơn\s*hàng/i.test(row.textContent)) {
          current = '';
          if (links.length !== 1) continue;
          const id = new URL(links[0].href).searchParams.get('order_no');
          if (!/^\d{15,22}$/.test(id) || links[0].innerText.trim() !== id) continue;
          current = id;
        }
        if (!current || !row.getClientRects().length) continue;
        for (const cell of row.cells) {
          const text = cell.innerText.trim();
          if (!payment.test(text)) continue;
          const prices = [...text.matchAll(pricePattern)];
          if (!prices.length) continue;
          const value = Number(prices[0][1].replace(/[.,]/g, ''));
          const conflict = totals.has(current) && totals.get(current) !== value;
          totals.set(current, prices.length === 1 && Number.isSafeInteger(value) && !conflict ? value : null);
        }
      }
      for (const [id, value] of totals) record(id, value);
    }
  }

  function scan(force = false) {
    clearTimeout(timer);
    if ((!enabled && !force) || !document.body) return;
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    const seen = new Set();
    const changes = [];
    const tableIds = new Set();
    function record(id, value) {
      const old = cache.get(id);
      if (!old || old.value !== value || Date.now() - old.time > 600000) {
        cache.set(id, { value, time: Date.now() });
        changes.push([id, value]);
      }
    }
    scanTables((id, value) => {
      tableIds.add(id);
      record(id, value);
    });
    while (walker.nextNode()) {
      if (!/\d{15,22}|ID\s*đơn/i.test(walker.currentNode.data)) continue;
      let el = walker.currentNode.parentElement;
      if (el.closest('table') && tableIds.has(walker.currentNode.data.trim())) continue;
      while (el && el !== document.body && !seen.has(el)) {
        seen.add(el);
        const raw = el.textContent;
        if (raw.length > 30000) break;
        if (/ID\s*đơn\s*hàng/i.test(raw)) {
          if (!el.getClientRects().length) { el = el.parentElement; continue; }
          const text = (el.innerText || '').replace(/[\u200b-\u200d\ufeff]/g, '');
          const ids = [...text.matchAll(idPattern)];
          if (ids.length > 1) break;
          let prices = [...text.matchAll(pricePattern)];
          if (ids.length === 1 && prices.length && payment.test(text)) {
            const id = ids[0][1];
            if (prices.length > 1) {
              const nearPayment = prices.filter(m => {
                const before = text.slice(0, m.index + 1).split('\n').pop().trim();
                const after = text.slice(m.index + m[0].length).trimStart();
                return !before && after.search(payment) === 0;
              });
              if (nearPayment.length === 1) prices = nearPayment;
            }
            const amount = Number(prices[0][1].replace(/[.,]/g, ''));
            const value = prices.length === 1 && Number.isSafeInteger(amount) ? amount : null;
            if (!tableIds.has(id)) record(id, value);
            break;
          }
        }
        el = el.parentElement;
      }
    }
    for (const [id, entry] of cache) if (Date.now() - entry.time > 30 * 60000) cache.delete(id);
    if (changes.length && chrome.runtime.sendMessage) {
      chrome.runtime.sendMessage({ type: 'PW_CACHE_TOTALS', changes }).catch(() => {});
    }
  }

  const observer = new MutationObserver(() => {
    clearTimeout(timer);
    timer = setTimeout(scan, 350);
  });
  document.addEventListener('click', event => {
    if (enabled && /in đơn|vận chuyển|in phiếu|in tem|^in$/i.test(event.target.innerText || '')) scan();
  }, true);
  function configure(config) {
    const active = !!config?.showOrderTotal && config.compactLayout !== false;
    if (active === enabled) return;
    enabled = active;
    if (enabled) {
      observer.observe(document.body, { childList: true, subtree: true, characterData: true });
      scan();
    } else {
      observer.disconnect();
      cache.clear();
    }
  }
  chrome.storage.local.get({ wmConfig: {} }).then(data => configure(data.wmConfig));
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && changes.wmConfig) configure(changes.wmConfig.newValue);
  });
  function detailTotal(id, lines) {
    const end = lines.indexOf('Số tiền bạn kiếm được');
    const section = lines.slice(0, end < 0 ? lines.length : end).join('\n');
    if (!lines.includes(id)) return;
    const amounts = [...section.matchAll(/^Tổng cộng\s+(\d{1,3}(?:[.,]\d{3})*|\d+)\s*(?:₫|đ|VND)$/gmi)];
    if (amounts.length !== 1) return;
    const value = Number(amounts[0][1].replace(/[.,]/g, ''));
    if (Number.isSafeInteger(value)) return value;
  }
  chrome.runtime.onMessage.addListener((msg, sender, respond) => {
    if (msg?.type === 'PW_READ_INCOME' && sender.id === chrome.runtime.id) {
      const id = new URLSearchParams(location.search).get('order_no');
      if (location.pathname !== '/order/detail' || !/^\d{15,22}$/.test(id)) return respond(null);
      const lines = document.body.innerText.split('\n').map(s => s.trim());
      const start = lines.indexOf('Số tiền bạn kiếm được');
      if (start < 0 || !lines.slice(0, start).includes(id)) return respond(null);
      const section = lines.slice(start + 1, start + 9).join('\n');
      const matches = [...section.matchAll(/^(Thu nhập ước tính|Đã quyết toán vào \d{1,2}\/\d{1,2}\/\d{4})\s+(-?\d{1,3}(?:\.\d{3})*|-?\d+)\s*[₫đ]$/gmi)];
      if (matches.length !== 1) return respond(null);
      const [, label, amount] = matches[0];
      const value = Number(amount.replaceAll('.', ''));
      return respond(Number.isSafeInteger(value) ? { id, value, settled: /^Đã/i.test(label), orderTotal: detailTotal(id, lines) } : null);
    }
    if (msg?.type !== 'PW_READ_TOTALS' || sender.id !== chrome.runtime.id || !Array.isArray(msg.ids)) return;
    if (location.pathname === '/order/detail') {
      const id = new URLSearchParams(location.search).get('order_no');
      const total = msg.ids.includes(id) && detailTotal(id, document.body.innerText.split('\n').map(s => s.trim()));
      return respond(Number.isSafeInteger(total) ? [[id, total]] : []);
    }
    scan(true);
    respond(msg.ids.filter(id => cache.has(id)).map(id => [id, cache.get(id).value]));
  });
})();
