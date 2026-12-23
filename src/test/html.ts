// Reads the HTML React writes, which is always well formed, so a test can ask about an
// element and what it holds. There is no DOM in these tests.

export interface Node {
  tag: string;
  attrs: Record<string, string>;
  children: (Node | string)[];
  parent: Node | null;
}

const VOID = new Set(["area", "br", "col", "embed", "hr", "img", "input", "link", "meta", "source", "track", "wbr"]);
const ENTITY: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', "#x27": "'" };
const decode = (s: string) => s.replace(/&(amp|lt|gt|quot|#x27);/g, (_, name: string) => ENTITY[name]);

export function parseHtml(html: string): Node {
  const root: Node = { tag: "#root", attrs: {}, children: [], parent: null };
  let at = root;
  for (const [, comment, close, open, attrs, text] of html.matchAll(/(<!--[\s\S]*?-->|<!DOCTYPE[^>]*>)|<\/([\w-]+)>|<([\w-]+)((?:\s+[\w:-]+(?:="[^"]*")?)*)\s*\/?>|([^<]+)/g)) {
    if (comment) continue;
    if (close) {
      if (at.tag !== close) throw new Error(`</${close}> closes <${at.tag}>`);
      at = at.parent!;
    } else if (open) {
      const node: Node = { tag: open, attrs: {}, children: [], parent: at };
      for (const [, name, value] of attrs.matchAll(/([\w:-]+)(?:="([^"]*)")?/g)) node.attrs[name] = decode(value ?? "");
      at.children.push(node);
      if (!VOID.has(open)) at = node;
    } else if (text) at.children.push(decode(text));
  }
  return root;
}

export function find(node: Node, wanted: (n: Node) => boolean): Node[] {
  return node.children.flatMap((c) => (typeof c === "string" ? [] : [...(wanted(c) ? [c] : []), ...find(c, wanted)]));
}

export const classes = (n: Node) => (n.attrs.class ?? "").split(/\s+/);

/** The runs of text it holds, in order: those shown and spoken, or with `unspoken` everything shown. */
export function visibleText(node: Node, unspoken = false): string[] {
  return node.children.flatMap((c) => {
    if (typeof c === "string") return c.trim() ? [c.trim()] : [];
    if (["script", "style", "svg", "title"].includes(c.tag) || (!unspoken && c.attrs["aria-hidden"] === "true") || classes(c).includes("sr-only")) return [];
    return visibleText(c, unspoken);
  });
}

/** Links and buttons whose spoken name leaves out words they show (WCAG 2.5.3): voice control cannot press them by name. */
export function misnamed(root: Node): string[] {
  const plain = (s: string) => s.toLowerCase().replace(/\s+/g, " ");
  return find(root, (n) => (n.tag === "a" || n.tag === "button") && "aria-label" in n.attrs).flatMap((n) => {
    const label = plain(n.attrs["aria-label"]);
    let from = 0;
    for (const run of visibleText(n, true)) {
      const i = label.indexOf(plain(run), from);
      if (i < 0) return [`"${n.attrs["aria-label"]}" shows "${visibleText(n, true).join(" ")}"`];
      from = i + run.length;
    }
    return [];
  });
}

/** Players' pictures cut to a frame anywhere but from the top, where the head is. A blurred one behind a page has no head to lose. */
export function headless(root: Node, isPicture: (src: string) => boolean): string[] {
  return find(root, (n) => n.tag === "img" && isPicture(n.attrs.src ?? "")).flatMap((n) => {
    const c = classes(n);
    const cut = c.includes("object-cover") || c.includes("poster__art");
    return cut && !c.includes("object-top") && !c.some((x) => x.startsWith("blur")) ? [n.attrs.class] : [];
  });
}
