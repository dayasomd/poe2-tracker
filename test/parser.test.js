'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { parseLine, classifyArea } = require('../lib/parser');
const { createTracker } = require('../lib/tracker');

const P = '2026/12/11 19:01:00 21047781 775ae813 [INFO Client 22212] ';
const at = (t, rest) => `2026/12/11 ${t} 21047781 775ae813 [INFO Client 22212] ${rest}`;

test('parses area generation', () => {
  const e = parseLine(P + 'Generating level 12 area "G1_4" with seed 2934851');
  assert.deepStrictEqual({ ...e, ts: 0 }, { type: 'area', ts: 0, level: 12, id: 'G1_4', seed: '2934851' });
});

test('parses scene and blank scene', () => {
  assert.strictEqual(parseLine(P + '[SCENE] Set Source [The Grelwood]').name, 'The Grelwood');
  assert.strictEqual(parseLine(P + '[SCENE] Set Source [(unknown)]').type, 'scene-blank');
  assert.strictEqual(parseLine(P + '[SCENE] Set Source [(null)]').type, 'scene-blank');
});

test('parses level up and death', () => {
  const l = parseLine(P + ': Sadlich (Witch) is now level 12');
  assert.strictEqual(l.type, 'levelup'); assert.strictEqual(l.name, 'Sadlich'); assert.strictEqual(l.level, 12); assert.strictEqual(l.cls, 'Witch');
  const d = parseLine(P + ': Sadlich has been slain.');
  assert.strictEqual(d.type, 'death'); assert.strictEqual(d.name, 'Sadlich');
});

test('ignores noise and parses local timestamp', () => {
  assert.strictEqual(parseLine(P + '[WINDOW] Lost focus'), null);
  assert.strictEqual(parseLine('garbage'), null);
  const e = parseLine(P + '[SCENE] Set Source [X]');
  assert.strictEqual(new Date(e.ts).getHours(), 19);
});

test('classifies areas', () => {
  assert.deepStrictEqual(classifyArea('G1_4'), { kind: 'campaign', act: 1 });
  assert.deepStrictEqual(classifyArea('G2_town'), { kind: 'town', act: 2 });
  assert.deepStrictEqual(classifyArea('G6_1'), { kind: 'campaign', act: 6 });
  assert.strictEqual(classifyArea('MapRustbowl').kind, 'map');
  assert.strictEqual(classifyArea('MapHideoutCanal_Claimable').kind, 'map');
  assert.strictEqual(classifyArea('PersonalHideout').kind, 'hideout');
  assert.strictEqual(classifyArea('MapLeaguePortal').kind, 'hub');
  assert.strictEqual(classifyArea('Sanctum_1').kind, 'other');
});

test('tracker: campaign zones, act time, level, name learning', () => {
  const t = createTracker();
  const feed = s => t.apply(parseLine(s));
  feed(at('19:00:00', 'Generating level 1 area "G1_1" with seed 1'));
  feed(at('19:00:02', '[SCENE] Set Source [The Riverbank]'));
  feed(at('19:05:00', ': Sadlich (Witch) is now level 2'));
  feed(at('19:10:00', 'Generating level 1 area "G1_town" with seed 1'));
  feed(at('19:10:01', '[SCENE] Set Source [Clearfell Encampment]'));
  feed(at('19:12:00', 'Generating level 3 area "G1_2" with seed 5'));
  feed(at('19:12:01', '[SCENE] Set Source [Clearfell]'));
  const s = t.state;
  assert.strictEqual(s.current.id, 'G1_2');
  assert.strictEqual(s.current.name, 'Clearfell');
  assert.strictEqual(s.zoneNames.G1_1, 'The Riverbank');
  assert.strictEqual(s.character.name, 'Sadlich');
  assert.strictEqual(s.character.level, 2);
  const act1 = s.campaign.acts['1'];
  assert.strictEqual(act1.zones.G1_1.timeMs, 10 * 60 * 1000);
  assert.strictEqual(act1.zones.G1_town.timeMs, 2 * 60 * 1000);
  assert.strictEqual(act1.timeMs, 12 * 60 * 1000);
});

test('tracker: map runs, portals back into same instance, deaths', () => {
  const t = createTracker();
  const feed = s => t.apply(parseLine(s));
  feed(at('20:00:00', ': Sadlich (Witch) is now level 70'));
  feed(at('20:00:00', 'Generating level 70 area "PersonalHideout" with seed 1'));
  feed(at('20:01:00', 'Generating level 68 area "MapRustbowl" with seed 77'));
  feed(at('20:01:01', '[SCENE] Set Source [Rustbowl]'));
  feed(at('20:04:00', ': Sadlich has been slain.'));
  feed(at('20:04:00', ': Someoneelse has been slain.'));
  feed(at('20:04:05', 'Generating level 70 area "PersonalHideout" with seed 1'));
  feed(at('20:05:00', 'Generating level 68 area "MapRustbowl" with seed 77'));
  feed(at('20:07:00', 'Generating level 70 area "PersonalHideout" with seed 1'));
  feed(at('20:08:00', 'Generating level 69 area "MapBackwash" with seed 78'));
  const runs = t.state.maps.runs;
  assert.strictEqual(runs.length, 2);
  assert.strictEqual(runs[0].name, 'Rustbowl');
  assert.strictEqual(runs[0].entries, 2);
  assert.strictEqual(runs[0].deaths, 1);
  assert.strictEqual(runs[0].timeMs, (3 * 60 + 5) * 1000 + 2 * 60 * 1000);
  assert.strictEqual(runs[1].id, 'MapBackwash');
  assert.strictEqual(runs[1].level, 69);
  assert.strictEqual(t.state.campaign.deaths.length, 0);
});

test('classifies 1.0 areas (checked against the 1.0.0.2 game data)', () => {
  const k = id => { const c = classifyArea(id); return c.kind + (c.act ? c.act : ''); };
  assert.strictEqual(k('G5_town'), 'town5');
  assert.strictEqual(k('G6_6_2'), 'campaign6');
  assert.strictEqual(k('G_Endgame_Town'), 'town');
  assert.strictEqual(k('G_login'), 'other');
  assert.strictEqual(k('MapHideoutCanal_Claimable'), 'map');
  assert.strictEqual(k('HideoutCanal'), 'hideout');
  assert.strictEqual(k('Conquerors_Prison'), 'campaign1');
  assert.strictEqual(k('Conquerors_Docks'), 'campaign5');
  assert.strictEqual(k('Conquerors_Prison_Endgame'), 'map');
  assert.strictEqual(k('Conquerors_Castle_Karui'), 'map');
  assert.strictEqual(k('Conquerors_TownMapKarui'), 'hub');
});

test('tracker: quiet log still counts, restart stops at last line, unpause restarts clock', () => {
  const t = createTracker();
  const feed = s => t.apply(parseLine(s));
  feed(at('19:00:00', 'Generating level 70 area "MapRustbowl" with seed 9'));
  feed(at('19:45:00', 'Generating level 70 area "PersonalHideout" with seed 1')); // 45 quiet minutes in a map
  assert.strictEqual(t.state.maps.runs[0].timeMs, 45 * 60 * 1000);
  feed(at('19:50:00', 'Generating level 5 area "G1_4" with seed 2'));
  feed(at('19:52:00', ': x (Witch) is now level 5'));                   // last line before the game closes
  feed(at('21:00:00', '[STARTUP] Loading Start'));                       // game reopened later
  assert.strictEqual(t.state.campaign.acts['1'].zones.G1_4.timeMs, 2 * 60 * 1000);
  feed(at('21:05:00', '[SCENE] Set Source [The Grelwood]'));            // back in the same zone, no new area line
  feed(at('21:06:00', 'Generating level 5 area "G1_town" with seed 1'));
  assert.strictEqual(t.state.campaign.acts['1'].zones.G1_4.timeMs, 3 * 60 * 1000);
});

test('tracker: survives campaign reset while standing in a campaign zone', () => {
  const t = createTracker();
  const feed = s => t.apply(parseLine(s));
  feed(at('19:00:00', 'Generating level 5 area "G1_4" with seed 2'));
  t.state.campaign = { startedAt: null, acts: {}, levels: [], deaths: [] }; // what the old reset did
  assert.doesNotThrow(() => feed(at('19:03:00', 'Generating level 5 area "G1_town" with seed 1')));
  assert.strictEqual(t.state.campaign.acts['1'].zones.G1_4.timeMs, 3 * 60 * 1000);
});

test('tracker: campaign death counted on campaign', () => {
  const t = createTracker();
  const feed = s => t.apply(parseLine(s));
  feed(at('19:00:00', ': Sadlich (Witch) is now level 5'));
  feed(at('19:00:00', 'Generating level 5 area "G1_4" with seed 1'));
  feed(at('19:01:00', ': Sadlich has been slain.'));
  assert.strictEqual(t.state.campaign.deaths.length, 1);
  assert.strictEqual(t.state.campaign.deaths[0].act, 1);
});

test("ignores the world-map 'Act N' scene from 1.0 logs", () => {
  assert.strictEqual(parseLine(P + "[SCENE] Set Source [Act 1]"), null);
  assert.strictEqual(parseLine(P + "[SCENE] Set Source [The Grim Tangle]").name, "The Grim Tangle");
});

// ---------- 1.0: NPC lines, passives, several characters ----------
test('parses NPC lines and passives, leaves player chat out', () => {
  assert.deepStrictEqual({ ...parseLine(P + 'Mortimer: Well done! Please come inside.'), ts: 0 },
    { type: 'say', ts: 0, speaker: 'Mortimer', text: 'Well done! Please come inside.' });
  assert.strictEqual(parseLine(P + "Asinia, the Praetor's Consort: Draven, I need you!").speaker, "Asinia, the Praetor's Consort");
  for (const chat of ['#someone: hello', '$seller: WTB stuff', '%party: go', '&guild: hi', '@From Bob: hi'])
    assert.strictEqual(parseLine(P + chat), null, chat);
  assert.deepStrictEqual({ ...parseLine(P + 'Successfully allocated passive skill id: spells18, name: Spell Damage'), ts: 0 },
    { type: 'passive', ts: 0, id: 'spells18', name: 'Spell Damage', on: true });
  assert.strictEqual(parseLine(P + 'Successfully unallocated passive skill id: intelligence15, name: Attribute').on, false);
  assert.strictEqual(parseLine(P + ': eqsdsd (Sorceress) is now level 2').type, 'levelup');
});

// Zone links as in the 1.0 game data (only what these tests need).
const LINKS = { G1_1: ['G1_town'], G1_town: ['G1_1', 'G1_2'], G1_2: ['G1_town', 'G1_4'], G1_4: ['G1_2'], G1_13_1: ['G1_11', 'G1_13_2'] };
const feed = (t, lines) => { for (const l of lines) t.applyLine(l); };

test('characters: a new character in The Riverbank gets its own progress; old one is kept', () => {
  const t = createTracker(null, { links: LINKS });
  feed(t, [
    at('19:00:00', '[SCENE] Set Source [(unknown)]'),
    at('19:00:05', 'Generating level 1 area "G1_1" with seed 1'),
    at('19:01:00', ': Main (Witch) is now level 2'),
    at('19:02:00', 'Generating level 15 area "G1_town" with seed 1'),
    at('19:03:00', 'Generating level 2 area "G1_2" with seed 2'),
    at('19:04:00', '[SCENE] Set Source [(unknown)]'),          // character select
    at('19:05:00', 'Generating level 1 area "G1_1" with seed 3'), // new character starts
    at('19:06:00', 'Successfully allocated passive skill id: spells18, name: Spell Damage'),
    at('19:07:00', ': Alt (Sorceress) is now level 2')
  ]);
  const s = t.state;
  assert.strictEqual(s.character.name, 'Alt');
  assert.deepStrictEqual(Object.keys(s.campaign.acts[1].zones), ['G1_1']);
  assert.deepStrictEqual(s.passives, { spells18: 'Spell Damage' });
  assert.ok(s.chars.Main, 'old character kept');
  assert.deepStrictEqual(Object.keys(s.chars.Main.campaign.acts[1].zones).sort(), ['G1_1', 'G1_2', 'G1_town']);
  assert.strictEqual(s.chars.Main.character.level, 2);
});

test('characters: a zone only the other character reached moves everything since the select to them', () => {
  const t = createTracker(null, { links: LINKS });
  feed(t, [
    at('19:00:00', '[SCENE] Set Source [(unknown)]'),
    at('19:00:05', 'Generating level 1 area "G1_1" with seed 1'),
    at('19:01:00', ': Main (Witch) is now level 2'),
    at('19:02:00', 'Generating level 15 area "G1_town" with seed 1'),
    at('19:03:00', 'Generating level 12 area "G1_13_1" with seed 9'), // Main got far
    at('19:04:00', 'Generating level 15 area "G1_town" with seed 1'),
    at('19:05:00', '[SCENE] Set Source [(unknown)]'),
    at('19:05:10', 'Generating level 1 area "G1_1" with seed 3'),
    at('19:06:00', ': Alt (Sorceress) is now level 2'),
    at('19:07:00', 'Generating level 15 area "G1_town" with seed 1'),
    at('19:08:00', '[SCENE] Set Source [(unknown)]'),          // back to Main, but the log doesn't say so
    at('19:09:00', 'Generating level 15 area "G1_town" with seed 1'), // both have been in town: can't tell yet
    at('19:10:00', 'Successfully allocated passive skill id: spells1, name: Spell Damage'),
    at('19:11:00', 'Generating level 12 area "G1_13_1" with seed 10') // only Main can be here
  ]);
  const s = t.state;
  assert.strictEqual(s.character.name, 'Main');
  assert.deepStrictEqual(s.passives, { spells1: 'Spell Damage' }, 'passive taken in town belongs to Main');
  assert.strictEqual(s.current.id, 'G1_13_1');
  assert.deepStrictEqual(s.chars.Alt.passives, {});
  assert.strictEqual(s.chars.Alt.campaign.acts[1].zones.G1_town.visits, 1, 'the town visit after the select went to Main');
  assert.strictEqual(s.sel, null, 'confirmed');
});

test('characters: a level-up line names who is playing after a select; a party member without a select is ignored', () => {
  const t = createTracker(null, { links: LINKS });
  feed(t, [
    at('19:00:00', '[SCENE] Set Source [(unknown)]'),
    at('19:00:05', 'Generating level 1 area "G1_1" with seed 1'),
    at('19:01:00', ': Main (Witch) is now level 2'),
    at('19:02:00', ': Friend (Warrior) is now level 9'),           // party member: no select before it
    at('19:03:00', 'Generating level 15 area "G1_town" with seed 1'),
    at('19:04:00', '[SCENE] Set Source [(unknown)]'),
    at('19:05:00', 'Generating level 1 area "G1_1" with seed 3'),
    at('19:06:00', ': Alt (Sorceress) is now level 2'),
    at('19:07:00', 'Generating level 15 area "G1_town" with seed 1'),
    at('19:08:00', '[SCENE] Set Source [(unknown)]'),
    at('19:09:00', 'Generating level 15 area "G1_town" with seed 1'),
    at('19:10:00', 'Generating level 2 area "G1_2" with seed 4'),   // both could be here
    at('19:11:00', ': Main (Witch) is now level 3')                 // now we know
  ]);
  const s = t.state;
  assert.strictEqual(s.character.name, 'Main');
  assert.strictEqual(s.character.level, 3);
  assert.ok(!s.chars.Friend, 'party member never became a character');
  assert.ok(s.campaign.acts[1].zones.G1_2, 'Clearfell visit moved to Main');
  assert.ok(!s.chars.Alt.campaign.acts[1].zones.G1_2, 'and taken off Alt');
});

test('quest steps tick from NPC lines, only in the right zone when a zone is given', () => {
  const t = createTracker(null, { links: LINKS });
  t.setSignals([
    { say: 'Mortimer: Well done! Please come inside.', id: 'a1-miller' },
    { say: "Varric: Let's meet back in Clearfell.", id: 'a1-outpost', zone: 'Conquerors_ForestCamp' }
  ]);
  feed(t, [
    at('19:00:05', 'Generating level 1 area "G1_1" with seed 1'),
    at('19:01:00', 'Mortimer: Well done! Please come inside.'),
    at('19:02:00', "Varric: Let's meet back in Clearfell."),          // not in the Forest Outpost: no tick
    at('19:03:00', 'Generating level 5 area "Conquerors_ForestCamp" with seed 5'),
    at('19:04:00', "Varric: Let's meet back in Clearfell."),
    at('19:05:00', 'Successfully allocated passive skill id: intelligence15, name: Attribute'),
    at('19:06:00', 'Successfully unallocated passive skill id: intelligence15, name: Attribute')
  ]);
  const q = t.state.quest;
  assert.ok(q['a1-miller']);
  assert.strictEqual(q['a1-outpost'], new Date(2026, 11, 11, 19, 4, 0).getTime());
  assert.deepStrictEqual(t.state.passives, {});
});

test('chat lines never count as game events', () => {
  for (const s of ['#', '$', '%', '&', '@From '])
    assert.equal(parseLine('2026/12/11 10:00:00 123 abc [INFO Client 1] ' + s + 'Bob: : Faker (Witch) is now level 90'), null);
});
