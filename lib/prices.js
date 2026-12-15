'use strict';
// Prices: read the item text the game copies on Ctrl+C, look up similar listings on the
// official trade site, and convert everything to exalted with poe.ninja's exchange rates.
// No login is used anywhere.

const SKIP_SUFFIX = /\((implicit|rune|enchant|desecrated|fractured)\)\s*$/;
const SKIP_START = /^(Requires|Item Level|Grants Skill|Note:|Stack Size|Quality|Sockets|Corrupted|Unidentified|Mirrored|Level:|Spirit:|Limited to)/;

const numbersIn = t => (String(t).match(/[+-]?\d+(?:\.\d+)?/g) || []).map(Number);

function parseItem(text) {
  if (typeof text !== 'string' || !text.startsWith('Item Class:')) return null;
  const sections = text.replace(/\r/g, '').split(/\n-{4,}\n/).map(s => s.split('\n').map(l => l.trim()).filter(Boolean));
  const head = sections[0] || [];
  const itemClass = (head[0] || '').replace('Item Class:', '').trim();
  const rarityLine = head.find(l => l.startsWith('Rarity:'));
  if (!rarityLine) return null;
  const rarity = rarityLine.replace('Rarity:', '').trim();
  const names = head.filter(l => !l.startsWith('Item Class:') && !l.startsWith('Rarity:'));
  const item = { itemClass, rarity, name: names.length > 1 ? names[0] : '', base: names[names.length - 1] || '', ilvl: null, stack: null, mods: [] };
  let afterIlvl = false;
  for (const sec of sections.slice(1)) {
    for (const l of sec) {
      const iv = /^Item Level:\s*(\d+)/.exec(l); if (iv) { item.ilvl = +iv[1]; afterIlvl = true; }
      const st = /^Stack Size:\s*([\d,.\s]+)\//.exec(l); if (st) item.stack = +st[1].replace(/[^\d]/g, '');
    }
  }
  if (item.stack === null && rarity === 'Currency') item.stack = 1;
  if (!afterIlvl) return item;
  let seen = false;
  for (const sec of sections.slice(1)) {
    if (!seen) { if (sec.some(l => l.startsWith('Item Level:'))) seen = true; continue; }
    for (const l of sec) {
      if (SKIP_START.test(l) || SKIP_SUFFIX.test(l) || !/\d/.test(l)) continue;
      const t = l.replace(/\s*\((crafted|augmented)\)\s*$/, '');
      item.mods.push({ text: t, values: numbersIn(t) });
    }
  }
  return item;
}

// poe.ninja exchange overview → { tradeId: value in exalted }. Names map kept in _names.
function ratesFromNinja(json) {
  const out = { exalted: 1 };
  for (const l of (json && json.lines) || []) if (typeof l.primaryValue === 'number') out[l.id] = l.primaryValue;
  const names = {};
  for (const i of (json && json.items) || []) names[i.name] = i.id;
  Object.defineProperty(out, '_names', { value: names, enumerable: false });
  return out;
}

function toEx(amount, currency, rates) {
  const v = rates && rates[currency];
  return typeof v === 'number' && typeof amount === 'number' ? amount * v : null;
}

// ---------- trade site ----------
const TRADE = 'https://www.pathofexile.com/api/trade2';
const UA = 'poe2-tracker/1.0 (local desktop tool)';
const stripMarkup = s => String(s).replace(/\[([^\]|]*\|)?([^\]]*)\]/g, '$2');
const esc = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// Item mod lines → trade stat ids. One entry per mod; several ids when the trade site has
// more than one stat with the same wording.
function matchStats(mods, statsList) {
  const explicit = (statsList || []).filter(s => s.type === 'explicit' && !s.text.includes('\n'));
  const byText = new Map();
  for (const s of explicit) {
    const key = s.text.replace(/\s*\(Local\)$/, '');
    if (!byText.has(key)) byText.set(key, { re: new RegExp('^' + esc(key).replace(/#/g, '[+-]?\\d+(?:\\.\\d+)?') + '$'), ids: [] });
    byText.get(key).ids.push(s.id);
  }
  const out = [];
  for (const m of mods || []) {
    const t = m.text.replace(/^\+(?=\d)/, '');
    for (const [, e] of byText) {
      if (e.re.test(m.text) || e.re.test(t)) {
        const v = m.values[0];
        out.push({ ids: e.ids.slice(), min: typeof v === 'number' ? (Math.abs(v) <= 5 ? v : Math.floor(Math.abs(v) * 0.8) * Math.sign(v)) : undefined, text: m.text });
        break;
      }
    }
  }
  return out;
}

function buildQuery(item, matched) {
  const query = { status: { option: 'online' }, stats: [] };
  if (item.rarity === 'Unique' && item.name) { query.name = item.name; query.type = item.base; }
  else query.type = item.base;
  // Without a login the site allows only a simple query: one "and" group, plus one
  // "any of these" group for a mod whose wording matches several stats.
  if (item.rarity !== 'Unique') {
    const f = (id, m) => ({ id, value: m.min !== undefined ? { min: m.min } : {} });
    const single = (matched || []).filter(m => m.ids.length === 1), multi = (matched || []).find(m => m.ids.length > 1);
    if (single.length) query.stats.push({ type: 'and', filters: single.map(m => f(m.ids[0], m)) });
    if (multi) query.stats.push({ type: 'count', value: { min: 1 }, filters: multi.ids.map(id => f(id, multi)) });
  }
  return { query, sort: { price: 'asc' } };
}

function stashQuery(account) {
  return { query: { status: { option: 'any' }, stats: [], filters: { trade_filters: { filters: { account: { input: account } } } } }, sort: { price: 'asc' } };
}

class Busy extends Error { constructor(sec) { super('trade site busy, try again in ' + sec + 's'); this.retryAfter = sec; } }

// One queue for all trade calls; obeys the site's own rate-limit headers.
function createTrade({ fetch = globalThis.fetch, league, now = Date.now, sleep = ms => new Promise(r => setTimeout(r, ms)) }) {
  const blocked = { search: 0, fetch: 0 };
  // Two lanes: your own checks go first; stash checks (low) wait for a gap.
  const lanes = { high: [], low: [] }; let running = false;
  function pump() {
    if (running) return;
    const job = lanes.high.shift() || lanes.low.shift();
    if (!job) return;
    running = true;
    Promise.resolve().then(job.fn).then(job.ok, job.no).finally(() => { running = false; pump(); });
  }
  const queue = (fn, low) => new Promise((ok, no) => { (low ? lanes.low : lanes.high).push({ fn, ok, no }); pump(); });
  function note(kind, res) {
    for (const scope of ['ip', 'account']) {
      const pol = res.headers.get('x-rate-limit-' + scope), st = res.headers.get('x-rate-limit-' + scope + '-state');
      if (!pol || !st) continue;
      const P = pol.split(',').map(x => x.split(':').map(Number)), S = st.split(',').map(x => x.split(':').map(Number));
      P.forEach(([max, period], i) => {
        const [hits, , restricted] = S[i] || [];
        if (restricted > 0) blocked[kind] = Math.max(blocked[kind], now() + restricted * 1000);
        else if (hits >= max) blocked[kind] = Math.max(blocked[kind], now() + period * 1000);
      });
    }
  }
  async function call(kind, url, opt) {
    const wait = blocked[kind] - now();
    if (wait > 2000) throw new Busy(Math.ceil(wait / 1000)); // don't hang: say so and let the player retry
    if (wait > 0) await sleep(wait);
    const res = await fetch(url, { ...opt, headers: { 'User-Agent': UA, ...(opt && opt.headers) } });
    note(kind, res);
    if (res.status === 429) {
      const sec = +res.headers.get('retry-after') || 60;
      blocked[kind] = Math.max(blocked[kind], now() + sec * 1000);
      throw new Busy(sec);
    }
    if (res.status !== 200) throw new Error('trade site answered ' + res.status);
    return res.json();
  }
  const L = encodeURIComponent(league);
  return {
    search: (q, o) => queue(() => call('search', `${TRADE}/search/poe2/${L}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(q) }), o && o.low),
    fetchListings: (ids, qid, o) => ids.length ? queue(async () => {
      const j = await call('fetch', `${TRADE}/fetch/${ids.join(',')}?query=${qid}`);
      return (j.result || []).filter(Boolean).map(x => ({
        amount: x.listing && x.listing.price ? x.listing.price.amount : null,
        currency: x.listing && x.listing.price ? x.listing.price.currency : null,
        account: x.listing && x.listing.account ? x.listing.account.name : '',
        name: x.item.name || '', base: x.item.baseType || x.item.typeLine || '', rarity: x.item.rarity || '',
        mods: (x.item.explicitMods || []).map(m => stripMarkup(typeof m === 'string' ? m : m.description))
      }));
    }, o && o.low) : Promise.resolve([]),
    stats: () => queue(() => call('fetch', `${TRADE}/data/stats`)).then(j => j.result.flatMap(g => g.entries)),
    bases: () => queue(() => call('fetch', `${TRADE}/data/items`)).then(j => [...new Set(j.result.flatMap(g => g.entries).filter(e => !e.name && e.type).map(e => e.type))])
  };
}

async function priceCheck(item, { trade, rates, stats, bases, low }) {
  // A magic item's name holds its base inside it ("Shimmering Ruby Ring of the Whale"): find the longest base it contains.
  if (item.rarity === 'Magic' && bases && bases.length) {
    const b = bases.filter(x => item.base.includes(x)).sort((a, z) => z.length - a.length)[0];
    if (b) item = { ...item, base: b };
  }
  const out = { item: { name: item.name, base: item.base, rarity: item.rarity }, searched: [], listings: [] };
  if (item.rarity === 'Currency') {
    const id = rates && rates._names && rates._names[item.base];
    const v = id ? toEx(item.stack || 1, id, rates) : null;
    if (v !== null) { out.cheapestEx = v; out.each = rates[id]; }
    return out;
  }
  let matched = item.rarity === 'Unique' ? [] : matchStats(item.mods, stats);
  try {
    for (let attempt = 0; attempt <= 2; attempt++) {
      const s = await trade.search(buildQuery(item, matched), { low });
      out.searched = matched.map(m => m.text); out.total = s.total || 0;
      const few = !s.result || s.result.length < 3;
      if (s.result && s.result.length && (!few || attempt === 2 || matched.length <= 1)) {
        const ls = await trade.fetchListings(s.result.slice(0, 10), s.id, { low });
        out.listings = ls.map(l => ({ ...l, ex: toEx(l.amount, l.currency, rates) }))
          .sort((x, y) => (x.ex === null) - (y.ex === null) || (x.ex || 0) - (y.ex || 0));
        const exs = out.listings.map(l => l.ex).filter(v => v !== null);
        if (exs.length) out.cheapestEx = Math.min(...exs);
        return out;
      }
      if (!matched.length) break;
      matched = matched.slice(0, -1);
    }
  } catch (e) { out.error = e instanceof Busy ? e.message : 'trade site error: ' + e.message; out.listings = []; }
  return out;
}

module.exports = { parseItem, ratesFromNinja, toEx, matchStats, buildQuery, stashQuery, createTrade, priceCheck, stripMarkup, numbersIn };
