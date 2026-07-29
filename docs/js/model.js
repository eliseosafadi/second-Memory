// Datenmodell des Zweitgedächtnisses: Gedanken (Knoten), Verknüpfungen (Kanten),
// Routine-Häkchen und Tagespläne — als ein JSON-Dokument, das lokal (IndexedDB)
// und remote (privates GitHub-Repo) identisch gehalten wird.
//
// Grundregeln:
// - Nichts wird je hart gelöscht (nur status "archiviert") → Geräte-Merge bleibt sicher.
// - KI-Ausgaben werden hier sanitisiert; alles Unplausible wird verworfen, nie geraten.

import { TYPE_KEYS, STATUS, HIDDEN_STATUS } from './types.js';
import { isDateStr, isTimeStr, isValidRecurrence, fmtPunkt } from './dates.js';

export const DOC_VERSION = 1;

export function leeresDokument() {
  return { version: DOC_VERSION, thoughts: [], links: [], routineChecks: [], dayPlans: {} };
}

export function neueId() {
  return crypto.randomUUID();
}

export function nowIso() {
  return new Date().toISOString();
}

// Neuer Gedanke aus einer Roheingabe + Heuristik-Feldern.
export function neuerGedanke(raw, felder, iso = nowIso()) {
  return {
    id: neueId(),
    raw: String(raw ?? ''),
    titel: felder.titel || 'Gedanke',
    text: felder.text || String(raw ?? ''),
    typ: TYPE_KEYS.includes(felder.typ) ? felder.typ : 'gedanke',
    tags: Array.isArray(felder.tags) ? felder.tags.slice(0, 7) : [],
    datum: isDateStr(felder.datum) ? felder.datum : null,
    uhrzeit: isTimeStr(felder.uhrzeit) ? felder.uhrzeit : null,
    wiederholung: isValidRecurrence(felder.wiederholung) ? felder.wiederholung : null,
    prio: klemme(felder.prio, 0, 3),
    status: STATUS.OFFEN,
    enriched: 0,
    enrichAttempts: 0,
    mergedInto: null,
    origin: felder.origin || null,
    createdAt: iso,
    updatedAt: iso,
  };
}

function klemme(n, min, max) {
  n = Number(n);
  if (!Number.isFinite(n)) return min;
  return Math.max(min, Math.min(max, Math.round(n)));
}

export function findeGedanke(doc, id) {
  return doc.thoughts.find((t) => t.id === id) || null;
}

export function istSichtbar(t) {
  return t && !HIDDEN_STATUS.includes(t.status);
}

// ---- Verknüpfungen -------------------------------------------------------

export function linkKey(a, b) {
  return a < b ? `${a}|${b}` : `${b}|${a}`;
}

export function addLink(doc, a, b, grund, staerke, iso = nowIso()) {
  if (!a || !b || a === b) return false;
  if (!findeGedanke(doc, a) || !findeGedanke(doc, b)) return false;
  const [ka, kb] = a < b ? [a, b] : [b, a];
  if (doc.links.some((l) => l.a === ka && l.b === kb)) return false;
  doc.links.push({
    a: ka,
    b: kb,
    grund: String(grund || '').trim().slice(0, 80),
    staerke: klemme(staerke ?? 2, 1, 3),
    createdAt: iso,
  });
  return true;
}

// Alle Nachbarn eines Gedankens mit Begründung, stärkste zuerst.
export function linksVon(doc, id) {
  const raus = [];
  for (const l of doc.links) {
    const anderes = l.a === id ? l.b : l.b === id ? l.a : null;
    if (!anderes) continue;
    const t = findeGedanke(doc, anderes);
    if (istSichtbar(t)) raus.push({ gedanke: t, grund: l.grund, staerke: l.staerke });
  }
  return raus.sort((x, y) => y.staerke - x.staerke || (y.gedanke.updatedAt < x.gedanke.updatedAt ? -1 : 1));
}

export function linkGrad(doc) {
  const grad = new Map();
  for (const l of doc.links) {
    grad.set(l.a, (grad.get(l.a) || 0) + 1);
    grad.set(l.b, (grad.get(l.b) || 0) + 1);
  }
  return grad;
}

// ---- KI-Ausgaben sanitisieren -------------------------------------------

// Ein Anreicherungs-Item der KI absichern. Gibt null zurück, wenn nichts Brauchbares drin ist.
export function sanitizeItem(roh) {
  if (!roh || typeof roh !== 'object') return null;
  const text = typeof roh.text === 'string' ? roh.text.trim() : '';
  const titel = typeof roh.titel === 'string' ? roh.titel.trim().slice(0, 80) : '';
  if (!text && !titel) return null;
  const tags = (Array.isArray(roh.tags) ? roh.tags : [])
    .map((t) => String(t).trim().toLowerCase().slice(0, 30))
    .filter(Boolean)
    .filter((t, i, arr) => arr.indexOf(t) === i)
    .slice(0, 7);
  const verkn = (Array.isArray(roh.verknuepfungen) ? roh.verknuepfungen : [])
    .filter((v) => v && typeof v === 'object' && v.id)
    .map((v) => ({
      id: String(v.id),
      grund: String(v.grund || '').trim().slice(0, 80),
      staerke: klemme(v.staerke ?? 2, 1, 3),
    }))
    .slice(0, 5);
  const jahr = isDateStr(roh.datum) ? Number(roh.datum.slice(0, 4)) : 0;
  return {
    titel: titel || text.slice(0, 60),
    text: text || titel,
    typ: TYPE_KEYS.includes(roh.typ) ? roh.typ : 'gedanke',
    tags,
    datum: jahr >= 2000 && jahr <= 2100 ? roh.datum : null,
    uhrzeit: isTimeStr(roh.uhrzeit) ? roh.uhrzeit : null,
    wiederholung: isValidRecurrence(roh.wiederholung) ? roh.wiederholung : null,
    prio: klemme(roh.prio, 0, 3),
    verknuepfungen: verkn,
    ergaenzt: roh.ergaenzt ? String(roh.ergaenzt) : null,
  };
}

// Ergänzungs-Ziel auflösen: existiert es, ist es sichtbar? Zusammengelegte einen Schritt verfolgen.
function ergaenzungsZiel(doc, id, verbotenId) {
  let ziel = findeGedanke(doc, id);
  if (ziel && ziel.status === STATUS.ZUSAMMENGELEGT && ziel.mergedInto) {
    ziel = findeGedanke(doc, ziel.mergedInto);
  }
  if (!ziel || !istSichtbar(ziel) || ziel.id === verbotenId) return null;
  return ziel;
}

// KI-Anreicherung auf das Dokument anwenden.
// items[0] verfeinert den Ursprungs-Gedanken, weitere Items werden neue Gedanken,
// "ergaenzt" hängt an einen bestehenden Gedanken an statt zu doppeln.
// Doppel-Anwendung ist ein No-op (Wache: enriched muss noch 0 sein).
export function applyEnrichment(doc, quelleId, rohItems, { today, iso = nowIso() } = {}) {
  const quelle = findeGedanke(doc, quelleId);
  if (!quelle || quelle.enriched) return null;

  const items = (Array.isArray(rohItems) ? rohItems : []).map(sanitizeItem).filter(Boolean);
  quelle.enriched = 1;
  quelle.updatedAt = iso;
  if (!items.length) return { aktualisiert: [], neu: [], ergaenztIn: [] };

  const ergebnis = { aktualisiert: [], neu: [], ergaenztIn: [] };
  const datumsLabel = today ? fmtPunkt(today) : fmtPunkt(iso.slice(0, 10));
  let erstTraeger = null;

  items.forEach((item, i) => {
    let traeger = null;

    const ziel = item.ergaenzt ? ergaenzungsZiel(doc, item.ergaenzt, quelle.id) : null;
    if (ziel) {
      if (item.text && item.text !== ziel.text) {
        ziel.text = `${ziel.text}\n\n— Ergänzt am ${datumsLabel}: ${item.text}`;
      }
      ziel.tags = [...new Set([...ziel.tags, ...item.tags])].slice(0, 10);
      if (item.datum && ['termin', 'frist', 'todo'].includes(ziel.typ)) {
        ziel.datum = item.datum;
        if (item.uhrzeit) ziel.uhrzeit = item.uhrzeit;
      }
      ziel.updatedAt = iso;
      if (i === 0) {
        quelle.status = STATUS.ZUSAMMENGELEGT;
        quelle.mergedInto = ziel.id;
      }
      traeger = ziel;
      ergebnis.ergaenztIn.push(ziel.id);
    } else if (i === 0) {
      Object.assign(quelle, {
        titel: item.titel,
        text: item.text,
        typ: item.typ,
        tags: item.tags,
        datum: item.datum,
        uhrzeit: item.uhrzeit,
        wiederholung: item.wiederholung,
        prio: item.prio,
        updatedAt: iso,
      });
      traeger = quelle;
      ergebnis.aktualisiert.push(quelle.id);
    } else {
      const neu = neuerGedanke('', { ...item, origin: quelle.id }, iso);
      neu.enriched = 1;
      doc.thoughts.push(neu);
      traeger = neu;
      ergebnis.neu.push(neu.id);
      // Geschwister aus demselben Dump verbinden — was zusammen gedacht wurde,
      // gehört im Netz zusammen (assoziativ, wie im echten Kopf).
      if (erstTraeger && erstTraeger.id !== neu.id) {
        addLink(doc, neu.id, erstTraeger.id, 'im selben Moment gedacht', 1, iso);
      }
    }
    if (i === 0) erstTraeger = traeger;

    for (const v of item.verknuepfungen) {
      addLink(doc, traeger.id, v.id, v.grund, v.staerke, iso);
    }
  });

  return ergebnis;
}

// ---- Geräte-Merge --------------------------------------------------------

// Kanonische Ordnung, damit identische Dokumente auf allen Geräten
// byte-gleich serialisieren (verhindert Sync-Ping-Pong).
export function normalisiere(doc) {
  doc.thoughts.sort((a, b) => (a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : a.id < b.id ? -1 : 1));
  doc.links.sort((a, b) => (linkKey(a.a, a.b) < linkKey(b.a, b.b) ? -1 : 1));
  doc.routineChecks.sort((a, b) => (`${a.date}|${a.thoughtId}` < `${b.date}|${b.thoughtId}` ? -1 : 1));
  const geordnet = {};
  for (const k of Object.keys(doc.dayPlans).sort()) geordnet[k] = doc.dayPlans[k];
  doc.dayPlans = geordnet;
  return doc;
}

// Zwei Dokument-Stände vereinen (z. B. Handy + Laptop):
// pro Gedanke gewinnt der neuere updatedAt, Links/Checks sind Vereinigungsmengen,
// Tagespläne pro Datum der neuere. Nichts geht verloren.
export function mergeDocs(lokal, remote) {
  const raus = leeresDokument();

  const proId = new Map();
  for (const t of [...remote.thoughts, ...lokal.thoughts]) {
    const alt = proId.get(t.id);
    if (!alt || t.updatedAt > alt.updatedAt) proId.set(t.id, t);
  }
  raus.thoughts = [...proId.values()];

  const proKey = new Map();
  for (const l of [...remote.links, ...lokal.links]) {
    const key = linkKey(l.a, l.b);
    const alt = proKey.get(key);
    if (!alt || (l.grund && !alt.grund)) proKey.set(key, l);
  }
  raus.links = [...proKey.values()].filter(
    (l) => proId.has(l.a) && proId.has(l.b),
  );

  const checkKeys = new Set();
  for (const c of [...remote.routineChecks, ...lokal.routineChecks]) {
    const key = `${c.date}|${c.thoughtId}`;
    if (!checkKeys.has(key)) {
      checkKeys.add(key);
      raus.routineChecks.push(c);
    }
  }

  for (const [datum, plan] of [...Object.entries(remote.dayPlans), ...Object.entries(lokal.dayPlans)]) {
    const alt = raus.dayPlans[datum];
    if (!alt || (plan.createdAt || '') > (alt.createdAt || '')) raus.dayPlans[datum] = plan;
  }

  return normalisiere(raus);
}

// Stabile Serialisierung für Speicher & Vergleich.
export function serialisiere(doc) {
  return JSON.stringify(normalisiere(doc), null, 1);
}

// Beim Laden fremder/alter Stände: fehlende Felder auffüllen, kaputte Einträge verwerfen.
export function repariere(roh) {
  const doc = leeresDokument();
  if (!roh || typeof roh !== 'object') return doc;
  for (const t of Array.isArray(roh.thoughts) ? roh.thoughts : []) {
    if (!t || typeof t.id !== 'string' || !t.id) continue;
    doc.thoughts.push({
      ...neuerGedanke(t.raw ?? '', t, t.createdAt || nowIso()),
      id: t.id,
      status: Object.values(STATUS).includes(t.status) ? t.status : STATUS.OFFEN,
      enriched: t.enriched ? 1 : 0,
      enrichAttempts: klemme(t.enrichAttempts ?? 0, 0, 99),
      mergedInto: typeof t.mergedInto === 'string' ? t.mergedInto : null,
      origin: typeof t.origin === 'string' ? t.origin : null,
      createdAt: t.createdAt || nowIso(),
      updatedAt: t.updatedAt || t.createdAt || nowIso(),
    });
  }
  for (const l of Array.isArray(roh.links) ? roh.links : []) {
    if (l && typeof l.a === 'string' && typeof l.b === 'string' && l.a !== l.b) {
      addLink(doc, l.a, l.b, l.grund, l.staerke, l.createdAt || nowIso());
    }
  }
  for (const c of Array.isArray(roh.routineChecks) ? roh.routineChecks : []) {
    if (c && typeof c.thoughtId === 'string' && isDateStr(c.date)) {
      doc.routineChecks.push({ thoughtId: c.thoughtId, date: c.date });
    }
  }
  if (roh.dayPlans && typeof roh.dayPlans === 'object') {
    for (const [datum, plan] of Object.entries(roh.dayPlans)) {
      if (isDateStr(datum) && plan && typeof plan === 'object') doc.dayPlans[datum] = plan;
    }
  }
  return normalisiere(doc);
}
