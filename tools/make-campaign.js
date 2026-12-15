'use strict';
// Builds guides/04-campaign.json (what to do in each zone, Acts 1-6) and lib/areas.json (zone links).
// Act 1 is written by hand, checked against the 1.0 game data and this PC's game log.
// Acts 2-6 are built from the data: quest steps (poe2db.tw quest pages, CC BY-NC-SA, reworded),
// zone bosses (exiledata world_areas + monsters, 1.0.0.2.x) and your build guide's rewards.
// Usage: node tools/make-campaign.js <world_areas.json> <monsters.min.json> <quests-poe2db.json>
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const [waFile, monFile, questFile] = process.argv.slice(2);
const asArr = o => Array.isArray(o) ? o : Object.entries(o).map(([k, v]) => ({ _k: k, ...v }));
const WA = asArr(JSON.parse(fs.readFileSync(waFile, 'utf8')));
const MON = asArr(JSON.parse(fs.readFileSync(monFile, 'utf8')));
const QUESTS = JSON.parse(fs.readFileSync(questFile, 'utf8'));
const route = JSON.parse(fs.readFileSync(path.join(ROOT, 'guides/03-route.json'), 'utf8'));
const build = JSON.parse(fs.readFileSync(path.join(ROOT, 'guides/00-lich-build.json'), 'utf8'));
const lich = JSON.parse(fs.readFileSync(path.join(ROOT, 'guides/01-lich-campaign.json'), 'utf8'));
const monName = new Map(MON.map(m => [m._k || m.id, m.name]));
const areaById = new Map(WA.map(a => [a.id, a]));

// ---------- zone links (to tell characters apart) ----------
const CAMPAIGN_ID = id => /^G\d+_/.test(id) && !/WorldMap|DNT/i.test(id);
const links = {};
const addLink = (a, b) => { if (!a || !b || a === b) return; (links[a] = links[a] || new Set()).add(b); };
for (const a of WA) {
  if (CAMPAIGN_ID(a.id)) for (const c of a.connections || []) if (CAMPAIGN_ID(c)) { addLink(a.id, c); addLink(c, a.id); }
  if (/^Conquerors_/.test(a.id) && a.parent_town && !/Endgame|TownMap/.test(a.id)) addLink(a.id, a.parent_town);
}
const linksOut = Object.fromEntries(Object.entries(links).sort().map(([k, v]) => [k, [...v].sort()]));
fs.writeFileSync(path.join(ROOT, 'lib/areas.json'), JSON.stringify(linksOut));

// ---------- Act 1, by hand ----------
// tag: story (needed to go on), opt (optional), boss, league (Conquerors league), build (your build guide)
// star: your build guide says take it.  say: the game log line that ticks it (checked in this PC's log).
// implied: zones/steps that can't be reached without it.  after: only shown once that zone/step is done.
// enter: done when you have been in that zone.  passives: done when you have this many passives.
const ACT1 = [
  { id: 'G1_1', steps: [
    { id: 'a1-unearth', tag: 'build', text: 'Pick up the skill gem on the beach: Unearth' },
    { id: 'a1-miller', tag: 'story', text: 'Kill the Bloated Miller at the end of the beach', say: 'Mortimer: Well done! Please come inside.', implied: ['G1_town'] }
  ] },
  { id: 'G1_town', steps: [
    { id: 'a1-contagion', tag: 'story', after: 'G1_1', text: 'Talk to Renly (blacksmith) for his reward: an uncut skill gem. Make it Contagion, support: Unleash' },
    { id: 'a1-passive1', tag: 'story', after: 'G1_1', text: 'Spend your passive point (Build tab shows which one)', passives: 1 },
    { id: 'a1-devourer-reward', tag: 'opt', after: 'a1-devourer', text: 'Renly: reward for the Devourer', reward: '100 gold + uncut support gem' },
    { id: 'a1-varric', tag: 'league', after: 'G1_4', text: 'League: talk to Varric about the supplies, then fight his battles (Forest Outpost first)', implied: ['Conquerors_ForestCamp'] },
    { id: 'a1-runes', tag: 'story', after: 'G1_5', text: 'Give the Runes of Power to Renly and take the rune spikes', implied: ['G1_7'] },
    { id: 'a1-copper', tag: 'league', after: 'a1-hammer', text: 'League: give Varric the Reforging Hammer. Forgemark a rare weapon with Crimson Copper, then use his Reforging Bench' },
    { id: 'a1-ring', tag: 'story', after: 'a1-lachlann', text: "Give Count Lachlann's ring to Una and watch the Hooded One wake up" },
    { id: 'a1-finn', tag: 'opt', after: 'a1-king', text: 'Talk to Finn: King in the Mists reward', reward: 'Ruby Charm' },
    { id: 'a1-lute-give', tag: 'opt', star: true, after: 'a1-lute', text: 'Give Una her lute, then use the Book of Specialisation she gives you', reward: '2 weapon set passive points' },
    { id: 'a1-bonestorm', tag: 'story', after: 'G1_13_2', text: 'Talk to Leitis for her reward: uncut level 5 skill gem. Make it Bonestorm, supports: Burgeon I, Zenith I' },
    { id: 'a1-forge', tag: 'opt', after: 'a1-tools', text: 'Give Renly his smithing tools: he fixes his salvage bench' },
    { id: 'a1-east', tag: 'story', after: 'a1-geonor', text: 'Act 1 done: talk to the Hooded One and travel east to Act 2', implied: ['G2_town'] }
  ] },
  { id: 'G1_2', steps: [
    { id: 'a1-caravan', tag: 'league', text: 'League: kill the guards at the caravan, open it, talk to Varric', say: 'Varric: Now... open this damn thing, will you?' },
    { id: 'a1-volcano', tag: 'build', text: 'Level 1 uncut gem at the campsite here: Volcano (for bosses)' },
    { id: 'a1-beira', tag: 'boss', star: true, text: 'Kill Beira of the Rotten Pack', reward: '+10% cold resistance' },
    { id: 'a1-mudburrow', tag: 'opt', text: 'Side cave: Mud Burrow (the Devourer, support gem from Renly)', enter: 'G1_3' }
  ] },
  { id: 'G1_3', steps: [
    { id: 'a1-devourer', tag: 'opt', text: 'Kill the Devourer, then see Renly in town', reward: '100 gold + uncut support gem' }
  ] },
  { id: 'G1_4', steps: [
    { id: 'a1-una', tag: 'story', text: 'Find Una and talk to her', say: "Una: I'll wait here. The old magicks will protect me.", implied: ['G1_7'] },
    { id: 'a1-supplies', tag: 'league', text: "League: find Varric's supplies in this zone", implied: ['Conquerors_ForestCamp'] },
    { id: 'a1-redvale', tag: 'story', text: 'Take the side path to the Red Vale', enter: 'G1_5' },
    { id: 'a1-spikes', tag: 'story', after: 'G1_5', text: 'With the rune spikes from Renly: hammer them in where Una shows you, then talk to her', implied: ['a1-roots', 'G1_7'] }
  ], note: 'Root Hollow (area level 15) is a side area off this zone: skip it now.' },
  { id: 'G1_5', steps: [
    { id: 'a1-entangle', tag: 'build', text: 'League event here: level 2 uncut gem. Make it Entangle (clear with Contagion + Entangle)' },
    { id: 'a1-obelisks', tag: 'story', text: 'Light the 3 Obelisks of Rust and pick up the Runes of Power', implied: ['G1_7'] },
    { id: 'a1-ed', tag: 'story', star: true, text: 'Kill the Rust King: level 3 uncut gem. Make it Essence Drain, supports: Swift Affliction I, Chain I', implied: ['G1_7'] }
  ], note: 'Then go to town: Renly turns the runes into rune spikes.' },
  { id: 'G1_6', steps: [
    { id: 'a1-roots', tag: 'story', text: 'Roots block the way: summon Una there (needs the rune spikes done first)', say: 'Una: The old magicks still thrive! The way is open. Please, hurry.', implied: ['G1_7'] }
  ] },
  { id: 'G1_7', steps: [
    { id: 'a1-lachlann-meet', tag: 'story', text: 'Talk to Lachlann the Lost at the Memorial Gate', say: 'Lachlann the Lost: Quickly! My family has been abducted!', implied: ['a1-gate'] },
    { id: 'a1-keys', tag: 'story', text: 'Get both key pieces: Tomb of the Consort (Asinia) and Mausoleum of the Praetor (Draven)', implied: ['a1-gate'] },
    { id: 'a1-gate', tag: 'story', text: 'Put both key pieces in the Memorial Gate', say: 'Lachlann the Lost: At last! It\'s open! Praise the First Ones!' },
    { id: 'a1-lachlann', tag: 'story', text: "Follow Lachlann, kill him, pick up Count Lachlann's Ring", say: 'Lachlann of Endless Lament: Together... at last...' }
  ], note: 'Hunting Grounds (next) is also reached from this cemetery.' },
  { id: 'G1_9', steps: [
    { id: 'a1-asinia', tag: 'story', text: 'Kill Asinia and pick up her key piece', implied: ['a1-gate'] },
    { id: 'a1-l-amulet', tag: 'league', text: 'League event here: an amulet (build guide)' }
  ] },
  { id: 'G1_8', steps: [
    { id: 'a1-draven', tag: 'story', text: 'Kill Draven and pick up his key piece', implied: ['a1-gate'] },
    { id: 'a1-hammer', tag: 'league', text: 'League: use the Blood Basin, kill the Sanguar Acolyte, pick up the Reforging Hammer' }
  ] },
  { id: 'G1_11', steps: [
    { id: 'a1-crowbell', tag: 'boss', star: true, text: 'Kill the Crowbell', reward: '2 weapon set passive points' },
    { id: 'a1-hunt', tag: 'opt', text: 'Talk to Delwyn and finish his hunt (follow the spirit, kill the marked monster)', say: 'Delwyn: That were a good hunt!' },
    { id: 'a1-freythorn', tag: 'opt', star: true, text: 'Side zone: Freythorn (King in the Mists: +30 Spirit)', enter: 'G1_12' }
  ] },
  { id: 'G1_12', steps: [
    { id: 'a1-king', tag: 'opt', star: true, text: 'Clear the ritual altars, then kill the King in the Mists', reward: '+30 Spirit, and a Ruby Charm from Finn', say: 'The King in the Mists: We will meet again...' },
    { id: 'a1-spirit', tag: 'build', text: 'Spirit gem from here: Ravenous Swarm + Corrosion' }
  ] },
  { id: 'G1_13_1', steps: [
    { id: 'a1-lute', tag: 'opt', star: true, text: "Find Una's lute in her house here (give it to her in town)", reward: '2 weapon set passive points' }
  ] },
  { id: 'G1_13_2', steps: [
    { id: 'a1-executioner', tag: 'story', text: 'Kill the Executioner, free the prisoner (Leitis), talk to her', implied: ['G1_14'] },
    { id: 'a1-tools', tag: 'opt', text: "Find Renly's smithing tools (he fixes his salvage bench)" }
  ] },
  { id: 'G1_14', steps: [
    { id: 'a1-l-gem5', tag: 'league', text: 'League event here: level 5 gem (build guide)' }
  ] },
  { id: 'G1_15', steps: [
    { id: 'a1-cold', tag: 'build', text: 'Before the end boss: get your cold resistance up' },
    { id: 'a1-candlemass', tag: 'boss', star: true, text: 'Kill Candlemass, the Living Rite', reward: '+20 maximum life' },
    { id: 'a1-geonor', tag: 'story', text: 'Kill Count Geonor, the Mad Wolf (end of Act 1)', implied: ['G2_town'] },
    { id: 'a1-l-alch', tag: 'league', text: 'League event here: Orb of Alchemy (build guide)' }
  ] },
  // League battles: Varric sends you there from town.
  { id: 'Conquerors_ForestCamp', steps: [
    { id: 'a1-l-outpost', tag: 'league', text: 'Win the battle: Tormund, Vanguard Officer', say: "Varric: Let's meet back in Clearfell." }
  ] },
  { id: 'Conquerors_Village_Offense', steps: [{ id: 'a1-l-hamlet', tag: 'league', text: 'Win the battle: Bortol, Raider Captain' }] },
  { id: 'Conquerors_NobleCemetery', steps: [{ id: 'a1-l-cemetery', tag: 'league', text: 'Win the battle: Stenor, the Dusk Bringer and Trivian, the Dawn Caller' }] },
  { id: 'Conquerors_Village_Defence', steps: [{ id: 'a1-l-village', tag: 'league', text: 'Defend the village' }] },
  { id: 'Conquerors_Prison', steps: [{ id: 'a1-l-prison', tag: 'league', text: 'Win the battle: Moricar, the Fell Warden' }] }
];

// ---------- Acts 2-6, from the data ----------
const norm = s => String(s || '').toLowerCase().replace(/^the /, '').replace(/[^a-z0-9]+/g, ' ').trim();
// names compared without any "the": "Rudja, Dread Engineer" = "Rudja, the Dread Engineer"
const same = (a, b) => { const x = norm(a).replace(/\bthe\b/g, '').replace(/\s+/g, ' ').trim(), y = norm(b).replace(/\bthe\b/g, '').replace(/\s+/g, ' ').trim(); return !!x && !!y && (x.includes(y) || y.includes(x)); };
// poe2db lists the Book of Specialisation as passive points; the game's own quest text says weapon set points.
const cleanReward = r => r.replace(/\s+,/g, ',').replace(/Book of Specialisation, 2 Passive Skill Points, 2 Passive Respec Points/, 'Book of Specialisation (2 weapon set passive points)').trim();
const LEAGUE_QUESTS = new Set(['A_Call_to_Arms', 'Forged_in_Blood', 'The_Restless_Dead']);
function rephrase(t) {
  let m;
  if (/\{\d\}|^Quest Complete/.test(t)) return null;
  if ((m = /^(?:Defeat|Kill|Slay) (.+)$/.exec(t))) return { text: 'Kill ' + m[1], kill: m[1] };
  if ((m = /^(?:Speak|Talk) (?:to|with) (.+?)(?: for (?:your|the|a) reward)?$/.exec(t))) return { text: 'Talk to ' + m[1] };
  if ((m = /^(?:Pick up|Loot|Retrieve|Collect|Obtain|Grab) (.+)$/.exec(t))) return { text: 'Get ' + m[1] };
  if ((m = /^Take (.+?) from (.+)$/.exec(t))) return { text: 'Get ' + m[1] + ' from ' + m[2] };
  if ((m = /^(?:Return|Bring|Give|Deliver) (?!to )(.+)$/.exec(t))) return { text: 'Bring ' + m[1] };
  if (/^(Activate|Use the (?!Desert Map)|Open|Free|Cleanse|Light|Destroy|Place|Repair|Ignite|Release|Rescue|Burn|Break|Recreate|Assist|Witness|Summon|Board|Unlock|Purify|Restore|Disable|Defend|Protect|Escort|Sacrifice|Complete)/.test(t)) return { text: t };
  return null; // travel / find / search / explore: the zone list covers those
}

function genAct(n) {
  const ra = route.acts.find(a => a.act === n);
  const zones = ra.zones.map(z => ({ id: z.id, steps: [] }));
  const byName = new Map(ra.zones.map(z => [norm(z.name), z.id]));
  for (const a of WA) if (/^Conquerors_/.test(a.id) && a.act === n && a.parent_town === `G${n}_town` && a.name && !/Endgame|TownMap/.test(a.id)) {
    zones.push({ id: a.id, steps: [] }); byName.set(norm(a.name), a.id);
  }
  const zone = id => zones.find(z => z.id === id);
  let k = 0;
  const actNum = q => +(String(q.act || '').match(/\d+/) || [0])[0];
  // quests of this act, plus earlier-act quests that carry on into this act
  for (const q of QUESTS.filter(q => q.states && q.states.length && actNum(q) && actNum(q) <= n)) {
    const tag = LEAGUE_QUESTS.has(q.slug) ? 'league' : q.optional ? 'opt' : 'story';
    const seen = new Set(), perZone = {};
    let last = null, prevZone = null;
    for (const s of q.states) {
      if (seen.has(s.title)) continue; seen.add(s.title);
      const zid = s.areas.map(a => byName.get(norm(a))).find(Boolean);
      if (!zid) continue;
      const r = rephrase(s.title);
      if (r && (perZone[zid] = (perZone[zid] || 0) + 1) <= 4) {
        const z = zone(zid);
        if (!z.steps.some(x => x.text === r.text)) {
          const st = { id: `a${n}-${++k}`, tag, text: r.text, quest: q.name };
          if (r.kill) st.kill = r.kill;
          if (zid === `G${n}_town` && prevZone && prevZone !== zid) st.after = prevZone;
          z.steps.push(st); last = st;
        }
      }
      prevZone = zid;
    }
    if (last && q.reward && actNum(q) === n) last.reward = cleanReward(q.reward);
  }
  // zone bosses from the game data
  for (const z of zones) {
    const a = areaById.get(z.id); if (!a) continue;
    for (const b of [...new Set(a.bosses || [])].map(x => monName.get(x)).filter(Boolean)) {
      const hit = z.steps.find(s => s.kill && same(s.kill, b));
      if (hit) { hit.boss = true; continue; }
      if (!z.steps.some(s => same(s.text.replace(/^Kill /, ''), b))) z.steps.push({ id: `a${n}-${++k}`, tag: 'boss', text: 'Kill ' + b, kill: b });
    }
  }
  // your build guide's rewards for this act
  const notes = [];
  const sec = lich.sections.find(s => s.act === n);
  const lichSteps = (sec ? sec.steps : []).filter(st => !/^League mechanic loot/i.test(st.text)); // league loot is placed per zone above
  const stage = build.stages.find(s => (s.acts || []).includes(n));
  const quests = (stage ? stage.quests || [] : []).filter(l => !/^Act (\d)/.test(l) || +l.match(/^Act (\d)/)[1] === n || !/^Act \d:/.test(l));
  for (let line of quests) {
    const m0 = /^Act (\d): (.+)$/.exec(line);
    if (m0) { if (+m0[1] !== n) continue; line = m0[2]; }
    let m;
    if ((m = /^League mechanic loot: (.+)$/.exec(line))) {
      for (const part of m[1].split(/,\s*(?![^()]*\))/)) {
        const p = /^(.+?) \((.+)\)$/.exec(part.trim()); const zid = p && byName.get(norm(p[2]));
        if (zid) zone(zid).steps.push({ id: `a${n}-${++k}`, tag: 'league', text: `League event here: ${p[1]} (build guide)` }); else notes.push('League: ' + part.trim());
      }
      continue;
    }
    if ((m = /^(.+?) camp: (.+)$/.exec(line)) && byName.get(norm(m[1]))) {
      if (lichSteps.some(st => /camp/i.test(st.text) && norm(st.text).includes(norm(m[1])))) continue; // the build steps have it
      zone(byName.get(norm(m[1]))).steps.push({ id: `a${n}-${++k}`, tag: 'opt', star: true, text: 'League camp here: ' + m[2] });
      continue;
    }
    if ((m = /^(.+?) \((.+?)\) and (.+?) \((.+?)\): (.+?)( each)?$/.exec(line))) {
      for (const [thing, zn] of [[m[1], m[2]], [m[3], m[4]]]) addReward(byName.get(norm(zn)), thing, m[5]);
      continue;
    }
    if ((m = /^([^,:]+), ([^:]+): (.+)$/.exec(line)) && byName.get(norm(m[1]))) { addReward(byName.get(norm(m[1])), m[2], m[3]); continue; }
    notes.push(line);
  }
  function addReward(zid, thing, reward) {
    if (!zid) { notes.push(`${thing}: ${reward}`); return; }
    const z = zone(zid);
    const hit = z.steps.find(s => s.kill && same(s.kill, thing));
    if (hit) { hit.reward = hit.reward ? hit.reward + '; ' + reward : reward; hit.star = true; return; }
    z.steps.push({ id: `a${n}-${++k}`, tag: 'opt', star: true, text: thing, reward });
  }
  // your build guide's gem/gear steps for this act
  for (const st of lichSteps) {
    const zid = [...byName.keys()].filter(nm => nm.length > 3 && norm(st.text).includes(nm)).map(nm => byName.get(nm))[0]
      || (/ascen|^ascend/i.test(st.text) && (ra.zones.find(z => z.trial) || {}).id);
    const s = { id: st.id, tag: 'build', text: st.text };
    if (st.why) s.why = st.why;
    if (zid) zone(zid).steps.unshift(s); else notes.push({ id: st.id, text: st.text });
  }
  for (const z of zones) for (const s of z.steps) { delete s.kill; delete s.boss; }
  return { act: n, notes, zones: zones.filter(z => z.steps.length || ra.zones.some(r => r.id === z.id)) };
}

// ---------- assemble ----------
function act1() {
  const ra = route.acts.find(a => a.act === 1);
  const known = new Set(ACT1.map(z => z.id));
  const zones = [...ACT1, ...ra.zones.filter(z => !known.has(z.id)).map(z => ({ id: z.id, steps: [] }))];
  const sec = lich.sections.find(s => s.act === 1);
  const used = new Set(ACT1.flatMap(z => z.steps.map(s => s.id)));
  const notes = (sec ? sec.steps : []).filter(s => !used.has(s.id) && !/^League mechanic loot/i.test(s.text)).map(s => ({ id: s.id, text: s.text }));
  return { act: 1, notes, zones };
}
// zone facts the page needs: name, level, kind
function decorate(act) {
  const ra = route.acts.find(a => a.act === act.act);
  for (const z of act.zones) {
    const r = ra.zones.find(x => x.id === z.id), a = areaById.get(z.id);
    z.name = r ? r.name : a ? a.name : z.id;
    z.level = r ? r.level : a ? a.area_level : null;
    if (r && r.town) z.kind = 'town';
    else if (/^Conquerors_/.test(z.id)) z.kind = 'league';
    else if (r && r.trial) z.kind = 'trial';
    else if (r && r.side || ['G1_3', 'G1_12'].includes(z.id)) z.kind = 'side';
    else z.kind = 'main';
  }
  const rank = { town: 0, main: 1, side: 1, trial: 1, league: 2 };
  act.zones.sort((x, y) => rank[x.kind] - rank[y.kind] || (x.level || 0) - (y.level || 0));
  return act;
}

const acts = [act1(), ...[2, 3, 4, 5, 6].map(genAct)].map(decorate);
const signals = [];
for (const a of acts) for (const z of a.zones) for (const s of z.steps) if (s.say) signals.push({ say: s.say, id: s.id, zone: z.kind === 'town' ? null : z.id });
const out = {
  id: 'campaign', type: 'campaign', title: 'Campaign: what to do in each zone',
  source: 'Act 1 written by hand from the 1.0 game data, checked against your game log. Acts 2-6 put together from the 1.0 quest data (poe2db.tw, CC BY-NC-SA, reworded), zone bosses (exiledata 1.0.0.2.x) and your build guide. Ticks itself from the game log where it can.',
  always: (lich.sections.find(s => !s.act) || { steps: [] }).steps.map(s => ({ id: s.id, text: s.text, why: s.why })),
  acts, signals
};
fs.writeFileSync(path.join(ROOT, 'guides/04-campaign.json'), JSON.stringify(out, null, 1));
const count = acts.map(a => `Act ${a.act}: ${a.zones.length} zones, ${a.zones.reduce((t, z) => t + z.steps.length, 0)} steps`);
console.log(count.join('\n') + `\n${signals.length} log signals, ${Object.keys(linksOut).length} zones linked`);
