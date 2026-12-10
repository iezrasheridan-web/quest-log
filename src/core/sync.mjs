// Google Sheet sync rules. Pure functions, no network:
//   toSheet(data)            -> rows for the "Quests", "Chapters" and "Objectives" tabs
//   fromSheet(rows, opts)    -> data, forgiving of hand edits (blank ids, names instead of ids, "x" for done)
//   merge(base, local, remote, now) -> one dataset. `base` is what both sides agreed on at the last sync,
//      so we can tell "added here" from "deleted there". Per row, the most recent change wins.
// The hero (loot, items) lives only on this laptop: merge always keeps the local one.
import { makeId, emptyHero, TYPES, TIERS, PLACES, MAP_SPOTS } from './quest.mjs';

export const QUEST_HEADERS = ['Quest ID', 'Quest', 'Order', 'Tier', 'Escalation', 'Type', 'Place', 'Setting', 'Map X', 'Map Y', 'Last modified'];
export const CHAPTER_HEADERS = ['Quest', 'Chapter ID', 'Chapter', 'Order', 'Sealed until', 'Last modified'];
export const OBJECTIVE_HEADERS = ['Quest', 'Chapter', 'Objective ID', 'Objective', 'Status', 'Mode', 'Order', 'Completed at', 'Last modified'];
export const TABS = ['quests', 'chapters', 'objectives'];

const FIELDS = {
  quests: ['id', 'name', 'order', 'roll', 'pos', 'manualTier', 'esc', 'modifiedAt'],
  chapters: ['id', 'quest', 'title', 'order', 'sealedBy', 'modifiedAt'],
  objectives: ['id', 'chapter', 'title', 'order', 'inOrder', 'status', 'completedAt', 'modifiedAt'],
};
const pick = (obj, fields) => Object.fromEntries(fields.map(f => [f, obj[f] ?? null]));
const canon = (obj, fields) => JSON.stringify(pick(obj, fields));
const byOrder = (a, b) => a.order - b.order || String(a.id).localeCompare(String(b.id));

// ---------- data -> rows ----------
export function toSheet(data) {
  const quests = [...data.quests].sort(byOrder);
  const qRank = Object.fromEntries(quests.map((q, i) => [q.id, i]));
  const qName = Object.fromEntries(quests.map(q => [q.id, q.name]));
  const chapters = [...data.chapters].sort((a, b) => (qRank[a.quest] ?? 1e9) - (qRank[b.quest] ?? 1e9) || byOrder(a, b));
  const cRank = Object.fromEntries(chapters.map((c, i) => [c.id, i]));
  const ch = Object.fromEntries(chapters.map(c => [c.id, c]));
  const objectives = [...data.objectives].sort((a, b) => (cRank[a.chapter] ?? 1e9) - (cRank[b.chapter] ?? 1e9) || byOrder(a, b));
  return {
    quests: [QUEST_HEADERS, ...quests.map(q => [q.id, q.name, q.order, q.manualTier == null ? 'auto' : TIERS[q.manualTier], q.esc || 0,
      q.roll.type, q.roll.place, q.roll.setting, q.pos[0], q.pos[1], q.modifiedAt])],
    chapters: [CHAPTER_HEADERS, ...chapters.map(c => [qName[c.quest] ?? c.quest, c.id, c.title, c.order, c.sealedBy.join(', '), c.modifiedAt])],
    objectives: [OBJECTIVE_HEADERS, ...objectives.map(o => [qName[ch[o.chapter]?.quest] ?? '', o.chapter, o.id, o.title, o.status,
      o.inOrder ? 'in order' : 'any time', o.order, o.completedAt, o.modifiedAt])],
  };
}

// ---------- rows -> data ----------
const cell = v => (v == null ? '' : String(v).trim());
const lc = v => cell(v).toLowerCase();
function columns(rows, headers) {
  const head = (rows?.[0] || []).map(lc);
  const idx = Object.fromEntries(headers.map(h => [h, head.indexOf(h.toLowerCase())]));
  return (row, h) => (idx[h] >= 0 ? cell(row[idx[h]]) : '');
}
function time(v) {
  if (!v) return '';
  const t = Date.parse(v);
  return Number.isNaN(t) ? '' : new Date(t).toISOString();
}
const num = v => (v === '' || Number.isNaN(Number(v)) ? null : Number(v));
const DONE = /^(done|x|yes|y|true|complete|completed|finished|✓|✔|☑)$/i;
const tierFrom = v => (/skirm/i.test(v) ? 0 : /camp/i.test(v) ? 1 : /epic|myth/i.test(v) ? 2 : /^[0-2]$/.test(v) ? Number(v) : null);
const list = v => v.split(/[,;\n]+/).map(t => t.trim()).filter(Boolean);
const fillOrder = (rows, group) => {
  for (const r of rows) if (r.order == null) r.order = Math.max(-1, ...rows.filter(o => group(o) === group(r) && o.order != null).map(o => o.order)) + 1;
};

export function fromSheet(rows, { now, known } = {}) {
  const nowIso = now.toISOString();
  const quests = [], chapters = [], objectives = [];

  const newQuest = (name, extra = {}) => {
    const used = new Set(quests.map(q => String(q.pos)));
    const pos = MAP_SPOTS.find(p => !used.has(String(p))) || MAP_SPOTS[quests.length % MAP_SPOTS.length];
    const q = { id: makeId('q'), name, order: null, roll: { type: 'curse', place: PLACES[quests.length % PLACES.length], setting: 'villages' }, pos: [...pos], manualTier: null, esc: 0, modifiedAt: nowIso, ...extra };
    quests.push(q);
    return q;
  };
  const qcol = columns(rows.quests, QUEST_HEADERS);
  for (const row of (rows.quests || []).slice(1)) {
    let id = qcol(row, 'Quest ID');
    const name = qcol(row, 'Quest') || id;
    if (!name) continue;
    if (!id || quests.some(q => q.id === id)) id = makeId('q');
    const type = TYPES[qcol(row, 'Type')] ? qcol(row, 'Type') : 'curse';
    const x = num(qcol(row, 'Map X')), y = num(qcol(row, 'Map Y'));
    const q = newQuest(name, {
      id, order: num(qcol(row, 'Order')), manualTier: tierFrom(qcol(row, 'Tier')),
      esc: Math.max(0, Math.min(3, Math.floor(num(qcol(row, 'Escalation')) || 0))),
      modifiedAt: time(qcol(row, 'Last modified')) || nowIso,
    });
    q.roll = { type, place: qcol(row, 'Place') || q.roll.place, setting: qcol(row, 'Setting') || TYPES[type].settings[0] };
    if (x != null && y != null) q.pos = [x, y];
  }

  // Which quest does a row mean? Try id, then current name, then any name we knew it by before.
  const findQuest = value => {
    const v = lc(value);
    if (!v) return null;
    return quests.find(q => lc(q.id) === v) || quests.find(q => lc(q.name) === v)
      || quests.find(q => known?.quests?.some(k => k.id === q.id && lc(k.name) === v)) || null;
  };
  const questFor = value => findQuest(value) || newQuest(cell(value) || 'Inbox');

  const ccol = columns(rows.chapters, CHAPTER_HEADERS);
  const rawSeal = new Map();
  for (const row of (rows.chapters || []).slice(1)) {
    const title = ccol(row, 'Chapter');
    let id = ccol(row, 'Chapter ID');
    if (!title && !id) continue;
    if (!id || chapters.some(c => c.id === id)) id = makeId('c');
    const c = { id, quest: questFor(ccol(row, 'Quest')).id, title: title || '(untitled)', order: num(ccol(row, 'Order')), sealedBy: [], modifiedAt: time(ccol(row, 'Last modified')) || nowIso };
    rawSeal.set(c, ccol(row, 'Sealed until'));
    chapters.push(c);
  }
  const newChapter = (quest, title) => {
    const c = { id: makeId('c'), quest, title, order: null, sealedBy: [], modifiedAt: nowIso };
    chapters.push(c);
    return c;
  };

  const ocol = columns(rows.objectives, OBJECTIVE_HEADERS);
  for (const row of (rows.objectives || []).slice(1)) {
    const title = ocol(row, 'Objective');
    let id = ocol(row, 'Objective ID');
    if (!title && !id) continue;
    const cval = ocol(row, 'Chapter'), qval = ocol(row, 'Quest');
    let chapter = chapters.find(c => c.id === cval);
    if (!chapter) {
      const q = findQuest(qval) || (qval ? questFor(qval) : null);
      const inQuest = q ? chapters.filter(c => c.quest === q.id) : chapters;
      chapter = (cval && inQuest.find(c => lc(c.title) === lc(cval))) || (!cval && q && inQuest[0]) || null;
      if (!chapter) chapter = newChapter((q || questFor('Inbox')).id, cval || 'Chapter I');
    }
    if (!id || objectives.some(o => o.id === id)) id = makeId('o');
    const modifiedAt = time(ocol(row, 'Last modified')) || nowIso;
    const done = DONE.test(ocol(row, 'Status'));
    objectives.push({
      id, chapter: chapter.id, title: title || '(untitled)', order: num(ocol(row, 'Order')),
      inOrder: /order/i.test(ocol(row, 'Mode')), status: done ? 'done' : 'todo',
      completedAt: done ? time(ocol(row, 'Completed at')) || nowIso : '', modifiedAt, // ticked in the sheet: counts for today's campfire
    });
  }

  fillOrder(quests, () => 0);
  fillOrder(chapters, c => c.quest);
  fillOrder(objectives, o => o.chapter);
  // "Sealed until" may list chapter ids or chapter names (same quest).
  for (const c of chapters) {
    c.sealedBy = list(rawSeal.get(c) || '').map(t =>
      chapters.find(o => o.id === t)?.id || chapters.find(o => o.quest === c.quest && lc(o.title) === lc(t))?.id)
      .filter((a, i, arr) => a && a !== c.id && arr.indexOf(a) === i);
  }
  return { version: 2, quests, chapters, objectives, hero: emptyHero() };
}

// ---------- comparing ----------
export function sameData(a, b) {
  const norm = d => JSON.stringify(TABS.map(k => [...d[k]].sort((x, y) => x.id.localeCompare(y.id)).map(r => canon(r, FIELDS[k]))));
  return norm(a) === norm(b);
}

export function sameRows(a, b) {
  const norm = rows => {
    const out = (rows || []).map(r => {
      const c = r.map(cell);
      while (c.length && c.at(-1) === '') c.pop();
      return c;
    });
    while (out.length && !out.at(-1).length) out.pop();
    return JSON.stringify(out);
  };
  return norm(a) === norm(b);
}

// ---------- merge ----------
function mergeKind(base, local, remote, fields, nowIso) {
  const B = new Map(base.map(x => [x.id, x]));
  const L = new Map(local.map(x => [x.id, x]));
  const R = new Map(remote.map(x => [x.id, x]));
  const out = [];
  for (const id of new Set([...L.keys(), ...R.keys()])) {
    const b = B.get(id), l = L.get(id), r0 = R.get(id);
    let r = r0;
    // Sheet edited by hand without touching "Last modified": treat it as changed just now.
    if (r && b && canon(r, fields) !== canon(b, fields) && r.modifiedAt === b.modifiedAt) r = { ...r, modifiedAt: nowIso };
    const lChanged = l && (!b || canon(l, fields) !== canon(b, fields));
    const rChanged = r && (!b || canon(r, fields) !== canon(b, fields));
    if (l && r) {
      if (lChanged && !rChanged) out.push(l);
      else if (rChanged && !lChanged) out.push(r);
      else out.push(r.modifiedAt > l.modifiedAt ? r : l);
    } else if (l) {
      if (!b || lChanged) out.push(l); // new here, or edited here after the sheet deleted it
    } else if (r) {
      if (!b || rChanged) out.push(r);
    }
  }
  return structuredClone(out);
}

export function merge(base, local, remote, now) {
  const nowIso = now.toISOString();
  base ||= { quests: [], chapters: [], objectives: [] };
  const [quests, chapters, objectives] = TABS.map(k => mergeKind(base[k] || [], local[k], remote[k], FIELDS[k], nowIso));
  const findIn = (kind, id) => [remote, local, base].map(d => (d[kind] || []).find(x => x.id === id)).find(Boolean);

  // An objective needs its chapter, and a chapter its quest: bring back one deleted on the other side.
  for (const o of objectives) {
    if (chapters.some(c => c.id === o.chapter)) continue;
    const back = findIn('chapters', o.chapter);
    if (back) chapters.push(structuredClone(back));
  }
  for (const c of chapters) {
    if (quests.some(q => q.id === c.quest)) continue;
    const back = findIn('quests', c.quest) || { id: c.quest, name: c.quest, order: quests.length, roll: { type: 'curse', place: PLACES[0], setting: 'villages' }, pos: [...MAP_SPOTS[0]], manualTier: null, esc: 0, modifiedAt: nowIso };
    quests.push(structuredClone(back));
  }
  const cids = new Set(chapters.map(c => c.id));
  for (const c of chapters) c.sealedBy = c.sealedBy.filter(id => cids.has(id) && id !== c.id);
  return {
    version: 2,
    quests: quests.sort(byOrder),
    chapters: chapters.sort(byOrder),
    objectives: objectives.filter(o => cids.has(o.chapter)).sort(byOrder),
    hero: structuredClone(local.hero || emptyHero()),
  };
}

// ---------- one sync round, shared by the desktop app and the web app ----------
export const SHEET_TITLE = 'Quest Log';
export const SHEET_TABS = [['quests', 'Quests'], ['chapters', 'Chapters'], ['objectives', 'Objectives']];

// base: what both sides agreed on last time (or null). local: the app's data. raw: the rows read from the sheet.
// Returns the merged data, the rows to write, whether the sheet needs writing, and the new base to keep.
export function syncStep(base, local, raw, now) {
  const known = { quests: [...(base?.quests || []), ...local.quests] };
  const merged = merge(base, local, fromSheet(raw, { now, known }), now);
  const rows = toSheet(merged);
  return { merged, rows, write: TABS.some(k => !sameRows(rows[k], raw[k])), base: { ...merged, hero: undefined } };
}

export const SHEET_README = [
  ['Quest Log data. The Quest Log apps (desktop and phone) sync with this sheet about once a minute. You (or Claude) can edit it directly.'],
  [''],
  ['QUESTS tab: one row per quest (a project).'],
  ['  Quest ID: leave blank when adding a quest; the app fills it in.  Quest: its name.  Order: sorts the quests.'],
  ['  Tier: auto (by number of objectives: up to 8 Skirmish, 9-14 Campaign, 15+ Epic), or Skirmish / Campaign / Epic.'],
  ['  Escalation: 0-3, how many times the quest was escalated with Power (each one is a tier harder). Type / Place / Setting: the rolled story.'],
  ['  Map X / Map Y: where its flag stands on the 240x112 map.'],
  [''],
  ['CHAPTERS tab: one row per chapter.'],
  ['  Quest: the quest name.  Chapter ID: leave blank when adding.  Chapter: its title.  Order: sorts chapters in a quest.'],
  ['  Sealed until: chapter IDs (or exact chapter names, same quest) that should be finished first, separated by commas. Only a hint.'],
  [''],
  ['OBJECTIVES tab: one row per objective (a task).'],
  ['  Quest and Chapter: names (or the Chapter ID). A new chapter name creates that chapter.  Objective ID: leave blank when adding.'],
  ['  Status: todo or done (x also works).  Mode: "in order" (waits for the objective above, as a hint) or "any time".'],
  ['  Order: sorts objectives in a chapter. Blank = put it last.'],
  ['  Completed at / Last modified: times, filled in by the app. When the app and the sheet change the same row, the newer Last modified wins.'],
  ['  An edit that does not update Last modified counts as made when the app next syncs.'],
  [''],
  ['To delete something, delete its row (delete a chapter\'s objectives too). Loot, potions and gear live only in each app.'],
  ['Please do not rename the tabs or change the header rows.'],
];
