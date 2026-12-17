// Reads a console page the way a person or a screen reader does, for the console's tests (#440): the words on the page, the
// elements by their role and accessible name, and the attributes a reader is given (a tooltip's title, the current page). The
// markup the design library writes for a component (its class names, its nesting) is the library's to test (circle-design
// test/markup.test.ts and the product check its release runs against this repository); a console test asks what the page says.
import { parseFragment, serializeOuter, type DefaultTreeAdapterMap } from 'parse5';

type Node = DefaultTreeAdapterMap['childNode'] | DefaultTreeAdapterMap['parentNode'];
type Element = DefaultTreeAdapterMap['element'];

export interface Read {
  /** The tag name, lower case. */
  tag: string;
  /** The role: the explicit one, or the implicit one of the few tags the console writes for it. */
  role: string | null;
  /** The accessible name: aria-label, the text of the element named by aria-labelledby, else the element's own text. */
  name: string;
  /** The text inside, white space collapsed. */
  text: string;
  attrs: Record<string, string>;
  /** How many lists (ul, ol) hold it: the level of an item in a nested list. */
  depth: number;
  /** The element itself as markup, to read what is inside it. */
  html: string;
}

const IMPLICIT: Record<string, string> = {
  a: 'link', button: 'button', nav: 'navigation', table: 'table', ul: 'list', ol: 'list', li: 'listitem', h1: 'heading', h2: 'heading',
  h3: 'heading', h4: 'heading', h5: 'heading', h6: 'heading', dialog: 'dialog', form: 'form', meter: 'meter', progress: 'progressbar',
  main: 'main', header: 'banner', aside: 'complementary', input: 'textbox', select: 'combobox', textarea: 'textbox', tr: 'row',
  th: 'columnheader', td: 'cell', figure: 'figure', img: 'img', svg: 'img',
};

const isElement = (node: Node): node is Element => 'tagName' in node;
const childrenOf = (node: Node): Node[] => ('childNodes' in node ? (node.childNodes as Node[]) : []).concat('content' in node && node.content ? (node.content.childNodes as Node[]) : []);
const attrsOf = (node: Element): Record<string, string> => Object.fromEntries(node.attrs.map((one) => [one.name, one.value]));
const collapse = (text: string): string => text.replace(/\s+/g, ' ').trim();

function rawText(node: Node): string {
  if (node.nodeName === '#text') return (node as DefaultTreeAdapterMap['textNode']).value;
  if (isElement(node) && (node.tagName === 'script' || node.tagName === 'style' || node.tagName === 'template')) return '';
  return childrenOf(node).map(rawText).join('');
}

function walk(node: Node, out: Element[], depths: Map<Element, number>, depth = 0): Element[] {
  let inner = depth;
  if (isElement(node)) { out.push(node); depths.set(node, depth); if (node.tagName === 'ul' || node.tagName === 'ol') inner = depth + 1; }
  for (const child of childrenOf(node)) walk(child, out, depths, inner);
  return out;
}

/** Every element of a piece of markup, in document order, as a reader is given it. */
export function read(markup: unknown): Read[] {
  const depths = new Map<Element, number>();
  const all = walk(parseFragment(String(markup)) as Node, [], depths);
  const byId = new Map(all.flatMap((one) => { const id = attrsOf(one).id; return id === undefined ? [] : [[id, one] as const]; }));
  return all.map((one) => {
    const attrs = attrsOf(one), text = collapse(rawText(one));
    const labelled = attrs['aria-labelledby']?.split(/\s+/).map((id) => byId.get(id)).filter((ref): ref is Element => ref !== undefined).map((ref) => collapse(rawText(ref))).join(' ');
    const role = attrs.role ?? (one.tagName === 'a' && attrs.href === undefined ? null : IMPLICIT[one.tagName] ?? null);
    return { tag: one.tagName, role, name: attrs['aria-label'] ?? (labelled || text), text, attrs, depth: depths.get(one) ?? 0, html: serializeOuter(one) };
  });
}

/** The elements of one role, optionally only those whose accessible name is this one or matches it. */
export function byRole(markup: unknown, role: string, name?: string | RegExp): Read[] {
  return read(markup).filter((one) => one.role === role && (name === undefined || (typeof name === 'string' ? one.name === name : name.test(one.name))));
}

/** The words of a piece of markup, white space collapsed. */
export function textOf(markup: unknown): string {
  return collapse(rawText(parseFragment(String(markup)) as Node));
}

/** The tooltips a reader is given: the text of each element with role tooltip that an element names with aria-describedby. */
export function tooltips(markup: unknown): string[] {
  const all = read(markup), described = new Set(all.flatMap((one) => one.attrs['aria-describedby']?.split(/\s+/) ?? []));
  return all.filter((one) => one.role === 'tooltip' && one.attrs.id !== undefined && described.has(one.attrs.id)).map((one) => one.text);
}
