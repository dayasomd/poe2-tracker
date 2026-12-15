'use strict';
// PoE 2 tracker: local-only server. Reads the game's Client.txt, keeps your
// campaign and map progress in data/state.json, serves the page on 127.0.0.1.
// No dependencies: run with `node server.js`.

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { createTracker, emptyState } = require('./lib/tracker');
const prices = require('./lib/prices');

const ROOT = __dirname;
const DATA = process.env.TRACKER_DATA || path.join(ROOT, 'data'); // override used by tests
const STATE_FILE = path.join(DATA, 'state.json');
const SETTINGS_FILE = path.join(DATA, 'settings.json');
const PUBLIC = path.join(ROOT, 'public');
const GUIDES = path.join(ROOT, 'guides');
const DEFAULT_LOG = 'C:\\Program Files (x86)\\Steam\\steamapps\\common\\Path of Exile 2\\logs\\Client.txt';
const FIRST_RUN_MAX_REPLAY = 100 * 1024 * 1024; // replay an existing log fully only if it's under 100 MB

fs.mkdirSync(DATA, { recursive: true });

function readJson(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; }
}
function writeJsonAtomic(file, obj) {
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(obj, null, 1));
  fs.renameSync(tmp, file);
}

const settings = Object.assign({ logPath: DEFAULT_LOG, port: 4747, charName: '', league: 'Conquerors of Wraeclast', tradeAccount: '' }, readJson(SETTINGS_FILE, {}));
if (process.env.TRACKER_LOG) settings.logPath = process.env.TRACKER_LOG;
if (process.env.TRACKER_PORT) settings.port = +process.env.TRACKER_PORT;
// Which zones lead into which (1.0 game data): used to tell your characters apart.
const LINKS = readJson(path.join(ROOT, 'lib', 'areas.json'), {});
const makeTracker = st => createTracker(st, { links: LINKS });
const saved = readJson(STATE_FILE, null);
let tracker = makeTracker(saved && saved.state ? saved.state : emptyState());
let offset = saved && typeof saved.offset === 'number' ? saved.offset : null;
let savedLogPath = saved && saved.logPath;
// Saves from before characters were kept apart get rebuilt from the game log once (your ticks are kept).
const needsRebuild = !!(saved && saved.state && (saved.state.version || 1) < 2);
if (settings.charName) tracker.lockTo(settings.charName);

// ---------- saving ----------
let saveTimer = null;
function saveSoon() {
  if (saveTimer) return;
  saveTimer = setTimeout(() => { saveTimer = null; saveNow(); }, 1000);
}
// Saved offset counts whole lines only, so an unfinished line is re-read next time.
function saveNow() {
  const off = offset === null ? null : offset - partial.length;
  try { writeJsonAtomic(STATE_FILE, { offset: off, logPath: settings.logPath, savedAt: Date.now(), state: tracker.state }); }
  catch (e) { console.error('Could not save state:', e.message); }
}

// ---------- live updates (server-sent events) ----------
const clients = new Set();
let pushTimer = null;
function pushSoon() {
  if (pushTimer) return;
  pushTimer = setTimeout(() => {
    pushTimer = null;
    const msg = 'data: ' + JSON.stringify(snapshot()) + '\n\n';
    for (const res of clients) res.write(msg);
  }, 300);
}
let logStatus = { ok: false, message: 'Starting', size: 0 };
// The page gets your other characters as a short list only, and not the undo data.
function pageState() {
  const st = tracker.state, chars = {};
  for (const [k, d] of Object.entries(st.chars)) chars[k] = { name: d.character.name, cls: d.character.cls, level: d.character.level, lastAt: d.character.lastAt };
  return { ...st, chars, sel: st.sel ? { at: st.sel.at } : null };
}
function snapshot() {
  return { now: Date.now(), state: pageState(), settings: { logPath: settings.logPath, charName: settings.charName, league: settings.league, tradeAccount: settings.tradeAccount }, log: logStatus,
    prices: { rates: rates.values, ratesAt: rates.at, ratesError: rates.error, recent: recentPrices, stash } };
}

// ---------- prices (poe.ninja rates + official trade search; no login) ----------
let trade = prices.createTrade({ league: settings.league });
const rates = { values: null, at: 0, error: null, loading: null };
const recentPrices = [];
const stash = { account: '', items: [], total: 0, at: 0, busy: false, error: null, checked: 0 };
let tradeStats = null;
async function getRates(force) {
  if (!force && rates.values && Date.now() - rates.at < 30 * 60 * 1000) return rates.values;
  if (rates.loading) return rates.loading;
  rates.loading = (async () => {
    try {
      const r = await fetch('https://poe.ninja/poe2/api/economy/exchange/current/overview?league=' + encodeURIComponent(settings.league) + '&type=Currency', { headers: { 'User-Agent': 'poe2-tracker/1.0 (local desktop tool)' } });
      if (r.status !== 200) throw new Error('poe.ninja answered ' + r.status);
      rates.values = prices.ratesFromNinja(await r.json()); rates.at = Date.now(); rates.error = null;
    } catch (e) { rates.error = 'currency rates unavailable: ' + e.message; }
    rates.loading = null; pushSoon();
    return rates.values;
  })();
  return rates.loading;
}
let tradeBases = null;
async function getBases() {
  if (!tradeBases) { try { tradeBases = await trade.bases(); } catch { return []; } }
  return tradeBases;
}
async function getStats() {
  if (!tradeStats) tradeStats = await trade.stats();
  return tradeStats;
}
let lastText = '', lastAt = 0, lastResult = null;
// Price one copied item. The same text again within 2 s gives the same answer (no second search).
// id: set by the popup's copy so it shows only its own result.
async function priceText(text, id = Date.now()) {
  const item = prices.parseItem(text);
  if (!item) return null;
  if (text === lastText && Date.now() - lastAt < 2000 && lastResult) {
    const again = { ...(await lastResult), id, at: Date.now() };
    recentPrices.unshift(again); recentPrices.length = Math.min(recentPrices.length, 10); pushSoon();
    return again;
  }
  lastText = text; lastAt = Date.now();
  const pending = (async () => {
    const r = await getRates();
    let stats = [];
    if (item.rarity !== 'Currency' && item.rarity !== 'Unique') { try { stats = await getStats(); } catch (e) { return { item: { name: item.name, base: item.base, rarity: item.rarity }, searched: [], listings: [], error: 'trade site error: ' + e.message }; } }
    return prices.priceCheck(item, { trade, rates: r || { exalted: 1 }, stats, bases: item.rarity === 'Magic' ? await getBases() : [] });
  })();
  lastResult = pending;
  const res = await pending;
  res.at = Date.now(); res.id = id;
  if (lastResult === pending) lastResult = Promise.resolve(res);
  recentPrices.unshift(res); recentPrices.length = Math.min(recentPrices.length, 10);
  pushSoon();
  return res;
}
// Your public stash listings, then what similar items sell for (10 at a time; the trade site limits searches).
async function stashRefresh(more) {
  if (stash.busy) return;
  if (!settings.tradeAccount) { stash.error = 'set your trade account name in Settings'; pushSoon(); return; }
  stash.busy = true; stash.error = null; pushSoon();
  try {
    const r = await getRates() || { exalted: 1 };
    if (!more || stash.account !== settings.tradeAccount) {
      const s = await trade.search(prices.stashQuery(settings.tradeAccount), { low: true });
      stash.account = settings.tradeAccount; stash.total = s.total || 0; stash.ids = (s.result || []).slice(0, 40); stash.qid = s.id; stash.items = []; stash.checked = 0;
      for (let i = 0; i < stash.ids.length; i += 10) {
        const ls = await trade.fetchListings(stash.ids.slice(i, i + 10), stash.qid, { low: true });
        stash.items.push(...ls.map(l => ({ ...l, ex: prices.toEx(l.amount, l.currency, r) })));
      }
      stash.at = Date.now(); pushSoon();
    }
    const stats = await getStats();
    for (const it of stash.items.slice(stash.checked, stash.checked + 10)) {
      const item = { rarity: it.rarity || 'Rare', name: it.name, base: it.base, mods: it.mods.map(t => ({ text: t, values: prices.numbersIn(t) })) };
      const pc = await prices.priceCheck(item, { trade, rates: r, stats, bases: await getBases(), low: true });
      it.similarCheapestEx = pc.cheapestEx; it.similarError = pc.error; it.similarTotal = pc.total;
      stash.checked++; pushSoon();
      if (pc.error && /busy/.test(pc.error)) break;
    }
  } catch (e) { stash.error = e.message; }
  stash.busy = false; pushSoon();
}
function changed() { saveSoon(); pushSoon(); }

// ---------- following the log ----------
// Bytes of an unfinished last line. Kept as raw bytes so a multi-byte character
// split across reads is never corrupted, and so the saved offset is exact.
let partial = Buffer.alloc(0);
function readNew() {
  try { readNewInner(); }
  catch (e) {
    // e.g. the file is locked for a moment: try again next second instead of crashing
    logStatus = { ok: false, message: 'Could not read the log: ' + e.message, size: 0 };
    pushSoon();
  }
}
function readNewInner() {
  let st;
  try { st = fs.statSync(settings.logPath); }
  catch {
    if (logStatus.ok || logStatus.message !== 'Log file not found') { logStatus = { ok: false, message: 'Log file not found', size: 0 }; pushSoon(); }
    return;
  }
  if (offset === null || savedLogPath !== settings.logPath) {
    // First run with this log: replay it if reasonably small, otherwise start at the end.
    offset = st.size <= FIRST_RUN_MAX_REPLAY ? 0 : st.size;
    savedLogPath = settings.logPath;
    partial = Buffer.alloc(0);
  }
  if (st.size < offset) { offset = 0; partial = Buffer.alloc(0); } // the game started a fresh log
  if (!logStatus.ok || logStatus.size !== st.size) { logStatus = { ok: true, message: 'Following the game log', size: st.size }; }
  if (st.size === offset) return;
  const fd = fs.openSync(settings.logPath, 'r');
  let any = false;
  try {
    const CHUNK = 4 * 1024 * 1024;
    while (offset < st.size) {
      const len = Math.min(CHUNK, st.size - offset);
      const buf = Buffer.alloc(len);
      const n = fs.readSync(fd, buf, 0, len, offset);
      if (!n) break;
      offset += n;
      const data = Buffer.concat([partial, buf.subarray(0, n)]);
      const cut = data.lastIndexOf(0x0a);
      if (cut < 0) { partial = data; continue; }
      partial = Buffer.from(data.subarray(cut + 1));
      for (const line of data.toString('utf8', 0, cut).split(/\r?\n/)) if (tracker.applyLine(line)) any = true;
    }
  } finally { fs.closeSync(fd); }
  if (any) changed(); else saveSoon();
}

// ---------- guides ----------
// Guides ship with the app (guides/) and can also be dropped into the data folder
// (Tracker Data/guides/): those are live-editable and win over a built-in guide with the same id.
// type "build" = stage-by-stage build plan, type "coach" = current advice; others are checklists.
const USER_GUIDES = path.join(DATA, 'guides');
function readGuideDir(dir) {
  let files = [];
  try { files = fs.readdirSync(dir).filter(f => f.endsWith('.json')); } catch { return []; }
  const out = [];
  for (const f of files.sort()) {
    const g = readJson(path.join(dir, f), null);
    const ok = g && g.id && g.title && (g.type === 'build' ? Array.isArray(g.stages) : g.type === 'coach' ? true : g.type === 'route' || g.type === 'campaign' ? Array.isArray(g.acts) : Array.isArray(g.sections));
    out.push(ok ? g : { id: f, title: f + ' (could not read: check its JSON)', sections: [], broken: true });
  }
  return out;
}
function listGuides() {
  const byId = new Map();
  for (const g of [...readGuideDir(GUIDES), ...readGuideDir(USER_GUIDES)]) byId.set(g.id, g);
  const list = [...byId.values()];
  // The campaign guide says which game log lines tick which steps.
  const camp = list.find(g => g.type === 'campaign' && !g.broken);
  const sig = JSON.stringify(camp ? camp.signals || [] : []);
  if (sig !== lastSignals) { lastSignals = sig; tracker.setSignals(JSON.parse(sig)); }
  return list;
}
let lastSignals = null;

// ---------- http ----------
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png' };
function send(res, code, body, type = 'application/json; charset=utf-8') {
  res.writeHead(code, { 'Content-Type': type, 'Cache-Control': 'no-store' });
  res.end(typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body));
}
function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on('data', c => { size += c.length; if (size > 1e6) { reject(new Error('too big')); req.destroy(); } else chunks.push(c); });
    req.on('end', () => { try { resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {}); } catch (e) { reject(e); } });
    req.on('error', reject);
  });
}

const api = {
  'GET /api/state': () => snapshot(),
  'GET /api/guides': () => listGuides(),
  'POST /api/check': b => {
    const g = String(b.guide || ''), s = String(b.step || '');
    if (!g || !s) throw new Error('guide and step needed');
    const c = tracker.state.checklist;
    c[g] = c[g] || {};
    if (b.done) c[g][s] = true; else delete c[g][s];
    changed(); return { ok: true };
  },
  'POST /api/run': b => {
    const run = tracker.state.maps.runs.find(r => r.key === b.key);
    if (!run) throw new Error('run not found');
    if (typeof b.notes === 'string') run.notes = b.notes.slice(0, 2000);
    if (typeof b.loot === 'string') run.loot = b.loot.slice(0, 2000);
    if (typeof b.tier === 'string') run.tier = b.tier.slice(0, 10);
    changed(); return { ok: true };
  },
  'POST /api/gear': b => {
    // What you're wearing in a slot, in your own words, so the Build tab (and Claude) can compare.
    if (typeof b.slot !== 'string' || !/^[a-z0-9-]{1,30}$/.test(b.slot)) throw new Error('bad slot');
    const gear = tracker.state.gear || (tracker.state.gear = {});
    const have = typeof b.have === 'string' ? b.have.trim().slice(0, 300) : '';
    if (have) gear[b.slot] = { have, level: tracker.state.character.level || null, at: Date.now() };
    else delete gear[b.slot];
    changed(); return { ok: true };
  },
  'POST /api/character': b => {
    // You picked who you are playing: the tracker follows that character from now on.
    const name = String(b.name || '').trim();
    if (!name || !(name === tracker.state.character.name || name in tracker.state.chars)) throw new Error('unknown character');
    if (settings.charName) throw new Error('Tracking is locked to ' + settings.charName + ' in Settings');
    tracker.choose(name);
    saveNow(); changed(); return { ok: true };
  },
  'POST /api/run/delete': b => {
    const runs = tracker.state.maps.runs;
    const i = runs.findIndex(r => r.key === b.key);
    if (i < 0) throw new Error('run not found');
    runs.splice(i, 1);
    if (tracker.state.current && tracker.state.current.runKey === b.key) tracker.state.current.runKey = null;
    changed(); return { ok: true };
  },
  'POST /api/settings': b => {
    const newPath = typeof b.logPath === 'string' ? b.logPath.trim() : '';
    const pathChanged = newPath && newPath !== settings.logPath;
    if (pathChanged) settings.logPath = newPath;
    if (typeof b.tradeAccount === 'string') settings.tradeAccount = b.tradeAccount.trim().slice(0, 60);
    if (typeof b.league === 'string' && b.league.trim() && b.league.trim() !== settings.league) {
      settings.league = b.league.trim().slice(0, 60); trade = prices.createTrade({ league: settings.league }); rates.at = 0; getRates(true);
    }
    if (typeof b.charName === 'string') {
      settings.charName = b.charName.trim();
      if (settings.charName) tracker.lockTo(settings.charName);
      else tracker.unlock();
    }
    writeJsonAtomic(SETTINGS_FILE, settings);
    // A different log file: rebuild from it instead of adding it on top (no double counting).
    if (pathChanged) rebuild(); else { readNew(); changed(); }
    return { ok: true };
  },
  'POST /api/reset': b => {
    const s = tracker.state;
    if (b.what === 'campaign') {
      // the character you are playing starts over (name kept); other characters are not touched
      const e = emptyState();
      s.campaign = e.campaign; s.quest = e.quest; s.passives = e.passives;
      if (s.current && (s.current.kind === 'campaign' || s.current.kind === 'town')) s.current = null;
    } else if (b.what === 'maps') {
      s.maps = emptyState().maps;
      if (s.current) s.current.runKey = null;
    } else throw new Error('what must be campaign or maps');
    saveNow(); changed(); return { ok: true };
  },
  'POST /api/rescan': () => { rebuild(); return { ok: true }; },
  'POST /api/price': async b => (await priceText(String(b.text || ''))) || { error: 'not an item: hover an item in game and press Ctrl+C' },
  'GET /api/price/last': () => recentPrices[0] || null,
  'GET /api/rates': async () => ({ rates: await getRates(), at: rates.at, error: rates.error }),
  'GET /api/stash': () => stash,
  'POST /api/stash/refresh': b => { stashRefresh(!!b.more); return { ok: true }; }
};

// Rebuild everything from the start of the current log; keeps your ticks and gear, per character.
function rebuild() {
  const manual = tracker.manualData();
  tracker = makeTracker(emptyState());
  lastSignals = null; listGuides(); // signals again for the new tracker
  if (settings.charName) tracker.lockTo(settings.charName);
  offset = 0; partial = Buffer.alloc(0); savedLogPath = settings.logPath;
  readNew();
  tracker.restoreManual(manual); // the log decides who is active now
  saveNow(); changed();
}

// Only this PC's own page may talk to the tracker (blocks other websites and DNS rebinding).
function localOnly(req) {
  const okHost = h => h === `127.0.0.1:${settings.port}` || h === `localhost:${settings.port}`;
  if (!okHost(req.headers.host || '')) return false;
  const origin = req.headers.origin;
  if (origin && !okHost(origin.replace(/^http:\/\//, ''))) return false;
  return true;
}

const server = http.createServer((req, res) => {
  handle(req, res).catch(e => { try { send(res, 400, { error: String(e && e.message || e) }); } catch { /* connection gone */ } });
});
async function handle(req, res) {
  if (!localOnly(req)) return send(res, 403, { error: 'forbidden' });
  const url = new URL(req.url, 'http://localhost');

  if (url.pathname === '/events') {
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive' });
    res.write('data: ' + JSON.stringify(snapshot()) + '\n\n');
    clients.add(res);
    const ping = setInterval(() => res.write(': ping\n\n'), 25000);
    req.on('close', () => { clearInterval(ping); clients.delete(res); });
    return;
  }
  if (url.pathname === '/api/export') {
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Disposition': 'attachment; filename="poe2-tracker-export.json"' });
    return res.end(JSON.stringify(tracker.state, null, 1));
  }
  const handler = api[req.method + ' ' + url.pathname];
  if (handler) {
    try { const body = req.method === 'POST' ? await readBody(req) : null; return send(res, 200, await handler(body || {})); }
    catch (e) { return send(res, 400, { error: e.message }); }
  }
  if (req.method !== 'GET') return send(res, 404, { error: 'not found' });
  const rel = url.pathname === '/' ? 'index.html' : decodeURIComponent(url.pathname).replace(/^\/+/, '');
  const file = path.resolve(PUBLIC, rel);
  if (!file.startsWith(PUBLIC + path.sep)) return send(res, 403, 'forbidden', 'text/plain');
  fs.readFile(file, (err, buf) => err ? send(res, 404, 'not found', 'text/plain') : send(res, 200, buf, TYPES[path.extname(file)] || 'application/octet-stream'));
}

// Never let one bad event stop tracking mid-session.
process.on('uncaughtException', e => { console.error('Error (tracker keeps running):', e); saveNow(); });
process.on('unhandledRejection', e => { console.error('Error (tracker keeps running):', e); });

const embedded = require.main !== module; // loaded by the desktop app (main.js)
server.on('error', e => {
  if (e.code === 'EADDRINUSE') console.error(`Port ${settings.port} is busy: the tracker is probably already running. Open http://127.0.0.1:${settings.port}`);
  else console.error(e);
  if (!embedded) process.exit(1); // the desktop app shows the already-running tracker instead
});
server.listen(settings.port, '127.0.0.1', () => {
  console.log(`PoE 2 tracker running: http://127.0.0.1:${settings.port}`);
  console.log(`Reading: ${settings.logPath}`);
  console.log('Leave this window open while you play. Close it to stop the tracker.');
  listGuides(); // loads the campaign guide's log signals
  if (needsRebuild) rebuild(); else readNew();
  setInterval(readNew, 1000);
  getRates(); setInterval(() => getRates(), 30 * 60 * 1000); // currency values for the Prices tab
});
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => { saveNow(); process.exit(0); });

module.exports = { priceText, saveNow, url: `http://127.0.0.1:${settings.port}/`, dataDir: DATA };
