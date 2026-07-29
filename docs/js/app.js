// Die Oberfläche: drei Seiten (Eingeben · Heute · Gedächtnis), eine Detail-Ansicht
// und der rote Faden dazwischen. Alle Inhalte laufen über el()/textContent — nie innerHTML.

import { el, leere, haengeAn } from './el.js';
import { TYPES, STATUS, TYPE_KEYS } from './types.js';
import {
  todayStr, fmtLang, fmtKurz, fmtRelativ, fmtPunkt, recurrenceLabel, isDateStr, isTimeStr, isValidRecurrence,
} from './dates.js';
import { composeToday } from './today.js';
import { suche, hubs, zufall, tagVerwandte } from './search.js';
import { findeGedanke, linksVon, istSichtbar } from './model.js';
import { aiBereit } from './brain.js';
import * as store from './store.js';
import { renderSetup, renderEinstellungen } from './setup.js';

const appEl = document.getElementById('app');
const viewEl = document.getElementById('view');
const setupRoot = document.getElementById('setup-root');
const modalRoot = document.getElementById('modal-root');
const toastRoot = document.getElementById('toast-root');

// ---- Kleinkram -----------------------------------------------------------

function typChip(typ) {
  const info = TYPES[typ] || TYPES.gedanke;
  return el('span', { class: 'chip', style: { '--chipfarbe': info.farbe } }, `${info.emoji} ${info.label}`);
}

function toast(text, { aktionText, aktion, dauer = 4500 } = {}) {
  // Kein Toast-Stapel: einfache Meldungen ersetzen sich, Undo-Toasts bleiben (max. 2).
  for (const alt of toastRoot.querySelectorAll('.toast:not(.mit-aktion)')) alt.remove();
  const mitAktion = toastRoot.querySelectorAll('.toast.mit-aktion');
  if (aktionText && mitAktion.length >= 2) mitAktion[0].remove();
  const t = el('div', { class: `toast${aktionText ? ' mit-aktion' : ''}` }, text,
    aktionText ? el('button', { onclick: () => { aktion?.(); t.remove(); } }, aktionText) : null);
  toastRoot.append(t);
  setTimeout(() => t.remove(), dauer);
}

function modal(inhalt) {
  const hintergrund = el('div', { class: 'modal-hintergrund', onclick: (e) => { if (e.target === hintergrund) schliessen(); } },
    el('div', { class: 'modal' }, inhalt));
  const schliessen = () => hintergrund.remove();
  modalRoot.append(hintergrund);
  return schliessen;
}

function wannLabel(t, heute) {
  if (!t.datum) return null;
  const rel = fmtRelativ(t.datum, heute);
  const uhr = t.uhrzeit ? `, ${t.uhrzeit} Uhr` : '';
  return `${rel} · ${fmtKurz(t.datum)}${uhr}`;
}

// ---- Router --------------------------------------------------------------

let bearbeitungOffen = false;

function route() {
  const h = location.hash.replace(/^#\/?/, '');
  if (h.startsWith('g/')) return { seite: 'gedanke', id: decodeURIComponent(h.slice(2)) };
  if (['eingeben', 'heute', 'gedaechtnis'].includes(h)) return { seite: h };
  return { seite: 'heute' };
}

function geheZu(pfad) {
  location.hash = pfad;
}

let renderGeplant = false;
function rerender() {
  if (renderGeplant || bearbeitungOffen) return;
  renderGeplant = true;
  requestAnimationFrame(() => {
    renderGeplant = false;
    render();
  });
}

function render() {
  const r = route();
  // Eingaben über Re-Renders retten (Sync-Ereignisse sollen nie Getipptes löschen).
  const stash = {};
  for (const id of ['eingabe-text', 'suche-input']) {
    const feld = document.getElementById(id);
    if (feld) stash[id] = { wert: feld.value, fokus: document.activeElement === feld, start: feld.selectionStart, ende: feld.selectionEnd };
  }

  for (const a of document.querySelectorAll('#tabbar a')) {
    a.classList.toggle('aktiv', a.dataset.tab === r.seite || (r.seite === 'gedanke' && a.dataset.tab === 'gedaechtnis'));
  }

  leere(viewEl);
  if (r.seite === 'eingeben') renderEingeben();
  else if (r.seite === 'gedaechtnis') renderGedaechtnis();
  else if (r.seite === 'gedanke') renderGedanke(r.id);
  else renderHeute();

  for (const [id, s] of Object.entries(stash)) {
    const feld = document.getElementById(id);
    if (feld) {
      feld.value = s.wert;
      if (s.fokus) { feld.focus(); try { feld.setSelectionRange(s.start, s.ende); } catch { /* egal */ } }
    }
  }
}

// ---- Seite: Eingeben -----------------------------------------------------

const sitzung = []; // ids der in dieser Sitzung erfassten Gedanken (neueste zuerst)

function renderEingeben() {
  const textfeld = el('textarea', {
    id: 'eingabe-text',
    placeholder: 'Wirf alles hier rein — Termine, Ideen, To-dos, Gedanken, Erkenntnisse …\n\n„zahnarzt 23.09. 14:30“ · „jeden montag joggen“ · „idee: …“',
    enterkeyhint: 'send',
    onkeydown: (e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) absenden(); },
  });

  const absenden = async () => {
    const text = textfeld.value.trim();
    if (!text) return;
    textfeld.value = '';
    textfeld.focus();
    const gedanke = await store.erfasse(text);
    if (gedanke) {
      sitzung.unshift(gedanke.id);
      toast('Gemerkt ✓');
      rerender();
    }
  };

  const merken = el('button', { class: 'primaer', onclick: absenden }, 'Merken');

  // Sprach-Eingabe, wo der Browser sie kann.
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  let mikro = null;
  if (SR) {
    let erkenner = null;
    mikro = el('button', {
      class: 'sekundaer', title: 'Diktieren',
      onclick: () => {
        if (erkenner) { erkenner.stop(); return; }
        erkenner = new SR();
        erkenner.lang = 'de-DE';
        erkenner.interimResults = false;
        erkenner.continuous = true;
        mikro.classList.add('aufnahme');
        mikro.textContent = '⏹';
        erkenner.onresult = (e) => {
          const stueck = [...e.results].slice(e.resultIndex).map((r) => r[0].transcript).join(' ');
          textfeld.value = `${textfeld.value}${textfeld.value && !textfeld.value.endsWith(' ') ? ' ' : ''}${stueck}`;
        };
        erkenner.onend = () => { erkenner = null; mikro.classList.remove('aufnahme'); mikro.textContent = '🎤'; };
        erkenner.onerror = erkenner.onend;
        erkenner.start();
      },
    }, '🎤');
  }

  const unsortiert = store.anzahlUnsortiert();
  const kiInfo = [];
  if (!aiBereit(store.store.cfg)) {
    kiInfo.push(el('div', { class: 'karte', style: { '--i': 2 } },
      el('div', { class: 'leise' }, '🤖 Claude ist noch nicht verbunden — alles wird gespeichert und einfach einsortiert. Trage in ⚙️ deinen API-Schlüssel ein, dann sortiert Claude auch alles Bisherige nach.')));
  } else if (unsortiert > 0 && !store.store.ki.laufend) {
    kiInfo.push(el('div', { class: 'karte', style: { '--i': 2 } },
      el('div', { class: 'ki-status' }, `${unsortiert} Gedanke${unsortiert === 1 ? '' : 'n'} noch nicht einsortiert.`),
      el('div', { class: 'setup-nav' },
        el('button', { class: 'sekundaer', onclick: () => { store.sortiereNach(); toast('Claude sortiert nach …'); } }, '🧠 Nachsortieren')),
      store.store.ki.fehler ? el('p', { class: 'leise' }, `Zuletzt: ${store.store.ki.fehler}`) : null,
    ));
  }

  haengeAn(viewEl, 
    el('h1', { class: 'seite-titel' }, 'Was hast du im Kopf?'),
    el('p', { class: 'seite-unter' }, 'Einfach reinschreiben, wie es kommt — sortiert wird für dich.'),
    el('div', { class: 'eingabe-box' },
      textfeld,
      el('div', { class: 'eingabe-aktionen' }, mikro, merken),
    ),
    kiInfo,
    sitzung.length ? el('h3', { class: 'verstanden-titel karte-los leise fett' }, 'Gerade gemerkt') : null,
    sitzung.map((id, i) => verstandenKarte(id, i)),
  );
  if (!sitzung.length) setTimeout(() => textfeld.focus(), 60);
}

// Zeigt, was aus einer Eingabe geworden ist — und morpht, sobald Claude fertig ist.
function verstandenKarte(id, i) {
  const doc = store.store.doc;
  const heute = todayStr();
  const t = findeGedanke(doc, id);
  if (!t) return null;

  const teile = [];

  if (t.status === STATUS.ZUSAMMENGELEGT && t.mergedInto) {
    const ziel = findeGedanke(doc, t.mergedInto);
    if (ziel) {
      teile.push(gedankenZeile(ziel, heute, { unter: `➕ ergänzt in „${ziel.titel}“` }));
    }
  } else {
    const geschwister = doc.thoughts.filter((x) => x.origin === id && istSichtbar(x));
    teile.push(gedankenZeile(t, heute));
    for (const g of geschwister) teile.push(gedankenZeile(g, heute));
    if (geschwister.length) {
      teile.unshift(el('div', { class: 'leise klein' }, `In ${1 + geschwister.length} Gedanken zerlegt:`));
    }
  }

  let status = null;
  if (!t.enriched) {
    if (store.store.ki.laufend || (aiBereit(store.store.cfg) && t.enrichAttempts < 3 && navigator.onLine)) {
      status = el('div', { class: 'ki-status' }, el('span', { class: 'spinner' }), 'Claude sortiert ein & verknüpft …');
    } else if (aiBereit(store.store.cfg)) {
      status = el('div', { class: 'ki-status' }, '⚠️ Einsortieren hat nicht geklappt — oben „Nachsortieren“ drücken.');
    } else {
      status = el('div', { class: 'ki-status' }, 'Gespeichert ✓ (einfach einsortiert, ohne KI)');
    }
  } else {
    const anzahlLinks = linksVon(doc, t.status === STATUS.ZUSAMMENGELEGT ? t.mergedInto : t.id).length;
    status = el('div', { class: 'ki-status' }, `✓ einsortiert${anzahlLinks ? ` · mit ${anzahlLinks} Gedanke${anzahlLinks === 1 ? 'n' : 'n'} verknüpft` : ''}`);
  }

  return el('div', { class: 'karte', style: { '--i': Math.min(i, 5) } }, teile, status);
}

// ---- Seite: Heute --------------------------------------------------------

function karteMit(kopf, inhalt, { klasse = '', i = 0 } = {}) {
  return el('section', { class: `karte ${klasse}`, style: { '--i': i } }, kopf, inhalt);
}

function gedankenZeile(t, heute, { unter = null, check = null } = {}) {
  const info = TYPES[t.typ] || TYPES.gedanke;
  const wann = wannLabel(t, heute);
  const unterZeile = unter ?? [
    `${info.emoji} ${info.label}`,
    wann,
    t.wiederholung ? recurrenceLabel(t.wiederholung) : null,
  ].filter(Boolean).join(' · ');
  return el('div', {
    class: `zeile${t.status === STATUS.ERLEDIGT ? ' erledigt' : ''}`,
    onclick: () => geheZu(`/g/${t.id}`),
  },
  check,
  el('div', { class: 'mitte' },
    el('div', { class: 'titel' }, t.titel),
    unterZeile ? el('div', { class: 'unter' }, unterZeile) : null,
  ));
}

function checkKnopf(an, beiKlick) {
  return el('button', {
    class: `check${an ? ' an' : ''}`,
    'aria-label': an ? 'als offen markieren' : 'erledigt',
    onclick: (e) => { e.stopPropagation(); beiKlick(); },
  }, '✓');
}

function erledigeMitUndo(t) {
  store.setzeStatus(t.id, STATUS.ERLEDIGT);
  toast(`„${t.titel.slice(0, 28)}${t.titel.length > 28 ? '…' : ''}“ erledigt`, {
    aktionText: 'Rückgängig',
    aktion: () => store.setzeStatus(t.id, STATUS.OFFEN),
    dauer: 5000,
  });
}

function renderHeute() {
  const doc = store.store.doc;
  const heute = todayStr();
  const lage = composeToday(doc, heute);
  let i = 0;

  haengeAn(viewEl, 
    el('h1', { class: 'seite-titel' }, fmtLang(heute)),
    el('p', { class: 'seite-unter' }, 'Alles, woran du heute denken musst — mehr nicht.'),
  );

  const irgendwas = doc.thoughts.some(istSichtbar);
  if (!irgendwas) {
    haengeAn(viewEl, el('div', { class: 'leerstand karte' },
      el('div', { class: 'gross' }, '🌱'),
      el('p', {}, el('strong', {}, 'Dein Zweitgedächtnis ist bereit.'), el('br'), 'Wirf unter ✍️ Eingeben den ersten Gedanken rein — einen Termin, eine Idee, irgendwas. Ab dann vergisst hier niemand mehr etwas.'),
      el('button', { class: 'primaer', onclick: () => geheZu('/eingeben') }, 'Ersten Gedanken merken'),
    ));
    return;
  }

  // Warnungen des Plans
  if (lage.warnungen.length) {
    haengeAn(viewEl, karteMit(null, lage.warnungen.map((w) => el('div', { class: 'warnung' }, `⚠️ ${w}`)), { i: i++ }));
  }

  // Überfällig — das Kernversprechen: nichts rutscht durch.
  if (lage.ueberfaellig.length) {
    haengeAn(viewEl, karteMit(
      el('h3', {}, '❗ Nicht vergessen — überfällig'),
      lage.ueberfaellig.map(({ gedanke, seitTagen }) => gedankenZeile(gedanke, heute, {
        unter: `${TYPES[gedanke.typ].emoji} seit ${seitTagen} Tag${seitTagen === 1 ? '' : 'en'} überfällig`,
        check: checkKnopf(false, () => erledigeMitUndo(gedanke)),
      })),
      { klasse: 'ueberfaellig-karte', i: i++ },
    ));
  }

  // Termine heute + nächster Termin
  if (lage.termineHeute.length) {
    haengeAn(viewEl, karteMit(
      el('h3', {}, '📅 Heute'),
      lage.termineHeute.map((t) => gedankenZeile(t, heute, { unter: t.uhrzeit ? `${t.uhrzeit} Uhr` : 'heute' })),
      { i: i++ },
    ));
  }
  if (lage.naechsterTermin) {
    const { gedanke, relativ } = lage.naechsterTermin;
    const weitere = lage.kommendeTermine.slice(1);
    let offen = false;
    const liste = el('div', { hidden: true });
    const aufklappen = () => {
      if (!weitere.length) { geheZu(`/g/${gedanke.id}`); return; }
      offen = !offen;
      liste.hidden = !offen;
      mehr.textContent = offen ? 'weniger anzeigen' : mehrLabel;
      if (offen && !liste.childElementCount) {
        liste.append(...weitere.map((k) => gedankenZeile(k.gedanke, heute)));
      }
    };
    const kopfzeile = el('div', { class: 'termin-gross', onclick: aufklappen },
      el('span', { class: 'wann' }, relativ),
      el('span', { class: 'was' }, gedanke.titel),
      el('span', { class: 'leise klein' }, `${fmtKurz(gedanke.datum)}${gedanke.uhrzeit ? ` · ${gedanke.uhrzeit} Uhr` : ''}`));
    const mehrLabel = weitere.length === 1 ? '1 weiteren Termin anzeigen' : `${weitere.length} weitere Termine anzeigen`;
    const mehr = el('button', { class: 'zurueck', style: { padding: '4px' }, onclick: aufklappen }, mehrLabel);
    haengeAn(viewEl, karteMit(
      el('h3', {}, '📅 Nächster Termin'),
      [kopfzeile, liste, weitere.length ? mehr : null],
      { i: i++ },
    ));
  }

  // Fristen mit Countdown
  const naheFristen = lage.fristen.filter((f) => f.nah);
  if (naheFristen.length) {
    haengeAn(viewEl, karteMit(
      el('h3', {}, '⏳ Fristen ', lage.fristen.length > naheFristen.length ? el('span', { class: 'zaehler' }, `(+${lage.fristen.length - naheFristen.length} spätere)`) : null),
      naheFristen.map((f) => el('div', { class: 'zeile', onclick: () => geheZu(`/g/${f.gedanke.id}`) },
        checkKnopf(false, () => erledigeMitUndo(f.gedanke)),
        el('div', { class: 'mitte' },
          el('div', { class: 'titel' }, f.gedanke.titel),
          el('div', { class: 'unter' }, fmtKurz(f.gedanke.datum))),
        el('span', { class: `badge${f.inTagen <= 2 ? ' rot' : ''}` }, f.inTagen === 0 ? 'HEUTE' : `noch ${f.inTagen} Tag${f.inTagen === 1 ? '' : 'e'}`),
      )),
      { i: i++ },
    ));
  }

  // Fokus: Heute wichtig
  const fokusInhalt = [];
  for (const f of lage.fokus) {
    fokusInhalt.push(el('div', { class: 'zeile', onclick: () => geheZu(`/g/${f.gedanke.id}`) },
      checkKnopf(false, () => erledigeMitUndo(f.gedanke)),
      el('div', { class: 'mitte' },
        el('div', { class: 'titel' }, f.gedanke.titel),
        el('div', { class: 'unter fokus-grund' }, f.grund)),
    ));
  }
  if (lage.planHinweis) fokusInhalt.push(el('p', { class: 'hinweis-text' }, `💬 ${lage.planHinweis}`));
  if (lage.planFehlt && aiBereit(store.store.cfg) && (lage.todosOffen.length || lage.fristen.length)) {
    fokusInhalt.push(el('div', { class: 'ki-status' }, el('span', { class: 'spinner' }), 'Claude denkt deinen Tag durch …'));
    store.planeTagesplan();
  }
  const restTodos = lage.todosOffen.filter((t) => !lage.fokus.some((f) => f.id === t.id));
  if (restTodos.length) {
    let offen = false;
    const liste = el('div', { hidden: true }, restTodos.map((t) => gedankenZeile(t, heute, {
      check: checkKnopf(false, () => erledigeMitUndo(t)),
    })));
    const restLabel = restTodos.length === 1 ? '1 weitere Aufgabe anzeigen' : `${restTodos.length} weitere Aufgaben anzeigen`;
    const schalter = el('button', { class: 'zurueck', style: { padding: '4px' }, onclick: () => { offen = !offen; liste.hidden = !offen; schalter.textContent = offen ? 'weniger anzeigen' : restLabel; } }, restLabel);
    fokusInhalt.push(liste, schalter);
  }
  if (fokusInhalt.length) {
    haengeAn(viewEl, karteMit(
      el('h3', {}, '🎯 Heute wichtig ', lage.planQuelle === 'ki' ? el('span', { class: 'zaehler' }, '· von Claude geplant') : null),
      fokusInhalt,
      { i: i++ },
    ));
  }

  // Routinen heute
  if (lage.routinen.length) {
    haengeAn(viewEl, karteMit(
      el('h3', {}, '🔁 Heute dran'),
      lage.routinen.map(({ gedanke, erledigt }) => el('div', { class: `zeile${erledigt ? ' erledigt' : ''}`, onclick: () => geheZu(`/g/${gedanke.id}`) },
        checkKnopf(erledigt, () => {
          store.hakeRoutineAb(gedanke.id, !erledigt);
          if (!erledigt) toast('Routine erledigt ✓', { aktionText: 'Rückgängig', aktion: () => store.hakeRoutineAb(gedanke.id, false), dauer: 5000 });
        }),
        el('div', { class: 'mitte' },
          el('div', { class: 'titel' }, gedanke.titel),
          el('div', { class: 'unter' }, recurrenceLabel(gedanke.wiederholung))),
      )),
      { i: i++ },
    ));
  }

  // Gedanke des Tages
  if (lage.motto) {
    haengeAn(viewEl, karteMit(
      el('h3', {}, `${TYPES[lage.motto.typ].emoji} Für deinen Kopf`),
      el('p', { class: 'motto-text', onclick: () => geheZu(`/g/${lage.motto.id}`) }, `„${lage.motto.text.length > 220 ? `${lage.motto.text.slice(0, 220)}…` : lage.motto.text}“`),
      { klasse: 'motto-karte', i: i++ },
    ));
  }

  // Frisch im Kopf
  if (lage.frisch.length) {
    haengeAn(viewEl, karteMit(
      el('h3', {}, '💭 Frisch im Kopf'),
      lage.frisch.map((t) => gedankenZeile(t, heute)),
      { i: i++ },
    ));
  }
}

// ---- Seite: Gedächtnis ---------------------------------------------------

let suchModus = 'suchen'; // 'suchen' | 'fragen'
let typFilter = null;
let letzteAntwort = null;

function pfadLese() {
  try { return JSON.parse(localStorage.getItem('zg-pfad') || '[]'); } catch { return []; }
}
function pfadMerke(id) {
  const pfad = pfadLese().filter((x) => x !== id);
  pfad.push(id);
  localStorage.setItem('zg-pfad', JSON.stringify(pfad.slice(-10)));
}

function pfadLeiste() {
  const doc = store.store.doc;
  const eintraege = pfadLese().map((id) => findeGedanke(doc, id)).filter(istSichtbar);
  if (eintraege.length < 2) return null;
  return el('div', {},
    el('div', { class: 'leise klein', style: { margin: '8px 4px 0' } }, '🧵 Dein Gedankenpfad'),
    el('div', { class: 'pfad' }, eintraege.map((t) => el('button', {
      class: 'aktion-chip',
      onclick: () => geheZu(`/g/${t.id}`),
    }, `${TYPES[t.typ].emoji} ${t.titel.slice(0, 22)}${t.titel.length > 22 ? '…' : ''}`))),
  );
}

function hebeHervor(text, tokens) {
  for (const roh of tokens) {
    const idx = text.toLowerCase().indexOf(roh.toLowerCase());
    if (idx >= 0) {
      return [text.slice(0, idx), el('mark', {}, text.slice(idx, idx + roh.length)), text.slice(idx + roh.length)];
    }
  }
  return [text];
}

let sucheTimer = null;

function renderGedaechtnis() {
  const doc = store.store.doc;
  const heute = todayStr();

  const eingabeFeld = el('input', {
    id: 'suche-input',
    type: 'search',
    placeholder: suchModus === 'suchen' ? 'Durch dein Gedächtnis suchen …' : 'Frag dein Gedächtnis etwas …',
    enterkeyhint: suchModus === 'suchen' ? 'search' : 'send',
    onkeydown: (e) => { if (e.key === 'Enter' && suchModus === 'fragen') frageAbschicken(); },
    oninput: () => {
      if (suchModus !== 'suchen') return;
      clearTimeout(sucheTimer);
      sucheTimer = setTimeout(() => zeigeErgebnisse(), 180);
    },
  });

  const schalter = el('div', { class: 'modus-schalter' },
    el('button', { class: suchModus === 'suchen' ? 'aktiv' : '', onclick: () => { suchModus = 'suchen'; letzteAntwort = null; rerender(); } }, 'Suchen'),
    el('button', { class: suchModus === 'fragen' ? 'aktiv' : '', onclick: () => { suchModus = 'fragen'; rerender(); } }, 'Fragen'),
  );

  const ergebnisRaum = el('div', {});

  async function frageAbschicken() {
    const frageText = eingabeFeld.value.trim();
    if (!frageText) return;
    leere(ergebnisRaum);
    haengeAn(ergebnisRaum, el('div', { class: 'karte' }, el('div', { class: 'ki-status' }, el('span', { class: 'spinner' }), 'Dein Gedächtnis denkt nach …')));
    try {
      letzteAntwort = await store.frageGedaechtnis(frageText);
    } catch (e) {
      letzteAntwort = { antwort: `Das hat nicht geklappt: ${e.message}`, quellen: [] };
    }
    zeigeErgebnisse();
  }

  function zeigeErgebnisse() {
    leere(ergebnisRaum);
    const wert = eingabeFeld.value.trim();

    if (suchModus === 'fragen') {
      if (letzteAntwort) {
        const quellen = letzteAntwort.quellen.map((id) => findeGedanke(doc, id)).filter(istSichtbar);
        haengeAn(ergebnisRaum, el('div', { class: 'karte antwort-karte' },
          el('h3', {}, '🧠 Deine Antwort'),
          el('p', { class: 'antwort-text' }, letzteAntwort.antwort),
          quellen.length ? el('div', { class: 'chips-reihe' },
            quellen.map((q) => el('button', { class: 'aktion-chip', onclick: () => geheZu(`/g/${q.id}`) }, `${TYPES[q.typ].emoji} ${q.titel.slice(0, 26)}`)),
          ) : null,
        ));
      }
      return;
    }

    if (wert) {
      const treffer = suche(doc, wert, { typ: typFilter });
      if (!treffer.length) {
        haengeAn(ergebnisRaum, el('p', { class: 'leise', style: { padding: '12px 6px' } }, 'Nichts gefunden — probier andere Worte oder wechsle zu „Fragen“.'));
        return;
      }
      const tokens = wert.split(/\s+/).filter(Boolean);
      haengeAn(ergebnisRaum, el('div', { class: 'karte' }, treffer.map((r) => el('div', { class: 'zeile', onclick: () => geheZu(`/g/${r.gedanke.id}`) },
        el('div', { class: 'mitte' },
          el('div', { class: 'titel' }, r.gedanke.titel),
          el('div', { class: 'unter' }, hebeHervor(r.snippet, tokens))),
        typChip(r.gedanke.typ),
      ))));
      return;
    }

    // Kein Suchbegriff: Einstiege ins Gedächtnis
    haengeAn(ergebnisRaum, einstiege());
  }

  function einstiege() {
    const box = el('div', {});
    const sichtbare = doc.thoughts.filter(istSichtbar);
    if (!sichtbare.length) {
      haengeAn(box, el('div', { class: 'leerstand karte' },
        el('div', { class: 'gross' }, '🕸️'),
        el('p', {}, 'Hier wächst dein Gedankennetz. Sobald du etwas eingibst, kannst du dich hier von Gedanke zu Gedanke treiben lassen — wie im eigenen Kopf, nur ohne Vergessen.')));
      return box;
    }

    const zaehlung = new Map();
    for (const t of sichtbare) zaehlung.set(t.typ, (zaehlung.get(t.typ) || 0) + 1);

    haengeAn(box, 
      pfadLeiste(),
      el('div', { class: 'chips-reihe', style: { marginTop: '12px' } },
        el('button', {
          class: 'aktion-chip',
          onclick: () => { const z = zufall(doc); if (z) geheZu(`/g/${z.id}`); },
        }, '🎲 Zufälliger Gedanke'),
      ),
      el('div', { class: 'chips-reihe scrollbar' },
        [...zaehlung.entries()].sort((a, b) => b[1] - a[1]).map(([typ, n]) => el('button', {
          class: `aktion-chip${typFilter === typ ? ' aktiv' : ''}`,
          onclick: () => { typFilter = typFilter === typ ? null : typ; rerender(); },
        }, `${TYPES[typ].emoji} ${TYPES[typ].label} · ${n}`)),
      ),
    );

    const zeige = (titel, liste) => {
      if (!liste.length) return;
      haengeAn(box, el('div', { class: 'karte' },
        el('h3', {}, titel),
        liste.map((t) => gedankenZeile(t, heute)),
      ));
    };

    if (typFilter) {
      zeige(`${TYPES[typFilter].emoji} ${TYPES[typFilter].label}`, sichtbare
        .filter((t) => t.typ === typFilter)
        .sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : -1))
        .slice(0, 30));
    } else {
      zeige('🕑 Zuletzt gedacht', sichtbare.sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : -1)).slice(0, 6));
      zeige('🕸️ Knotenpunkte deines Netzes', hubs(doc, 5));
    }
    return box;
  }

  haengeAn(viewEl, 
    el('h1', { class: 'seite-titel' }, 'Dein Gedächtnis'),
    el('p', { class: 'seite-unter' }, suchModus === 'suchen' ? 'Stöbere wie im eigenen Kopf — ein Gedanke führt zum nächsten.' : 'Stell eine Frage — beantwortet wird sie aus deinen eigenen Gedanken.'),
    el('div', { class: 'suchleiste' }, eingabeFeld, schalter),
    suchModus === 'fragen' ? el('div', { class: 'eingabe-aktionen', style: { margin: '4px 0' } }, el('button', { class: 'primaer', onclick: frageAbschicken }, 'Fragen')) : null,
    ergebnisRaum,
  );
  zeigeErgebnisse();
}

// ---- Seite: Gedanke (Detail) --------------------------------------------

function renderGedanke(id) {
  const doc = store.store.doc;
  const heute = todayStr();
  let t = findeGedanke(doc, id);
  if (t && t.status === STATUS.ZUSAMMENGELEGT && t.mergedInto) t = findeGedanke(doc, t.mergedInto);
  if (!t) {
    haengeAn(viewEl, el('p', { class: 'leise', style: { padding: '20px' } }, 'Diesen Gedanken gibt es nicht (mehr).'));
    return;
  }
  pfadMerke(t.id);

  const info = TYPES[t.typ] || TYPES.gedanke;
  const wann = wannLabel(t, heute);

  const kopf = el('div', {},
    el('button', { class: 'zurueck', onclick: () => history.length > 1 ? history.back() : geheZu('/gedaechtnis') }, '← zurück'),
    el('h1', { class: 'seite-titel', style: { marginTop: '2px' } }, t.titel),
    el('div', { class: 'detail-meta' },
      typChip(t.typ),
      wann ? el('span', { class: 'badge' }, wann) : null,
      t.wiederholung ? el('span', { class: 'badge' }, recurrenceLabel(t.wiederholung)) : null,
      t.prio >= 2 ? el('span', { class: 'badge rot' }, t.prio === 3 ? 'brennt' : 'wichtig') : null,
      t.status === STATUS.ERLEDIGT ? el('span', { class: 'badge' }, '✓ erledigt') : null,
    ),
  );

  const inhalt = el('div', { class: 'karte', style: { '--i': 0 } },
    el('p', { class: 'detail-text' }, t.text),
    t.tags.length ? el('div', {}, t.tags.map((tag) => el('span', { class: 'tagchip' }, `#${tag}`))) : null,
    el('p', { class: 'leise klein' }, `gemerkt am ${fmtPunkt(t.createdAt.slice(0, 10))}${t.raw && t.raw !== t.text ? ` · Original: „${t.raw.slice(0, 120)}${t.raw.length > 120 ? '…' : ''}“` : ''}`),
  );

  const erledigbar = ['todo', 'frist', 'termin'].includes(t.typ);
  const aktionen = el('div', { class: 'detail-aktionen' },
    erledigbar && t.status === STATUS.OFFEN ? el('button', { class: 'sekundaer', onclick: () => { erledigeMitUndo(t); rerender(); } }, '✓ Erledigt') : null,
    t.status === STATUS.ERLEDIGT ? el('button', { class: 'sekundaer', onclick: () => { store.setzeStatus(t.id, STATUS.OFFEN); rerender(); } }, '↩️ Wieder öffnen') : null,
    el('button', { class: 'sekundaer', onclick: () => bearbeiten(t) }, '✏️ Bearbeiten'),
    aiBereit(store.store.cfg) ? el('button', {
      class: 'sekundaer',
      onclick: async (e) => {
        e.target.disabled = true;
        e.target.textContent = '🕸️ verknüpft …';
        try {
          const n = await store.verknuepfeNeu(t.id);
          toast(n ? `${n} neue Verknüpfung${n === 1 ? '' : 'en'} gefunden` : 'Keine neuen Verknüpfungen gefunden');
        } catch (fehler) { toast(`Hat nicht geklappt: ${fehler.message}`); }
        rerender();
      },
    }, '🕸️ Neu verknüpfen') : null,
    el('button', {
      class: 'sekundaer gefahr',
      onclick: () => {
        store.setzeStatus(t.id, STATUS.ARCHIVIERT);
        toast('Ins Archiv gelegt', { aktionText: 'Rückgängig', aktion: () => store.setzeStatus(t.id, STATUS.OFFEN), dauer: 6000 });
        geheZu('/gedaechtnis');
      },
    }, '🗄️ Archivieren'),
  );

  // Assoziationen: "Dazu fällt dir ein"
  const verbunden = linksVon(doc, t.id);
  const assoziationen = verbunden.length ? el('div', { class: 'karte', style: { '--i': 1 } },
    el('h3', {}, '🕸️ Dazu fällt dir ein'),
    verbunden.map(({ gedanke, grund }) => el('div', { class: 'zeile assoziation', onclick: () => geheZu(`/g/${gedanke.id}`) },
      el('div', { class: 'mitte' },
        el('div', { class: 'titel' }, gedanke.titel),
        grund ? el('div', { class: 'grund' }, grund) : null),
      typChip(gedanke.typ),
    )),
  ) : null;

  const verwandte = tagVerwandte(doc, t, { ausser: new Set(verbunden.map((v) => v.gedanke.id)) });
  const verwandtKarte = verwandte.length ? el('div', { class: 'karte', style: { '--i': 2 } },
    el('h3', {}, '💭 Außerdem im Kopf dazu'),
    verwandte.map(({ gedanke }) => gedankenZeile(gedanke, heute)),
  ) : null;

  haengeAn(viewEl, kopf, inhalt, aktionen, assoziationen, verwandtKarte, pfadLeiste());
}

function bearbeiten(t) {
  bearbeitungOffen = true;
  const felder = {
    titel: el('input', { value: t.titel }),
    text: el('textarea', {}, t.text),
    typ: el('select', {}, TYPE_KEYS.map((k) => el('option', { value: k, selected: t.typ === k }, `${TYPES[k].emoji} ${TYPES[k].label}`))),
    datum: el('input', { type: 'date', value: t.datum || '' }),
    uhrzeit: el('input', { type: 'time', value: t.uhrzeit || '' }),
    wiederholung: el('input', { value: t.wiederholung || '', placeholder: 'z. B. daily, weekly:mo,do' }),
    prio: el('select', {}, [0, 1, 2, 3].map((p) => el('option', { value: p, selected: t.prio === p }, ['0 · irgendwann', '1 · normal', '2 · wichtig', '3 · brennt'][p]))),
    tags: el('input', { value: t.tags.join(', '), placeholder: 'tag1, tag2' }),
  };
  const st = el('div', { class: 'setup-status' });
  const schliessen = modal(el('div', {},
    el('h2', {}, '✏️ Gedanken bearbeiten'),
    el('div', { class: 'formular' },
      el('label', {}, 'Titel', felder.titel),
      el('label', {}, 'Text', felder.text),
      el('label', {}, 'Typ', felder.typ),
      el('div', { class: 'nebeneinander' },
        el('label', {}, 'Datum', felder.datum),
        el('label', {}, 'Uhrzeit', felder.uhrzeit)),
      el('div', { class: 'nebeneinander' },
        el('label', {}, 'Wiederholung', felder.wiederholung),
        el('label', {}, 'Priorität', felder.prio)),
      el('label', {}, 'Tags', felder.tags),
    ),
    st,
    el('div', { class: 'setup-nav' },
      el('button', {
        class: 'primaer',
        onclick: async () => {
          const wiederholung = felder.wiederholung.value.trim();
          if (wiederholung && !isValidRecurrence(wiederholung)) {
            st.className = 'setup-status problem';
            st.textContent = 'Wiederholung nicht verstanden — z. B. daily, workdays, weekly:mo,do, monthly:15';
            return;
          }
          await store.bearbeiteGedanke(t.id, {
            titel: felder.titel.value.trim() || t.titel,
            text: felder.text.value.trim() || t.text,
            typ: felder.typ.value,
            datum: isDateStr(felder.datum.value) ? felder.datum.value : null,
            uhrzeit: isTimeStr(felder.uhrzeit.value) ? felder.uhrzeit.value : null,
            wiederholung: wiederholung || null,
            prio: Number(felder.prio.value),
            tags: felder.tags.value.split(',').map((x) => x.trim().toLowerCase()).filter(Boolean).slice(0, 10),
          });
          bearbeitungOffen = false;
          schliessen();
          rerender();
        },
      }, 'Speichern'),
      el('button', { class: 'sekundaer', onclick: () => { bearbeitungOffen = false; schliessen(); } }, 'Abbrechen'),
    ),
  ));
}

// ---- Sync-Anzeige & Einstellungen ---------------------------------------

const syncPunkt = document.getElementById('sync-punkt');

function aktualisiereSyncPunkt() {
  const s = store.store.sync;
  syncPunkt.className = `sync-punkt ${s.zustand}`;
}

document.getElementById('sync-knopf').addEventListener('click', () => {
  const s = store.store.sync;
  const texte = {
    ok: `Alles gesichert ✓${s.zuletzt ? ` (zuletzt ${s.zuletzt.slice(11, 16)} Uhr)` : ''}`,
    ausstehend: 'Änderungen werden gleich gesichert …',
    laedt: 'Synchronisiere …',
    offline: 'Offline — alles bleibt lokal gespeichert und wird nachgereicht.',
    fehler: `Sync-Problem: ${s.fehler || 'unbekannt'}`,
    lokal: 'Noch kein Daten-Repo verbunden.',
  };
  toast(texte[s.zustand] || s.zustand);
  store.synchronisiere();
});

document.getElementById('einstellungen-knopf').addEventListener('click', () => {
  const schliessen = modal(el('div', {}));
  const modalInhalt = modalRoot.querySelector('.modal');
  leere(modalInhalt).append(renderEinstellungen(schliessen, {
    beiGespeichert: () => {
      store.store.cfg = store.ladeConfig();
      store.synchronisiere();
      store.sortiereNach();
      rerender();
    },
  }));
});

// ---- Start ---------------------------------------------------------------

async function start() {
  if (!store.setupFertig()) {
    setupRoot.hidden = false;
    renderSetup(setupRoot, () => {
      setupRoot.hidden = true;
      appEl.hidden = false;
      store.store.cfg = store.ladeConfig();
      store.init();
      geheZu('/heute');
      render();
    });
    return;
  }
  appEl.hidden = false;
  await store.init();
  render();
}

window.addEventListener('hashchange', render);
store.on('change', rerender);
store.on('sync', aktualisiereSyncPunkt);
store.on('ki', rerender);
store.on('planFertig', rerender);
store.on('gross', ({ groesse }) => toast(`Hinweis: dein Gedächtnis ist ${(groesse / 1024).toFixed(0)} KB groß — noch alles gut, bei ~1 MB melde dich für Archiv-Aufteilung.`, { dauer: 8000 }));
store.on('angereichert', () => rerender());

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => navigator.serviceWorker.register('./sw.js').catch(() => {}));
}

start();
