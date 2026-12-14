const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const context = {};
vm.createContext(context);
vm.runInContext(fs.readFileSync(path.join(__dirname, '../viewer/config-store.js'), 'utf8') + '\nglobalThis.store = PWConfigStore;', context);
const copy = v => JSON.parse(JSON.stringify(v));
function fixture() {
  let data = { wmConfig: { groupCountX: 10, groupCountY: 75, sizeBadge: { x: 10, y: 90, fontSize: 26 }, layers: [{ id: 'old', rotation: 30 }], unknown: 'keep' }, tg: { token: 'fixture' } }, writes = 0, fail = false, chain = Promise.resolve();
  const storage = { get: async defaults => copy({ ...defaults, ...data }), set: async values => { if (fail) throw Error('write failed'); writes++; Object.assign(data, copy(values)); } };
  const locks = { request: (_, action) => { const next = chain.then(action); chain = next.catch(() => {}); return next; } };
  const open = () => { const cfg = copy(data.wmConfig); return { cfg, store: context.store.create({ storage, locks, getConfig: () => cfg }) }; };
  return { storage, locks, open, data: () => data, writes: () => writes, fail: v => { fail = v; } };
}
test('an unchanged older tab cannot reset a newly saved group-count position when closed', async () => {
  const f = fixture(), old = f.open(), edited = f.open();
  edited.cfg.groupCountX = 34; edited.cfg.groupCountY = 62;
  await edited.store.save(); await old.store.flush();
  assert.equal(f.data().wmConfig.groupCountX, 34); assert.equal(f.data().wmConfig.groupCountY, 62);
  assert.equal(f.writes(), 1);
});
test('two tabs merge independent nested settings while preserving unknown/private fields', async () => {
  const f = fixture(), a = f.open(), b = f.open();
  a.cfg.sizeBadge.x = 20; b.cfg.sizeBadge.fontSize = 44;
  await Promise.all([a.store.save(), b.store.save()]);
  assert.deepEqual(f.data().wmConfig.sizeBadge, { x: 20, y: 90, fontSize: 44 });
  assert.equal(f.data().wmConfig.unknown, 'keep'); assert.equal(f.data().tg.token, 'fixture');
  assert.deepEqual(f.data().wmConfig.layers, [{ id: 'old', rotation: 30 }]);
});
test('a newly opened viewer reads after all previously requested saves, with no debounce delay', async () => {
  const f = fixture(), a = f.open();
  a.cfg.groupCountX = 20; a.store.save();
  a.cfg.groupCountY = 45; a.store.save();
  const loaded = await context.store.read(f.storage, f.locks);
  assert.equal(loaded.wmConfig.groupCountX, 20); assert.equal(loaded.wmConfig.groupCountY, 45);
});
test('a failed save is reported and retried without losing changes', async () => {
  const f = fixture(), a = f.open(); f.fail(true);
  a.cfg.groupCountX = 88;
  assert.equal(await a.store.save(), false);
  f.fail(false); assert.equal(await a.store.flush(), true);
  assert.equal(f.data().wmConfig.groupCountX, 88);
});
test('explicit import/reset can restore values equal to a stale tab baseline', async () => {
  const f = fixture(), old = f.open(), other = f.open();
  other.cfg.groupCountX = 99; await other.store.save();
  await old.store.replace();
  assert.equal(f.data().wmConfig.groupCountX, 10);
  assert.equal(f.data().tg.token, 'fixture');
});
