'use strict';
// Parses single lines of Path of Exile 2's logs/Client.txt.
// Formats confirmed against two open-source PoE2 trackers (ExileXP,
// Path of Levelling 2) and the live log on this PC:
//   2026/12/11 18:25:14 21047781 775ae813 [INFO Client 22212] [SCENE] Set Source [(unknown)]
//   ... Generating level 12 area "G1_4" with seed 2934851
//   ... [SCENE] Set Source [The Grelwood]
//   ... : Name (Witch) is now level 12
//   ... : Name has been slain.
//   ... Successfully allocated passive skill id: spells18, name: Spell Damage
//   ... Mortimer: Well done! Please come inside.      (NPC and boss lines, used to tick quest steps)

const TS_RE = /^(\d{4})\/(\d{2})\/(\d{2}) (\d{2}):(\d{2}):(\d{2})/;
const GEN_RE = /Generating level (\d+) area "([^"]+)"(?: with seed (\d+))?/;
const SCENE_RE = /\[SCENE\] Set Source \[(.+?)\]\s*$/;
const ENTERED_RE = /: You have entered (.+?)\.\s*$/;
const LEVEL_RE = /: (\S+) \(([^)]+)\) is now level (\d+)/;
const SLAIN_RE = /: (\S+) has been slain\.?\s*$/;
const PASSIVE_RE = /Successfully (un)?allocated passive skill id: ([^,\s]+), name: (.+?)\s*$/;
// Someone speaking. Chat lines start with # (global), $ (trade), % (party), & (guild) or @ (whisper):
// those are players, not NPCs, and are left out.
const SAY_RE = /\[INFO Client \d+\] ([^:\[\]#$%&@\s][^:\[\]]{0,60}): (.+)$/;
const BLANK_SCENES = new Set(['(null)', '(unknown)']);

function parseTs(line) {
  const m = TS_RE.exec(line);
  if (!m) return null;
  // Log times are local time.
  return new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]).getTime();
}

function parseLine(line) {
  if (!line || line.length < 20) return null;
  const ts = parseTs(line);
  if (ts === null) return null;
  // Chat lines (global #, trade $, guild &, party %, whispers @) are never game events,
  // so another player's message can't fake a level-up, death or passive.
  if (/\[INFO Client \d+\] [#$%&@]/.test(line)) return null;
  let m;
  if ((m = GEN_RE.exec(line))) {
    return { type: 'area', ts, level: +m[1], id: m[2], seed: m[3] || '' };
  }
  if ((m = SCENE_RE.exec(line))) {
    const name = m[1].trim();
    // 1.0 writes "[SCENE] Set Source [Act 1]" when the world map panel opens: not a zone.
    if (/^Act \d+$/.test(name)) return null;
    return BLANK_SCENES.has(name) ? { type: 'scene-blank', ts, name } : { type: 'scene', ts, name };
  }
  if (line.includes('[STARTUP] Loading Start')) return { type: 'startup', ts };
  if ((m = LEVEL_RE.exec(line))) {
    return { type: 'levelup', ts, name: m[1], cls: m[2], level: +m[3] };
  }
  if ((m = SLAIN_RE.exec(line))) {
    return { type: 'death', ts, name: m[1] };
  }
  if ((m = ENTERED_RE.exec(line))) {
    return { type: 'entered', ts, name: m[1].trim() };
  }
  if ((m = PASSIVE_RE.exec(line))) {
    return { type: 'passive', ts, id: m[2], name: m[3], on: !m[1] };
  }
  if ((m = SAY_RE.exec(line))) {
    return { type: 'say', ts, speaker: m[1].trim(), text: m[2].trim() };
  }
  return null;
}

// Decide what kind of place an internal area id is.
// Campaign: G<act>_... ; towns end in _town ; endgame maps start with "Map".
// Act of each league (Conquerors) side area met during the campaign, from the 1.0.0.2
// game data export (data.exiledata.dev/poe2/1.0.0.2/world_areas.json). Their "_Endgame"
// versions are endgame maps.
const CONQ_ACT = {
  Village_Defence: 1, Village_Defence2: 1, Village_Offense: 1, NobleCemetery: 1, Prison: 1, ForestCamp: 1,
  Caravan: 2, WaterTemple: 2, FaridunQimah: 2, SerpentClan: 2, FaridunGates: 2,
  Carver: 3, Ziggurat: 3, Picts_Ritual: 3, Picts_Village: 3, Picts_Village2: 3,
  GoblinCamp: 4, LostMen_Ritual: 4, Karui_Offence: 4, Karui_Defence: 4,
  EstateSiege: 5, Lighthouse: 5, Lighthouse2: 5, QuarryCamp: 5, Temples: 5, Docks: 5
};

function classifyArea(id) {
  const lower = id.toLowerCase();
  // Claimable hideouts are combat maps on the Atlas; you only own the hideout after clearing it.
  if (/^MapHideout.*_Claimable$/i.test(id)) return { kind: 'map', act: null };
  if (lower.includes('hideout')) return { kind: 'hideout', act: null };
  if (id === 'G_login') return { kind: 'other', act: null };
  const conq = /^Conquerors_(.+)$/.exec(id);
  if (conq) {
    const rest = conq[1];
    if (CONQ_ACT[rest]) return { kind: 'campaign', act: CONQ_ACT[rest] };
    if (/^TownMap|^Endgame_Recruit$/.test(rest)) return { kind: 'hub', act: null };
    return { kind: 'map', act: null }; // _Endgame versions and castles
  }
  const g = /^G(\d+)_/i.exec(id);
  if (g) {
    const act = +g[1];
    return { kind: lower.endsWith('_town') ? 'town' : 'campaign', act };
  }
  if (lower.endsWith('_town')) return { kind: 'town', act: null };
  if (id === 'MapLeaguePortal') return { kind: 'hub', act: null };
  if (/^Map/.test(id)) return { kind: 'map', act: null };
  return { kind: 'other', act: null };
}

module.exports = { parseLine, classifyArea, parseTs };
