import { prepareMathText } from '@domain/math-text';
import { hideBlockIds } from '@domain/note-blocks';
import type { WikiLink } from '@domain/note-links';
import 'katex/contrib/mhchem';
import 'katex/dist/katex.min.css';
import { memo, type ReactNode, useMemo } from 'react';
import ReactMarkdown, { type Components, defaultUrlTransform } from 'react-markdown';
import rehypeKatex from 'rehype-katex';
import remarkGfm from 'remark-gfm';
import remarkMath from 'remark-math';
import { cn } from '../../lib/cn';
import { CodeBlock, MermaidBlock } from './CodeBlock';
import { languageOf } from './codeLanguage';
import { EmbedPlacement } from './embed';
import { hasMath } from './math';
import { CalloutIcon, ClozeBlank, FoldSection } from './NoteParts';
import { CLOZE_HREF, rehypeSections, remarkCallouts, WIKI_HREF, withClozes, withWikiLinks } from './notePlugins';

/** "[K4]", "[T12]", "[Tb3f91a2c]", "[W1]": the handles an assistant answer cites. */
const CITATION = /\[([TKDSHFEPMQCNZW](?:[0-9a-f]{8}|[1-9][0-9]{0,4}))\]/g;
const CITATION_HREF = '#cite-';
/** Punctuation written against a handle — "([D2]", "[T26]," — stays on its line: never a lone comma opening the next one. */
const LEADING_PUNCTUATION = /[([“"'‘«]+$/;
const TRAILING_PUNCTUATION = /^[)\],.;:!?…”"'’»]+/;

interface MdNode {
  type: string;
  value?: string;
  url?: string;
  children?: MdNode[];
}

/**
 * Splits text into text and citation links, so a badge never lands inside code
 * or another link. The link's text is the handle with the punctuation touching
 * it ("(D2", "T26,"), which is drawn together with the badge, unbroken.
 */
function splitCitations(value: string): MdNode[] {
  const parts: MdNode[] = [];
  let last = 0;
  for (const match of value.matchAll(CITATION)) {
    const index = match.index ?? 0;
    const before = value.slice(last, index);
    const lead = LEADING_PUNCTUATION.exec(before)?.[0] ?? '';
    const end = index + match[0].length;
    const trail = TRAILING_PUNCTUATION.exec(value.slice(end))?.[0] ?? '';
    if (before.length > lead.length) parts.push({ type: 'text', value: before.slice(0, before.length - lead.length) });
    parts.push({ type: 'link', url: `${CITATION_HREF}${match[1]}`, children: [{ type: 'text', value: `${lead}${match[1]}${trail}` }] });
    last = end + trail.length;
  }
  if (last < value.length) parts.push({ type: 'text', value: value.slice(last) });
  return parts;
}

function remarkCitations() {
  return (tree: MdNode) => {
    const walk = (node: MdNode) => {
      const children = node.children;
      if (!children) return;
      for (let i = 0; i < children.length; i++) {
        const child = children[i];
        if (!child) continue;
        if (child.type === 'text' && child.value && CITATION.test(child.value)) {
          CITATION.lastIndex = 0;
          const parts = splitCitations(child.value);
          children.splice(i, 1, ...parts);
          i += parts.length - 1;
        } else if (child.type !== 'link' && child.type !== 'inlineCode' && child.type !== 'code' && child.type !== 'inlineMath' && child.type !== 'math') {
          walk(child);
        }
      }
    };
    walk(tree);
  };
}

export interface MarkdownProps {
  children: string;
  /** Draws a citation ("K4", "W1"); without it the reference stays as plain text. */
  renderCitation?: (ref: string) => ReactNode;
  className?: string;
  /** Smaller type, for cards and the side panel. */
  compact?: boolean;
  /**
   * Inside a line of the page — a row, a button, a clamped preview: a span
   * that takes the surrounding type, paragraphs as lines, no lists or tables.
   */
  inline?: boolean;
  /**
   * Draws a note's [[link]] (`label` is how the text names it); without it
   * [[…]] stays text. See _shared/domain/note-links.ts for the grammar.
   */
  renderWikiLink?: (link: WikiLink, label: ReactNode) => ReactNode;
  /** A note's reading view: callouts (`> [!ipucu]`), headings that fold their section. */
  note?: boolean;
}

/** Web addresses as react-markdown allows them, and the [[links]] and blanks this renderer wrote itself. */
const urlTransform = (url: string): string => (url.startsWith(WIKI_HREF) || url === CLOZE_HREF ? url : defaultUrlTransform(url));

/** Blocks a line of text cannot hold; their words are kept. */
const NOT_INLINE = ['ul', 'ol', 'li', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'table', 'thead', 'tbody', 'tr', 'th', 'td', 'blockquote', 'pre', 'hr', 'img', 'input'];

/**
 * Markdown as the assistant writes it: GitHub tables and task lists, LaTeX
 * between $…$ and $$…$$ (\(…\) and \[…\] too, and formulas a JSON string
 * broke are mended first — see math-text.ts), and its handles as badges. Raw
 * HTML is never rendered — what a model or a web page wrote stays text.
 */
export const Markdown = memo(function Markdown({ children, renderCitation, className, compact = false, inline = false, renderWikiLink, note = false }: MarkdownProps) {
  const wikiOn = renderWikiLink !== undefined;
  const { text, links } = useMemo(() => {
    const mended = prepareMathText(children);
    const blanked = note ? withClozes(hideBlockIds(mended)) : mended;
    return wikiOn ? withWikiLinks(blanked) : { text: blanked, links: [] };
  }, [children, note, wikiOn]);
  const components: Components = {
    a: ({ href, children: label }) => {
      if (href === CLOZE_HREF && note) return <ClozeBlank>{label}</ClozeBlank>;
      if (href?.startsWith(WIKI_HREF) && renderWikiLink) {
        const link = links[Number(href.slice(WIKI_HREF.length))];
        if (link) return renderWikiLink(link, label);
      }
      if (href?.startsWith(CITATION_HREF)) {
        const ref = href.slice(CITATION_HREF.length);
        const text = typeof label === 'string' && label.includes(ref) ? label : ref;
        const at = text.indexOf(ref);
        return (
          <span className="whitespace-nowrap">
            {text.slice(0, at)}
            {renderCitation ? renderCitation(ref) : `[${ref}]`}
            {text.slice(at + ref.length)}
          </span>
        );
      }
      return (
        <a href={href} target="_blank" rel="noopener noreferrer nofollow" className="text-fg underline decoration-border-strong underline-offset-2 hover:decoration-fg">
          {label}
        </a>
      );
    },
    table: ({ children: rows }) => (
      <div className="my-3 overflow-x-auto rounded-lg border border-border">
        <table className="w-full border-collapse text-left text-[0.92em]">{rows}</table>
      </div>
    ),
    img: ({ alt }) => <span className="text-fg-muted italic">[görsel{alt ? `: ${alt}` : ''}]</span>,
    // A fenced block: coloured for its language (loaded only when one is shown), a ```mermaid one drawn.
    pre: ({ node, children: inner }) => {
      const code = node?.children.find((child) => child.type === 'element' && child.tagName === 'code');
      const className = code?.type === 'element' ? code.properties?.className : undefined;
      const language = languageOf(Array.isArray(className) ? className.join(' ') : typeof className === 'string' ? className : undefined);
      const text = code?.type === 'element' ? code.children.map((child) => (child.type === 'text' ? child.value : '')).join('') : '';
      if (language === 'mermaid' && note) return <MermaidBlock code={text.replace(/\n$/, '')} />;
      if (!language) return <pre>{inner}</pre>;
      return (
        <CodeBlock language={language} code={text.replace(/\n$/, '')}>
          {text.replace(/\n$/, '')}
        </CodeBlock>
      );
    },
    // A paragraph that is only an ![[embed]] is the embedded note itself, not a line of text around it.
    ...(wikiOn
      ? {
          p: ({ node, children: line }) => {
            const parts = (node?.children ?? []).filter((child) => !(child.type === 'text' && !child.value.trim()));
            const only = parts.length === 1 ? parts[0] : undefined;
            const href = only?.type === 'element' && only.tagName === 'a' ? only.properties?.href : undefined;
            const embed = typeof href === 'string' && href.startsWith(WIKI_HREF) && links[Number(href.slice(WIKI_HREF.length))]?.embed;
            return embed ? (
              <EmbedPlacement.Provider value="block">
                <div className="md-embed-line">{line}</div>
              </EmbedPlacement.Provider>
            ) : (
              <p>{line}</p>
            );
          },
        }
      : {}),
    ...(note
      ? {
          section: ({ children: content }) => <FoldSection>{content}</FoldSection>,
          summary: ({ node: _node, children: title, ...props }) => (
            <summary {...props}>
              <CalloutIcon id={(props as Record<string, unknown>)['data-callout']} />
              <span>{title}</span>
            </summary>
          ),
          div: ({ node: _node, children: content, ...props }) =>
            props.className?.split(' ').includes('callout-title') ? (
              <div {...props}>
                <CalloutIcon id={(props as Record<string, unknown>)['data-callout']} />
                <span>{content}</span>
              </div>
            ) : (
              <div {...props}>{content}</div>
            ),
        }
      : {}),
  };
  if (inline) {
    return (
      <span className={cn('markdown-inline', className)}>
        <ReactMarkdown
          remarkPlugins={[remarkGfm, [remarkMath, { singleDollarTextMath: true }], remarkCitations]}
          rehypePlugins={[[rehypeKatex, { throwOnError: false, strict: 'ignore', output: 'htmlAndMathml' }]]}
          components={{ ...components, p: ({ children: line }) => <span className="markdown-inline-line">{line}</span> }}
          disallowedElements={NOT_INLINE}
          unwrapDisallowed
          skipHtml
          urlTransform={urlTransform}
        >
          {text}
        </ReactMarkdown>
      </span>
    );
  }
  return (
    <div className={cn('markdown', compact && 'markdown-compact', note && 'markdown-note', className)}>
      <ReactMarkdown
        remarkPlugins={note ? [remarkGfm, [remarkMath, { singleDollarTextMath: true }], remarkCitations, remarkCallouts] : [remarkGfm, [remarkMath, { singleDollarTextMath: true }], remarkCitations]}
        rehypePlugins={
          note
            ? [rehypeSections, [rehypeKatex, { throwOnError: false, strict: 'ignore', output: 'htmlAndMathml' }]]
            : [[rehypeKatex, { throwOnError: false, strict: 'ignore', output: 'htmlAndMathml' }]]
        }
        components={components}
        skipHtml
        urlTransform={urlTransform}
      >
        {text}
      </ReactMarkdown>
    </div>
  );
});


/**
 * A short text with its formulas drawn, in the line it sits in: a mistake's
 * sentence, a card's face in a list. Without a formula it is the text as it
 * is — no parser, no KaTeX — so long lists stay cheap. Paragraphs run on in
 * one line unless `lines` keeps them apart (an opened entry).
 */
export const MathText = memo(function MathText({ children, className, lines = false }: { children: string; className?: string; lines?: boolean }) {
  const mended = useMemo(() => prepareMathText(children), [children]);
  if (!hasMath(mended)) return <span className={className}>{children}</span>;
  return (
    <Markdown inline className={cn(lines && 'markdown-inline-lines', className)}>
      {children}
    </Markdown>
  );
});
