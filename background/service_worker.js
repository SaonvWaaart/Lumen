/**
 * Lumen background service worker.
 * Settings, declarativeNetRequest rules, per-site allowlist, and custom templates.
 */
importScripts('../content/ad_engine.js');

const AdEngine = globalThis.LumenAdEngine;

const DEFAULT_SETTINGS = {
  adblock: {
    enabled: true,
    cosmetic: true,
    videoSkip: true,
    textDetect: true,
    custom: true
  },
  whitelist: [],
  customRules: []
};

const RULESET_ID = 'ad_ruleset';
const tabStats = new Map();

function getOrCreateStats(tabId) {
  if (!tabStats.has(tabId)) {
    tabStats.set(tabId, { networkBlocked: 0, cosmeticBlocked: 0 });
  }
  return tabStats.get(tabId);
}

function normalizeSettings(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  return {
    adblock: { ...DEFAULT_SETTINGS.adblock, ...(src.adblock || {}) },
    whitelist: Array.isArray(src.whitelist) ? src.whitelist : [],
    customRules: AdEngine.sanitizeRules(src.customRules)
  };
}

async function loadSettings() {
  const res = await chrome.storage.local.get('settings');
  if (!res.settings) {
    const fresh = structuredClone(DEFAULT_SETTINGS);
    await chrome.storage.local.set({ settings: fresh });
    return fresh;
  }
  return normalizeSettings(res.settings);
}

async function syncDnrRules(settings) {
  try {
    await chrome.declarativeNetRequest.updateEnabledRulesets({
      enableRulesetIds: settings.adblock.enabled ? [RULESET_ID] : [],
      disableRulesetIds: settings.adblock.enabled ? [] : [RULESET_ID]
    });

    const existing = await chrome.declarativeNetRequest.getDynamicRules();
    const removeRuleIds = existing.map((rule) => rule.id);
    const addRules = settings.whitelist
      .filter((host) => typeof host === 'string' && host.trim().length > 0)
      .slice(0, 100)
      .map((host, idx) => ({
        id: 1000 + idx,
        priority: 100,
        action: { type: 'allowAllRequests' },
        condition: {
          urlFilter: `||${host.trim()}^`,
          resourceTypes: ['main_frame', 'sub_frame']
        }
      }));

    await chrome.declarativeNetRequest.updateDynamicRules({ removeRuleIds, addRules });
  } catch (err) {
    console.warn('[Lumen] DNR sync warning:', err);
  }
}

async function broadcastSettings(settings) {
  const tabs = await chrome.tabs.query({});
  for (const tab of tabs) {
    if (tab.id && tab.url && !tab.url.startsWith('chrome://')) {
      chrome.tabs.sendMessage(tab.id, { type: 'LUMEN_SETTINGS_UPDATED', settings }).catch(() => {});
    }
  }
}

async function persistSettings(next) {
  await chrome.storage.local.set({ settings: next });
  await syncDnrRules(next);
  await broadcastSettings(next);
  return next;
}

chrome.runtime.onInstalled.addListener(async () => {
  const settings = await loadSettings();
  await syncDnrRules(settings);
});

chrome.runtime.onStartup.addListener(async () => {
  const settings = await loadSettings();
  await syncDnrRules(settings);
});

if (chrome.declarativeNetRequest?.onRuleMatchedDebug) {
  chrome.declarativeNetRequest.onRuleMatchedDebug.addListener((info) => {
    const tabId = info?.request?.tabId;
    if (typeof tabId === 'number' && tabId >= 0 && info?.rule?.rulesetId === RULESET_ID) {
      getOrCreateStats(tabId).networkBlocked += 1;
    }
  });
}

chrome.tabs.onUpdated.addListener((tabId, changeInfo) => {
  if (changeInfo.status === 'loading') {
    tabStats.set(tabId, { networkBlocked: 0, cosmeticBlocked: 0 });
  }
});

chrome.tabs.onRemoved.addListener((tabId) => {
  tabStats.delete(tabId);
});

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  (async () => {
    switch (message?.type) {
      case 'LUMEN_GET_SETTINGS': {
        sendResponse({ ok: true, settings: await loadSettings() });
        break;
      }
      case 'LUMEN_UPDATE_SETTINGS': {
        const prev = await loadSettings();
        const next = normalizeSettings({
          ...(message.settings || {}),
          customRules: Array.isArray(message.settings?.customRules)
            ? message.settings.customRules
            : prev.customRules
        });
        await persistSettings(next);
        sendResponse({ ok: true, settings: next });
        break;
      }
      case 'LUMEN_RESET_SETTINGS': {
        const prev = await loadSettings();
        const fresh = structuredClone(DEFAULT_SETTINGS);
        fresh.customRules = prev.customRules;
        await persistSettings(fresh);
        sendResponse({ ok: true, settings: fresh });
        break;
      }
      case 'LUMEN_ADD_CUSTOM_RULE': {
        const rule = AdEngine.sanitizeRule(message.rule);
        if (!rule) {
          sendResponse({ ok: false, error: '无效规则' });
          break;
        }
        const prev = await loadSettings();
        const key = AdEngine.ruleKey(rule);
        const customRules = prev.customRules.filter((item) => AdEngine.ruleKey(item) !== key);
        customRules.push(rule);
        prev.customRules = AdEngine.sanitizeRules(customRules);
        await persistSettings(prev);
        sendResponse({ ok: true, settings: prev, rule });
        break;
      }
      case 'LUMEN_REMOVE_CUSTOM_RULE': {
        const prev = await loadSettings();
        const id = String(message.id || '');
        prev.customRules = prev.customRules.filter((item) => item.id !== id);
        await persistSettings(prev);
        sendResponse({ ok: true, settings: prev });
        break;
      }
      case 'LUMEN_REPORT_COSMETIC_COUNT': {
        const tabId = sender?.tab?.id;
        if (typeof tabId === 'number' && tabId >= 0) {
          const stats = getOrCreateStats(tabId);
          stats.cosmeticBlocked = Math.max(stats.cosmeticBlocked, message.count || 0);
        }
        sendResponse({ ok: true });
        break;
      }
      case 'LUMEN_GET_TAB_STATS': {
        const tabId = message.tabId;
        const stats = typeof tabId === 'number'
          ? getOrCreateStats(tabId)
          : { networkBlocked: 0, cosmeticBlocked: 0 };
        sendResponse({ ok: true, stats });
        break;
      }
      default:
        sendResponse({ ok: false, error: 'Unknown message type' });
    }
  })();
  return true;
});
