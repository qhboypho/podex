const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const context = {};
vm.createContext(context);
vm.runInContext(fs.readFileSync(path.join(__dirname, '../carriers.js'), 'utf8') + '\nglobalThis.detect = PWCarriers.detect;', context);
const detect = s => Array.from(context.detect(s));
test('J&T, GHN and mixed files show distinct carrier badges', () => {
  assert.deepEqual(detect('862756496234'), ['jt']);
  assert.deepEqual(detect('VNGH80600681319'), ['ghn']);
  assert.deepEqual(detect('862756496234 VNGH80600681319'), ['jt', 'ghn']);
  assert.deepEqual(detect('Giao Hàng Nhanh'), ['ghn']);
  assert.deepEqual(detect('J & T Express'), ['jt']);
});
test('compact old search index works without confusing Giao Nhanh 24H or Order ID with GHN/J&T', () => {
  assert.deepEqual(detect('VET862756496234COD340'), ['jt']);
  assert.deepEqual(detect('GiaoNhanh24H Order ID: 587186123456789012'), []);
  assert.deepEqual(detect('Order ID: 587160237256705722'), []);
});
