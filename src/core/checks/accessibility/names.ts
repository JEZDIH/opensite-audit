import type { CheerioAPI } from 'cheerio';
import type { AnyNode, Element } from 'domhandler';

function isElement(node: AnyNode): node is Element {
  return node.type === 'tag' || node.type === 'script' || node.type === 'style';
}

/** Visible-ish text content: skips aria-hidden subtrees and uses alt text for images. */
export function textAlternative($: CheerioAPI, node: AnyNode): string {
  if (node.type === 'text') return (node as unknown as { data: string }).data;
  if (!isElement(node)) return '';
  const el = node;
  if (el.attribs['aria-hidden'] === 'true' || el.name === 'script' || el.name === 'style' || el.name === 'template') return '';
  if (el.attribs['aria-label']?.trim()) return el.attribs['aria-label'];
  if (el.name === 'img' || (el.name === 'input' && el.attribs.type === 'image') || el.name === 'area') return el.attribs.alt ?? '';
  if (el.name === 'svg') {
    const title = $(el).children('title').first().text();
    return title;
  }
  return el.children.map((child) => textAlternative($, child)).join(' ');
}

function byIds($: CheerioAPI, ids: string): string {
  return ids
    .split(/\s+/)
    .filter(Boolean)
    .map((id) => {
      const target = $(`[id="${id.replace(/"/g, '\\"')}"]`).get(0);
      return target ? textAlternative($, target) : '';
    })
    .join(' ');
}

const clean = (s: string) => s.replace(/\s+/g, ' ').trim();

/**
 * Simplified accessible name computation (accname 1.2) that works on static markup:
 * aria-labelledby, aria-label, associated <label>, alt/value, text content, title.
 */
export function accessibleName($: CheerioAPI, el: Element, options: { ignorePlaceholder?: boolean } = {}): string {
  const labelledBy = el.attribs['aria-labelledby'];
  if (labelledBy) {
    const name = clean(byIds($, labelledBy));
    if (name) return name;
  }
  const ariaLabel = clean(el.attribs['aria-label'] ?? '');
  if (ariaLabel) return ariaLabel;

  if (['input', 'select', 'textarea', 'meter', 'progress', 'output'].includes(el.name)) {
    const type = (el.attribs.type ?? '').toLowerCase();
    if (el.name === 'input' && ['submit', 'reset', 'button'].includes(type)) {
      return clean(el.attribs.value ?? (type === 'submit' ? 'Submit' : type === 'reset' ? 'Reset' : ''));
    }
    if (el.name === 'input' && type === 'image') return clean(el.attribs.alt ?? el.attribs.title ?? '');
    const id = el.attribs.id;
    if (id) {
      const label = $(`label[for="${id.replace(/"/g, '\\"')}"]`).get(0);
      if (label) {
        const name = clean(textAlternative($, label));
        if (name) return name;
      }
    }
    const wrapping = $(el).closest('label').get(0);
    if (wrapping) {
      const name = clean(textAlternative($, wrapping));
      if (name) return name;
    }
    return clean(el.attribs.title ?? (options.ignorePlaceholder ? '' : (el.attribs.placeholder ?? '')));
  }
  if (el.name === 'img' || el.name === 'area') return clean(el.attribs.alt ?? el.attribs.title ?? '');
  const content = clean(textAlternative($, el));
  if (content) return content;
  return clean(el.attribs.title ?? '');
}
