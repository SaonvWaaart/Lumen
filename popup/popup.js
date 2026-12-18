const FALLBACK_SETTINGS = {
  adblock: { enabled: true, cosmetic: true, videoSkip: true, textDetect: true, custom: true },
  whitelist: [],
  customRules: []
};

const isExtensionEnv = typeof chrome !== 'undefined' && Boolean(chrome.runtime && chrome.runtime.id);

let currentSettings = structuredClone(FALLBACK_SETTINGS);
let activeTabId = null;
let currentHost = 'example.com';

const $ = (id) => document.getElementById(id);

function sendRuntime(msg) {
  if (!isExtensionEnv) return Promise.resolve({ ok: true, settings: currentSettings });
  return new Promise((resolve) => {
    chrome.runtime.sendMessage(msg, (res) => {
      if (chrome.runtime.lastError) resolve({ ok: false });
      else resolve(res || { ok: false });
    });
  });
}

function pinSummary(pin) {
  if (globalThis.LumenAdEngine) return globalThis.LumenAdEngine.formatPin(pin);
  return pin ? '已固定参数' : '未固定参数 · 相同模板全部屏蔽';
}

function renderCustomRules() {
  const list = $('customRuleList');
  list.replaceChildren();
  if (!currentHost) {
    const empty = document.createElement('div');
    empty.className = 'rule-empty';
    empty.textContent = '打开普通网页后可以点选本站元素';
    list.appendChild(empty);
    return;
  }
  const rules = (currentSettings.customRules || [])
    .filter((rule) => rule && rule.host === currentHost)
    .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
  if (!rules.length) {
    const empty = document.createElement('div');
    empty.className = 'rule-empty';
    empty.textContent = '这个网站还没有自定义模板';
    list.appendChild(empty);
    return;
  }
  rules.forEach((rule) => {
    const row = document.createElement('div');
    row.className = 'rule';
    const text = document.createElement('div');
    text.className = 'rule-text';
    const title = document.createElement('span');
    title.className = 'rule-title';
    title.textContent = rule.selector || '模板';
    title.title = rule.selector || '';
    const sub = document.createElement('span');
    sub.className = 'rule-sub';
    sub.textContent = pinSummary(rule.pin);
    text.append(title, sub);
    const del = document.createElement('button');
    del.type = 'button';
    del.className = 'rule-del';
    del.textContent = '移除';
    del.addEventListener('click', () => removeCustomRule(rule.id));
    row.append(text, del);
    list.appendChild(row);
  });
}

function renderSettings() {
  const { adblock, whitelist } = currentSettings;
  const paused = Boolean(currentHost && whitelist.includes(currentHost));
  const enabled = Boolean(adblock.enabled);

  $('adblockEnabled').checked = enabled;
  $('adCosmetic').checked = Boolean(adblock.cosmetic);
  $('adVideoSkip').checked = Boolean(adblock.videoSkip);
  $('adTextDetect').checked = adblock.textDetect !== false;
  $('adCustom').checked = adblock.custom !== false;
  $('pickElementBtn').disabled = !currentHost;
  $('domainText').textContent = currentHost || '系统页面';

  const pill = $('whitelistBtn');
  pill.classList.toggle('paused', paused);
  pill.textContent = paused ? '恢复保护' : '本站放行';

  const status = $('statusLine');
  if (!currentHost) status.textContent = '此页面无法屏蔽';
  else if (paused) status.textContent = '本站已放行';
  else if (!enabled) status.textContent = '屏蔽已关闭';
  else status.textContent = '正在净化此页';

  renderCustomRules();
}

function showPickHint(message) {
  const hint = $('pickHint');
  hint.hidden = !message;
  hint.textContent = message || '';
}

let saveTimer = null;
function scheduleSave() {
  renderSettings();
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    sendRuntime({ type: 'LUMEN_UPDATE_SETTINGS', settings: currentSettings });
  }, 60);
}

async function removeCustomRule(id) {
  if (!isExtensionEnv) {
    currentSettings.customRules = (currentSettings.customRules || []).filter((rule) => rule.id !== id);
    renderSettings();
    return;
  }
  const res = await sendRuntime({ type: 'LUMEN_REMOVE_CUSTOM_RULE', id });
  if (res?.ok && res.settings) {
    currentSettings = res.settings;
    renderSettings();
  }
}

async function startElementPicker() {
  showPickHint('');
  if (!isExtensionEnv || activeTabId === null || !currentHost) {
    showPickHint('请在普通网页上打开弹窗后再点选。');
    return;
  }
  const askPicker = () => new Promise((resolve) => {
    chrome.tabs.sendMessage(activeTabId, { type: 'LUMEN_START_PICKER' }, { frameId: 0 }, (res) => {
      if (chrome.runtime.lastError) resolve({ ok: false });
      else resolve(res || { ok: false });
    });
  });
  let res = await askPicker();
  if (!res?.ok) {
    try {
      await chrome.scripting.executeScript({
        target: { tabId: activeTabId, frameIds: [0] },
        files: ['content/ad_engine.js', 'content/ad_cosmetic.js']
      });
      res = await askPicker();
    } catch {
      res = { ok: false };
    }
  }
  if (!res?.ok) {
    showPickHint('当前页面无法点选。请刷新后再试。');
    return;
  }
  window.close();
}

function bindEvents() {
  $('adblockEnabled').addEventListener('change', (event) => {
    currentSettings.adblock.enabled = event.target.checked;
    scheduleSave();
  });
  $('adCosmetic').addEventListener('change', (event) => {
    currentSettings.adblock.cosmetic = event.target.checked;
    scheduleSave();
  });
  $('adVideoSkip').addEventListener('change', (event) => {
    currentSettings.adblock.videoSkip = event.target.checked;
    scheduleSave();
  });
  $('adTextDetect').addEventListener('change', (event) => {
    currentSettings.adblock.textDetect = event.target.checked;
    scheduleSave();
  });
  $('adCustom').addEventListener('change', (event) => {
    currentSettings.adblock.custom = event.target.checked;
    scheduleSave();
  });
  $('pickElementBtn').addEventListener('click', startElementPicker);
  $('whitelistBtn').addEventListener('click', () => {
    if (!currentHost) return;
    const idx = currentSettings.whitelist.indexOf(currentHost);
    if (idx >= 0) currentSettings.whitelist.splice(idx, 1);
    else currentSettings.whitelist.push(currentHost);
    scheduleSave();
  });
  $('resetBtn').addEventListener('click', async () => {
    const res = await sendRuntime({ type: 'LUMEN_RESET_SETTINGS' });
    if (res?.ok && res.settings) {
      currentSettings = res.settings;
      renderSettings();
    }
  });
}

async function pollStats() {
  if (!isExtensionEnv) {
    $('netBlockedVal').textContent = '12';
    $('cosBlockedVal').textContent = '4';
    return;
  }
  const res = await sendRuntime({ type: 'LUMEN_GET_TAB_STATS', tabId: activeTabId });
  if (res?.ok && res.stats) {
    $('netBlockedVal').textContent = String(res.stats.networkBlocked || 0);
    $('cosBlockedVal').textContent = String(res.stats.cosmeticBlocked || 0);
  }
}

async function init() {
  bindEvents();
  if (isExtensionEnv) {
    try {
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      if (tab) {
        activeTabId = tab.id;
        currentHost = tab.url && /^https?:\/\//.test(tab.url) ? new URL(tab.url).hostname : '';
      }
    } catch {
      currentHost = '';
    }
    const res = await sendRuntime({ type: 'LUMEN_GET_SETTINGS' });
    if (res?.ok && res.settings) currentSettings = res.settings;
  }
  renderSettings();
  await pollStats();
  if (isExtensionEnv) setInterval(pollStats, 500);
}

document.addEventListener('DOMContentLoaded', init);
