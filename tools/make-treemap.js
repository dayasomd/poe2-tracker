// Builds a treeMap (positions from the real 1.0 tree data) for a build guide stage.
// node tools/make-treemap.js tree-default.json spec.json > out.json
// spec: { start, main:[hash...], set1:[...], set2:[...], have:[hash...] }  (have = nodes already in an earlier map, drawn as "earlier")
const fs = require('fs');
const t = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
const spec = JSON.parse(fs.readFileSync(process.argv[3], 'utf8'));
const info = new Map(Object.values(t.passives).map(p => [p.hash, p]));
const pos = new Map(), adj = new Map();
const link = (a, b) => { (adj.get(a) || adj.set(a, new Set()).get(a)).add(b); (adj.get(b) || adj.set(b, new Set()).get(b)).add(a); };
for (const g of Object.values(t.groups)) for (const p of g.passives) {
  const n = t.skills_per_orbit[p.radius], r = t.orbit_radii[p.radius], an = 2 * Math.PI * p.position_clockwise / n;
  pos.set(p.hash, { x: Math.round(g.x + r * Math.sin(an)), y: Math.round(g.y - r * Math.cos(an)) });
  for (const c of p.connections || []) link(p.hash, c);
}
// Order: guide's list order, but a node only once it touches something already taken (so every click is legal in game).
function order(list, base) {
  const got = new Set(base), left = list.filter(h => !got.has(h)), out = [];
  while (left.length) {
    const i = left.findIndex(h => [...(adj.get(h) || [])].some(n => got.has(n)));
    if (i < 0) throw new Error('not connected: ' + left.map(h => info.get(h).name + ' ' + h).join(', '));
    const [h] = left.splice(i, 1); got.add(h); out.push(h);
  }
  return out;
}
const main = order(spec.main, [spec.start]);
const set1 = order(spec.set1 || [], [spec.start, ...main]);
const set2 = order(spec.set2 || [], [spec.start, ...main]);
const refund = spec.refund || [];
const used = [spec.start, ...main, ...set1, ...set2, ...refund];
const xs = used.map(h => pos.get(h).x), ys = used.map(h => pos.get(h).y), pad = 450;
const box = { x: Math.min(...xs) - pad, y: Math.min(...ys) - pad, w: Math.max(...xs) - Math.min(...xs) + 2 * pad, h: Math.max(...ys) - Math.min(...ys) + 2 * pad };
const inBox = h => { const p = pos.get(h); return p && p.x >= box.x && p.x <= box.x + box.w && p.y >= box.y && p.y <= box.y + box.h; };
const ids = [...pos.keys()].filter(h => inBox(h) && info.get(h) && !info.get(h).ascendancy_name && !(info.get(h).name || '').endsWith('Mastery') || used.includes(h));
const keep = new Set(ids);
const nodes = ids.filter(h => info.get(h)).map(h => ({ id: h, x: pos.get(h).x, y: pos.get(h).y, name: info.get(h).name, kind: info.get(h).is_notable ? 'notable' : info.get(h).is_keystone ? 'keystone' : 'small' }));
const edges = [];
for (const a of keep) for (const b of adj.get(a) || []) if (a < b && keep.has(b) && info.get(a) && info.get(b)) edges.push([a, b]);
const pid = h => info.get(h).id;
const out = { box, start: spec.start, path: main, pathIds: main.map(pid), nodes, edges };
if (set1.length) { out.set1 = set1; out.set1Ids = set1.map(pid); }
if (set2.length) { out.set2 = set2; out.set2Ids = set2.map(pid); }
if (refund.length) { out.refund = refund; out.refundIds = refund.map(pid); out.refundAfter = spec.refundAfter; }
process.stdout.write(JSON.stringify(out));
process.stderr.write(`main ${main.length}: ${main.map(h => info.get(h).name).join(' > ')}\nset1 ${set1.length}: ${set1.map(h => info.get(h).name).join(' > ')}\nset2 ${set2.length}: ${set2.map(h => info.get(h).name).join(' > ')}\nnodes ${nodes.length} edges ${edges.length}\n`);
