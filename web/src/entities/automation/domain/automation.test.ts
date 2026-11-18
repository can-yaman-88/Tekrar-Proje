import { describe, expect, it } from 'vitest';
import {
  agoLabel,
  diffBlocks,
  diffCounts,
  durationLabel,
  envSnippet,
  extensionOf,
  isOnline,
  lineDiff,
  pageRangeError,
  progressShare,
  runnableKinds,
  usageLabel,
  type AutomationWorker,
} from './automation';

const worker = (overrides: Partial<AutomationWorker>): AutomationWorker => ({
  id: 'w',
  label: 'Ev',
  host: null,
  info: {
    version: null,
    python: null,
    platform: null,
    latex: null,
    pdftotext: true,
    poppler: true,
    apiKey: true,
    noteModel: null,
    examModel: null,
    validatorModel: null,
    kinds: ['note', 'exam', 'prompt'],
    problems: [],
    drive: false,
    watchFolder: true,
  },
  createdAt: '2026-10-22T08:00:00Z',
  lastSeenAt: '2026-10-22T08:00:00Z',
  secondsAgo: 3,
  stopped: false,
  ...overrides,
});

describe('pageRangeError', () => {
  it('accepts what examiner_5.py accepts', () => {
    expect(pageRangeError('')).toBeNull();
    expect(pageRangeError('51-80, 95, 100-')).toBeNull();
    expect(pageRangeError(' 3 ; 7-9 ')).toBeNull();
    expect(pageRangeError('-20')).toBeNull();
  });

  it('refuses what it refuses, in its words', () => {
    expect(pageRangeError('a-b')).toBe("Geçersiz sayfa aralığı: 'a-b' (örnek: 51-80, 95, 100-)");
    expect(pageRangeError('80-51')).toBe("Geçersiz sayfa aralığı: '80-51'");
    expect(pageRangeError('0')).toBe("Geçersiz sayfa aralığı: '0'");
    expect(pageRangeError('-')).toContain('Geçersiz');
  });
});

describe('lineDiff', () => {
  it('finds the changed lines and puts the removed one before its replacement', () => {
    const lines = lineDiff('a\nb\nc\nd', 'a\nB\nc\nd\ne');
    expect(lines.map((line) => `${line.kind[0]}${line.text}`)).toEqual(['sa', 'rb', 'aB', 'sc', 'sd', 'ae']);
    expect(diffCounts(lines)).toEqual({ added: 2, removed: 1 });
  });

  it('says nothing changed for the same text', () => {
    expect(diffCounts(lineDiff('x\ny', 'x\ny'))).toEqual({ added: 0, removed: 0 });
  });

  it('folds long unchanged runs, keeping context around each change', () => {
    const before = Array.from({ length: 20 }, (_, i) => `line ${i}`).join('\n');
    const after = before.replace('line 10', 'LINE 10');
    const blocks = diffBlocks(lineDiff(before, after), 2);
    expect(blocks.map((block) => (block.kind === 'skipped' ? `…${block.count}` : block.lines.length))).toEqual(['…8', 6, '…7']);
  });
});

describe('workers', () => {
  it('is online while it pings and until it says goodbye', () => {
    expect(isOnline(worker({}))).toBe(true);
    expect(isOnline(worker({ secondsAgo: 120 }))).toBe(false);
    expect(isOnline(worker({ stopped: true }))).toBe(false);
    expect(isOnline(worker({ secondsAgo: null }))).toBe(false);
  });

  it('runs what an online worker can run', () => {
    const kinds = runnableKinds([worker({ info: { ...worker({}).info, kinds: ['exam', 'prompt'] } }), worker({ secondsAgo: 999 })]);
    expect([...kinds].sort()).toEqual(['exam', 'prompt']);
  });
});

describe('labels', () => {
  it('reads like the scripts', () => {
    expect(agoLabel(4)).toBe('4 sn önce');
    expect(agoLabel(600)).toBe('10 dk önce');
    expect(agoLabel(null)).toBe('hiç bağlanmadı');
    expect(durationLabel(84_000)).toBe('1 dk 24 sn');
    expect(durationLabel(120_000)).toBe('2 dk');
    expect(usageLabel({ calls: 1, promptTokens: 5149, completionTokens: 9930, cost: 0.2192 })).toBe('$0,2192 · 15.079 token');
    expect(usageLabel({ calls: 2, promptTokens: 10, completionTokens: 5, cost: null })).toBe('15 token · 2 çağrı');
    expect(usageLabel(null)).toBe('');
  });

  it('counts a running step as half done', () => {
    expect(progressShare({ step: 2, total: 3, label: '', at: null })).toBeCloseTo(0.5);
    expect(progressShare(null)).toBeNull();
  });

  it('knows the sources examiner_5.py reads', () => {
    expect(extensionOf('Notlar.TEX')).toBe('tex');
    expect(extensionOf('foto.png')).toBeNull();
  });

  it('hands the worker its three lines', () => {
    expect(envSnippet({ url: 'https://x.supabase.co/', anonKey: 'anon', token: 'tok' })).toBe(
      'TEKRAR_URL=https://x.supabase.co\nTEKRAR_ANON_KEY=anon\nTEKRAR_WORKER_TOKEN=tok',
    );
  });
});
