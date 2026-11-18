import { isDevBuild } from '@shared/config';
import { lazy, Suspense } from 'react';

// Loaded only while developing: the production bundle never contains it.
// Bottom right: bottom left is the sidebar's collapse button.
const Devtools = isDevBuild()
  ? lazy(() =>
      import('@tanstack/react-query-devtools').then((module) => ({ default: module.ReactQueryDevtools })),
    )
  : null;

export function QueryDevtools() {
  if (Devtools === null) return null;
  return (
    <Suspense fallback={null}>
      <Devtools buttonPosition="bottom-right" />
    </Suspense>
  );
}
