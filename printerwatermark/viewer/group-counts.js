'use strict';

const PWGroupCounts = (() => {
  function build(pages, cleanSku, rankSize) {
    const normalize = value => String(value || '').normalize('NFC').replace(/\s+/g, ' ').trim().toLowerCase();
    const groups = new Map();
    const primaryByOrder = new Map();
    for (const [index, page] of pages.entries()) {
      const perPage = new Map();
      const order = page.orderId || 'page:' + index;
      const orderKey = JSON.stringify([normalize(page.carrier), order]);
      // Mỗi đơn chỉ dùng sản phẩm đầu tiên; các dòng sau vẫn được in nhưng không góp tổng.
      for (const row of (page.groupCountRows || []).slice(0, 1)) {
        const product = normalize(row.product), sku = normalize(cleanSku(row.variant || '', row.size));
        const size = normalize(row.size), qty = Number(row.qty);
        if (!product || !sku || !size || size === '—' || !Number.isFinite(qty) || qty <= 0) continue;
        const rank = rankSize(row.size);
        // Tách hãng giống thứ tự gom phiếu; không cộng SKU của GHN vào nhóm J&T.
        const key = JSON.stringify([normalize(page.carrier), product, sku, rank < 500 ? rank : size]);
        if (primaryByOrder.has(orderKey) && primaryByOrder.get(orderKey) !== key) continue;
        primaryByOrder.set(orderKey, key);
        perPage.set(key, (perPage.get(key) || 0) + qty);
      }
      for (const [key, qty] of perPage) {
        if (!groups.has(key)) groups.set(key, { first: page, last: page, orders: new Map() });
        const group = groups.get(key);
        if (!group.orders.has(order)) group.last = page;
        // Trang nối tiếp có thể lặp thông tin một SKU: không đếm một đơn hai lần.
        group.orders.set(order, Math.max(group.orders.get(order) || 0, qty));
      }
    }
    const result = new Map();
    for (const group of groups.values()) {
      const total = [...group.orders.values()].reduce((sum, qty) => sum + qty, 0);
      if (total < 3) continue;
      for (const page of new Set([group.first, group.last])) {
        if (!result.has(page)) result.set(page, []);
        result.get(page).push(total);
      }
    }
    return result;
  }
  return { build };
})();
