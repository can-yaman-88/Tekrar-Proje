// MAS rows as an outside AI names them: a two-letter kind and the first eight
// hex digits of the row's id (MP1a2b3c4d is a project). Like the school
// radar's U… codes they are not thread handles: a morning job in a new
// conversation can still name the task it listed yesterday, and the study
// side's handle letters (P plan rule, E file, M memory) keep their meanings.
export const MAS_PREFIX = {
  project: 'MP',
  task: 'MG',
  page: 'MS',
  link: 'ML',
  goal: 'MA',
  milestone: 'MH',
  routine: 'MR',
  alert: 'ME',
  note: 'MN',
  file: 'MF',
} as const;

export type MasKind = keyof typeof MAS_PREFIX;

export const KIND_WORD: Record<MasKind, string> = {
  project: 'proje',
  task: 'görev',
  page: 'sayfa (aşama)',
  link: 'bağlantı',
  goal: 'aylık hedef',
  milestone: 'haftalık kilometre taşı',
  routine: 'rutin',
  alert: 'Gmail uyarısı',
  note: 'proje notu',
  file: 'proje dosyası',
};

export const masCode = (kind: MasKind, id: string): string => `${MAS_PREFIX[kind]}${id.replace(/-/g, '').slice(0, 8).toLowerCase()}`;

/** The id prefix a code names, when it is a code of that kind ("[MG1a2b3c4d]" and "mg1A2B3C4D" too). */
export function codePrefix(code: string, kind: MasKind): string | null {
  const match = /^\[?([A-Za-z]{2})([0-9a-fA-F]{8})\]?$/.exec(code.trim());
  if (!match || match[1]!.toUpperCase() !== MAS_PREFIX[kind]) return null;
  return match[2]!.toLowerCase();
}

/**
 * The uuids that start with a prefix, as a range the database can search
 * (uuids sort by their bytes, so by their hex digits).
 */
export const idRange = (prefix: string): [string, string] => [`${prefix}-0000-0000-0000-000000000000`, `${prefix}-ffff-ffff-ffff-ffffffffffff`];

/** Which of a list of ids a code names: exactly one, or none (an unknown or an ambiguous code). */
export function pickByCode(code: string, kind: MasKind, ids: readonly string[]): string | null {
  const prefix = codePrefix(code, kind);
  if (!prefix) return null;
  const found = ids.filter((id) => id.toLowerCase().startsWith(prefix));
  return found.length === 1 ? found[0]! : null;
}

/** "Tanınmayan: MG…, MP… — mas_get_state ile güncel kodları al." */
export const unknownLine = (unknown: readonly string[], how = 'mas_get_state ya da mas_list_tasks'): string[] =>
  unknown.length > 0 ? [`Tanınmayan kod: ${unknown.join(', ')} — güncel kodları ${how} ile al.`] : [];
