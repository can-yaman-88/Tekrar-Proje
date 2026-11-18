import { describe, expect, it } from 'vitest';
import { splitChanges } from './result';

describe('sonuç satırları', () => {
  it('dosya yerleştirmelerini ve uyarıları ayırır', () => {
    const lines = splitChanges([
      { kind: 'done', text: '"Carnot seti" tamamlandı.' },
      { kind: 'added', text: '"odev4.pdf" "Ödev 4" görevine eklendi.' },
      { kind: 'added', text: '"slayt.pdf" Gauss Yasası konusuna ve "Ödev 4" görevine eklendi.' },
      { kind: 'added', text: 'Ödev eklendi: "Ödev 5" — teslim cuma.' },
      { kind: 'warning', text: '"foto.jpg" hangi göreve ait anlayamadım.' },
    ]);
    expect(lines.files.map((line) => line.text)).toEqual([
      '"odev4.pdf" "Ödev 4" görevine eklendi.',
      '"slayt.pdf" Gauss Yasası konusuna ve "Ödev 4" görevine eklendi.',
    ]);
    expect(lines.done).toHaveLength(2);
    expect(lines.warnings).toHaveLength(1);
  });
});
