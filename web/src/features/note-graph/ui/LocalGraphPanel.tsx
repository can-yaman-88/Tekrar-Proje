import { notesGraphPath } from '@shared/config';
import { Card, CardHeader, SegmentedControl } from '@shared/ui';
import { Waypoints } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { DEFAULT_GRAPH_OPTIONS, graphNodePath } from '../model/graph';
import { useNoteGraph } from '../model/useNoteGraph';
import { GraphView } from './GraphView';

/** Beside a note: its local graph — the notes, topics and courses one or two links away. */
export function LocalGraphPanel({ noteId }: { noteId: string }) {
  const navigate = useNavigate();
  const [depth, setDepth] = useState<'1' | '2'>('1');
  const focus = useMemo(() => ({ id: noteId, depth: Number(depth) }), [depth, noteId]);
  const { graph, courseColors } = useNoteGraph(DEFAULT_GRAPH_OPTIONS, focus);
  return (
    <Card>
      <CardHeader
        icon={Waypoints}
        title="Yerel grafik"
        actions={
          <SegmentedControl<'1' | '2'>
            label="Derinlik"
            value={depth}
            onChange={setDepth}
            options={[
              { value: '1', label: '1' },
              { value: '2', label: '2' },
            ]}
          />
        }
      />
      <div className="px-3 pb-3">
        {graph.nodes.length <= 1 ? (
          <p className="px-2 pb-2 text-[13px] text-fg-subtle">Bu not henüz hiçbir yere bağlı değil. [[ ile bir nota ya da konuya bağla.</p>
        ) : (
          <GraphView graph={graph} colorBy="course" courseColors={courseColors} focusId={noteId} onOpen={(node) => navigate(graphNodePath(node))} className="h-64" />
        )}
        <Link to={notesGraphPath({ focus: noteId })} className="mt-2 inline-block px-1 text-xs text-fg-muted hover:text-primary">
          Bütün grafikte aç →
        </Link>
      </div>
    </Card>
  );
}
