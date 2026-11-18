// The shape of mathjax.bundle.js (entry.js, bundled).

/** MathJax's SVG as a plain tree: an element, or a text node (tag "#text"). */
export interface MathSvgNode {
  tag: string;
  attrs: Record<string, string>;
  children: MathSvgNode[];
  text?: string;
}

export interface TexRenderer {
  /** The formula as an SVG tree, or null when it does not parse. */
  render(source: string, display: boolean): MathSvgNode | null;
}

/** `measure`: the width of `text` in em at font size 1, in the font it will be printed in. */
export function createTexRenderer(options: {
  measure: (text: string, style: { bold: boolean; italic: boolean }) => number;
}): TexRenderer;
