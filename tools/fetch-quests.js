'use strict';
// Downloads every quest page listed on poe2db.tw/us/Quest (PoE 2 1.0 game data, CC BY-NC-SA 3.0)
// and saves the parsed quests: name, act, optional, reward, and each quest step with its areas and NPC lines.
// Usage: node tools/fetch-quests.js <out.json>
const fs = require('node:fs');

const BASE = 'https://poe2db.tw/us/';
const sleep = ms => new Promise(r => setTimeout(r, ms));
const decode = s => s.replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&nbsp;/g, ' ');
const text = h => decode(h.replace(/<script[\s\S]*?<\/script>/g, '').replace(/<style[\s\S]*?<\/style>/g, '')
  .replace(/<br\s*\/?>/g, '\n').replace(/<\/(tr|p|div|li|h\d|td|th)>/g, '\n').replace(/<[^>]+>/g, ' '))
  .split('\n').map(s => s.replace(/[ \t]+/g, ' ').trim()).filter(Boolean);

const CACHE = process.env.QUEST_CACHE;
async function get(url) {
  const f = CACHE && require('node:path').join(CACHE, encodeURIComponent(url.slice(BASE.length) || 'index') + '.html');
  if (f && fs.existsSync(f)) return fs.readFileSync(f, 'utf8');
  const html = await fetchPage(url);
  if (f) { fs.mkdirSync(CACHE, { recursive: true }); fs.writeFileSync(f, html); }
  return html;
}
async function fetchPage(url) {
  for (let i = 0; i < 3; i++) {
    const r = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0' } });
    if (r.ok) return r.text();
    await sleep(1500);
  }
  throw new Error('failed ' + url);
}

function parseQuest(html, slug) {
  const L = text(html);
  // Header block: "<name>", optional "Optional", "Act N", "Reward: ...", summary; then "#", "Name", then numbered states.
  const h = L.indexOf('#');
  const head = L.slice(0, h);
  const actIdx = head.findIndex(l => /^Act \d+$/.test(l) || l === 'Interlude' || /^Act /.test(l));
  const TYPES = /^(Optional|Normal|Important|MasterMission|Side|Main)$/;
  const type = TYPES.test(head[actIdx - 1]) ? head[actIdx - 1] : '';
  const name = type ? head[actIdx - 2] : head[actIdx - 1];
  const optional = type === 'Optional';
  const act = actIdx >= 0 ? head[actIdx] : null;
  const reward = (head.find(l => l.startsWith('Reward:')) || '').replace(/^Reward:\s*/, '');
  const states = [];
  let i = L.indexOf('Name', h) + 1, cur = null;
  for (; i < L.length; i++) {
    const l = L[i];
    if (/^Edit$|^Wikis Content/.test(l)) break;
    if (/^\d+$/.test(l) && L[i + 1] && !/^\d+$/.test(L[i + 1])) {
      cur = { n: +l, title: L[i + 1], desc: L[i + 2] && !/^Area:/.test(L[i + 2]) ? L[i + 2] : '', areas: [], npc: [] };
      states.push(cur); i += cur.desc ? 2 : 1; continue;
    }
    if (!cur) continue;
    const m = /^Area:\s*(.*?)(?:\s+NPC:\s*(.*))?$/.exec(l);
    if (m) { cur.areas.push(...m[1].split(/\s*,\s*/).filter(Boolean)); if (m[2]) cur.npc.push(m[2]); continue; }
    if (/^[A-Z][^:]{1,40}:\s/.test(l)) cur.npc.push(l);
  }
  for (const s of states) s.areas = [...new Set(s.areas)];
  return { slug, name, act, type, optional, reward, states };
}

(async () => {
  const list = await get(BASE + 'Quest');
  const slugs = [...new Set([...list.matchAll(/<a class="Quest"[^>]*href="([^"]+)"/g)].map(m => m[1]))];
  console.log(slugs.length + ' quests');
  const out = [];
  for (const s of slugs) {
    try { out.push(parseQuest(await get(BASE + s), s)); process.stdout.write('.'); }
    catch (e) { console.log('\n' + s + ': ' + e.message); }
    await sleep(350);
  }
  fs.writeFileSync(process.argv[2], JSON.stringify(out, null, 1));
  console.log('\nsaved ' + out.length);
})();
