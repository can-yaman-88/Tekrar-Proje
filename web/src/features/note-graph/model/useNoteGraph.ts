import { useLibraryPlaces } from '@entities/attachment';
import { useNoteLinks, useNotes } from '@entities/note';
import { useToday } from '@shared/lib/date';
import { useMemo } from 'react';
import { buildGraph, type GraphOptions, localGraph } from './graph';

/** The student's graph with these options — and, around a note, its local part. */
export function useNoteGraph(options: GraphOptions, focus: { id: string; depth: number } | null = null) {
  const today = useToday();
  const notes = useNotes();
  const links = useNoteLinks();
  const places = useLibraryPlaces(today);
  const full = useMemo(() => buildGraph(notes.data ?? [], links.data ?? [], places.data, options), [links.data, notes.data, options, places.data]);
  const graph = useMemo(() => (focus ? localGraph(full, focus.id, focus.depth) : full), [focus, full]);
  // A project's notes take the project's colour, as a course's take the course's.
  const courseColors = useMemo(
    () => new Map([...(places.data?.courses ?? []).map((course) => [course.id, course.color] as const), ...(places.data?.projects ?? []).map((project) => [project.id, project.color] as const)]),
    [places.data],
  );
  const courses = useMemo(() => {
    const withNotes = new Set((notes.data ?? []).flatMap((note) => (note.projectId ? [note.projectId] : [])));
    return [
      ...(places.data?.courses ?? []).map((course) => ({ value: course.id, label: course.name })),
      ...(places.data?.projects ?? []).filter((project) => withNotes.has(project.id)).map((project) => ({ value: `project:${project.id}`, label: project.title })),
      { value: 'general', label: 'Genel' },
    ];
  }, [notes.data, places.data]);
  return { graph, courseColors, courses, loading: notes.isPending || links.isPending };
}
