import { assertEquals, assertThrows } from 'jsr:@std/assert@1';
import { HttpError } from '../_shared/errors.ts';
import {
  categoryOf,
  checkOutputSizes,
  claimedJob,
  downloadsOf,
  jobError,
  outputFile,
  refusedOutputs,
  relativeUrl,
  resultOf,
  stripExtension,
  submittedInput,
} from './jobs.ts';

const USER = 'aaaaaaaa-0000-4000-8000-000000000001';
const JOB = 'bbbbbbbb-0000-4000-8000-000000000002';

Deno.test('outputs have one fixed place a job: the PDF in the library, the rest with the job', () => {
  assertEquals(outputFile('pdf', USER, JOB), { bucket: 'attachments', path: `${USER}/automation-${JOB}.pdf` });
  assertEquals(outputFile('tex', USER, JOB), { bucket: 'automation', path: `${USER}/jobs/${JOB}/output.tex` });
  assertEquals(outputFile('log', USER, JOB), { bucket: 'automation', path: `${USER}/jobs/${JOB}/latex.log` });
  assertEquals(submittedInput(USER, JOB), { bucket: 'automation', path: `${USER}/inputs/${JOB}.pdf` });
});

Deno.test('a signed link travels as a path, so the worker can put its own address in front', () => {
  assertEquals(
    relativeUrl('http://kong:8000/storage/v1/object/sign/automation/u/x.pdf?token=abc.def'),
    '/storage/v1/object/sign/automation/u/x.pdf?token=abc.def',
  );
  assertEquals(
    relativeUrl('https://ref.supabase.co/storage/v1/object/upload/sign/attachments/u/a.pdf?token=t'),
    '/storage/v1/object/upload/sign/attachments/u/a.pdf?token=t',
  );
});

Deno.test('outputs are refused above the library’s and the bucket’s limits, and one of a kind', () => {
  checkOutputSizes([
    { role: 'pdf', bytes: 20 * 1024 * 1024 },
    { role: 'tex', bytes: 1000 },
  ]);
  assertThrows(() => checkOutputSizes([{ role: 'pdf', bytes: 20 * 1024 * 1024 + 1 }]), HttpError, '20 MB');
  assertThrows(
    () => checkOutputSizes([
      { role: 'tex', bytes: 10 },
      { role: 'tex', bytes: 10 },
    ]),
    HttpError,
  );
});

Deno.test('a note is filed as lecture notes, an exam as an exam', () => {
  assertEquals(categoryOf('note'), 'lecture');
  assertEquals(categoryOf('exam'), 'exam');
  assertEquals(stripExtension('Fizik 2 hafta 3.pdf'), 'Fizik 2 hafta 3');
  assertEquals(stripExtension('notlar.TEX'), 'notlar');
  assertEquals(stripExtension('.pdf'), '.pdf');
});

Deno.test('a note downloads its one PDF; an exam its sources in order, each with its pages', () => {
  assertEquals(
    downloadsOf({
      id: JOB,
      kind: 'note',
      title: 'x',
      attempts: 1,
      options: {},
      input: { type: 'upload', path: `${USER}/inputs/a.pdf`, name: 'a.pdf', bytes: 10 },
    }),
    [{ key: 'input', name: 'a.pdf', pages: '', bytes: 10, from: 'upload', path: `${USER}/inputs/a.pdf` }],
  );
  const exam = downloadsOf({
    id: JOB,
    kind: 'exam',
    title: 'Sınav',
    attempts: 1,
    options: {},
    input: {
      sources: [
        { type: 'job', id: 'j1', name: 'Temiz not.tex' },
        { type: 'attachment', id: 'a1', name: 'Kitap.pdf', pages: '51-80, 95', bytes: 5, pageCount: 300 },
        { type: 'upload', path: `${USER}/inputs/n.md`, name: 'n.md', pages: '', bytes: 3 },
      ],
      extra: '2 kolay 3 zor',
      systemPrompt: null,
    },
  });
  assertEquals(
    exam.map((file) => [file.key, file.from, file.name, file.pages]),
    [
      ['source-1', 'job', 'Temiz not.tex', ''],
      ['source-2', 'attachment', 'Kitap.pdf', '51-80, 95'],
      ['source-3', 'upload', 'n.md', ''],
    ],
  );
  assertEquals(downloadsOf({ id: JOB, kind: 'prompt', title: 'p', attempts: 1, options: {}, input: { current: 'a', request: 'b' } }), []);
});

Deno.test('a claimed exam carries its message and prompt; options fall back to the scripts’ defaults', () => {
  const job = claimedJob(
    {
      id: JOB,
      kind: 'exam',
      title: 'Sınav · Termo',
      attempts: 2,
      options: { validate: 'yes' },
      input: { sources: [{ type: 'job', id: 'j1', name: 'n.tex' }], extra: 'Kısa olsun', systemPrompt: 'PROMPT' },
    },
    [],
    { course: 'Termodinamik', topic: null },
  );
  assertEquals(job.options, { validate: false, repair: true, model: null, effort: null });
  assertEquals([job.extra, job.systemPrompt, job.current, job.request, job.attempt], ['Kısa olsun', 'PROMPT', null, null, 2]);
  const prompt = claimedJob(
    { id: JOB, kind: 'prompt', title: 'p', attempts: 1, options: {}, input: { current: 'old', request: 'change' } },
    [],
    { course: null, topic: null },
  );
  assertEquals([prompt.current, prompt.request, prompt.extra], ['old', 'change', null]);
});

Deno.test('a done prompt job must bring its prompt; a failed job keeps only what parses', () => {
  assertThrows(() => resultOf('prompt', 'done', null), HttpError);
  assertThrows(() => resultOf('prompt', 'done', { added: 1 }), HttpError);
  assertEquals(resultOf('prompt', 'done', { prompt: 'new', added: 2, removed: 1 })?.prompt, 'new');
  assertEquals(resultOf('note', 'failed', { pages: 'many' }), null);
  const note = resultOf('note', 'done', { pages: 4, clean: true, usage: { calls: 1, promptTokens: 10, completionTokens: 5, cost: 0.2 } });
  assertEquals([note?.pages, note?.clean, note?.errors], [4, true, 0]);
});

Deno.test('an error is kept short and never empty', () => {
  assertEquals(jobError('  ', 'Başarısız.'), 'Başarısız.');
  assertEquals(jobError('x'.repeat(3000), 'y').length, 2000);
});

Deno.test('R-07: stored sizes decide, not the declared ones', () => {
  const GB = 1024 * 1024 * 1024;
  // Declared 1 byte, stored 25 MB: the PDF is refused for its size.
  assertEquals(refusedOutputs([{ role: 'pdf', bytes: 25 * 1024 * 1024 }], 0, GB), [{ role: 'pdf', reason: 'size' }]);
  // Fits on its own, but the library is over its quota with it in.
  assertEquals(refusedOutputs([{ role: 'pdf', bytes: 1000 }], GB + 1000, GB), [{ role: 'pdf', reason: 'quota' }]);
  // Exactly at the line is still fine; a missing measurement refuses nothing by size.
  assertEquals(refusedOutputs([{ role: 'pdf', bytes: null }], GB, GB), []);
  // An oversized log goes, the PDF stays.
  assertEquals(
    refusedOutputs([{ role: 'pdf', bytes: 1000 }, { role: 'log', bytes: 500 * 1024 * 1024 }], 1000, GB),
    [{ role: 'log', reason: 'size' }],
  );
});
