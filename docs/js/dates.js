// Datums-Werkzeuge. Alle Daten sind reine Strings "YYYY-MM-DD" (Uhrzeiten "HH:MM"),
// verglichen wird lexikografisch. Wochentag-Berechnung läuft über Date.UTC, damit
// niemals lokale Zeitzonen-Parsing-Fallen ("new Date('2026-07-29')") zuschlagen.

export const DOW_CODES = ['so', 'mo', 'di', 'mi', 'do', 'fr', 'sa'];
export const DOW_NAMEN = {
  so: 'Sonntag', mo: 'Montag', di: 'Dienstag', mi: 'Mittwoch',
  do: 'Donnerstag', fr: 'Freitag', sa: 'Samstag',
};
export const MONAT_NAMEN = ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni',
  'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember'];

const p2 = (n) => String(n).padStart(2, '0');

// Heutiges Datum des Geräts als "YYYY-MM-DD" (sv-SE formatiert ISO-artig).
export function todayStr() {
  return new Intl.DateTimeFormat('sv-SE').format(new Date());
}

export function nowHM() {
  const d = new Date();
  return `${p2(d.getHours())}:${p2(d.getMinutes())}`;
}

export function isDateStr(s) {
  return typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s);
}

export function isTimeStr(s) {
  return typeof s === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(s);
}

function toUTC(dateStr) {
  const [y, m, d] = dateStr.split('-').map(Number);
  return Date.UTC(y, m - 1, d);
}

function fromUTC(ms) {
  const d = new Date(ms);
  return `${d.getUTCFullYear()}-${p2(d.getUTCMonth() + 1)}-${p2(d.getUTCDate())}`;
}

export function addDays(dateStr, n) {
  return fromUTC(toUTC(dateStr) + n * 86400000);
}

// Differenz b - a in Tagen.
export function daysBetween(a, b) {
  return Math.round((toUTC(b) - toUTC(a)) / 86400000);
}

// Wochentags-Code ("mo".."so") eines Datums.
export function dowOf(dateStr) {
  return DOW_CODES[new Date(toUTC(dateStr)).getUTCDay()];
}

export function daysInMonth(year, month /* 1-12 */) {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

// "Di, 23.09." — kompakte Anzeige.
export function fmtKurz(dateStr) {
  const [, m, d] = dateStr.split('-').map(Number);
  const code = dowOf(dateStr);
  return `${DOW_NAMEN[code].slice(0, 2)}, ${p2(d)}.${p2(m)}.`;
}

// "Dienstag, 23. September 2026"
export function fmtLang(dateStr) {
  const [y, m, d] = dateStr.split('-').map(Number);
  return `${DOW_NAMEN[dowOf(dateStr)]}, ${d}. ${MONAT_NAMEN[m - 1]} ${y}`;
}

// "23.09.2026"
export function fmtPunkt(dateStr) {
  const [y, m, d] = dateStr.split('-').map(Number);
  return `${p2(d)}.${p2(m)}.${y}`;
}

// Relative Beschreibung aus Sicht von `today`: "heute", "morgen", "in 3 Tagen", "seit 2 Tagen".
export function fmtRelativ(dateStr, today) {
  const diff = daysBetween(today, dateStr);
  if (diff === 0) return 'heute';
  if (diff === 1) return 'morgen';
  if (diff === 2) return 'übermorgen';
  if (diff === -1) return 'seit gestern';
  if (diff > 0) return `in ${diff} Tagen`;
  return `seit ${-diff} Tagen`;
}

// ---- Wiederholungen ("daily" | "workdays" | "weekend" | "weekly:mo,do" | "monthly:15" | "yearly:MM-TT")

export function isValidRecurrence(rec) {
  if (typeof rec !== 'string' || !rec) return false;
  if (rec === 'daily' || rec === 'workdays' || rec === 'weekend') return true;
  const [art, rest] = rec.split(':');
  if (art === 'weekly') {
    const codes = (rest || '').split(',').map((s) => s.trim()).filter(Boolean);
    return codes.length > 0 && codes.every((c) => DOW_CODES.includes(c));
  }
  if (art === 'monthly') {
    const tag = Number(rest);
    return Number.isInteger(tag) && tag >= 1 && tag <= 31;
  }
  if (art === 'yearly') {
    return /^\d{2}-\d{2}$/.test(rest || '');
  }
  return false;
}

// Ist eine Routine an diesem Datum fällig? (monthly wird auf den Monatsletzten geklemmt:
// "monthly:31" ist im Februar am 28./29. fällig, nicht nie.)
export function isRoutineDue(rec, dateStr) {
  if (!isValidRecurrence(rec)) return false;
  const code = dowOf(dateStr);
  if (rec === 'daily') return true;
  if (rec === 'workdays') return !['sa', 'so'].includes(code);
  if (rec === 'weekend') return ['sa', 'so'].includes(code);
  const [art, rest] = rec.split(':');
  if (art === 'weekly') return rest.split(',').map((s) => s.trim()).includes(code);
  const [y, m, d] = dateStr.split('-').map(Number);
  if (art === 'monthly') return d === Math.min(Number(rest), daysInMonth(y, m));
  if (art === 'yearly') {
    const [mm, dd] = rest.split('-').map(Number);
    return m === mm && d === dd;
  }
  return false;
}

// Menschliche Beschreibung einer Wiederholung.
export function recurrenceLabel(rec) {
  if (!isValidRecurrence(rec)) return '';
  if (rec === 'daily') return 'täglich';
  if (rec === 'workdays') return 'werktags';
  if (rec === 'weekend') return 'am Wochenende';
  const [art, rest] = rec.split(':');
  if (art === 'weekly') {
    const namen = rest.split(',').map((c) => DOW_NAMEN[c.trim()]).filter(Boolean);
    return `jeden ${namen.join(' & ')}`;
  }
  if (art === 'monthly') return `jeden Monat am ${Number(rest)}.`;
  if (art === 'yearly') {
    const [mm, dd] = rest.split('-').map(Number);
    return `jedes Jahr am ${dd}. ${MONAT_NAMEN[mm - 1]}`;
  }
  return '';
}
