export const MUSICAL_NATAL_2026_ID = 'musical_natal_2026';

export const MUSICAL_NATAL_2026_SONGS = [
  'Onde estavam?',
  'Povos Cantai',
  'Glória a Deus nas alturas',
  'Ó Noite Santa!',
  'Quem é o Menino?',
  'Ó Vem pecador!',
  'Presente de Natal',
  'Juntos pra Sempre',
];

export const COLLECTIONS = {
  [MUSICAL_NATAL_2026_ID]: {
    id: MUSICAL_NATAL_2026_ID,
    label: 'Musical de Natal 2026',
    songs: MUSICAL_NATAL_2026_SONGS,
  },
};

export const VOICE_GROUPS = {
  todos: ['soprano', 'contralto', 'tenor', 'baixo'],
};

const VOICE_ALIASES = {
  soprano: 'soprano',
  sopranos: 'soprano',
  contralto: 'contralto',
  contraltos: 'contralto',
  tenor: 'tenor',
  tenores: 'tenor',
  baixo: 'baixo',
  baixos: 'baixo',
  baritono: 'baritono',
  baritonos: 'baritono',
  todos: 'todos',
  todas: 'todos',
};

export function normalizeText(str) {
  return (str || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

export function normalizeVoicePart(voicePart) {
  if (!voicePart) return null;
  const norm = normalizeText(voicePart).replace(/[^a-z0-9]/g, '');
  return VOICE_ALIASES[norm] || normalizeText(voicePart);
}

export function detectCollectionFromText(text) {
  const norm = normalizeText(text);
  if (
    norm.includes('musical de natal') ||
    norm.includes('musical natal') ||
    norm.includes('cantata de natal') ||
    norm.includes('cantata natal') ||
    norm === 'musical_natal_2026'
  ) {
    return MUSICAL_NATAL_2026_ID;
  }
  return null;
}
