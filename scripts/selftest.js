// Selbsttest der puren Logik-Module — läuft in Node ohne Browser, ohne Netz, ohne Key.
// `npm run selftest` muss mit Exit-Code 0 enden.

import { addDays, daysBetween, dowOf, isRoutineDue, recurrenceLabel, fmtRelativ, isValidRecurrence } from '../docs/js/dates.js';
import { parseCapture, findeZeit } from '../docs/js/heuristics.js';
import {
  leeresDokument, neuerGedanke, applyEnrichment, mergeDocs, serialisiere,
  addLink, linksVon, repariere, findeGedanke,
} from '../docs/js/model.js';
import { suche, fold, kandidatenFuer, retrieval, tagVerwandte } from '../docs/js/search.js';
import {
  composeToday, heuristikFokus, planFingerprint, gedankeDesTages,
  ueberfaellige, routinenHeute,
} from '../docs/js/today.js';

let ok = 0;
let schlecht = 0;
function check(name, bedingung, detail = '') {
  if (bedingung) { ok++; }
  else {
    schlecht++;
    console.error(`FAIL  ${name}${detail ? ` — ${String(detail).slice(0, 200)}` : ''}`);
  }
}

const HEUTE = '2026-07-29'; // Mittwoch

// ---- Datums-Utils --------------------------------------------------------
check('dow 2026-07-29 = mi', dowOf(HEUTE) === 'mi');
check('addDays über Monatsende', addDays('2026-07-31', 1) === '2026-08-01');
check('addDays über Jahresende', addDays('2026-12-31', 1) === '2027-01-01');
check('daysBetween', daysBetween(HEUTE, '2026-08-03') === 5);
check('relativ morgen', fmtRelativ(addDays(HEUTE, 1), HEUTE) === 'morgen');
check('relativ überfällig', fmtRelativ('2026-07-26', HEUTE) === 'seit 3 Tagen');
check('routine daily fällig', isRoutineDue('daily', HEUTE));
check('routine weekly:mi fällig', isRoutineDue('weekly:mi', HEUTE));
check('routine weekly:mo,do nicht am Mi', !isRoutineDue('weekly:mo,do', HEUTE));
check('routine workdays am Mi', isRoutineDue('workdays', HEUTE));
check('routine workdays nicht am Sa', !isRoutineDue('workdays', '2026-08-01'));
check('monthly:31 klemmt auf 28.02.', isRoutineDue('monthly:31', '2027-02-28'));
check('monthly:31 nicht am 30.', !isRoutineDue('monthly:31', '2026-07-30'));
check('monthly:31 am 31.07.', isRoutineDue('monthly:31', '2026-07-31'));
check('yearly', isRoutineDue('yearly:09-23', '2026-09-23') && !isRoutineDue('yearly:09-23', '2026-09-24'));
check('recurrence kaputt invalid', !isValidRecurrence('weekly:xx') && !isValidRecurrence('monthly:0'));
check('recurrenceLabel', recurrenceLabel('weekly:mo,do') === 'jeden Montag & Donnerstag');

// ---- Heuristik -----------------------------------------------------------
const faelle = [
  ['morgen 15 uhr zahnarzt dr meier', { typ: 'termin', datum: addDays(HEUTE, 1), uhrzeit: '15:00' }],
  ['orthopäde 23.09.26 14:30', { typ: 'termin', datum: '2026-09-23', uhrzeit: '14:30' }],
  ['steuererklärung bis freitag abgeben!!', { typ: 'frist', datum: '2026-07-31' }],
  ['bis 15.8. das buch zurückbringen', { typ: 'frist', datum: '2026-08-15' }],
  ['jeden montag und donnerstag joggen gehen', { typ: 'routine', wiederholung: 'weekly:mo,do' }],
  ['jeden morgen 10 minuten meditieren', { typ: 'routine', wiederholung: 'daily' }],
  ['muss noch waschmittel kaufen', { typ: 'todo', datum: null }],
  ['in 3 tagen paket abholen nicht vergessen', { typ: 'todo', datum: addDays(HEUTE, 3) }],
  ['Ich bin jemand der Dinge zu Ende bringt', { typ: 'glaubenssatz' }],
  ['idee: podcast über adhs strategien im alltag', { typ: 'idee', datum: null }],
  ['mir ist aufgefallen dass ich abends viel klarer denke', { typ: 'erkenntnis' }],
  ['übermorgen physio um 9 uhr', { typ: 'termin', datum: addDays(HEUTE, 2), uhrzeit: '09:00' }],
];
for (const [text, soll] of faelle) {
  const ist = parseCapture(text, HEUTE);
  for (const [k, v] of Object.entries(soll)) {
    check(`heuristik "${text}" → ${k}=${v}`, ist[k] === v, `ist: ${JSON.stringify(ist[k])}`);
  }
  check(`heuristik "${text}" raw erhalten`, ist.text === text.trim());
}
check('titel gekürzt ≤ 61', parseCapture('a'.repeat(50) + ' ' + 'b'.repeat(50), HEUTE).titel.length <= 61);
check('idee bekommt kein datum trotz jahreszahl-optik', findeZeit('idee für 2026er projekt', HEUTE).datum === null || parseCapture('idee: projekt xyz starten', HEUTE).datum === null);

// Mehrthemen-Dump: Heuristik packt alles in einen Gedanken, raw bleibt wörtlich erhalten.
const dump = 'zahnarzt morgen 9 uhr!! und mir ist eingefallen dass ich ne idee für nen adhs podcast hab, außerdem waschmittel kaufen';
const dumpParsed = parseCapture(dump, HEUTE);
check('dump raw wörtlich', dumpParsed.text === dump);

// ---- Modell: applyEnrichment --------------------------------------------
{
  const doc = leeresDokument();
  const alt1 = neuerGedanke('podcast hören über gewohnheiten', { titel: 'Podcast Gewohnheiten', text: 'Podcast über Gewohnheiten', typ: 'wissen', tags: ['podcast'] }, '2026-07-01T10:00:00.000Z');
  const alt2 = neuerGedanke('ziel: mehr fokus', { titel: 'Mehr Fokus', text: 'Ich will fokussierter arbeiten', typ: 'ziel', tags: ['fokus'] }, '2026-07-02T10:00:00.000Z');
  doc.thoughts.push(alt1, alt2);

  const quelle = neuerGedanke(dump, parseCapture(dump, HEUTE), '2026-07-29T08:00:00.000Z');
  doc.thoughts.push(quelle);

  const items = [
    { titel: 'Zahnarzt', text: 'Zahnarzttermin.', typ: 'termin', tags: ['gesundheit'], datum: addDays(HEUTE, 1), uhrzeit: '09:00', wiederholung: null, prio: 0, verknuepfungen: [], ergaenzt: null },
    { titel: 'Idee: ADHS-Podcast', text: 'Idee für einen Podcast über ADHS.', typ: 'idee', tags: ['podcast', 'adhs'], datum: null, uhrzeit: null, wiederholung: null, prio: 0, verknuepfungen: [{ id: alt1.id, grund: 'beide drehen sich um Podcasts', staerke: 2 }, { id: 'geist-id', grund: 'x', staerke: 3 }, { id: quelle.id, grund: 'selbst', staerke: 1 }], ergaenzt: null },
    { titel: 'Waschmittel kaufen', text: 'Waschmittel kaufen.', typ: 'kaputt-typ', tags: ['einkauf'], datum: '99-9-9', uhrzeit: '9:00', wiederholung: 'weekly:xx', prio: 9, verknuepfungen: [], ergaenzt: null },
  ];
  const erg = applyEnrichment(doc, quelle.id, items, { today: HEUTE, iso: '2026-07-29T08:00:05.000Z' });
  check('split: 1 aktualisiert', erg.aktualisiert.length === 1);
  check('split: 2 neue', erg.neu.length === 2, JSON.stringify(erg));
  check('quelle wurde termin', quelle.typ === 'termin' && quelle.datum === addDays(HEUTE, 1));
  check('quelle raw bleibt', quelle.raw === dump);
  const idee = findeGedanke(doc, erg.neu[0]);
  const ideeLinks = linksVon(doc, idee.id);
  check('geisterlink verworfen, echter + geschwister-link bleiben', ideeLinks.length === 2, JSON.stringify(ideeLinks.map((l) => l.grund)));
  check('link grund übernommen', ideeLinks.some((l) => l.grund === 'beide drehen sich um Podcasts'));
  check('geschwister-link zum ursprung', ideeLinks.some((l) => l.gedanke.id === quelle.id && l.grund === 'im selben Moment gedacht'));
  const dritter = findeGedanke(doc, erg.neu[1]);
  check('böser typ → gedanke', dritter.typ === 'gedanke');
  check('kaputtes datum verworfen', dritter.datum === null && dritter.uhrzeit === null);
  check('kaputte wiederholung verworfen', dritter.wiederholung === null);
  check('prio geklemmt', dritter.prio === 3);

  // Doppel-Anwendung ist No-op
  const nochmal = applyEnrichment(doc, quelle.id, items, { today: HEUTE });
  check('doppel-apply no-op', nochmal === null && doc.thoughts.length === 5);

  // Ergänzen-Pfad: neue Eingabe ergänzt alt2 statt zu doppeln
  const quelle2 = neuerGedanke('fokus ziel update: auch abends ohne handy', parseCapture('fokus ziel update', HEUTE), '2026-07-29T09:00:00.000Z');
  doc.thoughts.push(quelle2);
  const erg2 = applyEnrichment(doc, quelle2.id, [
    { titel: 'x', text: 'Abends ohne Handy arbeiten.', typ: 'ziel', tags: ['abend'], datum: null, uhrzeit: null, wiederholung: null, prio: 0, verknuepfungen: [], ergaenzt: alt2.id },
  ], { today: HEUTE, iso: '2026-07-29T09:00:05.000Z' });
  check('ergänzt registriert', erg2.ergaenztIn[0] === alt2.id);
  check('ergänzt marker im text', alt2.text.includes('— Ergänzt am 29.07.2026: Abends ohne Handy arbeiten.'), alt2.text);
  check('ergänzt tags gemerged', alt2.tags.includes('abend') && alt2.tags.includes('fokus'));
  check('quelle2 zusammengelegt', quelle2.status === 'zusammengelegt' && quelle2.mergedInto === alt2.id);
  check('quelle2 unsichtbar in suche', suche(doc, 'fokus ziel update').every((r) => r.gedanke.id !== quelle2.id));

  // leere KI-Antwort: Heuristik-Stand bleibt, aber enriched
  const quelle3 = neuerGedanke('kurzer gedanke', parseCapture('kurzer gedanke', HEUTE));
  doc.thoughts.push(quelle3);
  const erg3 = applyEnrichment(doc, quelle3.id, [], { today: HEUTE });
  check('leere items → enriched trotzdem', erg3 && quelle3.enriched === 1 && quelle3.titel === 'kurzer gedanke');
}

// ---- Modell: merge -------------------------------------------------------
{
  const basis = leeresDokument();
  const a = neuerGedanke('gemeinsam', { titel: 'Gemeinsam', text: 'gemeinsamer stand', typ: 'gedanke', tags: [] }, '2026-07-01T10:00:00.000Z');
  basis.thoughts.push(a);

  const handy = repariere(JSON.parse(serialisiere(basis)));
  const laptop = repariere(JSON.parse(serialisiere(basis)));

  // Handy: bearbeitet a (neuer), legt b an, hakt Routine ab
  const handyA = findeGedanke(handy, a.id);
  handyA.text = 'vom handy bearbeitet';
  handyA.updatedAt = '2026-07-29T12:00:00.000Z';
  const b = neuerGedanke('nur handy', { titel: 'Nur Handy', text: 'nur handy', typ: 'todo', tags: [] }, '2026-07-29T11:00:00.000Z');
  handy.thoughts.push(b);
  handy.routineChecks.push({ thoughtId: b.id, date: HEUTE });

  // Laptop: bearbeitet a (älter), legt c an + Link a–c, archiviert nichts
  const laptopA = findeGedanke(laptop, a.id);
  laptopA.text = 'vom laptop bearbeitet';
  laptopA.updatedAt = '2026-07-29T11:30:00.000Z';
  const c = neuerGedanke('nur laptop', { titel: 'Nur Laptop', text: 'nur laptop', typ: 'idee', tags: [] }, '2026-07-29T11:10:00.000Z');
  laptop.thoughts.push(c);
  addLink(laptop, a.id, c.id, 'gehört zusammen', 2);

  const vereint = mergeDocs(handy, laptop);
  check('merge: 3 gedanken', vereint.thoughts.length === 3);
  check('merge: neuerer gewinnt', findeGedanke(vereint, a.id).text === 'vom handy bearbeitet');
  check('merge: link überlebt', vereint.links.length === 1 && vereint.links[0].grund === 'gehört zusammen');
  check('merge: check überlebt', vereint.routineChecks.length === 1);
  check('merge: deterministisch', serialisiere(mergeDocs(laptop, handy)).length === serialisiere(vereint).length);
  check('merge: idempotent', serialisiere(mergeDocs(vereint, vereint)) === serialisiere(vereint));

  // Tombstone: archiviert auf einem Gerät bleibt archiviert nach Merge
  const handy2 = repariere(JSON.parse(serialisiere(vereint)));
  const g = findeGedanke(handy2, b.id);
  g.status = 'archiviert';
  g.updatedAt = '2026-07-29T13:00:00.000Z';
  const vereint2 = mergeDocs(repariere(JSON.parse(serialisiere(vereint))), handy2);
  check('merge: tombstone gewinnt', findeGedanke(vereint2, b.id).status === 'archiviert');
}

// ---- Suche ---------------------------------------------------------------
{
  const doc = leeresDokument();
  const t1 = neuerGedanke('', { titel: 'Orthopäde Termin', text: 'Kontrolle beim Orthopäden wegen Rücken', typ: 'termin', tags: ['gesundheit', 'rücken'], datum: '2026-09-23' }, '2026-07-10T10:00:00.000Z');
  const t2 = neuerGedanke('', { titel: 'Rücken stärken', text: 'Ziel: dreimal pro Woche Übungen für den Rücken', typ: 'ziel', tags: ['gesundheit', 'sport'] }, '2026-07-11T10:00:00.000Z');
  const t3 = neuerGedanke('', { titel: 'Steuer', text: 'Steuererklärung endlich abgeben', typ: 'frist', tags: ['papierkram'], datum: '2026-07-31' }, '2026-07-12T10:00:00.000Z');
  doc.thoughts.push(t1, t2, t3);

  check('fold umlaute', fold('Orthopäde ÜBUNG weiß') === 'orthopade ubung weiss');
  const r1 = suche(doc, 'orthopade');
  check('suche umlaut-tolerant', r1.length === 1 && r1[0].gedanke.id === t1.id);
  const r2 = suche(doc, 'rücken');
  check('suche feldgewichte: titel-treffer vorn', r2.length === 2 && r2[0].gedanke.id === t2.id, r2.map((x) => x.gedanke.titel).join(','));
  check('suche feindlich wirft nicht', Array.isArray(suche(doc, '((( ??? ***')) && suche(doc, '((( ??? ***').length === 0);
  check('suche leere query', suche(doc, '   ').length === 0);
  check('suche typ-filter', suche(doc, 'rücken', { typ: 'ziel' }).length === 1);

  addLink(doc, t1.id, t2.id, 'beide um den Rücken', 3);
  const kand = kandidatenFuer(doc, 'übungen für den rücken machen');
  check('kandidaten enthalten verwandte', kand.some((k) => k.id === t2.id));
  const retr = retrieval(doc, 'wann orthopäde?');
  check('retrieval expandiert übers netz', retr.some((t) => t.id === t2.id), retr.map((t) => t.titel).join(','));
  const tv = tagVerwandte(doc, t1, { ausser: new Set([t2.id]) });
  check('tag-verwandte respektieren ausschluss', tv.every((x) => x.gedanke.id !== t2.id));
}

// ---- Heute ---------------------------------------------------------------
{
  const doc = leeresDokument();
  const mk = (felder, created = '2026-07-20T10:00:00.000Z') => {
    const t = neuerGedanke('', felder, created);
    doc.thoughts.push(t);
    return t;
  };
  const ueberfaellig = mk({ titel: 'Rechnung zahlen', text: 'x', typ: 'frist', tags: [], datum: '2026-07-26', prio: 2 });
  const fristNah = mk({ titel: 'Steuer', text: 'x', typ: 'frist', tags: [], datum: '2026-07-31' });
  const todoWichtig = mk({ titel: 'Anruf Kasse', text: 'x', typ: 'todo', tags: [], prio: 3 }, '2026-07-01T10:00:00.000Z');
  mk({ titel: 'Irgendwann', text: 'x', typ: 'todo', tags: [], prio: 0 });
  const terminVergangen = mk({ titel: 'Alter Termin', text: 'x', typ: 'termin', tags: [], datum: '2026-07-01' });
  const terminNaechster = mk({ titel: 'Orthopäde', text: 'x', typ: 'termin', tags: [], datum: '2026-09-23', uhrzeit: '14:30' });
  mk({ titel: 'Zahnarzt', text: 'x', typ: 'termin', tags: [], datum: '2026-10-01' });
  const routineMi = mk({ titel: 'Meditieren', text: 'x', typ: 'routine', tags: [], wiederholung: 'daily' });
  mk({ titel: 'Joggen', text: 'x', typ: 'routine', tags: [], wiederholung: 'weekly:mo,do' });
  const glaube = mk({ titel: 'Ich bin dran', text: 'Ich bringe Dinge zu Ende.', typ: 'glaubenssatz', tags: [] });

  const heute = composeToday(doc, HEUTE);
  check('überfällig oben', heute.ueberfaellig.length === 1 && heute.ueberfaellig[0].gedanke.id === ueberfaellig.id);
  check('überfällig seitTagen', heute.ueberfaellig[0].seitTagen === 3);
  check('vergangener termin raus', ![heute.naechsterTermin?.gedanke.id, ...heute.kommendeTermine.map((k) => k.gedanke.id)].includes(terminVergangen.id));
  check('nächster termin korrekt', heute.naechsterTermin.gedanke.id === terminNaechster.id);
  check('kommende sortiert', heute.kommendeTermine.length === 2 && heute.kommendeTermine[1].gedanke.titel === 'Zahnarzt');
  check('frist countdown', heute.fristen[0].inTagen === 2 && heute.fristen[0].relativ === 'übermorgen');
  check('routine heute nur daily', heute.routinen.length === 1 && heute.routinen[0].gedanke.id === routineMi.id);
  check('fokus reihenfolge', heute.fokus[0].gedanke.id === ueberfaellig.id && heute.fokus[1].gedanke.id === fristNah.id && heute.fokus[2].gedanke.id === todoWichtig.id, JSON.stringify(heute.fokus.map((f) => f.gedanke.titel)));
  check('fokus quelle auto', heute.planQuelle === 'auto' && heute.planFehlt);
  check('motto deterministisch', gedankeDesTages(doc, HEUTE)?.id === glaube.id && heute.motto.id === glaube.id);

  // Routine abhaken ändert Fingerprint & Anzeige
  const fpVorher = planFingerprint(doc, HEUTE);
  doc.routineChecks.push({ thoughtId: routineMi.id, date: HEUTE });
  check('routine-check angezeigt', routinenHeute(doc, HEUTE)[0].erledigt === true);
  check('fingerprint reagiert auf check', planFingerprint(doc, HEUTE) !== fpVorher);

  // KI-Plan mit gültigem Fingerprint überschreibt Heuristik-Fokus
  doc.dayPlans[HEUTE] = {
    fokus: [{ id: todoWichtig.id, grund: 'die Kasse wartet seit Wochen' }],
    hinweis: 'Ein Anruf, dann ist Ruhe im Kopf.',
    warnungen: ['Frist Steuer übermorgen'],
    mottoId: glaube.id,
    fingerprint: planFingerprint(doc, HEUTE),
    createdAt: '2026-07-29T06:00:00.000Z',
  };
  const heute2 = composeToday(doc, HEUTE);
  check('ki-plan greift', heute2.planQuelle === 'ki' && heute2.fokus[0].gedanke.id === todoWichtig.id && !heute2.planFehlt);
  check('ki-hinweis da', heute2.planHinweis === 'Ein Anruf, dann ist Ruhe im Kopf.');

  // neue relevante Eingabe → Fingerprint bricht → Plan gilt als veraltet
  mk({ titel: 'Neues Todo', text: 'x', typ: 'todo', tags: [], prio: 1 });
  const heute3 = composeToday(doc, HEUTE);
  check('plan invalidiert nach neuem todo', heute3.planQuelle === 'auto' && heute3.planFehlt);

  // erledigter fokus-eintrag fällt raus
  ueberfaellig.status = 'erledigt';
  const heute4 = composeToday(doc, HEUTE);
  check('erledigtes verschwindet aus fokus & überfällig', heute4.ueberfaellig.length === 0 && heute4.fokus.every((f) => f.gedanke.id !== ueberfaellig.id));
}

console.log(`\n${ok} Prüfungen bestanden, ${schlecht} fehlgeschlagen.`);
process.exit(schlecht ? 1 : 0);
