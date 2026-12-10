// The web app's stand-in for the desktop bridge (preload.js): gives the page the same `window.quest`,
// but keeps the data in this browser (localStorage) and syncs with the Google Sheet straight from the page.
// Google sign-in uses Google Identity Services: it hands out a token that lasts an hour, so after that
// the next tap reconnects (Google remembers the permission, so it's one quick popup at most).
import * as Q from '../core/quest.mjs';
import * as S from '../core/sync.mjs';
import * as G from '../core/sheets.mjs';

const KEY = { data: 'questlog:data', base: 'questlog:base', settings: 'questlog:settings' };
const SCOPE = 'https://www.googleapis.com/auth/drive.file';
const read = (k, fallback) => { try { return JSON.parse(localStorage.getItem(k)) ?? fallback; } catch { return fallback; } };
const write = (k, v) => v === undefined ? localStorage.removeItem(k) : localStorage.setItem(k, JSON.stringify(v));
const settings = () => read(KEY.settings, {});
const updateSettings = patch => write(KEY.settings, { ...settings(), ...patch });
const validData = d => d && ['quests', 'chapters', 'objectives'].every(k => Array.isArray(d[k])) && d.hero && typeof d.hero === 'object';

// ---------- the one copy of the data (same rev scheme as the desktop main process) ----------
const store = { data: read(KEY.data, null), rev: 0, snapshots: new Map() };
if (!validData(store.data)) store.data = Q.emptyData();
const listeners = { data: [], status: [] };
function remember() {
  store.snapshots.set(store.rev, store.data);
  for (const k of store.snapshots.keys()) if (k < store.rev - 50) store.snapshots.delete(k);
}
function setData(data) {
  store.data = data;
  store.rev++;
  remember();
  write(KEY.data, data);
}
remember();
navigator.storage?.persist?.(); // ask the browser not to clear the Quest Log when space runs low

// ---------- Google ----------
const config = await fetch(new URL('../../web-config.json', import.meta.url)).then(r => r.ok ? r.json() : {}).catch(() => ({}));
const clientId = config.googleClientId || '';
let access = null; // { token, expires }
let tokenClient = null, pending = null;

function loadGis() {
  if (window.google?.accounts?.oauth2) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = 'https://accounts.google.com/gsi/client';
    s.onload = resolve;
    s.onerror = () => reject(new Error('Could not reach Google (offline?)'));
    document.head.appendChild(s);
  });
}
// Must run inside a tap/click, or the browser blocks Google's popup.
async function requestToken(prompt) {
  await loadGis();
  tokenClient ||= google.accounts.oauth2.initTokenClient({
    client_id: clientId, scope: SCOPE,
    callback: r => {
      const p = pending; pending = null;
      if (r.error || !google.accounts.oauth2.hasGrantedAllScopes(r, SCOPE)) return p?.reject(new Error(r.error_description || r.error || 'Google access was not granted.'));
      access = { token: r.access_token, expires: Date.now() + (r.expires_in - 60) * 1000 };
      p?.resolve();
    },
    error_callback: e => { const p = pending; pending = null; p?.reject(new Error(e.type === 'popup_closed' ? 'Sign-in window was closed.' : 'Google sign-in failed: ' + e.type)); },
  });
  return new Promise((resolve, reject) => {
    pending = { resolve, reject };
    tokenClient.requestAccessToken({ prompt });
  });
}
const hasToken = () => access && Date.now() < access.expires;

async function api(method, url, body) {
  if (!hasToken()) { const e = new Error('Not connected to Google.'); e.authFailed = true; throw e; }
  const res = await fetch(url, {
    method,
    headers: { Authorization: `Bearer ${access.token}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const json = await res.json().catch(() => ({}));
  if (res.status === 401) { access = null; const e = new Error('Google sign-in expired.'); e.authFailed = true; throw e; }
  if (!res.ok) { const e = new Error(`Google error ${res.status}: ${json.error?.message || res.statusText}`); e.status = res.status; throw e; }
  return json;
}

// ---------- sync ----------
let status = { state: 'off', text: 'Sheet sync not set up' };
let syncing = false, syncTimer = null;
const connected = () => !!settings().spreadsheetId && settings().connected;
function setStatus(state, text, button) {
  status = { state, text, button };
  listeners.status.forEach(cb => cb(status));
}
function scheduleSync(ms) { clearTimeout(syncTimer); syncTimer = setTimeout(syncOnce, ms); }
const needTap = () => setStatus('off', 'Tap Reconnect to sync with your sheet', 'Reconnect');

async function syncOnce() {
  clearTimeout(syncTimer);
  if (syncing) return scheduleSync(3000);
  if (!connected()) return clientId ? setStatus('off', 'Sheet sync not set up') : setStatus('local', 'Saved in this browser');
  if (!hasToken()) return needTap();
  if (!navigator.onLine) { setStatus('offline', 'Offline · saved here, will retry'); return scheduleSync(60_000); }
  syncing = true;
  let next = 60_000;
  try {
    const startRev = store.rev, local = store.data, id = settings().spreadsheetId;
    const raw = await G.readAll(api, id, S.SHEET_TABS);
    const step = S.syncStep(read(KEY.base, null), local, raw, new Date());
    if (step.write) await G.writeAll(api, id, step.rows, S.SHEET_TABS);
    write(KEY.base, step.base);
    // If you edited something while we were talking to Google, keep that edit on top of what came in.
    const result = store.rev === startRev ? step.merged : S.merge(local, store.data, step.merged, new Date());
    if (store.rev !== startRev) next = 2000;
    if (!S.sameData(result, store.data)) {
      setData(result);
      listeners.data.forEach(cb => cb({ data: store.data, rev: store.rev }));
    }
    setStatus('ok', 'Sheet synced ' + new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }));
  } catch (e) {
    console.error('sync failed:', e);
    if (e.authFailed) { needTap(); next = 0; }
    else if (e.status === 403 || e.status === 404) { setStatus('error', "Can't open the sheet (⚙ menu)"); next = 5 * 60_000; }
    else setStatus('offline', 'Offline · saved here, will retry');
  } finally {
    syncing = false;
    if (next) scheduleSync(next);
  }
}

// Sign in (or reconnect) and find the Quest Log sheet: the one your laptop made, or a new one.
async function setupSync() {
  const ui = window.quest.ui;
  if (!clientId) return ui.dialog(`<h2>Google Sheet sync</h2><p>This copy of the Quest Log has no Google sign-in set up, so your quests are saved in this browser only.</p>`, { cancel: '' });
  try {
    setStatus('busy', 'Finish sign-in in the Google window…');
    await requestToken(settings().connected ? '' : 'consent');
    if (!settings().spreadsheetId) {
      setStatus('busy', 'Looking for your Quest Log sheet…');
      const found = await G.findSpreadsheet(api, S.SHEET_TITLE).catch(e => { console.error('find sheet failed:', e); return null; });
      const sheet = found || await pickOrCreate();
      if (!sheet) { setStatus('off', 'Sheet sync not set up'); return; }
      write(KEY.base, undefined); // first sync with this sheet: merge everything, delete nothing
      updateSettings({ spreadsheetId: sheet.id, spreadsheetUrl: sheet.url, connected: true });
      await syncOnce();
      if (status.state !== 'ok') throw new Error('Connected, but the first sync failed: ' + status.text);
      ui.toast('Sheet sync is on.');
    } else {
      updateSettings({ connected: true });
      await syncOnce();
    }
  } catch (e) {
    ui.toast(e.message, true);
    syncOnce();
  }
}

// No Quest Log sheet found for this Google account: make one, or use the one the laptop syncs with (by its link).
async function pickOrCreate() {
  const ui = window.quest.ui;
  const r = await ui.dialog(`<h2>No Quest Log sheet found</h2>
    <p>If the desktop Quest Log already syncs with a sheet, paste its link here (⚙ → Open Google Sheet on the laptop, then copy the address). Leave it empty to make a new sheet.</p>
    <input class="field" placeholder="https://docs.google.com/spreadsheets/d/…">`, { ok: 'Continue' });
  if (!r.ok) return null;
  const link = r.value.trim();
  if (!link) return G.createSpreadsheet(api, S.SHEET_TITLE, S.SHEET_README, S.SHEET_TABS);
  const id = link.match(/\/d\/([\w-]{20,})/)?.[1] || (/^[\w-]{20,}$/.test(link) ? link : null);
  if (!id) throw new Error("That doesn't look like a Google Sheet link.");
  try { await G.readAll(api, id, S.SHEET_TABS); } catch (e) {
    throw new Error(e.status === 403 || e.status === 404 ? "The Quest Log can't open that sheet with this Google account." : e.message);
  }
  return { id, url: `https://docs.google.com/spreadsheets/d/${id}/edit` };
}

async function disconnect() {
  if (!(await window.quest.ui.confirmBox('Stop syncing with the Google Sheet?', 'Your quests stay in this browser and in the sheet. You can connect again later.', 'Disconnect'))) return;
  if (access) google.accounts.oauth2.revoke(access.token, () => {});
  access = null;
  updateSettings({ connected: false });
  syncOnce();
}

// After the hour-long token runs out, the next tap anywhere reconnects quietly (a tap lets the popup through).
let lastTry = 0;
addEventListener('pointerdown', e => {
  if (!connected() || hasToken() || pending || Date.now() - lastTry < 60_000 || e.target.closest?.('[data-act=sync]')) return;
  lastTry = Date.now();
  requestToken('').then(syncOnce, () => needTap());
}, true);
addEventListener('online', () => connected() && scheduleSync(500));
document.addEventListener('visibilitychange', () => { if (!document.hidden && hasToken()) scheduleSync(500); });

// ---------- "add to home screen" ----------
let installPrompt = null;
addEventListener('beforeinstallprompt', e => { e.preventDefault(); installPrompt = e; });
if ('serviceWorker' in navigator && location.protocol !== 'file:') navigator.serviceWorker.register(new URL('../../sw.js', import.meta.url)).catch(() => {});

// Phones are narrower than the 480px map: scale the map to fit.
function fitMap() { document.documentElement.style.setProperty('--mapzoom', Math.min(1, (innerWidth - 16) / 484).toFixed(3)); }
fitMap();
addEventListener('resize', fitMap);

function exportBackup() {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([JSON.stringify(store.data, null, 2)], { type: 'application/json' }));
  a.download = `quest-log-backup-${new Date().toISOString().slice(0, 10)}.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

window.quest = {
  web: true,
  load: async () => ({ data: store.data, rev: store.rev }),
  save: async (data, fromRev) => {
    if (!validData(data)) throw new Error('Refusing to save malformed data');
    const merged = fromRev === store.rev ? data : S.merge(store.snapshots.get(fromRev) || store.data, data, store.data, new Date());
    setData(merged);
    if (connected() && hasToken()) scheduleSync(4000);
    return { data: store.data, rev: store.rev };
  },
  onDataChanged: cb => listeners.data.push(cb),
  syncStatus: async () => status,
  onSyncStatus: cb => listeners.status.push(cb),
  setupSync,
  syncNow: () => syncOnce(),
  winState: async () => ({ collapsed: false }),
  collapse: async () => false,
  minimize() {}, quit() {},
  menuItems: () => [
    ...(connected()
      ? [{ label: hasToken() ? 'Sync with Google Sheet now' : 'Reconnect to Google', run: () => hasToken() ? syncOnce() : setupSync() },
         { label: 'Open Google Sheet', disabled: !settings().spreadsheetUrl, run: () => open(settings().spreadsheetUrl, '_blank', 'noopener') },
         { label: 'Disconnect Google Sheet', run: disconnect }]
      : [{ label: clientId ? 'Set up Google Sheet sync…' : 'About saving', run: setupSync }]),
    '-',
    ...(installPrompt ? [{ label: 'Install on this device', run: () => { installPrompt.prompt(); installPrompt = null; } }] : []),
    { label: 'Download a backup', run: exportBackup },
    { label: 'Reload', run: () => location.reload() },
  ],
};

setTimeout(syncOnce, 300);
