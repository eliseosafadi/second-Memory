// Heuristik-Fallback: sortiert eine chaotische Eingabe sofort grob ein — ohne KI.
// Die KI-Anreicherung verfeinert später; bis dahin (oder ganz ohne API-Key)
// liefert dieses Modul Typ, Titel, Datum, Uhrzeit, Wiederholung und Tags.

import { addDays, dowOf, DOW_CODES, daysInMonth, isDateStr } from './dates.js';

const STOPWORDS = new Set(`
aber alle allem allen aller alles als also am an andere anderen auch auf aus bei beim bin bis bisschen da dabei dafür damit dann das dass dazu dein deine dem den denn der des deshalb die dies diese diesem diesen dieser dieses dir doch dort du durch ein eine einem einen einer eines einfach er es etwas euch für gar geht gegen gerade gewesen hab habe haben hast hat hatte heute hier ich ihm ihn ihr ihre im immer in ins irgendwann ist ja jede jedem jeden jeder jedes jetzt kann kannst kein keine können könnte machen mal man mehr mein meine mich mir mit muss musst müssen nach nicht nichts noch nur oder ohne schon sehr sein seine sich sie sind so soll sollte um und uns unser unter viel vielleicht vom von vor war waren was weil wenn werde werden wieder wie wir wird wirklich wo wurde würde zu zum zur über
morgen übermorgen gestern uhr montag dienstag mittwoch donnerstag freitag samstag sonntag woche wochen tag tage tagen monat jahr
`.trim().split(/\s+/));

// JS-\b kennt keine Umlaute ("\bübermorgen" matcht nie) — daher eigene
// Unicode-Wortgrenzen: vor/nach dem Wort darf weder Buchstabe noch Ziffer stehen
// (Ziffern-Schutz, damit "19 uhr" nicht als "9 uhr" gelesen wird).
const wortRe = (quelle, flags = 'u') => new RegExp(`(^|[^\\p{L}\\p{N}])(?:${quelle})(?=[^\\p{L}\\p{N}]|$)`, flags);

const WOCHENTAGE = {
  montag: 'mo', dienstag: 'di', mittwoch: 'mi', donnerstag: 'do',
  freitag: 'fr', samstag: 'sa', sonnabend: 'sa', sonntag: 'so',
};
const TAG_ALT = Object.keys(WOCHENTAGE).join('|');

// Nächstes Vorkommen eines Wochentags ab heute (heute zählt mit).
function naechsterWochentag(code, today) {
  const diff = (DOW_CODES.indexOf(code) - DOW_CODES.indexOf(dowOf(today)) + 7) % 7;
  return addDays(today, diff);
}

// Nächstes Vorkommen von Tag.Monat ohne Jahr (dieses Jahr, sonst nächstes).
function naechstesDatum(tag, monat, today) {
  if (monat < 1 || monat > 12) return null;
  const jahr = Number(today.slice(0, 4));
  for (const y of [jahr, jahr + 1]) {
    const t = Math.min(tag, daysInMonth(y, monat));
    const kandidat = `${y}-${String(monat).padStart(2, '0')}-${String(t).padStart(2, '0')}`;
    if (kandidat >= today) return kandidat;
  }
  return null;
}

const RE = {
  uhrDoppelpunkt: /\b(\d{1,2}):(\d{2})\b(?!\.\d)/,
  uhrWort: wortRe('(\\d{1,2})(?:\\.(\\d{2}))?\\s*uhr'),
  taeglich: wortRe('jeden tag|täglich|jeden morgen|jeden abend|tgl\\.'),
  werktags: wortRe('werktags|jeden werktag|mo-fr|mo bis fr'),
  wochenende: wortRe('jedes wochenende|am wochenende immer'),
  woechentlich: wortRe(`jede[nm]?\\s+(${TAG_ALT})`),
  weitererTag: new RegExp(`(?:und|,|\\+)\\s*(${TAG_ALT})(?=\\P{L}|$)`, 'gu'),
  monatlich: wortRe('(?:jeden monat|monatlich)(?:\\s+am\\s+(\\d{1,2})\\.?)?'),
  datumVoll: /\b(\d{1,2})\.(\d{1,2})\.(\d{2,4})\b/,
  datumOhneJahr: /\b(\d{1,2})\.(\d{1,2})\.?(?![\d.])/,
  uebermorgen: wortRe('übermorgen'),
  morgen: wortRe('morgen'),
  heute: wortRe('heute'),
  inTagen: wortRe('in\\s+(\\d{1,2})\\s+tagen?'),
  inWochen: wortRe('in\\s+(\\d{1,2})\\s+wochen?'),
  wochentag: wortRe(`(?:nächste[nm]?\\s+)?(${TAG_ALT})`),
};

// Findet Datum + Uhrzeit + Wiederholung im Text. Gibt {datum, uhrzeit, wiederholung} zurück.
export function findeZeit(text, today) {
  const t = text.toLowerCase();
  let datum = null;
  let uhrzeit = null;
  let wiederholung = null;
  let m;

  // Uhrzeit: "14:30", "9.30 uhr", "9 uhr"
  if ((m = t.match(RE.uhrDoppelpunkt)) && Number(m[1]) <= 23 && Number(m[2]) <= 59) {
    uhrzeit = `${m[1].padStart(2, '0')}:${m[2]}`;
  } else if ((m = t.match(RE.uhrWort)) && Number(m[2]) <= 23) {
    uhrzeit = `${m[2].padStart(2, '0')}:${m[3] || '00'}`;
  }

  // Wiederholungen zuerst — "jeden montag" soll kein Einzeldatum werden.
  if (RE.taeglich.test(t)) {
    wiederholung = 'daily';
  } else if (RE.werktags.test(t)) {
    wiederholung = 'workdays';
  } else if (RE.wochenende.test(t)) {
    wiederholung = 'weekend';
  } else if ((m = t.match(RE.woechentlich))) {
    const codes = [WOCHENTAGE[m[2]]];
    for (const w of t.matchAll(RE.weitererTag)) {
      const c = WOCHENTAGE[w[1]];
      if (c && !codes.includes(c)) codes.push(c);
    }
    wiederholung = `weekly:${DOW_CODES.filter((c) => codes.includes(c)).join(',')}`;
  } else if ((m = t.match(RE.monatlich))) {
    wiederholung = `monthly:${m[2] ? Number(m[2]) : 1}`;
  }

  if (!wiederholung) {
    // Volles Datum: 23.09.26 / 23.09.2026
    if ((m = text.match(RE.datumVoll))) {
      const [tag, monat] = [Number(m[1]), Number(m[2])];
      let jahr = Number(m[3]);
      if (jahr < 100) jahr += 2000;
      if (monat >= 1 && monat <= 12 && tag >= 1 && tag <= daysInMonth(jahr, monat)) {
        datum = `${jahr}-${String(monat).padStart(2, '0')}-${String(tag).padStart(2, '0')}`;
      }
    }
    // Datum ohne Jahr: "23.09." / "am 23.9"
    if (!datum && (m = text.match(RE.datumOhneJahr))) {
      const [tag, monat] = [Number(m[1]), Number(m[2])];
      if (monat >= 1 && monat <= 12 && tag >= 1 && tag <= 31) {
        datum = naechstesDatum(tag, monat, today);
      }
    }
    if (!datum && RE.uebermorgen.test(t)) datum = addDays(today, 2);
    if (!datum && RE.morgen.test(t)) datum = addDays(today, 1);
    if (!datum && RE.heute.test(t)) datum = today;
    if (!datum && (m = t.match(RE.inTagen))) datum = addDays(today, Number(m[2]));
    if (!datum && (m = t.match(RE.inWochen))) datum = addDays(today, Number(m[2]) * 7);
    if (!datum && (m = t.match(RE.wochentag))) datum = naechsterWochentag(WOCHENTAGE[m[2]], today);
  }

  return { datum, uhrzeit, wiederholung };
}

const TERMIN_RE = wortRe('termin|arzt|ärztin|zahnarzt|orthopäde|orthopädin|physio|friseur|treffen|meeting|besprechung|verabredet|date|geburtstag|feier|konzert|untersuchung|impfung|prüfung|eingeladen|besuch');
const FRIST_RE = wortRe('frist|deadline|abgeben|abgabe|spätestens|fällig|kündigen|kündigung|einreichen|bezahlen bis|zahlen bis|verlängern bis|bewerbungsfrist');
const TODO_RE = wortRe('muss|müssen|erledigen|kaufen|einkaufen|besorgen|anrufen|zurückrufen|abholen|nicht vergessen|dran denken|waschen|putzen|aufräumen|reparieren|buchen|bestellen|überweisen|zahlen|beantragen|ausfüllen|drucken|packen|vorbereiten|schreiben an|mail an|antworten|to.?do');
const ZIEL_RE = wortRe('ziel|ich will (?:bis|in|dieses)|erreichen|schaffen bis|vision');
const GLAUBE_RE = /^(ich bin |ich habe es verdient|ich kann |ich vertraue|ich darf |ich lasse los|glaubenssatz)/;
const MANIFEST_RE = wortRe('manifestation|manifestiere|universum|dankbar dass ich (?:bald|schon)');
const HOWTO_RE = wortRe('how ?to|anleitung|so geht|schritt für schritt|rezept|vorgehen:');
const THEORIE_RE = wortRe('theorie|these|hypothese|modell:|erklärt warum');
const ERKENNTNIS_RE = wortRe('erkenntnis|erkannt|einsicht|gelernt|aufgefallen|klar ?geworden|verstanden dass|realisiert|begriffen');
const WISSEN_RE = wortRe('wusstest du|fakt|studie|laut|bedeutet|heißt übersetzt|funktioniert so');
const IDEE_RE = wortRe('idee|einfall|man könnte|was wäre wenn|app.?idee|geschäftsidee|projektidee');
const BIS_RE = wortRe('bis');

// Typ raten. Reihenfolge: Struktur (Wiederholung/Datum) schlägt Wortlisten.
export function rateTyp(text, { datum, wiederholung }) {
  const t = text.toLowerCase().trim();
  if (wiederholung) return 'routine';
  if (FRIST_RE.test(t) || (BIS_RE.test(t) && datum)) return 'frist';
  if (TERMIN_RE.test(t) && datum) return 'termin';
  if (IDEE_RE.test(t)) return 'idee';
  if (GLAUBE_RE.test(t)) return 'glaubenssatz';
  if (MANIFEST_RE.test(t)) return 'manifestation';
  if (HOWTO_RE.test(t)) return 'howto';
  if (THEORIE_RE.test(t)) return 'theorie';
  if (ERKENNTNIS_RE.test(t)) return 'erkenntnis';
  if (ZIEL_RE.test(t)) return 'ziel';
  if (TODO_RE.test(t)) return 'todo';
  if (WISSEN_RE.test(t)) return 'wissen';
  if (TERMIN_RE.test(t)) return 'termin';
  if (datum) return 'termin';
  return 'gedanke';
}

// Titel = erster Satz, auf 60 Zeichen gekürzt.
export function macheTitel(text) {
  const ersterSatz = text.trim().split(/(?<=[.!?])\s+|\n/)[0].trim().replace(/[.!?:]+$/, '');
  if (ersterSatz.length <= 60) return ersterSatz || 'Gedanke';
  const gekuerzt = ersterSatz.slice(0, 60);
  const letztesLeer = gekuerzt.lastIndexOf(' ');
  return `${gekuerzt.slice(0, letztesLeer > 30 ? letztesLeer : 60).trim()}…`;
}

// Einfache Schlagworte: häufige, nicht triviale Wörter.
export function macheTags(text, max = 4) {
  const woerter = text.toLowerCase().normalize('NFC').match(/[a-zäöüß]{4,}/g) || [];
  const zaehler = new Map();
  for (const w of woerter) {
    if (STOPWORDS.has(w)) continue;
    zaehler.set(w, (zaehler.get(w) || 0) + 1);
  }
  return [...zaehler.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, max)
    .map(([w]) => w);
}

// Komplette Heuristik-Einsortierung einer Roheingabe.
export function parseCapture(text, today) {
  const zeit = findeZeit(text, today);
  const typ = rateTyp(text, zeit);
  const dringend = /\b(wichtig|dringend|unbedingt|sofort|asap)\b|!!!/i.test(text);
  let prio = 0;
  if (typ === 'todo' || typ === 'frist') prio = dringend ? 3 : 1;
  else if (dringend) prio = 2;
  // Ein erkanntes Datum gehört nur zu zeitigen Typen — eine Idee "für 2026" bekommt keinen Termin.
  const zeitTyp = ['termin', 'frist', 'todo'].includes(typ);
  return {
    titel: macheTitel(text),
    text: text.trim(),
    typ,
    tags: macheTags(text),
    datum: zeitTyp && zeit.datum && isDateStr(zeit.datum) ? zeit.datum : null,
    uhrzeit: zeitTyp ? zeit.uhrzeit : null,
    wiederholung: typ === 'routine' ? zeit.wiederholung : null,
    prio,
  };
}
