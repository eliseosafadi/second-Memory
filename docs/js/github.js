// GitHub als Gedächtnis-Speicher: memory.json im privaten Daten-Repo,
// gelesen/geschrieben über die Contents-API (CORS-fähig, Fine-grained-PAT).
// Jeder Sync ist ein Commit — die komplette Historie deines Gedächtnisses
// liegt damit versioniert in deinem eigenen Repo.

const API = 'https://api.github.com';
export const DATEI = 'memory.json';

export class GitHubError extends Error {
  constructor(nachricht, status = 0) {
    super(nachricht);
    this.status = status;
  }
}
export class KonfliktError extends GitHubError {}

function kopfzeilen(cfg) {
  return {
    Authorization: `Bearer ${cfg.pat}`,
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
  };
}

// UTF-8-sicheres Base64 (btoa allein zerbricht an Umlauten).
export function b64encode(str) {
  const bytes = new TextEncoder().encode(str);
  let bin = '';
  const BLOCK = 0x8000;
  for (let i = 0; i < bytes.length; i += BLOCK) {
    bin += String.fromCharCode(...bytes.subarray(i, i + BLOCK));
  }
  return btoa(bin);
}

export function b64decode(b64) {
  const bin = atob(b64.replace(/\s/g, ''));
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new TextDecoder().decode(bytes);
}

async function anfrage(cfg, pfad, optionen = {}) {
  let resp;
  try {
    resp = await fetch(`${API}${pfad}`, {
      ...optionen,
      headers: { ...kopfzeilen(cfg), ...(optionen.headers || {}) },
      signal: optionen.signal ?? AbortSignal.timeout(30_000),
    });
  } catch {
    throw new GitHubError('GitHub nicht erreichbar (offline?).');
  }
  return resp;
}

// memory.json holen. null, wenn die Datei (noch) nicht existiert.
export async function holeDatei(cfg) {
  const resp = await anfrage(cfg, `/repos/${cfg.repo}/contents/${DATEI}`);
  if (resp.status === 404) return null;
  if (resp.status === 401) throw new GitHubError('GitHub-Token ungültig oder abgelaufen.', 401);
  if (resp.status === 403) throw new GitHubError('GitHub-Token darf dieses Repo nicht lesen.', 403);
  if (!resp.ok) throw new GitHubError(`GitHub-Fehler ${resp.status}.`, resp.status);
  const json = await resp.json();
  let text;
  if (typeof json.content === 'string' && json.content) {
    text = b64decode(json.content);
  } else {
    // Dateien > 1 MB liefern keinen content mehr — dann roh nachladen.
    const roh = await anfrage(cfg, `/repos/${cfg.repo}/contents/${DATEI}`, {
      headers: { Accept: 'application/vnd.github.raw+json' },
    });
    if (!roh.ok) throw new GitHubError(`GitHub-Fehler ${roh.status} beim Laden.`, roh.status);
    text = await roh.text();
  }
  let daten = null;
  try { daten = JSON.parse(text); } catch { daten = null; }
  return { daten, sha: json.sha, groesse: json.size ?? text.length };
}

// memory.json schreiben. Bei parallelem Schreiben eines anderen Geräts → KonfliktError.
export async function schreibeDatei(cfg, text, sha, nachricht) {
  const resp = await anfrage(cfg, `/repos/${cfg.repo}/contents/${DATEI}`, {
    method: 'PUT',
    body: JSON.stringify({
      message: nachricht,
      content: b64encode(text),
      ...(sha ? { sha } : {}),
    }),
  });
  if (resp.status === 409 || resp.status === 422) {
    throw new KonfliktError('Ein anderes Gerät hat parallel gespeichert.', resp.status);
  }
  if (resp.status === 401) throw new GitHubError('GitHub-Token ungültig oder abgelaufen.', 401);
  if (resp.status === 403) throw new GitHubError('GitHub-Token darf in dieses Repo nicht schreiben.', 403);
  if (!resp.ok) throw new GitHubError(`GitHub-Fehler ${resp.status} beim Speichern.`, resp.status);
  const json = await resp.json();
  return { sha: json.content?.sha || null };
}

// Für den Einrichtungs-Assistenten: existiert das Repo, ist es privat, darf der Token ran?
export async function pruefeRepo(cfg) {
  if (!/^[\w.-]+\/[\w.-]+$/.test(cfg.repo || '')) {
    return { ok: false, grund: 'Bitte als "benutzer/repo-name" angeben.' };
  }
  const resp = await anfrage(cfg, `/repos/${cfg.repo}`);
  if (resp.status === 404) return { ok: false, fehlt: true, grund: 'Repo nicht gefunden (existiert es? darf der Token darauf zugreifen?).' };
  if (resp.status === 401) return { ok: false, grund: 'Token ungültig.' };
  if (resp.status === 403) return { ok: false, grund: 'Token hat keinen Zugriff auf dieses Repo.' };
  if (!resp.ok) return { ok: false, grund: `GitHub-Fehler ${resp.status}.` };
  const json = await resp.json();
  return { ok: true, privat: !!json.private, pushErlaubt: !!json.permissions?.push };
}
