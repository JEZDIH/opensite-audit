import type { Element } from 'domhandler';
import { defineRule, ev, evidenceList, fail, info, pass, skip, warn } from '../../rule.js';
import type { RuleContext } from '../../rule.js';
import { snippet } from '../../page.js';
import { ABSTRACT_ROLES, ARIA_ATTRIBUTES, ARIA_ROLES, ARIA_VALUES, ID_REFERENCE_ATTRIBUTES } from './aria-data.js';
import { contrastRatio, isLargeText, parseColor, parseInlineStyle } from './contrast.js';
import { accessibleName } from './names.js';

const WCAG = 'https://www.w3.org/WAI/WCAG22/Understanding';

const html = (ctx: RuleContext, el: Element) => snippet(ctx.page.$.html(el));

function elements(ctx: RuleContext, selector: string): Element[] {
  return ctx.page.$(selector).toArray() as Element[];
}

const FOCUSABLE = 'a[href], button, input:not([type="hidden" i]), select, textarea, iframe, [tabindex], [contenteditable=""], [contenteditable="true" i], summary, audio[controls], video[controls]';

export const imageAltRule = defineRule({
  id: 'accessibility/image-alt',
  category: 'accessibility',
  title: 'Images have text alternatives',
  description: 'Screen readers announce the alt text of images. Without it, users hear the file name or nothing at all.',
  severity: 'high',
  recommendation: 'Give every meaningful image a concise alt attribute that conveys its purpose. Use alt="" for purely decorative images.',
  references: [`${WCAG}/non-text-content.html`],
  wcag: '1.1.1',
  run(ctx) {
    const images = elements(ctx, 'img, input[type="image" i], area[href]');
    const svgImages = elements(ctx, 'svg[role="img" i]');
    if (images.length === 0 && svgImages.length === 0) return info('The page has no images.');
    const missing = images.filter((el) => {
      if (el.attribs['aria-hidden'] === 'true' || ['presentation', 'none'].includes(el.attribs.role ?? '')) return false;
      if (el.attribs['aria-label']?.trim() || el.attribs['aria-labelledby']) return false;
      return el.attribs.alt === undefined;
    });
    const svgs = svgImages.filter((el) => !accessibleName(ctx.page.$, el));
    const all = [...missing, ...svgs];
    if (all.length === 0) return pass(`All ${images.length + svgImages.length} image(s) have a text alternative or are hidden from assistive technology.`);
    return fail(`${all.length} image(s) have no text alternative.`, { evidence: evidenceList('Element', all.map((el) => html(ctx, el))) });
  },
});

export const htmlLangRule = defineRule({
  id: 'accessibility/html-lang',
  category: 'accessibility',
  title: 'Page language is declared',
  description: 'Screen readers use the lang attribute to choose pronunciation. Without it, content may be read with the wrong voice.',
  severity: 'medium',
  recommendation: 'Add a valid BCP 47 language tag to the root element, e.g. <html lang="en">.',
  references: [`${WCAG}/language-of-page.html`],
  wcag: '3.1.1',
  run(ctx) {
    const lang = ctx.page.$('html').attr('lang')?.trim();
    if (!lang) return fail('The <html> element has no lang attribute.');
    if (!/^[a-z]{2,3}(-[a-z0-9]{2,8})*$/i.test(lang)) return fail(`The lang value "${lang}" is not a valid language tag.`);
    return pass(`Page language is "${lang}".`);
  },
});

export const documentTitleRule = defineRule({
  id: 'accessibility/document-title',
  category: 'accessibility',
  title: 'Page has a title',
  description: 'The page title is the first thing screen readers announce and is used to identify tabs and history entries.',
  severity: 'medium',
  recommendation: 'Add a descriptive <title> element.',
  references: [`${WCAG}/page-titled.html`],
  wcag: '2.4.2',
  run(ctx) {
    return ctx.page.$('title').first().text().trim() ? pass('The page has a non-empty <title>.') : fail('The page has no title.');
  },
});

const LABELLABLE = 'input:not([type="hidden" i]):not([type="submit" i]):not([type="reset" i]):not([type="button" i]):not([type="image" i]), select, textarea';

export const formLabelsRule = defineRule({
  id: 'accessibility/form-labels',
  category: 'accessibility',
  title: 'Form fields have labels',
  description: 'Without a programmatic label, screen-reader users cannot tell what a field is for. Placeholders disappear when typing and are not a substitute.',
  severity: 'high',
  recommendation: 'Associate a visible <label for="id"> with each field (or wrap the field in a <label>). Use aria-label only when a visible label is impossible.',
  references: [`${WCAG}/labels-or-instructions.html`, `${WCAG}/name-role-value.html`],
  wcag: '1.3.1, 4.1.2',
  run(ctx) {
    const fields = elements(ctx, LABELLABLE).filter((el) => el.attribs['aria-hidden'] !== 'true');
    if (fields.length === 0) return info('The page has no form fields.');
    const unlabeled: string[] = [];
    const placeholderOnly: string[] = [];
    for (const el of fields) {
      const name = accessibleName(ctx.page.$, el, { ignorePlaceholder: true });
      if (name) continue;
      if (el.attribs.placeholder?.trim()) placeholderOnly.push(html(ctx, el));
      else unlabeled.push(html(ctx, el));
    }
    if (unlabeled.length) {
      return fail(`${unlabeled.length} of ${fields.length} form field(s) have no accessible label${placeholderOnly.length ? `; ${placeholderOnly.length} rely only on a placeholder` : ''}.`, {
        evidence: [...evidenceList('Unlabelled', unlabeled), ...evidenceList('Placeholder only', placeholderOnly, 5)],
      });
    }
    if (placeholderOnly.length) {
      return warn(`${placeholderOnly.length} form field(s) are labelled only by a placeholder.`, { evidence: evidenceList('Field', placeholderOnly), severity: 'medium' });
    }
    return pass(`All ${fields.length} form field(s) have an accessible label.`);
  },
});

export const buttonNameRule = defineRule({
  id: 'accessibility/button-name',
  category: 'accessibility',
  title: 'Buttons have accessible names',
  description: 'Icon-only buttons without a text alternative are announced as just "button".',
  severity: 'high',
  recommendation: 'Give each button visible text, or an aria-label describing its action (e.g. aria-label="Close dialog").',
  references: [`${WCAG}/name-role-value.html`],
  wcag: '4.1.2',
  run(ctx) {
    const buttons = elements(ctx, 'button, [role="button" i], input[type="button" i], input[type="submit" i], input[type="reset" i]').filter(
      (el) => el.attribs['aria-hidden'] !== 'true',
    );
    if (buttons.length === 0) return info('The page has no buttons.');
    const unnamed = buttons.filter((el) => !accessibleName(ctx.page.$, el));
    if (unnamed.length === 0) return pass(`All ${buttons.length} button(s) have an accessible name.`);
    return fail(`${unnamed.length} button(s) have no accessible name.`, { evidence: evidenceList('Button', unnamed.map((el) => html(ctx, el))) });
  },
});

export const linkNameRule = defineRule({
  id: 'accessibility/link-name',
  category: 'accessibility',
  title: 'Links have accessible names',
  description: 'Links with no text (e.g. icon links without labels) are announced only as "link", giving no hint of the destination.',
  severity: 'high',
  recommendation: 'Add descriptive link text, an alt attribute on a linked image, or an aria-label.',
  references: [`${WCAG}/link-purpose-in-context.html`],
  wcag: '2.4.4, 4.1.2',
  run(ctx) {
    const links = elements(ctx, 'a[href]').filter((el) => el.attribs['aria-hidden'] !== 'true');
    if (links.length === 0) return info('The page has no links.');
    const unnamed = links.filter((el) => !accessibleName(ctx.page.$, el));
    if (unnamed.length === 0) return pass(`All ${links.length} link(s) have an accessible name.`);
    return fail(`${unnamed.length} link(s) have no accessible name.`, { evidence: evidenceList('Link', unnamed.map((el) => html(ctx, el))) });
  },
});

export const headingOrderRule = defineRule({
  id: 'accessibility/heading-order',
  category: 'accessibility',
  title: 'Headings follow a logical order',
  description: 'Screen-reader users navigate by headings. Skipped levels (e.g. h2 → h4) suggest missing structure.',
  severity: 'low',
  recommendation: 'Nest headings sequentially (h1 → h2 → h3) and style them with CSS rather than picking levels for their size.',
  references: [`${WCAG}/info-and-relationships.html`],
  wcag: '1.3.1',
  run(ctx) {
    const levels = elements(ctx, 'h1, h2, h3, h4, h5, h6, [role="heading" i][aria-level]').map((el) => ({
      level: el.name.match(/^h(\d)$/) ? Number(el.name[1]) : Number(el.attribs['aria-level']),
      text: ctx.page.$(el).text().replace(/\s+/g, ' ').trim().slice(0, 80),
    }));
    if (levels.length === 0) return warn('The page has no headings.', { severity: 'medium' });
    const skips: string[] = [];
    for (let i = 1; i < levels.length; i++) {
      const prev = levels[i - 1]!;
      const cur = levels[i]!;
      if (cur.level > prev.level + 1) skips.push(`h${prev.level} "${prev.text}" → h${cur.level} "${cur.text}"`);
    }
    if (skips.length === 0) return pass(`${levels.length} heading(s) without skipped levels.`);
    return fail(`${skips.length} skipped heading level(s).`, { evidence: evidenceList('Skip', skips) });
  },
});

export const duplicateIdRule = defineRule({
  id: 'accessibility/duplicate-ids',
  category: 'accessibility',
  title: 'Element IDs are unique',
  description: 'Duplicate IDs break label associations and ARIA references, so assistive technology may announce the wrong element.',
  severity: 'low',
  recommendation: 'Make every id attribute unique within the page.',
  references: [`${WCAG}/name-role-value.html`],
  wcag: '4.1.2',
  run(ctx) {
    const counts = new Map<string, number>();
    for (const el of elements(ctx, '[id]')) {
      const id = el.attribs.id!;
      counts.set(id, (counts.get(id) ?? 0) + 1);
    }
    const dups = [...counts.entries()].filter(([, n]) => n > 1);
    if (dups.length === 0) return pass(`${counts.size} unique id(s).`);
    const referenced = new Set(
      elements(ctx, `label[for], ${ID_REFERENCE_ATTRIBUTES.map((a) => `[${a}]`).join(', ')}`).flatMap((el) =>
        [el.attribs.for, ...ID_REFERENCE_ATTRIBUTES.map((a) => el.attribs[a])].filter(Boolean).flatMap((v) => v!.split(/\s+/)),
      ),
    );
    const severe = dups.some(([id]) => referenced.has(id));
    return fail(`${dups.length} id(s) are used more than once${severe ? ', including ids referenced by labels or ARIA' : ''}.`, {
      severity: severe ? 'medium' : 'low',
      evidence: evidenceList('Id', dups.map(([id, n]) => `"${id}" × ${n}`)),
    });
  },
});

export const ariaRolesRule = defineRule({
  id: 'accessibility/aria-roles',
  category: 'accessibility',
  title: 'ARIA roles are valid',
  description: 'Misspelled or abstract roles are ignored by browsers, so the element exposes the wrong semantics.',
  severity: 'medium',
  recommendation: 'Use only concrete WAI-ARIA 1.2 roles, and prefer native HTML elements over roles where possible.',
  references: ['https://www.w3.org/TR/wai-aria-1.2/#role_definitions'],
  wcag: '4.1.2',
  run(ctx) {
    const withRole = elements(ctx, '[role]');
    if (withRole.length === 0) return info('No elements use the role attribute.');
    const invalid = withRole.filter((el) => {
      const first = (el.attribs.role ?? '').trim().toLowerCase().split(/\s+/)[0] ?? '';
      return !first || ABSTRACT_ROLES.has(first) || !ARIA_ROLES.has(first);
    });
    if (invalid.length === 0) return pass(`${withRole.length} role attribute(s) use valid roles.`);
    return fail(`${invalid.length} element(s) use an invalid or abstract role.`, { evidence: evidenceList('Element', invalid.map((el) => html(ctx, el))) });
  },
});

export const ariaAttributesRule = defineRule({
  id: 'accessibility/aria-attributes',
  category: 'accessibility',
  title: 'ARIA attributes are valid',
  description: 'Unknown aria-* attributes or invalid values are ignored, and broken ID references leave elements unlabelled.',
  severity: 'medium',
  recommendation: 'Fix misspelled aria-* attributes, use allowed values (e.g. "true"/"false"), and make sure referenced ids exist.',
  references: ['https://www.w3.org/TR/wai-aria-1.2/#state_prop_def'],
  wcag: '4.1.2',
  run(ctx) {
    const { $ } = ctx.page;
    const problems: string[] = [];
    let checked = 0;
    const ids = new Set(elements(ctx, '[id]').map((el) => el.attribs.id!));
    $('*').each((_, node) => {
      const el = node as Element;
      for (const [name, rawValue] of Object.entries(el.attribs ?? {})) {
        if (!name.startsWith('aria-')) continue;
        checked++;
        const value = rawValue.trim().toLowerCase();
        if (!ARIA_ATTRIBUTES.has(name)) {
          problems.push(`Unknown attribute ${name} on ${html(ctx, el)}`);
          continue;
        }
        const allowed = ARIA_VALUES[name];
        if (allowed && !allowed.includes(value)) problems.push(`${name}="${rawValue}" is not one of ${allowed.join('/')}`);
        if (ID_REFERENCE_ATTRIBUTES.includes(name)) {
          const missing = rawValue.split(/\s+/).filter((id) => id && !ids.has(id));
          if (missing.length) problems.push(`${name} references missing id(s): ${missing.join(', ')}`);
        }
      }
    });
    if (checked === 0) return info('No ARIA attributes are used.');
    if (problems.length === 0) return pass(`${checked} ARIA attribute(s) are valid.`);
    return fail(`${problems.length} ARIA attribute problem(s).`, { evidence: evidenceList('Problem', problems) });
  },
});

export const ariaHiddenFocusRule = defineRule({
  id: 'accessibility/aria-hidden-focus',
  category: 'accessibility',
  title: 'Hidden content is not focusable',
  description: 'Elements inside aria-hidden="true" are removed from the accessibility tree, but keyboard users can still tab to them and land on "nothing".',
  severity: 'medium',
  recommendation: 'Remove focusable elements from aria-hidden regions, add tabindex="-1", or use the inert attribute.',
  references: [`${WCAG}/name-role-value.html`],
  wcag: '4.1.2',
  run(ctx) {
    const { $ } = ctx.page;
    const offenders: string[] = [];
    for (const hidden of elements(ctx, '[aria-hidden="true" i]')) {
      if ('inert' in hidden.attribs) continue;
      const candidates = [hidden, ...($(hidden).find(FOCUSABLE).toArray() as Element[])].filter((el) => $(el).is(FOCUSABLE));
      for (const el of candidates) {
        if (el.attribs.tabindex?.trim() === '-1' || 'disabled' in el.attribs) continue;
        offenders.push(html(ctx, el));
      }
    }
    if (offenders.length === 0) return pass('No focusable elements inside aria-hidden content.');
    return fail(`${offenders.length} focusable element(s) are inside aria-hidden content.`, { evidence: evidenceList('Element', offenders) });
  },
});

export const tabindexRule = defineRule({
  id: 'accessibility/positive-tabindex',
  category: 'accessibility',
  title: 'No positive tabindex',
  description: 'tabindex values above 0 override the natural focus order, making keyboard navigation unpredictable.',
  severity: 'medium',
  recommendation: 'Use tabindex="0" (focusable in document order) or tabindex="-1" (programmatic focus only) and fix order in the DOM instead.',
  references: [`${WCAG}/focus-order.html`],
  wcag: '2.4.3',
  run(ctx) {
    const positive = elements(ctx, '[tabindex]').filter((el) => Number(el.attribs.tabindex) > 0);
    if (positive.length === 0) return pass('No element uses a positive tabindex.');
    return fail(`${positive.length} element(s) use a positive tabindex.`, { evidence: evidenceList('Element', positive.map((el) => html(ctx, el))) });
  },
});

const NATIVE_INTERACTIVE = new Set(['a', 'button', 'input', 'select', 'textarea', 'summary', 'option', 'label', 'details']);

export const keyboardHandlersRule = defineRule({
  id: 'accessibility/keyboard-access',
  category: 'accessibility',
  title: 'Clickable elements are keyboard accessible',
  description: 'Elements like <div onclick> cannot be reached or activated with the keyboard unless they are made focusable and handle key presses.',
  severity: 'high',
  recommendation: 'Use a <button> or <a href> for interactive elements. If you must use another element, add role, tabindex="0" and Enter/Space key handling.',
  references: [`${WCAG}/keyboard.html`],
  wcag: '2.1.1',
  run(ctx) {
    const clickable = elements(ctx, '[onclick], [onmousedown], [onmouseup]').filter((el) => !NATIVE_INTERACTIVE.has(el.name) && el.name !== 'body' && el.name !== 'html');
    if (clickable.length === 0) {
      return info('No inline mouse handlers on non-interactive elements. (Handlers attached with JavaScript are not visible to this static check.)');
    }
    const inaccessible = clickable.filter((el) => el.attribs.tabindex === undefined || Number(el.attribs.tabindex) < 0 || !el.attribs.role);
    if (inaccessible.length === 0) return pass(`${clickable.length} element(s) with inline mouse handlers are focusable and have a role.`);
    return fail(`${inaccessible.length} element(s) with inline mouse handlers are missing tabindex or role.`, {
      evidence: evidenceList('Element', inaccessible.map((el) => html(ctx, el))),
    });
  },
});

export const bypassBlocksRule = defineRule({
  id: 'accessibility/bypass-blocks',
  category: 'accessibility',
  title: 'Skip link or main landmark',
  description: 'Keyboard and screen-reader users need a way to skip repeated navigation and jump to the main content.',
  severity: 'medium',
  recommendation: 'Add a <main> element and a "Skip to main content" link as the first focusable element.',
  references: [`${WCAG}/bypass-blocks.html`],
  wcag: '2.4.1',
  run(ctx) {
    const { $ } = ctx.page;
    const hasMain = $('main, [role="main" i]').length > 0;
    const firstLink = $('a[href^="#"]').first();
    const target = firstLink.attr('href')?.slice(1);
    const hasSkip = Boolean(target && $(`[id="${target.replace(/"/g, '\\"')}"], a[name="${target.replace(/"/g, '\\"')}"]`).length && /skip|main|content/i.test(firstLink.text() + (firstLink.attr('aria-label') ?? '')));
    const evidence = [ev('<main> landmark', hasMain ? 'present' : 'missing'), ev('Skip link', hasSkip ? 'present' : 'missing')];
    if (hasMain && hasSkip) return pass('The page has a main landmark and a skip link.', { evidence });
    if (hasMain || hasSkip) return warn(`The page has a ${hasMain ? 'main landmark' : 'skip link'} but no ${hasMain ? 'skip link' : 'main landmark'}.`, { evidence, severity: 'low' });
    return fail('No main landmark or skip link.', { evidence });
  },
});

export const viewportZoomRule = defineRule({
  id: 'accessibility/zoom',
  category: 'accessibility',
  title: 'Zooming is not disabled',
  description: 'Disabling pinch-zoom prevents low-vision users from enlarging text.',
  severity: 'high',
  recommendation: 'Remove user-scalable=no and any maximum-scale below 2 from the viewport meta tag.',
  references: [`${WCAG}/resize-text.html`],
  wcag: '1.4.4',
  run(ctx) {
    const content = ctx.page.$('meta[name="viewport" i]').attr('content');
    if (!content) return skip('No viewport meta tag (see seo/viewport).');
    const noScale = /user-scalable\s*=\s*(no|0)/i.test(content);
    const max = Number(/maximum-scale\s*=\s*([\d.]+)/i.exec(content)?.[1] ?? NaN);
    if (noScale || (Number.isFinite(max) && max < 2)) return fail('The viewport prevents users from zooming.', { evidence: [ev('Viewport', content)] });
    return pass('Zooming is allowed.', { evidence: [ev('Viewport', content)] });
  },
});

export const iframeTitleRule = defineRule({
  id: 'accessibility/frame-title',
  category: 'accessibility',
  title: 'Frames have titles',
  description: 'Screen readers announce an iframe\'s title so users can decide whether to enter it.',
  severity: 'medium',
  recommendation: 'Add a descriptive title attribute to every <iframe>, e.g. title="Map of our office".',
  references: [`${WCAG}/name-role-value.html`],
  wcag: '4.1.2',
  run(ctx) {
    const frames = elements(ctx, 'iframe, frame').filter((el) => el.attribs['aria-hidden'] !== 'true');
    if (frames.length === 0) return info('The page has no frames.');
    const untitled = frames.filter((el) => !(el.attribs.title?.trim() || el.attribs['aria-label']?.trim()));
    if (untitled.length === 0) return pass(`All ${frames.length} frame(s) have a title.`);
    return fail(`${untitled.length} frame(s) have no title.`, { evidence: evidenceList('Frame', untitled.map((el) => html(ctx, el))) });
  },
});

export const autoplayRule = defineRule({
  id: 'accessibility/media-autoplay',
  category: 'accessibility',
  title: 'No auto-playing audio',
  description: 'Audio that plays automatically interferes with screen readers and can be disorienting.',
  severity: 'medium',
  recommendation: 'Do not autoplay media with sound. If video must autoplay, add the muted attribute and provide pause controls.',
  references: [`${WCAG}/audio-control.html`],
  wcag: '1.4.2',
  run(ctx) {
    const media = elements(ctx, 'audio[autoplay], video[autoplay]');
    if (media.length === 0) return pass('No auto-playing media.');
    const audible = media.filter((el) => !('muted' in el.attribs));
    if (audible.length === 0) return pass(`${media.length} auto-playing video(s) are muted.`);
    return fail(`${audible.length} media element(s) autoplay with sound.`, { evidence: evidenceList('Element', audible.map((el) => html(ctx, el))) });
  },
});

export const colorContrastRule = defineRule({
  id: 'accessibility/color-contrast',
  category: 'accessibility',
  title: 'Text has sufficient color contrast',
  description: 'Low-contrast text is hard to read for people with low vision or in bright light. WCAG AA requires 4.5:1 for normal text and 3:1 for large text.',
  severity: 'high',
  recommendation: 'Darken text or lighten backgrounds until contrast meets 4.5:1 (3:1 for large text). Check with a contrast tool while designing.',
  references: [`${WCAG}/contrast-minimum.html`],
  wcag: '1.4.3',
  run(ctx) {
    const lhAudit = ctx.lighthouse?.audits['color-contrast'];
    if (lhAudit && lhAudit.score !== null) {
      const items = (lhAudit.details?.items ?? []) as { node?: { snippet?: string; explanation?: string } }[];
      const evidence = evidenceList('Element', items.map((i) => `${i.node?.snippet ?? ''} ${i.node?.explanation?.split('\n')[1] ?? ''}`.trim()));
      if (lhAudit.score === 1) return pass('All text meets WCAG AA contrast (rendered check via Lighthouse/axe-core).', { source: 'lighthouse' });
      return fail(`${items.length} element(s) have insufficient contrast (rendered check via Lighthouse/axe-core).`, { evidence, source: 'lighthouse' });
    }
    // Without a browser, only inline style pairs can be evaluated.
    const failures: string[] = [];
    let evaluated = 0;
    for (const el of elements(ctx, '[style*="color" i]')) {
      const style = parseInlineStyle(el.attribs.style ?? '');
      const fg = style.color ? parseColor(style.color) : null;
      const bg = style['background-color'] ? parseColor(style['background-color']) : style.background ? parseColor(style.background) : null;
      if (!fg || !bg || fg[3] < 1 || bg[3] < 1) continue;
      if (!ctx.page.$(el).text().trim()) continue;
      evaluated++;
      const ratio = contrastRatio(fg, bg);
      const required = isLargeText(style) ? 3 : 4.5;
      if (ratio < required) failures.push(`${ratio.toFixed(2)}:1 (needs ${required}:1) ${html(ctx, el)}`);
    }
    if (failures.length) return fail(`${failures.length} inline-styled element(s) have insufficient contrast. A full rendered check requires Lighthouse.`, { evidence: evidenceList('Element', failures), source: 'static' });
    return skip(`A rendered contrast check requires Lighthouse (${ctx.lighthouseUnavailableReason ?? 'not run'}). ${evaluated} inline-styled element(s) were checked statically without issues.`);
  },
});
