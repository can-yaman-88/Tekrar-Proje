import { useLibraryPlaces, type LibraryPlaces } from '@entities/attachment';
import {
  cleanTags,
  fillTemplate,
  NOTE_KIND_ICON,
  NOTE_KIND_LABEL,
  NOTE_TEMPLATES,
  NOTE_TITLE_MAX,
  type Note,
  type NoteKind,
  type NoteOrigin,
  type NotePlace,
  noteProjectsReady,
  noteTemplate,
  type NoteTemplateId,
  studyDay,
  useNoteTemplates,
  useRemoveNoteTemplate,
} from '@entities/note';
import { useHiddenModules } from '@entities/profile';
import { notePath } from '@shared/config';
import { useToday } from '@shared/lib/date';
import { describeError } from '@shared/lib/errors';
import { showToast } from '@shared/lib/toast';
import { cn } from '@shared/lib/cn';
import { Button, Dialog, TextField } from '@shared/ui';
import { Markdown } from '@shared/ui/markdown';
import { FilePlus2, StickyNote, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { useNavigate } from 'react-router';
import { type Destination, destinationLabel } from '../model/drafts';
import { notesLabel, type NoteActions } from '../model/useNoteActions';
import { DestinationPicker } from './LibraryDialogs';

/** A note's place as the picker reads it: a topic's note, a course's, a project's (or its page's), or none. */
const destinationOf = (place: NotePlace | null | undefined): Destination =>
  place?.projectId || place?.projectPageId
    ? { courseId: null, topicId: null, projectId: place.projectId ?? null, projectPageId: place.projectPageId ?? null }
    : { courseId: place?.courseId ?? null, topicId: place?.topicId ?? null };

/** A place known by its topic alone (a cited topic, the task's) or its page alone learns its course or project once the places are read. */
function completed(destination: Destination, places: LibraryPlaces | undefined): Destination {
  if (destination.topicId && !destination.courseId) {
    return { ...destination, courseId: places?.topics.find((topic) => topic.id === destination.topicId)?.courseId ?? null };
  }
  if (destination.projectPageId && !destination.projectId) {
    return { ...destination, projectId: places?.projectPages?.find((page) => page.id === destination.projectPageId)?.projectId ?? null };
  }
  return destination;
}

/** A note may sit in a MAS project where the database knows projects (db push done). */
const notesInProjects = (): boolean => noteProjectsReady() !== false;

/** What "Not olarak kaydet" keeps: a title to start from, the text, where it goes and where it came from. */
export interface NoteDraft {
  title: string;
  body: string;
  origin: NoteOrigin;
  sourceMessageId: string | null;
  /** What kind of note it becomes (a Feynman review kept: feynman); general when unsaid. */
  kind?: Exclude<NoteKind, 'daily'>;
  /** Where it goes unless the student picks another place; a task keeps it on that task too. */
  place: NotePlace & { taskTitle?: string | null };
}

/**
 * "Not olarak kaydet": an assistant answer (or a quiz's notes) kept as a note
 * of the library — its own kind, not a file. The student names it and picks
 * where it goes; the text can be edited afterwards on the note's page.
 */
export function SaveNoteDialog({ draft, actions, onClose, onSaved }: { draft: NoteDraft | null; actions: NoteActions; onClose: () => void; onSaved?: (id: string) => void }) {
  const today = useToday();
  const places = useLibraryPlaces(today);
  const navigate = useNavigate();
  const [shown, setShown] = useState<NoteDraft | null>(null);
  const [title, setTitle] = useState('');
  const [destination, setDestination] = useState<Destination>(destinationOf(null));
  const [onTask, setOnTask] = useState(false);
  if (draft !== shown) {
    setShown(draft);
    setTitle(draft?.title ?? '');
    setDestination(destinationOf(draft?.place));
    setOnTask(Boolean(draft?.place.taskId));
  }
  const where = completed(destination, places.data);
  const taskStays = Boolean(draft?.place.taskId) && where.topicId === (draft?.place.topicId ?? null);

  const save = async () => {
    if (!draft) return;
    const clean = title.replace(/\s+/g, ' ').trim();
    if (!clean) {
      showToast('Nota bir ad ver.', 'info');
      return;
    }
    const id = await actions.createNote({
      title: clean,
      body: draft.body,
      origin: draft.origin,
      sourceMessageId: draft.sourceMessageId,
      ...(draft.kind ? { kind: draft.kind } : {}),
      place: { ...where, taskId: taskStays && onTask ? (draft.place.taskId ?? null) : null },
    });
    if (!id) return;
    onClose();
    onSaved?.(id);
    showToast(`Not kaydedildi → ${destinationLabel(where, places.data)}`, 'success', { label: 'Aç', onClick: () => navigate(notePath(id)) });
  };

  return (
    <Dialog
      open={draft !== null}
      onClose={onClose}
      size="lg"
      title="Not olarak kaydet"
      description="Notlar dosyalardan ayrı bir türdür: Dosyalar’da, konunun ve görevin sayfasında kendi bölümünde durur; asistana # ile verebilirsin."
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Vazgeç
          </Button>
          <Button icon={StickyNote} loading={actions.creating} onClick={() => void save()}>
            Kaydet
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <TextField label="Adı" value={title} onChange={(event) => setTitle(event.target.value)} maxLength={NOTE_TITLE_MAX} data-autofocus />
        <DestinationPicker places={places.data} value={where} onChange={setDestination} withProjects={notesInProjects()} />
        {draft?.place.taskId && taskStays ? (
          <label className="flex items-center gap-2 text-[13px] text-fg">
            <input type="checkbox" checked={onTask} onChange={(event) => setOnTask(event.target.checked)} className="size-4 accent-primary" />
            <span>
              Görevin sayfasında da görünsün{draft.place.taskTitle ? <span className="text-fg-muted">: {draft.place.taskTitle}</span> : null}
            </span>
          </label>
        ) : null}
        {draft ? (
          <div>
            <p className="mb-1.5 text-[13px] font-medium text-fg">Metni</p>
            <div className="max-h-72 overflow-y-auto rounded-xl border border-border bg-surface-muted/40 px-4 py-3">
              <Markdown compact>{draft.body || '_(boş)_'}</Markdown>
            </div>
            <p className="mt-1.5 text-xs text-fg-subtle">Kaydettikten sonra not sayfasında düzenleyebilirsin. Sohbetteki [K4] gibi kısaltmalar adlarıyla yazıldı.</p>
          </div>
        ) : null}
      </div>
    </Dialog>
  );
}

/** "Taşı": a topic, a course as a whole, a project or one of its pages, or "Genel". A note moved off its task's topic lets go of the task. */
export function NoteMoveDialog({ actions, places }: { actions: NoteActions; places: LibraryPlaces | undefined }) {
  const notes = actions.dialog?.kind === 'move' ? actions.dialog.notes : null;
  const first = notes?.[0];
  const [shown, setShown] = useState<Note[] | null>(null);
  const [destination, setDestination] = useState<Destination>(destinationOf(null));
  if (notes !== shown) {
    setShown(notes);
    setDestination(destinationOf(first));
  }
  return (
    <Dialog
      open={notes !== null}
      onClose={actions.closeDialog}
      size="md"
      title={`${notes ? notesLabel(notes) : ''} taşınsın`}
      description={
        notesInProjects()
          ? 'Bir konuya, dersin geneline, bir projeye (ya da projenin bir sayfasına) veya hiçbir yere bağlı olmayan Genel klasörüne.'
          : 'Bir konuya, dersin geneline ya da hiçbir derse bağlı olmayan Genel klasörüne.'
      }
      footer={
        <>
          <Button variant="ghost" onClick={actions.closeDialog}>
            Vazgeç
          </Button>
          <Button onClick={() => notes && actions.move(notes, destination, destinationLabel(destination, places))} data-autofocus>
            Taşı
          </Button>
        </>
      }
    >
      <DestinationPicker places={places} value={destination} onChange={setDestination} withProjects={notesInProjects()} />
    </Dialog>
  );
}

export function RenameNoteDialog({ actions }: { actions: NoteActions }) {
  const note = actions.dialog?.kind === 'rename' ? actions.dialog.note : null;
  const [shown, setShown] = useState<Note | null>(null);
  const [title, setTitle] = useState('');
  const [error, setError] = useState<string | null>(null);
  if (note !== shown) {
    setShown(note);
    setTitle(note?.title ?? '');
    setError(null);
  }
  const submit = () => {
    if (note) setError(actions.rename(note, title));
  };
  return (
    <Dialog
      open={note !== null}
      onClose={actions.closeDialog}
      size="sm"
      title="Notu yeniden adlandır"
      footer={
        <>
          <Button variant="ghost" onClick={actions.closeDialog}>
            Vazgeç
          </Button>
          <Button onClick={submit}>Kaydet</Button>
        </>
      }
    >
      <form
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
      >
        <TextField label="Adı" value={title} onChange={(event) => setTitle(event.target.value)} maxLength={NOTE_TITLE_MAX} error={error ?? undefined} data-autofocus />
        <p className="mt-2 text-xs text-fg-subtle">Bu nota [[eski adıyla]] bağlanan notlar yeni adla güncellenir; bağlantılar kopmaz.</p>
      </form>
    </Dialog>
  );
}

/**
 * The course's and topic's names of a place, for a template's title and
 * heading; a project and its page stand in for them ({{ders}}, {{konu}}).
 */
function namesOf(places: LibraryPlaces | undefined, place: Destination): { courseName: string | null; topicTitle: string | null } {
  if (place.projectId) {
    return {
      courseName: places?.projects?.find((row) => row.id === place.projectId)?.title ?? null,
      topicTitle: place.projectPageId ? (places?.projectPages?.find((row) => row.id === place.projectPageId)?.title ?? null) : null,
    };
  }
  const topic = place.topicId ? places?.topics.find((row) => row.id === place.topicId) : undefined;
  const courseId = topic?.courseId ?? place.courseId;
  return {
    courseName: courseId ? (places?.courses.find((row) => row.id === courseId)?.name ?? null) : null,
    topicTitle: topic?.title ?? null,
  };
}

export interface NewNoteRequest {
  template?: NoteTemplateId;
  place?: Destination;
}

/**
 * "Yeni not": a template (Ders notu, Kavram, Feynman kağıdı…), a name, a
 * place and tags; the note is kept at once and opened for writing.
 */
export function NewNoteDialog({ request, actions, onClose }: { request: NewNoteRequest | null; actions: NoteActions; onClose: () => void }) {
  const today = useToday();
  const hidden = useHiddenModules();
  const places = useLibraryPlaces(today);
  const [shown, setShown] = useState<NewNoteRequest | null>(null);
  const [templateId, setTemplateId] = useState<NoteTemplateId>('blank');
  const [ownId, setOwnId] = useState<string | null>(null);
  const own = useNoteTemplates();
  const removeOwn = useRemoveNoteTemplate();
  const [destination, setDestination] = useState<Destination>(destinationOf(null));
  const [title, setTitle] = useState<string | null>(null);
  const [tags, setTags] = useState('');
  if (request !== shown) {
    setShown(request);
    setTemplateId(request?.template ?? 'blank');
    setOwnId(null);
    setDestination(request?.place ?? destinationOf(null));
    setTitle(null);
    setTags('');
  }
  const where = completed(destination, places.data);
  const template = noteTemplate(templateId);
  const mine = ownId ? (own.data ?? []).find((one) => one.id === ownId) ?? null : null;
  const context = { date: studyDay(), ...namesOf(places.data, where) };
  // The name follows the template and the place until the student writes one.
  const shownTitle = title ?? (mine ? fillTemplate(mine.title || mine.name, context) : template.title(context));

  const create = async () => {
    const clean = shownTitle.replace(/\s+/g, ' ').trim();
    if (!clean) {
      showToast('Nota bir ad ver.', 'info');
      return;
    }
    const id = await actions.createNote({
      title: clean,
      body: mine ? fillTemplate(mine.body, context) : template.body(context),
      place: where,
      kind: mine ? mine.kind : template.kind,
      tags: cleanTags([...(mine ? mine.tags : template.tags), ...tags.split(/[,\s]+/)]),
      ...(mine && Object.keys(mine.properties).length > 0 ? { properties: mine.properties } : {}),
      open: true,
      edit: (mine ? mine.kind : template.kind) !== 'canvas',
    });
    if (id) onClose();
  };

  return (
    <Dialog
      open={request !== null}
      onClose={onClose}
      size="lg"
      title="Yeni not"
      description="Bir şablonla başla; başlıklar ve kutular hazır gelir, sen doldurursun."
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Vazgeç
          </Button>
          <Button icon={FilePlus2} loading={actions.creating} onClick={() => void create()}>
            Oluştur ve yaz
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <fieldset>
          <legend className="mb-1.5 text-[13px] font-medium text-fg">Şablon</legend>
          <div className="grid gap-2 sm:grid-cols-2" role="radiogroup" aria-label="Şablon">
            {NOTE_TEMPLATES.filter((choice) => choice.kind !== 'canvas' || !hidden.includes('note_graph')).map((choice) => {
              const Icon = NOTE_KIND_ICON[choice.kind];
              const active = choice.id === templateId;
              return (
                <button
                  key={choice.id}
                  type="button"
                  role="radio"
                  aria-checked={active && ownId === null}
                  onClick={() => {
                    setTemplateId(choice.id);
                    setOwnId(null);
                  }}
                  className={cn(
                    'flex items-start gap-2.5 rounded-xl border px-3 py-2.5 text-left transition-colors',
                    active ? 'border-primary bg-primary-muted/60' : 'border-border hover:border-border-strong hover:bg-surface-hover',
                  )}
                >
                  <Icon className={cn('mt-0.5 size-4 shrink-0', active ? 'text-primary' : 'text-fg-muted')} aria-hidden />
                  <span className="min-w-0">
                    <span className="block text-[13px] font-medium text-fg">{choice.label}</span>
                    <span className="block text-xs text-fg-muted">{choice.description}</span>
                  </span>
                </button>
              );
            })}
          </div>
        </fieldset>
        {(own.data ?? []).length > 0 ? (
          <fieldset>
            <legend className="mb-1.5 text-[13px] font-medium text-fg">Şablonlarım</legend>
            <div className="grid gap-2 sm:grid-cols-2" role="radiogroup" aria-label="Şablonlarım">
              {(own.data ?? []).map((choice) => {
                const Icon = NOTE_KIND_ICON[choice.kind];
                const active = choice.id === ownId;
                return (
                  <div key={choice.id} className="group relative">
                    <button
                      type="button"
                      role="radio"
                      aria-checked={active}
                      onClick={() => setOwnId(active ? null : choice.id)}
                      className={cn(
                        'flex w-full items-start gap-2.5 rounded-xl border px-3 py-2.5 pr-8 text-left transition-colors',
                        active ? 'border-primary bg-primary-muted/60' : 'border-border hover:border-border-strong hover:bg-surface-hover',
                      )}
                    >
                      <Icon className={cn('mt-0.5 size-4 shrink-0', active ? 'text-primary' : 'text-fg-muted')} aria-hidden />
                      <span className="min-w-0">
                        <span className="block text-[13px] font-medium text-fg">{choice.name}</span>
                        <span className="block text-xs text-fg-muted">{choice.description || NOTE_KIND_LABEL[choice.kind]}</span>
                      </span>
                    </button>
                    <button
                      type="button"
                      aria-label={`${choice.name} şablonunu sil`}
                      onClick={() => {
                        if (active) setOwnId(null);
                        removeOwn.mutate(choice.id, { onError: (error) => showToast(describeError(error).message, 'danger') });
                      }}
                      className="absolute top-2 right-2 rounded p-1 text-fg-subtle opacity-0 group-hover:opacity-100 hover:text-danger"
                    >
                      <Trash2 className="size-3.5" aria-hidden />
                    </button>
                  </div>
                );
              })}
            </div>
          </fieldset>
        ) : null}
        <TextField label="Adı" value={shownTitle} onChange={(event) => setTitle(event.target.value)} maxLength={NOTE_TITLE_MAX} data-autofocus />
        <DestinationPicker places={places.data} value={where} onChange={setDestination} withProjects={notesInProjects()} />
        <TextField
          label="Etiketler"
          value={tags}
          onChange={(event) => setTags(event.target.value)}
          placeholder="formül, vize, tekrar"
          hint="Virgül ya da boşlukla ayır; # yazmana gerek yok."
        />
      </div>
    </Dialog>
  );
}
