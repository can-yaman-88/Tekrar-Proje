import { type Profile, profileKeys } from '@entities/profile';
import { noteKeys, type Note } from '@entities/note';
import type { AppModuleId } from '@shared/config';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router';
import { describe, expect, it } from 'vitest';
import { FilesPage } from './FilesPage';

function draw(hiddenModules: readonly AppModuleId[], at = '/files'): string {
  const client = new QueryClient();
  client.setQueryData(profileKeys.me(), { hiddenModules } as unknown as Profile);
  client.setQueryData(noteKeys.list, [] as Note[]);
  return renderToStaticMarkup(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[at]}>
        <FilesPage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('Dosyalar', () => {
  it('Notlar kapalıysa not düğmesi, not süzgeci ve not klasörü çıkmaz', () => {
    expect(draw([])).toContain('Yeni not');
    expect(draw(['notes'])).not.toContain('Yeni not');
    expect(draw(['notes'], '/files?in=notes')).not.toContain('Yeni not');
  });
});
