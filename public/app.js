{
'use strict';
let snap = null;
let guides = [];
const $ = id => document.getElementById(id);
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const VIEWS = ['now', 'build', 'campaign', 'maps', 'guides', 'prices', 'settings'];
let pickedStage = null; // a stage you clicked on the Build tab; null = follow your progress

function fmt(ms) {
  if (!ms || ms < 0) ms = 0;
  const s = Math.floor(ms / 1000), h = Math.floor(s / 3600), m = Math.floor(s % 3600 / 60), sec = s % 60;
  return h ? `${h}h ${String(m).padStart(2, '0')}m` : `${m}m ${String(sec).padStart(2, '0')}s`;
}
const clock = ts => ts ? new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '';
const day = ts => ts ? new Date(ts).toLocaleDateString([], { month: 'short', day: 'numeric' }) : '';

// Time still running in the current zone (not yet saved by the server).
function running() {
  const c = snap && snap.state.current;
  if (!c || c.paused) return 0;
  return Math.max(0, Date.now() - c.segStart);
}
const cur = () => snap && snap.state.current;
const kindLabel = c => !c ? '' : c.kind === 'campaign' ? `Act ${c.act}` : c.kind === 'town' ? (c.act ? `Act ${c.act} town` : 'Town') : c.kind === 'map' ? 'Endgame map' : c.kind === 'hideout' ? 'Hideout' : c.kind === 'hub' ? 'Realmgate' : 'Other area';

async function post(url, body) {
  const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}) });
  if (!r.ok) { const e = await r.json().catch(() => ({})); alertBox(e.error || 'Something went wrong'); }
}
function alertBox(msg) { const s = $('status'); s.textContent = msg; s.className = 'pill bad'; }

// ---------- build plan ----------
const buildDoc = () => guides.find(g => g.type === 'build' && !g.broken);
const coachDoc = () => guides.find(g => g.type === 'coach' && !g.broken);
const checklists = () => guides.filter(g => !['build', 'coach', 'route', 'campaign'].includes(g.type));
const routeDoc = () => guides.find(g => g.type === 'route' && !g.broken);
// How far you are: the highest act you've entered, or "endgame" once you've run a map.
function progress() {
  const st = snap.state;
  const acts = Object.keys(st.campaign.acts).map(Number).filter(a => a >= 1 && a <= 6);
  return { act: acts.length ? Math.max(...acts) : 1, endgame: st.maps.runs.length > 0 };
}
function autoStage(b) {
  const p = progress();
  if (p.endgame) { const e = b.stages.find(s => s.endgame); if (e) return e; }
  return b.stages.find(s => (s.acts || []).includes(p.act)) || b.stages[0];
}
function currentStage(b) { return (pickedStage && b.stages.find(s => s.id === pickedStage)) || autoStage(b); }
const copyBtn = (text, label) => `<button type="button" class="ghost" data-copy="${esc(text)}">${esc(label || 'Copy')}</button>`;

function coachCard(compact) {
  const c = coachDoc();
  if (!c || !(c.now || []).length) return '';
  return `<div class="card coach"><h2>${esc(c.title)}</h2>${c.updated ? `<p class="dim small">Updated ${esc(c.updated)}</p>` : ''}
    <ul class="tight">${(compact ? c.now.slice(0, 4) : c.now).map(l => `<li>${esc(l)}</li>`).join('')}</ul></div>`;
}
function lookForNow() {
  const b = buildDoc(); if (!b) return '';
  const s = autoStage(b);
  return `<div class="card"><h2>Look for now <span class="prog">${esc(s.label)}</span></h2>
    <ol class="tight">${(s.statPriority || []).slice(0, 5).map(x => `<li>${esc(x)}</li>`).join('')}</ol>
    ${b.vendorRegex ? `<div class="row"><code class="rx">${esc(b.vendorRegex)}</code>${copyBtn(b.vendorRegex, 'Copy vendor search')}</div>` : ''}
    <p class="dim small">Full plan on the Build tab.</p></div>`;
}
// Passive map. Main path = gold numbers; weapon set 1 = blue A1.., set 2 = purple B1..; refund = red X.
function treeInfo(m) {
  const taken = snap.state.passives || {}, pid = new Map();
  const add = (hs, ids) => (hs || []).forEach((h, i) => pid.set(h, ids[i]));
  add(m.path, m.pathIds || []); add(m.set1, m.set1Ids || []); add(m.set2, m.set2Ids || []); add(m.refund, m.refundIds || []);
  const has = h => !!taken[pid.get(h)];
  const refundLeft = (m.refund || []).filter(has);
  const ready = !m.refundAfter || has(m.refundAfter);
  const next = m.path.find(h => !has(h));
  return { taken, has, refundLeft, ready, next, pid };
}
// ---------- tree zoom: kept across page refreshes, per tree ----------
const treeView = {};
function tvGet(svg) { return (treeView[svg.dataset.full] || svg.dataset.full.split(' ').map(Number)).slice(); }
function tvSet(svg, v) {
  const f = svg.dataset.full.split(' ').map(Number);
  v[2] = Math.min(f[2], Math.max(f[2] / 15, v[2])); v[3] = v[2] * f[3] / f[2];
  treeView[svg.dataset.full] = v; svg.setAttribute('viewBox', v.join(' '));
}
function tvPoint(svg, cx, cy) { const p = svg.createSVGPoint(); p.x = cx; p.y = cy; return p.matrixTransform(svg.getScreenCTM().inverse()); }
function tvZoom(svg, k, px, py) {
  const v = tvGet(svg);
  if (px === undefined) { px = v[0] + v[2] / 2; py = v[1] + v[3] / 2; }
  const f = svg.dataset.full.split(' ').map(Number), nw = Math.min(f[2], Math.max(f[2] / 15, v[2] * k)), r = nw / v[2];
  tvSet(svg, [px - (px - v[0]) * r, py - (py - v[1]) * r, nw, v[3] * r]);
}
document.addEventListener('wheel', e => {
  const svg = e.target.closest && e.target.closest('svg.tree'); if (!svg) return;
  e.preventDefault(); const p = tvPoint(svg, e.clientX, e.clientY);
  tvZoom(svg, e.deltaY < 0 ? 0.8 : 1.25, p.x, p.y);
}, { passive: false });
let tvDrag = null;
document.addEventListener('pointerdown', e => {
  const svg = e.target.closest && e.target.closest('svg.tree'); if (!svg || e.button !== 0) return;
  tvDrag = { key: svg.dataset.full, x: e.clientX, y: e.clientY }; svg.classList.add('drag');
});
document.addEventListener('pointermove', e => {
  if (!tvDrag) return;
  const svg = document.querySelector(`svg.tree[data-full="${tvDrag.key}"]`); if (!svg) return;
  const s = svg.getScreenCTM().a, v = tvGet(svg);
  v[0] -= (e.clientX - tvDrag.x) / s; v[1] -= (e.clientY - tvDrag.y) / s;
  tvDrag.x = e.clientX; tvDrag.y = e.clientY; tvSet(svg, v);
});
document.addEventListener('pointerup', () => { if (tvDrag) document.querySelectorAll('svg.tree.drag').forEach(s => s.classList.remove('drag')); tvDrag = null; });
document.addEventListener('click', e => {
  const b = e.target.closest && e.target.closest('[data-tz]'); if (!b) return;
  const svg = b.parentElement.nextElementSibling; if (!svg || !svg.matches('svg.tree')) return;
  const z = b.dataset.tz;
  if (z === 'in') tvZoom(svg, 0.7); else if (z === 'out') tvZoom(svg, 1.43);
  else if (z === 'fit') { delete treeView[svg.dataset.full]; svg.setAttribute('viewBox', svg.dataset.full); }
  else if (z === 'next') { const [x, y] = svg.dataset.next.split(' ').map(Number), f = svg.dataset.full.split(' ').map(Number), w = f[2] / 5; tvSet(svg, [x - w / 2, y - w * f[3] / f[2] / 2, w, 0]); }
});
function treeSvg(m) {
  const T = treeInfo(m), has = T.has;
  const by = Object.fromEntries(m.nodes.map(n => [n.id, n]));
  const roles = new Map([[m.start, ['start', 'W']]]);
  m.path.forEach((h, i) => roles.set(h, ['main', String(i + 1)]));
  (m.set1 || []).forEach((h, i) => roles.set(h, ['s1', 'A' + (i + 1)]));
  (m.set2 || []).forEach((h, i) => roles.set(h, ['s2', 'B' + (i + 1)]));
  (m.refund || []).forEach(h => roles.set(h, ['rf', '✗']));
  const line = (a, b, cls) => by[a] && by[b] ? `<line class="${cls}" x1="${by[a].x}" y1="${by[a].y}" x2="${by[b].x}" y2="${by[b].y}"/>` : '';
  const edges = m.edges.map(([a, b]) => {
    const ra = roles.get(a), rb = roles.get(b);
    if (!ra || !rb) return line(a, b, 'e');
    const k = [ra[0], rb[0]];
    if (k.includes('rf')) return line(a, b, 'e rf' + ((ra[0] !== 'rf' || has(a)) && (rb[0] !== 'rf' || has(b)) ? ' live' : ''));
    const got = (ra[0] === 'start' || has(a)) && (rb[0] === 'start' || has(b));
    const cls = k.includes('s1') ? 's1' : k.includes('s2') ? 's2' : '';
    return line(a, b, `e on ${cls}${got ? ' got' : ''}`);
  }).join('');
  const dots = m.nodes.filter(n => !roles.has(n.id)).map(n => `<circle class="n ${n.kind}" cx="${n.x}" cy="${n.y}" r="${n.kind === 'notable' ? 34 : 20}"><title>${esc(n.name)}</title></circle>`).join('');
  const marks = [...roles].filter(([h]) => by[h]).map(([h, [role, lab]]) => {
    const n = by[h], big = n.kind === 'notable', got = has(h), nx = h === T.next && T.ready;
    if (role === 'start') return `<g class="p start"><circle cx="${n.x}" cy="${n.y}" r="70"/><text x="${n.x}" y="${n.y}">W</text><text class="lbl" x="${n.x + 90}" y="${n.y}">Witch start</text></g>`;
    if (role === 'rf') return `<g class="p rf${got ? ' live' : ' gone'}"><circle cx="${n.x}" cy="${n.y}" r="${big ? 62 : 44}"><title>${esc(n.name)}: ${got ? 'REFUND this' : 'refunded'}</title></circle><text x="${n.x}" y="${n.y}">${got ? '✗' : ''}</text>${got && big ? `<text class="lbl rfl" x="${n.x + 80}" y="${n.y}">REFUND: ${esc(n.name)}</text>` : ''}</g>`;
    return `<g class="p ${role}${big ? ' big' : ''}${got ? ' got' : ''}${nx ? ' nx' : ''}"><circle cx="${n.x}" cy="${n.y}" r="${big ? 62 : 44}"><title>${lab}. ${esc(n.name)}${got ? ' (taken)' : nx ? ' (take this next)' : ''}</title></circle><text x="${n.x}" y="${n.y}" class="${lab.length > 2 ? 'sm' : ''}">${got ? '✓' : lab}</text>${big || nx ? `<text class="lbl ${role}" x="${n.x + 80}" y="${n.y}">${nx ? 'NEXT: ' : ''}${esc(n.name)}</text>` : ''}</g>`;
  }).join('');
  const full = [m.box.x, m.box.y, m.box.w + 900, m.box.h].join(' ');
  const nn = T.next && by[T.next];
  const vb = treeView[full] ? treeView[full].join(' ') : full;
  return `<div class="treebar"><button data-tz="in" title="Zoom in">＋</button><button data-tz="out" title="Zoom out">－</button><button data-tz="fit">Whole tree</button>${nn ? '<button data-tz="next">Go to next node</button>' : ''}<span class="dim small">Mouse wheel = zoom · drag = move</span></div><svg class="tree" data-full="${full}"${nn ? ` data-next="${nn.x} ${nn.y}"` : ''} viewBox="${vb}" preserveAspectRatio="xMidYMid meet">${edges}${dots}${marks}</svg>`;
}
// What the game log says you took, against this map.
function treeStatus(m) {
  const T = treeInfo(m), ids = m.pathIds || [];
  const got = m.path.filter(T.has).length;
  const name = h => (m.nodes.find(n => n.id === h) || {}).name || h;
  const k = T.next ? m.path.indexOf(T.next) : -1;
  const sets = ['set1', 'set2'].filter(x => m[x]).map((x, i) => `<span class="${x === 'set1' ? 's1t' : 's2t'}">Weapon set ${i + 1}: ${m[x].filter(T.has).length}/${m[x].length}</span>`).join(' · ');
  const known = new Set([...ids, ...(m.set1Ids || []), ...(m.set2Ids || []), ...(m.refundIds || [])]);
  const off = Object.entries(T.taken).filter(([id]) => !known.has(id));
  let todo;
  if (T.refundLeft.length && T.ready) todo = `<b class="rfn">Now refund ${T.refundLeft.length}:</b> ${T.refundLeft.map(h => esc(name(h))).join(', ')} <span class="small">(red ✗ on the map; right-click a taken node in game to refund it, costs a little gold)</span>`;
  else todo = T.next ? `Take next: <b class="nxt">#${k + 1} ${esc(name(T.next))}</b>${T.refundLeft.length ? ` <span class="small rfn">then refund the ${T.refundLeft.length} red ✗ nodes</span>` : ''}` : 'Main path done.';
  return `<p class="treestat"><b>You have ${got} of ${m.path.length}.</b> ${todo}</p>${sets ? `<p class="small">${sets}</p>` : ''}
    ${off.length ? `<p class="small">Taken but not on this map: ${off.map(([, n]) => esc(n)).join(', ')}</p>` : ''}`;
}
function gemLinks(k) {
  const sup = k.supports || [];
  return `<div class="links"><span class="gem main">${esc(k.name)}</span>${sup.map(x => `<span class="link"></span><span class="gem sup">${esc(x)}</span>`).join("")}</div>`;
}
function viewBuild() {
  const b = buildDoc();
  if (!b) return `<div class="card"><h2>Build</h2><p class="empty">No build plan found.</p></div>`;
  const s = currentStage(b), auto = autoStage(b), gear = snap.state.gear || {};
  return `<div class="card"><h2>${esc(b.title)}</h2>
    <div class="row">${b.stages.map(x => `<button type="button" class="${x.id === s.id ? '' : 'ghost'}" data-stage="${esc(x.id)}">${esc(x.label)}${x.id === auto.id ? ' ●' : ''}</button>`).join('')}</div>
    <p class="dim small">● = where you are now (follows your progress automatically).${pickedStage ? ' <a href="#build" data-stage="">Back to auto</a>' : ''}</p>
    ${s.summary ? `<p>${esc(s.summary)}</p>` : ''}</div>
  ${coachCard(false)}
  <div class="grid" style="margin-top:14px">
    <div class="card"><h2>Skills</h2>${(s.skills || []).map(k => `<div class="skill">${k.set ? `<span class="dim small">${esc(k.set)}</span>` : ''}${gemLinks(k)}
      ${k.note ? `<div class="why">${esc(k.note)}</div>` : ''}</div>`).join('')}
      ${s.gemPriority ? `<p class="small"><b>Level first:</b> ${s.gemPriority.map(esc).join(' → ')}</p>` : ''}</div>
    <div class="card"><h2>Stat priority (all gear)</h2><ol class="tight">${(s.statPriority || []).map(x => `<li>${esc(x)}</li>`).join('')}</ol>
      ${b.vendorRegex ? `<div class="row"><code class="rx">${esc(b.vendorRegex)}</code>${copyBtn(b.vendorRegex, 'Copy vendor search')}</div><p class="dim small">Paste into the vendor's search box: it highlights spell levels, movement speed and life.</p>` : ''}</div>
  </div>
  ${s.treeMap ? `<div class="card" style="margin-top:14px"><h2>Passive tree: click in this order</h2>${treeStatus(s.treeMap)}<p class="dim small">✓ = taken (read from the game log). Gold = main path in click order, the glowing one is next. Blue A = weapon set 1, purple B = weapon set 2. Red ✗ = refund. Bigger circles are notables; hover for names. Drawn from the real 1.0 tree.</p>${treeSvg(s.treeMap)}</div>` : ''}
  <div class="card" style="margin-top:14px"><h2>Gear: what to look for, slot by slot</h2>
    <p class="dim small">Type what you're wearing (short). It's saved, and it's what Claude reads when you ask "is this better?".</p>
    <div class="scroll"><table><tr><th>Slot</th><th>Look for</th><th>You have</th></tr>
    ${(s.lookFor || []).map(l => `<tr><td><b>${esc(l.label)}</b></td><td>${esc(l.want)}${l.tip ? `<span class="why">${esc(l.tip)}</span>` : ''}</td>
      <td class="have"><input type="text" data-gear="${esc(l.slot)}" value="${esc(gear[l.slot] ? gear[l.slot].have : '')}" placeholder="e.g. +2 chaos wand, 40 spell dmg"></td></tr>`).join('')}
    </table></div></div>
  <div class="grid" style="margin-top:14px">
    ${(s.ascendancy || []).length ? `<div class="card"><h2>Ascendancy</h2><ol class="tight">${s.ascendancy.map(x => `<li>${esc(x)}</li>`).join('')}</ol></div>` : ''}
    ${(s.passives || []).length ? `<div class="card"><h2>Passive tree</h2><ul class="tight">${s.passives.map((x, i) => { const got = false; return `<li${got ? ' class="got"' : ''}>${got ? '✓ ' : ''}${esc(x)}</li>`; }).join('')}</ul></div>` : ''}
    ${(s.quests || []).length ? `<div class="card"><h2>Quest rewards to take</h2><ul class="tight">${s.quests.map(x => `<li>${esc(x)}</li>`).join('')}</ul></div>` : ''}
    ${(s.pro || []).length ? `<div class="card"><h2>League-start tips</h2><ul class="tight">${s.pro.map(x => `<li>${esc(x)}</li>`).join('')}</ul></div>` : ''}
  </div>
  ${b.source ? `<p class="dim small" style="margin-top:12px">${esc(b.source)}</p>` : ''}`;
}

// ---------- campaign steps ----------
const campDoc = () => guides.find(g => g.type === 'campaign' && !g.broken);
function campCtx() {
  const st = snap.state, visited = new Set();
  let maxAct = 0;
  for (const [a, A] of Object.entries(st.campaign.acts)) {
    for (const id of Object.keys(A.zones)) visited.add(id);
    if (+a >= 1 && +a <= 6 && Object.keys(A.zones).length) maxAct = Math.max(maxAct, +a);
  }
  return { visited, maxAct, quest: st.quest || {}, ticks: st.checklist.campaign || {}, old: st.checklist['lich-campaign'] || {}, nPass: Object.keys(st.passives || {}).length };
}
// Each step: 'tick' (you ticked it), 'log' (the game log shows it), 'past' (you are past it), '' (not done)
function campStatus(doc, ctx) {
  const all = new Map();
  for (const a of doc.acts) {
    for (const z of a.zones) for (const x of z.steps) all.set(x.id, { x, act: a.act });
    for (const n of a.notes || []) if (n && n.id) all.set(n.id, { x: n, act: a.act });
  }
  const st = new Map();
  for (const [id, { x, act }] of all) {
    let v = '';
    if (ctx.ticks[id] || ctx.old[id]) v = 'tick';
    else if (ctx.quest[id] || (x.enter && ctx.visited.has(x.enter)) || (x.passives && ctx.nPass >= x.passives)) v = 'log';
    else if (x.tag === 'story' && ctx.maxAct > act) v = 'past';
    st.set(id, v);
  }
  for (let i = 0; i < 4; i++) for (const [id, { x }] of all) if (!st.get(id) && (x.implied || []).some(k => ctx.visited.has(k) || st.get(k))) st.set(id, 'past');
  return st;
}
const campShown = (x, ctx, st) => !x.after || ctx.visited.has(x.after) || !!st.get(x.after);
const TAGS = { opt: 'optional', boss: 'boss', league: 'league', build: 'your build' };
function stepRow(x, v) {
  const auto = v === 'log' || v === 'past';
  return `<label class="stp${v ? ' done' : ''}${x.star ? ' star' : ''}"><input type="checkbox" data-guide="campaign" data-step="${esc(x.id)}"${v ? ' checked' : ''}${auto ? ' disabled' : ''}>
    <span class="txt">${x.star ? '<b class="st">★</b> ' : ''}${esc(x.text)}${x.reward ? ` <span class="rw">→ ${esc(x.reward)}</span>` : ''}${TAGS[x.tag] ? `<span class="tg ${x.tag}">${TAGS[x.tag]}</span>` : ''}${v === 'log' ? '<span class="how">✓ seen in game log</span>' : v === 'past' ? '<span class="how">✓ you are past this</span>' : ''}${x.why ? `<span class="why">${esc(x.why)}</span>` : ''}</span></label>`;
}
function campCard(c) {
  const doc = campDoc();
  if (!doc || !c || c.act === null || c.act === undefined || c.kind === 'map' || c.kind === 'hideout') return '';
  const A = doc.acts.find(a => a.act === c.act); if (!A) return '';
  const ctx = campCtx(), st = campStatus(doc, ctx), open = z => z.steps.filter(x => campShown(x, ctx, st));
  const here = A.zones.find(z => z.id === c.id), town = A.zones.find(z => z.kind === 'town');
  const main = A.zones.filter(z => z.kind === 'main');
  let far = -1; main.forEach((z, i) => { if (ctx.visited.has(z.id) || z.id === c.id) far = i; });
  const nz = main.slice(far + 1).find(z => !ctx.visited.has(z.id));
  const farLevel = far >= 0 ? main[far].level : 0;
  const skipped = main.slice(0, Math.max(far, 0)).filter(z => !ctx.visited.has(z.id) && z.id !== c.id);
  const hereSteps = here ? open(here) : [];
  const todoHere = hereSteps.filter(x => !st.get(x.id));
  const townTodo = town && (!here || here.kind !== 'town') ? open(town).filter(x => !st.get(x.id)) : [];
  const missed = A.zones.filter(z => z !== here && z.kind !== 'town' && z.kind !== 'league' && z.level < farLevel)
    .flatMap(z => open(z).filter(x => x.star && !st.get(x.id)).map(x => ({ x, z })));
  const notes = (A.notes || []).filter(n => n && n.id);
  const doneMain = main.filter(z => ctx.visited.has(z.id)).length;
  const pct = main.length ? Math.round(doneMain / main.length * 100) : 0;
  const strip = A.zones.filter(z => z.kind === 'main' || z.kind === 'side' || z.kind === 'trial').map(z => {
    const isHere = z.id === c.id, been = ctx.visited.has(z.id), star = z.steps.some(x => x.star && !st.get(x.id) && campShown(x, ctx, st));
    return `<span class="z${isHere ? ' here' : been ? ' been' : ''}${z.kind !== 'main' ? ' side' : ''}${z === nz ? ' nextz' : ''}" title="${esc(z.steps.filter(x => x.star).map(x => x.text + (x.reward ? ': ' + x.reward : '')).join(' / '))}">${isHere ? '➤ ' : been ? '✓ ' : ''}${esc(z.name)}${star ? ' ★' : ''}</span>`;
  }).join('<span class="zarrow">›</span>');
  return `<div class="card camp">
    <h2>Act ${c.act}: what to do <span class="prog">${doneMain}/${main.length} zones</span></h2>
    <div class="pbar"><div style="width:${pct}%"></div></div>
    <div class="here"><div class="lbl">${here && here.kind === 'town' ? 'IN TOWN' : 'IN THIS ZONE'}: ${esc((here ? here.name : (c.name || c.id)).toUpperCase())}</div>
      ${hereSteps.length ? hereSteps.map(x => stepRow(x, st.get(x.id))).join('') : '<p class="dim">Nothing to do here. Run to the exit.</p>'}
      ${here && here.note ? `<p class="dim small">${esc(here.note)}</p>` : ''}
      ${hereSteps.length && !todoHere.length ? '<p class="ok small">All done here.</p>' : ''}</div>
    ${nz ? `<div class="nextzone"><span class="dim small">NEXT ZONE</span> <b>${esc(nz.name)}</b> <span class="kind">area level ${esc(nz.level)}</span>
      ${open(nz).filter(x => !st.get(x.id) && (x.star || x.tag === 'story' || x.tag === 'boss')).slice(0, 5).map(x => `<div class="small">• ${x.star ? '★ ' : ''}${esc(x.text)}${x.reward ? ' → ' + esc(x.reward) : ''}</div>`).join('')}</div>`
      : '<div class="nextzone"><b>Every zone of this act visited.</b> Finish what is left, then go on to the next act.</div>'}
    ${townTodo.length ? `<div class="townbox"><div class="lbl">NEXT TIME IN TOWN</div>${townTodo.map(x => stepRow(x, '')).join('')}</div>` : ''}
    ${missed.length ? `<div class="missed"><div class="lbl">LEFT BEHIND: your build guide says these are worth it</div>${missed.map(({ x, z }) => stepRow(Object.assign({}, x, { text: z.name + ': ' + x.text }), '')).join('')}<p class="dim small">Did it already? Tick it.</p></div>` : ''}
    ${skipped.length ? `<p class="small">Not visited yet: ${skipped.map(z => esc(z.name)).join(', ')}</p>` : ''}
    ${notes.length ? `<details><summary>Your build, this act (${notes.filter(n => st.get(n.id)).length}/${notes.length})</summary>${notes.map(n => stepRow(Object.assign({ tag: 'build' }, n), st.get(n.id))).join('')}</details>` : ''}
    <div class="zstrip">${strip}</div>
    <p class="dim small">✓ been there · ➤ you are here · ★ worth doing for your build (hover) · faded = side zone. Steps tick themselves when the game log shows them; tick the rest yourself.</p>
  </div>`;
}
// Every act, every zone: the Campaign tab.
function campAll() {
  const doc = campDoc(); if (!doc) return '';
  const ctx = campCtx(), st = campStatus(doc, ctx), c = cur();
  const nowAct = c && c.act ? c.act : Math.max(ctx.maxAct, 1);
  return doc.acts.map(A => {
    const steps = A.zones.flatMap(z => z.steps);
    const n = steps.filter(x => st.get(x.id)).length;
    return `<details class="card actsteps"${A.act === nowAct ? ' open' : ''}><summary><b>Act ${A.act} steps</b> <span class="prog">${n}/${steps.length}</span></summary>
      ${A.zones.filter(z => z.steps.length).map(z => `<div class="zsec${ctx.visited.has(z.id) ? ' been' : ''}"><div class="zh">${ctx.visited.has(z.id) ? '✓ ' : ''}${esc(z.name)} <span class="dim small">${z.kind === 'town' ? 'town' : z.kind === 'league' ? 'league battle, area level ' + esc(z.level) : 'area level ' + esc(z.level)}${z.kind === 'side' ? ' · side zone' : ''}</span></div>
        ${z.steps.map(x => stepRow(x, st.get(x.id))).join('')}</div>`).join('')}</details>`;
  }).join('') + `<p class="dim small">${esc(doc.source || '')}</p>`;
}

// ---------- views ----------
function viewNow() {
  const st = snap.state, c = st.current, ch = st.character;
  const run = c && c.runKey ? st.maps.runs.find(r => r.key === c.runKey) : null;
  return `<div class="grid">
  <div class="card">
    <div class="dim small">You are in</div>
    <h1>${esc(c ? (c.name || c.id) : 'Not in a zone yet')}</h1>
    ${c ? `<span class="kind">${esc(kindLabel(c))}</span><span class="kind">Area level ${esc(c.level)}</span>${c.paused ? '<span class="kind">paused (character select)</span>' : ''}` : '<p class="dim">Log in and enter a zone; the tracker follows the game log.</p>'}
    <div class="stats">
      <div class="stat"><b data-live="zone">${fmt(zoneTime())}</b><span>in this zone</span></div>
      <div class="stat"><b>${esc(ch.level || '–')}</b><span>${charPicker(ch)}</span></div>
      <div class="stat"><b data-live="campaign">${fmt(campaignTime())}</b><span>campaign time</span></div>
      <div class="stat"><b class="death">${st.campaign.deaths.length + st.maps.runs.reduce((a, r) => a + r.deaths, 0)}</b><span>deaths</span></div>
    </div>
  </div>
  ${campCard(c)}
  ${coachCard(false)}
  ${run ? runEditor(run, true) : lookForNow()}
  </div>`;
}
// Who you are playing. The log doesn't say after a character select, so you can pick.
function charPicker(ch) {
  const others = Object.entries(snap.state.chars || {});
  const me = `${esc(ch.name || 'new character')} ${esc(ch.cls || '')}`;
  if (!others.length) return me;
  return `<select id="charPick" title="Who are you playing?"><option value="">${me}</option>${others.map(([k, d]) => `<option value="${esc(k)}">${esc(k)} ${esc(d.cls || '')} ${d.level ? 'lvl ' + esc(d.level) : ''}</option>`).join('')}</select>${snap.state.sel ? '<span class="why">Not sure after the character select: pick if wrong</span>' : ''}`;
}
function zoneTime() {
  const c = cur(); if (!c) return 0;
  const st = snap.state;
  let base = 0;
  if (c.act !== null && st.campaign.acts[c.act] && st.campaign.acts[c.act].zones[c.id]) base = st.campaign.acts[c.act].zones[c.id].timeMs;
  else if (c.runKey) { const r = st.maps.runs.find(r => r.key === c.runKey); base = r ? r.timeMs : 0; }
  return base + running();
}
function campaignTime() {
  const st = snap.state, c = cur();
  const base = Object.values(st.campaign.acts).reduce((a, x) => a + x.timeMs, 0);
  return base + (c && c.act !== null && (c.kind === 'campaign' || c.kind === 'town') ? running() : 0);
}

function viewCampaign() {
  const st = snap.state, acts = Object.values(st.campaign.acts).sort((a, b) => a.act - b.act), c = cur();
  if (!acts.length) return campAll() || `<div class="card"><h2>Campaign</h2><p class="empty">Nothing yet. Enter the first zone and it starts tracking.</p></div>`;
  const live = a => a.timeMs + (c && c.act === a.act && (c.kind === 'campaign' || c.kind === 'town') ? running() : 0);
  const max = Math.max(...acts.map(live), 1);
  const lv = st.campaign.levels;
  return `${campAll()}<div class="grid" style="margin-top:14px">
  <div class="card"><h2>Time per act</h2>
    ${acts.map(a => `<div class="bar"><span>Act ${a.act}</span><div class="track"><div class="fill" style="width:${(live(a) / max * 100).toFixed(1)}%"></div></div><span class="t">${fmt(live(a))}</span></div>`).join('')}
    <div class="stats"><div class="stat"><b data-live="campaign">${fmt(campaignTime())}</b><span>total in campaign</span></div>
    <div class="stat"><b>${esc(st.character.level || '–')}</b><span>level now</span></div>
    <div class="stat"><b class="death">${st.campaign.deaths.length}</b><span>campaign deaths</span></div>
    <div class="stat"><b>${fmt(st.hideoutMs)}</b><span>in hideout</span></div></div>
    ${st.campaign.startedAt ? `<p class="dim small">Started ${day(st.campaign.startedAt)} at ${clock(st.campaign.startedAt)}</p>` : ''}
  </div>
  ${acts.map(a => `<div class="card"><h2>Act ${a.act}</h2><div class="scroll"><table><tr><th>Zone</th><th>Level</th><th>Visits</th><th>Time</th></tr>
    ${Object.values(a.zones).sort((x, y) => x.order - y.order).map(z => `<tr${c && c.id === z.id ? ' style="color:var(--chaos)"' : ''}><td>${esc(z.name || z.id)}</td><td class="n">${esc(z.level)}</td><td class="n">${z.visits}</td><td class="n">${fmt(z.timeMs + (c && c.id === z.id && c.act === a.act ? running() : 0))}</td></tr>`).join('')}
  </table></div></div>`).join('')}
  <div class="card"><h2>Levels</h2>${lv.length ? `<div class="scroll"><table><tr><th>Level</th><th>Reached</th><th>Act</th></tr>${lv.slice().reverse().slice(0, 100).map(l => `<tr><td class="n">${l.level}</td><td class="n">${day(l.ts)} ${clock(l.ts)}</td><td class="n">${l.act ?? ''}</td></tr>`).join('')}</table></div>` : '<p class="empty">No level-ups seen yet.</p>'}</div>
  <div class="card"><h2>Deaths</h2>${st.campaign.deaths.length ? `<table><tr><th>When</th><th>Where</th></tr>${st.campaign.deaths.slice().reverse().map(d => `<tr><td class="n">${clock(d.ts)}</td><td>${esc(d.zone || '')}${d.act ? ` (Act ${d.act})` : ''}</td></tr>`).join('')}</table>` : '<p class="empty">No deaths. Keep it that way.</p>'}
  <p class="dim small">Deaths are read from "has been slain" lines for your character; this line format isn't confirmed for PoE 2 yet.</p></div>
  </div>`;
}

function runEditor(r, isNow) {
  return `<div class="card" data-run="${esc(r.key)}"><h2>${isNow ? 'This map: ' : ''}${esc(r.name)}</h2>
   <span class="kind">Area level ${esc(r.level)}</span><span class="kind">${r.entries} ${r.entries === 1 ? 'entry' : 'entries'}</span><span class="kind death">${r.deaths} deaths</span>
   <div class="stats"><div class="stat"><b ${isNow ? 'data-live="zone"' : ''}>${fmt(r.timeMs + (cur() && cur().runKey === r.key ? running() : 0))}</b><span>time in map</span></div></div>
   <label class="f">Waystone tier (optional)</label><input type="text" data-field="tier" value="${esc(r.tier || '')}" placeholder="e.g. 5">
   <label class="f">Loot / drops</label><textarea data-field="loot" placeholder="Divine, 3 Exalts, good rare ring...">${esc(r.loot)}</textarea>
   <label class="f">Notes (mods, juice, what went wrong)</label><textarea data-field="notes">${esc(r.notes)}</textarea>
   <div class="row"><button type="button" data-save>Save</button></div></div>`;
}

function viewMaps() {
  const st = snap.state, runs = st.maps.runs, c = cur();
  const live = r => r.timeMs + (c && c.runKey === r.key ? running() : 0);
  const done = runs.length, tot = runs.reduce((a, r) => a + live(r), 0), deaths = runs.reduce((a, r) => a + r.deaths, 0);
  const active = c && c.runKey ? runs.find(r => r.key === c.runKey) : null;
  return `<div class="grid">
  <div class="card"><h2>Endgame maps</h2>
    <div class="stats"><div class="stat"><b>${done}</b><span>maps run</span></div>
    <div class="stat"><b>${fmt(done ? tot / done : 0)}</b><span>average per map</span></div>
    <div class="stat"><b>${fmt(tot)}</b><span>total in maps</span></div>
    <div class="stat"><b class="death">${deaths}</b><span>deaths in maps</span></div></div>
    <p class="dim small">A new map starts when the game opens a new map instance. Going back in through a portal counts as the same map.</p>
  </div>
  ${active ? runEditor(active, true) : ''}
  </div>
  <div class="card" style="margin-top:14px"><h2>History</h2>${runs.length ? `<div class="scroll"><table><tr><th>Map</th><th>Lvl</th><th>Tier</th><th>Started</th><th>Time</th><th>Deaths</th><th>Loot</th><th>Notes</th><th></th></tr>
  ${runs.slice().reverse().map(r => `<tr><td>${esc(r.name)}</td><td class="n">${esc(r.level)}</td><td class="n">${esc(r.tier || '')}</td><td class="n">${day(r.startedAt)} ${clock(r.startedAt)}</td><td class="n">${fmt(live(r))}</td><td class="n ${r.deaths ? 'death' : ''}">${r.deaths}</td><td>${esc(r.loot)}</td><td>${esc(r.notes)}</td>
   <td><details><summary>Edit</summary>${runEditor(r, false)}<div class="row"><button type="button" class="danger" data-del="${esc(r.key)}">Delete run</button></div></details></td></tr>`).join('')}
  </table></div>` : '<p class="empty">No maps yet. They show up here automatically once you reach the endgame.</p>'}</div>`;
}

function stepsHtml(g, s) {
  const ticks = (snap.state.checklist[g.id]) || {};
  return (s.steps || []).map(st => `<label class="step${ticks[st.id] ? ' done' : ''}"><input type="checkbox" data-guide="${esc(g.id)}" data-step="${esc(st.id)}"${ticks[st.id] ? ' checked' : ''}><span class="txt">${esc(st.text)}${st.why ? `<span class="why">${esc(st.why)}</span>` : ''}</span></label>`).join('');
}
function viewGuides() {
  if (!checklists().length) return `<div class="card"><h2>Guides</h2><p class="empty">No guides found. Put .json guides in the tracker's guides folder.</p></div>`;
  const c = cur();
  return checklists().map(g => {
    const ticks = snap.state.checklist[g.id] || {};
    const all = (g.sections || []).flatMap(s => s.steps || []);
    const n = all.filter(s => ticks[s.id]).length;
    return `<div class="card" style="margin-bottom:14px"><h2>${esc(g.title)} <span class="prog">${n}/${all.length}</span></h2>
    ${g.broken ? '<p class="death">This file could not be read. Check that it is valid JSON with id, title and sections.</p>' : ''}
    ${g.source ? `<p class="dim small">${esc(g.source)}</p>` : ''}
    ${(g.sections || []).map(s => `<details${(c && s.act && s.act === c.act) || !s.act ? ' open' : ''}><summary>${esc(s.heading)} <span class="prog">${(s.steps || []).filter(x => ticks[x.id]).length}/${(s.steps || []).length}</span></summary>${stepsHtml(g, s)}</details>`).join('')}</div>`;
  }).join('');
}

// ---------- prices ----------
const CUR_NAMES = { exalted: 'Exalted Orb', chaos: 'Chaos Orb', divine: 'Divine Orb', 'greater-exalted-orb': 'Greater Exalted Orb', 'perfect-exalted-orb': 'Perfect Exalted Orb', 'greater-chaos-orb': 'Greater Chaos Orb', 'perfect-chaos-orb': 'Perfect Chaos Orb', regal: 'Regal Orb', alch: 'Orb of Alchemy', vaal: 'Vaal Orb', annul: 'Orb of Annulment', transmute: 'Orb of Transmutation', aug: 'Orb of Augmentation', chance: 'Orb of Chance', mirror: 'Mirror of Kalandra' };
const exTxt = v => v === null || v === undefined ? '' : (v >= 100 ? Math.round(v).toLocaleString() : v >= 10 ? v.toFixed(0) : v >= 1 ? v.toFixed(1) : v.toFixed(2)) + ' ex';
function priceTxt(amount, currency, ex) { return `${esc(amount)} ${esc(currency)}${ex !== null && ex !== undefined && currency !== 'exalted' ? ` <span class="dim">≈ ${exTxt(ex)}</span>` : ''}`; }
function priceRow(r) {
  const it = r.item || {};
  const head = `<b>${esc(it.name || it.base)}</b> <span class="dim small">${esc(it.name ? it.base : '')} ${esc(it.rarity)} · ${r.at ? clock(r.at) : ''}</span>`;
  let body;
  if (it.rarity === 'Currency') body = r.cheapestEx !== undefined ? `≈ <b class="pz">${exTxt(r.cheapestEx)}</b>` : 'No price data for this currency.';
  else if (r.error) body = `<span class="death">${esc(r.error)}</span>`;
  else if (!r.listings.length) body = 'No listings found.';
  else body = `Cheapest similar: <b class="pz">${priceTxt(r.listings[0].amount, r.listings[0].currency, r.listings[0].ex)}</b> · ${r.total} listed
    <details><summary class="small">Listings</summary><table>${r.listings.map(l => `<tr><td class="n">${priceTxt(l.amount, l.currency, l.ex)}</td><td>${esc(l.name)} ${esc(l.base)}<div class="dim small">${esc(l.mods.join(' · '))}</div></td></tr>`).join('')}</table>
    <p class="dim small">Searched on: ${esc((r.searched || []).join(', ') || 'base type only')}</p></details>`;
  return `<div class="prow">${head}<div>${body}</div></div>`;
}
function viewPrices() {
  const p = snap.prices || {}, R = p.rates, st = p.stash || {};
  const keys = R ? Object.keys(CUR_NAMES).filter(k => typeof R[k] === 'number' && k !== 'exalted') : [];
  return `<div class="grid">
  <div class="card"><h2>Currency in exalted</h2>
    ${R ? `<table><tr><th>Currency</th><th>Exalted</th><th>Chaos</th></tr>${keys.map(k => `<tr><td>${esc(CUR_NAMES[k])}</td><td class="n">${exTxt(R[k])}</td><td class="n">${R.chaos ? (R[k] / R.chaos).toFixed(R[k] / R.chaos >= 10 ? 0 : 2) : ''}</td></tr>`).join('')}</table>
      <p class="dim small">1 Exalted Orb = ${R.chaos ? (1 / R.chaos).toFixed(2) : '?'} chaos. From the in-game Currency Exchange via poe.ninja, updated ${p.ratesAt ? Math.round((snap.now - p.ratesAt) / 60000) + ' min ago' : 'just now'} (the data can be up to an hour old).</p>`
      : `<p class="${p.ratesError ? 'death' : 'dim'}">${esc(p.ratesError || 'Loading rates… they load with the first price check.')}</p><button type="button" class="ghost" data-pact="rates">Load rates</button>`}
  </div>
  <div class="card"><h2>Price check</h2>
    <p class="small">In game: hover an item and press <b>Ctrl+C</b>. A box with prices pops up next to your mouse, and the check is listed here.</p>
    <textarea id="priceText" rows="3" placeholder="Or paste an item's text here (Ctrl+C on it in game)"></textarea>
    <div class="row"><button type="button" data-pact="check">Check price</button></div>
    ${(p.recent || []).length ? p.recent.map(priceRow).join('') : '<p class="dim small">No checks yet.</p>'}
  </div>
  <div class="card"><h2>My stash listings</h2>
    ${snap.settings.tradeAccount ? `<p class="small">Account <b>${esc(snap.settings.tradeAccount)}</b>${st.at ? ` · ${st.total} listed · checked ${clock(st.at)}` : ''}</p>
      <div class="row"><button type="button" data-pact="stash"${st.busy ? ' disabled' : ''}>${st.busy ? 'Checking…' : st.at ? 'Check again' : 'Check my listings'}</button>
      ${st.items && st.checked < st.items.length && !st.busy ? '<button type="button" class="ghost" data-pact="stash-more">Price the next 10</button>' : ''}</div>
      ${st.error ? `<p class="death">${esc(st.error)}</p>` : ''}
      ${(st.items || []).length ? `<table><tr><th>Item</th><th>Your price</th><th>Similar from</th></tr>${st.items.map(it => `<tr><td>${esc(it.name)} ${esc(it.base)}</td><td class="n">${it.amount !== null ? priceTxt(it.amount, it.currency, it.ex) : '<span class="dim">no price</span>'}</td><td class="n">${it.similarCheapestEx !== undefined ? exTxt(it.similarCheapestEx) : it.similarError ? '<span class="death">busy</span>' : it.similarTotal === 0 ? 'none listed' : '<span class="dim">…</span>'}</td></tr>`).join('')}</table>
        <p class="dim small">"Similar from" = cheapest similar item listed by anyone (the trade site allows only a few searches per minute, so 10 are priced at a time).</p>` : ''}`
      : '<p class="small">Set your trade account name (Name#1234) in Settings to see what you have listed in public stash tabs.</p>'}
  </div></div>`;
}

function viewSettings() {
  const s = snap.settings, l = snap.log;
  return `<div class="grid"><div class="card"><h2>Game log</h2>
   <p class="${l.ok ? '' : 'death'}">${esc(l.message)}${l.ok ? ` (${(l.size / 1024).toFixed(0)} KB)` : ''}</p>
   <label class="f" for="logPath">Client.txt location</label><input type="text" id="logPath" value="${esc(s.logPath)}">
   <label class="f" for="charName">Track only this character (leave empty to use the first one that levels up)</label><input type="text" id="charName" value="${esc(s.charName)}" placeholder="${esc(snap.state.character.name || '')}">
   <label class="f" for="tradeAccount">Trade account name, for your stash listings (looks like Name#1234)</label><input type="text" id="tradeAccount" value="${esc(s.tradeAccount || '')}" placeholder="Name#1234">
   <label class="f" for="league">League (for prices)</label><input type="text" id="league" value="${esc(s.league || '')}">
   <div class="row"><button type="button" id="saveSettings">Save</button></div></div>
   <div class="card"><h2>Data</h2>
   <p class="dim small">Everything is stored on this PC, in the tracker's data folder.</p>
   <div class="row"><a href="/api/export"><button type="button" class="ghost">Export as JSON</button></a>
   <button type="button" class="ghost" data-act="rescan">Rebuild from the game log</button></div>
   <div class="row"><button type="button" class="danger" data-act="reset-campaign">Reset campaign (new character)</button>
   <button type="button" class="danger" data-act="reset-maps">Reset map history</button></div>
   <p class="dim small">"Rebuild" re-reads the whole current log and keeps your guide ticks, but drops map notes.</p></div></div>`;
}

const RENDER = { now: viewNow, build: viewBuild, campaign: viewCampaign, maps: viewMaps, guides: viewGuides, prices: viewPrices, settings: viewSettings };
function currentView() { const h = location.hash.slice(1); return VIEWS.includes(h) ? h : 'now'; }
function render(force) {
  if (!snap) return;
  const v = currentView();
  for (const name of VIEWS) $('v-' + name).classList.toggle('on', name === v);
  for (const a of document.querySelectorAll('#tabs a')) a.classList.toggle('on', a.getAttribute('href') === '#' + v);
  const el = $('v-' + v);
  // Don't wipe a box you're typing in.
  if (!force && el.contains(document.activeElement) && /INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName) && document.activeElement.type !== 'checkbox') return;
  const open = [...el.querySelectorAll('details')].map(d => d.open);
  el.innerHTML = RENDER[v]();
  el.querySelectorAll('details').forEach((d, i) => { if (open[i] !== undefined && open.length === el.querySelectorAll('details').length) d.open = open[i]; });
}
function tick() {
  if (!snap) return;
  for (const e of document.querySelectorAll('[data-live="zone"]')) e.textContent = fmt(zoneTime());
  for (const e of document.querySelectorAll('[data-live="campaign"]')) e.textContent = fmt(campaignTime());
}

// ---------- events ----------
document.addEventListener('change', e => {
  const t = e.target;
  if (t.id === 'charPick') { if (t.value) post('/api/character', { name: t.value }); return; }
  if (t.matches('input[data-gear]')) { post('/api/gear', { slot: t.dataset.gear, have: t.value }); t.blur(); return; }
  if (t.matches('input[type=checkbox][data-guide]')) {
    const row = t.closest('.step'); if (row) row.classList.toggle('done', t.checked);
    snap.state.checklist[t.dataset.guide] = snap.state.checklist[t.dataset.guide] || {};
    if (t.checked) snap.state.checklist[t.dataset.guide][t.dataset.step] = true; else delete snap.state.checklist[t.dataset.guide][t.dataset.step];
    post('/api/check', { guide: t.dataset.guide, step: t.dataset.step, done: t.checked });
    render(true);
  }
});
document.addEventListener('click', async e => {
  const t = e.target;
  if (t.matches('[data-copy]')) {
    try { await navigator.clipboard.writeText(t.dataset.copy); t.textContent = 'Copied'; } catch { t.textContent = 'Copy failed'; }
    setTimeout(() => { t.textContent = 'Copy vendor search'; }, 1500); return;
  }
  if (t.matches('[data-stage]')) { e.preventDefault(); pickedStage = t.dataset.stage || null; render(true); return; }
  if (t.matches('[data-save]')) {
    const card = t.closest('[data-run]'), body = { key: card.dataset.run };
    card.querySelectorAll('[data-field]').forEach(f => body[f.dataset.field] = f.value);
    t.textContent = 'Saved'; setTimeout(() => t.textContent = 'Save', 1500);
    await post('/api/run', body); document.activeElement.blur(); render(true);
  } else if (t.matches('[data-del]')) {
    if (t.dataset.confirm !== '1') { t.dataset.confirm = '1'; t.textContent = 'Click again to delete'; return; }
    await post('/api/run/delete', { key: t.dataset.del });
  } else if (t.id === 'saveSettings') {
    await post('/api/settings', { logPath: $('logPath').value, charName: $('charName').value, tradeAccount: $('tradeAccount').value, league: $('league').value });
    t.textContent = 'Saved'; document.activeElement.blur();
  } else if (t.matches('[data-pact]')) {
    const a = t.dataset.pact;
    if (a === 'check') { const txt = $('priceText').value.trim(); if (!txt) return; t.textContent = 'Checking…'; const r = await post('/api/price', { text: txt }); if (r && r.error && !r.item) alert(r.error); $('priceText').value = ''; render(true); }
    if (a === 'rates') { await fetch('/api/rates'); }
    if (a === 'stash') await post('/api/stash/refresh', {});
    if (a === 'stash-more') await post('/api/stash/refresh', { more: true });
  } else if (t.matches('[data-act]')) {
    const act = t.dataset.act;
    if (t.dataset.confirm !== '1') { t.dataset.confirm = '1'; t.textContent = 'Click again to confirm'; return; }
    if (act === 'rescan') await post('/api/rescan');
    if (act === 'reset-campaign') await post('/api/reset', { what: 'campaign' });
    if (act === 'reset-maps') await post('/api/reset', { what: 'maps' });
    document.activeElement.blur(); render(true);
  }
});
window.addEventListener('hashchange', () => render(true));

async function loadGuides() { try { guides = await (await fetch('/api/guides')).json(); } catch { guides = []; } }
function connect() {
  const es = new EventSource('/events');
  es.onmessage = m => {
    snap = JSON.parse(m.data);
    const s = $('status');
    s.textContent = snap.log.ok ? 'live' : snap.log.message; s.className = 'pill ' + (snap.log.ok ? 'ok' : 'bad');
    render(false);
  };
  es.onerror = () => { const s = $('status'); s.textContent = 'tracker not running'; s.className = 'pill bad'; };
}
loadGuides().then(connect);
// Guides can be changed while you play (Claude edits them in your data folder): refresh them.
let guidesJson = '';
setInterval(async () => {
  try { const txt = await (await fetch('/api/guides')).text(); if (txt !== guidesJson) { guidesJson = txt; guides = JSON.parse(txt); render(false); } } catch { /* tracker restarting */ }
}, 10000);
setInterval(tick, 1000);
}
