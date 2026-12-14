'use strict';

// Lưu phần thay đổi thay vì ghi cả snapshot cũ của từng tab lên wmConfig.
const PWConfigStore = (() => {
  const clone = value => JSON.parse(JSON.stringify(value));
  const object = value => value && typeof value === 'object' && !Array.isArray(value);
  function changes(before, after, path = []) {
    if (JSON.stringify(before) === JSON.stringify(after)) return [];
    if (!object(before) || !object(after)) return [{ path, value: after, remove: after === undefined }];
    return [...new Set([...Object.keys(before), ...Object.keys(after)])].flatMap(key => changes(before[key], after[key], [...path, key]));
  }
  function apply(target, patch) {
    for (const change of patch) {
      let parent = target;
      for (const key of change.path.slice(0, -1)) {
        if (!object(parent[key])) parent[key] = {};
        parent = parent[key];
      }
      const key = change.path[change.path.length - 1];
      if (change.remove) delete parent[key];
      else parent[key] = clone(change.value);
    }
    return target;
  }
  const browserLocks = () => typeof navigator !== 'undefined' ? navigator.locks : null;
  const locked = (locks, action) => locks ? locks.request('pw_wm_config', action) : action();
  async function read(storage, locks = browserLocks()) {
    return locked(locks, () => storage.get({ wmConfig: null }));
  }
  function create({ storage, getConfig, onStatus = () => {}, locks = browserLocks() }) {
    let baseline = clone(getConfig()), pending = Promise.resolve(true), retry = [];
    function enqueue(patch, snapshot) {
      onStatus('saving');
      const write = async () => {
        const operations = [...retry, ...patch];
        if (!operations.length) return true;
        try {
          const stored = await storage.get({ wmConfig: null });
          const latest = stored.wmConfig && object(stored.wmConfig) ? clone(stored.wmConfig) : clone(snapshot);
          await storage.set({ wmConfig: apply(latest, operations) });
          retry = [];
          onStatus('saved');
          return true;
        } catch (error) {
          retry = operations;
          onStatus('error', error);
          return false;
        }
      };
      // Đăng ký lock ngay khi người dùng chỉnh, để tab mới đọc sau tất cả lượt lưu đã yêu cầu.
      pending = locks ? locked(locks, write) : pending.then(write);
      return pending;
    }
    function save() {
      const snapshot = clone(getConfig()), patch = changes(baseline, snapshot);
      baseline = snapshot;
      if (!patch.length) return pending;
      return enqueue(patch, snapshot);
    }
    async function flush() {
      await save();
      if (retry.length) return enqueue([], clone(getConfig()));
      return pending;
    }
    function replace() {
      const snapshot = clone(getConfig());
      baseline = snapshot;
      return enqueue(changes({}, snapshot), snapshot);
    }
    return { save, flush, replace };
  }
  return { create, read };
})();
