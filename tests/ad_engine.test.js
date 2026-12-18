const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');

const code = fs.readFileSync(path.join(__dirname, '../content/ad_engine.js'), 'utf8');
const sandbox = { console, URL };
vm.createContext(sandbox);
vm.runInContext(code, sandbox, { filename: 'ad_engine.js' });
const Engine = sandbox.LumenAdEngine;
assert.ok(Engine, 'engine should attach to the global');

function expect(actual, expected, message) {
  assert.strictEqual(actual, expected, message || `expected ${JSON.stringify(expected)} but got ${JSON.stringify(actual)}`);
}

[
  ['广告', true],
  ['【广告】', true],
  ['广告 01:23', true],
  ['AD', true],
  ['Ad', true],
  ['Sponsored', true],
  ['Sponsored content', false],
  ['广告 新规出台', false],
  ['advertisement', true],
  ['推广', true],
  ['赞助', true],
  ['AD广告', true],
  ['广告AD', true],
  ['跳过广告', false],
  ['Skip Ad', false],
  ['关闭广告', false],
  ['广告业收入创新高', false],
  ['如何做广告', false],
  ['address', false],
  ['download', false],
  ['这是一条比较长的广告说明文字', false],
  ['', false]
].forEach(([text, expected]) => {
  expect(Engine.isAdLabelText(text), expected, `isAdLabelText(${JSON.stringify(text)})`);
});

expect(Engine.labelKey('【广告】'), '广告');
expect(Engine.labelKey('广告 01:23'), '广告');
expect(Engine.labelKey('Sponsored'), 'sponsored');
expect(Engine.labelKey('如何做广告'), '');

expect(Engine.textNodeLooksLikeAd('广告', '广告', '广告 标题说明'), true, 'badge text node inside a card');
expect(Engine.textNodeLooksLikeAd('广告', '今天的广告收入已经公布', '今天的广告收入已经公布'), false, 'word inside a sentence');
expect(Engine.textNodeLooksLikeAd('今天的广告收入已经公布并且继续写很长', '今天的广告收入已经公布并且继续写很长', '今天的广告收入已经公布并且继续写很长'), false);

expect(Engine.buildTemplate({
  tag: 'div',
  classList: ['feed-card', 'is-ad', 'css-1ab2cd', 'is-active'],
  id: ''
}), 'div.feed-card.is-ad');

expect(Engine.buildTemplate({
  tag: 'span',
  classList: ['css-aaaaaa1'],
  id: '',
  parent: { tag: 'div', classList: ['feed-item', 'active'] }
}), 'div.feed-item > span');

expect(Engine.isBroadSelector('div'), true);
expect(Engine.isBroadSelector('div > span'), true);
expect(Engine.isBroadSelector('section.list > div'), false);

const pins = Engine.collectPins({
  classList: ['feed-card', 'is-active', 'css-1ab2cd'],
  attrs: {
    'data-type': 'ad',
    'data-id': '123456789012',
    style: 'color:red',
    id: 'card-12'
  },
  urls: ['https://example.com/a?id=12345678&isAd=1&utm_source=fb'],
  labels: ['广告'],
  base: 'https://example.com/'
});
expect(pins[0].kind, 'text');
expect(pins[0].value, '广告');
assert.ok(pins.some((pin) => pin.kind === 'query' && pin.name === 'isAd' && pin.value === '1'));
assert.ok(pins.some((pin) => pin.kind === 'attr' && pin.name === 'data-type' && pin.value === 'ad'));
assert.ok(pins.some((pin) => pin.kind === 'class' && pin.value === 'feed-card'));
assert.ok(!pins.some((pin) => pin.name === 'utm_source' || pin.name === 'data-id' || pin.value === 'css-1ab2cd' || pin.value === 'is-active'));

const meta = {
  classList: ['feed-card'],
  attrs: { 'data-type': 'ad' },
  urls: ['/item?isAd=1'],
  labels: ['广告'],
  base: 'https://shop.example/list'
};
expect(Engine.pinMatches(meta, null), true);
expect(Engine.pinMatches(meta, { kind: 'text', name: 'text', value: '广告' }), true);
expect(Engine.pinMatches(meta, { kind: 'text', name: 'text', value: '推广' }), false);
expect(Engine.pinMatches(meta, { kind: 'attr', name: 'data-type', value: 'ad' }), true);
expect(Engine.pinMatches(meta, { kind: 'attr', name: 'data-type', value: 'post' }), false);
expect(Engine.pinMatches(meta, { kind: 'query', name: 'isAd', value: '1' }), true);
expect(Engine.pinMatches(meta, { kind: 'class', name: 'class', value: 'feed-card' }), true);
expect(Engine.pinMatches(meta, { kind: 'class', name: 'class', value: 'other' }), false);

function wordingEl(spec) {
  return {
    id: spec.id || '',
    className: spec.className || '',
    getAttribute: (name) => (spec.attrs || {})[name] || null
  };
}
expect(Engine.hasAdWording(wordingEl({ attrs: { 'aria-label': '广告' } })), true);
expect(Engine.hasAdWording(wordingEl({ attrs: { title: '如何投放广告才能增长' } })), false);
expect(Engine.hasAdWording(wordingEl({ className: 'foo guanggao-box' })), true);
expect(Engine.hasAdWording(wordingEl({ className: 'download pad-label' })), false);
expect(Engine.hasAdWording(wordingEl({ className: 'video-sponsored' })), true);

const view = { innerWidth: 1200, innerHeight: 800 };
function mockEl(tag, rect, children, extra) {
  const el = {
    tagName: tag,
    children: children || [],
    parentElement: null,
    textContent: (extra && extra.textContent) || '',
    ownerDocument: { defaultView: view },
    getBoundingClientRect: () => rect,
    getAttribute: (name) => (extra && extra.attrs ? extra.attrs[name] : null) || null,
    querySelectorAll(sel) {
      const found = [];
      const walk = (node) => {
        if (sel === 'video' && node.tagName === 'VIDEO') found.push(node);
        (node.children || []).forEach(walk);
      };
      walk(el);
      return found;
    }
  };
  (children || []).forEach((child) => {
    child.parentElement = el;
  });
  return el;
}

const badge = mockEl('SPAN', { width: 36, height: 16 }, [], { textContent: '广告' });
const info = mockEl('DIV', { width: 280, height: 70 }, [badge], { textContent: '广告 标题' });
const image = mockEl('IMG', { width: 280, height: 140 });
const card = mockEl('DIV', { width: 300, height: 220 }, [image, info], { textContent: '广告 标题' });
const card2 = mockEl('DIV', { width: 300, height: 210 }, [], { textContent: '普通标题' });
const card3 = mockEl('DIV', { width: 300, height: 200 }, [], { textContent: '另一条' });
const list = mockEl('DIV', { width: 320, height: 700 }, [card, card2, card3], { textContent: '广告 标题 普通标题 另一条' });
mockEl('BODY', { width: 1200, height: 800 }, [list]);
assert.strictEqual(Engine.pickAdContainer(badge), card, 'ad badge should hide its card, not the whole list');

const word = mockEl('SPAN', { width: 30, height: 16 }, [], { textContent: '广告' });
const paragraph = mockEl('P', { width: 460, height: 28 }, [word], { textContent: '今天的广告收入已经公布' });
const article = mockEl('ARTICLE', { width: 640, height: 900 }, [paragraph], { textContent: 'x'.repeat(600) });
mockEl('BODY', { width: 1200, height: 800 }, [article]);
expect(Engine.pickAdContainer(word), null, 'a word inside a sentence should not be hidden');

const overlayLabel = mockEl('SPAN', { width: 40, height: 16 }, [], { textContent: '广告' });
const overlay = mockEl('DIV', { width: 300, height: 60 }, [overlayLabel], { textContent: '广告' });
const video = mockEl('VIDEO', { width: 640, height: 360 });
const player = mockEl('DIV', { width: 640, height: 420 }, [video, overlay], { textContent: '广告' });
mockEl('BODY', { width: 1200, height: 800 }, [player]);
assert.strictEqual(Engine.pickAdContainer(overlayLabel), overlay, 'overlay badge should hide the overlay, not the player');
expect(Engine.pickAdContainer(player), null, 'the main player should not be hidden');

const controlLabel = mockEl('SPAN', { width: 36, height: 14 }, [], { textContent: '广告' });
const controlBar = mockEl('DIV', { width: 640, height: 48 }, [controlLabel], { textContent: '广告' });
const video2 = mockEl('VIDEO', { width: 640, height: 360 });
const player2 = mockEl('DIV', { width: 640, height: 420 }, [video2, controlBar], { textContent: '广告' });
mockEl('BODY', { width: 1200, height: 800 }, [player2]);
expect(Engine.pickAdContainer(controlLabel), null, 'player control bar should stay visible');

const bannerLabel = mockEl('SPAN', { width: 40, height: 16 }, [], { textContent: '推广' });
const banner = mockEl('DIV', { width: 960, height: 90 }, [bannerLabel], { textContent: '推广' });
const header = mockEl('HEADER', { width: 1200, height: 90 }, [banner], { textContent: '推广' });
mockEl('BODY', { width: 1200, height: 800 }, [header]);
assert.strictEqual(Engine.pickAdContainer(bannerLabel), banner, 'banner inside the header should be hidden without hiding the header');

const longArticle = mockEl('ARTICLE', { width: 640, height: 420 }, [], { textContent: `广告${'内容'.repeat(300)}` });
mockEl('BODY', { width: 1200, height: 800 }, [longArticle]);
expect(Engine.pickAdContainer(longArticle), null, 'a long article that merely contains 广告 should stay');

const markedCard = mockEl('DIV', { width: 320, height: 220 }, [], { textContent: `广告${'内容'.repeat(300)}` });
markedCard.className = 'guanggao-box';
markedCard.id = '';
mockEl('BODY', { width: 1200, height: 800 }, [markedCard]);
assert.strictEqual(Engine.pickAdContainer(markedCard), markedCard, 'an explicitly marked ad card can still be hidden');

const rule = Engine.sanitizeRule({
  id: 'cr_abc123',
  host: 'Example.COM',
  selector: 'div.feed-card',
  pin: { kind: 'attr', name: 'data-type', value: 'ad' },
  createdAt: 10
});
expect(rule.host, 'example.com');
expect(rule.pin.value, 'ad');
expect(Engine.sanitizeRule({ host: 'example.com', selector: 'div, body' }), null);
const deduped = Engine.sanitizeRules([
  rule,
  { ...rule, createdAt: 99, label: 'newer' }
]);
expect(deduped.length, 1);
expect(deduped[0].createdAt, 10);

console.log('ad_engine tests passed');
