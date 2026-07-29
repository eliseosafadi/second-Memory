// Der Speicher-Kern: hält das Gedächtnis-Dokument im Arbeitsspeicher, sichert es
// sofort in IndexedDB (offline-first — nichts geht je verloren) und synchronisiert
// es debounced ins private GitHub-Repo. Außerdem: KI-Warteschlange fürs Einsortieren
// und die Tagesplan-Erzeugung.

import {
  leeresDokument, repariere, mergeDocs, serialisiere, neuerGedanke,
  applyEnrichment, findeGedanke, nowIso, addLink,
} from './model.js';
import { parseCapture } from './heuristics.js';
import { kandidatenFuer, retrieval, suche } from './search.js';
import { todayStr, daysBetween } from './dates.js';
import { planFingerprint, ueberfaellige, offeneTodos, offeneFristen, kommendeTermine, routinenHeute } from './today.js';
import * as github from './github.js';
import * as brain from './brain.js';
import { PLAN_TYPES, STATUS, MOTTO_TYPES } from './types.js';

const CFG_KEY = 'zg-config';
const DB_NAME = 'zweitgedaechtnis';

// ---- Konfiguration (bleibt nur auf diesem Gerät) -------------------------

export function ladeConfig() {
  try {
    return { pat: '', repo: '', anthropicKey: '', model: 'claude-sonnet-5', ...JSON.parse(localStorage.getItem(CFG_KEY) || '{}') };
  } catch {
    return { pat: '', repo: '', anthropicKey: '', model: 'claude-sonnet-5' };
  }
}

export function speichereConfig(cfg) {
  localStorage.setItem(CFG_KEY, JSON.stringify(cfg));
}

export function setupFertig(cfg = ladeConfig()) {
  return !!(cfg.pat && cfg.repo);
}

// ---- IndexedDB (dünner Promise-Mantel) -----------------------------------

function oeffneDb() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => req.result.createObjectStore('kv');
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function idbGet(schluessel) {
  const db = await oeffneDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction('kv', 'readonly');
    const req = tx.objectStore('kv').get(schluessel);
    req.onsuccess = () => resolve(req.result ?? null);
    req.onerror = () => reject(req.error);
  });
}

async function idbSet(schluessel, wert) {
  const db = await oeffneDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction('kv', 'readwrite');
    tx.objectStore('kv').put(wert, schluessel);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

// ---- Zustand -------------------------------------------------------------

export const store = {
  doc: leeresDokument(),
  cfg: ladeConfig(),
  sync: { zustand: 'lokal', sha: null, dirty: false, zuletzt: null, fehler: null },
  ki: { laufend: false, fehler: null },
  bereit: false,
};

const hoerer = new Map();
export function on(ereignis, fn) {
  if (!hoerer.has(ereignis)) hoerer.set(ereignis, new Set());
  hoerer.get(ereignis).add(fn);
  return () => hoerer.get(ereignis).delete(fn);
}
function melde(ereignis, detail) {
  for (const fn of hoerer.get(ereignis) || []) {
    try { fn(detail); } catch (e) { console.error(e); }
  }
  if (ereignis !== 'change') melde('change', { quelle: ereignis });
}

// ---- Persistenz ----------------------------------------------------------

async function speichereLokal() {
  await idbSet('doc', serialisiere(store.doc));
  await idbSet('meta', { sha: store.sync.sha, dirty: store.sync.dirty, zuletzt: store.sync.zuletzt });
}

export async function init() {
  store.cfg = ladeConfig();
  try {
    const roh = await idbGet('doc');
    if (roh) store.doc = repariere(JSON.parse(roh));
    const meta = await idbGet('meta');
    if (meta) Object.assign(store.sync, { sha: meta.sha ?? null, dirty: !!meta.dirty, zuletzt: meta.zuletzt ?? null });
  } catch (e) {
    console.error('IndexedDB nicht lesbar', e);
  }
  store.bereit = true;
  melde('bereit');
  if (setupFertig(store.cfg)) {
    synchronisiere();
    setInterval(() => { if (document.visibilityState === 'visible') synchronisiere({ leise: true }); }, 5 * 60_000);
  }
  window.addEventListener('online', () => { synchronisiere({ leise: true }); starteAnreicherung(); });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') synchronisiere({ leise: true });
    else if (store.sync.dirty) pushJetzt();
  });
  starteAnreicherung();
  planeTagesplan();
}

// Jede Änderung läuft hierdurch: anwenden, lokal sichern, Push anstoßen.
async function aendere(fn) {
  fn(store.doc);
  store.sync.dirty = true;
  await speichereLokal();
  melde('change', { quelle: 'lokal' });
  planePush();
}

// ---- GitHub-Sync ---------------------------------------------------------

let pushTimer = null;
let pushLaeuft = false;
let syncLaeuft = false;

function setzeSyncZustand(zustand, fehler = null) {
  store.sync.zustand = zustand;
  store.sync.fehler = fehler;
  melde('sync');
}

function planePush() {
  if (!setupFertig(store.cfg)) return;
  setzeSyncZustand('ausstehend');
  clearTimeout(pushTimer);
  pushTimer = setTimeout(pushJetzt, 2500);
}

async function pushJetzt() {
  if (pushLaeuft || !store.sync.dirty || !setupFertig(store.cfg) || !navigator.onLine) return;
  pushLaeuft = true;
  try {
    for (let versuch = 0; versuch < 3; versuch++) {
      const text = serialisiere(store.doc);
      try {
        const anzahl = store.doc.thoughts.length;
        const { sha } = await github.schreibeDatei(store.cfg, text, store.sync.sha, `Gedächtnis-Stand (${anzahl} Gedanken)`);
        store.sync.sha = sha;
        store.sync.dirty = false;
        store.sync.zuletzt = nowIso();
        await speichereLokal();
        setzeSyncZustand('ok');
        return;
      } catch (e) {
        if (e instanceof github.KonfliktError) {
          // Anderes Gerät war schneller: dessen Stand holen, vereinen, nochmal.
          const remote = await github.holeDatei(store.cfg);
          if (remote) {
            store.doc = mergeDocs(store.doc, repariere(remote.daten));
            store.sync.sha = remote.sha;
            await speichereLokal();
            melde('change', { quelle: 'merge' });
          }
          continue;
        }
        throw e;
      }
    }
    setzeSyncZustand('fehler', 'Speichern kollidiert dauerhaft — später erneut.');
  } catch (e) {
    setzeSyncZustand('fehler', e.message);
  } finally {
    pushLaeuft = false;
  }
}

export async function synchronisiere({ leise = false } = {}) {
  if (syncLaeuft || !setupFertig(store.cfg)) return;
  if (!navigator.onLine) { setzeSyncZustand(store.sync.dirty ? 'ausstehend' : 'offline'); return; }
  syncLaeuft = true;
  if (!leise) setzeSyncZustand('laedt');
  try {
    const remote = await github.holeDatei(store.cfg);
    if (remote === null) {
      // Erste Nutzung: Datei anlegen.
      store.sync.sha = null;
      store.sync.dirty = true;
      await pushJetzt();
    } else if (remote.sha !== store.sync.sha || store.sync.dirty) {
      const vorher = serialisiere(store.doc);
      const vereint = mergeDocs(store.doc, remote.daten ? repariere(remote.daten) : leeresDokument());
      const nachher = serialisiere(vereint);
      store.doc = vereint;
      store.sync.sha = remote.sha;
      store.sync.dirty = nachher !== serialisiere(remote.daten ? repariere(remote.daten) : leeresDokument());
      store.sync.zuletzt = nowIso();
      await speichereLokal();
      if (nachher !== vorher) melde('change', { quelle: 'remote' });
      if (store.sync.dirty) await pushJetzt();
      else setzeSyncZustand('ok');
      if ((remote.groesse || 0) > 700_000) melde('gross', { groesse: remote.groesse });
    } else {
      store.sync.zuletzt = nowIso();
      setzeSyncZustand('ok');
    }
    starteAnreicherung();
    planeTagesplan();
  } catch (e) {
    setzeSyncZustand('fehler', e.message);
  } finally {
    syncLaeuft = false;
  }
}

// ---- Erfassen ------------------------------------------------------------

// Sofort speichern (Heuristik), KI sortiert im Hintergrund nach.
export async function erfasse(text) {
  const roh = String(text || '').trim();
  if (!roh) return null;
  const heute = todayStr();
  const gedanke = neuerGedanke(roh, parseCapture(roh, heute));
  await aendere((doc) => { doc.thoughts.push(gedanke); });
  starteAnreicherung();
  return gedanke;
}

// ---- KI-Anreicherung (Warteschlange) ------------------------------------

let anreicherungLaeuft = false;

function wartendeGedanken() {
  return store.doc.thoughts.filter(
    (t) => !t.enriched && t.status === STATUS.OFFEN && t.enrichAttempts < 3,
  );
}

export function anzahlUnsortiert() {
  return store.doc.thoughts.filter((t) => !t.enriched && t.status === STATUS.OFFEN).length;
}

export async function starteAnreicherung() {
  if (anreicherungLaeuft || !brain.aiBereit(store.cfg) || !navigator.onLine) return;
  const warteschlange = wartendeGedanken();
  if (!warteschlange.length) return;
  anreicherungLaeuft = true;
  store.ki.laufend = true;
  store.ki.fehler = null;
  melde('ki');
  try {
    for (const gedanke of warteschlange) {
      if (gedanke.enriched) continue;
      // Versuch VOR dem Aufruf zählen — eine Eingabe, die den Aufruf zuverlässig
      // scheitern lässt, darf keine Endlosschleife erzeugen.
      await aendere((doc) => { const t = findeGedanke(doc, gedanke.id); if (t) t.enrichAttempts++; });
      try {
        const kandidaten = kandidatenFuer(store.doc, gedanke.raw || gedanke.text, { ausser: gedanke.id });
        const items = await brain.enrich(store.cfg, { raw: gedanke.raw || gedanke.text, kandidaten });
        const heute = todayStr();
        let ergebnis = null;
        await aendere((doc) => { ergebnis = applyEnrichment(doc, gedanke.id, items, { today: heute }); });
        melde('angereichert', { id: gedanke.id, ergebnis });
      } catch (e) {
        store.ki.fehler = e.message;
        if (e.dauerhaft) break; // z. B. falscher Key: nicht weiter hämmern
      }
    }
  } finally {
    anreicherungLaeuft = false;
    store.ki.laufend = false;
    melde('ki');
    planeTagesplan();
  }
}

// Fehlversuche zurücksetzen und neu sortieren lassen ("Nachsortieren"-Knopf).
export async function sortiereNach() {
  await aendere((doc) => {
    for (const t of doc.thoughts) {
      if (!t.enriched && t.status === STATUS.OFFEN) t.enrichAttempts = 0;
    }
  });
  starteAnreicherung();
}

// ---- Tagesplan -----------------------------------------------------------

let planLaeuft = false;

export async function planeTagesplan({ erzwinge = false } = {}) {
  if (planLaeuft || !brain.aiBereit(store.cfg) || !navigator.onLine) return;
  const heute = todayStr();
  const fingerprint = planFingerprint(store.doc, heute);
  const vorhanden = store.doc.dayPlans[heute];
  if (!erzwinge && vorhanden && vorhanden.fingerprint === fingerprint) return;

  const doc = store.doc;
  const aufgaben = [
    ...ueberfaellige(doc, heute).map(({ gedanke, seitTagen }) => ({ ...gedanke, titel: `${gedanke.titel} (überfällig seit ${seitTagen} Tagen)` })),
    ...offeneFristen(doc, heute).map(({ gedanke, inTagen }) => ({ ...gedanke, titel: `${gedanke.titel} (Frist in ${inTagen} Tagen)` })),
    ...offeneTodos(doc, heute),
  ].filter((t, i, arr) => arr.findIndex((x) => x.id === t.id) === i).slice(0, 30);
  if (!aufgaben.length && !kommendeTermine(doc, heute).length) return;

  planLaeuft = true;
  melde('plan');
  try {
    const plan = await brain.tagesplan(store.cfg, {
      aufgaben,
      termine: kommendeTermine(doc, heute, { limit: 14 })
        .filter((k) => k.inTagen <= 14)
        .map((k) => k.gedanke)
        .concat(doc.thoughts.filter((t) => t.typ === 'termin' && t.datum === heute && t.status === STATUS.OFFEN)),
      routinen: routinenHeute(doc, heute).map((r) => r.gedanke),
      ziele: doc.thoughts.filter((t) => t.typ === 'ziel' && t.status === STATUS.OFFEN).slice(0, 10),
      leitgedanken: doc.thoughts.filter((t) => MOTTO_TYPES.includes(t.typ) && t.status === STATUS.OFFEN).slice(-12),
    });
    await aendere((d) => {
      d.dayPlans[heute] = { ...plan, fingerprint: planFingerprint(d, heute), createdAt: nowIso() };
    });
    melde('planFertig');
  } catch (e) {
    store.ki.fehler = e.message;
    melde('ki');
  } finally {
    planLaeuft = false;
  }
}

// ---- Frag dein Gedächtnis ------------------------------------------------

export async function frageGedaechtnis(frageText) {
  const kontext = retrieval(store.doc, frageText);
  if (!brain.aiBereit(store.cfg)) {
    // Ohne KI: ehrliche Fallback-Antwort aus der Suche.
    const treffer = suche(store.doc, frageText, { limit: 5 });
    return {
      antwort: treffer.length
        ? 'Ohne Claude-Schlüssel kann ich nur suchen statt antworten — das hier kommt deiner Frage am nächsten:'
        : 'Dazu habe ich nichts gespeichert — und ohne Claude-Schlüssel kann ich nur wörtlich suchen.',
      quellen: treffer.map((r) => r.gedanke.id),
      fallback: true,
    };
  }
  return brain.frage(store.cfg, { frageText, kontext });
}

// ---- Aktionen ------------------------------------------------------------

export async function setzeStatus(id, status) {
  await aendere((doc) => {
    const t = findeGedanke(doc, id);
    if (t) { t.status = status; t.updatedAt = nowIso(); }
  });
  planeTagesplan();
}

export async function hakeRoutineAb(id, ab = true) {
  const heute = todayStr();
  await aendere((doc) => {
    doc.routineChecks = doc.routineChecks.filter((c) => !(c.thoughtId === id && c.date === heute));
    if (ab) doc.routineChecks.push({ thoughtId: id, date: heute });
  });
}

export async function bearbeiteGedanke(id, felder) {
  await aendere((doc) => {
    const t = findeGedanke(doc, id);
    if (!t) return;
    for (const k of ['titel', 'text', 'typ', 'datum', 'uhrzeit', 'wiederholung', 'prio', 'tags']) {
      if (k in felder) t[k] = felder[k];
    }
    t.updatedAt = nowIso();
  });
  if (PLAN_TYPES.includes(felder.typ || '')) planeTagesplan();
}

export async function verknuepfeNeu(id) {
  const gedanke = findeGedanke(store.doc, id);
  if (!gedanke || !brain.aiBereit(store.cfg)) return null;
  const kandidaten = kandidatenFuer(store.doc, `${gedanke.titel} ${gedanke.text}`, { ausser: id });
  const items = await brain.enrich(store.cfg, { raw: gedanke.text, kandidaten });
  const verkn = items.flatMap((i) => i.verknuepfungen || []);
  let neu = 0;
  await aendere((doc) => {
    for (const v of verkn) {
      if (addLink(doc, id, v.id, v.grund, v.staerke)) neu++;
    }
  });
  return neu;
}

export function exportiere() {
  const blob = new Blob([serialisiere(store.doc)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `zweitgedaechtnis-export-${todayStr()}.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

// Wie alt ist der letzte erfolgreiche Sync? (für die Offline-Anzeige)
export function syncAlterTage() {
  if (!store.sync.zuletzt) return null;
  return daysBetween(store.sync.zuletzt.slice(0, 10), todayStr());
}
