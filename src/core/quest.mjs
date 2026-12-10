// Quest Log rules. Pure functions: every change returns a new data object (so undo is just "keep the old one").
//
// Data shape (version 2). Flat lists, so the Google Sheet can merge them row by row:
//   quests:     { id, name, order, roll: {type, place, setting}, pos: [x, y], manualTier: null|0|1|2, esc, modifiedAt }
//   chapters:   { id, quest, title, order, sealedBy: [chapter ids], modifiedAt }
//   objectives: { id, chapter, title, order, inOrder, status: 'todo'|'done', completedAt, modifiedAt }
//   hero:       loot and item use. Only on this laptop (not in the sheet):
//               { inventory: [{id, key}], equipped: {staff, robe, crown}, powerSpent,
//                 rewarded: { chapters: [ids], quests: [{quest, name, title, tier, soldiers, at}] },
//                 potionDays: ['YYYY-MM-DD'], emberDays: ['YYYY-MM-DD'], muted }
// XP, level, soldiers and the campfire are worked out from the above, so a tick made in the sheet counts too.

// ---------- numbers (shown to the user on the Rules tab) ----------
export const TIERS = ['Skirmish', 'Campaign', 'Epic', 'Mythic'];
export const XP_PER_OBJ = [10, 15, 20, 30];   // by tier
export const ESC_XP_BONUS = 0.5;               // +50% XP per escalation level
export const ESC_COST = [0, 2, 4, 8];          // Power to escalate INTO Campaign / Epic / Mythic
export const SOLDIERS = [1, 2, 2, 2];          // per finished quest, + 1 per escalation level
export const LEVEL_PERKS = { 2: 'Spark spell (sparkles on checkoff)', 3: 'Glowing staff', 5: 'Ember aura', 8: 'Archmage robes' };
export const NUMERALS = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X', 'XI', 'XII', 'XIII', 'XIV', 'XV', 'XVI'];

export const ITEMS = {
  potion: { name: 'Health potion', icon: 'i_potion', rarity: 'common', text: 'Saves a dying campfire: drink it the day after a missed day.' },
  ember:  { name: 'Phoenix ember', icon: 'i_ember', rarity: 'rare', text: 'Relights a campfire that went out, at half its streak.' },
  staff1: { name: 'Apprentice staff', icon: 'i_staff', slot: 'staff', power: 1, rarity: 'common' },
  robe1:  { name: "Traveler's robe", icon: 'i_robe', slot: 'robe', power: 1, rarity: 'common' },
  crown1: { name: 'Copper circlet', icon: 'i_crown', slot: 'crown', power: 1, rarity: 'common' },
  staff2: { name: 'Staff of embers', icon: 'i_staff', slot: 'staff', power: 3, rarity: 'rare' },
  robe2:  { name: 'Battlemage robe', icon: 'i_robe', slot: 'robe', power: 3, rarity: 'rare' },
  crown2: { name: 'Silver crown', icon: 'i_crown', slot: 'crown', power: 3, rarity: 'rare' },
  staff3: { name: 'Staff of the Archmage', icon: 'i_staff', slot: 'staff', power: 6, rarity: 'legendary' },
  robe3:  { name: 'Robe of Stars', icon: 'i_robe', slot: 'robe', power: 6, rarity: 'legendary' },
  crown3: { name: 'Crown of the Lich-Slayer', icon: 'i_crown', slot: 'crown', power: 6, rarity: 'legendary' },
};
export const CHAPTER_DROPS = [['potion', 40], ['ember', 10], ['staff1', 17], ['robe1', 17], ['crown1', 16]];
const RARE = ['staff2', 'robe2', 'crown2'], LEGENDARY = ['staff3', 'robe3', 'crown3'];

// Quest types: a name per tier, so a quest that grows "gets worse" but keeps its place and story.
export const TYPES = {
  bandits: { tiers: [0, 1], names: ['Bandit camp', 'Bandit fortress', "Warlord's keep", 'Dread citadel'], verb: 'Burn the', settings: ['farms', 'woods'] },
  curse:   { tiers: [0, 1, 2], names: ['Hex', 'Curse', 'Blight', 'Eternal curse'], verb: 'Lift the', settings: ['villages', 'blighted lands', 'farms'] },
  town:    { tiers: [1], names: ['Occupied village', 'Occupied town', 'Besieged city', 'Fallen capital'], verb: 'Free the', settings: ['towns', 'villages'] },
  wizard:  { tiers: [1, 2], names: ['Hedge witch', 'Evil wizard', 'Archmage of shadow', 'Lich'], verb: 'Defeat the', settings: ['towers', 'blighted lands'] },
  city:    { tiers: [2], names: ['Outpost', 'Walled town', 'Fortress city', 'Black citadel'], verb: 'Conquer the', settings: ['cities'] },
  king:    { tiers: [2], names: ['Petty lord', 'Evil baron', 'Evil king', 'Undying king'], verb: 'Oust the', settings: ['castles'] },
};
export const PLACES = ['Ashford', 'Mirefen', 'Grimhollow', 'Thornwick', 'Blackmere', 'Duskvale', 'Ravenhold', 'Hollowmarket',
  'Cinderfall', 'Wolfsbane Reach', 'Saltmarsh', 'Gallowmere', 'Thornspire', 'Oakhaven', 'Briarwatch', 'Emberfield'];
// Spots on the 240x112 map (map pixels) where a quest's place stands. Keep in step with SPOTS in assets/pixel/gen.py
// (the map keeps trees and roads clear of them).
export const MAP_SPOTS = [[35, 56], [188, 30], [176, 74], [66, 26], [92, 96], [222, 98], [150, 50], [16, 98], [150, 98], [214, 56], [56, 96], [20, 22]];

// ---------- small helpers ----------
export function makeId(prefix) {
  const bytes = globalThis.crypto.getRandomValues(new Uint8Array(5));
  return prefix + '_' + [...bytes].map(b => b.toString(16).padStart(2, '0')).join('');
}
const iso = now => now.toISOString();
const byOrder = (a, b) => a.order - b.order || String(a.id).localeCompare(String(b.id));
const pickFrom = (arr, rng) => arr[Math.min(arr.length - 1, Math.floor(rng() * arr.length))];
function pickWeighted(table, rng) {
  let r = rng() * table.reduce((a, [, w]) => a + w, 0);
  for (const [k, w] of table) if ((r -= w) < 0) return k;
  return table[0][0];
}
const nextOrder = list => Math.max(-1, ...list.map(x => x.order)) + 1;

export function emptyHero() {
  return { inventory: [], equipped: {}, powerSpent: 0, rewarded: { chapters: [], quests: [] }, potionDays: [], emberDays: [], muted: false };
}
export function emptyData() {
  return { version: 2, quests: [], chapters: [], objectives: [], hero: emptyHero() };
}

// ---------- reading ----------
export const getQuest = (d, id) => d.quests.find(q => q.id === id);
export const getChapter = (d, id) => d.chapters.find(c => c.id === id);
export const getObjective = (d, id) => d.objectives.find(o => o.id === id);
export const quests = d => [...d.quests].sort(byOrder);
export const chaptersOf = (d, qid) => d.chapters.filter(c => c.quest === qid).sort(byOrder);
export const objectivesOf = (d, cid) => d.objectives.filter(o => o.chapter === cid).sort(byOrder);
export const questObjectives = (d, qid) => chaptersOf(d, qid).flatMap(c => objectivesOf(d, c.id));
export const questOfObjective = (d, o) => getQuest(d, getChapter(d, o.chapter)?.quest);

export const chapterDone = (d, c) => { const os = objectivesOf(d, c.id); return os.length > 0 && os.every(o => o.status === 'done'); };
export const questDone = (d, q) => { const os = questObjectives(d, q.id); return os.length > 0 && os.every(o => o.status === 'done'); };
export const progress = (d, q) => { const os = questObjectives(d, q.id); return os.length ? os.filter(o => o.status === 'done').length / os.length : 0; };
export const sealedBy = (d, c) => c.sealedBy.map(id => getChapter(d, id)).filter(x => x && !chapterDone(d, x));

// 'done' | 'sealed' (chapter waits for others) | 'order' (waits for the one above) | 'open'.
// Only a hint: nothing ever stops you completing an objective.
export function objState(d, o) {
  if (o.status === 'done') return 'done';
  const c = getChapter(d, o.chapter);
  if (c && sealedBy(d, c).length) return 'sealed';
  if (o.inOrder) {
    const list = objectivesOf(d, o.chapter), i = list.findIndex(x => x.id === o.id);
    if (i > 0 && list[i - 1].status !== 'done') return 'order';
  }
  return 'open';
}
export function nextObjective(d, q) {
  const os = questObjectives(d, q.id);
  return os.find(o => objState(d, o) === 'open') || os.find(o => o.status !== 'done') || null;
}

// ---------- tiers ----------
export const autoTier = n => (n <= 8 ? 0 : n <= 14 ? 1 : 2);
export const baseTier = (d, q) => q.manualTier ?? autoTier(questObjectives(d, q.id).length);
export const tierOf = (d, q) => Math.min(3, baseTier(d, q) + (q.esc || 0));
export const enemyName = (d, q) => (TYPES[q.roll.type] || TYPES.curse).names[tierOf(d, q)];
export const questTitle = (d, q) => `${(TYPES[q.roll.type] || TYPES.curse).verb} ${enemyName(d, q)} of ${q.roll.place}`;
// How dark a quest's place looks on the map: 0 = liberated, 1-4 darker. The tier sets how dark it starts
// (Skirmish 1 ... Mythic 4); finishing objectives brings it back.
export function siteStage(d, q) {
  if (questDone(d, q)) return 0;
  return Math.max(1, Math.ceil(Math.min(4, tierOf(d, q) + 1) * (1 - progress(d, q))));
}
export const xpPer = (d, q) => Math.round(XP_PER_OBJ[tierOf(d, q)] * (1 + ESC_XP_BONUS * (q.esc || 0)));

// ---------- hero ----------
export function xp(d) {
  let total = 0;
  for (const o of d.objectives) if (o.status === 'done') { const q = questOfObjective(d, o); if (q) total += xpPer(d, q); }
  return total;
}
export const nextLevelXp = l => 50 * (l + 1) * l;
export function levelFor(points) { let l = 1; while (points >= nextLevelXp(l)) l++; return l; }
export const level = d => levelFor(xp(d));
export function power(d) {
  return Object.values(d.hero.equipped).reduce((a, iid) => a + (ITEMS[d.hero.inventory.find(x => x.id === iid)?.key]?.power || 0), 0);
}
export const powerLeft = d => Math.max(0, power(d) - d.hero.powerSpent);
export const legends = d => d.hero.rewarded.quests;
export const soldiers = d => legends(d).reduce((a, l) => a + l.soldiers, 0);

// ---------- campfire (daily streak) ----------
// A day is lit by finishing at least one objective that day (or by a potion drunk the day after).
// Today stays alive until it ends. One missed day leaves embers: a potion drunk today saves the streak.
// After that it goes out; a phoenix ember relights it at half the streak it had.
const pad = n => String(n).padStart(2, '0');
export const dayKey = date => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
const dayNum = key => { const [y, m, dd] = key.split('-').map(Number); return Date.UTC(y, m - 1, dd) / 864e5; };

export function campfire(d, now) {
  const today = dayNum(dayKey(now));
  const active = new Set(d.objectives.filter(o => o.status === 'done' && o.completedAt).map(o => dayNum(dayKey(new Date(o.completedAt)))));
  const potions = new Set(d.hero.potionDays.map(dayNum));
  const embers = new Set(d.hero.emberDays.map(dayNum));
  const lit = n => active.has(n) || potions.has(n + 1);
  const starts = [...active, ...[...potions].map(n => n - 1), ...embers].filter(n => n <= today);
  if (!starts.length) return { fire: 'out', streak: 0, lost: 0, litToday: false };
  let chain = 0, lost = 0, pending = 0;
  for (let n = Math.min(...starts); n <= today; n++) {
    if (embers.has(n) && chain === 0 && lost > 0) { chain = Math.ceil(lost / 2); lost = 0; }
    if (lit(n)) chain++;
    else if (n === today) { /* still time today */ }
    else if (n === today - 1) { if (chain > 0) { pending = chain; chain = 0; } }
    else if (chain > 0) { lost = chain; chain = 0; }
  }
  const litToday = lit(today);
  if (pending > 0) return { fire: 'embers', streak: pending, lost, litToday };
  if (chain > 0) return { fire: 'lit', streak: chain, lost, litToday };
  return { fire: 'out', streak: 0, lost, litToday };
}

// ---------- editing: quests ----------
function rollFor(tier, rng, avoid = {}) {
  const t = Math.min(2, tier);
  const options = Object.keys(TYPES).filter(k => TYPES[k].tiers.includes(t) && k !== avoid.type);
  const type = pickFrom(options.length ? options : Object.keys(TYPES), rng);
  const place = pickFrom(PLACES.filter(p => p !== avoid.place), rng);
  return { type, place, setting: pickFrom(TYPES[type].settings, rng) };
}

export function addQuest(d, name, now, rng = Math.random) {
  const out = structuredClone(d);
  const used = new Set(out.quests.map(q => String(q.pos)));
  const pos = MAP_SPOTS.find(p => !used.has(String(p))) || MAP_SPOTS[out.quests.length % MAP_SPOTS.length];
  out.quests.push({ id: makeId('q'), name: name.trim() || 'New quest', order: nextOrder(out.quests), roll: rollFor(0, rng), pos: [...pos], manualTier: null, esc: 0, modifiedAt: iso(now) });
  return out;
}
const editQuest = (d, id, now, fn) => {
  const out = structuredClone(d), q = getQuest(out, id);
  if (!q) return d;
  fn(q, out);
  q.modifiedAt = iso(now);
  return out;
};
export const renameQuest = (d, id, name, now) => (name.trim() ? editQuest(d, id, now, q => { q.name = name.trim(); }) : d);
export const setManualTier = (d, id, tier, now) => editQuest(d, id, now, q => { q.manualTier = tier == null ? null : Math.max(0, Math.min(2, tier)); });
export function reroll(d, id, now, rng = Math.random) {
  return editQuest(d, id, now, (q, out) => { q.roll = rollFor(baseTier(out, q), rng, q.roll); });
}
export function deleteQuest(d, id) {
  const out = structuredClone(d);
  const cids = new Set(out.chapters.filter(c => c.quest === id).map(c => c.id));
  out.quests = out.quests.filter(q => q.id !== id);
  out.chapters = out.chapters.filter(c => !cids.has(c.id));
  out.objectives = out.objectives.filter(o => !cids.has(o.chapter));
  return out;
}
export const moveQuest = (d, id, dir, now) => swap(d, 'quests', id, dir, now, () => true);

// Spend Power to make a quest one tier harder (and more rewarding). Permanent.
export function escalate(d, id, now) {
  const q = getQuest(d, id);
  if (!q) return { ok: false, data: d, message: 'No such quest.' };
  const t = tierOf(d, q);
  if (t >= 3) return { ok: false, data: d, message: 'Already Mythic.' };
  const cost = ESC_COST[t + 1];
  if (powerLeft(d) < cost) return { ok: false, data: d, message: `Escalating to ${TIERS[t + 1]} costs ${cost} Power. You have ${powerLeft(d)}. Equip better gear.` };
  const out = editQuest(d, id, now, x => { x.esc = (x.esc || 0) + 1; });
  out.hero.powerSpent += cost;
  return { ok: true, data: out, cost, message: `${q.roll.place} grows darker: now ${TIERS[t + 1]}.` };
}

// ---------- editing: chapters ----------
export function addChapter(d, qid, title, now) {
  if (!getQuest(d, qid) || !title.trim()) return d;
  const out = structuredClone(d);
  out.chapters.push({ id: makeId('c'), quest: qid, title: title.trim(), order: nextOrder(out.chapters.filter(c => c.quest === qid)), sealedBy: [], modifiedAt: iso(now) });
  return out;
}
const editChapter = (d, id, now, fn) => {
  const out = structuredClone(d), c = getChapter(out, id);
  if (!c) return d;
  fn(c, out);
  c.modifiedAt = iso(now);
  return out;
};
export const renameChapter = (d, id, title, now) => (title.trim() ? editChapter(d, id, now, c => { c.title = title.trim(); }) : d);
export const moveChapter = (d, id, dir, now) => swap(d, 'chapters', id, dir, now, (a, b) => a.quest === b.quest);

// Does chapter `a` (directly or through others) wait for chapter `b`?
function waitsFor(d, a, b, seen = new Set()) {
  if (seen.has(a)) return false;
  seen.add(a);
  const c = getChapter(d, a);
  return !!c && c.sealedBy.some(x => x === b || waitsFor(d, x, b, seen));
}
export function setSeals(d, id, ids, now) {
  const c = getChapter(d, id);
  if (!c) return d;
  const ok = [...new Set(ids)].filter(x => x !== id && getChapter(d, x)?.quest === c.quest && !waitsFor(d, x, id));
  return editChapter(d, id, now, ch => { ch.sealedBy = ok; });
}
export function deleteChapter(d, id) {
  const out = structuredClone(d);
  out.chapters = out.chapters.filter(c => c.id !== id);
  out.objectives = out.objectives.filter(o => o.chapter !== id);
  for (const c of out.chapters) c.sealedBy = c.sealedBy.filter(x => x !== id);
  return out;
}

// ---------- editing: objectives ----------
export function addObjective(d, cid, title, now) {
  if (!getChapter(d, cid) || !title.trim()) return d;
  const out = structuredClone(d);
  out.objectives.push({ id: makeId('o'), chapter: cid, title: title.trim(), order: nextOrder(out.objectives.filter(o => o.chapter === cid)), inOrder: false, status: 'todo', completedAt: '', modifiedAt: iso(now) });
  return out;
}
const editObjective = (d, id, now, fn) => {
  const out = structuredClone(d), o = getObjective(out, id);
  if (!o) return d;
  fn(o);
  o.modifiedAt = iso(now);
  return out;
};
export const renameObjective = (d, id, title, now) => (title.trim() ? editObjective(d, id, now, o => { o.title = title.trim(); }) : d);
export const toggleMode = (d, id, now) => editObjective(d, id, now, o => { o.inOrder = !o.inOrder; });
export const completeObjective = (d, id, now) => (getObjective(d, id)?.status === 'done' ? d : editObjective(d, id, now, o => { o.status = 'done'; o.completedAt = iso(now); }));
export const uncompleteObjective = (d, id, now) => (getObjective(d, id)?.status !== 'done' ? d : editObjective(d, id, now, o => { o.status = 'todo'; o.completedAt = ''; }));
export const deleteObjective = (d, id) => ({ ...structuredClone(d), objectives: d.objectives.filter(o => o.id !== id).map(o => structuredClone(o)) });
export const moveObjective = (d, id, dir, now) => swap(d, 'objectives', id, dir, now, (a, b) => a.chapter === b.chapter);
// Move an objective to the end of another chapter (any quest).
export function moveObjectiveTo(d, id, chapterId, now) {
  const o = getObjective(d, id);
  if (!o || !getChapter(d, chapterId) || o.chapter === chapterId) return d;
  const order = nextOrder(d.objectives.filter(x => x.chapter === chapterId));
  return editObjective(d, id, now, x => { x.chapter = chapterId; x.order = order; });
}

// Swap places with the neighbour above (dir -1) or below (dir +1) among the same group.
function swap(d, kind, id, dir, now, sameGroup) {
  const me = d[kind].find(x => x.id === id);
  if (!me) return d;
  const list = d[kind].filter(x => sameGroup(x, me)).sort(byOrder);
  const i = list.findIndex(x => x.id === id), j = i + dir;
  if (j < 0 || j >= list.length) return d;
  const out = structuredClone(d);
  // Renumber the group 0..n-1 in the new order so equal or gappy numbers can't stall a move.
  [list[i], list[j]] = [list[j], list[i]];
  list.forEach((x, n) => {
    const row = out[kind].find(y => y.id === x.id);
    if (row.order !== n) { row.order = n; row.modifiedAt = iso(now); }
  });
  return out;
}

// ---------- rewards ----------
// Hand out loot for chapters and quests that are finished but not yet rewarded (once each, ever).
// Returns the new data and what happened, for the popups.
export function reconcile(d, now, rng = Math.random) {
  const out = structuredClone(d), events = [];
  const give = key => { out.hero.inventory.push({ id: makeId('i'), key }); return key; };
  for (const q of quests(out)) {
    for (const c of chaptersOf(out, q.id)) {
      if (!chapterDone(out, c) || out.hero.rewarded.chapters.includes(c.id)) continue;
      out.hero.rewarded.chapters.push(c.id);
      events.push({ kind: 'chapter', quest: q.id, chapter: c.id, title: c.title, items: [give(pickWeighted(CHAPTER_DROPS, rng))] });
    }
    if (!questDone(out, q) || out.hero.rewarded.quests.some(r => r.quest === q.id)) continue;
    const t = tierOf(out, q), esc = q.esc || 0;
    const items = [give(pickFrom(t >= 2 ? LEGENDARY : RARE, rng))];
    for (let i = 0; i < esc; i++) items.push(give(pickWeighted(CHAPTER_DROPS, rng)));
    const record = { quest: q.id, name: q.name, title: questTitle(out, q), tier: TIERS[t], soldiers: SOLDIERS[t] + esc, at: iso(now) };
    out.hero.rewarded.quests.push(record);
    events.push({ kind: 'quest', ...record, items });
  }
  return { data: events.length ? out : d, events };
}

// ---------- items ----------
// Drink a potion, burn a phoenix ember, or equip/unequip gear.
export function useItem(d, itemId, now) {
  const it = d.hero.inventory.find(x => x.id === itemId);
  if (!it) return { ok: false, data: d, message: 'That item is gone.' };
  const def = ITEMS[it.key];
  const out = structuredClone(d);
  const drop = () => { out.hero.inventory = out.hero.inventory.filter(x => x.id !== itemId); };
  if (def.slot) {
    const on = out.hero.equipped[def.slot] === itemId;
    if (on) delete out.hero.equipped[def.slot]; else out.hero.equipped[def.slot] = itemId;
    return { ok: true, data: out, message: on ? `${def.name} unequipped.` : `${def.name} equipped.` };
  }
  const fire = campfire(d, now);
  if (it.key === 'potion') {
    if (fire.fire !== 'embers') return { ok: false, data: d, message: fire.fire === 'out' ? 'Too late for a potion: the fire is out. A phoenix ember can relight it.' : 'Your campfire is fine. Save the potion for a missed day.' };
    out.hero.potionDays.push(dayKey(now));
    drop();
    return { ok: true, data: out, message: 'Potion drunk. The campfire roars back: streak saved.' };
  }
  if (it.key === 'ember') {
    if (fire.fire !== 'out' || !fire.lost) return { ok: false, data: d, message: 'Phoenix embers only work on a campfire that went out.' };
    out.hero.emberDays.push(dayKey(now));
    drop();
    return { ok: true, data: out, message: `The phoenix ember relights your fire at ${Math.ceil(fire.lost / 2)} days.` };
  }
  return { ok: false, data: d, message: 'Nothing happens.' };
}
