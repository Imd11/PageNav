interface MarkdownExtractionResult {
  markdown: string;
  fileName: string;
}

const BLOCK_SELECTOR =
  'script, style, noscript, iframe, svg, canvas, form, input, textarea, select, button, nav, footer, aside, [aria-hidden="true"]';

export function extractMarkdownFromPage(
  container: Element | null,
  pageTitle: string
): MarkdownExtractionResult | null {
  const source = container instanceof HTMLElement ? container : document.body;
  const clone = source.cloneNode(true) as HTMLElement;

  pruneClone(clone);
  absolutifyLinks(clone);

  const markdownBody = normalizeMarkdown(serializeBlocks(Array.from(clone.childNodes)).join('\n\n'));
  if (!markdownBody) {
    return null;
  }

  const title = pageTitle.trim() || document.title.trim() || 'PageNav Export';
  return {
    markdown: `# ${title}\n\n${markdownBody}`.trim(),
    fileName: buildFileName(title),
  };
}

function pruneClone(root: HTMLElement): void {
  root.querySelectorAll(BLOCK_SELECTOR).forEach((node) => node.remove());

  root.querySelectorAll<HTMLElement>('*').forEach((element) => {
    const text = compactWhitespace(element.textContent ?? '');
    if (
      text.length === 0 &&
      !element.querySelector('img, picture, pre, code, blockquote, ul, ol, table, hr')
    ) {
      element.remove();
      return;
    }

    const className = (element.getAttribute('class') || '').toLowerCase();
    const id = (element.getAttribute('id') || '').toLowerCase();
    if (/(comment|comments|related|recommend|share|social|advert|promo|footer|header)/.test(`${className} ${id}`)) {
      element.remove();
    }
  });
}

function absolutifyLinks(root: HTMLElement): void {
  root.querySelectorAll<HTMLAnchorElement>('a[href]').forEach((anchor) => {
    const href = anchor.getAttribute('href');
    if (!href) return;
    anchor.setAttribute('href', toAbsoluteUrl(href));
  });

  root.querySelectorAll<HTMLImageElement>('img[src]').forEach((image) => {
    const src = image.getAttribute('src');
    if (!src) return;
    image.setAttribute('src', toAbsoluteUrl(src));
  });
}

function serializeBlocks(nodes: ChildNode[], depth = 0): string[] {
  const blocks: string[] = [];

  nodes.forEach((node) => {
    const chunk = serializeNode(node, depth);
    if (chunk) {
      blocks.push(chunk);
    }
  });

  return blocks;
}

function serializeNode(node: ChildNode, depth = 0): string {
  if (node.nodeType === Node.TEXT_NODE) {
    return compactWhitespace(node.textContent ?? '');
  }

  if (!(node instanceof HTMLElement)) {
    return '';
  }

  const tag = node.tagName.toLowerCase();

  if (tag === 'h1' || tag === 'h2' || tag === 'h3' || tag === 'h4' || tag === 'h5' || tag === 'h6') {
    const level = Number.parseInt(tag.slice(1), 10);
    const text = serializeInlineChildren(node).trim();
    return text ? `${'#'.repeat(Math.min(Math.max(level, 1), 6))} ${text}` : '';
  }

  if (tag === 'p') {
    return serializeInlineChildren(node).trim();
  }

  if (tag === 'blockquote') {
    const text = serializeBlocks(Array.from(node.childNodes), depth)
      .join('\n')
      .split('\n')
      .map((line) => (line.trim() ? `> ${line}` : '>'))
      .join('\n');
    return text.trim();
  }

  if (tag === 'pre') {
    const code = node.textContent?.replace(/\s+$/u, '') ?? '';
    return code ? `\`\`\`\n${code}\n\`\`\`` : '';
  }

  if (tag === 'ul' || tag === 'ol') {
    const listItems = Array.from(node.children)
      .filter((child): child is HTMLElement => child instanceof HTMLElement && child.tagName.toLowerCase() === 'li')
      .map((item, itemIndex) => {
        const marker = tag === 'ol' ? `${itemIndex + 1}.` : '-';
        const text = serializeListItem(item, depth + 1);
        return text ? `${'  '.repeat(depth)}${marker} ${text}` : '';
      })
      .filter(Boolean);

    return listItems.join('\n');
  }

  if (tag === 'hr') {
    return '---';
  }

  if (tag === 'img') {
    const src = node.getAttribute('src')?.trim();
    if (!src) return '';
    const alt = escapeMarkdown(node.getAttribute('alt')?.trim() || '');
    return `![${alt}](${src})`;
  }

  if (tag === 'table') {
    return serializeTable(node);
  }

  if (tag === 'br') {
    return '\n';
  }

  const blockTags = new Set([
    'article',
    'section',
    'main',
    'div',
    'header',
    'figure',
    'figcaption',
    'details',
    'summary',
    'li',
  ]);

  if (blockTags.has(tag)) {
    return serializeBlocks(Array.from(node.childNodes), depth).join('\n\n').trim();
  }

  return serializeInlineChildren(node).trim();
}

function serializeInlineChildren(element: HTMLElement): string {
  return Array.from(element.childNodes)
    .map((child) => serializeInlineNode(child))
    .join('')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function serializeInlineNode(node: ChildNode): string {
  if (node.nodeType === Node.TEXT_NODE) {
    return compactWhitespace(node.textContent ?? '', true);
  }

  if (!(node instanceof HTMLElement)) {
    return '';
  }

  const tag = node.tagName.toLowerCase();

  if (tag === 'br') {
    return '\n';
  }

  if (tag === 'strong' || tag === 'b') {
    const text = serializeInlineChildren(node);
    return text ? `**${text}**` : '';
  }

  if (tag === 'em' || tag === 'i') {
    const text = serializeInlineChildren(node);
    return text ? `*${text}*` : '';
  }

  if (tag === 'code') {
    const text = (node.textContent ?? '').trim().replace(/`/g, '\\`');
    return text ? `\`${text}\`` : '';
  }

  if (tag === 'a') {
    const href = node.getAttribute('href')?.trim();
    const text = serializeInlineChildren(node) || href || '';
    if (!href) {
      return text;
    }
    return `[${text}](${href})`;
  }

  if (tag === 'img') {
    const src = node.getAttribute('src')?.trim();
    if (!src) return '';
    const alt = escapeMarkdown(node.getAttribute('alt')?.trim() || '');
    return `![${alt}](${src})`;
  }

  return serializeInlineChildren(node);
}

function serializeListItem(item: HTMLElement, depth: number): string {
  const nestedBlocks: string[] = [];
  const inlineParts: string[] = [];

  Array.from(item.childNodes).forEach((child) => {
    if (child instanceof HTMLElement) {
      const tag = child.tagName.toLowerCase();
      if (tag === 'ul' || tag === 'ol') {
        const nested = serializeNode(child, depth);
        if (nested) {
          nestedBlocks.push(nested);
        }
        return;
      }
    }

    inlineParts.push(serializeInlineNode(child));
  });

  const inlineText = inlineParts.join('').trim();
  return [inlineText, ...nestedBlocks].filter(Boolean).join('\n');
}

function serializeTable(table: HTMLElement): string {
  const rows = Array.from(table.querySelectorAll('tr'))
    .map((row) =>
      Array.from(row.querySelectorAll('th, td'))
        .map((cell) => serializeInlineChildren(cell as HTMLElement).replace(/\|/g, '\\|').trim())
        .filter(Boolean)
    )
    .filter((cells) => cells.length > 0);

  if (!rows.length) {
    return '';
  }

  const header = rows[0];
  const divider = header.map(() => '---');
  const body = rows.slice(1);

  return [
    `| ${header.join(' | ')} |`,
    `| ${divider.join(' | ')} |`,
    ...body.map((row) => `| ${row.join(' | ')} |`),
  ].join('\n');
}

function compactWhitespace(text: string, inline = false): string {
  const normalized = text.replace(/\u00a0/g, ' ');
  if (inline) {
    return normalized.replace(/\s+/g, ' ');
  }
  return normalized.replace(/[ \t]+\n/g, '\n').replace(/\s+/g, ' ').trim();
}

function normalizeMarkdown(markdown: string): string {
  return markdown
    .replace(/\n{3,}/g, '\n\n')
    .replace(/[ \t]+\n/g, '\n')
    .trim();
}

function toAbsoluteUrl(value: string): string {
  try {
    return new URL(value, window.location.href).toString();
  } catch {
    return value;
  }
}

function buildFileName(title: string): string {
  const cleaned = title
    .replace(/[\\/:*?"<>|]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80);

  return `${cleaned || 'PageNav Export'}.md`;
}

function escapeMarkdown(text: string): string {
  return text.replace(/([\\`*_{}[\]()#+\-.!|])/g, '\\$1');
}
