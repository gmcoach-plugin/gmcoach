// 742: identity of a saved template from the template LIST only, for templates whose content Speediance refuses to return
// (API 98). A positive hit is enough to know the template; its absence from a partial list (at most 50 rows) proves nothing.
import { createHash } from 'node:crypto';
const plain = value => typeof value === 'string' || typeof value === 'boolean' || (typeof value === 'number' && Number.isFinite(value));
/** Digest of the list record: every plain field except pictures and links, plus the order of its exercises. */
export function listRecordDigest(row) {
  const fields = Object.keys(row ?? {}).filter(key => plain(row[key]) && !/img|url|cover|video/i.test(key)).sort().map(key => [key, row[key]]);
  const actions = Array.isArray(row?.actionInfoList) ? row.actionInfoList.map(item => [item?.groupId ?? null, item?.actionLibraryId ?? null, item?.id ?? null]) : null;
  return createHash('sha256').update(JSON.stringify([fields, actions])).digest('hex');
}
/** Exactly one record with this code, name and id; throws otherwise. */
export function identifyListedTemplate(rows, { code, name, id } = {}) {
  const hits = (Array.isArray(rows) ? rows : []).filter(row => row?.code === code);
  if (hits.length !== 1) throw new Error(hits.length ? 'Kod szablonu występuje na liście kilka razy; niczego nie skasowano.' : 'Szablonu nie ma na widocznej liście (API zwraca najwyżej 50 pozycji), więc nie da się potwierdzić, co zostałoby skasowane. Niczego nie skasowano.');
  if (hits[0].name !== name || (id !== undefined && Number(hits[0].id) !== Number(id)) || !Number.isSafeInteger(Number(hits[0].id)) || Number(hits[0].id) < 1) throw new Error('Nazwa lub ID szablonu na liście różni się od pokazanego użytkownikowi; niczego nie skasowano.');
  return hits[0];
}
