// 726 (user: template names must be recognizable for the plugin and readable for the user, in the user's language):
// one naming scheme for cycle templates:  "<GOAL> <TAG> · <session title> · <week label>"
//   PL: "HIP K3F7 · Góra A · T1-2"   / deload "HIP K3F7 · Góra A · Deload"
//   EN: "HYP K3F7 · Upper A · Wk1-2" / deload "HYP K3F7 · Upper A · Deload"
// TAG = 4 characters [A-Z2-9], stable per cycle (hash of start date, goal and template ids), language independent.
// Polish diacritics are kept: the account API stores and returns them unchanged (saved names such as
// "GM1 · Hipertrofia F3 · Góra A · Poniedziałek" in the live 709 fixture). The parser also reads the older names
// ("ABC GM1 W5 DB", "ABC9 Session A", "GM1 · Deload · Dół B · 06.11 [GM-<24 hex>]").
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const NAME_MAX = 40; // well below the 80-character name budget used by the writer; the app list shows ~30–40
export const LABELS = Object.freeze({
  pl: Object.freeze({ goals: { hypertrophy: 'HIP', strength: 'SIŁA', endurance: 'WYTRZ', mixed: 'MIX', power: 'MOC' }, week: 'T', deload: 'Deload' }),
  en: Object.freeze({ goals: { hypertrophy: 'HYP', strength: 'STR', endurance: 'END', mixed: 'MIX', power: 'PWR' }, week: 'Wk', deload: 'Deload' })
});
export const SUPPORTED_LANGUAGES = Object.freeze(Object.keys(LABELS));

/** 726: the language the installer chose (-Language pl|en), written to ~/.gm-coach/settings.json; null when absent. */
export function installedLanguage(home = os.homedir()) {
  try { const value = JSON.parse(readFileSync(path.join(home, '.gm-coach', 'settings.json'), 'utf8'))?.language; return typeof value === 'string' ? value : null; } catch { return null; }
}
/** Language of the plugin for names: explicit value, then GM_COACH_LANGUAGE, then the installer's choice, else Polish. */
export function resolveNameLanguage(...candidates) {
  for (const value of [...candidates, typeof process === 'object' ? process.env?.GM_COACH_LANGUAGE : undefined, installedLanguage()]) {
    const key = String(value ?? '').trim().toLowerCase().slice(0, 2);
    if (LABELS[key]) return key;
  }
  return 'pl';
}

const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export function cycleTag(seed) {
  const bytes = createHash('sha256').update(String(seed)).digest();
  return Array.from({ length: 4 }, (_, i) => ALPHABET[bytes[i] % ALPHABET.length]).join('');
}
function goalKey(goal) {
  const text = String(goal ?? '').toLowerCase();
  if (/hip|hyp|mas|muscle|gain/.test(text)) return 'hypertrophy';
  if (/si[lł]|str|max/.test(text)) return 'strength';
  if (/wytrz|end/.test(text)) return 'endurance';
  if (/moc|pow/.test(text)) return 'power';
  return 'mixed';
}
const clean = text => String(text ?? '').replace(/\s*\[GM-[a-f0-9]{24}\]\s*$/i, '').replace(/\s*·\s*/g, ' ').replace(/\s+/g, ' ').trim();

/** Base name of one cycle template (session title kept as the user wrote it, shortened when needed). */
export function cycleBaseName({ goal, tag, title, language = 'pl' }) {
  const labels = LABELS[language] ?? LABELS.pl;
  const head = `${labels.goals[goalKey(goal)]} ${tag} · `;
  const room = NAME_MAX - head.length - ' · Deload'.length - 2;
  return head + clean(title).slice(0, Math.max(4, room)).trim();
}
/** Week label of one block (weeks sorted), or the deload label. */
export function blockLabel(weeks, { deload = false, language = 'pl' } = {}) {
  const labels = LABELS[language] ?? LABELS.pl;
  if (deload) return labels.deload;
  const list = [...weeks].filter(Number.isSafeInteger).sort((a, b) => a - b);
  if (!list.length) return null;
  return labels.week + (list[0] === list.at(-1) ? list[0] : `${list[0]}-${list.at(-1)}`);
}

const GOAL_TO_KEY = Object.fromEntries(Object.entries(LABELS).flatMap(([language, labels]) => Object.entries(labels.goals).map(([key, label]) => [label, { key, language }])));
const NEW_RE = /^(\S+) ([A-Z2-9]{4}) · (.+?)(?: · (?:(T|Wk)(\d+)(?:-(\d+))?|(Deload)))?$/;
/** Is this a base name of the new scheme (week label not yet added)? */
export function isSchemeBaseName(name) { const m = NEW_RE.exec(String(name ?? '')); return Boolean(m && GOAL_TO_KEY[m[1]] && !m[4] && !m[7]); }
/** Full name for one expanded session: base + week label (language from the goal label of the base). */
export function sessionTemplateName(base, weeks, { deload = false } = {}) {
  const m = NEW_RE.exec(String(base ?? ''));
  if (!m || !GOAL_TO_KEY[m[1]] || m[4] || m[7]) return base;
  const label = blockLabel(weeks, { deload, language: GOAL_TO_KEY[m[1]].language });
  return label ? `${base} · ${label}` : base;
}

// 744: a copy of a template for one day (exercise swap) keeps the name and adds the date at the end
const COPY_DATE = /(?:\s+(lżej|light))?\s*·\s*(\d{4}-\d{2}-\d{2})$/;
/** → { base, copyDate } (copyDate null = not a one-day copy; lighter: true = the easier version of one day). */
export function splitCopyDate(name) { const text = String(name ?? '').replace(/\s*\[GM-[a-f0-9]{24}\]\s*$/i, '').trim(), hit = COPY_DATE.exec(text); return hit && hit.index > 0 ? { base: text.slice(0, hit.index).trim(), copyDate: hit[2], ...(hit[1] ? { lighter: true } : {}) } : { base: text, copyDate: null }; }
/** Name of a lighter one-day copy; it leaves room for the 30 characters of the GM tag (limit 80). */
export function lighterCopyName(name, date, language = 'pl') {
  const suffix = (language === 'en' ? ' light' : ' lżej') + ' · ' + date, room = 50 - suffix.length; let { base } = splitCopyDate(name);
  if (base.length > room) base = base.replace(/\s*·\s*deload$/i, ''); // the copy is marked as lighter anyway, and the cycle name stays readable
  return base.slice(0, room).trim() + suffix;
}
/** A deload or a lighter day: easier on purpose, so its results are no reference and no loss of form. */
export const isLighterName = name => typeof name === 'string' && (splitCopyDate(name).lighter === true || /\bdeload\b/i.test(name));
/** Parse a template name of any supported language, and the older names. Unknown → null. */
export function parseTemplateName(rawName) {
  const { base, copyDate, lighter } = splitCopyDate(rawName);
  if (copyDate) { const parsed = parseTemplateName(base), gmTag = /\[GM-([a-f0-9]{24})\]\s*$/i.exec(String(rawName))?.[1]; return parsed && { ...parsed, copyDate, ...(lighter ? { lighter } : {}), ...(gmTag ? { gmTag } : {}) }; }
  const name = String(rawName ?? '').trim();
  const gmTag = /\[GM-([a-f0-9]{24})\]\s*$/i.exec(name)?.[1] ?? null;
  const text = name.replace(/\s*\[GM-[a-f0-9]{24}\]\s*$/i, '').trim();
  const m = NEW_RE.exec(text);
  if (m && GOAL_TO_KEY[m[1]]) {
    const { key, language } = GOAL_TO_KEY[m[1]];
    return { scheme: 'gm-726', language, goal: key, cycleTag: m[2], session: m[3], ...(m[5] ? { weekFrom: Number(m[5]), weekTo: Number(m[6] ?? m[5]) } : {}), deload: Boolean(m[7]), ...(gmTag ? { gmTag } : {}) };
  }
  // 1.0.70x: "ABC GM1 W5 DB", "ABC 6tyg W1 Gora A"
  let old = /^([A-Za-zĄĆĘŁŃÓŚŹŻąćęłńóśźż]{2,6})\s+(GM\d+|\d+tyg)\s+W(\d+)\s+(.+)$/.exec(text);
  if (old) return { scheme: 'legacy-week', goal: goalKey(old[1]), cycleTag: old[2], weekFrom: Number(old[3]), weekTo: Number(old[3]), session: old[4], deload: /deload/i.test(old[4]), ...(gmTag ? { gmTag } : {}) };
  // "GM1 · Deload · Dół B · 06.11", "GM1 · Hipertrofia F3 · Góra A · Poniedziałek"
  old = /^(GM\d+) · (.+?) · (.+?)(?: · .+)?$/.exec(text);
  if (old) return { scheme: 'legacy-dot', goal: goalKey(old[2]), cycleTag: old[1], session: old[3], deload: /deload/i.test(old[2]), ...(gmTag ? { gmTag } : {}) };
  // "ABC9 Session A"
  old = /^([A-Za-z]{2,6})(\d+)\s+(.+)$/.exec(text);
  if (old) return { scheme: 'legacy-short', goal: goalKey(old[1]), cycleTag: old[1] + old[2], session: old[3], deload: /deload/i.test(old[3]), ...(gmTag ? { gmTag } : {}) };
  return null;
}

/** Same cycle (by tag) — used to exclude templates of the cycle being written and to reconcile by name. */
export function templatesOfCycle(names, tag) { return names.filter(name => parseTemplateName(name)?.cycleTag === tag); }

/** A tag not used by any existing template name of the account (unique on the account). */
export function uniqueCycleTag(seed, existingNames = []) {
  const used = new Set(existingNames.map(name => parseTemplateName(name)?.cycleTag).filter(Boolean));
  let tag = cycleTag(seed), n = 0;
  while (used.has(tag) && n < 50) tag = cycleTag(seed + ':' + ++n);
  return tag;
}

/** 726: identity of a named template: cycle tag + session + week range (or deload); null for unparsed names. */
export function templateNameKey(name) {
  const p = parseTemplateName(name);
  return p ? [p.cycleTag, p.session, p.deload ? 'deload' : `${p.weekFrom ?? ''}-${p.weekTo ?? ''}`, ...(p.copyDate ? [p.copyDate] : [])].join('|') : null;
}
/** 726: planned session names → saved programs with the same tag+session+week (resume/reconcile by name). */
export function matchTemplatesByName(planned, savedPrograms) {
  const byKey = new Map();
  for (const row of Array.isArray(savedPrograms) ? savedPrograms : []) { const key = templateNameKey(row?.name); if (key && typeof row.code === 'string') byKey.set(key, [...(byKey.get(key) ?? []), row.code]); }
  return planned.map(({ sessionId, name }) => { const codes = byKey.get(templateNameKey(name)) ?? []; return { sessionId, name, codes, status: codes.length === 1 ? 'found' : codes.length ? 'ambiguous' : 'missing' }; });
}
/** 726: cycle tag of preview args (sessionTemplates[].plan.name or sessions[].plan.name of the naming scheme). */
export function cycleTagOfArgs(args) {
  for (const holder of [...(args?.sessionTemplates ?? []), ...(args?.sessions ?? [])]) { const tag = parseTemplateName(holder?.plan?.name)?.cycleTag; if (tag && parseTemplateName(holder.plan.name).scheme === 'gm-726') return tag; }
  return null;
}
