// Pure domain rules for Faz 3b:
//   - 3.5 Pattern sheets (formulas vs steps variants, filename naming, pattern accuracy telemetry)
//   - 4.4 Open-book exam pack section compilation (only "Doğrusu" lines from mistake book,
//         explicit included[] / missing[] reporting per topic)
import { foldTr } from './note-links.ts';

export type PatternSheetVariant = 'formulas' | 'steps';

export interface PatternRecord {
  id: string;
  handle: string;
  topicId: string;
  topicTitle: string;
  chapter?: string | null;
  title: string;
  steps: readonly string[];
  formulas: readonly string[];
  traps: readonly string[];
  position: number;
}

/** Sanitizes a filename token to ASCII-friendly underscores per KLASOR_YAPISI.md. */
function cleanToken(raw: string): string {
  return foldTr(raw)
    .replace(/[^a-z0-9]+/gi, '_')
    .replace(/_+/g, '_')
    .replace(/^_+|_+$/g, '');
}

/**
 * Normalizes a course code/name ("MATH 212" → "MATH212", "ME 202" → "ME202") and
 * optional chapter label ("Ch 6" / "Ch6" → "Ch6") into the KLASOR_YAPISI.md
 * pattern-sheet filename without extension:
 *   MATH212_Ch6_Oruntu_Formullu
 *   MATH212_Ch6_Oruntu_Adimlar
 */
export function buildPatternSheetFileName(input: {
  courseCode?: string | null;
  courseName?: string | null;
  chapter?: string | null;
  topicTitle?: string | null;
  variant: PatternSheetVariant;
}): string {
  const courseRaw = (input.courseCode ?? '').trim().replace(/\s+/g, '') || (input.courseName ?? '').trim();
  const courseSeg = courseRaw
    .replace(/[çÇ]/g, 'C')
    .replace(/[ğĞ]/g, 'G')
    .replace(/[ıİ]/g, 'I')
    .replace(/[öÖ]/g, 'O')
    .replace(/[şŞ]/g, 'S')
    .replace(/[üÜ]/g, 'U')
    .replace(/[^A-Za-z0-9]+/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 24);

  let scopeSeg = '';
  if (input.chapter && input.chapter.trim()) {
    const ch = input.chapter.trim();
    const chMatch = /^(?:ch(?:apter)?|bölüm|bolum)\.?\s*(\d+[a-z]?)$/i.exec(ch);
    scopeSeg = chMatch
      ? `Ch${chMatch[1]}`
      : ch
          .replace(/[çÇ]/g, 'c')
          .replace(/[ğĞ]/g, 'g')
          .replace(/[ıİ]/g, 'i')
          .replace(/[öÖ]/g, 'o')
          .replace(/[şŞ]/g, 's')
          .replace(/[üÜ]/g, 'u')
          .replace(/[^A-Za-z0-9]+/g, '_')
          .replace(/_+/g, '_')
          .replace(/^_+|_+$/g, '')
          .slice(0, 32);
  } else if (input.topicTitle && input.topicTitle.trim()) {
    scopeSeg = cleanToken(input.topicTitle).slice(0, 40);
  }

  const suffix = input.variant === 'formulas' ? 'Oruntu_Formullu' : 'Oruntu_Adimlar';
  return [courseSeg || 'Ders', scopeSeg, suffix].filter(Boolean).join('_').slice(0, 120);
}

/**
 * Strips inline/display LaTeX math and formula lines from step text when producing
 * the strict formula-free "adımlar" sheet variant (SARTNAME §3.5).
 */
export function stripFormulasForSteps(text: string): string {
  return text
    .replace(/\$\$[\s\S]*?\$\$/g, '')
    .replace(/\\\[[\s\S]*?\\\]/g, '')
    .replace(/\$[^$\n]+\$/g, '')
    .replace(/\s{2,}/g, ' ')
    .replace(/\s+([.,;:!?])/g, '$1')
    .trim();
}

/**
 * Renders a printable Markdown pattern sheet in one of two variants (SARTNAME §3.5):
 *   - `formulas`: numbered steps + LaTeX formulas + traps, NO worked examples.
 *   - `steps`: ONLY numbered steps (+ traps stripped of formulas), NO formulas, NO examples.
 */
export function renderPatternSheetMarkdown(
  patterns: readonly PatternRecord[],
  variant: PatternSheetVariant,
  meta: { courseLabel: string; scopeLabel?: string | null },
): string {
  const title =
    variant === 'formulas'
      ? `${meta.courseLabel}${meta.scopeLabel ? ` · ${meta.scopeLabel}` : ''} — Örüntü Kâğıdı (Formüllü)`
      : `${meta.courseLabel}${meta.scopeLabel ? ` · ${meta.scopeLabel}` : ''} — Örüntü Kâğıdı (Adımlar)`;

  const lines: string[] = [
    `# ${title}`,
    '',
    variant === 'formulas'
      ? '_Soru tiplerine göre çözüm adımları ve temel formüller (çözümlü örnek içermez)._'
      : '_Soru tiplerine göre yalnızca çözüm adımları (formül ve çözümlü örnek içermez)._',
    '',
  ];

  // Group patterns by topic preserving order.
  const topicOrder: string[] = [];
  const byTopic = new Map<string, { title: string; items: PatternRecord[] }>();
  for (const p of patterns) {
    let bucket = byTopic.get(p.topicId);
    if (!bucket) {
      bucket = { title: p.topicTitle, items: [] };
      byTopic.set(p.topicId, bucket);
      topicOrder.push(p.topicId);
    }
    bucket.items.push(p);
  }

  for (const tid of topicOrder) {
    const group = byTopic.get(tid)!;
    lines.push(`## ${group.title}`, '');
    for (const p of group.items) {
      lines.push(`### ${p.title} (${p.handle})`, '');
      if (p.steps.length > 0) {
        lines.push('**Adımlar:**');
        p.steps.forEach((step, idx) => {
          const text = variant === 'steps' ? stripFormulasForSteps(step) : step.trim();
          if (text) lines.push(`${idx + 1}. ${text}`);
        });
        lines.push('');
      }
      if (variant === 'formulas' && p.formulas.length > 0) {
        lines.push('**Formüller:**');
        for (const f of p.formulas) {
          const clean = f.trim();
          if (!clean) continue;
          const wrapped = clean.includes('$') ? clean : `$${clean}$`;
          lines.push(`- ${wrapped}`);
        }
        lines.push('');
      }
      if (p.traps.length > 0) {
        const traps = p.traps
          .map((t) => (variant === 'steps' ? stripFormulasForSteps(t) : t.trim()))
          .filter(Boolean);
        if (traps.length > 0) {
          lines.push('**Dikkat / Tuzaklar:**');
          for (const t of traps) lines.push(`- ${t}`);
          lines.push('');
        }
      }
    }
  }

  return lines.join('\n').trim();
}

// ---------------------------------------------------------------------------
// 3.5 Pattern-level accuracy aggregation (quizzes + graded attempts)
// ---------------------------------------------------------------------------
export interface PatternStatSource {
  patternId: string;
  patternHandle: string;
  title: string;
  topicId: string;
  topicTitle: string;
}

export interface PatternOutcomeSample {
  /** Pattern UUID (preferred) or permanent O… handle. */
  patternId?: string | null;
  patternHandle?: string | null;
  correct: boolean;
  points?: number;
  maxPoints?: number;
}

export interface PatternAccuracyRow {
  patternId: string;
  pattern: string;
  title: string;
  topicId: string;
  topicTitle: string;
  correct: number;
  total: number;
  percent: number | null;
  pointsGot: number | null;
  pointsMax: number | null;
}

/**
 * Aggregates pattern accuracy (`x/y`, plus point totals when graded items exist)
 * across canvas quizzes and `study_attempt_items` (SARTNAME §3.5).
 */
export function aggregatePatternAccuracy(
  patterns: readonly PatternStatSource[],
  samples: readonly PatternOutcomeSample[],
): PatternAccuracyRow[] {
  const byId = new Map<string, PatternStatSource>();
  const idByHandle = new Map<string, string>();
  for (const p of patterns) {
    byId.set(p.patternId, p);
    idByHandle.set(p.patternHandle.toUpperCase(), p.patternId);
  }

  const acc = new Map<
    string,
    { correct: number; total: number; pointsGot: number; pointsMax: number; hasPoints: boolean }
  >();

  for (const sample of samples) {
    const resolvedId =
      (sample.patternId && byId.has(sample.patternId) ? sample.patternId : null) ??
      (sample.patternHandle ? idByHandle.get(sample.patternHandle.trim().toUpperCase()) ?? null : null);
    if (!resolvedId) continue;

    const cur = acc.get(resolvedId) ?? { correct: 0, total: 0, pointsGot: 0, pointsMax: 0, hasPoints: false };
    cur.total += 1;
    if (sample.correct) cur.correct += 1;
    if (sample.points !== undefined && sample.maxPoints !== undefined) {
      cur.pointsGot = Math.round((cur.pointsGot + sample.points) * 100) / 100;
      cur.pointsMax = Math.round((cur.pointsMax + sample.maxPoints) * 100) / 100;
      cur.hasPoints = true;
    }
    acc.set(resolvedId, cur);
  }

  return patterns.map((p) => {
    const stats = acc.get(p.patternId);
    const correct = stats?.correct ?? 0;
    const total = stats?.total ?? 0;
    return {
      patternId: p.patternId,
      pattern: p.patternHandle,
      title: p.title,
      topicId: p.topicId,
      topicTitle: p.topicTitle,
      correct,
      total,
      percent: total > 0 ? Math.round((correct / total) * 100) : null,
      pointsGot: stats?.hasPoints ? stats.pointsGot : null,
      pointsMax: stats?.hasPoints ? stats.pointsMax : null,
    };
  });
}

// ---------------------------------------------------------------------------
// 4.4 Open-book exam pack section compiler
// ---------------------------------------------------------------------------
export const EXAM_PACK_INCLUDES = [
  'briefings',
  'concept_notes',
  'feynman_notes',
  'pattern_sheets',
  'formula_sheets',
  'mistake_corrections',
] as const;

export type ExamPackInclude = (typeof EXAM_PACK_INCLUDES)[number];

export interface ExamPackTopicData {
  topicId: string;
  topicHandle: string;
  title: string;
  chapter?: string | null;
  weekNumber?: number | null;
  briefing?: { markdown: string; preQuestions: readonly string[] } | null;
  conceptNotes: readonly { title: string; body: string }[];
  feynmanNotes: readonly { title: string; body: string }[];
  patterns: readonly PatternRecord[];
  formulaSheets: readonly { title: string; body: string }[];
  /** Only non-empty "Doğrusu" correction lines (NEVER the raw mistake body). */
  mistakeCorrections: readonly string[];
}

export interface CompiledExamPackTopic {
  topicId: string;
  topicHandle: string;
  title: string;
  subtitle: string | null;
  markdown: string;
  included: ExamPackInclude[];
  missing: ExamPackInclude[];
}

/**
 * Compiles one topic's open-book exam pack section, recording which requested
 * blocks were included vs missing (SARTNAME §4.4). From the mistake book, ONLY
 * `"Doğrusu"` (`correction`) lines are included.
 */
export function compileExamPackTopic(
  topic: ExamPackTopicData,
  requestedIncludes: readonly ExamPackInclude[],
): CompiledExamPackTopic {
  const included: ExamPackInclude[] = [];
  const missing: ExamPackInclude[] = [];
  const parts: string[] = [];

  for (const kind of requestedIncludes) {
    switch (kind) {
      case 'briefings': {
        const md = topic.briefing?.markdown.trim() ?? '';
        if (!md) {
          missing.push('briefings');
          break;
        }
        included.push('briefings');
        parts.push('## Konu Brifingi', '', md);
        if (topic.briefing && topic.briefing.preQuestions.length > 0) {
          parts.push(
            '',
            '### Ön Sorular',
            ...topic.briefing.preQuestions.map((q, idx) => `${idx + 1}. ${q}`),
          );
        }
        parts.push('');
        break;
      }
      case 'concept_notes': {
        const valid = topic.conceptNotes.filter((n) => n.body.trim().length > 0);
        if (valid.length === 0) {
          missing.push('concept_notes');
          break;
        }
        included.push('concept_notes');
        parts.push('## Konsept Notları', '');
        for (const note of valid) {
          if (valid.length > 1) parts.push(`### ${note.title}`, '');
          parts.push(note.body.trim(), '');
        }
        break;
      }
      case 'feynman_notes': {
        const valid = topic.feynmanNotes.filter((n) => n.body.trim().length > 0);
        if (valid.length === 0) {
          missing.push('feynman_notes');
          break;
        }
        included.push('feynman_notes');
        parts.push('## Feynman Notları', '');
        for (const note of valid) {
          if (valid.length > 1) parts.push(`### ${note.title}`, '');
          parts.push(note.body.trim(), '');
        }
        break;
      }
      case 'pattern_sheets': {
        if (topic.patterns.length === 0) {
          missing.push('pattern_sheets');
          break;
        }
        included.push('pattern_sheets');
        parts.push('## Soru Örüntüleri', '');
        for (const p of topic.patterns) {
          parts.push(`### ${p.title} (${p.handle})`, '');
          if (p.steps.length > 0) {
            parts.push('**Adımlar:**');
            p.steps.forEach((s, idx) => parts.push(`${idx + 1}. ${s.trim()}`));
            parts.push('');
          }
          if (p.formulas.length > 0) {
            parts.push('**Formüller:**');
            for (const f of p.formulas) {
              const clean = f.trim();
              if (clean) parts.push(`- ${clean.includes('$') ? clean : `$${clean}$`}`);
            }
            parts.push('');
          }
          if (p.traps.length > 0) {
            parts.push('**Tuzaklar:**');
            for (const t of p.traps) {
              if (t.trim()) parts.push(`- ${t.trim()}`);
            }
            parts.push('');
          }
        }
        break;
      }
      case 'formula_sheets': {
        const valid = topic.formulaSheets.filter((f) => f.body.trim().length > 0);
        if (valid.length === 0) {
          missing.push('formula_sheets');
          break;
        }
        included.push('formula_sheets');
        parts.push('## Formül Kâğıtları', '');
        for (const sheet of valid) {
          if (valid.length > 1) parts.push(`### ${sheet.title}`, '');
          parts.push(sheet.body.trim(), '');
        }
        break;
      }
      case 'mistake_corrections': {
        const corrections = topic.mistakeCorrections.map((c) => c.trim()).filter(Boolean);
        if (corrections.length === 0) {
          missing.push('mistake_corrections');
          break;
        }
        included.push('mistake_corrections');
        parts.push('## Hata Defteri — Doğrusu', '');
        for (const line of corrections) {
          parts.push(`- ${line}`);
        }
        parts.push('');
        break;
      }
    }
  }

  if (parts.length === 0) {
    parts.push('_Bu konu için seçili bölümlerde henüz içerik bulunmuyor._');
  }

  const subPieces = [
    topic.chapter ? topic.chapter : null,
    topic.weekNumber !== null && topic.weekNumber !== undefined ? `Hafta ${topic.weekNumber}` : null,
  ].filter(Boolean);

  return {
    topicId: topic.topicId,
    topicHandle: topic.topicHandle,
    title: topic.title,
    subtitle: subPieces.length > 0 ? subPieces.join(' · ') : null,
    markdown: parts.join('\n').trim(),
    included,
    missing,
  };
}
