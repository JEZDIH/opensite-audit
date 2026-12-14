import { load } from 'cheerio';
import type { CheerioAPI } from 'cheerio';
import { header } from './net/http.js';
import type { HttpResponse } from './net/http.js';

export interface ScriptRef {
  src: string | null;
  absoluteUrl: string | null;
  inHead: boolean;
  async: boolean;
  defer: boolean;
  module: boolean;
  integrity: string | null;
  inlineBytes: number;
}

export interface StylesheetRef {
  href: string;
  absoluteUrl: string | null;
  inHead: boolean;
  media: string | null;
  integrity: string | null;
}

export interface ImageRef {
  src: string | null;
  absoluteUrl: string | null;
  alt: string | null;
  width: string | null;
  height: string | null;
  loading: string | null;
  hasSrcset: boolean;
  inPicture: boolean;
  role: string | null;
  ariaHidden: boolean;
  html: string;
}

export interface LinkRef {
  href: string;
  absoluteUrl: string | null;
  text: string;
  rel: string | null;
  target: string | null;
}

/** A fetched and parsed HTML document plus the resources it references. */
export interface PageSnapshot {
  response: HttpResponse;
  finalUrl: URL;
  isHtml: boolean;
  html: string;
  $: CheerioAPI;
  scripts: ScriptRef[];
  stylesheets: StylesheetRef[];
  images: ImageRef[];
  links: LinkRef[];
}

export function toAbsolute(value: string | undefined | null, base: URL): string | null {
  if (!value) return null;
  const trimmed = value.trim();
  if (!trimmed || /^(data|javascript|mailto|tel|about|blob):/i.test(trimmed) || trimmed.startsWith('#')) return null;
  try {
    return new URL(trimmed, base).href;
  } catch {
    return null;
  }
}

/** Short, single-line snippet of an element's opening tag for evidence. */
export function snippet(html: string, max = 160): string {
  const oneLine = html.replace(/\s+/g, ' ').trim();
  const open = oneLine.match(/^<[^>]*>/)?.[0] ?? oneLine;
  return open.length > max ? `${open.slice(0, max - 1)}…` : open;
}

export function parsePage(response: HttpResponse): PageSnapshot {
  const contentType = header(response, 'content-type') ?? '';
  const isHtml = /html|xml/i.test(contentType) || (!contentType && (response.body?.subarray(0, 512).toString().includes('<') ?? false));
  const charset = /charset=([\w-]+)/i.exec(contentType)?.[1]?.toLowerCase();
  const encoding: BufferEncoding = charset === 'iso-8859-1' || charset === 'latin1' || charset === 'windows-1252' ? 'latin1' : 'utf8';
  const html = isHtml && response.body ? response.body.toString(encoding) : '';
  const $ = load(html);
  const finalUrl = new URL(response.url);
  let base = finalUrl;
  const baseHref = $('base[href]').first().attr('href');
  if (baseHref) {
    try {
      base = new URL(baseHref, finalUrl);
    } catch {
      /* ignore invalid <base> */
    }
  }

  // Only executable scripts: data blocks such as JSON-LD or templates are ignored.
  const scripts: ScriptRef[] = $('script').toArray().flatMap((el) => {
    const node = $(el);
    const src = node.attr('src') ?? null;
    const type = (node.attr('type') ?? '').trim().toLowerCase();
    if (!isExecutableType(type)) return [];
    return [{
      src,
      absoluteUrl: toAbsolute(src, base),
      inHead: node.parents('head').length > 0,
      async: node.attr('async') !== undefined,
      defer: node.attr('defer') !== undefined,
      module: type === 'module',
      integrity: node.attr('integrity') ?? null,
      inlineBytes: src ? 0 : Buffer.byteLength(node.text()),
    }];
  });

  const stylesheets: StylesheetRef[] = $('link[rel~="stylesheet" i][href]').toArray().map((el) => {
    const node = $(el);
    const href = node.attr('href')!;
    return {
      href,
      absoluteUrl: toAbsolute(href, base),
      inHead: node.parents('head').length > 0,
      media: node.attr('media') ?? null,
      integrity: node.attr('integrity') ?? null,
    };
  });

  const images: ImageRef[] = $('img').toArray().map((el) => {
    const node = $(el);
    const src = node.attr('src') ?? null;
    return {
      src,
      absoluteUrl: toAbsolute(src, base),
      alt: node.attr('alt') ?? null,
      width: node.attr('width') ?? null,
      height: node.attr('height') ?? null,
      loading: node.attr('loading') ?? null,
      hasSrcset: node.attr('srcset') !== undefined,
      inPicture: node.parent().is('picture'),
      role: node.attr('role') ?? null,
      ariaHidden: node.attr('aria-hidden') === 'true',
      html: snippet($.html(el)),
    };
  });

  const links: LinkRef[] = $('a[href]').toArray().map((el) => {
    const node = $(el);
    const href = node.attr('href')!;
    return {
      href,
      absoluteUrl: toAbsolute(href, base),
      text: node.text().replace(/\s+/g, ' ').trim(),
      rel: node.attr('rel') ?? null,
      target: node.attr('target') ?? null,
    };
  });

  return { response, finalUrl, isHtml, html, $, scripts, stylesheets, images, links };
}

const JS_TYPES = new Set(['', 'module', 'text/javascript', 'application/javascript', 'application/ecmascript', 'text/ecmascript', 'text/jsx']);

function isExecutableType(type: string): boolean {
  return JS_TYPES.has(type.split(';')[0]!.trim());
}
