import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { Markdown, MathText } from './Markdown';

describe('Markdown math', () => {
  it('a formula a JSON string broke ("\\f" + "rac") is typeset as the fraction it was', () => {
    // "\t" in this literal is a tab, as JSON leaves "\times": both are mended before KaTeX reads them.
    const html = renderToStaticMarkup(<Markdown>{'Verim $\u000Crac{T_C}{T_H}$ ve $a \times b$'}</Markdown>);
    expect(html).toContain('<mfrac>');
    expect(html).toContain('×');
    expect(html).toContain('\\frac{T_C}{T_H}');
    expect(html).not.toContain('\u000C');
  });

  it('\\( … \\) and \\[ … \\] are math too', () => {
    const html = renderToStaticMarkup(<Markdown>{'Hız \\(v = \\frac{x}{t}\\) olur.\n\n\\[\nE = mc^2\n\\]'}</Markdown>);
    expect(html).toContain('<mfrac>');
    expect(html).toContain('katex-display');
  });
});

describe('MathText', () => {
  it('draws a formula inside a line of the page, with no block around it', () => {
    const html = renderToStaticMarkup(<MathText>{'$\\int u\\,dv$ yerine $\\frac{du}{dx}$ aldım'}</MathText>);
    expect(html).toContain('<mfrac>');
    expect(html).not.toMatch(/<(p|div|ul|li)[ >]/);
  });

  it('\\( … \\) counts as a formula too', () => {
    expect(renderToStaticMarkup(<MathText>{'Hız \\(v = \\frac{x}{t}\\) olur'}</MathText>)).toContain('<mfrac>');
  });

  it('a sentence without a formula is left as it is', () => {
    expect(renderToStaticMarkup(<MathText>{'Birimi * ile yazdım_ yanlış'}</MathText>)).toBe('<span>Birimi * ile yazdım_ yanlış</span>');
  });

  it('a list in the sentence keeps its words, not its bullets', () => {
    const html = renderToStaticMarkup(<MathText>{'- ilk $a^2$\n- ikinci'}</MathText>);
    expect(html).not.toMatch(/<(ul|li)[ >]/);
    expect(html).toContain('ikinci');
  });
});

describe('Markdown in a note', () => {
  const render = (text: string) =>
    renderToStaticMarkup(
      <Markdown note renderWikiLink={(link, label) => <a data-kind={link.kind} data-target={link.target} data-embed={String(link.embed)}>{label}</a>}>
        {text}
      </Markdown>,
    );

  it('draws [[links]] through the page, keeps those in code as text, and leaves them alone elsewhere', () => {
    const html = render('Bkz. [[Carnot_çevrimi|carnot *verimi*]] ve ![[Formüller#Verim]] `[[kod]]` [[topic:d1c00000-0000-4000-8000-000000000001|Gauss]]');
    expect(html).toContain('data-target="Carnot_çevrimi"');
    expect(html).toContain('carnot *verimi*');
    expect(html).toContain('data-embed="true"');
    expect(html).toContain('Formüller › Verim');
    expect(html).toContain('<code>[[kod]]</code>');
    expect(html).toContain('data-kind="topic"');
    expect(renderToStaticMarkup(<Markdown>{'[[Carnot]]'}</Markdown>)).toContain('[[Carnot]]');
  });

  it('a [[link]] in a table cell does not break the row', () => {
    const html = render('| a | b |\n| --- | --- |\n| [[Not\\|x]] | [[İki]] |');
    expect(html).toContain('data-target="İki"');
    expect(html.match(/<td>/g)).toHaveLength(2);
  });

  it('a callout is a box with its title and icon; a folded one is a details', () => {
    const html = render('> [!ipucu] Kısa yol\n> Önce birimlere bak.\n\n> [!soru]- Cevabı gizli\n> 42\n\n> [!dikkat]\n> sadece metin\n\n> düz alıntı');
    expect(html).toContain('class="callout callout-success"');
    expect(html).toMatch(/class="callout-title"[^>]*><svg[^>]*callout-icon[\s\S]*Kısa yol/);
    expect(html).toContain('<div class="callout-body"><p>Önce birimlere bak.</p></div>');
    expect(html).toMatch(/<details class="callout callout-primary"[^>]*>\s*<summary[^>]*>[\s\S]*Cevabı gizli[\s\S]*<\/summary>/);
    expect(html).not.toMatch(/<details[^>]*open/);
    expect(html).toContain('Dikkat');
    expect(html).toContain('<blockquote>');
  });

  it('a heading takes its section along, to fold it away', () => {
    const html = render('# Bir\n\nmetin\n\n## İki\n\nalt\n\n# Üç');
    expect(html.match(/<section class="md-section">/g)).toHaveLength(3);
    expect(html).toMatch(/<h1>Bir<\/h1><\/div><div class="md-section-body">\s*<p>metin<\/p>\s*<section/);
    expect(html).toContain('aria-label="Bölümü katla ya da aç"');
  });

  it('chemistry with \\ce draws (mhchem)', () => {
    const html = renderToStaticMarkup(<Markdown>{'$\\ce{H2O -> H+ + OH-}$'}</Markdown>);
    expect(html).not.toContain('katex-error');
    expect(html).toContain('<msub>');
  });
});

describe('note blanks', () => {
  it('{{gizli}} is a hidden answer in a note, a formula inside it typeset; code and other text untouched', () => {
    const html = renderToStaticMarkup(<Markdown note>{'Verim {{$1 - \\frac{T_C}{T_H}$}} olur; `{{kod}}` ve {{[[Carnot|çevrim]]}}.'}</Markdown>);
    expect(html.match(/class="note-cloze"/g)).toHaveLength(2);
    expect(html).toContain('<mfrac>');
    expect(html).toContain('{{kod}}');
    expect(html).toContain('>çevrim<');
  });

  it('outside a note the braces stay text', () => {
    expect(renderToStaticMarkup(<Markdown>{'{{gizli}}'}</Markdown>)).toContain('{{gizli}}');
  });
});

describe('code blocks', () => {
  it('a fenced block keeps its text (colour comes once highlight.js loads) and names its language', () => {
    const html = renderToStaticMarkup(<Markdown note>{'```py\nprint("<b>")\n```'}</Markdown>);
    expect(html).toContain('data-language="python"');
    expect(html).toContain('print(&quot;&lt;b&gt;&quot;)');
  });
  it('a mermaid block in a note waits to be drawn', () => {
    expect(renderToStaticMarkup(<Markdown note>{'```mermaid\ngraph TD; A-->B\n```'}</Markdown>)).toContain('mermaid-block');
  });
});
