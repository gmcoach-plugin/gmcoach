// 745: the consent of the user to one exact cycle survives a restart of the server while its write is not finished. The record is
// written only after confirm=true, next to the write journal of that plan; it is good for 6 hours, for the same profile and account, and
// only when a fresh preparation gives the same plan. Without the journal (finished and cleaned, archived, never started) it means nothing.
import { createHash, randomBytes } from 'node:crypto';
import { lstat, readdir, readFile, rename, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';

export const CONSENT_TTL_MS = 6 * 60 * 60_000;
const ID = /^[a-f0-9]{48}$/, JOURNAL = /^cycle-[a-f0-9]{64}\.json$/, MAX_BYTES = 32_000_000;
const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex'), fileOf = (dir, id) => ID.test(id ?? '') ? path.join(dir, 'cycle-consent-' + id + '.json') : null;

export async function removeConsent(dir, id) { const file = fileOf(dir, id); if (!file) return false; try { await unlink(file); return true; } catch { return false; } }
/** draft: {input, prepared, review, …} of a consented execution. The first consent keeps its time. */
export async function saveConsent(dir, id, { profile, fingerprint, journal, swapFile = null, consentAt, draft }, now = Date.now()) {
  const file = fileOf(dir, id); if (!file || !JOURNAL.test(journal) || !draft?.input || !draft.review) return false;
  for (const name of await readdir(dir).catch(() => [])) if (/^cycle-consent-[a-f0-9]{48}\.json$/.test(name)) try { const old = path.join(dir, name); if ((await lstat(old)).mtimeMs + CONSENT_TTL_MS < now) await unlink(old); } catch { /* best effort */ }
  const { frozenContextKey, contextDigest, trainingProfileDigest, facts, styleFactsDigest, styleBindingDigests } = draft.prepared;
  const body = { version: 1, id, profile, fingerprint, journal, swapFile, consentAt, expiresAt: consentAt + CONSENT_TTL_MS, input: draft.input, review: draft.review, sourceArgs: draft.sourceArgs ?? null, loadNotes: draft.loadNotes ?? null, scienceDeclinedByUser: draft.scienceDeclinedByUser === true, prepared: { frozenContextKey, contextDigest, trainingProfileDigest, facts, styleFactsDigest, styleBindingDigests } };
  const text = JSON.stringify({ digest: digest(body), body }); if (Buffer.byteLength(text) > MAX_BYTES) return false;
  const temp = file + '.' + randomBytes(4).toString('hex') + '.tmp';
  try { await writeFile(temp, text, { encoding: 'utf8', mode: 0o600, flag: 'wx' }); await rename(temp, file); return true; } catch { try { await unlink(temp); } catch { /* gone */ } return false; }
}
export async function loadConsent(dir, id, { profile, fingerprint }, now = Date.now()) {
  const file = fileOf(dir, id); if (!file) return null;
  try {
    const stat = await lstat(file); if (!stat.isFile() || stat.isSymbolicLink() || stat.size > MAX_BYTES) return null;
    const { digest: stored, body } = JSON.parse(await readFile(file, 'utf8'));
    if (body?.version !== 1 || stored !== digest(body) || body.id !== id || body.profile !== profile || body.fingerprint !== fingerprint || !JOURNAL.test(body.journal ?? '') || !(body.consentAt <= now) || !(body.expiresAt > now) || body.expiresAt - body.consentAt > CONSENT_TTL_MS) return null;
    const journal = await lstat(path.join(dir, body.journal)); return journal.isFile() && !journal.isSymbolicLink() ? body : null;
  } catch { return null; }
}
