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

/**
 * Valida o identificador de coleção devolvido pela IA.
 * A interpretação do pedido do usuário (ex: "músicas de natal", "cantata", "musical")
 * fica a cargo da IA; aqui só aceitamos IDs conhecidos (ou o próprio rótulo da coleção),
 * para não confiar em valores inventados.
 */
export function resolveCollectionId(value) {
  if (!value) return null;
  if (COLLECTIONS[value]) return value;
  const norm = normalizeText(value).replace(/[^a-z0-9]/g, '');
  for (const collection of Object.values(COLLECTIONS)) {
    const idNorm = normalizeText(collection.id).replace(/[^a-z0-9]/g, '');
    const labelNorm = normalizeText(collection.label).replace(/[^a-z0-9]/g, '');
    if (norm === idNorm || norm === labelNorm) return collection.id;
  }
  return null;
}
