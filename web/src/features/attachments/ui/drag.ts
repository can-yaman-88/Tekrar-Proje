import type { DragEvent } from 'react';

/** A drag that carries files from the computer (not text, not a link from the page). */
export const hasFiles = (event: DragEvent) => Array.from(event.dataTransfer.types).includes('Files');
