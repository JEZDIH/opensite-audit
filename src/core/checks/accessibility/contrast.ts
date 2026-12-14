/** WCAG 2.x contrast computation for CSS colours found in inline styles. */

export type Rgba = [number, number, number, number];

const NAMED: Record<string, string> = {
  black: '#000000', white: '#ffffff', red: '#ff0000', green: '#008000', blue: '#0000ff', yellow: '#ffff00',
  gray: '#808080', grey: '#808080', silver: '#c0c0c0', orange: '#ffa500', purple: '#800080', navy: '#000080',
  teal: '#008080', maroon: '#800000', olive: '#808000', lime: '#00ff00', aqua: '#00ffff', fuchsia: '#ff00ff',
  lightgray: '#d3d3d3', lightgrey: '#d3d3d3', darkgray: '#a9a9a9', darkgrey: '#a9a9a9', whitesmoke: '#f5f5f5',
  gainsboro: '#dcdcdc', dimgray: '#696969', dimgrey: '#696969', transparent: 'rgba(0,0,0,0)',
};

export function parseColor(input: string): Rgba | null {
  let value = input.trim().toLowerCase().replace(/\s*!important$/, '');
  if (NAMED[value]) value = NAMED[value]!;
  const hex = /^#([0-9a-f]{3,8})$/.exec(value)?.[1];
  if (hex) {
    const full = hex.length <= 4 ? [...hex].map((c) => c + c).join('') : hex;
    if (full.length !== 6 && full.length !== 8) return null;
    const n = (i: number) => parseInt(full.slice(i, i + 2), 16);
    return [n(0), n(2), n(4), full.length === 8 ? n(6) / 255 : 1];
  }
  const fn = /^rgba?\(([^)]+)\)$/.exec(value)?.[1];
  if (fn) {
    const parts = fn.split(/[\s,/]+/).filter(Boolean);
    if (parts.length < 3) return null;
    const channel = (p: string) => (p.endsWith('%') ? (parseFloat(p) / 100) * 255 : parseFloat(p));
    const alpha = parts[3] ? (parts[3].endsWith('%') ? parseFloat(parts[3]) / 100 : parseFloat(parts[3])) : 1;
    const rgb = parts.slice(0, 3).map(channel);
    if (rgb.some((c) => Number.isNaN(c)) || Number.isNaN(alpha)) return null;
    return [rgb[0]!, rgb[1]!, rgb[2]!, alpha];
  }
  return null;
}

function luminance([r, g, b]: Rgba): number {
  const lin = (c: number) => {
    const s = c / 255;
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

export function contrastRatio(fg: Rgba, bg: Rgba): number {
  const a = luminance(fg);
  const b = luminance(bg);
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

export function parseInlineStyle(style: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const decl of style.split(';')) {
    const idx = decl.indexOf(':');
    if (idx === -1) continue;
    out[decl.slice(0, idx).trim().toLowerCase()] = decl.slice(idx + 1).trim();
  }
  return out;
}

/** True when text is "large" per WCAG: ≥ 24px, or ≥ 18.66px (14pt) and bold. */
export function isLargeText(style: Record<string, string>): boolean {
  const size = style['font-size'];
  const px = size?.endsWith('px') ? parseFloat(size) : size?.endsWith('pt') ? parseFloat(size) * (4 / 3) : size?.endsWith('rem') || size?.endsWith('em') ? parseFloat(size) * 16 : NaN;
  const weight = style['font-weight'];
  const bold = weight === 'bold' || weight === 'bolder' || Number(weight) >= 700;
  return px >= 24 || (bold && px >= 18.66);
}
