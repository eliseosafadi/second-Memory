// Komposition der Heute-Seite: Was muss dieser Kopf heute wissen — und nicht mehr.
// Alles hier ist pur und sofort berechenbar; nur der KI-Fokus (Tagesplan) kommt
// asynchron dazu und überschreibt den Heuristik-Fokus, sobald er da ist.

import { MOTTO_TYPES, STATUS } from './types.js';
import { istSichtbar } from './model.js';
import { daysBetween, isRoutineDue, fmtRelativ, addDays } from './dates.js';

const offen = (t) => istSichtbar(t) && t.status === STATUS.OFFEN;

export function fnv1a(str) {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

// Fingerabdruck der Plan-Eingaben: ändert sich der, ist der Tagesplan veraltet.
export function planFingerprint(doc, today) {
  const teile = [];
  for (const t of doc.thoughts) {
    if (!offen(t)) continue;
    if (t.typ === 'todo' || t.typ === 'frist') teile.push(`${t.id}:${t.prio}:${t.datum || ''}`);
    else if (t.typ === 'termin' && t.datum && t.datum >= today && daysBetween(today, t.datum) <= 14) teile.push(`${t.id}:${t.datum}`);
    else if (t.typ === 'routine' || t.typ === 'ziel') teile.push(t.id);
  }
  for (const c of doc.routineChecks) if (c.date === today) teile.push(`c:${c.thoughtId}`);
  return fnv1a(teile.sort().join('|')).toString(16);
}

// Überfällig: Fristen & datierte To-dos, deren Datum verstrichen ist.
export function ueberfaellige(doc, today) {
  return doc.thoughts
    .filter((t) => offen(t) && ['frist', 'todo'].includes(t.typ) && t.datum && t.datum < today)
    .map((t) => ({ gedanke: t, seitTagen: -daysBetween(today, t.datum) }))
    .sort((a, b) => b.seitTagen - a.seitTagen);
}

export function termineHeute(doc, today) {
  return doc.thoughts
    .filter((t) => offen(t) && t.typ === 'termin' && t.datum === today)
    .sort((a, b) => (a.uhrzeit || '99') < (b.uhrzeit || '99') ? -1 : 1);
}

export function kommendeTermine(doc, today, { limit = 10 } = {}) {
  return doc.thoughts
    .filter((t) => offen(t) && t.typ === 'termin' && t.datum && t.datum > today)
    .sort((a, b) => (a.datum + (a.uhrzeit || '')) < (b.datum + (b.uhrzeit || '')) ? -1 : 1)
    .slice(0, limit)
    .map((t) => ({ gedanke: t, relativ: fmtRelativ(t.datum, today), inTagen: daysBetween(today, t.datum) }));
}

export function offeneFristen(doc, today, { horizont = 14 } = {}) {
  return doc.thoughts
    .filter((t) => offen(t) && t.typ === 'frist' && t.datum && t.datum >= today)
    .sort((a, b) => (a.datum < b.datum ? -1 : 1))
    .map((t) => ({
      gedanke: t,
      inTagen: daysBetween(today, t.datum),
      relativ: fmtRelativ(t.datum, today),
      nah: daysBetween(today, t.datum) <= horizont,
    }));
}

export function offeneTodos(doc, today) {
  return doc.thoughts
    .filter((t) => offen(t) && t.typ === 'todo')
    .sort((a, b) => {
      const ad = a.datum || '9999';
      const bd = b.datum || '9999';
      if (b.prio !== a.prio) return b.prio - a.prio;
      if (ad !== bd) return ad < bd ? -1 : 1;
      return a.createdAt < b.createdAt ? -1 : 1;
    });
}

export function routinenHeute(doc, today) {
  const checks = new Set(doc.routineChecks.filter((c) => c.date === today).map((c) => c.thoughtId));
  return doc.thoughts
    .filter((t) => offen(t) && t.typ === 'routine' && isRoutineDue(t.wiederholung, today))
    .sort((a, b) => (a.createdAt < b.createdAt ? -1 : 1))
    .map((t) => ({ gedanke: t, erledigt: checks.has(t.id) }));
}

// Heuristik-Fokus (gilt, bis der KI-Plan da ist): Überfälliges → nahe Fristen → wichtige To-dos.
export function heuristikFokus(doc, today, { max = 3 } = {}) {
  const raus = [];
  for (const { gedanke, seitTagen } of ueberfaellige(doc, today)) {
    raus.push({ id: gedanke.id, grund: `seit ${seitTagen} Tag${seitTagen === 1 ? '' : 'en'} überfällig` });
  }
  for (const f of offeneFristen(doc, today)) {
    if (f.inTagen <= 7) raus.push({ id: f.gedanke.id, grund: f.inTagen === 0 ? 'Frist ist HEUTE' : `Frist ${f.relativ}` });
  }
  for (const t of offeneTodos(doc, today)) {
    if (raus.some((r) => r.id === t.id)) continue;
    const grund = t.datum
      ? `dran bis ${fmtRelativ(t.datum, today)}`
      : t.prio >= 2 ? 'als wichtig markiert' : 'nächster freier Schritt';
    raus.push({ id: t.id, grund });
  }
  const gesehen = new Set();
  return raus.filter((r) => (gesehen.has(r.id) ? false : gesehen.add(r.id))).slice(0, max);
}

// Deterministischer "Gedanke des Tages" aus Glaubenssätzen/Manifestationen/Erkenntnissen.
export function gedankeDesTages(doc, today) {
  const kandidaten = doc.thoughts
    .filter((t) => istSichtbar(t) && MOTTO_TYPES.includes(t.typ))
    .sort((a, b) => (a.id < b.id ? -1 : 1));
  if (!kandidaten.length) return null;
  return kandidaten[fnv1a(today) % kandidaten.length];
}

export function frischImKopf(doc, { limit = 3 } = {}) {
  return doc.thoughts
    .filter(istSichtbar)
    .sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1))
    .slice(0, limit);
}

// Der komplette Heute-Zustand für die UI.
export function composeToday(doc, today) {
  const plan = doc.dayPlans[today] || null;
  const planGueltig = !!plan && plan.fingerprint === planFingerprint(doc, today);
  const todos = offeneTodos(doc, today);
  const kommende = kommendeTermine(doc, today);

  let fokus;
  let planQuelle = 'auto';
  if (planGueltig && Array.isArray(plan.fokus) && plan.fokus.length) {
    const gueltige = plan.fokus.filter((f) => {
      const t = doc.thoughts.find((x) => x.id === f.id);
      return offen(t);
    });
    if (gueltige.length) {
      fokus = gueltige.slice(0, 3);
      planQuelle = 'ki';
    }
  }
  if (!fokus) fokus = heuristikFokus(doc, today);
  const aufloesen = (f) => ({ ...f, gedanke: doc.thoughts.find((t) => t.id === f.id) });

  let motto = null;
  if (planGueltig && plan.mottoId) {
    const m = doc.thoughts.find((t) => t.id === plan.mottoId);
    if (istSichtbar(m)) motto = m;
  }
  if (!motto) motto = gedankeDesTages(doc, today);

  return {
    today,
    ueberfaellig: ueberfaellige(doc, today),
    termineHeute: termineHeute(doc, today),
    naechsterTermin: kommende[0] || null,
    kommendeTermine: kommende,
    fristen: offeneFristen(doc, today),
    fokus: fokus.map(aufloesen).filter((f) => f.gedanke),
    planQuelle,
    planHinweis: planGueltig ? plan.hinweis || null : null,
    warnungen: planGueltig && Array.isArray(plan.warnungen) ? plan.warnungen.slice(0, 3) : [],
    planFehlt: !planGueltig,
    todosOffen: todos,
    routinen: routinenHeute(doc, today),
    motto,
    frisch: frischImKopf(doc),
    morgenTermine: doc.thoughts.filter((t) => offen(t) && t.typ === 'termin' && t.datum === addDays(today, 1)),
  };
}
