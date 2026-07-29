// Feste Gedanken-Typen des Zweitgedächtnisses.
// Jeder Typ hat Emoji, Anzeigename und eine Akzentfarbe für Chips.

export const TYPES = {
  termin:        { emoji: '📅', label: 'Termin',        farbe: '#e2856e' },
  frist:         { emoji: '⏳', label: 'Frist',         farbe: '#e26e6e' },
  todo:          { emoji: '✅', label: 'To-do',         farbe: '#7fb069' },
  routine:       { emoji: '🔁', label: 'Routine',       farbe: '#6ea3e2' },
  ziel:          { emoji: '🎯', label: 'Ziel',          farbe: '#f0d05e' },
  idee:          { emoji: '💡', label: 'Idee',          farbe: '#e2c46e' },
  erkenntnis:    { emoji: '🌱', label: 'Erkenntnis',    farbe: '#8ee2b0' },
  glaubenssatz:  { emoji: '🪞', label: 'Glaubenssatz',  farbe: '#b08ee2' },
  manifestation: { emoji: '✨', label: 'Manifestation', farbe: '#e28ec4' },
  wissen:        { emoji: '📚', label: 'Wissen',        farbe: '#6ec4e2' },
  howto:         { emoji: '🛠️', label: 'How-to',        farbe: '#c4b06e' },
  theorie:       { emoji: '🧩', label: 'Theorie',       farbe: '#9aa3e2' },
  gedanke:       { emoji: '💭', label: 'Gedanke',       farbe: '#a8b0c0' },
};

export const TYPE_KEYS = Object.keys(TYPES);

// Typen, die auf der Heute-Seite als "Gedanke des Tages" rotieren.
export const MOTTO_TYPES = ['glaubenssatz', 'manifestation', 'erkenntnis'];

// Typen, deren Änderung den Tagesplan beeinflusst.
export const PLAN_TYPES = ['termin', 'frist', 'todo', 'routine', 'ziel'];

export const STATUS = {
  OFFEN: 'offen',
  ERLEDIGT: 'erledigt',
  ARCHIVIERT: 'archiviert',
  ZUSAMMENGELEGT: 'zusammengelegt',
};

// Gedanken in diesen Zuständen tauchen in Listen/Suche nicht mehr auf.
export const HIDDEN_STATUS = [STATUS.ARCHIVIERT, STATUS.ZUSAMMENGELEGT];
