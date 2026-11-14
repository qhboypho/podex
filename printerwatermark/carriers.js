'use strict';

// Badge chữ cục bộ, không tải logo hay gửi dữ liệu đơn hàng ra ngoài.
const PWCarriers = (() => {
  const labels = {
    jt: { text: 'J&T', title: 'J&T Express' },
    ghn: { text: 'GHN', title: 'Giao Hàng Nhanh' }
  };
  function detect(text) {
    const normalized = String(text || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/gi, 'd').toLowerCase();
    const compact = normalized.replace(/\s+/g, '');
    const result = [];
    if (/j&t|jnt(?:express)?/.test(compact) || /(?:^|[^a-z0-9])(?:jt|jv)\d{8,22}/i.test(normalized) || /(?:^|[^\d])86\d{10}(?!\d)/.test(normalized)) result.push('jt');
    if (/giaohangnhanh|vngh[a-z0-9]{6,25}/.test(compact) || /(?:^|[^a-z0-9])ghn(?:\b|\d)/i.test(normalized)) result.push('ghn');
    return result;
  }
  return { detect, labels };
})();
