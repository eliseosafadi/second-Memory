// Einrichtungs-Assistent (erster Start) und Einstellungen.
// Führt in vier Schritten zu einem laufenden Zweitgedächtnis:
// 1) GitHub-Token  2) privates Daten-Repo  3) Claude-Schlüssel  4) App installieren.

import { el, leere } from './el.js';
import { ladeConfig, speichereConfig, exportiere } from './store.js';
import * as github from './github.js';
import * as brain from './brain.js';

const NEUES_REPO_NAME = 'second-memory-data';

function eingabe(labelText, wert, attrs = {}) {
  const feld = el('input', { value: wert || '', spellcheck: 'false', autocapitalize: 'off', autocomplete: 'off', ...attrs });
  return { label: el('label', {}, labelText, feld), feld };
}

function status(elm, art, text) {
  elm.className = `setup-status ${art}`;
  elm.textContent = text;
}

export function renderSetup(root, beiFertig) {
  const cfg = ladeConfig();
  let schritt = 0;
  const besitzer = () => (cfg.repo.includes('/') ? cfg.repo.split('/')[0] : '');

  const schritte = [renderWillkommen, renderToken, renderRepo, renderKey, renderInstallieren];

  function zeichne() {
    leere(root);
    root.append(
      el('div', { class: 'setup-logo' }, '🧠'),
      el('div', { class: 'setup-titel' }, 'Zweitgedächtnis'),
      el('p', { class: 'setup-unter' }, 'Dein Kopf. Ohne Vergessen.'),
      el('div', { class: 'fortschritt' }, schritte.map((_, i) => el('span', { class: i <= schritt ? 'aktiv' : '' }))),
      schritte[schritt](),
    );
    root.scrollTop = 0;
  }

  function nav({ weiterText = 'Weiter', weiterAktiv = true, beiWeiter } = {}) {
    const weiter = el('button', {
      class: 'primaer',
      disabled: !weiterAktiv,
      onclick: async () => {
        if (beiWeiter && (await beiWeiter()) === false) return;
        if (schritt < schritte.length - 1) { schritt++; zeichne(); }
        else beiFertig();
      },
    }, weiterText);
    const zurueck = schritt > 0
      ? el('button', { class: 'sekundaer', onclick: () => { schritt--; zeichne(); } }, 'Zurück')
      : null;
    return el('div', { class: 'setup-nav' }, zurueck, weiter);
  }

  function renderWillkommen() {
    return el('div', { class: 'setup-karte' },
      el('p', {}, el('strong', {}, 'Alles, was dir durch den Kopf geht, wirfst du hier rein'), ' — Termine, Ideen, To-dos, Erkenntnisse, Glaubenssätze. Claude sortiert es, verknüpft es wie ein echtes Gedächtnis und zeigt dir jeden Tag nur, was zählt.'),
      el('p', {}, 'Deine Gedanken gehören dir: Sie liegen in ', el('strong', {}, 'deinem eigenen privaten GitHub-Repo'), ' — mit kompletter Historie, für immer, auf all deinen Geräten.'),
      el('p', { class: 'leise' }, 'Die Einrichtung dauert einmalig ~5 Minuten. Du brauchst: dein GitHub-Konto und einen Anthropic-API-Schlüssel (für Claude).'),
      nav({ weiterText: 'Los geht’s' }),
    );
  }

  function renderToken() {
    const { label, feld } = eingabe('GitHub-Token (beginnt mit github_pat_… oder ghp_…)', cfg.pat, { placeholder: 'github_pat_…', type: 'password' });
    const st = el('div', { class: 'setup-status' });
    return el('div', { class: 'setup-karte' },
      el('p', { class: 'setup-schritt' }, 'Schritt 1 · GitHub-Schlüssel'),
      el('p', {}, 'Mit diesem Schlüssel darf die App in dein Daten-Repo schreiben — er bleibt nur auf diesem Gerät.'),
      el('ol', {},
        el('li', {}, 'Öffne ', el('a', { href: 'https://github.com/settings/personal-access-tokens/new', target: '_blank', rel: 'noopener' }, 'github.com → Fine-grained token erstellen'), '.'),
        el('li', {}, 'Name z. B. „Zweitgedächtnis“, Ablauf: längstmöglich (nach Ablauf einfach neu erzeugen).'),
        el('li', {}, el('strong', {}, 'Repository access → Only select repositories'), ' → wähle dein Daten-Repo (legst du im nächsten Schritt an — du kannst den Token danach noch anpassen).'),
        el('li', {}, el('strong', {}, 'Permissions → Contents → Read and write'), '.'),
        el('li', {}, 'Token kopieren und hier einfügen.'),
      ),
      el('div', { class: 'formular' }, label),
      st,
      nav({
        beiWeiter: async () => {
          cfg.pat = feld.value.trim();
          if (!cfg.pat) { status(st, 'problem', 'Bitte Token einfügen.'); return false; }
          speichereConfig(cfg);
          return true;
        },
      }),
    );
  }

  function renderRepo() {
    const vorschlag = cfg.repo || (besitzer() ? `${besitzer()}/${NEUES_REPO_NAME}` : NEUES_REPO_NAME);
    const { label, feld } = eingabe('Daten-Repo (benutzername/repo-name)', vorschlag, { placeholder: `dein-name/${NEUES_REPO_NAME}` });
    const st = el('div', { class: 'setup-status' });
    const pruefen = async () => {
      cfg.repo = feld.value.trim().replace(/^https?:\/\/github\.com\//, '').replace(/\/$/, '');
      feld.value = cfg.repo;
      status(st, 'warte', 'Prüfe…');
      const r = await github.pruefeRepo(cfg);
      if (!r.ok) { status(st, 'problem', r.grund); return false; }
      if (!r.privat) { status(st, 'problem', 'Dieses Repo ist ÖFFENTLICH — deine Gedanken wären für alle lesbar. Bitte ein privates Repo verwenden.'); return false; }
      if (!r.pushErlaubt) { status(st, 'problem', 'Der Token darf hier nicht schreiben — prüfe „Contents: Read and write“.'); return false; }
      status(st, 'ok', 'Passt: privates Repo, Schreibzugriff ✓');
      speichereConfig(cfg);
      return true;
    };
    return el('div', { class: 'setup-karte' },
      el('p', { class: 'setup-schritt' }, 'Schritt 2 · Dein Gedächtnis-Speicher'),
      el('p', {}, 'Lege ein ', el('strong', {}, 'privates'), ' Repo an, in dem deine Gedanken leben:'),
      el('ol', {},
        el('li', {}, el('a', { href: `https://github.com/new?name=${NEUES_REPO_NAME}&description=Mein+Zweitged%C3%A4chtnis+(privat)`, target: '_blank', rel: 'noopener' }, 'github.com/new öffnen'), ' — Name ist vorausgefüllt.'),
        el('li', {}, 'Wichtig: ', el('strong', {}, '„Private“ auswählen'), ', dann „Create repository“.'),
        el('li', {}, 'Falls dein Token „Only select repositories“ nutzt: das neue Repo dort noch freigeben (Token bearbeiten → Repository access).'),
      ),
      el('div', { class: 'formular' }, label),
      st,
      el('div', { class: 'setup-nav' },
        el('button', { class: 'sekundaer', onclick: pruefen }, 'Prüfen'),
      ),
      nav({ beiWeiter: pruefen }),
    );
  }

  function renderKey() {
    const { label, feld } = eingabe('Anthropic-API-Schlüssel (sk-ant-…)', cfg.anthropicKey, { placeholder: 'sk-ant-…', type: 'password' });
    const st = el('div', { class: 'setup-status' });
    return el('div', { class: 'setup-karte' },
      el('p', { class: 'setup-schritt' }, 'Schritt 3 · Claude verbinden'),
      el('p', {}, 'Claude versteht deine chaotischen Eingaben, sortiert sie ein, verknüpft sie und plant deinen Tag. Abgerechnet wird nach Verbrauch — bei täglicher Nutzung meist ', el('strong', {}, '1–5 € im Monat'), '.'),
      el('ol', {},
        el('li', {}, el('a', { href: 'https://console.anthropic.com/settings/keys', target: '_blank', rel: 'noopener' }, 'console.anthropic.com'), ' öffnen (Konto anlegen, kleines Guthaben aufladen).'),
        el('li', {}, '„Create Key“ → kopieren → hier einfügen.'),
      ),
      el('div', { class: 'formular' }, label),
      st,
      el('p', { class: 'leise' }, 'Du kannst das auch überspringen — Speichern, Termine und Suche funktionieren sofort, Claude sortiert alles nach, sobald du den Schlüssel einträgst.'),
      el('div', { class: 'setup-nav' },
        el('button', { class: 'sekundaer', onclick: () => { schritt++; zeichne(); } }, 'Später'),
      ),
      nav({
        beiWeiter: async () => {
          cfg.anthropicKey = feld.value.trim();
          if (!cfg.anthropicKey) { status(st, 'problem', 'Leer — nutze „Später“, wenn du ohne KI starten willst.'); return false; }
          status(st, 'warte', 'Prüfe Verbindung…');
          const r = await brain.testeKey(cfg);
          if (!r.ok) { status(st, 'problem', `${r.grund} (Schlüssel wird trotzdem gespeichert)`); }
          speichereConfig(cfg);
          return true;
        },
      }),
    );
  }

  function renderInstallieren() {
    const istIOS = /iP(hone|ad|od)/.test(navigator.userAgent);
    return el('div', { class: 'setup-karte' },
      el('p', { class: 'setup-schritt' }, 'Schritt 4 · Aufs Handy'),
      el('p', {}, 'Installiere die Seite als App, damit dein Zweitgedächtnis immer einen Fingertipp entfernt ist:'),
      istIOS
        ? el('ol', {},
          el('li', {}, 'Unten in Safari auf ', el('strong', {}, 'Teilen'), ' (Viereck mit Pfeil) tippen.'),
          el('li', {}, el('strong', {}, '„Zum Home-Bildschirm“'), ' wählen → „Hinzufügen“.'),
        )
        : el('ol', {},
          el('li', {}, 'Im Browser-Menü (⋮) ', el('strong', {}, '„App installieren“'), ' bzw. „Zum Startbildschirm hinzufügen“ wählen.'),
        ),
      el('p', {}, 'Auf jedem weiteren Gerät: einfach dieselbe Adresse öffnen und Token + Schlüssel noch einmal eintragen — deine Gedanken sind sofort da.'),
      nav({ weiterText: 'Zweitgedächtnis öffnen' }),
    );
  }

  zeichne();
}

// ---- Einstellungen (Zahnrad) ---------------------------------------------

export function renderEinstellungen(schliessen, { beiGespeichert } = {}) {
  const cfg = ladeConfig();
  const pat = eingabe('GitHub-Token', cfg.pat, { type: 'password' });
  const repo = eingabe('Daten-Repo (benutzer/repo)', cfg.repo);
  const key = eingabe('Anthropic-API-Schlüssel', cfg.anthropicKey, { type: 'password', placeholder: 'leer = ohne KI' });
  const modell = el('select', {},
    brain.MODELLE.map((m) => el('option', { value: m.id, selected: cfg.model === m.id }, m.label)),
  );
  const st = el('div', { class: 'setup-status' });

  return el('div', {},
    el('h2', {}, '⚙️ Einstellungen'),
    el('div', { class: 'formular' },
      pat.label, repo.label, key.label,
      el('label', {}, 'Claude-Modell', modell),
    ),
    st,
    el('div', { class: 'setup-nav' },
      el('button', {
        class: 'primaer',
        onclick: async () => {
          Object.assign(cfg, {
            pat: pat.feld.value.trim(),
            repo: repo.feld.value.trim().replace(/^https?:\/\/github\.com\//, '').replace(/\/$/, ''),
            anthropicKey: key.feld.value.trim(),
            model: modell.value,
          });
          speichereConfig(cfg);
          status(st, 'ok', 'Gespeichert.');
          beiGespeichert?.();
          setTimeout(schliessen, 500);
        },
      }, 'Speichern'),
      el('button', { class: 'sekundaer', onclick: schliessen }, 'Abbrechen'),
    ),
    el('div', { class: 'detail-aktionen', style: { marginTop: '18px' } },
      el('button', { class: 'sekundaer', onclick: () => exportiere() }, '⬇️ Alles als Datei exportieren'),
    ),
    el('p', { class: 'leise' }, 'Dein Gedächtnis liegt als ', el('code', { class: 'inline' }, 'memory.json'), ' in deinem privaten Repo — jede Änderung ist dort als Historie einsehbar. Schlüssel bleiben nur auf diesem Gerät.'),
  );
}
