// Its own entry, not part of '@shared/ui': the Markdown renderer brings KaTeX
// and a parser with it, which only the screens that show long-form text load.
export { hasMath } from './math';
export { EmbedPlacement } from './embed';
export { Markdown, MathText, type MarkdownProps } from './Markdown';
export { CALLOUT_CHOICES, calloutKind } from './notePlugins';
