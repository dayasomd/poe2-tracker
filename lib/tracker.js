'use strict';
const { parseLine, parseTs, classifyArea } = require('./parser');

// The clock stops only on proof that you left play: character select ("(unknown)" scene)
// or a game restart ("[STARTUP]", where it stops at the last line before the restart).
// A quiet log on its own never cuts time.
//
// Characters: the log never says who logged in. After each character select the tracker
// keeps the last character and remembers what happened since. It finds out who is really
// playing from: a level-up or death line with a name, a fresh start in The Riverbank
// (a new character), or a zone the current character cannot have reached. It then moves
// everything since the character select over to the right character.

const PER_CHAR = ['character', 'campaign', 'checklist', 'quest', 'passives', 'gear'];
const NEW_KEY = '(new character)';
const MAX_BUF = 5000;

function freshChar(name) {
  return {
    character: { name: name || null, cls: null, level: null, locked: false, lastAt: null },
    campaign: { startedAt: null, acts: {}, levels: [], deaths: [] },
    checklist: {},              // guideId -> {stepId: true}, ticked by hand
    quest: {},                  // campaign step id -> time the game log showed it done
    passives: {},               // passive id -> name, from "Successfully allocated passive skill"
    gear: {}
  };
}

function emptyState() {
  return Object.assign({
    version: 2,
    current: null,              // {id, name, level, seed, kind, act, enteredAt, segStart, paused, runKey}
    zoneNames: {},              // learned internal id -> display name
    maps: { runs: [] },
    hideoutMs: 0,
    chars: {},                  // characters you are not playing right now: name -> their data
    sel: null,                  // since the last character select: {at, snap, buf}; null = confirmed
    lastTouch: null
  }, freshChar(null));
}

// opts.links: zone id -> ids you can walk in from (league zones: their town); used to tell characters apart.
function createTracker(initial, opts = {}) {
  const state = initial || emptyState();
  const base = emptyState();
  for (const k of Object.keys(base)) if (state[k] === undefined) state[k] = base[k];
  if (state.character.lastAt === undefined) state.character.lastAt = null;
  const links = opts.links || {};
  let signals = new Map();      // "Speaker: text" -> [{id, zone}]
  let replaying = false;

  // ---------- characters ----------
  const locked = () => !!state.character.locked;
  function pick() { const d = {}; for (const k of PER_CHAR) d[k] = state[k]; return d; }
  function hasProgress() { return Object.keys(state.campaign.acts).length > 0 || state.campaign.levels.length > 0; }
  function stash() {
    const name = state.character.name;
    if (!name && !hasProgress()) return;
    state.character.lastAt = state.lastTouch;
    state.chars[name || NEW_KEY] = pick();
  }
  function load(name) {
    const d = Object.assign(freshChar(name), state.chars[name] || {});
    delete state.chars[name];
    for (const k of PER_CHAR) state[k] = d[k];
    state.character.name = name;
  }
  function switchTo(name) {
    if (!name || state.character.name === name) return false;
    stash(); load(name);
    return true;
  }
  function newCharacter() {
    stash();
    const d = freshChar(null);
    for (const k of PER_CHAR) state[k] = d[k];
  }
  // Map runs and hideout time are replayed too, so they are part of the snapshot.
  const snapshot = () => JSON.stringify({ chars: state.chars, current: state.current, maps: state.maps, hideoutMs: state.hideoutMs, ...pick() });
  function restore(snap) { Object.assign(state, JSON.parse(snap)); }
  function beginSelect(ts) {
    if (replaying || locked()) return;
    state.sel = { at: ts, snap: snapshot(), buf: [] };
  }
  // Undo everything since the character select, switch to `name`, and play it all again for them.
  function reattribute(name, e, confirm) {
    const sel = state.sel, buf = sel.buf.concat(e ? [e] : []);
    const notes = new Map(state.maps.runs.map(r => [r.key, { notes: r.notes, loot: r.loot, tier: r.tier }]));
    restore(sel.snap);
    switchTo(name);
    state.sel = confirm ? null : { at: sel.at, snap: snapshot(), buf };
    replaying = true;
    try { for (const x of buf) applyEvent(x); } finally { replaying = false; }
    for (const r of state.maps.runs) { const n = notes.get(r.key); if (n) Object.assign(r, n); } // keep what you typed
  }
  function visitedSet(camp) {
    const v = new Set();
    for (const a of Object.values(camp.acts)) for (const id of Object.keys(a.zones)) v.add(id);
    return v;
  }
  // true = this character has been here or next door; false = cannot be here; null = can't tell.
  function canBeIn(d, zoneId) {
    const v = visitedSet(d.campaign);
    if (!v.size) return null;
    if (v.has(zoneId)) return true;
    const ln = links[zoneId];
    if (!ln) return null;
    return ln.some(z => v.has(z));
  }
  // Returns true if the event was already applied (by a replay for another character).
  function identifyByArea(e) {
    if (replaying || !state.sel || locked()) return false;
    const first = !state.sel.buf.some(x => x.type === 'area');
    if (first && e.id === 'G1_1' && e.level <= 1 && state.current && state.current.id !== 'G1_1') {
      newCharacter();           // a new character always starts in The Riverbank
      return false;
    }
    const me = canBeIn(state, e.id);
    const others = Object.keys(state.chars).filter(k => k !== NEW_KEY && canBeIn(state.chars[k], e.id) === true);
    if (me !== false) {
      if (me === true && !others.length) state.sel = null; // nobody else could be here
      return false;
    }
    if (!others.length) return false;
    others.sort((a, b) => (state.chars[b].character.lastAt || 0) - (state.chars[a].character.lastAt || 0));
    reattribute(others[0], e, others.length === 1);
    return true;
  }

  // ---------- time ----------
  function actZone(c, ts) {
    const acts = state.campaign.acts;
    if (!state.campaign.startedAt) state.campaign.startedAt = ts;
    if (!acts[c.act]) acts[c.act] = { act: c.act, firstAt: ts, lastAt: ts, timeMs: 0, zones: {} };
    const zones = acts[c.act].zones;
    if (!zones[c.id]) zones[c.id] = { id: c.id, name: c.name, level: c.level, firstAt: ts, visits: 0, timeMs: 0, order: Object.keys(zones).length };
    return { act: acts[c.act], zone: zones[c.id] };
  }

  function addTime(end) {
    const c = state.current;
    if (!c || c.paused) return;
    const dur = Math.max(0, end - c.segStart);
    c.segStart = Math.max(c.segStart, end);
    if (!dur) return;
    if ((c.kind === 'campaign' || c.kind === 'town') && c.act !== null) {
      const { act, zone } = actZone(c, c.enteredAt);
      act.timeMs += dur;
      zone.timeMs += dur;
      act.lastAt = end;
    } else if (c.kind === 'map' && c.runKey) {
      const run = state.maps.runs.find(r => r.key === c.runKey);
      if (run) { run.timeMs += dur; run.lastAt = end; }
    } else if (c.kind === 'hideout') {
      state.hideoutMs += dur;
    }
  }

  function enterArea(e) {
    addTime(e.ts);
    const { kind, act } = classifyArea(e.id);
    const name = state.zoneNames[e.id] || null;
    const c = { id: e.id, name, level: e.level, seed: e.seed, kind, act, enteredAt: e.ts, segStart: e.ts, paused: false, runKey: null };
    if ((kind === 'campaign' || kind === 'town') && act !== null) {
      actZone(c, e.ts).zone.visits += 1;
    } else if (kind === 'map') {
      const key = e.id + '#' + e.seed;
      let run = state.maps.runs.find(r => r.key === key);
      if (run) run.entries += 1;
      else {
        run = { key, id: e.id, name: name || e.id.replace(/^Map/, ''), level: e.level, seed: e.seed, startedAt: e.ts, lastAt: e.ts, timeMs: 0, entries: 1, deaths: 0, notes: '', loot: '' };
        state.maps.runs.push(run);
      }
      c.runKey = key;
    }
    state.current = c;
  }

  function nameCurrent(name, ts) {
    const c = state.current;
    if (!c) return;
    if (c.paused) { c.paused = false; c.segStart = ts; } // back in play: restart the clock now
    if (c.name === name) return;
    c.name = name;
    state.zoneNames[c.id] = name;
    if (c.act !== null && state.campaign.acts[c.act] && state.campaign.acts[c.act].zones[c.id]) {
      state.campaign.acts[c.act].zones[c.id].name = name;
    }
    if (c.runKey) {
      const run = state.maps.runs.find(r => r.key === c.runKey);
      if (run) run.name = name;
    }
  }

  // ---------- events ----------
  function applyEvent(e) {
    const prevTouch = state.lastTouch;
    state.lastTouch = e.ts;
    switch (e.type) {
      case 'area':
        if (identifyByArea(e)) return true;
        enterArea(e); break;
      case 'scene': nameCurrent(e.name, e.ts); break;
      case 'scene-blank':
        // "(unknown)" = character select / logged out: stop the clock until the next zone.
        if (e.name !== '(unknown)') return false;
        if (state.current) { addTime(e.ts); state.current.paused = true; }
        beginSelect(e.ts);
        return true;
      case 'startup':
        // Game was restarted: count time only up to the last line before the restart.
        if (state.current) { addTime(prevTouch !== null ? prevTouch : e.ts); state.current.paused = true; }
        break;
      case 'levelup': {
        const ch = state.character;
        if (e.name !== ch.name) {
          if (ch.name === null && !(e.name in state.chars)) ch.name = e.name; // a new character gets its name
          else if (!replaying && !locked() && state.sel) { reattribute(e.name, e, true); return true; }
          else break; // someone else in the party
        }
        ch.cls = e.cls;
        ch.level = e.level;
        ch.lastAt = e.ts;
        state.campaign.levels.push({ level: e.level, ts: e.ts, act: state.current ? state.current.act : null });
        if (!replaying) state.sel = null; // the game named you: confirmed
        break;
      }
      case 'death': {
        if (e.name !== state.character.name) {
          if (!replaying && !locked() && state.sel && e.name in state.chars) { reattribute(e.name, e, true); return true; }
          break;
        }
        const c = state.current;
        if (c && c.kind === 'map' && c.runKey) {
          const run = state.maps.runs.find(r => r.key === c.runKey);
          if (run) run.deaths += 1;
        } else {
          state.campaign.deaths.push({ ts: e.ts, act: c ? c.act : null, zone: c ? (c.name || c.id) : null });
        }
        break;
      }
      case 'passive':
        if (e.on) state.passives[e.id] = e.name; else delete state.passives[e.id];
        break;
      case 'say': {
        const hits = signals.get(e.speaker + ': ' + e.text);
        if (!hits) return false;
        let any = false;
        for (const h of hits) {
          if (h.zone && !(state.current && state.current.id === h.zone)) continue;
          if (!state.quest[h.id]) { state.quest[h.id] = e.ts; any = true; }
        }
        if (!any) return false;
        break;
      }
      default: return false;
    }
    return true;
  }

  function apply(e) {
    if (!e) return false;
    const changed = applyEvent(e);
    // Remember what happened since the character select, in case it belongs to someone else.
    if (changed && state.sel && !replaying && e.type !== 'scene-blank') {
      state.sel.buf.push(e);
      if (state.sel.buf.length > MAX_BUF) state.sel = null;
    }
    return changed;
  }

  // Feed a raw log line. Returns true if the state changed in a way the UI cares about.
  function applyLine(line) {
    const e = parseLine(line);
    if (e) return apply(e);
    const ts = parseTs(line);
    if (ts !== null) state.lastTouch = ts;
    return false;
  }

  // list: [{say: "Speaker: text", id: stepId, zone?: zoneId}] from the campaign guide
  function setSignals(list) {
    signals = new Map();
    for (const s of list || []) {
      if (!s || !s.say || !s.id) continue;
      if (!signals.has(s.say)) signals.set(s.say, []);
      signals.get(s.say).push({ id: s.id, zone: s.zone || null });
    }
  }

  // You picked the character yourself: trust it.
  function choose(name) {
    const changed = switchTo(name);
    state.sel = null;
    return changed;
  }
  function lockTo(name) { switchTo(name); state.character.locked = true; state.sel = null; }
  function unlock() { state.character.locked = false; }

  // Your own ticks and gear, per character, to carry over a rebuild from the log.
  function manualData() {
    const out = {};
    if (state.character.name) out[state.character.name] = { checklist: state.checklist, gear: state.gear };
    for (const [k, d] of Object.entries(state.chars)) if (k !== NEW_KEY) out[k] = { checklist: d.checklist, gear: d.gear };
    return out;
  }
  function restoreManual(m) {
    for (const [name, d] of Object.entries(m || {})) {
      const t = state.character.name === name ? state : state.chars[name] || (state.chars[name] = freshChar(name));
      if (d.checklist) t.checklist = d.checklist;
      if (d.gear) t.gear = d.gear;
    }
  }

  return { state, apply, applyLine, setSignals, choose, lockTo, unlock, manualData, restoreManual };
}

module.exports = { createTracker, emptyState, NEW_KEY };
