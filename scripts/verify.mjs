// End-zu-End-Prüfung mit Playwright: komplette Nutzerreise gegen gemockte
// GitHub- und Claude-APIs — inklusive KI-Anreicherung, Tagesplan, Fragen-Modus
// und Sync-Konflikt. Screenshots landen in shots/ (gitignored).

import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const hier = dirname(fileURLToPath(import.meta.url));
const shots = join(hier, '..', 'shots');
mkdirSync(shots, { recursive: true });

const PORT = 8098;
const BASIS = `http://localhost:${PORT}`;
let fehler = 0;
const pruefe = (name, wahr, detail = '') => {
  if (wahr) console.log(`  ✓ ${name}`);
  else { fehler++; console.error(`  ✗ ${name} ${detail}`); }
};

// ---- Fake-GitHub (in-memory Repo) ----------------------------------------
const fakeRepo = { inhalt: null, sha: null, puts: 0, konfliktEinmal: false, konflikteGeliefert: 0 };
const neueSha = () => `sha-${++fakeRepo.puts}-${Math.random().toString(36).slice(2, 8)}`;

// ---- Fake-Claude ----------------------------------------------------------
const heute = new Intl.DateTimeFormat('sv-SE').format(new Date());
const addTage = (n) => {
  const d = new Date(Date.now() + n * 86400000);
  return new Intl.DateTimeFormat('sv-SE').format(d);
};
let claudeAufrufe = { enrich: 0, plan: 0, ask: 0 };

function enrichAntwort(raw) {
  const leer = { tags: [], datum: null, uhrzeit: null, wiederholung: null, prio: 0, verknuepfungen: [], ergaenzt: null };
  let items;
  if (raw.includes('zahnarzt')) {
    items = [
      { ...leer, titel: 'Zahnarzt', text: 'Zahnarzttermin.', typ: 'termin', tags: ['gesundheit'], datum: addTage(1), uhrzeit: '09:00' },
      { ...leer, titel: 'Idee: ADHS-Podcast', text: 'Eine Idee für einen Podcast über ADHS-Strategien im Alltag.', typ: 'idee', tags: ['podcast', 'adhs'] },
      { ...leer, titel: 'Waschmittel kaufen', text: 'Waschmittel kaufen.', typ: 'todo', tags: ['einkauf'], prio: 1 },
    ];
  } else if (raw.includes('orthopäde')) {
    items = [{ ...leer, titel: 'Orthopäde', text: 'Kontrolltermin beim Orthopäden.', typ: 'termin', tags: ['gesundheit', 'rücken'], datum: '2026-09-23', uhrzeit: '14:30', verknuepfungen: [{ id: '1', grund: 'beide kreisen um deine Gesundheit', staerke: 2 }] }];
  } else if (raw.includes('steuer')) {
    items = [{ ...leer, titel: 'Steuererklärung abgeben', text: 'Die Steuererklärung muss abgegeben werden.', typ: 'frist', tags: ['papierkram'], datum: addTage(2), prio: 3 }];
  } else if (raw.includes('joggen')) {
    items = [{ ...leer, titel: 'Joggen', text: 'Jeden Mittwoch joggen gehen.', typ: 'routine', tags: ['sport'], wiederholung: 'weekly:mi' }];
  } else if (raw.includes('zu Ende bringt')) {
    items = [{ ...leer, titel: 'Ich bringe Dinge zu Ende', text: 'Ich bin jemand, der Dinge zu Ende bringt.', typ: 'glaubenssatz', tags: ['selbstbild'] }];
  } else {
    items = [{ ...leer, titel: raw.slice(0, 40), text: raw, typ: 'gedanke' }];
  }
  return { items };
}

async function mocks(context) {
  await context.route('https://api.github.com/**', async (route) => {
    const req = route.request();
    const url = req.url();
    if (url.includes('/contents/memory.json')) {
      if (req.method() === 'GET') {
        if (!fakeRepo.inhalt) return route.fulfill({ status: 404, json: { message: 'Not Found' } });
        return route.fulfill({ status: 200, json: { content: Buffer.from(fakeRepo.inhalt, 'utf8').toString('base64'), sha: fakeRepo.sha, size: fakeRepo.inhalt.length } });
      }
      if (req.method() === 'PUT') {
        const body = req.postDataJSON();
        if (fakeRepo.konfliktEinmal) {
          fakeRepo.konfliktEinmal = false;
          fakeRepo.konflikteGeliefert++;
          return route.fulfill({ status: 409, json: { message: 'Conflict' } });
        }
        if (fakeRepo.sha && body.sha !== fakeRepo.sha) {
          fakeRepo.konflikteGeliefert++;
          return route.fulfill({ status: 409, json: { message: 'Conflict' } });
        }
        fakeRepo.inhalt = Buffer.from(body.content, 'base64').toString('utf8');
        fakeRepo.sha = neueSha();
        return route.fulfill({ status: 201, json: { content: { sha: fakeRepo.sha } } });
      }
    }
    if (/\/repos\/[^/]+\/[^/]+$/.test(url) && req.method() === 'GET') {
      return route.fulfill({ status: 200, json: { private: true, permissions: { push: true } } });
    }
    return route.fulfill({ status: 404, json: {} });
  });

  await context.route('https://api.anthropic.com/**', async (route) => {
    const req = route.request();
    if (req.url().includes('/v1/models')) {
      return route.fulfill({ status: 200, json: { data: [{ id: 'claude-sonnet-5' }] } });
    }
    const body = req.postDataJSON();
    const system = String(body.system || '');
    const user = String(body.messages?.[0]?.content || '');
    let nutzlast;
    if (system.includes('Sortier-Zentrum')) {
      claudeAufrufe.enrich++;
      const raw = (user.split('NEUE EINGABE:')[1] || '').replace(/"""/g, '').trim();
      nutzlast = enrichAntwort(raw);
    } else if (system.includes('Tagesplaner')) {
      claudeAufrufe.plan++;
      nutzlast = {
        fokus: [{ id: '1', grund: 'die Frist ist übermorgen — 20 Minuten reichen' }],
        hinweis: 'Ein Schritt heute, und dein Kopf hat Ruhe.',
        warnungen: ['Frist Steuererklärung übermorgen'],
        mottoId: null,
      };
    } else {
      claudeAufrufe.ask++;
      nutzlast = { antwort: 'Dein Orthopäden-Termin ist am 23.09.2026 um 14:30 Uhr.', quellen: ['1'] };
    }
    return route.fulfill({
      status: 200,
      json: { content: [{ type: 'text', text: JSON.stringify(nutzlast) }], stop_reason: 'end_turn', usage: {} },
    });
  });
}

// ---- Ablauf ---------------------------------------------------------------
const server = spawn('node', [join(hier, 'dev.js')], { stdio: 'ignore' });
await new Promise((r) => setTimeout(r, 700));

const browser = await chromium.launch();
const seitenFehler = [];
const konsolenFehler = [];

try {
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 2,
    serviceWorkers: 'block',
    locale: 'de-DE',
  });
  await mocks(context);
  const page = await context.newPage();
  page.on('pageerror', (e) => seitenFehler.push(String(e)));
  page.on('console', (m) => {
    // Erwartete HTTP-Stati der Mocks (memory.json existiert anfangs nicht; 409 wird
    // absichtlich simuliert) erzeugen Browser-Ressourcen-Logs — keine App-Fehler.
    if (m.type() === 'error' && !/Failed to load resource.*(404|409)/.test(m.text())) {
      konsolenFehler.push(m.text());
    }
  });

  // --- Einrichtung ---
  console.log('Einrichtungs-Assistent');
  await page.goto(BASIS);
  await page.getByRole('button', { name: 'Los geht’s' }).click();
  await page.getByLabel(/GitHub-Token/).fill('github_pat_test123');
  await page.screenshot({ path: join(shots, '0-setup.png') });
  await page.getByRole('button', { name: 'Weiter' }).click();
  await page.getByLabel(/Daten-Repo/).fill('eliseosafadi/second-memory-data');
  await page.getByRole('button', { name: 'Prüfen', exact: true }).click();
  await page.getByText('Passt: privates Repo').waitFor();
  pruefe('Repo-Prüfung meldet privat + Schreibzugriff', true);
  await page.getByRole('button', { name: 'Weiter' }).click();
  await page.getByLabel(/Anthropic-API/).fill('sk-ant-test');
  await page.getByRole('button', { name: 'Weiter' }).click();
  await page.getByRole('button', { name: 'Zweitgedächtnis öffnen' }).click();
  await page.getByText('Dein Zweitgedächtnis ist bereit.').waitFor();
  pruefe('Heute zeigt warmen Erststart', true);

  // --- Erfassen: chaotischer Mehrfach-Dump ---
  console.log('Eingeben & KI-Zerlegung');
  await page.locator('#tabbar a[data-tab=eingeben]').click();
  const eingabe = page.locator('#eingabe-text');
  await eingabe.fill('zahnarzt morgen 9 uhr!! und mir ist eingefallen dass ich ne idee für nen adhs podcast hab, außerdem waschmittel kaufen');
  await page.getByRole('button', { name: 'Merken' }).click();
  await page.getByText('In 3 Gedanken zerlegt:').waitFor({ timeout: 10_000 });
  await page.getByText(/einsortiert/).first().waitFor();
  pruefe('Dump wurde in 3 Gedanken zerlegt und morpht', true);
  pruefe('Eingabefeld ist wieder leer', (await eingabe.inputValue()) === '');

  const weitere = [
    'orthopäde 23.09.26 14:30',
    'steuererklärung bis übermorgen abgeben!!',
    'jeden mittwoch joggen',
    'Ich bin jemand, der Dinge zu Ende bringt.',
  ];
  for (const text of weitere) {
    await eingabe.fill(text);
    await page.getByRole('button', { name: 'Merken' }).click();
    await page.waitForTimeout(250);
  }
  await page.waitForFunction(() => !document.querySelector('.spinner'), { timeout: 15_000 });
  await page.screenshot({ path: join(shots, '1-eingeben.png'), fullPage: true });

  // --- Heute ---
  console.log('Heute-Seite');
  await page.locator('#tabbar a[data-tab=heute]').click();
  await page.getByText('Nächster Termin').waitFor();
  pruefe('Nächster Termin: Zahnarzt (morgen)', await page.getByText('Zahnarzt').first().isVisible());
  pruefe('Fristen-Countdown sichtbar', await page.getByText(/noch 2 Tage/).isVisible());
  await page.getByText('von Claude geplant').waitFor({ timeout: 10_000 });
  pruefe('KI-Tagesplan greift', true);
  pruefe('Plan-Hinweis sichtbar', await page.getByText('Ein Schritt heute').isVisible());
  pruefe('Warnung sichtbar', await page.getByText('Frist Steuererklärung übermorgen').isVisible());
  pruefe('Routine heute (Mittwoch)', await page.getByText('Joggen').first().isVisible());
  pruefe('Gedanke des Tages', await page.getByText('zu Ende bringt').first().isVisible());

  // Termin-Karte aufklappen
  await page.locator('.termin-gross').click();
  pruefe('Termin-Liste klappt auf (Orthopäde sichtbar)', await page.getByText('Orthopäde').first().isVisible());
  await page.screenshot({ path: join(shots, '2-heute.png'), fullPage: true });

  // Routine abhaken + Undo
  const check = page.locator('.karte', { hasText: 'Heute dran' }).locator('.check');
  await check.click();
  await page.getByText('Routine erledigt ✓').waitFor();
  await page.getByRole('button', { name: 'Rückgängig' }).click();
  await page.waitForTimeout(300);
  pruefe('Routine-Undo funktioniert', !(await check.evaluate((n) => n.classList.contains('an'))));

  // --- Gedächtnis: Suche, Detail, Pfad ---
  console.log('Gedächtnis');
  await page.locator('#tabbar a[data-tab=gedaechtnis]').click();
  const sucheFeld = page.locator('#suche-input');
  await sucheFeld.fill('orthopade');
  await page.getByText('Kontrolltermin beim Orthopäden').waitFor({ timeout: 5000 });
  pruefe('Suche umlaut-tolerant (orthopade → Orthopäde)', true);
  await page.locator('.zeile', { hasText: 'Orthopäde' }).first().click();
  await page.getByText('Dazu fällt dir ein').waitFor();
  pruefe('Assoziationen mit Begründung', await page.getByText('beide kreisen um deine Gesundheit').isVisible());
  await page.screenshot({ path: join(shots, '3-gedanke.png'), fullPage: true });

  // In einen verknüpften Gedanken springen → Pfad wächst
  await page.locator('.zeile.assoziation').first().click();
  await page.waitForTimeout(300);
  pruefe('Gedankenpfad sichtbar', await page.getByText('Dein Gedankenpfad').isVisible());

  // --- Fragen-Modus ---
  console.log('Frag dein Gedächtnis');
  await page.locator('#tabbar a[data-tab=gedaechtnis]').click();
  await page.getByRole('button', { name: 'Fragen', exact: true }).first().click();
  await page.locator('#suche-input').fill('wann ist mein orthopäden termin?');
  await page.locator('.eingabe-aktionen .primaer', { hasText: 'Fragen' }).click();
  await page.getByText('Dein Orthopäden-Termin ist am 23.09.2026').waitFor({ timeout: 5000 });
  pruefe('Antwort aus dem Gedächtnis mit Quellen-Chip', (await page.locator('.antwort-karte .aktion-chip').count()) > 0);
  await page.screenshot({ path: join(shots, '4-fragen.png'), fullPage: true });

  // --- Sync-Konflikt: nächster Push bekommt einmal 409 → Merge-Retry ---
  console.log('Sync-Konflikt');
  await page.waitForFunction(() => document.querySelector('#sync-punkt.ok'), { timeout: 15_000 });
  const putsVorher = fakeRepo.puts;
  fakeRepo.konfliktEinmal = true;
  await page.locator('#tabbar a[data-tab=eingeben]').click();
  await eingabe.fill('konflikt-test gedanke');
  await page.getByRole('button', { name: 'Merken' }).click();
  await page.waitForFunction(() => document.querySelector('#sync-punkt.ok'), { timeout: 20_000 });
  pruefe('409-Konflikt wird per Merge-Retry aufgelöst', fakeRepo.konflikteGeliefert >= 1 && fakeRepo.puts > putsVorher);
  pruefe('memory.json enthält alle Gedanken', (JSON.parse(fakeRepo.inhalt).thoughts || []).length >= 8, `sind: ${(JSON.parse(fakeRepo.inhalt).thoughts || []).length}`);

  // --- Neustart: alles noch da (IndexedDB + Remote) ---
  await page.reload();
  await page.locator('#tabbar a[data-tab=heute]').click();
  await page.getByText('Nächster Termin').waitFor();
  pruefe('Nach Neustart alles da', await page.getByText('Zahnarzt').first().isVisible());

  // --- Dark-Mode (Standard-Design) ---
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.waitForTimeout(300);
  await page.screenshot({ path: join(shots, '2b-heute-dunkel.png') });
  await page.emulateMedia({ colorScheme: 'light' });

  // --- Desktop-Screenshot ---
  await page.setViewportSize({ width: 1280, height: 860 });
  await page.waitForTimeout(400);
  await page.screenshot({ path: join(shots, '5-desktop-heute.png') });

  // --- Fehlerfreiheit ---
  pruefe('keine pageerrors', seitenFehler.length === 0, seitenFehler.join(' | '));
  pruefe('keine console.error', konsolenFehler.length === 0, konsolenFehler.join(' | '));
  pruefe('Claude wurde genutzt (enrich/plan/ask)', claudeAufrufe.enrich >= 5 && claudeAufrufe.plan >= 1 && claudeAufrufe.ask >= 1, JSON.stringify(claudeAufrufe));
} catch (e) {
  fehler++;
  console.error('✗ Abbruch:', e.message);
  try {
    const seiten = browser.contexts()[0]?.pages() || [];
    if (seiten[0]) await seiten[0].screenshot({ path: join(shots, 'fehler.png'), fullPage: true });
  } catch { /* egal */ }
} finally {
  await browser.close();
  server.kill();
}

console.log(fehler ? `\n${fehler} Prüfungen fehlgeschlagen.` : '\nAlle E2E-Prüfungen bestanden.');
process.exit(fehler ? 1 : 0);
