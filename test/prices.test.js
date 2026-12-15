'use strict';
const test = require('node:test');
const assert = require('node:assert');
const P = require('../lib/prices.js');

const WAND = `Item Class: Wands
Rarity: Rare
Glyph Spire
Attuned Wand
--------
Requires: Level 19
--------
Item Level: 28
--------
25% increased Spell Damage (implicit)
--------
Grants Skill: Level 8 Mana Drain
--------
13% more Spell Damage
+26 to maximum Mana
+2 to Level of all Chaos Spell Skills
16% increased Mana Regeneration Rate
10% increased Light Radius`;

// ---------- Task 1 ----------
test('parseItem: rare wand', () => {
  const it = P.parseItem(WAND);
  assert.strictEqual(it.itemClass, 'Wands');
  assert.strictEqual(it.rarity, 'Rare');
  assert.strictEqual(it.name, 'Glyph Spire');
  assert.strictEqual(it.base, 'Attuned Wand');
  assert.strictEqual(it.ilvl, 28);
  assert.deepStrictEqual(it.mods.find(m => /Chaos Spell/.test(m.text)), { text: '+2 to Level of all Chaos Spell Skills', values: [2] });
  assert.deepStrictEqual(it.mods.find(m => /more Spell/.test(m.text)), { text: '13% more Spell Damage', values: [13] });
  assert.ok(!it.mods.some(m => /increased Spell Damage/.test(m.text)), 'implicit left out');
  assert.ok(!it.mods.some(m => /Grants Skill/.test(m.text)), 'skill line left out');
  assert.strictEqual(it.mods.length, 5);
});
test('parseItem: not an item', () => {
  assert.strictEqual(P.parseItem('hello world'), null);
  assert.strictEqual(P.parseItem('https://x.y'), null);
  assert.strictEqual(P.parseItem(''), null);
  assert.strictEqual(P.parseItem(null), null);
});
test('parseItem: currency stack', () => {
  const it = P.parseItem('Item Class: Stackable Currency\nRarity: Currency\nExalted Orb\n--------\nStack Size: 4/5000');
  assert.strictEqual(it.rarity, 'Currency');
  assert.strictEqual(it.base, 'Exalted Orb');
  assert.strictEqual(it.stack, 4);
});
test('parseItem: normal item has no mods', () => {
  const it = P.parseItem('Item Class: Wands\nRarity: Normal\nAttuned Wand\n--------\nRequires: Level 19\n--------\nItem Level: 30\n--------\nGrants Skill: Level 8 Mana Drain');
  assert.strictEqual(it.base, 'Attuned Wand');
  assert.deepStrictEqual(it.mods, []);
});
test('toEx and ratesFromNinja', () => {
  assert.ok(Math.abs(P.toEx(5, 'chaos', { exalted: 1, chaos: 2.24 }) - 11.2) < 1e-9);
  assert.strictEqual(P.toEx(3, 'rune-x', { exalted: 1 }), null);
  const r = P.ratesFromNinja({ core: { primary: 'exalted' }, lines: [{ id: 'chaos', primaryValue: 2.24 }, { id: 'divine', primaryValue: 46.28 }] });
  assert.strictEqual(r.exalted, 1); assert.strictEqual(r.chaos, 2.24); assert.strictEqual(r.divine, 46.28);
});

// ---------- Task 2 ----------
const STATS = [
  { id: 'explicit.stat_4226189338', text: '# to Level of all Chaos Spell Skills', type: 'explicit' },
  { id: 'fractured.stat_4226189338', text: '# to Level of all Chaos Spell Skills', type: 'fractured' },
  { id: 'explicit.stat_586295982', text: '#% more Spell Damage', type: 'explicit' },
  { id: 'explicit.stat_3217704906', text: '#% more Spell Damage', type: 'explicit' },
  { id: 'explicit.stat_1050105434', text: '# to maximum Mana', type: 'explicit' },
  { id: 'explicit.stat_789117908', text: '#% increased Mana Regeneration Rate', type: 'explicit' }
];
test('matchStats: explicit ids, min 80%, duplicates grouped', () => {
  assert.deepStrictEqual(P.matchStats([{ text: '+2 to Level of all Chaos Spell Skills', values: [2] }], STATS),
    [{ ids: ['explicit.stat_4226189338'], min: 2, text: '+2 to Level of all Chaos Spell Skills' }]);
  const m = P.matchStats([{ text: '13% more Spell Damage', values: [13] }, { text: '10% increased Light Radius', values: [10] }], STATS);
  assert.strictEqual(m.length, 1, 'unknown stat dropped');
  assert.deepStrictEqual(m[0].ids, ['explicit.stat_586295982', 'explicit.stat_3217704906']);
  assert.strictEqual(m[0].min, 10);
});
test('buildQuery: rare, unique, no mods', () => {
  const rare = P.parseItem(WAND);
  const q = P.buildQuery(rare, P.matchStats(rare.mods, STATS));
  assert.strictEqual(q.query.type, 'Attuned Wand');
  assert.strictEqual(q.query.status.option, 'online');
  assert.deepStrictEqual(q.sort, { price: 'asc' });
  assert.strictEqual(q.query.stats.length, 2, 'one and group + one count group (trade site limit without login)');
  assert.strictEqual(q.query.stats[0].type, 'and'); assert.strictEqual(q.query.stats[0].filters.length, 3);
  assert.strictEqual(q.query.stats[1].type, 'count'); assert.strictEqual(q.query.stats[1].value.min, 1); assert.strictEqual(q.query.stats[1].filters.length, 2);
  assert.strictEqual(q.query.name, undefined);
  const uq = P.buildQuery({ rarity: 'Unique', name: 'Sacred Flame', base: 'Shrine Sceptre', mods: [] }, []);
  assert.strictEqual(uq.query.name, 'Sacred Flame'); assert.strictEqual(uq.query.type, 'Shrine Sceptre');
  const nq = P.buildQuery({ rarity: 'Normal', name: '', base: 'Attuned Wand', mods: [] }, []);
  assert.deepStrictEqual(nq.query.stats, []);
});

function fakeFetch(script) {
  const calls = [];
  const f = async (url, opt) => {
    calls.push({ url, opt });
    const r = script(url, opt, calls.length);
    return { status: r.status || 200, headers: { get: k => (r.headers || {})[k.toLowerCase()] ?? null }, json: async () => r.body };
  };
  f.calls = calls; return f;
}
const LISTING = (amount, currency) => ({ listing: { price: { amount, currency }, account: { name: 'Seller#1' } }, item: { name: 'X', typeLine: 'Attuned Wand', explicitMods: [{ description: '+2 to Level of all [Chaos|Chaos] Spell Skills' }] } });

test('trade queue reports busy when the rate window is full', async () => {
  let t = 0; const slept = [];
  const fetch = fakeFetch(() => ({ headers: { 'x-rate-limit-ip': '5:10:60', 'x-rate-limit-ip-state': '5:10:0' }, body: { id: 'q', total: 0, result: [] } }));
  const trade = P.createTrade({ fetch, league: 'L', now: () => t, sleep: async ms => { slept.push(ms); t += ms; } });
  await trade.search({ query: {} });
  await assert.rejects(trade.search({ query: {} }), /busy, try again in 10s/);
  assert.strictEqual(slept.length, 0);
});
test('priceCheck: 429 gives a busy message, no throw', async () => {
  const fetch = fakeFetch(() => ({ status: 429, headers: { 'retry-after': '7' }, body: {} }));
  const trade = P.createTrade({ fetch, league: 'L', now: () => 0, sleep: async () => {} });
  const r = await P.priceCheck(P.parseItem(WAND), { trade, rates: { exalted: 1, chaos: 2.24 }, stats: STATS });
  assert.strictEqual(r.error, 'trade site busy, try again in 7s');
  assert.deepStrictEqual(r.listings, []);
});
test('priceCheck: zero results drops mods, max 2 retries, then no listings', async () => {
  const fetch = fakeFetch(() => ({ body: { id: 'q', total: 0, result: [] } }));
  const trade = P.createTrade({ fetch, league: 'L', now: () => 0, sleep: async () => {} });
  const r = await P.priceCheck(P.parseItem(WAND), { trade, rates: { exalted: 1 }, stats: STATS });
  assert.strictEqual(fetch.calls.length, 3);
  assert.deepStrictEqual(r.listings, []);
  assert.strictEqual(r.cheapestEx, undefined);
});
test('priceCheck: listings priced in exalted, cheapest first', async () => {
  const fetch = fakeFetch(url => url.includes('/search/') ? { body: { id: 'q', total: 3, result: ['a', 'b', 'c'] } } : { body: { result: [LISTING(3, 'rune-x'), LISTING(1, 'chaos'), LISTING(1, 'exalted')] } });
  const trade = P.createTrade({ fetch, league: 'L', now: () => 0, sleep: async () => {} });
  const r = await P.priceCheck(P.parseItem(WAND), { trade, rates: { exalted: 1, chaos: 2.24 }, stats: STATS });
  assert.strictEqual(r.listings.length, 3);
  assert.deepStrictEqual(r.listings.map(l => l.ex), [1, 2.24, null], 'cheapest in exalted first, unknown currency last');
  assert.strictEqual(r.cheapestEx, 1);
  assert.deepStrictEqual(r.listings[0].mods, ['+2 to Level of all Chaos Spell Skills']);
  assert.ok(r.searched.includes('+2 to Level of all Chaos Spell Skills'));
});
test('priceCheck: currency uses rates, no trade call', async () => {
  const fetch = fakeFetch(() => { throw new Error('no trade call expected'); });
  const trade = P.createTrade({ fetch, league: 'L', now: () => 0, sleep: async () => {} });
  const rates = P.ratesFromNinja({ lines: [{ id: 'chaos', primaryValue: 2.24 }], items: [{ id: 'chaos', name: 'Chaos Orb' }] });
  const r = await P.priceCheck(P.parseItem('Item Class: Stackable Currency\nRarity: Currency\nChaos Orb\n--------\nStack Size: 3/5000'), { trade, rates, stats: STATS });
  assert.ok(Math.abs(r.cheapestEx - 6.72) < 1e-9);
});

// ---------- Task 3 ----------
test('stashQuery: by account, any status', () => {
  const q = P.stashQuery('Name#1234');
  assert.strictEqual(q.query.filters.trade_filters.filters.account.input, 'Name#1234');
  assert.strictEqual(q.query.status.option, 'any');
});

// ---------- Task 4 ruling ----------
test('priceCheck: under 3 results drops a mod and searches again', async () => {
  let n = 0;
  const fetch = fakeFetch(url => url.includes('/search/') ? (++n === 1 ? { body: { id: 'q1', total: 1, result: ['a'] } } : { body: { id: 'q2', total: 4, result: ['a', 'b', 'c', 'd'] } }) : { body: { result: [LISTING(1, 'exalted')] } });
  const trade = P.createTrade({ fetch, league: 'L', now: () => 0, sleep: async () => {} });
  const r = await P.priceCheck(P.parseItem(WAND), { trade, rates: { exalted: 1 }, stats: STATS });
  assert.strictEqual(n, 2);
  assert.strictEqual(r.total, 4);
  assert.strictEqual(r.searched.length, 3, 'one mod fewer than the 4 matched');
});

// ---------- Final review fixes ----------
test('numbersIn: reads numbers with signs and decimals', () => {
  assert.deepStrictEqual(P.numbersIn('Adds 5 to 10 Fire Damage'), [5, 10]);
  assert.deepStrictEqual(P.numbersIn('+1.5% to Chaos Resistance'), [1.5]);
  assert.deepStrictEqual(P.numbersIn('Life Leech'), []);
});
test('priceCheck: Magic item searches its real base type', async () => {
  const fetch = fakeFetch(url => url.includes('/search/') ? { body: { id: 'q', total: 3, result: ['a', 'b', 'c'] } } : { body: { result: [LISTING(1, 'exalted')] } });
  const trade = P.createTrade({ fetch, league: 'L', now: () => 0, sleep: async () => {} });
  const item = P.parseItem('Item Class: Rings\nRarity: Magic\nShimmering Ruby Ring of the Whale\n--------\nItem Level: 20\n--------\n+20 to maximum Mana');
  await P.priceCheck(item, { trade, rates: { exalted: 1 }, stats: STATS, bases: ['Ring', 'Ruby Ring', 'Iron Ring'] });
  assert.strictEqual(JSON.parse(fetch.calls[0].opt.body).query.type, 'Ruby Ring');
});
test('fetchListings: base comes from baseType when present', async () => {
  const fetch = fakeFetch(() => ({ body: { result: [{ listing: { price: { amount: 1, currency: 'exalted' }, account: { name: 'A' } }, item: { name: '', typeLine: 'Shimmering Ruby Ring of the Whale', baseType: 'Ruby Ring', rarity: 'Magic', explicitMods: [] } }] } }));
  const trade = P.createTrade({ fetch, league: 'L', now: () => 0, sleep: async () => {} });
  const ls = await trade.fetchListings(['a'], 'q');
  assert.strictEqual(ls[0].base, 'Ruby Ring');
});
test('trade: a long wait fails fast as busy instead of hanging', async () => {
  let t = 0;
  const fetch = fakeFetch(() => ({ status: 429, headers: { 'retry-after': '30' }, body: {} }));
  const trade = P.createTrade({ fetch, league: 'L', now: () => t, sleep: async ms => { t += ms; } });
  await assert.rejects(trade.search({ query: {} }), /busy, try again in 30s/);
  t += 5000;
  await assert.rejects(trade.search({ query: {} }), /busy, try again in 25s/);
  assert.strictEqual(fetch.calls.length, 1, 'second call never reached the site');
});
test('trade: your own check jumps ahead of queued stash checks', async () => {
  const order = []; let release;
  const gate = new Promise(r => { release = r; });
  const fetch = async (url, opt) => { const tag = JSON.parse(opt.body).tag; order.push(tag); if (tag === 'low1') await gate; return { status: 200, headers: { get: () => null }, json: async () => ({ id: 'q', total: 0, result: [] }) }; };
  const trade = P.createTrade({ fetch, league: 'L', now: () => 0, sleep: async () => {} });
  const a = trade.search({ tag: 'low1' }, { low: true });
  const b = trade.search({ tag: 'low2' }, { low: true });
  await new Promise(r => setImmediate(r));
  const c = trade.search({ tag: 'high' });
  release(); await Promise.all([a, b, c]);
  assert.deepStrictEqual(order, ['low1', 'high', 'low2']);
});
