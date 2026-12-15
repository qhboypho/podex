(() => {
  if (location.protocol !== 'chrome-extension:') return;
  const box = document.getElementById('pwUpdates');
  const current = chrome.runtime.getManifest().version;
  const repo = 'qhboypho/podex';
  const key = 'pwReleaseCheck';
  const prefix = 'printerwatermark-v';
  const valid = v => typeof v === 'string' && /^\d{1,5}(?:\.\d{1,5}){2,3}$/.test(v);
  function newer(a, b) {
    if (!valid(a)) return false;
    const left = a.split('.').map(Number), right = b.split('.').map(Number);
    for (let i = 0; i < 4; i++) {
      const delta = (left[i] || 0) - (right[i] || 0);
      if (delta) return delta > 0;
    }
    return false;
  }
  function zip(v) {
    return 'https://github.com/' + repo + '/releases/download/' + prefix + v + '/printerwatermark-' + v + '.zip';
  }
  box.innerHTML = '<div class="update-row"><strong></strong><button type="button">Kiểm tra cập nhật</button></div>' +
    '<div role="status"></div><a hidden target="_blank" rel="noopener noreferrer"></a>' +
    '<div hidden>In xong rồi giải nén đè vào đúng thư mục đang cài. Vào chrome://extensions và bấm Tải lại. Đừng gỡ tiện ích để tránh mất dữ liệu.</div>';
  box.querySelector('strong').textContent = 'Phiên bản ' + current;
  const button = box.querySelector('button'), status = box.querySelector('[role=status]');
  const link = box.querySelector('a');
  function show(version) {
    const available = newer(version, current);
    link.hidden = box.lastElementChild.hidden = !available;
    if (available) {
      link.href = zip(version);
      link.textContent = 'Tải bản mới ' + version + ' (.zip)';
    }
    chrome.action.setBadgeText({text: available ? 'Mới' : ''}).catch(() => {});
  }
  async function check(force) {
    button.disabled = true;
    try {
      const cached = (await chrome.storage.local.get(key))[key];
      show(cached?.version);
      if (!force && cached && Date.now() - cached.time < (cached.failed ? 900000 : 21600000)) return;
      status.textContent = 'Đang kiểm tra…';
      let version = '';
      try {
        const response = await fetch('https://api.github.com/repos/' + repo + '/releases?per_page=100', {
          credentials:'omit', redirect:'error', referrerPolicy:'no-referrer', cache:'no-store', signal:AbortSignal.timeout(8000)
        });
        if (!response.ok) throw Error();
        for (const release of await response.json()) {
          if (release.draft || release.prerelease || !release.tag_name?.startsWith(prefix)) continue;
          const v = release.tag_name.slice(prefix.length);
          if (newer(v, version || '0') && release.assets?.some(a => a.browser_download_url === zip(v))) version = v;
        }
      } catch {
        await chrome.storage.local.set({[key]: {version:cached?.version || '', time:Date.now(), failed:true}});
        status.textContent = 'Chưa kết nối được GitHub. Thử lại sau.';
        return;
      }
      await chrome.storage.local.set({[key]: {version, time:Date.now()}});
      show(version);
      status.textContent = force && link.hidden ? (version ? 'Không có bản mới hơn.' : 'Chưa có bản phát hành trên GitHub.') : '';
    } catch {
      status.textContent = 'Không lưu được thông tin cập nhật.';
    } finally {
      button.disabled = false;
    }
  }
  button.onclick = () => check(true);
  check(false);
})();
