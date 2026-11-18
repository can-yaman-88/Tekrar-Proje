import { createContext } from 'react';

/**
 * Where a note's ![[embed]] stands: alone on its line ("block": drawn as the
 * embedded note) or in the middle of a sentence ("inline": drawn as a link).
 */
export const EmbedPlacement = createContext<'block' | 'inline'>('inline');
