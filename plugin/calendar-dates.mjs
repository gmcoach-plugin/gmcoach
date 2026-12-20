// Jedna spójna strefa dla dat odczytu: lokalny kalendarz środowiska uruchomieniowego (jak okno dat odczytu historii).
// Arytmetyka miesięcy działa na kluczach YYYY-MM, więc nie zależy od strefy ani od dnia 29–31.
export function localDateString(date) {
  return `${String(date.getFullYear()).padStart(4, '0')}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

export function addMonthKey(key, months) {
  const match = /^(\d{4})-(\d{2})$/.exec(key);
  if (!match || !Number.isInteger(months)) throw new TypeError('Invalid month key.');
  const total = Number(match[1]) * 12 + (Number(match[2]) - 1) + months;
  return `${String(Math.floor(total / 12)).padStart(4, '0')}-${String((total % 12) + 1).padStart(2, '0')}`;
}

export function monthKeysBetween(startKey, endKey, maxMonths = 1200) {
  const keys = [];
  for (let key = startKey; key <= endKey && keys.length < maxMonths; key = addMonthKey(key, 1)) keys.push(key);
  return keys;
}
