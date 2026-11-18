// MathJax 3 (TeX in, SVG out) cut down to what the PDF writer needs, bundled
// into mathjax.bundle.js by scripts/build-mathjax.mjs. Not imported directly:
// the function imports the bundle, which carries MathJax's own code and font
// data and nothing else of the npm package.
//
// render() hands back the SVG MathJax drew as a plain tree — tag, attributes,
// children, text — for pdf.ts to turn into PDF paths. Text MathJax has no
// glyphs for (ç ğ ı ş), and every \text{} — set in the page's own font — is
// measured with the caller's fonts, so the formula is laid out with the widths
// it will be printed in.
import { mathjax } from 'mathjax-full/js/mathjax.js';
import { TeX } from 'mathjax-full/js/input/tex.js';
import { SVG } from 'mathjax-full/js/output/svg.js';
import { liteAdaptor } from 'mathjax-full/js/adaptors/liteAdaptor.js';
import { RegisterHTMLHandler } from 'mathjax-full/js/handlers/html.js';
import { AllPackages } from 'mathjax-full/js/input/tex/AllPackages.js';

/** Packages that load others at run time, or draw HTML: not available on a server. */
const LEFT_OUT = new Set(['autoload', 'require', 'html', 'bussproofs', 'setoptions']);

function styleOf(adaptor, node) {
  const style = String(adaptor.getAttribute(node, 'style') ?? '');
  const italic = adaptor.getAttribute(node, 'font-style') === 'italic' || /font-style:\s*italic/.test(style);
  const bold = adaptor.getAttribute(node, 'font-weight') === 'bold' || /font-weight:\s*bold/.test(style);
  return { italic, bold };
}

function toTree(adaptor, node) {
  if (adaptor.kind(node) === '#text') return { tag: '#text', attrs: {}, children: [], text: adaptor.value(node) };
  const attrs = {};
  for (const attr of adaptor.allAttributes(node)) attrs[attr.name] = String(attr.value);
  return { tag: adaptor.kind(node), attrs, children: adaptor.childNodes(node).map((child) => toTree(adaptor, child)) };
}

/**
 * @param {{ measure: (text: string, style: { bold: boolean, italic: boolean }) => number }} options
 *        measure: the width of `text` in em at font size 1, in the caller's font.
 */
export function createTexRenderer(options) {
  const adaptor = liteAdaptor();
  // Unknown text is measured by the caller, not guessed at 0.6 em a character.
  adaptor.nodeSize = (node) => {
    const text = adaptor.textContent(node);
    const size = Number.parseFloat(String(adaptor.getAttribute(node, 'font-size') ?? '1000')) / 1000;
    return [options.measure(text, styleOf(adaptor, node)) * (Number.isFinite(size) && size > 0 ? size : 1), 0.8];
  };
  RegisterHTMLHandler(adaptor);
  const tex = new TeX({
    packages: AllPackages.filter((name) => !LEFT_OUT.has(name)),
    formatError: (jax, error) => jax.formatError(error),
  });
  // \text{} in the page's own font (any name will do: it is measured and drawn by the caller), so a
  // Turkish word is never half Computer Modern and half DejaVu.
  const svg = new SVG({ fontCache: 'none', mtextFont: 'DejaVu Sans', merrorFont: 'DejaVu Sans' });
  const document = mathjax.document('', { InputJax: tex, OutputJax: svg });
  return {
    /** The formula as an SVG tree, or null when it does not parse (the caller prints it as text). */
    render(source, display) {
      const node = document.convert(source, { display, em: 16, ex: 8, containerWidth: 1280 });
      const root = adaptor.firstChild(node);
      if (!root) return null;
      const tree = toTree(adaptor, root);
      const failed = JSON.stringify(tree).includes('"data-mml-node":"merror"');
      return failed ? null : tree;
    },
  };
}
