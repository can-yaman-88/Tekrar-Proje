import { lazy } from 'react';

/** The PDF beside a note (pdf.js, loaded only when a PDF is opened). */
export const PdfPane = lazy(() => import('./ui/PdfPane'));
export type { PdfPaneProps } from './ui/PdfPane';
export { PdfPicker } from './ui/PdfPicker';
export { pageOfHeading, quoteFromPdf } from './model/quote';
