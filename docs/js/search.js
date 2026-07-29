// Suche & Assoziations-Werkzeuge. Umlaut-tolerant (findet "orthopade" → "Orthopäde"),
// Präfix-Matching, Feldgewichte Titel > Tags > Text > Roheingabe.
// Wird von der Suchseite, der KI-Kandidatenauswahl und dem Frage-Retrieval geteilt.

import { istSichtbar, linkGrad, linksVon } from './model.js';

// Kleinbuchstaben + Umlaute/Diakritika falten: "Orthopäde" → "orthopade", "weiß" → "weiss".
export function fold(s) {
  return String(s ?? '')
    .toLowerCase()
    .replace(/ä/g, 'a').replace(/ö/g, 'o').replace(/ü/g, 'u').replace(/ß/g, 'ss')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '');
}

export function tokenize(s) {
  return fold(s).split(/[^a-z0-9]+/).filter((t) => t.length >= 2);
}

function feldTreffer(tokens, feldTokens, gewicht) {
  let punkte = 0;
  let getroffen = 0;
  for (const q of tokens) {
    let best = 0;
    for (const f of feldTokens) {
      if (f === q) { best = Math.max(best, 1.6); break; }
      if (f.startsWith(q)) best = Math.max(best, 1);
    }
    if (best > 0) {
      punkte += best * gewicht;
      getroffen++;
    }
  }
  return { punkte, getroffen };
}

function indexEintrag(t) {
  return {
    titel: tokenize(t.titel),
    tags: tokenize(t.tags.join(' ')),
    text: tokenize(t.text),
    raw: tokenize(t.raw),
  };
}

// Volltextsuche über alle sichtbaren Gedanken. Nie werfend, egal was die Query ist.
export function suche(doc, query, { typ = null, limit = 30 } = {}) {
  const tokens = tokenize(query).slice(0, 12);
  if (!tokens.length) return [];
  const raus = [];
  for (const t of doc.thoughts) {
    if (!istSichtbar(t)) continue;
    if (typ && t.typ !== typ) continue;
    const idx = indexEintrag(t);
    let punkte = 0;
    let maxGetroffen = 0;
    for (const [feld, gewicht] of [['titel', 5], ['tags', 3], ['text', 1.5], ['raw', 1]]) {
      const r = feldTreffer(tokens, idx[feld], gewicht);
      punkte += r.punkte;
      maxGetroffen = Math.max(maxGetroffen, r.getroffen);
    }
    if (punkte <= 0) continue;
    if (maxGetroffen === tokens.length) punkte *= 1.5;
    raus.push({ gedanke: t, punkte });
  }
  raus.sort((a, b) => b.punkte - a.punkte || (a.gedanke.updatedAt < b.gedanke.updatedAt ? 1 : -1));
  return raus.slice(0, limit).map((r) => ({ ...r, snippet: snippet(r.gedanke, tokens) }));
}

// Textausschnitt rund um den ersten Treffer.
export function snippet(t, tokens) {
  const text = t.text || t.raw;
  const gefaltet = fold(text);
  let pos = -1;
  for (const q of tokens) {
    const p = gefaltet.indexOf(q);
    if (p >= 0 && (pos < 0 || p < pos)) pos = p;
  }
  if (pos < 0) return text.slice(0, 110);
  const start = Math.max(0, pos - 40);
  const teil = text.slice(start, start + 130);
  return (start > 0 ? '…' : '') + teil + (start + 130 < text.length ? '…' : '');
}

// Kandidaten fürs KI-Verknüpfen: beste Suchtreffer zur Eingabe + Zuletzt-Gedachtes + Netz-Knotenpunkte.
export function kandidatenFuer(doc, text, { ausser = null, limit = 25 } = {}) {
  const gesehen = new Set(ausser ? [ausser] : []);
  const raus = [];
  const nimm = (t) => {
    if (t && istSichtbar(t) && !gesehen.has(t.id) && raus.length < limit) {
      gesehen.add(t.id);
      raus.push(t);
    }
  };
  for (const r of suche(doc, text, { limit: 15 })) nimm(r.gedanke);
  const frisch = doc.thoughts.filter(istSichtbar)
    .sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
  for (const t of frisch.slice(0, 10)) nimm(t);
  for (const t of hubs(doc, 6)) nimm(t);
  return raus;
}

// Meistverknüpfte Gedanken ("Knotenpunkte deines Netzes").
export function hubs(doc, n = 8) {
  const grad = linkGrad(doc);
  return doc.thoughts
    .filter(istSichtbar)
    .map((t) => ({ t, g: grad.get(t.id) || 0 }))
    .filter((x) => x.g > 0)
    .sort((a, b) => b.g - a.g || (a.t.updatedAt < b.t.updatedAt ? 1 : -1))
    .slice(0, n)
    .map((x) => x.t);
}

export function zufall(doc) {
  const sichtbar = doc.thoughts.filter(istSichtbar);
  if (!sichtbar.length) return null;
  return sichtbar[Math.floor(Math.random() * sichtbar.length)];
}

// Kontext fürs "Frag dein Gedächtnis": Suchtreffer + 1 Sprung ins Netz.
export function retrieval(doc, frage, { limit = 20 } = {}) {
  const treffer = suche(doc, frage, { limit: 12 }).map((r) => r.gedanke);
  const gesehen = new Set(treffer.map((t) => t.id));
  const raus = [...treffer];
  for (const t of treffer.slice(0, 5)) {
    for (const { gedanke } of linksVon(doc, t.id)) {
      if (!gesehen.has(gedanke.id) && raus.length < limit) {
        gesehen.add(gedanke.id);
        raus.push(gedanke);
      }
    }
  }
  return raus.slice(0, limit);
}

// Gedanken, die Tags teilen, aber (noch) nicht verlinkt sind — "Außerdem im Kopf dazu".
export function tagVerwandte(doc, gedanke, { ausser = new Set(), limit = 6 } = {}) {
  if (!gedanke.tags.length) return [];
  const meine = new Set(gedanke.tags.map(fold));
  return doc.thoughts
    .filter((t) => istSichtbar(t) && t.id !== gedanke.id && !ausser.has(t.id))
    .map((t) => ({ t, n: t.tags.reduce((s, tag) => s + (meine.has(fold(tag)) ? 1 : 0), 0) }))
    .filter((x) => x.n > 0)
    .sort((a, b) => b.n - a.n || (a.t.updatedAt < b.t.updatedAt ? 1 : -1))
    .slice(0, limit)
    .map((x) => ({ gedanke: x.t, gemeinsame: x.n }));
}
