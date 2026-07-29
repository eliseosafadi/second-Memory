// Die Verbindung zu Claude — das sortierende Gehirn hinter dem Zweitgedächtnis.
// Drei Aufgaben: (1) chaotische Eingaben verstehen, zerlegen, einsortieren und
// ins Netz verknüpfen, (2) den Tagesplan denken, (3) Fragen ans Gedächtnis beantworten.
//
// Alle Aufrufe laufen direkt aus dem Browser (Header "anthropic-dangerous-direct-
// browser-access") mit erzwungenem JSON via Structured Outputs. Claude-5-Modelle
// akzeptieren keine Sampling-Parameter — Tiefe wird über "effort" gesteuert.

import { TYPE_KEYS, TYPES } from './types.js';
import { fmtLang, todayStr, nowHM } from './dates.js';

export const MODELLE = [
  { id: 'claude-sonnet-5', label: 'Claude Sonnet 5 (empfohlen)' },
  { id: 'claude-opus-5', label: 'Claude Opus 5 (maximale Tiefe, teurer)' },
  { id: 'claude-haiku-4-5', label: 'Claude Haiku 4.5 (am günstigsten)' },
];
const FALLBACK_KETTE = ['claude-sonnet-5', 'claude-haiku-4-5'];

export class BrainError extends Error {
  constructor(nachricht, { status = 0, dauerhaft = false } = {}) {
    super(nachricht);
    this.status = status;
    this.dauerhaft = dauerhaft; // true = Wiederholen bringt nichts (z. B. falscher Key)
  }
}

export function aiBereit(cfg) {
  return !!(cfg && cfg.anthropicKey);
}

function kopfzeilen(cfg) {
  return {
    'content-type': 'application/json',
    'x-api-key': cfg.anthropicKey,
    'anthropic-version': '2023-06-01',
    'anthropic-dangerous-direct-browser-access': 'true',
  };
}

// Ein Aufruf mit Modell-Fallback-Kette (falls ein Modell-Alias irgendwann 404 liefert).
async function rufeClaude(cfg, { system, user, schema, maxTokens, effort }) {
  const kette = [...new Set([cfg.model || MODELLE[0].id, ...FALLBACK_KETTE])];
  let letzterFehler = null;

  for (const model of kette) {
    let resp;
    try {
      resp = await fetch('https://api.anthropic.com/v1/messages', {
        method: 'POST',
        headers: kopfzeilen(cfg),
        signal: AbortSignal.timeout(90_000),
        body: JSON.stringify({
          model,
          max_tokens: maxTokens,
          system,
          messages: [{ role: 'user', content: user }],
          output_config: { effort, format: { type: 'json_schema', schema } },
        }),
      });
    } catch (e) {
      throw new BrainError(`Keine Verbindung zu Claude (${e?.name === 'TimeoutError' ? 'Zeitüberschreitung' : 'Netzwerk'}).`);
    }

    let json = null;
    try { json = await resp.json(); } catch { /* leerer Body */ }

    if (resp.status === 404) { letzterFehler = new BrainError(`Modell ${model} unbekannt.`, { status: 404 }); continue; }
    if (resp.status === 401) throw new BrainError('API-Schlüssel ungültig — prüfe ihn in den Einstellungen.', { status: 401, dauerhaft: true });
    if (resp.status === 400) throw new BrainError(`Claude lehnt die Anfrage ab: ${json?.error?.message || 'Bad Request'}`, { status: 400, dauerhaft: true });
    if (resp.status === 429 || resp.status >= 500) { letzterFehler = new BrainError('Claude ist gerade ausgelastet — später nochmal.', { status: resp.status }); continue; }
    if (!resp.ok) throw new BrainError(json?.error?.message || `HTTP ${resp.status}`, { status: resp.status });

    if (json.stop_reason === 'refusal') throw new BrainError('Claude hat diese Eingabe abgelehnt.', { dauerhaft: true });
    if (json.stop_reason === 'max_tokens') throw new BrainError('Antwort zu lang abgeschnitten.');

    const text = (json.content || []).filter((b) => b.type === 'text').map((b) => b.text).join('');
    try {
      return JSON.parse(text);
    } catch {
      throw new BrainError('Claude hat kein sauberes JSON geliefert.');
    }
  }
  throw letzterFehler || new BrainError('Kein Claude-Modell erreichbar.');
}

// ---- Gemeinsames ---------------------------------------------------------

const nullbar = (t) => ({ anyOf: [{ type: t }, { type: 'null' }] });

// Gedanken bekommen pro Anfrage kurze Nummern-Aliasse ([1], [2], …) statt UUIDs —
// spart Tokens und macht Halluzinations-IDs unmöglich (unbekannte Nummern fallen weg).
export function baueAliasse(gedanken) {
  const zeilen = [];
  const zuId = new Map();
  gedanken.forEach((t, i) => {
    const alias = String(i + 1);
    zuId.set(alias, t.id);
    const tags = t.tags.length ? ` | ${t.tags.join(', ')}` : '';
    const datum = t.datum ? ` | ${t.datum}${t.uhrzeit ? ` ${t.uhrzeit}` : ''}` : '';
    zeilen.push(`[${alias}] ${t.typ}: ${t.titel}${datum}${tags}`);
  });
  return { zeilen: zeilen.join('\n'), zuId };
}

function aliasAufloesen(zuId, wert) {
  if (wert == null) return null;
  return zuId.get(String(wert).replace(/[[\]]/g, '').trim()) || null;
}

function jetztBlock() {
  const heute = todayStr();
  return `JETZT: ${fmtLang(heute)} (${heute}), ${nowHM()} Uhr`;
}

// ---- 1) Eingabe anreichern ----------------------------------------------

const ENRICH_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['items'],
  properties: {
    items: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['titel', 'text', 'typ', 'tags', 'datum', 'uhrzeit', 'wiederholung', 'prio', 'verknuepfungen', 'ergaenzt'],
        properties: {
          titel: { type: 'string' },
          text: { type: 'string' },
          typ: { type: 'string', enum: TYPE_KEYS },
          tags: { type: 'array', items: { type: 'string' } },
          datum: nullbar('string'),
          uhrzeit: nullbar('string'),
          wiederholung: nullbar('string'),
          prio: { type: 'integer', enum: [0, 1, 2, 3] },
          verknuepfungen: {
            type: 'array',
            items: {
              type: 'object',
              additionalProperties: false,
              required: ['id', 'grund', 'staerke'],
              properties: {
                id: { type: 'string' },
                grund: { type: 'string' },
                staerke: { type: 'integer', enum: [1, 2, 3] },
              },
            },
          },
          ergaenzt: nullbar('string'),
        },
      },
    },
  },
};

const TYP_DEFINITIONEN = `termin = Ereignis an einem Datum/Uhrzeit (Arzt, Treffen, Feier). frist = etwas muss BIS zu einem Datum erledigt sein. todo = einmalige Aufgabe. routine = wiederkehrende Gewohnheit. ziel = angestrebter Zustand. idee = Einfall, Projekt- oder Produktidee. erkenntnis = philosophische/psychologische Einsicht, etwas über sich oder die Welt Gelerntes. glaubenssatz = Überzeugung/Affirmation über sich selbst ("Ich bin …"). manifestation = Wunsch-/Manifestationstext. wissen = Fakt, Information, Gelesenes. howto = Anleitung, Vorgehen. theorie = eigene These oder Erklärungsmodell. gedanke = alles andere.`;

const ENRICH_SYSTEM = `Du bist das Sortier-Zentrum eines "Zweitgedächtnisses" für einen Menschen mit ADHS. Er wirft dir chaotische, schnell getippte Notizen zu — du machst daraus klare Gedanken und webst sie in sein bestehendes Gedankennetz ein.

Regeln:
1. ZERLEGEN: Eine Eingabe kann mehrere unabhängige Gedanken enthalten ("zahnarzt morgen 9 uhr und idee für podcast" = 2 Gedanken). Erzeuge pro Gedanke ein Element in items. Meistens ist es nur eins — zerlege nur bei wirklich verschiedenen Dingen.
2. NICHTS VERLIEREN: "text" ist die bereinigte, vollständige Fassung — Rechtschreibung/Grammatik korrigieren, aber JEDEN Inhalt, jede Nuance und den Ton des Schreibers erhalten. Nichts dazuerfinden, nichts weglassen, nicht zusammenfassen.
3. TITEL: kurz, konkret, wiedererkennbar (max. 60 Zeichen).
4. TYP: genau einer. ${TYP_DEFINITIONEN}
5. DATUM: relative Angaben ("morgen", "nächsten dienstag", "in 2 wochen") mit JETZT auflösen → YYYY-MM-DD. NUR setzen, wenn ausdrücklich genannt oder klar impliziert — niemals raten; im Zweifel null. "uhrzeit" nur bei genannter Zeit (HH:MM, 24h). "23.09.26" = 2026-09-23.
6. WIEDERHOLUNG nur für routinen, exakt in dieser Grammatik: "daily" | "workdays" | "weekend" | "weekly:mo,di,mi,do,fr,sa,so (nur die genannten)" | "monthly:15" | "yearly:MM-TT". Sonst null.
7. TAGS: 3–7 kleingeschriebene deutsche Schlagworte (Themen, Lebensbereiche, Projekte).
8. PRIO 0–3: nur für todo/frist bedeutsam (3 = brennt, 0 = irgendwann).
9. VERKNÜPFEN: Unten stehen vorhandene Gedanken mit Nummern [n]. Verknüpfe jeden neuen Gedanken mit 0–5 davon, die inhaltlich oder assoziativ verwandt sind — ausdrücklich auch quer über Typen (ein Termin kann mit einem Ziel und einer Erkenntnis verwandt sein). "id" = die Nummer. "grund" = kurzer menschlicher Halbsatz (max. 60 Zeichen), z. B. "beide kreisen um Selbstdisziplin". Nur echte Verwandtschaft, nichts erzwingen.
10. ERGÄNZEN STATT DOPPELN: Ist die Eingabe erkennbar eine Fortsetzung/Ergänzung/Aktualisierung GENAU EINES vorhandenen Gedankens (dieselbe Sache), setze "ergaenzt" auf dessen Nummer — "text" enthält dann NUR das Neue. Sonst null.`;

export async function enrich(cfg, { raw, kandidaten }) {
  const { zeilen, zuId } = baueAliasse(kandidaten);
  const user = `${jetztBlock()}

VORHANDENE GEDANKEN:
${zeilen || '(noch keine)'}

NEUE EINGABE:
"""
${raw}
"""`;
  const antwort = await rufeClaude(cfg, {
    system: ENRICH_SYSTEM,
    user,
    schema: ENRICH_SCHEMA,
    maxTokens: 8192,
    effort: 'low',
  });
  const items = Array.isArray(antwort?.items) ? antwort.items.slice(0, 8) : [];
  // Aliasse zurück in echte IDs übersetzen; Unbekanntes fällt still weg.
  return items.map((item) => ({
    ...item,
    ergaenzt: aliasAufloesen(zuId, item?.ergaenzt),
    verknuepfungen: (Array.isArray(item?.verknuepfungen) ? item.verknuepfungen : [])
      .map((v) => ({ ...v, id: aliasAufloesen(zuId, v?.id) }))
      .filter((v) => v.id),
  }));
}

// ---- 2) Tagesplan --------------------------------------------------------

const PLAN_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['fokus', 'hinweis', 'warnungen', 'mottoId'],
  properties: {
    fokus: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['id', 'grund'],
        properties: { id: { type: 'string' }, grund: { type: 'string' } },
      },
    },
    hinweis: { type: 'string' },
    warnungen: { type: 'array', items: { type: 'string' } },
    mottoId: nullbar('string'),
  },
};

const PLAN_SYSTEM = `Du bist der Tagesplaner eines Zweitgedächtnisses für einen Menschen mit ADHS. Aus seinen offenen Aufgaben, Fristen, Terminen, Zielen und Routinen wählst du, was HEUTE wirklich zählt — damit sein Kopf Ruhe hat.

Regeln:
- "fokus": die 1–3 wichtigsten offenen Aufgaben für heute (Nummern aus AUFGABEN unten). Kriterien: Überfälliges zuerst, dann nahe Fristen, Termine von heute/morgen vorbereiten, dann was seinen Zielen dient. Lieber wenig und schaffbar als viel. "grund" kurz und konkret ("Frist übermorgen", "bringt dich deinem Ziel X näher") — kein Druck, keine Vorwürfe.
- "hinweis": 1–2 warme, direkte Sätze in du-Form für den Tag. Konkret statt Floskel, kein Kitsch.
- "warnungen": nur echte Vergess-Gefahren (max. 3, z. B. "Frist Steuer in 2 Tagen"). Leer, wenn nichts brennt.
- "mottoId": Nummer EINES Leitgedankens aus LEITGEDANKEN, der heute besonders passt — oder null.`;

export async function tagesplan(cfg, { aufgaben, termine, routinen, ziele, leitgedanken }) {
  const a = baueAliasse(aufgaben);
  const l = baueAliasse(leitgedanken);
  // Leitgedanken bekommen eigene Nummern — Offset, damit die Aliasse eindeutig bleiben.
  const offset = aufgaben.length;
  const lZeilen = leitgedanken.map((t, i) => `[${offset + i + 1}] ${t.typ}: ${t.titel} — ${t.text.slice(0, 120)}`).join('\n');
  const lZuId = new Map(leitgedanken.map((t, i) => [String(offset + i + 1), t.id]));

  const user = `${jetztBlock()}

AUFGABEN (offene To-dos & Fristen; "überfällig"/"Frist" beachten):
${a.zeilen || '(keine)'}

TERMINE (nächste 14 Tage):
${termine.map((t) => `- ${t.datum}${t.uhrzeit ? ` ${t.uhrzeit}` : ''}: ${t.titel}`).join('\n') || '(keine)'}

ROUTINEN HEUTE:
${routinen.map((t) => `- ${t.titel}`).join('\n') || '(keine)'}

ZIELE:
${ziele.map((t) => `- ${t.titel}`).join('\n') || '(keine)'}

LEITGEDANKEN (Glaubenssätze, Manifestationen, Erkenntnisse):
${lZeilen || '(keine)'}`;

  const antwort = await rufeClaude(cfg, {
    system: PLAN_SYSTEM,
    user,
    schema: PLAN_SCHEMA,
    maxTokens: 2000,
    effort: 'medium',
  });
  return {
    fokus: (Array.isArray(antwort?.fokus) ? antwort.fokus : [])
      .map((f) => ({ id: aliasAufloesen(a.zuId, f?.id), grund: String(f?.grund || '').slice(0, 90) }))
      .filter((f) => f.id)
      .slice(0, 3),
    hinweis: String(antwort?.hinweis || '').slice(0, 300),
    warnungen: (Array.isArray(antwort?.warnungen) ? antwort.warnungen : []).map((w) => String(w).slice(0, 120)).slice(0, 3),
    mottoId: aliasAufloesen(lZuId, antwort?.mottoId) || aliasAufloesen(l.zuId, antwort?.mottoId),
  };
}

// ---- 3) Frag dein Gedächtnis --------------------------------------------

const ASK_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['antwort', 'quellen'],
  properties: {
    antwort: { type: 'string' },
    quellen: { type: 'array', items: { type: 'string' } },
  },
};

const ASK_SYSTEM = `Du bist das Gedächtnis eines Menschen mit ADHS — wörtlich: Unten stehen seine eigenen gespeicherten Gedanken. Beantworte seine Frage NUR aus diesen Gedanken, in du-Form, klar und so kurz wie möglich. Verbinde ruhig mehrere Gedanken, wenn sie zusammen die Antwort ergeben. Steht die Antwort nicht in den Gedanken, sag das ehrlich ("Dazu habe ich nichts gespeichert"). "quellen" = Nummern der Gedanken, auf die du dich stützt.`;

export async function frage(cfg, { frageText, kontext }) {
  const { zuId } = baueAliasse(kontext);
  const zeilen = kontext.map((t, i) => {
    const datum = t.datum ? ` (${t.datum}${t.uhrzeit ? ` ${t.uhrzeit}` : ''})` : '';
    return `[${i + 1}] ${TYPES[t.typ]?.label || t.typ}${datum}: ${t.titel}\n${t.text.slice(0, 400)}`;
  }).join('\n\n');

  const user = `${jetztBlock()}

GESPEICHERTE GEDANKEN:
${zeilen || '(noch keine)'}

FRAGE:
${frageText}`;

  const antwort = await rufeClaude(cfg, {
    system: ASK_SYSTEM,
    user,
    schema: ASK_SCHEMA,
    maxTokens: 2000,
    effort: 'low',
  });
  return {
    antwort: String(antwort?.antwort || '').trim(),
    quellen: (Array.isArray(antwort?.quellen) ? antwort.quellen : [])
      .map((q) => aliasAufloesen(zuId, q))
      .filter(Boolean),
  };
}

// Schneller Verbindungstest für den Einrichtungs-Assistenten.
export async function testeKey(cfg) {
  try {
    const resp = await fetch('https://api.anthropic.com/v1/models?limit=1', {
      headers: {
        'x-api-key': cfg.anthropicKey,
        'anthropic-version': '2023-06-01',
        'anthropic-dangerous-direct-browser-access': 'true',
      },
      signal: AbortSignal.timeout(15_000),
    });
    if (resp.status === 401) return { ok: false, grund: 'Schlüssel ungültig.' };
    if (!resp.ok) return { ok: false, grund: `HTTP ${resp.status}` };
    return { ok: true };
  } catch {
    return { ok: false, grund: 'Keine Verbindung.' };
  }
}
