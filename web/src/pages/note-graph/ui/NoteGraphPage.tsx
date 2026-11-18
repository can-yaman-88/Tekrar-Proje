import { foldNoteText, NOTE_KIND_LABEL, type NoteKind, useNotes } from '@entities/note';
import { DEFAULT_GRAPH_OPTIONS, type GraphColorBy, graphNodePath, type GraphOptions, GraphView, useNoteGraph } from '@features/note-graph';
import { notePath, paths } from '@shared/config';
import { Button, Page, SegmentedControl, Skeleton, Switch, ToggleChip } from '@shared/ui';
import { ArrowLeft, X } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';

const KINDS: NoteKind[] = ['general', 'lecture', 'concept', 'feynman', 'daily', 'canvas'];

/**
 * The knowledge graph (Obsidian's graph view): every note, the topics and
 * courses they link to or sit on, coloured by course, tag or kind and
 * narrowed by any of them; `?focus=` draws one note's neighbourhood.
 */
export function NoteGraphPage() {
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const notes = useNotes();
  const focusId = params.get('focus');
  const [depth, setDepth] = useState<'1' | '2' | '3'>('2');
  const [colorBy, setColorBy] = useState<GraphColorBy>('course');
  const [options, setOptions] = useState<GraphOptions>(DEFAULT_GRAPH_OPTIONS);
  const [labels, setLabels] = useState(false);
  const focus = useMemo(() => (focusId ? { id: focusId, depth: Number(depth) } : null), [depth, focusId]);
  const { graph, courseColors, courses, loading } = useNoteGraph(options, focus);
  const focusNote = focusId ? notes.data?.find((note) => note.id === focusId) : undefined;
  const tags = useMemo(() => {
    const counts = new Map<string, { label: string; count: number }>();
    for (const note of notes.data ?? []) for (const tag of note.tags) {
      const key = foldNoteText(tag);
      counts.set(key, { label: counts.get(key)?.label ?? tag, count: (counts.get(key)?.count ?? 0) + 1 });
    }
    return [...counts.values()].sort((a, b) => b.count - a.count).slice(0, 24);
  }, [notes.data]);
  const toggle = <K extends 'courses' | 'tags' | 'kinds'>(key: K, value: GraphOptions[K][number]) =>
    setOptions((was) => {
      const list = was[key] as readonly string[];
      return { ...was, [key]: list.includes(value) ? list.filter((one) => one !== value) : [...list, value] };
    });

  return (
    <Page
      title="Bilgi grafiği"
      description="Notların, bağlandıkları konular ve dersler. Sürükle, tekerlekle yakınlaştır; bir noktaya tıkla, açılsın."
      width="full"
      actions={
        <Link to={paths.notes}>
          <Button variant="secondary" icon={ArrowLeft}>
            Notlar
          </Button>
        </Link>
      }
    >
      <div className="grid gap-4 lg:grid-cols-[16rem_minmax(0,1fr)]">
        <aside className="space-y-4 text-[13px]">
          {focusId ? (
            <div className="rounded-xl border border-primary/30 bg-primary-muted/40 p-3">
              <p className="mb-2 font-medium text-fg">
                Odak: <Link to={notePath(focusId)} className="hover:underline">{focusNote?.title ?? 'not'}</Link>
              </p>
              <SegmentedControl<'1' | '2' | '3'>
                label="Derinlik"
                value={depth}
                onChange={setDepth}
                options={[
                  { value: '1', label: '1 adım' },
                  { value: '2', label: '2' },
                  { value: '3', label: '3' },
                ]}
              />
              <Button size="sm" variant="ghost" icon={X} className="mt-2" onClick={() => setParams(new URLSearchParams(), { replace: true })}>
                Bütün grafik
              </Button>
            </div>
          ) : null}
          <div>
            <p className="mb-1.5 font-medium text-fg">Renk</p>
            <SegmentedControl<GraphColorBy>
              label="Renk"
              value={colorBy}
              onChange={setColorBy}
              options={[
                { value: 'course', label: 'Ders' },
                { value: 'tag', label: 'Etiket' },
                { value: 'kind', label: 'Tür' },
              ]}
            />
          </div>
          <div className="space-y-2">
            <label className="flex items-center justify-between gap-2 text-fg">
              Konular ve dersler
              <Switch label="Konular ve dersler" checked={options.rows} onChange={(rows) => setOptions((was) => ({ ...was, rows }))} />
            </label>
            <label className="flex items-center justify-between gap-2 text-fg">
              Bağlantısız notlar
              <Switch label="Bağlantısız notlar" checked={options.orphans} onChange={(orphans) => setOptions((was) => ({ ...was, orphans }))} />
            </label>
            <label className="flex items-center justify-between gap-2 text-fg">
              Henüz yazılmamış notlar
              <Switch label="Henüz yazılmamış notlar" checked={options.ghosts} onChange={(ghosts) => setOptions((was) => ({ ...was, ghosts }))} />
            </label>
            <label className="flex items-center justify-between gap-2 text-fg">
              Bütün adlar
              <Switch label="Bütün adlar" checked={labels} onChange={setLabels} />
            </label>
          </div>
          <div>
            <p className="mb-1.5 font-medium text-fg">Ders</p>
            <div className="flex flex-wrap gap-1">
              {courses.map((course) => (
                <ToggleChip key={course.value} selected={options.courses.includes(course.value)} onClick={() => toggle('courses', course.value)}>
                  {course.label}
                </ToggleChip>
              ))}
            </div>
          </div>
          <div>
            <p className="mb-1.5 font-medium text-fg">Tür</p>
            <div className="flex flex-wrap gap-1">
              {KINDS.map((kind) => (
                <ToggleChip key={kind} selected={options.kinds.includes(kind)} onClick={() => toggle('kinds', kind)}>
                  {NOTE_KIND_LABEL[kind]}
                </ToggleChip>
              ))}
            </div>
          </div>
          {tags.length > 0 ? (
            <div>
              <p className="mb-1.5 font-medium text-fg">Etiket</p>
              <div className="flex flex-wrap gap-1">
                {tags.map((tag) => (
                  <ToggleChip key={tag.label} selected={options.tags.includes(tag.label)} onClick={() => toggle('tags', tag.label)}>
                    #{tag.label}
                  </ToggleChip>
                ))}
              </div>
            </div>
          ) : null}
          <p className="text-xs text-fg-subtle">
            {graph.nodes.length} düğüm · {graph.edges.length} bağlantı
          </p>
        </aside>
        {loading ? (
          <Skeleton className="h-[70dvh] w-full" />
        ) : graph.nodes.length === 0 ? (
          <div className="flex h-[70dvh] items-center justify-center rounded-xl border border-dashed border-border text-sm text-fg-muted">Bu süzgeçle grafikte hiçbir şey yok.</div>
        ) : (
          <GraphView graph={graph} colorBy={colorBy} courseColors={courseColors} focusId={focusId} allLabels={labels} onOpen={(node) => navigate(graphNodePath(node))} className="h-[72dvh]" />
        )}
      </div>
    </Page>
  );
}
