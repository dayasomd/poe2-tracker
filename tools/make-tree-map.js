'use strict';
// Builds a small map of a passive path from Path of Building's 1.0 tree data, for the Build tab.
// Usage: node tools/make-tree-map.js <tree.lua> <class> <startNodeId> <id,id,...in click order>
const fs = require('node:fs');
const [file, cls, startId, list] = process.argv.slice(2);
const t = fs.readFileSync(file, 'utf8').replace(/\r/g, '');

function blockAt(i, src = t) { let d = 0, e = i; for (; e < src.length; e++) { if (src[e] === '{') d++; else if (src[e] === '}') { d--; if (!d) break; } } return src.slice(i, e + 1); }
function section(name) { const i = t.indexOf('\n\t' + name + '={'); return blockAt(t.indexOf('{', i)); }
const nums = s => [...s.matchAll(/\]=(-?[\d.]+)/g)].map(m => +m[1]);

const consts = section('constants');
const radii = nums(blockAt(consts.indexOf('{', consts.indexOf('orbitRadii=')), consts));
const anglesBlock = blockAt(consts.indexOf('{', consts.indexOf('orbitAnglesByOrbit=')), consts);
const angles = []; { let i = 1; while ((i = anglesBlock.indexOf('[', i)) >= 0) { const o = anglesBlock.indexOf('{', i); if (o < 0) break; const b = blockAt(o, anglesBlock); angles.push(nums(b)); i = o + b.length; } }

const groupsSec = section('groups'), groups = {};
for (const m of groupsSec.matchAll(/\n\t\t\[(\d+)\]=\{/g)) { const b = blockAt(groupsSec.indexOf('{', m.index + 2), groupsSec); const x = /\n\t\t\tx=(-?[\d.]+)/.exec(b), y = /\n\t\t\ty=(-?[\d.]+)/.exec(b); if (x && y) groups[m[1]] = { x: +x[1], y: +y[1] }; }

const nodesStart = t.indexOf('\n\tnodes={'), nodesSec = t.slice(nodesStart), nodes = {};
for (const m of nodesSec.matchAll(/\n\t\t\[(\d+)\]=\{/g)) {
  const end = nodesSec.indexOf('\n\t\t}', m.index + 2); const b = nodesSec.slice(m.index, end + 4);
  const g = /\n\t\t\tgroup=(\d+)/.exec(b); if (!g) continue;
  const oi = b.indexOf('\n\t\t\toptions={'); const top = oi >= 0 ? b.slice(0, oi) + b.slice(b.indexOf('\n\t\t\t},', oi) + 6) : b;
  let name = (/\n\t\t\tname="([^"]*)"/.exec(top) || [])[1];
  const ci = oi >= 0 ? b.indexOf('\n\t\t\t\t' + cls + '={', oi) : -1;
  if (ci >= 0) name = (/name="([^"]*)"/.exec(b.slice(ci)) || [])[1] || name;
  const orbit = +((/\n\t\t\torbit=(\d+)/.exec(top) || [, 0])[1]), idx = +((/\n\t\t\torbitIndex=(\d+)/.exec(top) || [, 0])[1]);
  const gp = groups[g[1]]; if (!gp) continue;
  const a = (angles[orbit] || [])[idx] || 0, r = radii[orbit] || 0;
  nodes[m[1]] = {
    id: +m[1], name, x: gp.x + Math.sin(a) * r, y: gp.y - Math.cos(a) * r,
    notable: /isNotable=true/.test(top), keystone: /isKeystone=true/.test(top), start: /classesStart=/.test(top), asc: /ascendancyName=/.test(top),
    conn: [...((/\n\t\t\tconnections=\{([\s\S]*?)\n\t\t\t\}/.exec(top) || [, ''])[1]).matchAll(/id=(\d+)/g)].map(x => +x[1])
  };
}

const path = list.split(',').map(Number), all = [+startId, ...path];
for (const id of all) if (!nodes[id]) throw new Error('node not found: ' + id);
const xs = all.map(i => nodes[i].x), ys = all.map(i => nodes[i].y), pad = 450;
const box = { x0: Math.min(...xs) - pad, x1: Math.max(...xs) + pad, y0: Math.min(...ys) - pad, y1: Math.max(...ys) + pad };
const inBox = n => n.x >= box.x0 && n.x <= box.x1 && n.y >= box.y0 && n.y <= box.y1 && !n.asc;
const near = Object.values(nodes).filter(inBox);
const nearSet = new Set(near.map(n => n.id));
const edges = [];
for (const n of near) for (const c of n.conn) if (nearSet.has(c) && n.id < c) edges.push([n.id, c]);
for (const n of near) for (const c of n.conn) if (nearSet.has(c) && n.id > c && !nodes[c].conn.includes(n.id)) edges.push([c, n.id]);
const r = v => Math.round(v);
const out = {
  box: { x: r(box.x0), y: r(box.y0), w: r(box.x1 - box.x0), h: r(box.y1 - box.y0) },
  start: +startId,
  path,
  nodes: near.map(n => ({ id: n.id, x: r(n.x), y: r(n.y), name: n.name, kind: n.start ? 'start' : n.keystone ? 'keystone' : n.notable ? 'notable' : 'small' })),
  edges
};
process.stdout.write(JSON.stringify(out));
