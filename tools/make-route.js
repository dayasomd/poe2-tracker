'use strict';
// Builds guides/03-route.json: every campaign zone per act in area-level order (= story order),
// from the 1.0 game data (world_areas.json), with the build guide's rewards attached by zone name.
// Usage: node tools/make-route.js <world_areas.json>
const fs = require('node:fs');
const path = require('node:path');
const raw = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
const areas = Array.isArray(raw) ? raw : (raw.data || Object.values(raw));
const build = require('../guides/00-lich-build.json');
const camp = require('../guides/01-lich-campaign.json');

const notes = [];
for (const s of build.stages) for (const q of s.quests || []) notes.push(q);
for (const s of camp.sections) for (const x of s.steps || []) notes.push(x.text);

// Extra links where a guide line names a boss or camp rather than the zone itself.
const alias = {
  'The Red Vale': ['Red Vale', 'Rust King'],
  'Clearfell': ['Clearfell campsite', 'Clearfell, Beira'],
  'Cemetery of the Eternals': ['Cemetery'],
  'Freythorn': ['Freythorn'],
  'Den of Pleasure': ['Theater of Flesh'],
  'The Grand Arena': ['Thrax'],
  'The Spires of Deshar': ['Spires of Deshar'],
  'Trial of the Sekhemas': ['Ascend'],
};

const acts = [];
for (let act = 1; act <= 6; act++) {
  const seen = new Set();
  const zones = areas
    .filter(a => a.act === act && /^G\d/.test(a.id) && !a.is_hideout && !/WorldMap|DNT/.test(a.id + a.name))
    .sort((a, b) => (a.is_town ? -1 : 0) - (b.is_town ? -1 : 0) || a.area_level - b.area_level || a.id.localeCompare(b.id, 'en', { numeric: true }))
    .filter(a => { if (seen.has(a.name)) return false; seen.add(a.name); return true; })
    .map(a => {
      const keys = [a.name.replace(/^The /, ''), ...(alias[a.name] || [])];
      const hits = [];
      for (const n of notes) {
        if (!keys.some(k => n.includes(k))) continue;
        const loot = /^League mechanic loot: (.*)$/.exec(n);
        if (loot) { for (const part of loot[1].split(/,\s*/)) if (keys.some(k => part.includes('(' + k))) hits.push('League mechanic: ' + part.replace(/\s*\(.*\)/, '').replace(/\blvl\b/, 'level')); }
        else hits.push(n);
      }
      // Side areas: every link goes to one zone at least 5 area levels lower (e.g. Root Hollow off The Grelwood).
      const links = [...new Set(a.connections || [])].map(id => areas.find(x => x.id === id)).filter(Boolean);
      const side = !a.is_town && links.length === 1 && a.area_level - links[0].area_level >= 5;
      const zone = { id: a.id, name: a.name, level: a.is_town ? null : a.area_level, town: !!a.is_town };
      if (/Trial of/.test(a.name)) zone.trial = true;
      if (side) zone.side = 'Side area off ' + links[0].name + ' (level ' + a.area_level + '): not on the way, come back later if you want';
      if (hits.length) zone.rewards = [...new Set(hits)];
      return zone;
    });
  acts.push({ act, zones });
}

const out = {
  type: 'route', id: 'route', title: 'Campaign route',
  source: 'Zones, area levels and links from the PoE 2 1.0 game data (world_areas.json, exiledata.dev, version 1.0.0.2). Order = area level, which follows the story. Rewards from DEADRABB1T\'s Lich guide.',
  acts
};
fs.writeFileSync(path.join(__dirname, '..', 'guides', '03-route.json'), JSON.stringify(out, null, 2));
for (const a of acts) console.log('Act ' + a.act + ': ' + a.zones.map(z => z.name + (z.rewards ? ' *' : '') + (z.trial ? ' [trial]' : '')).join(' > '));
