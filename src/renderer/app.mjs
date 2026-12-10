// The Quest Log page: world map on top, the open quest's chapters and objectives below.
// Turns clicks and right-clicks into changes via the rules in core/quest.mjs.
import * as Q from '../core/quest.mjs';
import { merge, sameData } from '../core/sync.mjs';

const ART = new URL('../../assets/pixel/', import.meta.url).href; // same art whether the page is the desktop app or the web app
const TOUCH = matchMedia('(pointer: coarse)').matches; // phone: press and hold instead of right-click
const WEB = !!window.quest.web; // the web app (phone or browser): no window buttons, settings menu drawn in the page
const $ = sel => document.querySelector(sel);
const app = $('#app');
const now = () => new Date();
const icon = (name, size = 32, cls = '') => `<img class="px ${cls}" src="${ART}${name}.png" width="${size}" height="${size}" alt="">`;
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// shared = the last version the main process confirmed (with its version number, rev).
const state = { data: null, shared: null, open: null, tab: 'quest', collapsed: false, history: [], sync: { state: 'off', text: '' } };

// ---------- data, saving, undo ----------
async function init() {
  const { data, rev } = await window.quest.load();
  state.shared = { data, rev };
  state.data = data || Q.emptyData();
  state.collapsed = (await window.quest.winState()).collapsed;
  state.sync = await window.quest.syncStatus();
  const before = state.data;
  settle(before); // objectives ticked in the sheet while the Quest Log was closed still earn their loot
  render();
  if (!data || state.data !== before) save();
}

// Saves go one at a time. If the Google Sheet sync changed things meanwhile, main merges and
// sends back the combined version, which we adopt (keeping any edit made during the save).
let saving = false, dirty = false;
async function save() {
  if (saving) { dirty = true; return; }
  saving = true;
  const sent = state.data;
  try {
    const reply = await window.quest.save(sent, state.shared.rev);
    state.shared = reply;
    if (!sameData(reply.data, sent)) {
      const before = state.data;
      state.data = state.data === sent ? reply.data : merge(sent, state.data, reply.data, now());
      state.history = []; // undo would otherwise roll back changes that came from the sheet
      settle(before);
      if (state.data !== reply.data) dirty = true;
      render();
    }
  } catch (e) {
    toast('Could not save: ' + e.message, true);
  } finally {
    saving = false;
    if (dirty) { dirty = false; save(); }
  }
}

window.quest.onDataChanged(({ data, rev }) => {
  if (saving || dirty || rev <= state.shared.rev) return; // the save reply will bring this version
  state.shared = { data, rev };
  if (sameData(data, state.data)) return;
  const before = state.data;
  state.data = data;
  state.history = [];
  settle(before);
  if (state.data !== data) save();
  render();
});

window.quest.onSyncStatus(s => {
  state.sync = s;
  const el = $('#sync');
  if (el) { el.textContent = '☁ ' + s.text; el.className = 'sync ' + s.state; }
  const btn = $('[data-act=sync]');
  if (btn) { btn.hidden = s.state !== 'off'; btn.textContent = s.button || 'Set up sheet sync'; }
});

// After any change: hand out loot for newly finished chapters/quests, and cheer level-ups.
function settle(before) {
  const r = Q.reconcile(state.data, now());
  if (r.events.length) {
    state.data = r.data;
    rewards.push(...r.events);
    showRewards();
  }
  if (before && Q.level(state.data) > Q.level(before)) {
    const l = Q.level(state.data);
    setTimeout(() => { sfx('level'); toast(`Level ${l}!${Q.LEVEL_PERKS[l] ? ' Unlocked: ' + Q.LEVEL_PERKS[l] : ''}`); }, r.events.length ? 400 : 0);
  }
}

// Apply a change. undo:false for things that can't be taken back (escalation, items, mute).
function commit(change, { undo = true } = {}) {
  try {
    const before = state.data;
    const next = change(before);
    if (!next || next === before) return false;
    if (undo) {
      state.history.push(before);
      if (state.history.length > 100) state.history.shift();
    }
    state.data = next;
    settle(before);
    save();
    render();
    return true;
  } catch (e) {
    toast(e.message, true);
    return false;
  }
}

// Undo brings back the quests, chapters and objectives; loot, items and escalations stay as they are.
function undo() {
  const prev = state.history.pop();
  if (!prev) return toast('Nothing to undo');
  const restored = structuredClone(prev);
  restored.hero = state.data.hero;
  for (const q of restored.quests) { const cur = Q.getQuest(state.data, q.id); if (cur) q.esc = cur.esc; }
  state.data = restored;
  save();
  render();
  toast('Undone');
}

// ---------- sound (chiptune) ----------
let actx;
function sfx(kind) {
  if (state.data?.hero.muted) return;
  try {
    actx ||= new AudioContext();
    const seq = { obj: [659, 988], undo: [494, 330], chapter: [523, 659, 784, 1047], quest: [392, 523, 659, 784, 1047, 1319], level: [784, 988, 1175, 1568], nope: [196, 147] }[kind];
    const t0 = actx.currentTime;
    seq.forEach((f, i) => {
      const o = actx.createOscillator(), g = actx.createGain(), t = t0 + i * 0.075;
      o.type = kind === 'nope' ? 'triangle' : 'square';
      o.frequency.value = f;
      g.gain.setValueAtTime(0.05, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.14);
      o.connect(g).connect(actx.destination);
      o.start(t); o.stop(t + 0.15);
    });
  } catch { /* no audio device: stay quiet */ }
}

// ---------- effects ----------
function sparkle(x, y) {
  for (let i = 0; i < 14; i++) {
    const s = document.createElement('div'), a = Math.random() * Math.PI * 2, r = 20 + Math.random() * 50;
    s.className = 'spark';
    s.style.left = x + 'px'; s.style.top = y + 'px';
    s.style.background = ['#f0c45a', '#6fcf6b', '#ece2c9', '#8b4fc9'][i % 4];
    s.style.setProperty('--dx', Math.cos(a) * r + 'px'); s.style.setProperty('--dy', Math.sin(a) * r + 'px');
    $('#fx').appendChild(s);
    setTimeout(() => s.remove(), 800);
  }
}
function floatText(x, y, text) {
  const b = document.createElement('div');
  b.className = 'xpfloat'; b.textContent = text; b.style.left = x + 'px'; b.style.top = y + 'px';
  $('#fx').appendChild(b);
  setTimeout(() => b.remove(), 1200);
}
function toast(msg, bad = false) {
  const t = document.createElement('div');
  t.className = 'bevel' + (bad ? ' bad' : '');
  t.textContent = msg;
  $('#toast').appendChild(t);
  setTimeout(() => t.remove(), 3300);
}

// ---------- dialogs (Electron has no window.prompt) ----------
// Resolves with { ok, value (text field), checked (ids of ticked boxes), choice (picked radio) }.
let dialogOpen = false;
function dialog(inner, { ok = 'OK', cancel = 'Cancel', danger = false } = {}) {
  return new Promise(resolve => {
    dialogOpen = true;
    const m = $('#modal');
    m.innerHTML = `<form class="card bevel">${inner}<div class="btns">
      ${cancel ? `<button type="button" data-cancel>${esc(cancel)}</button>` : ''}<button type="submit" class="${danger ? '' : 'gold'}" style="${danger ? 'color:var(--red)' : ''}">${esc(ok)}</button></div></form>`;
    m.hidden = false;
    const form = m.querySelector('form'), inp = form.querySelector('input.field');
    const done = okd => {
      const out = { ok: okd, value: inp?.value ?? null, checked: [...form.querySelectorAll('input[type=checkbox]:checked')].map(x => x.value), choice: form.querySelector('input[type=radio]:checked')?.value ?? null };
      m.hidden = true; m.innerHTML = ''; dialogOpen = false;
      resolve(out);
      showRewards();
    };
    form.onsubmit = e => { e.preventDefault(); done(true); };
    form.querySelector('[data-cancel]')?.addEventListener('click', () => done(false));
    m.onkeydown = e => { if (e.key === 'Escape') { e.stopPropagation(); done(false); } };
    (inp || form.querySelector('[type=submit]')).focus();
    inp?.select();
  });
}
async function ask(title, value = '') {
  const r = await dialog(`<h2>${esc(title)}</h2><input class="field" maxlength="120" value="${esc(value)}">`);
  return r.ok && r.value.trim() ? r.value.trim() : null;
}
async function confirmBox(title, text, ok = 'Delete') {
  return (await dialog(`<h2>${esc(title)}</h2><p>${esc(text)}</p>`, { ok, danger: ok === 'Delete' })).ok;
}

// Reward popups, one after another, never on top of another dialog.
const rewards = [];
async function showRewards() {
  if (dialogOpen || !rewards.length) return;
  const e = rewards.shift();
  const loot = e.items.map(k => `${icon(Q.ITEMS[k].icon, 48)}<div class="rar-${Q.ITEMS[k].rarity}">${esc(Q.ITEMS[k].name)}${Q.ITEMS[k].power ? ` (+${Q.ITEMS[k].power} Power)` : ''}</div>`).join('');
  if (e.kind === 'quest') {
    sfx('quest');
    await dialog(`${icon('i_crown', 48)}<h2>${esc(e.title)}!</h2><p>${esc(e.name)} is liberated and joins the Hall of Legends.<br>+${e.soldiers} soldier${e.soldiers > 1 ? 's' : ''} join your army.</p>${loot}`, { ok: 'Onward', cancel: '' });
  } else {
    sfx('chapter');
    await dialog(`${icon('i_scroll', 48)}<h2>Chapter complete: ${esc(e.title)}</h2>${loot}`, { ok: 'Onward', cancel: '' });
  }
}

// ---------- right-click menus ----------
function openMenu(x, y, items) {
  const m = $('#menu');
  m.innerHTML = items.map((it, i) => it === '-' ? '<hr>'
    : `<button data-i="${i}" class="${it.danger ? 'danger' : ''}" ${it.disabled ? 'disabled' : ''}>${esc(it.label)}</button>`).join('');
  m.hidden = false;
  const r = m.getBoundingClientRect();
  m.style.left = Math.max(4, Math.min(x, innerWidth - r.width - 4)) + 'px';
  m.style.top = Math.max(4, Math.min(y, innerHeight - r.height - 4)) + 'px';
  m.onclick = e => {
    const b = e.target.closest('button[data-i]');
    if (!b) return;
    closeMenu();
    items[+b.dataset.i].run();
  };
}
const closeMenu = () => { $('#menu').hidden = true; };
if (WEB) window.quest.ui = { dialog, toast, confirmBox, esc }; // the web app's settings use the same stone dialogs

// ---------- render ----------
const roman = i => Q.NUMERALS[i] || String(i + 1);

function render() {
  if (!state.data) return;
  // Keep what you're typing and where you've scrolled across re-renders.
  const focus = document.activeElement?.dataset?.key, val = document.activeElement?.value, scroll = $('.scroll')?.scrollTop;
  const d = state.data, list = Q.quests(d);
  if (!Q.getQuest(d, state.open)) state.open = list[0]?.id || null;
  const q = Q.getQuest(d, state.open);

  const title = `<div class="titlebar">${icon('i_book')}<h1>Quest Log</h1>
    <button data-act="undo" title="Undo (Ctrl+Z)" ${state.history.length ? '' : 'disabled'}>↶</button>
    <button data-act="mute" title="Sound ${d.hero.muted ? 'off' : 'on'}">${d.hero.muted ? '♪̸' : '♪'}</button>
    <button data-act="menu" title="${WEB ? 'Settings: Google Sheet' : 'Settings: Google Sheet, start with Windows'}">⚙</button>
    ${WEB ? '' : `<button data-act="collapse" title="${state.collapsed ? 'Expand' : 'Collapse to a strip'}">${state.collapsed ? '▢' : '_'}</button>
    <button data-act="quit" title="Quit (the desktop shortcut opens it again)">×</button>`}</div>`;

  if (state.collapsed) {
    const next = q && Q.nextObjective(d, q);
    app.innerHTML = title + `<div class="strip bevel" data-act="expand" title="Click to expand">
      ${next ? `<div class="box" data-act="obj" data-o="${next.id}" title="Complete it"></div>` : icon('i_scroll')}
      <div><div class="q">${esc(q ? Q.questTitle(d, q) : 'No quest yet')}</div>
      <div class="small">${q ? (next ? 'Next: ' + esc(next.title) : 'All objectives done!') : 'Expand to add one'}</div></div></div>`;
    return;
  }

  app.innerHTML = title + hudView() + `<div class="scroll">
      <div class="mapwrap">${mapView()}</div>
      <div class="tabs">${[['quest', 'Quest'], ['inv', 'Inventory'], ['hall', 'Hall of Legends'], ['rules', 'Rules']].map(([k, l]) =>
        `<button data-tab="${k}" class="${state.tab === k ? 'on' : ''}">${l}</button>`).join('')}</div>
      <div class="panel bevel">${state.tab === 'quest' ? questView(q) : state.tab === 'inv' ? invView() : state.tab === 'hall' ? hallView() : rulesView()}</div>
    </div>
    <div class="foot"><span id="sync" class="sync ${state.sync.state}">☁ ${esc(state.sync.text)}</span>
      <button data-act="sync" ${state.sync.state === 'off' ? '' : 'hidden'}>${esc(state.sync.button || 'Set up sheet sync')}</button></div>`;

  if (scroll != null && $('.scroll')) $('.scroll').scrollTop = scroll;
  if (focus) {
    const el = app.querySelector(`[data-key="${focus}"]`);
    if (el) { el.value = val; el.focus(); }
  }
}

function hudView() {
  const d = state.data, lvl = Q.level(d), xp = Q.xp(d), fire = Q.campfire(d, now()), men = Q.soldiers(d);
  const glow = lvl >= 5 ? 'filter: drop-shadow(0 0 3px #f0a040)' : lvl >= 3 ? 'filter: drop-shadow(0 0 2px #7fc8ff)' : '';
  const fireTip = fire.fire === 'lit' ? `Campfire: ${fire.streak}-day streak${fire.litToday ? ' (lit today)' : ' (finish an objective today to keep it)'}`
    : fire.fire === 'embers' ? `Embers! You missed a day. Drink a health potion today to save your ${fire.streak}-day streak (click)`
    : fire.lost ? `The campfire went out (was ${fire.lost} days). Finish an objective to light a new one, or use a phoenix ember (click)` : 'Campfire: finish an objective today to light it';
  return `<div class="hud bevel">
    ${wizardSprite(1, glow)}
    <div class="who"><div class="ph">Wizard · Level ${lvl}</div><div class="xp">${xp} / ${Q.nextLevelXp(lvl)} XP</div></div>
    <div class="stat ${fire.fire === 'out' ? 'dim' : ''} ${fire.fire === 'embers' ? 'warn' : ''}" data-act="fire" title="${esc(fireTip)}">${icon(fire.fire === 'lit' ? 'i_fire' : 'i_embers')}${fire.streak}</div>
    <div class="stat" title="Power left to spend on escalating quests (${Q.power(d)} from gear, ${d.hero.powerSpent} spent)">${icon('i_sword')}${Q.powerLeft(d)}</div>
    <div class="stat" title="Soldiers in your army (finish quests to recruit)"><img class="px" src="${ART}${men ? 'soldier' : 'soldier_dim'}.png" width="14" height="20" alt="" style="width:21px;height:30px">${men}</div>
  </div>`;
}

// sites.png: one row per setting, one column per stage (0 liberated … 4 darkest), 48x40 map pixels each.
const SITE_ROWS = ['villages', 'towns', 'cities', 'castles', 'farms', 'woods', 'towers', 'blighted lands'];
function siteRow(q) {
  const i = SITE_ROWS.indexOf(q.roll.setting);
  return i >= 0 ? i : SITE_ROWS.indexOf((Q.TYPES[q.roll.type] || Q.TYPES.curse).settings[0]);
}

function mapView() {
  const d = state.data, list = Q.quests(d);
  let s = `<div class="map"><img class="px bg" src="${ART}map.png" width="480" height="224" alt="World map">`;
  // Each quest's place: darker with a higher tier, recovering as objectives finish. Lower ones drawn in front.
  for (const q of [...list].sort((a, b) => a.pos[1] - b.pos[1])) {
    const [x, y] = q.pos, st = Q.siteStage(d, q);
    s += `<div class="site px" style="left:${(x - 24) * 2}px;top:${(y - 27) * 2}px;background-position:${-st * 96}px ${-siteRow(q) * 80}px"></div>`;
  }
  s += `<img class="px mapwiz" src="${ART}wizard_small.png" width="24" height="38" alt="" style="left:188px;top:128px">`;
  const shown = Math.min(Q.soldiers(d), 6);
  if (shown) s += `<div class="army" style="left:${186 - shown * 18}px;top:126px">${Array.from({ length: shown }, () => `<img class="px" src="${ART}soldier.png" alt="">`).join('')}</div>`;
  list.forEach((q, i) => {
    const [x, y] = q.pos, free = Q.questDone(d, q);
    s += `<div class="marker ${free ? 'free' : ''} ${q.id === state.open ? 'open' : ''}" data-quest="${q.id}" style="left:${x * 2}px;top:${Math.max(26, (y - 18) * 2)}px" title="${esc(q.name)}: ${esc(Q.questTitle(d, q))}">
      <div class="flag">${roman(i)}${free ? ' ✓' : ''}</div><div class="pin"></div></div>`;
  });
  return s + `<button class="newq" data-act="newq" title="Start a new quest">+ Quest</button></div>`;
}

// The wizard wears the equipped gear: wizard_sheet.png column = staff*4 + crown, row = robe (30x40 each).
function wizardSprite(scale, glow = '') {
  const eq = state.data.hero.equipped, inv = state.data.hero.inventory;
  const tierOf = slot => Number(inv.find(i => i.id === eq[slot])?.key.slice(-1)) || 0;
  const col = tierOf('staff') * 4 + tierOf('crown'), row = tierOf('robe');
  return `<div class="wizsprite px" style="width:${30 * scale}px;height:${40 * scale}px;background-size:${480 * scale}px ${160 * scale}px;background-position:${-col * 30 * scale}px ${-row * 40 * scale}px;${glow}"></div>`;
}

function questView(q) {
  const d = state.data;
  if (!q) return `<div class="empty"><div class="ph">No quests yet</div><div class="small">A quest is a project. Name your first one:</div>
    <form class="add" data-form="firstq" style="margin-top:8px"><input data-key="firstq" placeholder="e.g. Coffee booth" maxlength="80"><button>+</button></form></div>`;
  const t = Q.tierOf(d, q), n = Q.questObjectives(d, q.id).length, auto = Q.autoTier(n), next = Q.TIERS[t + 1];
  let h = `<div class="qhead"><div class="t" data-ctx="quest">
      <h2>${esc(Q.questTitle(d, q))}</h2>
      <div class="sub">${esc(q.name)} · ${esc(q.roll.setting)}</div>
      <span class="tier t${t}">${Q.TIERS[t]}${q.esc ? ` · escalated ×${q.esc}` : ''}</span> <span class="small">${Q.xpPer(d, q)} XP per objective</span></div>
      <button class="more" data-act="qmenu" title="Rename, move or delete this quest">⋯</button></div>
    <div class="qtools">
      <span class="small">Tier:</span><select data-act="tier" title="Tier comes from the number of objectives, or set it yourself">
        <option value="" ${q.manualTier == null ? 'selected' : ''}>By size: ${Q.TIERS[auto]} (${n} objective${n === 1 ? '' : 's'})</option>
        ${[0, 1, 2].map(i => `<option value="${i}" ${q.manualTier === i ? 'selected' : ''}>${Q.TIERS[i]}</option>`).join('')}</select>
      <button data-act="reroll" title="Roll a new quest type and place">⚄ Reroll</button>
      <button data-act="escalate" ${next ? '' : 'disabled'} title="Spend Power to make this quest harder and more rewarding">${icon('i_sword')} Escalate${next ? ` (${Q.ESC_COST[t + 1]} Power)` : ''}</button>
    </div>`;
  if (Q.questDone(d, q)) h += `<div class="small" style="color:var(--free)">${esc(q.roll.place)} is liberated. Its legend is in the Hall.</div>`;
  Q.chaptersOf(d, q.id).forEach((c, ci) => {
    const seal = Q.sealedBy(d, c), done = Q.chapterDone(d, c);
    h += `<div class="chapter bevel ${seal.length ? 'sealed' : ''} ${done ? 'done' : ''}" data-c="${c.id}">
      <div class="chead" data-ctx="chapter">${seal.length ? icon('i_lock') : done ? icon('i_scroll') : ''}<h3><span class="num">${roman(ci)}.</span> ${esc(c.title)}</h3>
        <button class="mode" data-act="seal" title="Choose which chapters should be finished first">seal…</button>
        <button class="more" data-act="chmenu" title="Rename, move or delete this chapter">⋯</button></div>
      ${seal.length ? `<div class="sealnote">Sealed until: ${seal.map(x => esc(x.title)).join(', ')} (you can still tick these)</div>` : ''}`;
    for (const o of Q.objectivesOf(d, c.id)) {
      const st = Q.objState(d, o);
      h += `<div class="obj ${st === 'done' ? 'done' : st !== 'open' ? 'locked' : ''}" data-o="${o.id}" data-ctx="obj">
        <div class="box" data-act="obj" data-o="${o.id}"></div>
        <div class="txt" data-act="obj" data-o="${o.id}">${esc(o.title)}</div>
        ${st === 'order' ? `<span title="In order: the objective above comes first (only a hint)">${icon('i_lock', 16, 'lock')}</span>` : ''}
        <button class="mode" data-act="mode" data-o="${o.id}" title="In order: waits for the objective above (a hint). Any time: always open.">${o.inOrder ? 'in order' : 'any time'}</button>
      </div>`;
    }
    h += `<form class="add" data-form="obj" data-c="${c.id}"><input data-key="add-${c.id}" placeholder="Add objective…" maxlength="120"><button title="Add">+</button></form></div>`;
  });
  h += `<form class="add" data-form="chapter"><input data-key="addch-${q.id}" placeholder="Add chapter…" maxlength="80"><button title="Add">+</button></form>
    <div class="small" style="margin-top:6px">${TOUCH ? 'Press and hold' : 'Right-click'} an objective, chapter or flag for more (rename, move, delete).</div>`;
  return h;
}

function invView() {
  const d = state.data, h = d.hero;
  const slots = ['staff', 'robe', 'crown'].map(slot => {
    const it = h.inventory.find(x => x.id === h.equipped[slot]);
    return `<div class="slot bevel" title="${slot}${it ? ': ' + esc(Q.ITEMS[it.key].name) : ''}">${it ? icon(Q.ITEMS[it.key].icon) : ''}<span class="lab">${slot}</span></div>`;
  }).join('');
  const items = h.inventory.map(it => {
    const def = Q.ITEMS[it.key], on = Object.values(h.equipped).includes(it.id);
    if (!def) return '';
    return `<div class="item bevel ${on ? 'on' : ''}" title="${esc(def.text || `+${def.power} Power when equipped`)}">${icon(def.icon)}
      <div class="nm rar-${def.rarity}">${esc(def.name)}${def.power ? `<br><span class="small">+${def.power} Power</span>` : ''}</div>
      <button data-act="use" data-i="${it.id}">${def.slot ? (on ? 'Unequip' : 'Equip') : 'Use'}</button></div>`;
  }).join('');
  return `<div class="tent">${wizardSprite(3)}
      <div><div class="ph" style="color:var(--gold)">Your tent</div>
      <div class="small">Equipped gear gives Power: ${Q.power(d)} in all, ${h.powerSpent} spent, ${Q.powerLeft(d)} left.<br>Spend Power on a quest's Escalate button. Your wizard wears what you equip.</div>
      <div class="slots" style="margin-top:8px">${slots}</div></div></div>
    <div class="items">${items || '<div class="small">Empty. Finish chapters for loot.</div>'}</div>`;
}

function hallView() {
  const ls = Q.legends(state.data);
  if (!ls.length) return `<div class="small">No legends yet. Finished quests are honored here.</div>`;
  return [...ls].reverse().map(l => `<div class="chapter bevel"><div class="chead">${icon('i_crown')}<h3>${esc(l.title)}</h3></div>
    <div class="small">${esc(l.name)} · ${esc(l.tier)} · +${l.soldiers} soldier${l.soldiers > 1 ? 's' : ''} · ${new Date(l.at).toLocaleDateString()}</div></div>`).join('');
}

function rulesView() {
  const row = (a, b) => `<tr><td>${a}</td><td>${b}</td></tr>`;
  return `<table class="rules">
    ${row('Tiers', 'Skirmish up to 8 objectives · Campaign 9-14 · Epic 15+ · Mythic only by escalating. You can set the tier by hand.')}
    ${row('XP', `Per objective: ${Q.XP_PER_OBJ.map((x, i) => `${Q.TIERS[i]} ${x}`).join(' · ')}; +50% per escalation. Level 2 at 100 XP, 3 at 300, 4 at 600, 5 at 1000.`)}
    ${row('Level perks', Object.entries(Q.LEVEL_PERKS).map(([l, p]) => `L${l}: ${p}`).join(' · '))}
    ${row('Chapter loot', 'One item per finished chapter: health potion 40%, phoenix ember 10%, common gear 50% (+1 Power).')}
    ${row('Quest loot', 'Rare gear (+3 Power); legendary (+6) from Epic up; +1 chapter roll per escalation.')}
    ${row('Army', 'Finished quest: Skirmish 1 soldier, Campaign 2, Epic 2; +1 per escalation.')}
    ${row('Escalate', `Costs Power: to Campaign ${Q.ESC_COST[1]}, Epic ${Q.ESC_COST[2]}, Mythic ${Q.ESC_COST[3]}. Permanent. No new objectives.`)}
    ${row('Campfire', 'Lit by at least one objective a day. Miss a day: embers. Drink a health potion the next day to save it, or it goes out. A phoenix ember relights it at half.')}
    ${row('Locks', 'Only hints: in-order objectives and sealed chapters are dimmed until what comes first is done, but you can always tick them.')}
    ${row('Undo', 'Ctrl+Z undoes edits and ticks. Loot, items and escalations stay.')}
  </table>`;
}

// ---------- actions ----------
function toggleObjective(id, ev) {
  const o = Q.getObjective(state.data, id);
  if (!o) return;
  if (o.status === 'done') { commit(d => Q.uncompleteObjective(d, id, now())); sfx('undo'); return; }
  const q = Q.questOfObjective(state.data, o), gain = q ? Q.xpPer(state.data, q) : 0;
  commit(d => Q.completeObjective(d, id, now()));
  sfx('obj');
  if (ev) {
    floatText(ev.clientX, ev.clientY, `+${gain} XP`);
    if (Q.level(state.data) >= 2) sparkle(ev.clientX, ev.clientY); // the Spark spell perk
  }
}

async function newQuest() {
  const name = await ask('New quest (a project):');
  if (!name) return;
  if (commit(d => Q.addQuest(d, name, now()))) {
    const q = Q.quests(state.data).at(-1);
    state.open = q.id; state.tab = 'quest';
    render();
    toast(`${Q.questTitle(state.data, q)}: add chapters below.`);
  }
}

async function escalate(q) {
  const d = state.data, t = Q.tierOf(d, q);
  if (t >= 3) return toast('Already Mythic.');
  const cost = Q.ESC_COST[t + 1];
  if (Q.powerLeft(d) < cost) { sfx('nope'); return toast(`Escalating to ${Q.TIERS[t + 1]} costs ${cost} Power. You have ${Q.powerLeft(d)}. Equip better gear.`, true); }
  const type = Q.TYPES[q.roll.type] || Q.TYPES.curse;
  const ok = (await dialog(`${icon('i_sword', 48)}<h2>Escalate to ${Q.TIERS[t + 1]}?</h2>
    <p>Spends ${cost} Power. ${esc(q.roll.place)} gets worse: the ${esc(type.names[t])} becomes a <b>${esc(type.names[t + 1])}</b>.</p>
    <p>No new objectives. More XP per objective, better loot and +1 soldier when finished.</p><p><b>This can't be undone.</b></p>`, { ok: 'Escalate' })).ok;
  if (!ok) return;
  const r = Q.escalate(state.data, q.id, now());
  if (!r.ok) return toast(r.message, true);
  commit(() => r.data, { undo: false });
  sfx('level');
  toast(r.message);
}

async function sealPicker(c) {
  const d = state.data, others = Q.chaptersOf(d, c.quest).filter(x => x.id !== c.id);
  if (!others.length) return toast('Add another chapter first.');
  const r = await dialog(`<h2>Seal "${esc(c.title)}" until…</h2><p class="small">Which chapters should be finished first? (Only a hint.)</p>
    ${others.map(o => `<label class="line"><input type="checkbox" value="${o.id}" ${c.sealedBy.includes(o.id) ? 'checked' : ''}> ${esc(o.title)}</label>`).join('')}`, { ok: 'Save' });
  if (r.ok) commit(x => Q.setSeals(x, c.id, r.checked, now()));
}

function useItem(id) {
  const r = Q.useItem(state.data, id, now());
  if (!r.ok) { sfx('nope'); return toast(r.message, true); }
  commit(() => r.data, { undo: false });
  sfx(r.message.includes('equip') ? 'obj' : 'chapter');
  toast(r.message);
}

function campfireClick() {
  const d = state.data, fire = Q.campfire(d, now());
  const find = key => d.hero.inventory.find(i => i.key === key);
  if (fire.fire === 'embers') return find('potion') ? useItem(find('potion').id) : toast('No health potion. Finish chapters to find one; finishing an objective today starts a new fire.', true);
  if (fire.fire === 'out' && fire.lost && find('ember')) return useItem(find('ember').id);
  toast(fire.fire === 'lit' ? `${fire.streak}-day streak. Keep finishing at least one objective a day.` : 'Finish an objective today to light the campfire.');
}

function objectiveMenu(x, y, id) {
  const d = state.data, o = Q.getObjective(d, id), c = Q.getChapter(d, o.chapter);
  openMenu(x, y, [
    { label: o.status === 'done' ? 'Undo completion' : 'Mark complete', run: () => toggleObjective(id) },
    { label: 'Rename…', run: async () => { const t = await ask('Rename objective:', o.title); if (t) commit(z => Q.renameObjective(z, id, t, now())); } },
    { label: o.inOrder ? 'Make it "any time"' : 'Make it "in order"', run: () => commit(z => Q.toggleMode(z, id, now())) },
    '-',
    { label: 'Move up', run: () => commit(z => Q.moveObjective(z, id, -1, now())) },
    { label: 'Move down', run: () => commit(z => Q.moveObjective(z, id, 1, now())) },
    { label: 'Move to another chapter…', run: () => moveToChapter(o, c) },
    '-',
    { label: 'Delete objective', danger: true, run: () => { commit(z => Q.deleteObjective(z, id)); toast('Deleted. Ctrl+Z brings it back.'); } },
  ]);
}

async function moveToChapter(o, c) {
  const d = state.data, opts = Q.quests(d).flatMap(q => Q.chaptersOf(d, q.id).filter(x => x.id !== c.id).map(x => ({ q, x })));
  if (!opts.length) return toast('There is no other chapter.');
  const r = await dialog(`<h2>Move "${esc(o.title)}" to…</h2>
    ${opts.map(({ q, x }, i) => `<label class="line"><input type="radio" name="ch" value="${x.id}" ${i === 0 ? 'checked' : ''}> ${esc(x.title)} <span class="small">(${esc(q.name)})</span></label>`).join('')}`, { ok: 'Move' });
  if (r.ok && r.choice) commit(z => Q.moveObjectiveTo(z, o.id, r.choice, now()));
}

function chapterMenu(x, y, cid) {
  const c = Q.getChapter(state.data, cid);
  openMenu(x, y, [
    { label: 'Rename…', run: async () => { const t = await ask('Rename chapter:', c.title); if (t) commit(z => Q.renameChapter(z, cid, t, now())); } },
    { label: 'Seal until…', run: () => sealPicker(c) },
    '-',
    { label: 'Move up', run: () => commit(z => Q.moveChapter(z, cid, -1, now())) },
    { label: 'Move down', run: () => commit(z => Q.moveChapter(z, cid, 1, now())) },
    '-',
    { label: 'Delete chapter', danger: true, run: async () => {
      const n = Q.objectivesOf(state.data, cid).length;
      if (await confirmBox(`Delete "${c.title}"?`, `Its ${n} objective${n === 1 ? '' : 's'} go too. Ctrl+Z brings them back.`)) commit(z => Q.deleteChapter(z, cid));
    } },
  ]);
}

function questMenu(x, y, qid) {
  const q = Q.getQuest(state.data, qid);
  openMenu(x, y, [
    { label: 'Rename quest…', run: async () => { const t = await ask('Rename quest:', q.name); if (t) commit(z => Q.renameQuest(z, qid, t, now())); } },
    { label: 'Reroll its story', run: () => commit(z => Q.reroll(z, qid, now())) },
    '-',
    { label: 'Move earlier (map numeral)', run: () => commit(z => Q.moveQuest(z, qid, -1, now())) },
    { label: 'Move later', run: () => commit(z => Q.moveQuest(z, qid, 1, now())) },
    '-',
    { label: 'Delete quest', danger: true, run: async () => {
      const n = Q.questObjectives(state.data, qid).length;
      if (await confirmBox(`Delete "${q.name}"?`, `All its chapters and ${n} objective${n === 1 ? '' : 's'} go too. Ctrl+Z brings them back.`)) commit(z => Q.deleteQuest(z, qid));
    } },
  ]);
}

// ---------- input ----------
app.addEventListener('click', e => {
  const tab = e.target.closest('[data-tab]');
  if (tab) { state.tab = tab.dataset.tab; return render(); }
  const mk = e.target.closest('[data-quest]');
  if (mk) { state.open = mk.dataset.quest; state.tab = 'quest'; sfx('obj'); return render(); }
  const el = e.target.closest('[data-act]');
  if (!el) return;
  const act = el.dataset.act, q = Q.getQuest(state.data, state.open);
  const cid = el.closest('[data-c]')?.dataset.c;
  switch (act) {
    case 'undo': return undo();
    case 'mute': return commit(d => ({ ...d, hero: { ...d.hero, muted: !d.hero.muted } }), { undo: false });
    case 'menu': { const r = el.getBoundingClientRect(); return WEB ? openMenu(r.left, r.bottom, window.quest.menuItems()) : window.quest.openMenu(r.left, r.bottom); }
    case 'collapse': case 'expand':
      return window.quest.collapse(!state.collapsed).then(c => { state.collapsed = c; render(); });
    case 'quit': return window.quest.quit();
    case 'sync': return window.quest.setupSync();
    case 'newq': return newQuest();
    case 'fire': return campfireClick();
    case 'obj': e.stopPropagation(); return toggleObjective(el.dataset.o, e);
    case 'mode': return commit(d => Q.toggleMode(d, el.dataset.o, now()));
    case 'seal': return sealPicker(Q.getChapter(state.data, cid));
    case 'reroll': return commit(d => Q.reroll(d, q.id, now()));
    case 'escalate': return escalate(q);
    case 'use': return useItem(el.dataset.i);
    case 'qmenu': { const r = el.getBoundingClientRect(); return questMenu(r.left, r.bottom, q.id); }
    case 'chmenu': { const r = el.getBoundingClientRect(); return chapterMenu(r.left, r.bottom, cid); }
  }
});

app.addEventListener('contextmenu', e => {
  const o = e.target.closest('[data-ctx=obj]'), ch = e.target.closest('[data-ctx=chapter]');
  const mk = e.target.closest('[data-quest]'), qh = e.target.closest('[data-ctx=quest]');
  if (!o && !ch && !mk && !qh) return;
  e.preventDefault();
  if (o) objectiveMenu(e.clientX, e.clientY, o.dataset.o);
  else if (ch) chapterMenu(e.clientX, e.clientY, ch.closest('[data-c]').dataset.c);
  else questMenu(e.clientX, e.clientY, mk ? mk.dataset.quest : state.open);
});

app.addEventListener('change', e => {
  if (e.target.dataset.act !== 'tier') return;
  const q = Q.getQuest(state.data, state.open), v = e.target.value;
  commit(d => Q.setManualTier(d, q.id, v === '' ? null : +v, now()));
});

app.addEventListener('submit', e => {
  e.preventDefault();
  const f = e.target, input = f.querySelector('input'), val = input.value.trim();
  if (!val) return;
  const q = Q.getQuest(state.data, state.open);
  input.value = '';
  if (f.dataset.form === 'firstq') {
    if (commit(d => Q.addQuest(d, val, now()))) { state.open = Q.quests(state.data).at(-1).id; render(); }
  } else if (f.dataset.form === 'chapter') {
    commit(d => Q.addChapter(d, q.id, val, now()));
  } else {
    const before = Q.tierOf(state.data, q);
    commit(d => Q.addObjective(d, f.dataset.c, val, now()));
    const after = Q.tierOf(state.data, Q.getQuest(state.data, q.id));
    if (after > before) toast(`The quest grew: ${q.roll.place} is now ${Q.TIERS[after]}: ${Q.enemyName(state.data, Q.getQuest(state.data, q.id))}.`);
  }
  app.querySelector(`[data-key="${input.dataset.key}"]`)?.focus(); // keep typing the next one
});

addEventListener('mousedown', e => { if (!e.target.closest('#menu')) closeMenu(); });
addEventListener('blur', closeMenu);
addEventListener('keydown', e => {
  if (dialogOpen) return;
  if (e.key === 'Escape') return closeMenu();
  const typing = e.target.matches?.('input, textarea, select');
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && !typing) { e.preventDefault(); undo(); }
});
// Keep the campfire and "today" fresh if the Quest Log stays open past midnight.
setInterval(() => { if (!dialogOpen && $('#menu').hidden && !document.activeElement?.matches?.('input')) render(); }, 60_000);

init();
