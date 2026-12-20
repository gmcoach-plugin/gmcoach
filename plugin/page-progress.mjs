// Zabezpieczenie pętli stronicowania: brak pola nextOffset kończy odczyt, a brak postępu przerywa go błędem.
export function nextPageOffset(page, currentOffset, pagesRead, maxPages = 1000) {
  const next = page?.nextOffset ?? null;
  if (next === null) return null;
  if (!Number.isSafeInteger(next) || next <= currentOffset || pagesRead > maxPages) throw new Error('Pagination made no progress.');
  return next;
}
