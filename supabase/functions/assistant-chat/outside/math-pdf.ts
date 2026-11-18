// Formulas typeset for the PDF, the way the screen shows them.
//
// MathJax (the bundle in ./mathjax) lays a formula out by TeX's rules —
// fractions stacked, roots with their bar, limits under the sum, matrices,
// \ce{} chemistry — and draws it as SVG: glyph outlines from its TeX fonts,
// rules as rectangles, and <text> for what its fonts lack (ç ğ ı ş, and every
// \text{}, which takes the page's own font). Here that SVG becomes PDF paths,
// so the formula prints sharp at any size. The <text> parts are set in the
// document's DejaVu, measured with it before MathJax placed them.
//
// A formula MathJax cannot read (a brace left open) gets no box: the caller
// prints it as Unicode text instead (latex.ts), as it did before.
import {
  appendBezierCurve,
  clip,
  closePath,
  concatTransformationMatrix,
  endPath,
  fill,
  lineTo,
  moveTo,
  type PDFFont,
  type PDFOperator,
  type PDFPage,
  popGraphicsState,
  pushGraphicsState,
  rectangle,
  rgb,
  type RGB,
  setFillingRgbColor,
  setLineWidth,
  setStrokingRgbColor,
  stroke,
} from 'pdf-lib';
import { createTexRenderer, type MathSvgNode, type TexRenderer } from './mathjax/mathjax.bundle.js';

/** [a b c d e f]: x' = a·x + c·y + e, y' = b·x + d·y + f — PDF's own order. */
export type Matrix = [number, number, number, number, number, number];

const IDENTITY: Matrix = [1, 0, 0, 1, 0, 0];

export function multiply(m: Matrix, n: Matrix): Matrix {
  return [
    m[0] * n[0] + m[2] * n[1],
    m[1] * n[0] + m[3] * n[1],
    m[0] * n[2] + m[2] * n[3],
    m[1] * n[2] + m[3] * n[3],
    m[0] * n[4] + m[2] * n[5] + m[4],
    m[1] * n[4] + m[3] * n[5] + m[5],
  ];
}

const numbersIn = (text: string): number[] => (text.match(/[-+]?(?:\d*\.\d+|\d+\.?)(?:[eE][-+]?\d+)?/g) ?? []).map(Number);

/** An SVG transform attribute — translate, scale, matrix, rotate, in order — as one matrix. */
export function parseTransform(value: string | undefined): Matrix {
  if (!value) return IDENTITY;
  let out = IDENTITY;
  for (const [, name, args] of value.matchAll(/(translate|scale|matrix|rotate)\s*\(([^)]*)\)/g)) {
    const n = numbersIn(args!);
    let step: Matrix = IDENTITY;
    if (name === 'translate') step = [1, 0, 0, 1, n[0] ?? 0, n[1] ?? 0];
    else if (name === 'scale') step = [n[0] ?? 1, 0, 0, n[1] ?? n[0] ?? 1, 0, 0];
    else if (name === 'matrix' && n.length === 6) step = n as Matrix;
    else if (name === 'rotate') {
      const angle = ((n[0] ?? 0) * Math.PI) / 180;
      const [cx, cy] = [n[1] ?? 0, n[2] ?? 0];
      step = multiply(multiply([1, 0, 0, 1, cx, cy], [Math.cos(angle), Math.sin(angle), -Math.sin(angle), Math.cos(angle), 0, 0]), [1, 0, 0, 1, -cx, -cy]);
    }
    out = multiply(out, step);
  }
  return out;
}

/**
 * SVG path data as PDF path operators: M L H V C S Q T Z, absolute and
 * relative. Quadratic curves become cubic ones (PDF has none of its own);
 * an arc, which MathJax does not draw, becomes a line to its end.
 */
export function pathOperators(d: string): PDFOperator[] {
  const tokens = d.match(/[MmLlHhVvCcSsQqTtAaZz]|[-+]?(?:\d*\.\d+|\d+\.?)(?:[eE][-+]?\d+)?/g) ?? [];
  const ops: PDFOperator[] = [];
  let i = 0;
  let command = '';
  let [x, y] = [0, 0];
  let [startX, startY] = [0, 0];
  // The last control point, for S and T, which mirror it.
  let control: { kind: 'cubic' | 'quad'; x: number; y: number } | null = null;
  const next = (): number => Number(tokens[i++] ?? 0);
  const quadTo = (qx: number, qy: number, ex: number, ey: number) => {
    ops.push(appendBezierCurve(x + (2 / 3) * (qx - x), y + (2 / 3) * (qy - y), ex + (2 / 3) * (qx - ex), ey + (2 / 3) * (qy - ey), ex, ey));
    control = { kind: 'quad', x: qx, y: qy };
    [x, y] = [ex, ey];
  };
  while (i < tokens.length) {
    const token = tokens[i]!;
    if (/[a-zA-Z]/.test(token)) {
      command = token;
      i++;
      if (command === 'Z' || command === 'z') {
        ops.push(closePath());
        [x, y] = [startX, startY];
        control = null;
        continue;
      }
    } else if (command === '') {
      i++;
      continue;
    }
    const relative = command === command.toLowerCase();
    const ox = relative ? x : 0;
    const oy = relative ? y : 0;
    switch (command.toUpperCase()) {
      case 'M': {
        [x, y] = [ox + next(), oy + next()];
        [startX, startY] = [x, y];
        ops.push(moveTo(x, y));
        // Further pairs after a moveto are linetos.
        command = relative ? 'l' : 'L';
        control = null;
        break;
      }
      case 'L':
        [x, y] = [ox + next(), oy + next()];
        ops.push(lineTo(x, y));
        control = null;
        break;
      case 'H':
        x = ox + next();
        ops.push(lineTo(x, y));
        control = null;
        break;
      case 'V':
        y = oy + next();
        ops.push(lineTo(x, y));
        control = null;
        break;
      case 'C': {
        const [x1, y1, x2, y2, ex, ey] = [ox + next(), oy + next(), ox + next(), oy + next(), ox + next(), oy + next()];
        ops.push(appendBezierCurve(x1, y1, x2, y2, ex, ey));
        control = { kind: 'cubic', x: x2, y: y2 };
        [x, y] = [ex, ey];
        break;
      }
      case 'S': {
        const last = control as { kind: string; x: number; y: number } | null;
        const [x1, y1] = last?.kind === 'cubic' ? [2 * x - last.x, 2 * y - last.y] : [x, y];
        const [x2, y2, ex, ey] = [ox + next(), oy + next(), ox + next(), oy + next()];
        ops.push(appendBezierCurve(x1, y1, x2, y2, ex, ey));
        control = { kind: 'cubic', x: x2, y: y2 };
        [x, y] = [ex, ey];
        break;
      }
      case 'Q': {
        const [qx, qy, ex, ey] = [ox + next(), oy + next(), ox + next(), oy + next()];
        quadTo(qx, qy, ex, ey);
        break;
      }
      case 'T': {
        const last = control as { kind: string; x: number; y: number } | null;
        const [qx, qy] = last?.kind === 'quad' ? [2 * x - last.x, 2 * y - last.y] : [x, y];
        quadTo(qx, qy, ox + next(), oy + next());
        break;
      }
      case 'A': {
        for (let skip = 0; skip < 5; skip++) next();
        [x, y] = [ox + next(), oy + next()];
        ops.push(lineTo(x, y));
        control = null;
        break;
      }
      default:
        i++;
    }
  }
  return ops;
}

const NAMED: Record<string, [number, number, number]> = {
  black: [0, 0, 0],
  white: [1, 1, 1],
  red: [0.8, 0.1, 0.1],
  green: [0, 0.5, 0],
  blue: [0.1, 0.25, 0.85],
  gray: [0.5, 0.5, 0.5],
  grey: [0.5, 0.5, 0.5],
  orange: [0.95, 0.5, 0],
  purple: [0.5, 0, 0.5],
  brown: [0.55, 0.27, 0.07],
  magenta: [0.8, 0, 0.8],
  cyan: [0, 0.6, 0.7],
  yellow: [0.85, 0.7, 0],
};

/** A colour MathJax wrote (\color{red}, an error's red); undefined for currentColor and what is not a colour. */
export function parseColor(value: string | undefined): [number, number, number] | undefined {
  if (!value || value === 'currentColor' || value === 'none') return undefined;
  const named = NAMED[value.toLowerCase()];
  if (named) return named;
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(value)?.[1];
  if (hex) {
    const full = hex.length === 3 ? [...hex].map((char) => char + char).join('') : hex;
    return [0, 2, 4].map((at) => Number.parseInt(full.slice(at, at + 2), 16) / 255) as [number, number, number];
  }
  const rgbValues = /^rgb\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)\s*\)$/i.exec(value);
  if (rgbValues) return [Number(rgbValues[1]) / 255, Number(rgbValues[2]) / 255, Number(rgbValues[3]) / 255];
  return undefined;
}

export interface MathFonts {
  regular: PDFFont;
  bold: PDFFont;
  italic: PDFFont;
  /** The characters each font can draw: what it lacks is left out, never a tofu box. */
  drawable: (text: string, style: 'regular' | 'bold' | 'italic') => string;
}

/** A typeset formula: its size in points, and how to put it on a page. */
export interface MathBox {
  width: number;
  /** Above the baseline. */
  height: number;
  /** Below it. */
  depth: number;
  /** Draws it with its left end at `x` on `baseline`, `scale` times its size (to fit a line). */
  draw: (page: PDFPage, x: number, baseline: number, color: RGB, scale?: number) => void;
}

type TextStyle = 'regular' | 'bold' | 'italic';

/** The font an element asks for — on itself or, for \textbf{} and \textit{}, on its <g> — else what it inherits. */
const fontStyleOf = (attrs: Record<string, string>, inherited: TextStyle): TextStyle => {
  const style = attrs['style'] ?? '';
  if (attrs['font-weight'] === 'bold' || /font-weight:\s*bold/.test(style)) return 'bold';
  if (attrs['font-style'] === 'italic' || /font-style:\s*italic/.test(style)) return 'italic';
  if (attrs['font-weight'] === 'normal' || attrs['font-style'] === 'normal' || /font-(weight|style):\s*normal/.test(style)) return 'regular';
  return inherited;
};

const textOf = (node: MathSvgNode): string => (node.tag === '#text' ? (node.text ?? '') : node.children.map(textOf).join(''));

/** Where an SVG drawing goes: operators onto the page, a colour inherited down the tree. */
interface Pen {
  page: PDFPage;
  fonts: MathFonts;
  color: [number, number, number];
  textStyle: TextStyle;
}

function drawNode(pen: Pen, node: MathSvgNode, matrix: Matrix): void {
  const { attrs } = node;
  if (node.tag === '#text' || node.tag === 'title' || node.tag === 'defs' || attrs['data-background'] !== undefined) return;
  const own = parseTransform(attrs['transform']);
  let at = multiply(matrix, own);
  const color = parseColor(attrs['fill']) ?? parseColor(attrs['stroke']) ?? pen.color;
  const inner: Pen = { ...pen, color, textStyle: fontStyleOf(attrs, pen.textStyle) };
  const cm = (m: Matrix) => concatTransformationMatrix(m[0], m[1], m[2], m[3], m[4], m[5]);
  const paint = setFillingRgbColor(color[0], color[1], color[2]);
  const ink = setStrokingRgbColor(color[0], color[1], color[2]);
  const strokeWidth = Number.parseFloat(attrs['stroke-width'] ?? '');

  switch (node.tag) {
    case 'svg': {
      // A nested <svg>: its viewBox maps onto its box, and nothing is drawn outside it.
      const viewBox = numbersIn(attrs['viewBox'] ?? '');
      const [x, y] = [Number.parseFloat(attrs['x'] ?? '0') || 0, Number.parseFloat(attrs['y'] ?? '0') || 0];
      const width = Number.parseFloat(attrs['width'] ?? '');
      const height = Number.parseFloat(attrs['height'] ?? '');
      const page = pen.page;
      page.pushOperators(pushGraphicsState(), cm(at));
      if (viewBox.length === 4 && Number.isFinite(width) && Number.isFinite(height) && viewBox[2]! > 0 && viewBox[3]! > 0) {
        page.pushOperators(rectangle(x, y, width, height), clip(), endPath());
        at = multiply([1, 0, 0, 1, x, y], [width / viewBox[2]!, 0, 0, height / viewBox[3]!, -viewBox[0]! * (width / viewBox[2]!), -viewBox[1]! * (height / viewBox[3]!)]);
      } else {
        at = [1, 0, 0, 1, x, y];
      }
      for (const child of node.children) drawNode(inner, child, at);
      page.pushOperators(popGraphicsState());
      return;
    }
    case 'path': {
      const d = attrs['d'];
      if (!d) return;
      const outline = attrs['fill'] === 'none';
      pen.page.pushOperators(
        pushGraphicsState(),
        cm(at),
        paint,
        ink,
        ...(outline ? [setLineWidth(Number.isFinite(strokeWidth) ? strokeWidth : 40)] : []),
        ...pathOperators(d),
        outline ? stroke() : fill(),
        popGraphicsState(),
      );
      return;
    }
    case 'rect': {
      const [x, y, width, height] = ['x', 'y', 'width', 'height'].map((key) => Number.parseFloat(attrs[key] ?? '0') || 0);
      const outline = attrs['fill'] === 'none';
      pen.page.pushOperators(
        pushGraphicsState(),
        cm(at),
        paint,
        ink,
        ...(outline ? [setLineWidth(Number.isFinite(strokeWidth) ? strokeWidth : 40)] : []),
        rectangle(x!, y!, width!, height!),
        outline ? stroke() : fill(),
        popGraphicsState(),
      );
      return;
    }
    case 'line': {
      const [x1, y1, x2, y2] = ['x1', 'y1', 'x2', 'y2'].map((key) => Number.parseFloat(attrs[key] ?? '0') || 0);
      pen.page.pushOperators(
        pushGraphicsState(),
        cm(at),
        ink,
        setLineWidth(Number.isFinite(strokeWidth) && strokeWidth > 0 ? strokeWidth : 40),
        moveTo(x1!, y1!),
        lineTo(x2!, y2!),
        stroke(),
        popGraphicsState(),
      );
      return;
    }
    case 'polygon':
    case 'polyline': {
      const points = numbersIn(attrs['points'] ?? '');
      if (points.length < 4) return;
      const outline = attrs['fill'] === 'none' || node.tag === 'polyline';
      const ops: PDFOperator[] = [moveTo(points[0]!, points[1]!)];
      for (let at2 = 2; at2 + 1 < points.length; at2 += 2) ops.push(lineTo(points[at2]!, points[at2 + 1]!));
      if (node.tag === 'polygon') ops.push(closePath());
      pen.page.pushOperators(
        pushGraphicsState(),
        cm(at),
        paint,
        ink,
        ...(outline ? [setLineWidth(Number.isFinite(strokeWidth) ? strokeWidth : 40)] : []),
        ...ops,
        outline ? stroke() : fill(),
        popGraphicsState(),
      );
      return;
    }
    case 'ellipse':
    case 'circle': {
      const cx = Number.parseFloat(attrs['cx'] ?? '0') || 0;
      const cy = Number.parseFloat(attrs['cy'] ?? '0') || 0;
      const rx = Number.parseFloat(attrs['rx'] ?? attrs['r'] ?? '0') || 0;
      const ry = Number.parseFloat(attrs['ry'] ?? attrs['r'] ?? '0') || 0;
      const k = 0.5522847498;
      pen.page.pushOperators(
        pushGraphicsState(),
        cm(at),
        ink,
        setLineWidth(Number.isFinite(strokeWidth) && strokeWidth > 0 ? strokeWidth : 40),
        moveTo(cx + rx, cy),
        appendBezierCurve(cx + rx, cy + k * ry, cx + k * rx, cy + ry, cx, cy + ry),
        appendBezierCurve(cx - k * rx, cy + ry, cx - rx, cy + k * ry, cx - rx, cy),
        appendBezierCurve(cx - rx, cy - k * ry, cx - k * rx, cy - ry, cx, cy - ry),
        appendBezierCurve(cx + k * rx, cy - ry, cx + rx, cy - k * ry, cx + rx, cy),
        closePath(),
        stroke(),
        popGraphicsState(),
      );
      return;
    }
    case 'text': {
      const style = inner.textStyle;
      const text = pen.fonts.drawable(textOf(node), style);
      if (!text.trim()) return;
      const size = Number.parseFloat(attrs['font-size'] ?? '') || 1000;
      const x = Number.parseFloat(attrs['x'] ?? '0') || 0;
      const y = Number.parseFloat(attrs['y'] ?? '0') || 0;
      const font = style === 'bold' ? pen.fonts.bold : style === 'italic' ? pen.fonts.italic : pen.fonts.regular;
      // SVG sets text in y-down coordinates, PDF in y-up ones: one more flip, and the point with it.
      pen.page.pushOperators(pushGraphicsState(), cm(multiply(at, [1, 0, 0, -1, 0, 0])));
      pen.page.drawText(text, { x, y: -y, size, font, color: rgb(color[0], color[1], color[2]) });
      pen.page.pushOperators(popGraphicsState());
      return;
    }
    default:
      for (const child of node.children) drawNode(inner, child, at);
  }
}

/** A formula's box from MathJax's root <svg>: viewBox "minX minY width height", in thousandths of an em. */
function boxOf(tree: MathSvgNode, sizePt: number, fonts: MathFonts): MathBox | null {
  const viewBox = numbersIn(tree.attrs['viewBox'] ?? '');
  if (tree.tag !== 'svg' || viewBox.length !== 4) return null;
  const [minX, minY, width, height] = viewBox as [number, number, number, number];
  const unit = sizePt / 1000;
  return {
    width: width * unit,
    height: Math.max(0, -minY * unit),
    depth: Math.max(0, (height + minY) * unit),
    draw: (page, x, baseline, color, scale = 1) => {
      const k = unit * scale;
      // viewBox coordinates are y-down from the baseline; the page's are y-up.
      const base: Matrix = [k, 0, 0, -k, x - minX * k, baseline];
      const pen: Pen = { page, fonts, color: [color.red, color.green, color.blue], textStyle: 'regular' };
      for (const child of tree.children) drawNode(pen, child, base);
    },
  };
}

/**
 * \\ at the top of a display formula, outside any environment: lines MathJax
 * would not break. They become a gathered block (aligned when they align on &).
 */
export function wrapTopLevelLines(tex: string): string {
  if (!/\\\\/.test(tex) || /\\begin\s*\{/.test(tex)) return tex;
  return tex.includes('&') ? `\\begin{aligned}${tex}\\end{aligned}` : `\\begin{gathered}${tex}\\end{gathered}`;
}

/** Sets formulas for one document; MathJax itself is started once per worker. */
export class MathSetter {
  private static renderer: TexRenderer | null = null;
  private static fonts: MathFonts | null = null;
  private readonly cache = new Map<string, MathBox | null>();

  constructor(private readonly fonts: MathFonts) {}

  private renderer(): TexRenderer {
    // The measuring callback reads the fonts of the document being written now.
    MathSetter.fonts = this.fonts;
    MathSetter.renderer ??= createTexRenderer({
      measure: (text, style) => {
        const fonts = MathSetter.fonts;
        if (!fonts) return text.length * 0.6;
        const kind = style.bold ? 'bold' : style.italic ? 'italic' : 'regular';
        const font = kind === 'bold' ? fonts.bold : kind === 'italic' ? fonts.italic : fonts.regular;
        return font.widthOfTextAtSize(fonts.drawable(text, kind), 1);
      },
    });
    return MathSetter.renderer;
  }

  /** The formula typeset at `sizePt`, or null when MathJax cannot read it (print it as text then). */
  box(tex: string, display: boolean, sizePt: number): MathBox | null {
    const source = (display ? wrapTopLevelLines(tex) : tex).trim();
    if (!source) return null;
    const key = `${display ? 'D' : 'I'}${sizePt}:${source}`;
    if (this.cache.has(key)) return this.cache.get(key)!;
    let box: MathBox | null = null;
    try {
      const tree = this.renderer().render(source, display);
      box = tree ? boxOf(tree, sizePt, this.fonts) : null;
    } catch (error) {
      console.warn(JSON.stringify({ event: 'math_typeset_failed', message: error instanceof Error ? error.message : String(error) }));
      box = null;
    }
    this.cache.set(key, box);
    return box;
  }
}
