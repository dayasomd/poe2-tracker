'use strict';
// Desktop app: runs the tracker inside its own window (PoE2 Tracker.exe).
const { app, BrowserWindow, Menu, shell, clipboard, screen } = require('electron');
const path = require('node:path');
const fs = require('node:fs');

// Your data lives outside the program folder, so updating the program never touches it.
const DATA_DIR = path.join(app.getPath('home'), 'PoE2 Tools', 'Tracker Data');
process.env.TRACKER_DATA = DATA_DIR;
const PREFS = path.join(DATA_DIR, 'window.json');

if (!app.requestSingleInstanceLock()) {
  app.quit(); // already open: the running copy comes to the front instead
} else {
  const tracker = require('./server.js');
  const { parseItem } = require('./lib/prices.js');
  let win = null;

  const readPrefs = () => { try { return JSON.parse(fs.readFileSync(PREFS, 'utf8')); } catch { return {}; } };
  const writePrefs = p => { try { fs.writeFileSync(PREFS, JSON.stringify(p)); } catch { /* not important */ } };

  function createWindow() {
    const prefs = readPrefs();
    win = new BrowserWindow({
      width: 1150, height: 820, minWidth: 380, minHeight: 300,
      ...(prefs.bounds || {}),
      title: 'PoE 2 Tracker',
      backgroundColor: '#0e1411',
      alwaysOnTop: !!prefs.onTop,
      autoHideMenuBar: false,
      webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true }
    });
    if (prefs.maximized) win.maximize();

    // The tracker's page loads once its local server is listening.
    const load = () => win.loadURL(tracker.url).catch(() => setTimeout(load, 300));
    load();

    // Links to websites open in your normal browser.
    // Only https web pages are handed to the browser; anything else (file:, custom protocols) is ignored.
    const openWeb = url => { try { if (new URL(url).protocol === 'https:') shell.openExternal(url); } catch { /* not a URL */ } };
    const ownOrigin = new URL(tracker.url).origin;
    win.webContents.setWindowOpenHandler(({ url }) => { openWeb(url); return { action: 'deny' }; });
    win.webContents.on('will-navigate', (e, url) => { let o = ''; try { o = new URL(url).origin; } catch { /* bad URL */ } if (o !== ownOrigin) { e.preventDefault(); openWeb(url); } });

    win.on('close', () => {
      const p = readPrefs();
      p.maximized = win.isMaximized();
      if (!p.maximized) p.bounds = win.getBounds();
      p.onTop = win.isAlwaysOnTop();
      writePrefs(p);
    });

    Menu.setApplicationMenu(Menu.buildFromTemplate([
      { label: 'Tracker', submenu: [
        { label: 'Always on top', type: 'checkbox', checked: !!prefs.onTop, accelerator: 'CmdOrCtrl+T', click: m => win.setAlwaysOnTop(m.checked) },
        { type: 'separator' },
        { label: 'Open my data folder', click: () => shell.openPath(DATA_DIR) },
        { type: 'separator' },
        { role: 'quit', label: 'Quit (stops tracking)' }
      ] },
      { label: 'View', submenu: [
        { role: 'reload' }, { role: 'zoomIn' }, { role: 'zoomOut' }, { role: 'resetZoom' }, { type: 'separator' }, { role: 'togglefullscreen' }
      ] }
    ]));
  }

  // ---------- price check: Ctrl+C on an item in game ----------
  // The game copies the item's text; we only read the clipboard (no keys are sent to the game).
  let popup = null, hideTimer = null, lastClip = null;
  function showPopup(started) {
    const p = screen.getCursorScreenPoint(), wa = screen.getDisplayNearestPoint(p).workArea, W = 380, H = 300;
    const x = Math.min(Math.max(wa.x, p.x + 24), wa.x + wa.width - W), y = Math.min(Math.max(wa.y, p.y - 40), wa.y + wa.height - H);
    if (!popup || popup.isDestroyed()) {
      popup = new BrowserWindow({ width: W, height: H, x, y, frame: false, resizable: false, skipTaskbar: true, focusable: false, alwaysOnTop: true, show: false,
        backgroundColor: '#0e1411', webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true } });
      popup.setAlwaysOnTop(true, 'screen-saver');
    } else popup.setPosition(x, y);
    popup.loadURL(tracker.url + 'popup.html?since=' + started).then(() => popup.showInactive()).catch(() => {});
    clearTimeout(hideTimer);
    hideTimer = setTimeout(() => { if (popup && !popup.isDestroyed()) popup.hide(); }, 15000);
  }
  // Newer Electron returns a promise from readText(); older returns the text. Handle both.
  const readClip = async () => { try { return String(await clipboard.readText() || ''); } catch { return null; } };
  async function watchClipboard() {
    lastClip = await readClip(); // what was there before the app started is not priced
    let busy = false;
    setInterval(async () => {
      if (busy) return; busy = true;
      const t = await readClip(); busy = false;
      if (t === null || t === lastClip) return;
      lastClip = t;
      if (!t || !parseItem(t)) return; // only real item text opens the price box
      const started = Date.now();
      showPopup(started);
      tracker.priceText(t, started).catch(() => {});
    }, 400);
  }

  app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });
  app.whenReady().then(() => { createWindow(); watchClipboard(); });
  app.on('window-all-closed', () => app.quit());
  app.on('before-quit', () => tracker.saveNow());
}
