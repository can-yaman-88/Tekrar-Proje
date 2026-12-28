// What a call put on the live canvas, told to the outside AI in Markdown:
// the cards under the answer (a plan's diff row by row, a change set's
// lines, telemetry), the document it opened, and the buttons it may press
// for the student with press_card_button. The student sees the same cards
// in Tekrar, with the same buttons.
import type { AssistantCard, CanvasArtifact } from '../_shared/contracts/assistant.contract.ts';
import { STUDY_MATERIAL_LABELS } from '../_shared/contracts/assistant.contract.ts';
import { describeCanvas, describeCard } from '../assistant-chat/prompt.ts';
import { APP } from '../_shared/domain/app-name.ts';

/** How many rows of a long list are spelled out; the rest is counted. */
const MAX_ROWS = 40;

const cell = (value: string | number | null | undefined): string =>
  value === null || value === undefined || value === '' ? '—' : String(value).replace(/\|/g, '/').replace(/\s+/g, ' ').trim();

function capped<T>(rows: readonly T[], render: (row: T) => string): string[] {
  const shown = rows.slice(0, MAX_ROWS).map(render);
  return rows.length > MAX_ROWS ? [...shown, `… ve ${rows.length - MAX_ROWS} satır daha (hepsi ${APP.within} kartta)`] : shown;
}

/** "<answer id>:<card id>": what press_card_button takes. */
export const cardRef = (messageId: string, cardId: string): string => `${messageId}:${cardId}`;

export function parseCardRef(value: string): { messageId: string; cardId: string } | null {
  const match = value.trim().match(/^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}):([A-Za-z0-9_-]{1,40})$/i);
  return match ? { messageId: match[1]!.toLowerCase(), cardId: match[2]! } : null;
}

/** The buttons a card offers in its present state. */
export function buttonsOf(card: AssistantCard): string[] {
  switch (card.type) {
    case 'plan_diff':
      if (card.status === 'preview') return card.source === 'weekly_run' ? ['apply', 'add_on_top', 'dismiss'] : ['apply', 'dismiss'];
      if (card.status === 'applied') return ['undo'];
      return [];
    case 'change_set':
      if (card.status === 'proposed') return ['apply', 'dismiss'];
      if (card.status === 'applied' && (card.dailyLogId || card.undoBatchId)) return ['undo'];
      return [];
    case 'exam_scope_set':
      return card.status === 'set' ? ['undo'] : [];
    case 'card_drafts':
      return card.status === 'draft' ? ['apply', 'dismiss'] : [];
    case 'mistake_proposals':
      return card.status === 'proposed' ? ['apply', 'dismiss'] : [];
    case 'mas_change_set':
      return card.status === 'applied' ? ['undo'] : [];
    default:
      return [];
  }
}

const BUTTON_LABEL: Record<string, string> = {
  apply: 'apply = Uygula',
  add_on_top: 'add_on_top = Üstüne ekle',
  undo: 'undo = Geri al',
  dismiss: 'dismiss = Vazgeç',
};

function cardBody(card: AssistantCard): string[] {
  switch (card.type) {
    case 'plan_diff': {
      const lines = [
        `**${card.title}** · ${card.from} – ${card.to} · ${card.mode === 'add' ? 'üstüne ekleme' : 'yeniden planlama'} · durum: ${card.status}`,
      ];
      if (card.added.length) {
        lines.push('', `+ Eklenecek (${card.added.length}):`, '| Gün | Ders | Konu | İş | dk | Neden |', '|---|---|---|---|---|---|');
        lines.push(...capped(card.added, (row) => `| ${row.dueDate} | ${cell(row.courseLabel)} | ${cell(row.topicTitle)} | ${cell(row.title)} | ${cell(row.minutes)} | ${cell(row.reason)} |`));
      }
      if (card.moved.length) {
        lines.push('', `→ Taşınacak (${card.moved.length}):`);
        lines.push(...capped(card.moved, (row) => `- ${cell(row.title)} (${cell(row.courseLabel)}): ${row.fromDate} → ${row.toDate} — ${cell(row.reason)}`));
      }
      if (card.removed.length) {
        lines.push('', `− Kalkacak (${card.removed.length}):`);
        lines.push(...capped(card.removed, (row) => `- ${cell(row.title)} (${cell(row.courseLabel)}, ${row.dueDate})`));
      }
      if (card.keptCount > 0) lines.push('', `${card.keptCount} mevcut iş olduğu gibi kalıyor.`);
      if (card.notes.length) lines.push('', ...card.notes.map((note) => `> ${note}`));
      if (card.error) lines.push('', `⚠ ${card.error}`);
      return lines;
    }
    case 'change_set': {
      const lines = [`**${card.label}** · durum: ${card.status}`];
      lines.push(...capped(card.lines, (line) => `- ${line.text}`));
      if (card.error) lines.push(`⚠ ${card.error}`);
      return lines;
    }
    case 'mas_change_set': {
      const lines = [`**${card.label}** · durum: ${card.status}`];
      lines.push(...capped(card.lines, (line) => `- ${line}`));
      if (card.error) lines.push(`⚠ ${card.error}`);
      return lines;
    }
    case 'telemetry': {
      const lines = [`**${card.title}** (${card.from} – ${card.to})`, ...card.lines.map((line) => `- ${line}`)];
      if (card.days.length) {
        lines.push('', '| Gün | Kapasite dk | Planlanan dk | Çalışılan dk |', '|---|---|---|---|');
        lines.push(...capped(card.days, (day) => `| ${day.date} | ${day.capacityMinutes} | ${day.plannedMinutes} | ${day.actualMinutes} |`));
      }
      if (card.estimates.length) {
        lines.push('', '| Tür | Tahmin dk | Gerçek dk | Örnek |', '|---|---|---|---|');
        lines.push(...card.estimates.map((row) => `| ${cell(row.label)} | ${row.estimatedMinutes} | ${row.actualMinutes} | ${row.samples} |`));
      }
      if (card.exams.length) {
        lines.push('', '| Sınav | Gün kaldı | Konu kaldı | Hız/hafta | Gereken/hafta | Boş dk/gün |', '|---|---|---|---|---|---|');
        lines.push(
          ...card.exams.map(
            (exam) =>
              `| [${exam.handle}] ${cell(exam.title)} | ${exam.daysLeft} | ${exam.topicsLeft}/${exam.topicsTotal} | ${exam.pacePerWeek} | ${exam.neededPerWeek} | ${exam.freeMinutesPerDay} |`,
          ),
        );
      }
      if (card.capacityNote) lines.push('', `> ${card.capacityNote}`);
      return lines;
    }
    case 'weak_spots':
      return [
        `**Zayıf konular (${card.topics.length})**`,
        ...capped(
          card.topics,
          (topic) =>
            `- [${topic.handle}] ${cell(topic.courseName)} › ${cell(topic.title)} — ${topic.reasons.join(', ')}` +
            (topic.accuracy === null ? '' : ` · isabet %${Math.round(topic.accuracy * 100)}`) +
            (topic.overdueDays ? ` · ${topic.overdueDays} gün gecikmiş tekrar` : '') +
            (topic.mistakes.length ? ` · hatalar: ${topic.mistakes.map((mistake) => `[${mistake.handle}] ${cell(mistake.body)}`).join('; ')}` : ''),
        ),
      ];
    case 'workload_gap':
      return [
        `**${card.title}** — ${card.until} tarihine kadar ${card.workMinutes} dk iş, ${card.freeMinutes} dk boş kapasite, açık ${card.gapMinutes} dk`,
        ...capped(card.items, (item) => `- [${item.handle}] ${cell(item.title)} · ${item.dueDate} · ${item.minutes} dk${item.daysLate > 0 ? ` · ${item.daysLate} gün gecikmiş` : ''}`),
      ];
    case 'exam_scope_set':
      return [
        `**Sınav kapsamı: ${card.examTitle}** · ${card.status === 'set' ? 'yazıldı' : 'geri alındı'}`,
        card.topicTitles.length ? `Konular: ${card.topicTitles.slice(0, MAX_ROWS).join(', ')}` : 'Konu yok.',
      ];
    case 'card_drafts':
      return [
        `**${card.title}** · ${card.cardIds.length} kart taslağı (${card.status === 'draft' ? 'onay bekliyor — Kartlar sayfasında ya da apply ile onaylanır' : card.status})`,
        ...card.cards.map((draft) => `- ${cell(draft.front)} → ${cell(draft.back)}`),
      ];
    case 'memory_updates':
      return card.items.map((item) => `- ${item.action === 'added' ? 'eklendi' : item.action === 'removed' ? 'silindi' : 'çözüldü'}: ${item.label}${item.note ? ` (${item.note})` : ''}`);
    case 'mistake_proposals': {
      const kindWord: Record<string, string> = {
        add: 'ekle',
        evidence: 'kanıt ekle',
        resolve: 'çözüldü işaretle',
        correction: 'doğrusu',
      };
      const lines = [
        `**${card.title}** · ${card.items.length} öneri · durum: ${card.status}`,
        ...card.items.map((item) => {
          const tags = item.tags.length ? ` [${item.tags.join(',')}]` : '';
          const topic = item.topicTitle ? ` (${item.topicTitle})` : '';
          const handle = item.mistakeHandle ? ` [${item.mistakeHandle}]` : '';
          const reopenNote = item.kind === 'evidence' && item.wasResolved ? ' (yeniden açar)' : '';
          const similar = item.similar.length ? ` ⚠ benzer: ${item.similar.join(', ')}` : '';
          return `- (${kindWord[item.kind] ?? item.kind}${reopenNote})${handle}${topic}${tags}: ${cell(item.body)}${similar}`;
        }),
      ];
      if (card.error) lines.push(`⚠ ${card.error}`);
      return lines;
    }
    default:
      return [describeCard(card)];
  }
}

/** One card: what it shows and how to press its buttons. */
export function renderCard(messageId: string, card: AssistantCard): string {
  const buttons = buttonsOf(card);
  return [
    ...cardBody(card),
    ...(buttons.length
      ? ['', `Düğmeler (${buttons.map((button) => BUTTON_LABEL[button]).join(', ')}): press_card_button card="${cardRef(messageId, card.id)}"`]
      : []),
  ].join('\n');
}

/** The document the call opened on the canvas, in a line or two. */
export function renderCanvas(artifact: CanvasArtifact): string {
  switch (artifact.kind) {
    case 'material':
      return `📄 Tuvalde: ${STUDY_MATERIAL_LABELS[artifact.materialKind]} — ${describeCanvas(artifact)}`;
    default:
      return `📄 Tuvalde: ${describeCanvas(artifact)}`;
  }
}
