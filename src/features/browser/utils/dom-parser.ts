export interface ParsedDomNode {
  id: string;
  kind: 'element' | 'text';
  tagName?: string;
  attributes?: Array<{ name: string; value: string }>;
  text?: string;
  children: ParsedDomNode[];
}

export function parseHtmlToDomTree(html: string): ParsedDomNode[] {
  if (!html.trim() || typeof DOMParser === 'undefined') {
    return [];
  }

  try {
    const parser = new DOMParser();
    const doc = parser.parseFromString(html, 'text/html');
    let counter = 0;

    const convert = (node: Node, depth: number): ParsedDomNode | null => {
      if (depth > 25) return null;

      if (node.nodeType === Node.TEXT_NODE) {
        const text = (node.textContent ?? '').trim();
        if (!text) return null;
        counter += 1;
        return {
          id: `txt-${counter}`,
          kind: 'text',
          text: text.length > 200 ? `${text.slice(0, 200)}…` : text,
          children: [],
        };
      }

      if (node.nodeType === Node.ELEMENT_NODE) {
        const el = node as Element;
        // Skip our injected DevTools helper script from the inspected DOM tree
        if (el.getAttribute('data-rpl-devtools') === '1') {
          return null;
        }
        counter += 1;
        const attrs = Array.from(el.attributes).map((a) => ({
          name: a.name,
          value: a.value,
        }));
        const children: ParsedDomNode[] = [];
        for (const child of Array.from(el.childNodes)) {
          const parsedChild = convert(child, depth + 1);
          if (parsedChild) children.push(parsedChild);
        }
        return {
          id: `el-${counter}`,
          kind: 'element',
          tagName: el.tagName.toLowerCase(),
          attributes: attrs,
          children,
        };
      }

      return null;
    };

    const root = doc.documentElement ? convert(doc.documentElement, 0) : null;
    return root ? [root] : [];
  } catch {
    return [];
  }
}
