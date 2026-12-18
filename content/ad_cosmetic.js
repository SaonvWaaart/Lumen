/**
 * Lumen page-level ad shield.
 * Hides known ad slots, blocks elements that carry ad wording, skips video ads,
 * and lets the user pick a control to block by template plus one optional parameter.
 */

(() => {
  if (window.__LUMEN_AD_COSMETIC_INIT__) return;
  window.__LUMEN_AD_COSMETIC_INIT__ = true;

  const Engine = globalThis.LumenAdEngine;
  if (!Engine) return;

  const STYLE_ID = 'lumen-cosmetic-shield-style';
  const PICKER_HOST_ID = 'lumen-picker-host';
  const TOAST_HOST_ID = 'lumen-toast-host';
  const CURSOR_STYLE_ID = 'lumen-picking-style';

  const AD_SELECTORS = [
    'ins.adsbygoogle',
    'iframe[id^="google_ads_iframe"]',
    'iframe[src*="doubleclick.net"]',
    'iframe[src*="googlesyndication.com"]',
    'div[id^="div-gpt-ad"]',
    'div[class*="ad-container"]:not(body):not(html)',
    'div[class*="ad-banner"]',
    'div[class*="ad-wrapper"]',
    'div[class*="sponsored-ad"]',
    'div[data-ad-slot]',
    'div[data-google-query-id]',
    '.taboola-container',
    '[id^="taboola-"]',
    '.OUTBRAIN',
    '[data-widget-id^="outbrain"]',
    '.ytp-ad-overlay-container',
    '.ytp-ad-text-overlay',
    '#masthead-ad',
    'ytd-ad-slot-renderer',
    'ytd-promoted-sparkles-web-renderer',
    'ytd-display-ad-renderer',
    'ytd-companion-slot-renderer',
    'ytd-in-feed-ad-layout-renderer',
    '.bili-video-card__info--ad',
    '.ad-report'
  ];
  const AD_SELECTOR_TEXT = AD_SELECTORS.join(',');

  const WORD_SELECTOR = [
    '[aria-label*="广告"]',
    '[aria-label*="廣告"]',
    '[aria-label*="推广"]',
    '[aria-label*="推廣"]',
    '[aria-label*="赞助"]',
    '[aria-label*="贊助"]',
    '[aria-label*="Sponsored"]',
    '[aria-label*="Advertisement"]',
    '[title*="广告"]',
    '[title*="廣告"]',
    '[title*="推广"]',
    '[alt*="广告"]',
    '[alt*="廣告"]',
    '[class*="广告"]',
    '[id*="广告"]',
    '[class*="guanggao"]',
    '[id*="guanggao"]',
    '[class*="ad-label"]',
    '[class*="ad-mark"]',
    '[class*="ad-flag"]',
    '[class*="ad-tag"]',
    '[class*="sponsored-content"]'
  ].join(',');

  const SKIP_BUTTON_SELECTORS = [
    '.ytp-skip-ad-button',
    '.ytp-ad-skip-button',
    '.ytp-ad-skip-button-modern',
    '.ytp-ad-overlay-close-button',
    'button[aria-label*="Skip Ad"]',
    'button[aria-label*="跳过广告"]'
  ];

  const HIDE_CSS = '[data-lumen-hide="1"]{display:none!important;visibility:hidden!important;pointer-events:none!important;}';

  let settings = {
    adblock: { enabled: true, cosmetic: true, videoSkip: true, textDetect: true, custom: true },
    whitelist: [],
    customRules: []
  };

  let hiddenCount = 0;
  let lastReportedCount = 0;
  const reasons = new WeakMap();
  const tracked = new Set();
  let stopPicker = () => {};

  function isTopFrame() {
    try {
      return window.top === window;
    } catch {
      return false;
    }
  }

  function isWhitelisted() {
    const host = location.hostname;
    return Array.isArray(settings.whitelist) && settings.whitelist.includes(host);
  }

  function shieldOn() {
    return Boolean(settings.adblock && settings.adblock.enabled) && !isWhitelisted();
  }

  function shouldRunCosmetic() {
    return shieldOn() && settings.adblock.cosmetic !== false;
  }

  function shouldRunVideoSkip() {
    return shieldOn() && settings.adblock.videoSkip !== false;
  }

  function shouldRunText() {
    return shieldOn() && settings.adblock.textDetect !== false;
  }

  function rulesForThisHost() {
    const host = location.hostname;
    return (settings.customRules || []).filter((rule) => rule && (rule.host === host || rule.host === '*'));
  }

  function shouldRunCustom() {
    return shieldOn() && settings.adblock.custom !== false && rulesForThisHost().length > 0;
  }

  function isOurNode(el) {
    if (!el || el.nodeType !== 1) return false;
    if (el.id === PICKER_HOST_ID || el.id === TOAST_HOST_ID || el.id === STYLE_ID || el.id === CURSOR_STYLE_ID) return true;
    if (el.closest && (el.closest(`#${PICKER_HOST_ID}`) || el.closest(`#${TOAST_HOST_ID}`))) return true;
    return false;
  }

  function isEditableContext(el) {
    let node = el;
    while (node && node.nodeType === 1) {
      const tag = node.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
      if (node.isContentEditable) return true;
      node = node.parentElement;
    }
    return false;
  }

  function directText(el) {
    let text = '';
    const nodes = el.childNodes || [];
    for (let i = 0; i < nodes.length; i++) {
      if (nodes[i].nodeType === 3) text += nodes[i].nodeValue || '';
    }
    return text;
  }

  function collectLabelTexts(el) {
    const out = [];
    const seen = new Set();
    const consider = (node) => {
      const key = Engine.labelKey(directText(node));
      if (!key || seen.has(key)) return;
      seen.add(key);
      out.push(key);
    };
    consider(el);
    if (!el.querySelectorAll) return out;
    const nodes = el.querySelectorAll('span, a, em, i, b, strong, small, label, p, div');
    const limit = Math.min(nodes.length, 60);
    for (let i = 0; i < limit && out.length < 4; i++) consider(nodes[i]);
    return out;
  }

  function inspectElement(el, withLabels) {
    const attrs = {};
    if (el.attributes) {
      for (let i = 0; i < el.attributes.length; i++) {
        const attr = el.attributes[i];
        attrs[attr.name] = attr.value;
      }
    }
    const urls = [];
    const href = el.getAttribute && el.getAttribute('href');
    const src = el.getAttribute && el.getAttribute('src');
    if (href) urls.push(href);
    if (src) urls.push(src);
    if (el.querySelector) {
      const inner = el.querySelector('a[href], img[src], video[src], iframe[src]');
      if (inner) {
        const innerUrl = inner.getAttribute('href') || inner.getAttribute('src');
        if (innerUrl && !urls.includes(innerUrl)) urls.push(innerUrl);
      }
    }
    const parent = el.parentElement;
    const meta = {
      tag: el.tagName.toLowerCase(),
      classList: el.classList ? [...el.classList] : [],
      id: el.id || '',
      attrs,
      urls,
      base: location.href,
      parent: parent && parent.tagName && parent.tagName !== 'BODY' && parent.tagName !== 'HTML'
        ? {
          tag: parent.tagName.toLowerCase(),
          classList: parent.classList ? [...parent.classList] : []
        }
        : null
    };
    if (withLabels) meta.labels = collectLabelTexts(el);
    return meta;
  }

  function hide(el, reason) {
    if (!el || el.nodeType !== 1 || isOurNode(el)) return;
    let set = reasons.get(el);
    if (!set) {
      set = new Set();
      reasons.set(el, set);
      tracked.add(el);
    }
    set.add(reason);
    if (el.getAttribute('data-lumen-hide') !== '1') {
      el.setAttribute('data-lumen-hide', '1');
    }
  }

  function clearReason(reason) {
    [...tracked].forEach((el) => {
      const set = reasons.get(el);
      if (!set || (el.isConnected === false)) {
        reasons.delete(el);
        tracked.delete(el);
        return;
      }
      set.delete(reason);
      if (set.size === 0) {
        if (el.removeAttribute) el.removeAttribute('data-lumen-hide');
        reasons.delete(el);
        tracked.delete(el);
      }
    });
  }

  function applyStyles() {
    const existing = document.getElementById(STYLE_ID);
    const cosmetic = shouldRunCosmetic();
    const dynamic = shouldRunText() || shouldRunCustom();
    if (!cosmetic && !dynamic) {
      if (existing) existing.remove();
      return;
    }
    const parts = [];
    if (cosmetic) {
      parts.push(`${AD_SELECTOR_TEXT}{display:none!important;visibility:hidden!important;opacity:0!important;pointer-events:none!important;}`);
    }
    if (dynamic) parts.push(HIDE_CSS);
    const css = parts.join('\n');
    if (existing) {
      if (existing.textContent !== css) existing.textContent = css;
      return;
    }
    const style = document.createElement('style');
    style.id = STYLE_ID;
    style.textContent = css;
    (document.head || document.documentElement).appendChild(style);
  }

  function hideTextTarget(el) {
    if (!el || el.nodeType !== 1 || isOurNode(el) || isEditableContext(el)) return;
    const container = Engine.pickAdContainer(el);
    if (!container || isOurNode(container) || isEditableContext(container)) return;
    hide(container, 'text');
  }

  function scanTextAds() {
    const root = document.body;
    if (!root) return;

    try {
      root.querySelectorAll(WORD_SELECTOR).forEach((el) => {
        if (Engine.hasAdWording(el)) hideTextTarget(el);
      });
    } catch {
      // Ignore a selector the page's DOM implementation rejects.
    }

    if (!document.createTreeWalker) return;
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    let node = walker.nextNode();
    let steps = 0;
    while (node && steps < 30000) {
      steps += 1;
      const parent = node.parentElement;
      if (!parent || isOurNode(parent)) {
        node = walker.nextNode();
        continue;
      }
      const tag = parent.tagName;
      if (tag !== 'SCRIPT' && tag !== 'STYLE' && tag !== 'NOSCRIPT' && tag !== 'TEXTAREA') {
        if (Engine.textNodeLooksLikeAd(node.nodeValue, directText(parent), parent.textContent)) {
          hideTextTarget(parent);
        }
      }
      node = walker.nextNode();
    }
  }

  function applyCustomRules() {
    rulesForThisHost().forEach((rule) => {
      let nodes;
      try {
        nodes = document.querySelectorAll(rule.selector);
      } catch {
        return;
      }
      const needLabels = Boolean(rule.pin && rule.pin.kind === 'text');
      const limit = Math.min(nodes.length, 400);
      for (let i = 0; i < limit; i++) {
        const el = nodes[i];
        if (isOurNode(el) || isEditableContext(el)) continue;
        const tag = el.tagName;
        if (tag === 'BODY' || tag === 'HTML' || tag === 'MAIN' || tag === 'HEAD') continue;
        const meta = inspectElement(el, needLabels);
        if (!Engine.pinMatches(meta, rule.pin)) continue;
        hide(el, 'custom');
      }
    });
  }

  function reconcileDynamic() {
    clearReason('text');
    clearReason('custom');
    if (!document.body) return;
    if (!document.getElementById(STYLE_ID)) applyStyles();
    if (shouldRunText()) scanTextAds();
    if (shouldRunCustom()) applyCustomRules();
    countHiddenAds();
  }

  function countHiddenAds() {
    if (!document.body) return;
    const found = new Set();
    if (shouldRunCosmetic()) {
      try {
        document.querySelectorAll(AD_SELECTOR_TEXT).forEach((el) => found.add(el));
      } catch {
        // ignore
      }
    }
    document.querySelectorAll('[data-lumen-hide="1"]').forEach((el) => found.add(el));
    if (found.size > hiddenCount) hiddenCount = found.size;
    if (hiddenCount !== lastReportedCount) {
      lastReportedCount = hiddenCount;
      chrome.runtime.sendMessage({
        type: 'LUMEN_REPORT_COSMETIC_COUNT',
        count: hiddenCount
      }).catch(() => {});
    }
  }

  function handleVideoAds() {
    if (!shouldRunVideoSkip()) return;

    SKIP_BUTTON_SELECTORS.forEach((sel) => {
      const btn = document.querySelector(sel);
      if (btn && btn.offsetParent !== null) {
        btn.click();
        hiddenCount += 1;
      }
    });

    const adShowing = document.querySelector('.html5-video-player.ad-showing');
    if (!adShowing) return;
    const video = adShowing.querySelector('video');
    if (!video) return;
    if (!video.muted) video.muted = true;
    if (Number.isFinite(video.duration) && video.duration > 0 && video.currentTime < video.duration - 0.1) {
      try {
        video.currentTime = video.duration;
      } catch {
        // ignore seek restriction
      }
    }
  }

  function refresh() {
    applyStyles();
    if (!shouldRunText()) clearReason('text');
    if (!shouldRunCustom()) clearReason('custom');
    reconcileDynamic();
    handleVideoAds();
  }

  function elementCaption(el) {
    const tag = el.tagName.toLowerCase();
    const id = el.id ? `#${el.id}` : '';
    const classes = el.classList ? [...el.classList].filter(Engine.isStableClass).slice(0, 2) : [];
    return `${tag}${id}${classes.map((cls) => `.${cls}`).join('')}`.slice(0, 80);
  }

  function showToast(message) {
    const old = document.getElementById(TOAST_HOST_ID);
    if (old) old.remove();
    const host = document.createElement('div');
    host.id = TOAST_HOST_ID;
    host.setAttribute('data-lumen-ui', '1');
    host.style.cssText = 'all:initial;position:fixed;left:50%;bottom:24px;transform:translateX(-50%);z-index:2147483647;pointer-events:none;';
    const shadow = host.attachShadow({ mode: 'open' });
    const toast = document.createElement('div');
    toast.textContent = message;
    toast.style.cssText = 'font-family:"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif;font-size:13px;color:#145C49;background:#F7FBF8;border:1px solid rgba(30,122,98,.28);border-radius:999px;padding:8px 14px;box-shadow:0 10px 28px rgba(28,48,40,.12);';
    shadow.appendChild(toast);
    (document.documentElement || document.body).appendChild(host);
    setTimeout(() => host.remove(), 1800);
  }

  function startPicker() {
    if (!isTopFrame()) return;
    stopPicker();

    const host = document.createElement('div');
    host.id = PICKER_HOST_ID;
    host.setAttribute('data-lumen-ui', '1');
    host.style.cssText = 'all:initial;position:fixed;top:0;left:0;right:0;bottom:0;z-index:2147483646;pointer-events:none;';
    const shadow = host.attachShadow({ mode: 'open' });

    const style = document.createElement('style');
    style.textContent = [
      ':host{all:initial;}',
      '*{box-sizing:border-box;font-family:"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif;}',
      '.frame{position:fixed;border:1.5px solid #1E7A62;background:rgba(30,122,98,.12);border-radius:8px;pointer-events:none;box-shadow:0 0 0 1px rgba(255,255,255,.7);}',
      '.badge,.chip{position:fixed;background:#F7FBF8;color:#145C49;border:1px solid rgba(30,122,98,.28);font-size:11px;line-height:1.4;padding:4px 8px;border-radius:999px;pointer-events:none;max-width:280px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;box-shadow:0 8px 20px rgba(28,48,40,.08);}',
      '.chip{top:12px;left:50%;transform:translateX(-50%);}',
      '.panel{position:fixed;width:300px;max-height:min(430px,calc(100vh - 16px));overflow:auto;background:#FFFCF8;color:#1A2420;border:1px solid rgba(28,48,40,.1);border-radius:16px;box-shadow:0 18px 50px rgba(28,48,40,.14);padding:14px;pointer-events:auto;cursor:default;}',
      '.title{font-size:14px;font-weight:600;margin:0 0 4px;letter-spacing:-0.01em;}',
      '.hint{font-size:11px;color:#6E7A74;margin:0 0 8px;line-height:1.5;}',
      '.selector{font-family:ui-monospace,Menlo,Consolas,monospace;font-size:12px;background:#F3F6F2;border:1px solid rgba(28,48,40,.08);border-radius:8px;padding:7px 8px;word-break:break-all;color:#145C49;}',
      '.meta{margin-top:6px;font-size:11px;color:#6E7A74;}',
      '.warn{margin-top:6px;font-size:11px;color:#A15A32;line-height:1.4;}',
      '.pins{max-height:168px;overflow:auto;display:flex;flex-direction:column;gap:4px;margin:8px 0;}',
      '.pin{display:flex;gap:6px;align-items:flex-start;font-size:12px;color:#24302B;line-height:1.35;}',
      '.pin input{margin-top:2px;accent-color:#1E7A62;}',
      '.row{display:flex;gap:6px;margin-top:8px;}',
      'button{font:inherit;cursor:pointer;}',
      '.ghost,.primary{border-radius:999px;padding:7px 12px;font-size:12px;}',
      '.ghost{background:#F3F6F2;color:#1A2420;border:1px solid rgba(28,48,40,.1);}',
      '.primary{background:#1E7A62;color:#F7FBF8;border:none;font-weight:600;}',
      'button:disabled{opacity:.4;cursor:not-allowed;}',
      '.grow{flex:1;}'
    ].join('');

    const frame = document.createElement('div');
    frame.className = 'frame';
    frame.style.display = 'none';
    const badge = document.createElement('div');
    badge.className = 'badge';
    badge.style.display = 'none';
    const chip = document.createElement('div');
    chip.className = 'chip';
    chip.textContent = '点击要屏蔽的控件 · Esc 取消';
    const panel = document.createElement('div');
    panel.className = 'panel';
    panel.style.display = 'none';

    shadow.append(style, frame, badge, chip, panel);
    (document.documentElement || document.body).appendChild(host);

    const cursor = document.createElement('style');
    cursor.id = CURSOR_STYLE_ID;
    cursor.textContent = 'html.lumen-picking,html.lumen-picking *{cursor:crosshair!important;}';
    (document.head || document.documentElement).appendChild(cursor);
    document.documentElement.classList.add('lumen-picking');

    let picking = true;
    let selected = null;
    const ac = new AbortController();

    function isPanelEvent(event) {
      const path = typeof event.composedPath === 'function' ? event.composedPath() : [];
      if (path.includes(panel)) return true;
      if (event.target === host && panel.style.display !== 'none') {
        const rect = panel.getBoundingClientRect();
        return event.clientX >= rect.left && event.clientX <= rect.right
          && event.clientY >= rect.top && event.clientY <= rect.bottom;
      }
      return false;
    }

    function eventTargetElement(event) {
      const path = typeof event.composedPath === 'function' ? event.composedPath() : [];
      for (let i = 0; i < path.length; i++) {
        const node = path[i];
        if (!node || node.nodeType !== 1 || node === host || node === document.documentElement) continue;
        if (host.contains(node)) continue;
        return node;
      }
      const target = event.target;
      if (target && target.nodeType === 1 && target !== host && target !== document.documentElement) return target;
      return null;
    }

    function placePanel(rect) {
      const margin = 8;
      const width = 300;
      const height = panel.offsetHeight || 280;
      let left = rect.right + margin;
      let top = Math.max(margin, rect.top);
      if (left + width > window.innerWidth - margin) left = rect.left - width - margin;
      if (left < margin) left = margin;
      if (top + height > window.innerHeight - margin) top = Math.max(margin, window.innerHeight - height - margin);
      panel.style.left = `${left}px`;
      panel.style.top = `${top}px`;
    }

    function drawHighlight(el) {
      const rect = el.getBoundingClientRect();
      frame.style.display = 'block';
      frame.style.top = `${Math.max(0, rect.top)}px`;
      frame.style.left = `${Math.max(0, rect.left)}px`;
      frame.style.width = `${Math.max(0, rect.width)}px`;
      frame.style.height = `${Math.max(0, rect.height)}px`;
      badge.style.display = 'block';
      badge.textContent = elementCaption(el);
      badge.style.left = `${Math.max(4, rect.left)}px`;
      badge.style.top = `${Math.max(4, rect.top - 24)}px`;
      if (panel.style.display !== 'none') placePanel(rect);
    }

    function countMatches(selector, pin) {
      let nodes;
      try {
        nodes = document.querySelectorAll(selector);
      } catch {
        return -1;
      }
      const needLabels = Boolean(pin && pin.kind === 'text');
      let count = 0;
      const limit = Math.min(nodes.length, 500);
      for (let i = 0; i < limit; i++) {
        const el = nodes[i];
        if (isOurNode(el)) continue;
        if (!Engine.pinMatches(inspectElement(el, needLabels), pin)) continue;
        count += 1;
      }
      return count;
    }

    function renderPanel(el) {
      const meta = inspectElement(el, true);
      const selector = Engine.buildTemplate(meta);
      const pins = Engine.collectPins(meta);
      panel.replaceChildren();

      const title = document.createElement('p');
      title.className = 'title';
      title.textContent = '屏蔽此模板';
      const hint = document.createElement('p');
      hint.className = 'hint';
      hint.textContent = `仅作用于 ${location.hostname}。不固定参数时，屏蔽所有相同模板；固定一个参数后，只有该参数值相同的元素才会被屏蔽。`;
      panel.append(title, hint);
      if (!shieldOn() || settings.adblock.custom === false) {
        const off = document.createElement('p');
        off.className = 'warn';
        off.textContent = isWhitelisted()
          ? '当前站点在白名单中，移出后这条规则才会生效。'
          : !shieldOn()
            ? '广告屏蔽总开关关闭时，这条规则不会生效。'
            : '自定义模板开关关闭时，这条规则不会生效。';
        panel.append(off);
      }

      const selectorEl = document.createElement('div');
      selectorEl.className = 'selector';
      selectorEl.textContent = selector;
      const countEl = document.createElement('div');
      countEl.className = 'meta';
      const warnEl = document.createElement('div');
      warnEl.className = 'warn';
      warnEl.hidden = true;

      const pinTitle = document.createElement('div');
      pinTitle.className = 'meta';
      pinTitle.textContent = '固定一个参数';
      const pinList = document.createElement('div');
      pinList.className = 'pins';

      const makePin = (index, text) => {
        const label = document.createElement('label');
        label.className = 'pin';
        const input = document.createElement('input');
        input.type = 'radio';
        input.name = 'ag-pin';
        input.value = String(index);
        if (index < 0) input.checked = true;
        const span = document.createElement('span');
        span.textContent = text;
        label.append(input, span);
        return label;
      };
      pinList.appendChild(makePin(-1, '不固定，屏蔽所有相同模板'));
      pins.forEach((pin, index) => pinList.appendChild(makePin(index, pin.label)));

      const parentBtn = document.createElement('button');
      parentBtn.type = 'button';
      parentBtn.className = 'ghost';
      parentBtn.textContent = '上一级';
      const parent = el.parentElement;
      parentBtn.disabled = !parent || parent.tagName === 'BODY' || parent.tagName === 'HTML';

      const actions = document.createElement('div');
      actions.className = 'row';
      const cancelBtn = document.createElement('button');
      cancelBtn.type = 'button';
      cancelBtn.className = 'ghost';
      cancelBtn.textContent = '取消';
      const confirmBtn = document.createElement('button');
      confirmBtn.type = 'button';
      confirmBtn.className = 'primary grow';
      confirmBtn.textContent = '确认屏蔽';
      actions.append(cancelBtn, confirmBtn);

      panel.append(selectorEl, countEl, warnEl, pinTitle, pinList, parentBtn, actions);
      panel.style.display = 'block';
      chip.style.display = 'none';

      const currentPin = () => {
        const checked = pinList.querySelector('input[name="ag-pin"]:checked');
        if (!checked || checked.value === '-1') return null;
        return pins[Number(checked.value)] || null;
      };

      const updateMatchInfo = () => {
        const pin = currentPin();
        const count = countMatches(selector, pin);
        const broad = Engine.isBroadSelector(selector);
        if (count < 0) countEl.textContent = '无法用这个模板匹配元素';
        else countEl.textContent = `将屏蔽约 ${count}${count >= 500 ? '+' : ''} 个元素`;
        if (count < 0 || (broad && !pin)) {
          warnEl.hidden = false;
          warnEl.textContent = '这个模板太宽。请选择上一级，或固定一个参数后再屏蔽。';
        } else if (!pin && count >= 40) {
          warnEl.hidden = false;
          warnEl.textContent = '匹配较多。固定一个参数后，只屏蔽该参数值相同的元素。';
        } else {
          warnEl.hidden = true;
        }
        confirmBtn.disabled = count <= 0 || (broad && !pin);
      };

      pinList.addEventListener('change', updateMatchInfo);
      parentBtn.addEventListener('click', () => {
        if (parent && parent.tagName !== 'BODY' && parent.tagName !== 'HTML') selectElement(parent);
      });
      cancelBtn.addEventListener('click', () => stopPicker());
      confirmBtn.addEventListener('click', () => {
        let matched = false;
        try {
          matched = el.matches(selector);
        } catch {
          matched = false;
        }
        const pin = currentPin();
        if (!matched || (pin && !Engine.pinMatches(inspectElement(el, true), pin))) {
          warnEl.hidden = false;
          warnEl.textContent = '无法用这个模板描述当前控件，请换一个或选择上一级。';
          return;
        }
        const rule = Engine.sanitizeRule({
          id: `cr_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`,
          host: location.hostname,
          selector,
          pin: pin ? { kind: pin.kind, name: pin.name, value: pin.value } : null,
          label: Engine.formatRuleLabel(selector, pin),
          createdAt: Date.now()
        });
        if (!rule) {
          warnEl.hidden = false;
          warnEl.textContent = '这条规则无效，请换一个控件。';
          return;
        }
        confirmBtn.disabled = true;
        chrome.runtime.sendMessage({ type: 'LUMEN_ADD_CUSTOM_RULE', rule }, (res) => {
          if (chrome.runtime.lastError || !res?.ok) {
            confirmBtn.disabled = false;
            warnEl.hidden = false;
            warnEl.textContent = '保存失败，请重试。';
            return;
          }
          if (res.settings) settings = res.settings;
          const savedLabel = rule.label;
          stopPicker();
          refresh();
          showToast(`已屏蔽 ${savedLabel}`);
        });
      });

      updateMatchInfo();
      drawHighlight(el);
    }

    function selectElement(el) {
      if (!el || el === document.body || el === document.documentElement || isOurNode(el)) return;
      selected = el;
      renderPanel(el);
    }

    function onMove(event) {
      if (!picking || selected) return;
      if (isPanelEvent(event)) return;
      const el = eventTargetElement(event);
      if (!el || el === document.body) return;
      drawHighlight(el);
    }

    function onClick(event) {
      if (!picking) return;
      if (isPanelEvent(event)) return;
      event.preventDefault();
      event.stopPropagation();
      const el = eventTargetElement(event);
      if (!el || el === document.body) return;
      selectElement(el);
    }

    function onMouseDown(event) {
      if (!picking || isPanelEvent(event)) return;
      event.stopPropagation();
    }

    function onKey(event) {
      if (!picking || event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      stopPicker();
    }

    function onScroll() {
      if (picking && selected) drawHighlight(selected);
    }

    document.addEventListener('mousemove', onMove, { capture: true, signal: ac.signal });
    document.addEventListener('click', onClick, { capture: true, signal: ac.signal });
    document.addEventListener('mousedown', onMouseDown, { capture: true, signal: ac.signal });
    document.addEventListener('pointerdown', onMouseDown, { capture: true, signal: ac.signal });
    document.addEventListener('auxclick', onClick, { capture: true, signal: ac.signal });
    document.addEventListener('contextmenu', onClick, { capture: true, signal: ac.signal });
    document.addEventListener('keydown', onKey, { capture: true, signal: ac.signal });
    window.addEventListener('scroll', onScroll, { capture: true, signal: ac.signal });
    window.addEventListener('resize', onScroll, { signal: ac.signal });

    stopPicker = () => {
      if (!picking && !host.isConnected) return;
      picking = false;
      selected = null;
      ac.abort();
      host.remove();
      const cursorStyle = document.getElementById(CURSOR_STYLE_ID);
      if (cursorStyle) cursorStyle.remove();
      document.documentElement.classList.remove('lumen-picking');
      stopPicker = () => {};
    };
  }

  chrome.runtime.sendMessage({ type: 'LUMEN_GET_SETTINGS' }, (res) => {
    if (chrome.runtime.lastError) return;
    if (res?.ok && res.settings) settings = res.settings;
    refresh();
  });

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (message?.type === 'LUMEN_SETTINGS_UPDATED' && message.settings) {
      settings = message.settings;
      refresh();
      sendResponse({ ok: true });
      return;
    }
    if (message?.type === 'LUMEN_START_PICKER') {
      if (!isTopFrame()) return;
      startPicker();
      sendResponse({ ok: true });
    }
  });

  let scanTimer = null;
  const observer = new MutationObserver(() => {
    if (scanTimer) return;
    scanTimer = setTimeout(() => {
      scanTimer = null;
      if (!document.body) return;
      if (shouldRunText()) scanTextAds();
      if (shouldRunCustom()) applyCustomRules();
      countHiddenAds();
    }, 180);
  });

  function ensureObserver() {
    if (!document.documentElement || observer._ag) return;
    observer.observe(document.documentElement, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['class', 'id', 'aria-label', 'title', 'alt', 'href', 'src']
    });
    observer._ag = true;
  }

  ensureObserver();
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', refresh, { once: true });
  }

  setInterval(() => {
    if (document.visibilityState === 'visible') handleVideoAds();
  }, 800);

  setInterval(() => {
    if (document.visibilityState !== 'visible') return;
    applyStyles();
    reconcileDynamic();
  }, 1200);
})();
