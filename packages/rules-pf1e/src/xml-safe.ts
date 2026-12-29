/**
 * Minimal, pure-TypeScript XML DOM parser with strict XXE protection.
 * Rejects DOCTYPE and ENTITY declarations up front and handles nested tags,
 * CDATA blocks, comments, and HTML/XML entities cleanly without external deps.
 */
export interface XmlNode {
  readonly tag: string;
  readonly attrs: Record<string, string>;
  readonly children: XmlNode[];
  text: string;
}

export function decodeXmlEntities(input: string): string {
  return input
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, num: string) => String.fromCharCode(Number(num)))
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex: string) =>
      String.fromCharCode(Number.parseInt(hex, 16)),
    )
    .replace(/&amp;/g, '&');
}

export function parseXmlSafe(xmlText: string): XmlNode {
  if (/<!\s*(DOCTYPE|ENTITY)\b/i.test(xmlText)) {
    throw new Error(
      'Blocked unsafe XML: DOCTYPE/ENTITY declarations are forbidden (XXE protection).',
    );
  }

  // Strip XML declaration and comments; unwrap CDATA cleanly.
  const cleaned = xmlText
    .replace(/^\uFEFF/, '')
    .replace(/<\?[\s\S]*?\?>/g, '')
    .replace(/<!--[\s\S]*?-->/g, '');

  const root: XmlNode = { tag: '#document', attrs: {}, children: [], text: '' };
  const stack: XmlNode[] = [root];

  let pos = 0;
  const len = cleaned.length;

  while (pos < len) {
    if (cleaned.startsWith('<![CDATA[', pos)) {
      const endCdata = cleaned.indexOf(']]>', pos + 9);
      if (endCdata < 0) break;
      const current = stack[stack.length - 1];
      if (current) current.text += cleaned.slice(pos + 9, endCdata);
      pos = endCdata + 3;
      continue;
    }

    const lt = cleaned.indexOf('<', pos);
    if (lt < 0) {
      const current = stack[stack.length - 1];
      if (current) current.text += decodeXmlEntities(cleaned.slice(pos));
      break;
    }

    if (lt > pos) {
      const current = stack[stack.length - 1];
      if (current) current.text += decodeXmlEntities(cleaned.slice(pos, lt));
    }

    const gt = findTagClose(cleaned, lt + 1);
    if (gt < 0) break;

    const inside = cleaned.slice(lt + 1, gt).trim();
    pos = gt + 1;

    if (!inside) continue;

    if (inside.startsWith('/')) {
      const closeTag = inside.slice(1).trim();
      for (let i = stack.length - 1; i > 0; i -= 1) {
        if (stack[i]?.tag === closeTag) {
          stack.length = i;
          break;
        }
      }
      continue;
    }

    const selfClosing = inside.endsWith('/');
    const body = selfClosing ? inside.slice(0, -1).trim() : inside;
    const spaceIdx = body.search(/[\s]/);
    const tag = spaceIdx < 0 ? body : body.slice(0, spaceIdx);
    const attrStr = spaceIdx < 0 ? '' : body.slice(spaceIdx + 1);

    const attrs: Record<string, string> = {};
    const attrRegex = /([a-zA-Z0-9_:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
    let match: RegExpExecArray | null = attrRegex.exec(attrStr);
    while (match !== null) {
      const key = match[1];
      const val = match[2] ?? match[3] ?? '';
      if (key) attrs[key] = decodeXmlEntities(val);
      match = attrRegex.exec(attrStr);
    }

    const node: XmlNode = { tag, attrs, children: [], text: '' };
    const parent = stack[stack.length - 1];
    parent?.children.push(node);

    if (!selfClosing) {
      stack.push(node);
    }
  }

  return root;
}

function findTagClose(src: string, start: number): number {
  let quote: '"' | "'" | null = null;
  for (let i = start; i < src.length; i += 1) {
    const ch = src[i];
    if (quote) {
      if (ch === quote) quote = null;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === '>') {
      return i;
    }
  }
  return -1;
}

export function findChild(node: XmlNode | undefined, tag: string): XmlNode | undefined {
  return node?.children.find((c) => c.tag === tag);
}

export function findChildren(node: XmlNode | undefined, tag: string): XmlNode[] {
  return node?.children.filter((c) => c.tag === tag) ?? [];
}

export function findDescendant(node: XmlNode | undefined, tag: string): XmlNode | undefined {
  if (!node) return undefined;
  for (const child of node.children) {
    if (child.tag === tag) return child;
    const nested = findDescendant(child, tag);
    if (nested) return nested;
  }
  return undefined;
}
