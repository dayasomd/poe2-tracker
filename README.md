# PoE 2 tracker

A small app that runs on your own PC. It reads Path of Exile 2's log file while you play and tracks:

- **Now:** the zone you're in, the area level, time in the zone, your level and deaths, plus the guide steps for your current act.
- **Campaign:** time per act, every zone you've visited (visits and time), when you reached each level, and your deaths.
- **Maps:** every endgame map run, with area level, time and deaths. You can add the waystone tier, loot and notes yourself. Going back into a map through a portal counts as the same run.
- **Guides:** checklists loaded from the `guides` folder. Your Lich campaign guide is already there, and a crafting guide can be added later (see `guides/README.md`).

## Install
You need [Node.js](https://nodejs.org) 20 or newer (LTS is fine).

```
git clone https://github.com/dayasomd/poe2-tracker.git
cd poe2-tracker
npm install
npm start
```

To make a normal Windows program (`dist\PoE2 Tracker-win32-x64\PoE2 Tracker.exe`): `npm run build`.

- **Tracker → Always on top** (Ctrl+T) keeps it above the game. Run the game in Windowed Fullscreen for this.
- **Tracker → Open my data folder** shows where your progress is saved: `%USERPROFILE%\PoE2 Tools\Tracker Data`. Updates never touch it.
- **Price check:** hover an item in game and press Ctrl+C. The app only reads the clipboard; it never sends keys to the game.

It only listens on 127.0.0.1, so nothing outside your PC can reach it.

## Good to know
- Game log it reads: `C:\Program Files (x86)\Steam\steamapps\common\Path of Exile 2\logs\Client.txt`. You can change this under Settings.
- Your data is saved in `data/state.json`. Export it from Settings.
- Your character is picked up from the first "is now level" line. If you play in a party or have alts, set your character name under Settings.
- Death tracking reads "has been slain" lines. That format is confirmed for PoE 1 but not yet for PoE 2.
- Acts 5–6 are new in 1.0. Their zones are named from the log as you enter them, so nothing is hardcoded.
- The clock pauses at character select. If you close the game, the time until you start it again isn't counted. While the game is closed, though, the live timer on the page keeps running until the next start fixes it.

## Tests
`npm test`

## Credits
The Lich build guide follows DEADRABB1T's "[1.0] ED Contagion Lich" on [Mobalytics](https://mobalytics.gg/poe-2/builds/chaos-dot-lich-starter-deadrabbit). Passive tree data comes from the official 1.0 tree.

Not affiliated with or endorsed by Grinding Gear Games.
