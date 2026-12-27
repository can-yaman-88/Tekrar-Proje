import { reportError } from '@shared/api/telemetry';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './app/App';
import '@fontsource-variable/ibm-plex-sans';
import './index.css';

const container = document.getElementById('root');
if (container === null) throw new Error('index.html has no #root element.');

createRoot(container, {
  // Nothing caught it — not a route's boundary, not the root one: file it before React unmounts the tree.
  onUncaughtError: (error, errorInfo) => {
    reportError(error, { source: 'render', where: 'uncaught' });
    console.error(error, errorInfo.componentStack);
  },
}).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
