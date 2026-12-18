/**
 * Lumen ad matching helpers.
 * Classic script (content script + importScripts). No DOM assumptions beyond
 * the small element shape used by pickAdContainer / hasAdWording.
 */
(function (root) {
  const STATE_CLASS = /^(active|disabled|hidden|show|open|opened|hover|focus|selected|current|on|off|is-active|is-open|is-hidden)$/i;
  const INLINE_TAGS = new Set(['SPAN', 'A', 'EM', 'STRONG', 'B', 'I', 'U', 'SMALL', 'FONT', 'LABEL', 'CITE', 'CODE']);
  const TEXT_PARENTS = new Set(['P', 'SPAN', 'A', 'EM', 'STRONG', 'B', 'I', 'SMALL', 'LABEL', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'FONT']);
  const SKIP_TAGS = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'HEAD', 'META', 'LINK', 'BR', 'WBR']);
  const ROOT_TAGS = new Set(['BODY', 'HTML', 'MAIN', 'HEAD']);
  const SKIP_QUERY = /^(utm_[a-z0-9]+|fbclid|gclid|msclkid|yclid|_ga|timestamp|ts|nonce|sessionid|sid|spm)$/i;
  const CLASS_MARK = /广告|廣告|guanggao|(?:^|[^a-z])(?:sponsored(?:-content)?|ad-label|ad-mark|ad-flag|ad-tag)(?:[^a-z]|$)/i;

  function compactLabel(raw) {
    return String(raw || '').replace(/[\s[\]【】()（）·•|｜:：\-_—~～.。,，、]/g, '').toLowerCase();
  }

  function labelKey(raw) {
    if (!isAdLabelText(raw)) return '';
    const compact = compactLabel(raw);
    const zh = compact.match(/^(?:ad|ads)?(广告|廣告|推广|推廣|赞助|贊助|商业推广|商業推廣|品牌推广|品牌推廣|内容推广|內容推廣|广告推广|廣告推廣)/i);
    if (zh) return zh[1].toLowerCase();
    const en = compact.match(/^(sponsored|advertisement|promoted|promotion|ads?)/i);
    if (en) return en[1].toLowerCase();
    return compact;
  }

  function isAdLabelText(raw) {
    const text = String(raw || '').replace(/\s+/g, ' ').trim();
    if (!text || text.length > 24) return false;
    if (/跳过|跳過|关闭|關閉|\bskip\b/i.test(text)) return false;
    const compact = compactLabel(text);
    if (!compact) return false;
    if (/^(?:ad|ads)?(?:广告|廣告|推广|推廣|赞助|贊助|商业推广|商業推廣|品牌推广|品牌推廣|内容推广|內容推廣|广告推广|廣告推廣)(?:ad|ads)?$/i.test(compact)) {
      return true;
    }
    if (/^(?:sponsored|advertisement|promoted|promotion|ads?)$/i.test(compact)) return true;
    if (/^(?:广告|廣告|推广|推廣|赞助|贊助)(?:\s*[|｜·•:：\-—]?\s*\d{1,2}:\d{2}(?::\d{2})?)?$/.test(text)) return true;
    if (/^(?:sponsored|advertisement|promoted)(?:\s+\d{1,2}:\d{2}(?::\d{2})?)?$/i.test(text)) return true;
    return false;
  }

  function normalizeSpace(raw) {
    return String(raw || '').replace(/\s+/g, ' ').trim();
  }

  // parentDirectText is the parent's own text nodes, not descendant elements.
  function textNodeLooksLikeAd(nodeValue, parentDirectText, parentFullText) {
    const direct = normalizeSpace(nodeValue);
    if (!direct || !isAdLabelText(direct)) return false;
    const own = normalizeSpace(parentDirectText != null ? parentDirectText : parentFullText);
    const full = normalizeSpace(parentFullText != null ? parentFullText : own);
    if (own && isAdLabelText(own)) return true;
    if (full && isAdLabelText(full)) return true;
    // Direct parent text is only this badge; longer sibling text lives in child elements.
    return Boolean(own) && own.length <= direct.length + 2;
  }

  function isUniqueToken(value) {
    const v = String(value || '');
    if (!v) return true;
    if (v.length > 64) return true;
    if (/^[0-9a-f]{8}-[0-9a-f-]{13,}$/i.test(v)) return true;
    if (/^\d{6,}$/.test(v)) return true;
    if (/^[a-f0-9]{12,}$/i.test(v)) return true;
    return false;
  }

  function isStableClass(cls) {
    if (!cls || typeof cls !== 'string') return false;
    if (cls.length < 2 || cls.length > 48) return false;
    if (/lumen|auraguard/i.test(cls)) return false;
    if (cls.includes(':')) return false;
    if (STATE_CLASS.test(cls)) return false;
    if (/^\d/.test(cls)) return false;
    if (/^[a-f0-9]{6,}$/i.test(cls)) return false;
    if (/^[a-z]{1,4}-[a-z0-9]{5,}$/i.test(cls) && /\d/.test(cls)) return false;
    if (/[_-][a-f0-9]{5,}$/i.test(cls)) return false;
    return true;
  }

  function cssEscape(value) {
    if (typeof CSS !== 'undefined' && CSS.escape) return CSS.escape(value);
    return String(value).replace(/[^a-zA-Z0-9_-]/g, (ch) => `\\${ch.codePointAt(0).toString(16)} `);
  }

  function buildTemplate(meta) {
    const tag = (meta && meta.tag) || 'div';
    const classes = ((meta && meta.classList) || []).filter(isStableClass).slice(0, 3);
    if (classes.length) {
      return tag + classes.map((c) => `.${cssEscape(c)}`).join('');
    }
    const parent = meta && meta.parent;
    if (parent && parent.tag && parent.tag !== 'body' && parent.tag !== 'html') {
      const pc = (parent.classList || []).filter(isStableClass).slice(0, 2);
      if (pc.length) {
        return `${parent.tag}${pc.map((c) => `.${cssEscape(c)}`).join('')} > ${tag}`;
      }
    }
    if (meta && meta.id && isStableClass(meta.id) && !isUniqueToken(meta.id) && !/[-_]\d+$/.test(meta.id)) {
      return `${tag}#${cssEscape(meta.id)}`;
    }
    return tag;
  }

  function isBroadSelector(selector) {
    return !/[.#\[]/.test(String(selector || ''));
  }

  function formatPin(pin) {
    if (!pin) return '未固定参数 · 相同模板全部屏蔽';
    if (pin.kind === 'text') return `固定文本「${pin.value}」`;
    if (pin.kind === 'class') return `固定 class = ${pin.value}`;
    if (pin.kind === 'query') return `固定链接参数 ${pin.name} = ${pin.value}`;
    return `固定 ${pin.name} = ${pin.value}`;
  }

  function formatRuleLabel(selector, pin) {
    if (!pin) return selector;
    if (pin.kind === 'text') return `${selector} · 「${pin.value}」`;
    if (pin.kind === 'class') return `${selector} · .${pin.value}`;
    if (pin.kind === 'query') return `${selector} · ${pin.name}=${pin.value}`;
    return `${selector} · ${pin.name}=${pin.value}`;
  }

  function collectPins(meta) {
    const pins = [];
    const seen = new Set();
    const push = (pin) => {
      const key = `${pin.kind}\u0000${pin.name}\u0000${pin.value}`;
      if (seen.has(key)) return;
      seen.add(key);
      pins.push(pin);
    };

    (meta.labels || []).forEach((label) => {
      if (!label || label.length > 24) return;
      push({ kind: 'text', name: 'text', value: label, label: `文本为「${label}」` });
    });

    (meta.urls || []).forEach((raw) => {
      let url;
      try {
        url = new URL(raw, meta.base || 'https://example.com');
      } catch {
        return;
      }
      url.searchParams.forEach((value, name) => {
        if (!value || value.length > 40 || isUniqueToken(value)) return;
        if (SKIP_QUERY.test(name)) return;
        push({
          kind: 'query',
          name,
          value,
          label: `链接参数 ${name} = ${value}`
        });
      });
    });

    const attrs = meta.attrs || {};
    Object.keys(attrs).forEach((name) => {
      if (name === 'class' || name === 'style' || name === 'href' || name === 'src' || name === 'srcset') return;
      if (name === 'integrity' || name === 'nonce' || name.startsWith('data-lumen')) return;
      const value = attrs[name];
      if (value == null || value === '' || String(value).length > 80) return;
      if (isUniqueToken(value)) return;
      if (name === 'id' && (/[-_]\d+$/.test(value) || /\d{2,}$/.test(value))) return;
      const shown = String(value).length > 36 ? `${String(value).slice(0, 36)}…` : String(value);
      push({ kind: 'attr', name, value: String(value), label: `${name} = ${shown}` });
    });

    (meta.classList || []).forEach((cls) => {
      if (!isStableClass(cls)) return;
      push({ kind: 'class', name: 'class', value: cls, label: `class 含 ${cls}` });
    });

    const rank = (pin) => {
      if (pin.kind === 'text') return 0;
      if (pin.kind === 'query') return 1;
      if (pin.kind === 'attr' && pin.name.startsWith('data-')) return 2;
      if (pin.kind === 'attr') return 3;
      return 4;
    };
    pins.sort((a, b) => rank(a) - rank(b));
    return pins.slice(0, 10);
  }

  function pinMatches(meta, pin) {
    if (!pin) return true;
    if (!meta) return false;
    if (pin.kind === 'class') return (meta.classList || []).includes(pin.value);
    if (pin.kind === 'attr') return String((meta.attrs || {})[pin.name] ?? '') === pin.value;
    if (pin.kind === 'text') return (meta.labels || []).includes(pin.value);
    if (pin.kind === 'query') {
      return (meta.urls || []).some((raw) => {
        try {
          const url = new URL(raw, meta.base || 'https://example.com');
          return url.searchParams.get(pin.name) === pin.value;
        } catch {
          return false;
        }
      });
    }
    return false;
  }

  function classIdBlob(el) {
    const id = el.id || '';
    let cls = '';
    if (typeof el.className === 'string') cls = el.className;
    else if (el.classList && typeof el.classList.forEach === 'function') {
      const parts = [];
      el.classList.forEach((c) => parts.push(c));
      cls = parts.join(' ');
    }
    return `${id} ${cls}`;
  }

  function hasAdWording(el) {
    if (!el || typeof el.getAttribute !== 'function') return false;
    const aria = el.getAttribute('aria-label');
    const title = el.getAttribute('title');
    const alt = el.getAttribute('alt');
    if (isAdLabelText(aria) || isAdLabelText(title) || isAdLabelText(alt)) return true;
    return CLASS_MARK.test(classIdBlob(el));
  }

  function getView(el) {
    const view = el.ownerDocument && el.ownerDocument.defaultView;
    return {
      w: (view && view.innerWidth) || 1280,
      h: (view && view.innerHeight) || 800
    };
  }

  function isTooBig(el) {
    if (!el.getBoundingClientRect) return false;
    const rect = el.getBoundingClientRect();
    const view = getView(el);
    if (rect.width > view.w * 0.92 && rect.height > view.h * 0.5) return true;
    if (rect.height > Math.min(view.h * 0.75, 720) && rect.width > view.w * 0.72) return true;
    return false;
  }

  function eachChild(list, fn) {
    if (!list) return;
    for (let i = 0; i < list.length; i++) fn(list[i], i);
  }

  function nodeIn(list, node) {
    let found = false;
    eachChild(list, (item) => {
      if (item === node) found = true;
    });
    return found;
  }

  function containsLargeVideo(el) {
    if (!el || typeof el.querySelectorAll !== 'function') return false;
    const videos = el.querySelectorAll('video');
    let large = false;
    eachChild(videos, (video) => {
      if (!video.getBoundingClientRect) return;
      const rect = video.getBoundingClientRect();
      if (rect.width > 280 && rect.height > 150) large = true;
    });
    return large;
  }

  function shouldStopBefore(parent) {
    if (!parent || !parent.tagName) return true;
    const tag = parent.tagName;
    if (ROOT_TAGS.has(tag) || tag === 'NAV' || tag === 'HEADER' || tag === 'FOOTER') return true;
    if (typeof parent.getAttribute === 'function' && parent.getAttribute('role') === 'main') return true;
    return false;
  }

  function isRepeatedList(parent, current) {
    const kids = [];
    eachChild(parent.children, (child) => {
      if (!child.getBoundingClientRect) return;
      const rect = child.getBoundingClientRect();
      if (rect.height > 48 && rect.width > 80) kids.push(child);
    });
    if (kids.length < 3 || !nodeIn(kids, current)) return false;
    let min = Infinity;
    let max = 0;
    kids.forEach((kid) => {
      const h = kid.getBoundingClientRect().height;
      if (h < min) min = h;
      if (h > max) max = h;
    });
    if (!(min > 0)) return false;
    return max / min < 2.6;
  }

  function isSafeAdContainer(el) {
    if (!el || !el.tagName) return false;
    const tag = el.tagName;
    if (SKIP_TAGS.has(tag) || ROOT_TAGS.has(tag) || tag === 'NAV' || tag === 'VIDEO' || tag === 'AUDIO') return false;
    if (containsLargeVideo(el)) return false;
    if (isTooBig(el)) return false;
    return true;
  }

  function pickAdContainer(labelEl) {
    if (!labelEl || !labelEl.tagName) return null;
    if (SKIP_TAGS.has(labelEl.tagName) || containsLargeVideo(labelEl)) return null;
    const fullText = String(labelEl.textContent || '');
    if (fullText.length > 520 && !hasAdWording(labelEl)) return null;

    const labelTextLen = String(labelEl.textContent || '').trim().length || 2;
    let chosen = labelEl;
    let node = labelEl;

    for (let i = 0; i < 8; i++) {
      const parent = node.parentElement;
      if (!parent || shouldStopBefore(parent)) break;
      if (isTooBig(parent) || containsLargeVideo(parent)) break;
      if (String(parent.textContent || '').length > 520) break;
      if (isRepeatedList(parent, node)) break;

      const parentText = String(parent.textContent || '').trim();
      if (TEXT_PARENTS.has(parent.tagName) && !isAdLabelText(parentText) && parentText.length > labelTextLen + 2) break;

      chosen = parent;
      node = parent;
      if (parent.tagName === 'ARTICLE' || parent.tagName === 'LI' || parent.tagName === 'ASIDE') break;
    }

    if (!chosen || INLINE_TAGS.has(chosen.tagName)) return null;
    if (!isSafeAdContainer(chosen)) return null;
    const player = nearestLargeVideoHost(chosen);
    if (player && player !== chosen && chosen.getBoundingClientRect && player.getBoundingClientRect) {
      const rect = chosen.getBoundingClientRect();
      const host = player.getBoundingClientRect();
      if (host.width > 0 && rect.width > host.width * 0.72) return null;
    }
    return chosen;
  }

  function nearestLargeVideoHost(el) {
    let node = el;
    for (let i = 0; i < 7 && node; i++) {
      if (containsLargeVideo(node)) return node;
      node = node.parentElement;
    }
    return null;
  }

  function ruleKey(rule) {
    const pin = rule && rule.pin ? `${rule.pin.kind}\u0000${rule.pin.name}\u0000${rule.pin.value}` : '';
    return `${rule.host}\u0000${rule.selector}\u0000${pin}`;
  }

  function sanitizeRule(input) {
    if (!input || typeof input !== 'object') return null;
    const selector = String(input.selector || '').trim();
    const host = String(input.host || '').trim().toLowerCase();
    if (!selector || selector.length > 300) return null;
    if (!host || host.length > 253) return null;
    if (host !== '*' && !/^[a-z0-9.:-]+$/.test(host)) return null;
    if (/[{}<>]/.test(selector) || selector.includes(',')) return null;

    let pin = null;
    if (input.pin != null) {
      if (typeof input.pin !== 'object') return null;
      const kind = input.pin.kind;
      if (!['attr', 'class', 'query', 'text'].includes(kind)) return null;
      const name = String(input.pin.name || '').trim();
      const value = String(input.pin.value ?? '');
      if (!name || name.length > 80 || value.length > 80) return null;
      if (/[\r\n]/.test(name) || /[\r\n]/.test(value)) return null;
      pin = { kind, name, value };
    }

    let id = String(input.id || '');
    if (!/^cr_[a-z0-9]+$/i.test(id)) {
      id = `cr_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
    }
    const createdAt = Number.isFinite(Number(input.createdAt)) ? Number(input.createdAt) : Date.now();
    const label = String(input.label || formatRuleLabel(selector, pin)).slice(0, 180);
    return { id, host, selector, pin, label, createdAt };
  }

  function sanitizeRules(list) {
    if (!Array.isArray(list)) return [];
    const out = [];
    const seen = new Set();
    list.forEach((item) => {
      const rule = sanitizeRule(item);
      if (!rule) return;
      const key = ruleKey(rule);
      if (seen.has(key)) return;
      seen.add(key);
      out.push(rule);
    });
    return out.slice(-200);
  }

  root.LumenAdEngine = {
    compactLabel,
    labelKey,
    isAdLabelText,
    textNodeLooksLikeAd,
    isUniqueToken,
    isStableClass,
    buildTemplate,
    isBroadSelector,
    formatPin,
    formatRuleLabel,
    collectPins,
    pinMatches,
    hasAdWording,
    isSafeAdContainer,
    pickAdContainer,
    ruleKey,
    sanitizeRule,
    sanitizeRules
  };
})(typeof globalThis !== 'undefined' ? globalThis : this);
