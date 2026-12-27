/**
 * Generates the SHELY catalog illustrations from prisma/seed/catalog-data.ts:
 *   public/images/products/<category>/<prefix>-NN.svg   (one per product)
 *   public/images/categories/<category>.svg              (one per category)
 *
 * Every product has its own packaging silhouette (`art.shape`) and colours, so no two
 * files are alike. Output is deterministic: re-running produces identical files.
 *
 *   npm run assets:products
 */
import { mkdirSync, writeFileSync } from 'fs';
import { join, resolve } from 'path';
import { SEED_BRANDS, SEED_CATEGORIES, SEED_PRODUCTS, type SeedCategory, type SeedProduct } from '../prisma/seed/catalog-data';

const OUT = resolve(__dirname, '..', 'public', 'images');
const PLUM = '#3D2935';
const FONT = "'Helvetica Neue', Helvetica, Arial, sans-serif";

// ------------------------------------------------------------------ colour utils
function rgb(hex: string): [number, number, number] {
  const h = hex.replace('#', '');
  const v = h.length === 3 ? h.split('').map((c) => c + c).join('') : h;
  return [0, 2, 4].map((i) => parseInt(v.slice(i, i + 2), 16)) as [number, number, number];
}
function mix(a: string, b: string, t: number): string {
  const [r1, g1, b1] = rgb(a);
  const [r2, g2, b2] = rgb(b);
  const c = (x: number, y: number) => Math.round(x + (y - x) * t).toString(16).padStart(2, '0');
  return `#${c(r1, r2)}${c(g1, g2)}${c(b1, b2)}`.toUpperCase();
}
const light = (c: string, t: number) => mix(c, '#FFFFFF', t);
const dark = (c: string, t: number) => mix(c, PLUM, t);
function luminance(hex: string): number {
  const [r, g, b] = rgb(hex).map((x) => x / 255);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
const ink = (bg: string) => (luminance(bg) > 0.62 ? PLUM : '#FFFFFF');
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** Deterministic PRNG so shimmer/glitter specks are stable between runs. */
function rng(seed: string) {
  let a = [...seed].reduce((h, ch) => Math.imul(h ^ ch.charCodeAt(0), 16777619), 2166136261) >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ------------------------------------------------------------------ drawing context
type Metal = 'gold' | 'rose' | 'silver' | 'plum' | 'white' | 'nude' | 'blush';
const METALS: Record<Metal, string[]> = {
  gold: ['#B8925A', '#F6E7C8', '#D8B983', '#C29C62', '#A47E48'],
  rose: ['#B97F70', '#F8DCD0', '#E0AE9C', '#C9907F', '#A86F61'],
  silver: ['#A9A4A8', '#FBFAFB', '#D9D5D8', '#BEB8BC', '#9C969A'],
  plum: ['#2A1C25', '#7A5C6C', '#4A3341', '#3D2935', '#261922'],
  white: ['#E9DDE2', '#FFFFFF', '#FBF6F8', '#F1E7EB', '#E2D4DA'],
  nude: ['#CDAE9F', '#F7E8E0', '#E7CFC2', '#D9BBAC', '#C3A293'],
  blush: ['#E3A9BF', '#FFF0F5', '#F6CADA', '#EDB5CA', '#D898B0'],
};

class Ctx {
  private defs: string[] = [];
  private n = 0;
  readonly rand: () => number;

  constructor(private readonly prefix: string) {
    this.rand = rng(prefix);
  }

  private id(kind: string) {
    return `${this.prefix}-${kind}${++this.n}`;
  }

  lin(stops: Array<[number, string, number?]>, x1 = 0, y1 = 0, x2 = 1, y2 = 0): string {
    const id = this.id('l');
    const s = stops.map(([o, c, a]) => `<stop offset="${o}" stop-color="${c}"${a === undefined ? '' : ` stop-opacity="${a}"`}/>`).join('');
    this.defs.push(`<linearGradient id="${id}" x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}">${s}</linearGradient>`);
    return `url(#${id})`;
  }

  rad(stops: Array<[number, string, number?]>, cx = 0.5, cy = 0.5, r = 0.5, fx = cx, fy = cy): string {
    const id = this.id('r');
    const s = stops.map(([o, c, a]) => `<stop offset="${o}" stop-color="${c}"${a === undefined ? '' : ` stop-opacity="${a}"`}/>`).join('');
    this.defs.push(`<radialGradient id="${id}" cx="${cx}" cy="${cy}" r="${r}" fx="${fx}" fy="${fy}">${s}</radialGradient>`);
    return `url(#${id})`;
  }

  clip(shape: string): string {
    const id = this.id('c');
    this.defs.push(`<clipPath id="${id}">${shape}</clipPath>`);
    return `url(#${id})`;
  }

  /** Horizontal cylinder shading of a colour (soft = matte). */
  cyl(color: string, soft = false): string {
    const k = soft ? 0.5 : 1;
    return this.lin([
      [0, dark(color, 0.28 * k)],
      [0.2, light(color, 0.32 * k)],
      [0.45, color],
      [0.78, dark(color, 0.1 * k)],
      [1, dark(color, 0.32 * k)],
    ]);
  }

  metal(kind: Metal, vertical = false): string {
    const m = METALS[kind];
    return this.lin(
      [
        [0, m[0]],
        [0.22, m[1]],
        [0.45, m[2]],
        [0.75, m[3]],
        [1, m[4]],
      ],
      0,
      0,
      vertical ? 0 : 1,
      vertical ? 1 : 0,
    );
  }

  glass(tint = '#FFFFFF'): string {
    return this.lin([
      [0, light(tint, 0.2), 0.55],
      [0.18, '#FFFFFF', 0.85],
      [0.5, light(tint, 0.6), 0.35],
      [0.85, '#FFFFFF', 0.55],
      [1, light(tint, 0.1), 0.6],
    ]);
  }

  /** Flat-lay powder pan: soft dome lighting. */
  pan(color: string): string {
    return this.rad([
      [0, light(color, 0.28)],
      [0.65, color],
      [1, dark(color, 0.16)],
    ], 0.42, 0.38, 0.65);
  }

  defsXml() {
    return this.defs.join('');
  }
}

// ------------------------------------------------------------------ primitives
const attrs = (a: Record<string, string | number | undefined>) =>
  Object.entries(a)
    .filter(([, v]) => v !== undefined)
    .map(([k, v]) => `${k}="${v}"`)
    .join(' ');
const rr = (x: number, y: number, w: number, h: number, r: number, fill: string, extra: Record<string, string | number | undefined> = {}) =>
  `<rect ${attrs({ x, y, width: w, height: h, rx: r, fill, ...extra })}/>`;
const el = (cx: number, cy: number, rx: number, ry: number, fill: string, extra: Record<string, string | number | undefined> = {}) =>
  `<ellipse ${attrs({ cx, cy, rx, ry, fill, ...extra })}/>`;
const circ = (cx: number, cy: number, r: number, fill: string, extra: Record<string, string | number | undefined> = {}) =>
  `<circle ${attrs({ cx, cy, r, fill, ...extra })}/>`;
const path = (d: string, fill: string, extra: Record<string, string | number | undefined> = {}) => `<path ${attrs({ d, fill, ...extra })}/>`;
/** Centered label; shrinks to fit `maxw` (approx. 0.8em per glyph incl. tracking). */
function text(x: number, y: number, s: string, size: number, fill: string, extra: Record<string, string | number | undefined> = {}, maxw = 0) {
  const fs = maxw ? Math.min(size, +(maxw / (s.length * 0.8)).toFixed(1)) : size;
  return `<text ${attrs({ x, y, 'font-family': FONT, 'font-size': fs, 'font-weight': 600, 'letter-spacing': +(fs * 0.18).toFixed(2), 'text-anchor': 'middle', fill, ...extra })}>${esc(s)}</text>`;
}
const rrPath = (x: number, y: number, w: number, h: number, r: number) =>
  `M${x + r} ${y}H${x + w - r}Q${x + w} ${y} ${x + w} ${y + r}V${y + h - r}Q${x + w} ${y + h} ${x + w - r} ${y + h}H${x + r}Q${x} ${y + h} ${x} ${y + h - r}V${y + r}Q${x} ${y} ${x + r} ${y}Z`;
const scaleAbout = (cx: number, cy: number, s: number) => `translate(${cx} ${cy}) scale(${s}) translate(${-cx} ${-cy})`;

/** Soft contact shadow on the (transparent) ground. */
function shadow(c: Ctx, cx: number, cy: number, rx: number, ry = 14) {
  return el(cx, cy, rx, ry, c.rad([[0, PLUM, 0.22], [0.6, PLUM, 0.08], [1, PLUM, 0]]));
}

/** Vertical gloss highlight. */
function gloss(x: number, y: number, w: number, h: number, opacity = 0.55) {
  return rr(x, y, w, h, w / 2, '#FFFFFF', { opacity });
}

function sparkle(x: number, y: number, s: number, fill = '#E8C79A') {
  return path(`M${x} ${y - s}Q${x + s * 0.18} ${y - s * 0.18} ${x + s} ${y}Q${x + s * 0.18} ${y + s * 0.18} ${x} ${y + s}Q${x - s * 0.18} ${y + s * 0.18} ${x - s} ${y}Q${x - s * 0.18} ${y - s * 0.18} ${x} ${y - s}Z`, fill, { opacity: 0.9 });
}

/** Shimmer / glitter specks clipped to a shape. */
function specks(c: Ctx, clipShape: string, box: [number, number, number, number], color: string, finish: SeedProduct['art']['finish']) {
  if (finish !== 'shimmer' && finish !== 'glitter') return '';
  const [x, y, w, h] = box;
  const count = finish === 'glitter' ? 70 : 40;
  const dots: string[] = [];
  for (let i = 0; i < count; i++) {
    const r = finish === 'glitter' ? 0.8 + c.rand() * 2.6 : 0.6 + c.rand() * 1.2;
    const fill = finish === 'glitter' ? [light(color, 0.7), '#FFFFFF', dark(color, 0.15), '#F3E3C3'][i % 4] : '#FFFFFF';
    dots.push(circ(+(x + c.rand() * w).toFixed(1), +(y + c.rand() * h).toFixed(1), +r.toFixed(2), fill, { opacity: (0.45 + c.rand() * 0.5).toFixed(2) }));
  }
  return `<g clip-path="${c.clip(clipShape)}">${dots.join('')}</g>`;
}

// ------------------------------------------------------------------ nail polish
interface BottleSpec {
  d: string;
  cx: number;
  cy: number;
  box: [number, number, number, number];
  inset?: number;
}

function polishBottle(c: Ctx, b: BottleSpec, color: string, finish: SeedProduct['art']['finish']) {
  const inset = b.inset ?? 0.88;
  const t = scaleAbout(b.cx, b.cy, inset);
  const sheer = finish === 'sheer';
  const body = path(b.d, c.glass(color), { stroke: '#FFFFFF', 'stroke-opacity': 0.8, 'stroke-width': 2 });
  const polish = path(b.d, c.cyl(color, finish === 'matte'), { transform: t, opacity: sheer ? 0.82 : 1 });
  const fx = specks(c, `<path d="${b.d}" transform="${t}"/>`, b.box, color, finish);
  const [x, y, , h] = b.box;
  const hi = finish === 'matte' ? '' : gloss(x + 14, y + 16, 9, h * 0.55, 0.6) + gloss(x + 28, y + 22, 4, h * 0.3, 0.45);
  return body + polish + fx + hi;
}

function cap(c: Ctx, x: number, y: number, w: number, h: number, r: number, kind: Metal, ribs = 0) {
  let s = rr(x, y, w, h, r, c.metal(kind));
  for (let i = 1; i <= ribs; i++) {
    const rx = x + (w / (ribs + 1)) * i;
    s += rr(rx - 0.75, y + 4, 1.5, h - 8, 0.75, '#FFFFFF', { opacity: 0.25 });
  }
  return s + rr(x + 4, y + 2, w - 8, 4, 2, '#FFFFFF', { opacity: 0.35 });
}

const neck = (c: Ctx, x: number, y: number, w: number, h: number) => rr(x, y, w, h, 3, c.glass(), { stroke: '#FFFFFF', 'stroke-opacity': 0.7 });

function brandLabel(x: number, y: number, brand: string, label: string, bg: string, size = 11, maxw = 120) {
  return (
    text(x, y, brand.toUpperCase(), size, ink(bg), { opacity: 0.9 }, maxw) +
    text(x, y + size + 5, label, size * 0.62, ink(bg), { opacity: 0.75, 'font-weight': 500 }, maxw)
  );
}

const NAIL: Record<string, (c: Ctx, p: SeedProduct, brand: string) => string> = {
  round(c, p, brand) {
    const d = rrPath(125, 200, 150, 140, 52);
    return (
      shadow(c, 200, 342, 105) +
      neck(c, 182, 186, 36, 20) +
      polishBottle(c, { d, cx: 200, cy: 270, box: [125, 200, 150, 140] }, p.art.color, p.art.finish) +
      cap(c, 170, 76, 60, 114, 10, 'plum', 5) +
      rr(170, 176, 60, 14, 3, c.metal('gold')) +
      brandLabel(200, 270, brand, p.art.label, p.art.color) +
      sparkle(300, 110, 10)
    );
  },
  square(c, p, brand) {
    const d = rrPath(130, 196, 140, 144, 14);
    return (
      shadow(c, 200, 342, 100) +
      neck(c, 180, 182, 40, 18) +
      polishBottle(c, { d, cx: 200, cy: 268, box: [130, 196, 140, 144], inset: 0.9 }, p.art.color, p.art.finish) +
      cap(c, 163, 94, 74, 92, 6, 'white') +
      rr(163, 178, 74, 8, 2, c.metal('nude')) +
      brandLabel(200, 268, brand, p.art.label, p.art.color) +
      sparkle(98, 140, 9)
    );
  },
  drop(c, p, brand) {
    const d = 'M200 182C236 216 286 252 286 292C286 324 248 346 200 346C152 346 114 324 114 292C114 252 164 216 200 182Z';
    return (
      shadow(c, 200, 346, 95) +
      polishBottle(c, { d, cx: 200, cy: 296, box: [114, 182, 172, 164] }, p.art.color, p.art.finish) +
      cap(c, 184, 96, 32, 98, 6, 'rose') +
      circ(200, 88, 16, c.rad([[0, '#FFFFFF'], [0.7, '#F6ECEE'], [1, '#D9C6CC']], 0.35, 0.3, 0.7)) +
      brandLabel(200, 300, brand, p.art.label, p.art.color) +
      sparkle(292, 150, 11) +
      sparkle(112, 196, 6)
    );
  },
  slim(c, p, brand) {
    const d = rrPath(158, 160, 84, 182, 20);
    return (
      shadow(c, 200, 344, 70) +
      polishBottle(c, { d, cx: 200, cy: 251, box: [158, 160, 84, 182] }, p.art.color, p.art.finish) +
      neck(c, 184, 148, 32, 14) +
      cap(c, 170, 58, 60, 94, 9, 'gold', 7) +
      `<g transform="rotate(-90 200 255)">${text(200, 259, brand.toUpperCase(), 13, ink(p.art.color))}</g>` +
      text(200, 330, p.art.label, 7, ink(p.art.color), { opacity: 0.8 }) +
      sparkle(280, 120, 10)
    );
  },
  duo(c, p, brand) {
    const [base, tip] = p.art.colors ?? [p.art.color, '#FFFFFF'];
    const l = rrPath(88, 216, 108, 124, 30);
    const r = rrPath(206, 216, 108, 124, 30);
    return (
      shadow(c, 200, 344, 130) +
      neck(c, 126, 202, 32, 16) +
      neck(c, 244, 202, 32, 16) +
      polishBottle(c, { d: l, cx: 142, cy: 278, box: [88, 216, 108, 124] }, base, 'sheer') +
      polishBottle(c, { d: r, cx: 260, cy: 278, box: [206, 216, 108, 124] }, tip, 'cream') +
      cap(c, 118, 112, 48, 94, 8, 'blush') +
      cap(c, 236, 112, 48, 94, 8, 'white') +
      text(142, 276, 'BASE', 10, PLUM) +
      text(260, 276, 'TIP', 10, PLUM) +
      text(200, 372, `${brand.toUpperCase()} · ${p.art.label}`, 9, PLUM, { opacity: 0.7 })
    );
  },
  hex(c, p, brand) {
    const d = 'M160 200H240L280 270L240 340H160L120 270Z';
    return (
      shadow(c, 200, 342, 100) +
      neck(c, 182, 186, 36, 16) +
      polishBottle(c, { d, cx: 200, cy: 270, box: [120, 200, 160, 140], inset: 0.86 }, p.art.color, p.art.finish) +
      path('M176 92H224L232 188H168Z', c.metal('gold')) +
      path('M188 92H200L198 188H184Z', '#FFFFFF', { opacity: 0.3 }) +
      brandLabel(200, 270, brand, p.art.label, p.art.color) +
      sparkle(296, 120, 12) +
      sparkle(108, 160, 7)
    );
  },
  cube(c, p, brand) {
    const d = rrPath(122, 190, 156, 150, 8);
    return (
      shadow(c, 200, 342, 110) +
      polishBottle(c, { d, cx: 200, cy: 265, box: [122, 190, 156, 150], inset: 0.9 }, p.art.color, p.art.finish) +
      path('M122 198L134 190H266L278 198Z', '#FFFFFF', { opacity: 0.5 }) +
      neck(c, 182, 176, 36, 16) +
      cap(c, 168, 112, 64, 66, 6, 'rose') +
      rr(132, 238, 136, 54, 6, '#FFFFFF', { opacity: 0.9 }) +
      text(200, 262, brand.toUpperCase(), 11, PLUM) +
      text(200, 280, p.art.label, 8, PLUM, { opacity: 0.7, 'font-weight': 500 }) +
      sparkle(300, 150, 9)
    );
  },
  ball(c, p, brand) {
    return (
      shadow(c, 200, 348, 80) +
      neck(c, 184, 188, 32, 16) +
      polishBottle(c, { d: 'M126 274A74 74 0 1 0 274 274A74 74 0 1 0 126 274Z', cx: 200, cy: 274, box: [126, 200, 148, 148] }, p.art.color, p.art.finish) +
      cap(c, 176, 108, 48, 86, 24, 'white') +
      brandLabel(200, 278, brand, p.art.label, p.art.color) +
      sparkle(292, 128, 11) +
      sparkle(116, 214, 6)
    );
  },
  flask(c, p, brand) {
    const d = 'M156 200H244Q252 200 254 208L282 328Q284 340 272 340H128Q116 340 118 328L146 208Q148 200 156 200Z';
    return (
      shadow(c, 200, 342, 100) +
      neck(c, 182, 186, 36, 16) +
      polishBottle(c, { d, cx: 200, cy: 270, box: [116, 200, 168, 140] }, p.art.color, p.art.finish) +
      cap(c, 178, 86, 44, 104, 6, 'white', 4) +
      brandLabel(200, 282, brand, p.art.label, p.art.color) +
      sparkle(108, 150, 9)
    );
  },
  trio(c, p, brand) {
    const [a, b, d] = p.art.colors ?? [p.art.color, p.art.color, p.art.color];
    const bottle = (x: number, y: number, h: number, color: string, metal: Metal) =>
      neck(c, x + 22, y - 12, 26, 14) +
      polishBottle(c, { d: rrPath(x, y, 70, h, 20), cx: x + 35, cy: y + h / 2, box: [x, y, 70, h] }, color, 'cream') +
      cap(c, x + 17, y - 74, 36, 64, 6, metal);
    return (
      shadow(c, 200, 350, 150, 16) +
      rr(70, 300, 260, 50, 12, c.metal('blush', true)) +
      rr(70, 300, 260, 8, 4, '#FFFFFF', { opacity: 0.5 }) +
      bottle(84, 232, 86, a, 'gold') +
      bottle(165, 214, 104, b, 'gold') +
      bottle(246, 232, 86, d, 'gold') +
      text(200, 330, `${brand.toUpperCase()} · ${p.art.label}`, 11, PLUM) +
      sparkle(330, 170, 10)
    );
  },
};

// ------------------------------------------------------------------ lipstick
function bulletPath(x: number, w: number, base: number, top: number, slant: number) {
  return `M${x} ${base}L${x} ${top + 12}Q${x} ${top} ${x + 12} ${top + 1}L${x + w} ${top + slant}L${x + w} ${base}Z`;
}

function bullet(c: Ctx, x: number, w: number, base: number, top: number, slant: number, color: string, finish: SeedProduct['art']['finish']) {
  return (
    path(bulletPath(x, w, base, top, slant), c.cyl(color, finish === 'matte')) +
    path(`M${x + 12} ${top + 1}L${x + w} ${top + slant}L${x + w} ${top + slant + 6}L${x + 4} ${top + 10}Z`, '#FFFFFF', { opacity: finish === 'matte' ? 0.18 : 0.35 }) +
    (finish === 'matte' ? '' : gloss(x + 6, top + 18, 4, base - top - 26, 0.45))
  );
}

const LIP: Record<string, (c: Ctx, p: SeedProduct, brand: string) => string> = {
  bullet(c, p, brand) {
    return (
      shadow(c, 220, 344, 120) +
      rr(254, 196, 72, 146, 8, c.metal('gold')) +
      rr(254, 196, 72, 10, 4, '#FFFFFF', { opacity: 0.35 }) +
      bullet(c, 168, 64, 182, 82, 22, p.art.color, p.art.finish) +
      rr(162, 172, 76, 54, 4, c.metal('gold')) +
      rr(156, 222, 88, 120, 6, c.metal('gold')) +
      rr(156, 262, 88, 2, 1, '#FFFFFF', { opacity: 0.5 }) +
      text(200, 300, brand.toUpperCase(), 10, PLUM, {}, 76) +
      text(290, 274, p.art.label, 7, PLUM, { opacity: 0.75 }, 62) +
      sparkle(120, 120, 11)
    );
  },
  square(c, p, brand) {
    return (
      shadow(c, 190, 344, 120) +
      rr(92, 210, 74, 132, 2, c.metal('nude')) +
      rr(92, 300, 74, 10, 0, c.metal('plum')) +
      path(`M218 182L218 92L274 112L274 182Z`, c.cyl(p.art.color, true)) +
      path('M218 92L274 112L274 118L218 99Z', '#FFFFFF', { opacity: 0.2 }) +
      rr(210, 172, 72, 50, 2, c.metal('gold')) +
      rr(204, 218, 84, 124, 2, c.metal('nude')) +
      rr(204, 300, 84, 10, 0, c.metal('plum')) +
      text(246, 266, brand.toUpperCase(), 9, PLUM) +
      text(129, 266, p.art.label, 7, PLUM, { opacity: 0.8 }) +
      sparkle(312, 140, 10)
    );
  },
  liquid(c, p, brand) {
    const wand = `<g transform="rotate(18 290 230)">${rr(286, 130, 8, 170, 4, c.metal('silver'))}${path('M282 130Q290 92 298 130Z', c.cyl(p.art.color, true))}${rr(274, 286, 32, 70, 8, c.metal('rose'))}</g>`;
    return (
      shadow(c, 220, 346, 125) +
      path(rrPath(160, 186, 76, 156, 12), c.glass(p.art.color), { stroke: '#FFFFFF', 'stroke-width': 2, 'stroke-opacity': 0.8 }) +
      path(rrPath(166, 196, 64, 140, 8), c.cyl(p.art.color, true)) +
      rr(186, 196, 24, 140, 6, dark(p.art.color, 0.15), { opacity: 0.5 }) +
      gloss(170, 204, 6, 110, 0.5) +
      rr(176, 172, 44, 18, 3, c.metal('rose')) +
      rr(168, 172, 60, 4, 2, '#FFFFFF', { opacity: 0.4 }) +
      `<g transform="rotate(-90 198 262)">${text(198, 266, brand.toUpperCase(), 11, '#FFFFFF')}</g>` +
      wand +
      text(198, 376, p.art.label, 9, PLUM, { opacity: 0.7 })
    );
  },
  gloss(c, p, brand) {
    const d = 'M172 150H228L236 328Q236 342 222 342H178Q164 342 164 328Z';
    const inner = scaleAbout(200, 250, 0.9);
    return (
      shadow(c, 200, 346, 80) +
      path(d, c.glass(p.art.color), { stroke: '#FFFFFF', 'stroke-width': 2, 'stroke-opacity': 0.85 }) +
      path(d, c.cyl(p.art.color), { transform: inner, opacity: 0.85 }) +
      specks(c, `<path d="${d}" transform="${inner}"/>`, [164, 150, 72, 192], p.art.color, 'shimmer') +
      gloss(176, 168, 7, 150, 0.7) +
      cap(c, 176, 70, 48, 84, 10, 'white', 6) +
      text(203, 250, brand.toUpperCase(), 10, ink(p.art.color)) +
      text(203, 266, p.art.label, 7, ink(p.art.color), { opacity: 0.8 }) +
      sparkle(270, 108, 11) +
      sparkle(130, 196, 7)
    );
  },
  balm(c, p, brand) {
    return (
      shadow(c, 205, 344, 115) +
      rr(240, 246, 66, 96, 30, c.metal('white')) +
      rr(240, 300, 66, 10, 0, p.art.color, { opacity: 0.9 }) +
      path('M168 168Q168 122 200 122Q232 122 232 168Z', c.cyl(p.art.color)) +
      gloss(178, 134, 5, 30, 0.5) +
      rr(160, 164, 80, 178, 32, c.metal('white')) +
      rr(160, 284, 80, 14, 0, p.art.color, { opacity: 0.9 }) +
      text(200, 230, brand.toUpperCase(), 10, PLUM, {}, 70) +
      text(200, 250, p.art.label, 12, dark(p.art.color, 0.3), {}, 70) +
      sparkle(116, 150, 10)
    );
  },
  crayon(c, p, brand) {
    const body = dark(p.art.color, 0.08);
    return (
      shadow(c, 200, 346, 120) +
      `<g transform="rotate(-28 200 220)">` +
      rr(184, 140, 32, 210, 6, c.cyl(body, true)) +
      rr(184, 300, 32, 50, 6, c.metal('rose')) +
      path('M184 140L194 92Q200 80 206 92L216 140Z', c.cyl(p.art.color, true)) +
      path('M190 112L210 112L216 140L184 140Z', c.metal('nude')) +
      `<g transform="rotate(-90 200 220)">${text(200, 224, brand.toUpperCase(), 10, ink(body))}</g>` +
      '</g>' +
      path('M240 300Q280 290 316 306', 'none', { stroke: p.art.color, 'stroke-width': 10, 'stroke-linecap': 'round', opacity: 0.85 }) +
      text(278, 340, p.art.label, 8, PLUM, { opacity: 0.7 }) +
      sparkle(300, 110, 10)
    );
  },
  oil(c, p, brand) {
    // Chunky lip-oil bottle: pill-topped cap as wide as the glass, wand visible inside.
    const d = rrPath(158, 196, 84, 148, 20);
    return (
      shadow(c, 200, 346, 80) +
      path(d, c.glass(p.art.color), { stroke: '#FFFFFF', 'stroke-width': 2, 'stroke-opacity': 0.85 }) +
      path(rrPath(164, 214, 72, 124, 16), c.cyl(p.art.color), { opacity: 0.78 }) +
      rr(197, 196, 6, 118, 3, light(p.art.color, 0.5), { opacity: 0.8 }) +
      path('M192 312Q200 336 208 312Z', dark(p.art.color, 0.1), { opacity: 0.9 }) +
      gloss(166, 210, 8, 110, 0.6) +
      path('M158 196V150Q158 108 200 108Q242 108 242 150V196Z', c.metal('rose')) +
      path('M170 150Q172 122 196 118', 'none', { stroke: '#FFFFFF', 'stroke-width': 5, 'stroke-linecap': 'round', opacity: 0.5 }) +
      rr(158, 186, 84, 10, 2, c.metal('gold')) +
      `<g transform="rotate(-90 200 262)">${text(200, 266, brand.toUpperCase(), 11, ink(p.art.color), {}, 110)}</g>` +
      text(200, 166, p.art.label, 8, '#FFFFFF', { opacity: 0.9 }, 70) +
      path('M276 300Q284 314 276 322Q268 314 276 300Z', p.art.color, { opacity: 0.85 }) +
      path('M292 324Q297 333 292 338Q287 333 292 324Z', p.art.color, { opacity: 0.6 }) +
      sparkle(116, 150, 11)
    );
  },
  slant(c, p, brand) {
    const facets = [0, 1, 2, 3].map((i) => rr(164 + i * 18, 228, 2, 112, 1, '#FFFFFF', { opacity: 0.28 })).join('');
    return (
      shadow(c, 190, 346, 128) +
      rr(86, 214, 64, 128, 4, c.metal('rose')) +
      rr(86, 214, 64, 8, 2, '#FFFFFF', { opacity: 0.35 }) +
      bullet(c, 172, 60, 186, 70, 40, p.art.color, p.art.finish) +
      rr(166, 178, 72, 54, 3, c.metal('rose')) +
      rr(158, 226, 88, 116, 4, c.metal('rose')) +
      facets +
      path('M202 292C190 280 182 284 182 292C182 302 202 312 202 312C202 312 222 302 222 292C222 284 214 280 202 292Z', '#FFFFFF', { opacity: 0.85 }) +
      text(202, 270, brand.toUpperCase(), 9, PLUM, {}, 80) +
      text(118, 290, p.art.label, 7, PLUM, { opacity: 0.8 }, 56) +
      sparkle(300, 110, 12) +
      sparkle(280, 170, 6)
    );
  },
  slim(c, p, brand) {
    return (
      shadow(c, 200, 346, 100) +
      rr(236, 180, 40, 162, 4, c.metal('plum')) +
      rr(236, 180, 40, 6, 2, '#FFFFFF', { opacity: 0.25 }) +
      bullet(c, 168, 34, 154, 70, 16, p.art.color, p.art.finish) +
      rr(164, 146, 42, 40, 2, c.metal('gold')) +
      rr(160, 182, 50, 160, 4, c.metal('plum')) +
      `<g transform="rotate(-90 185 262)">${text(185, 266, brand.toUpperCase(), 11, '#FFFFFF')}</g>` +
      `<g transform="rotate(-90 256 262)">${text(256, 265, p.art.label, 8, '#F6E7C8')}</g>` +
      sparkle(122, 130, 10)
    );
  },
  duo(c, p, brand) {
    const liner = `<g transform="rotate(32 270 230)">${rr(262, 120, 16, 200, 3, c.cyl(dark(p.art.color, 0.1), true))}${path('M262 120L270 92L278 120Z', c.metal('nude'))}${path('M267 102L270 92L273 102Z', p.art.color)}${rr(262, 300, 16, 20, 2, c.metal('gold'))}</g>`;
    return (
      shadow(c, 200, 346, 135) +
      liner +
      bullet(c, 130, 50, 196, 108, 18, p.art.color, p.art.finish) +
      rr(126, 188, 58, 42, 3, c.metal('gold')) +
      rr(120, 226, 70, 116, 5, c.cyl('#F3DCD3')) +
      rr(120, 300, 70, 8, 0, p.art.color) +
      text(155, 270, brand.toUpperCase(), 8, PLUM, {}, 62) +
      text(155, 284, p.art.label, 7, PLUM, { opacity: 0.75 }, 62) +
      sparkle(90, 140, 10)
    );
  },
};

// ------------------------------------------------------------------ face powder
/** Embossed rose motif for pressed pans. */
function rose(cx: number, cy: number, r: number, color: string) {
  const petals: string[] = [];
  for (let i = 0; i < 6; i++) {
    petals.push(el(cx, cy - r * 0.45, r * 0.38, r * 0.62, 'none', { stroke: dark(color, 0.22), 'stroke-width': 1.6, opacity: 0.45, transform: `rotate(${i * 60} ${cx} ${cy})` }));
  }
  return petals.join('') + circ(cx, cy, r * 0.32, 'none', { stroke: dark(color, 0.22), 'stroke-width': 1.6, opacity: 0.5 }) + circ(cx, cy, r * 0.14, dark(color, 0.12), { opacity: 0.35 });
}

const POWDER: Record<string, (c: Ctx, p: SeedProduct, brand: string) => string> = {
  compact(c, p, brand) {
    return (
      shadow(c, 200, 330, 130, 18) +
      el(200, 176, 116, 104, c.metal('gold', true)) +
      el(200, 176, 100, 89, c.lin([[0, '#FFFFFF'], [0.45, '#E8E1E6'], [1, '#C9C1C7']], 0, 0, 1, 1)) +
      path('M130 140Q170 100 230 104', 'none', { stroke: '#FFFFFF', 'stroke-width': 10, 'stroke-linecap': 'round', opacity: 0.7 }) +
      rr(176, 268, 48, 16, 4, c.metal('gold')) +
      el(200, 300, 120, 34, c.metal('gold')) +
      rr(80, 290, 240, 22, 0, c.metal('gold')) +
      el(200, 290, 120, 34, c.metal('gold', true)) +
      el(200, 290, 98, 26, c.pan(p.art.color)) +
      el(200, 290, 98, 26, 'none', { stroke: dark(p.art.color, 0.2), 'stroke-width': 2, opacity: 0.4 }) +
      text(200, 182, brand.toUpperCase(), 13, PLUM, { opacity: 0.55 }) +
      text(200, 200, p.art.label, 8, PLUM, { opacity: 0.45 }) +
      sparkle(330, 100, 11)
    );
  },
  loose(c, p, brand) {
    return (
      shadow(c, 190, 344, 125) +
      `<g transform="rotate(-14 300 200)">${el(300, 200, 66, 20, c.metal('blush', true))}${rr(234, 186, 132, 16, 0, c.metal('blush'))}${el(300, 186, 66, 20, c.metal('blush'))}${text(300, 191, brand.toUpperCase(), 9, PLUM)}</g>` +
      path('M100 236V318Q100 342 190 342Q280 342 280 318V236Z', c.glass('#F3E6EA'), { stroke: '#FFFFFF', 'stroke-width': 2 }) +
      path('M106 262V316Q106 336 190 336Q274 336 274 316V262Z', c.cyl(p.art.color, true)) +
      el(190, 236, 90, 24, c.metal('white', true)) +
      el(190, 236, 76, 18, light(p.art.color, 0.1)) +
      [...Array(14)].map((_, i) => circ(140 + (i % 7) * 16, 232 + Math.floor(i / 7) * 9, 2, dark(p.art.color, 0.3), { opacity: 0.5 })).join('') +
      el(190, 214, 52, 16, c.rad([[0, '#FFFFFF'], [1, '#F1E3E8']])) +
      rr(176, 200, 28, 12, 6, '#E88BB5') +
      text(190, 300, p.art.label, 11, PLUM, { opacity: 0.8 }) +
      sparkle(92, 150, 10)
    );
  },
  blush(c, p, brand) {
    return (
      circ(126, 214, 82, PLUM, { opacity: 0.08, transform: 'translate(4 8)' }) +
      circ(278, 214, 82, PLUM, { opacity: 0.08, transform: 'translate(4 8)' }) +
      rr(192, 204, 20, 20, 3, c.metal('rose')) +
      circ(126, 214, 82, c.metal('rose', true)) +
      circ(126, 214, 70, c.lin([[0, '#FFFFFF'], [0.5, '#EDE6EA'], [1, '#CFC6CC']], 0, 0, 1, 1)) +
      path('M84 190Q100 160 132 152', 'none', { stroke: '#FFFFFF', 'stroke-width': 8, 'stroke-linecap': 'round', opacity: 0.8 }) +
      circ(278, 214, 82, c.metal('rose', true)) +
      circ(278, 214, 68, c.pan(p.art.color)) +
      rose(278, 214, 40, p.art.color) +
      text(126, 318, brand.toUpperCase(), 12, PLUM) +
      text(278, 318, p.art.label, 10, PLUM, { opacity: 0.8 }) +
      sparkle(200, 120, 10)
    );
  },
  palette(c, p, brand) {
    const [a, b, d, e] = p.art.colors ?? [p.art.color, p.art.color, p.art.color, p.art.color];
    const pan = (cx: number, cy: number, color: string, shimmer: boolean) =>
      circ(cx, cy, 44, c.metal('gold', true)) +
      circ(cx, cy, 39, c.pan(color)) +
      (shimmer ? specks(c, `<circle cx="${cx}" cy="${cy}" r="39"/>`, [cx - 39, cy - 39, 78, 78], color, 'shimmer') : '');
    return (
      rr(64, 108, 272, 212, 22, PLUM, { opacity: 0.08, transform: 'translate(4 10)' }) +
      rr(64, 108, 272, 212, 22, c.metal('nude', true)) +
      rr(72, 116, 256, 196, 18, c.lin([[0, '#FBEFF3'], [1, '#F3D9E2']], 0, 0, 0, 1)) +
      pan(140, 170, a, false) +
      pan(260, 170, b, false) +
      pan(140, 262, d, true) +
      pan(260, 262, e, true) +
      text(200, 220, brand.toUpperCase(), 8, PLUM, { opacity: 0.7 }) +
      text(200, 346, p.art.label, 11, PLUM, { opacity: 0.8 }) +
      sparkle(338, 96, 11)
    );
  },
  baked(c, p, brand) {
    const [a, b, d] = p.art.colors ?? [p.art.color, p.art.color, p.art.color];
    const dome = 'M110 262Q110 168 200 168Q290 168 290 262Z';
    const swirls = [0, 1, 2, 3, 4]
      .map((i) => path(`M${96 + i * 8} ${270 - i * 22}Q${160} ${200 - i * 18} ${200} ${240 - i * 20}T${300} ${222 - i * 18}`, 'none', { stroke: [b, d, b, d, b][i], 'stroke-width': 12 - i, opacity: 0.75 }))
      .join('');
    return (
      shadow(c, 200, 330, 130, 18) +
      el(200, 296, 118, 32, c.metal('gold')) +
      rr(82, 262, 236, 34, 0, c.metal('gold')) +
      el(200, 262, 118, 32, c.metal('gold', true)) +
      el(200, 262, 104, 26, dark(a, 0.15)) +
      path(dome, c.rad([[0, light(a, 0.5)], [0.6, a], [1, dark(a, 0.18)]], 0.4, 0.3, 0.7)) +
      `<g clip-path="${c.clip(`<path d="${dome}"/>`)}">${swirls}</g>` +
      specks(c, `<path d="${dome}"/>`, [110, 168, 180, 94], a, 'shimmer') +
      path('M134 230Q140 190 180 180', 'none', { stroke: '#FFFFFF', 'stroke-width': 8, 'stroke-linecap': 'round', opacity: 0.55 }) +
      text(200, 360, `${brand.toUpperCase()} · ${p.art.label}`, 10, PLUM, { opacity: 0.75 }) +
      sparkle(316, 150, 13) +
      sparkle(86, 190, 7)
    );
  },
  square(c, p, brand) {
    return (
      `<g transform="rotate(-10 150 150)">${rr(70, 70, 170, 170, 22, PLUM, { opacity: 0.07, transform: 'translate(4 8)' })}${rr(70, 70, 170, 170, 22, c.metal('silver', true))}${rr(84, 84, 142, 142, 14, c.lin([[0, '#FFFFFF'], [0.55, '#E9E3E7'], [1, '#C8C0C5']], 0, 0, 1, 1))}${path('M100 120Q112 98 140 94', 'none', { stroke: '#FFFFFF', 'stroke-width': 8, 'stroke-linecap': 'round', opacity: 0.8 })}</g>` +
      rr(126, 136, 196, 196, 26, PLUM, { opacity: 0.1, transform: 'translate(4 10)' }) +
      rr(126, 136, 196, 196, 26, c.metal('white', true)) +
      rr(144, 154, 160, 160, 16, c.pan(p.art.color)) +
      rr(144, 154, 160, 160, 16, 'none', { stroke: dark(p.art.color, 0.2), 'stroke-width': 2, opacity: 0.35 }) +
      text(224, 230, brand.toUpperCase(), 14, PLUM, { opacity: 0.35 }) +
      circ(282, 290, 20, '#E88BB5') +
      text(282, 294, p.art.label.replace('SPF ', ''), 11, '#FFFFFF') +
      text(282, 278, 'SPF', 6, '#FFFFFF') +
      sparkle(330, 110, 10)
    );
  },
  duo(c, p, brand) {
    const [a, b] = p.art.colors ?? [p.art.color, p.art.color];
    return (
      rr(70, 126, 260, 150, 24, PLUM, { opacity: 0.08, transform: 'translate(4 10)' }) +
      rr(70, 126, 260, 150, 24, c.metal('nude', true)) +
      rr(84, 140, 112, 122, 14, c.pan(a)) +
      rr(204, 140, 112, 122, 14, c.pan(b)) +
      path('M100 230Q130 200 170 214', 'none', { stroke: dark(a, 0.2), 'stroke-width': 2, opacity: 0.35 }) +
      path('M220 230Q250 200 290 214', 'none', { stroke: dark(b, 0.2), 'stroke-width': 2, opacity: 0.35 }) +
      `<g transform="rotate(-14 200 320)">${rr(80, 314, 170, 12, 6, c.metal('plum'))}${rr(236, 310, 26, 20, 3, c.metal('gold'))}${path('M262 306Q310 296 326 320Q310 344 262 334Z', c.lin([[0, '#E9D2C3'], [1, '#C79D84']]))}</g>` +
      text(140, 120, 'BRONZE', 9, PLUM, { opacity: 0.7 }) +
      text(260, 120, 'CONTOUR', 9, PLUM, { opacity: 0.7 }) +
      text(200, 374, `${brand.toUpperCase()} · ${p.art.label}`, 10, PLUM, { opacity: 0.75 }) +
      sparkle(338, 100, 10)
    );
  },
  jar(c, p, brand) {
    const kabuki = `<g transform="rotate(16 312 250)">${rr(296, 250, 32, 92, 10, c.metal('rose'))}${path('M290 254Q290 196 312 190Q334 196 334 254Z', c.lin([[0, '#F7E8EE'], [1, '#E2BFCB']], 0, 0, 0, 1))}</g>`;
    return (
      shadow(c, 200, 346, 130) +
      kabuki +
      path(rrPath(124, 200, 136, 142, 14), c.glass('#F3E6EA'), { stroke: '#FFFFFF', 'stroke-width': 2 }) +
      path(rrPath(132, 236, 120, 98, 8), c.cyl(p.art.color, true)) +
      path('M132 244Q160 232 192 244T252 242V250H132Z', light(p.art.color, 0.2), { opacity: 0.8 }) +
      gloss(138, 214, 8, 100, 0.55) +
      rr(126, 156, 132, 48, 12, c.metal('rose')) +
      path('M146 156Q192 120 238 156Z', c.metal('rose', true)) +
      rr(140, 270, 104, 40, 6, '#FFFFFF', { opacity: 0.85 }) +
      text(192, 288, brand.toUpperCase(), 9, PLUM, {}, 94) +
      text(192, 302, p.art.label, 7, PLUM, { opacity: 0.7 }, 94) +
      sparkle(92, 130, 10)
    );
  },
  cushion(c, p, brand) {
    const sponge = 'M268 252C300 236 336 256 334 290C332 322 296 334 270 318C248 304 244 266 268 252Z';
    return (
      circ(176, 214, 112, PLUM, { opacity: 0.08, transform: 'translate(4 10)' }) +
      circ(176, 214, 112, c.metal('blush', true)) +
      circ(176, 214, 100, c.metal('white', true)) +
      circ(176, 214, 84, c.pan(p.art.color)) +
      circ(176, 214, 84, 'none', { stroke: dark(p.art.color, 0.2), 'stroke-width': 2, opacity: 0.3 }) +
      text(176, 212, brand.toUpperCase(), 12, PLUM, { opacity: 0.35 }) +
      text(176, 228, p.art.label, 8, PLUM, { opacity: 0.35 }) +
      path(sponge, PLUM, { opacity: 0.08, transform: 'translate(4 8)' }) +
      path(sponge, c.rad([[0, '#FFF4F7'], [0.7, '#F6D3DE'], [1, '#E7B3C4']], 0.4, 0.35, 0.7)) +
      path('M270 266Q284 252 300 254', 'none', { stroke: '#FFFFFF', 'stroke-width': 5, 'stroke-linecap': 'round', opacity: 0.8 }) +
      sparkle(318, 110, 11)
    );
  },
  heart(c, p, brand) {
    const [a, b, d] = p.art.colors ?? [p.art.color, p.art.color, p.art.color];
    const heart = 'M200 336C96 270 66 212 104 168C138 130 184 140 200 172C216 140 262 130 296 168C334 212 304 270 200 336Z';
    const pan = (cx: number, cy: number, r: number, color: string) =>
      circ(cx, cy, r + 5, c.metal('rose', true)) + circ(cx, cy, r, c.pan(color)) + specks(c, `<circle cx="${cx}" cy="${cy}" r="${r}"/>`, [cx - r, cy - r, r * 2, r * 2], color, 'shimmer');
    return (
      path(heart, PLUM, { opacity: 0.08, transform: 'translate(4 10)' }) +
      path(heart, c.metal('blush', true)) +
      path(heart, c.lin([[0, '#FFF5F8'], [1, '#F7D7E2']], 0, 0, 0, 1), { transform: scaleAbout(200, 236, 0.9) }) +
      pan(150, 196, 30, a) +
      pan(250, 196, 30, b) +
      pan(200, 262, 34, d) +
      text(200, 376, `${brand.toUpperCase()} · ${p.art.label}`, 10, PLUM, { opacity: 0.75 }) +
      sparkle(330, 120, 12) +
      sparkle(76, 128, 8)
    );
  },
};

// ------------------------------------------------------------------ skincare
const CREAM: Record<string, (c: Ctx, p: SeedProduct, brand: string) => string> = {
  jar(c, p, brand) {
    return (
      shadow(c, 200, 344, 130) +
      path(rrPath(112, 222, 176, 120, 20), c.cyl(p.art.color)) +
      gloss(124, 236, 10, 88, 0.6) +
      rr(108, 184, 184, 44, 8, c.metal('gold')) +
      [...Array(11)].map((_, i) => rr(116 + i * 16, 190, 2, 32, 1, '#FFFFFF', { opacity: 0.22 })).join('') +
      rr(140, 252, 120, 64, 8, '#FFFFFF', { opacity: 0.9 }) +
      text(200, 276, brand.toUpperCase(), 10, PLUM, {}, 112) +
      text(200, 292, p.art.label, 8, dark(p.art.color, 0.55), {}, 112) +
      text(200, 306, '50 ML', 6, PLUM, { opacity: 0.6 }) +
      path('M300 150C312 132 336 136 336 156C336 176 300 190 300 190C300 190 264 176 264 156C264 136 288 132 300 150Z', '#E88BB5', { opacity: 0.85, transform: 'scale(0.6) translate(200 80)' }) +
      sparkle(96, 150, 10)
    );
  },
  dropper(c, p, brand) {
    const d = rrPath(146, 196, 108, 146, 20);
    return (
      shadow(c, 200, 344, 90) +
      path(d, c.glass(p.art.color), { stroke: '#FFFFFF', 'stroke-width': 2, 'stroke-opacity': 0.85 }) +
      path(rrPath(152, 236, 96, 100, 14), c.cyl(p.art.color), { opacity: 0.85 }) +
      rr(196, 150, 8, 170, 4, '#FFFFFF', { opacity: 0.5 }) +
      gloss(156, 206, 8, 110, 0.6) +
      rr(170, 154, 60, 48, 6, c.metal('gold')) +
      rr(184, 78, 32, 80, 16, c.metal('blush')) +
      rr(158, 262, 84, 48, 6, '#FFFFFF', { opacity: 0.85 }) +
      text(200, 282, brand.toUpperCase(), 9, PLUM, {}, 76) +
      text(200, 298, p.art.label, 8, dark(p.art.color, 0.6), {}, 76) +
      circ(276, 320, 7, p.art.color, { opacity: 0.8 }) +
      sparkle(116, 120, 11)
    );
  },
  airless(c, p, brand) {
    const band = p.art.colors?.[0] ?? '#F4C6D6';
    return (
      shadow(c, 200, 344, 80) +
      rr(160, 122, 80, 220, 12, c.metal('white')) +
      rr(160, 300, 80, 26, 0, c.cyl(band)) +
      rr(172, 90, 56, 36, 6, c.metal('white')) +
      rr(190, 72, 20, 22, 4, c.metal('white')) +
      rr(204, 76, 30, 10, 4, c.metal('white')) +
      gloss(168, 136, 7, 150, 0.8) +
      `<g transform="rotate(-90 200 210)">${text(200, 214, brand.toUpperCase(), 12, PLUM)}</g>` +
      text(200, 317, p.art.label, 7, PLUM) +
      circ(282, 170, 10, light(band, 0.4), { opacity: 0.9 }) +
      circ(296, 196, 6, light(band, 0.2), { opacity: 0.8 }) +
      sparkle(116, 140, 10)
    );
  },
  tube(c, p, brand) {
    const accent = p.art.colors?.[0] ?? '#E88BB5';
    const body = 'M134 84H266L238 288H162Z';
    return (
      shadow(c, 200, 346, 80) +
      path(body, c.cyl(p.art.color)) +
      rr(130, 76, 140, 16, 2, c.metal('white')) +
      [...Array(9)].map((_, i) => rr(138 + i * 15, 78, 2, 12, 1, '#FFFFFF', { opacity: 0.6 })).join('') +
      path('M150 140H250L246 172H154Z', accent, { opacity: 0.9 }) +
      text(200, 162, p.art.label, 13, '#FFFFFF') +
      text(200, 210, brand.toUpperCase(), 11, PLUM) +
      text(200, 228, 'SUNSCREEN GEL', 7, PLUM, { opacity: 0.7 }) +
      gloss(152, 100, 7, 160, 0.6) +
      rr(160, 284, 80, 58, 10, c.cyl(accent)) +
      sparkle(296, 130, 13) +
      sparkle(270, 96, 6, '#F3C26B')
    );
  },
  dome(c, p, brand) {
    return (
      shadow(c, 200, 344, 130) +
      path(rrPath(112, 270, 176, 72, 18), c.cyl(p.art.color)) +
      gloss(122, 282, 9, 46, 0.45) +
      path('M108 272Q108 170 200 164Q292 170 292 272Z', c.rad([[0, light(p.art.color, 0.35)], [0.7, p.art.color], [1, dark(p.art.color, 0.25)]], 0.38, 0.3, 0.75)) +
      rr(104, 262, 192, 14, 4, c.metal('gold')) +
      circ(200, 158, 14, c.metal('gold')) +
      path('M136 230Q144 188 186 176', 'none', { stroke: '#FFFFFF', 'stroke-width': 8, 'stroke-linecap': 'round', opacity: 0.45 }) +
      text(200, 304, brand.toUpperCase(), 11, '#FFFFFF') +
      text(200, 322, p.art.label, 8, '#F6E7C8') +
      path('M300 110a14 14 0 1 0 14 18a11 11 0 1 1 -14 -18Z', '#E8C79A') +
      sparkle(98, 140, 9)
    );
  },
  pump(c, p, brand) {
    const accent = p.art.colors?.[0] ?? '#E88BB5';
    return (
      shadow(c, 200, 344, 100) +
      path(rrPath(140, 172, 120, 170, 28), c.cyl(p.art.color)) +
      gloss(150, 188, 9, 120, 0.7) +
      rr(166, 146, 68, 30, 6, c.metal('white')) +
      rr(190, 106, 20, 44, 4, c.metal('white')) +
      path('M176 92H232Q250 92 262 104L262 112H176Z', c.metal('white', true)) +
      rr(160, 230, 80, 74, 8, accent, { opacity: 0.92 }) +
      text(200, 256, brand.toUpperCase(), 10, '#FFFFFF') +
      text(200, 274, p.art.label, 8, '#FFFFFF', { opacity: 0.9 }) +
      text(200, 292, 'FOAMING', 6, '#FFFFFF', { opacity: 0.8 }) +
      circ(290, 140, 12, '#FFFFFF', { stroke: light(accent, 0.3), 'stroke-width': 2, opacity: 0.9 }) +
      circ(308, 116, 7, '#FFFFFF', { stroke: light(accent, 0.3), 'stroke-width': 2, opacity: 0.9 }) +
      circ(282, 104, 5, '#FFFFFF', { stroke: light(accent, 0.3), 'stroke-width': 2, opacity: 0.9 }) +
      sparkle(104, 150, 10)
    );
  },
  hand(c, p, brand) {
    const accent = p.art.colors?.[0] ?? '#D9A48F';
    return (
      shadow(c, 200, 318, 150, 18) +
      `<g transform="rotate(-12 200 250)">` +
      path('M70 214L262 226V286L70 298Z', c.lin([[0, dark(p.art.color, 0.2)], [0.25, light(p.art.color, 0.4)], [0.55, p.art.color], [1, dark(p.art.color, 0.22)]], 0, 0, 0, 1)) +
      rr(58, 208, 18, 96, 3, c.metal('nude', true)) +
      [...Array(6)].map((_, i) => rr(60, 214 + i * 15, 14, 2, 1, '#FFFFFF', { opacity: 0.5 })).join('') +
      rr(262, 228, 66, 56, 14, c.lin([[0, dark(accent, 0.15)], [0.3, light(accent, 0.35)], [1, dark(accent, 0.2)]], 0, 0, 0, 1)) +
      text(166, 254, brand.toUpperCase(), 12, PLUM) +
      text(166, 272, `${p.art.label} HAND CREAM`, 7, PLUM, { opacity: 0.75 }) +
      rr(90, 226, 150, 5, 2.5, '#FFFFFF', { opacity: 0.55 }) +
      '</g>' +
      path('M300 140C308 120 340 126 334 150C330 166 304 176 296 178C292 170 292 152 300 140Z', '#C8D9B8', { opacity: 0.9 }) +
      path('M296 178Q308 156 326 140', 'none', { stroke: '#9DB58A', 'stroke-width': 2 }) +
      sparkle(96, 140, 10)
    );
  },
  eye(c, p, brand) {
    const accent = p.art.colors?.[0] ?? '#D4A373';
    return (
      shadow(c, 190, 344, 120) +
      `<g transform="rotate(-18 270 214)">${el(270, 226, 64, 18, c.metal('gold'))}${rr(206, 206, 128, 20, 0, c.metal('gold'))}${el(270, 206, 64, 18, c.metal('gold', true))}</g>` +
      path(rrPath(124, 262, 132, 80, 18), c.cyl(p.art.color)) +
      el(190, 262, 66, 16, light(p.art.color, 0.3)) +
      path('M150 262Q170 250 190 260T232 258', 'none', { stroke: '#FFFFFF', 'stroke-width': 6, 'stroke-linecap': 'round', opacity: 0.85 }) +
      gloss(132, 276, 8, 50, 0.55) +
      text(190, 310, brand.toUpperCase(), 9, PLUM, {}, 110) +
      text(190, 324, p.art.label, 7, dark(accent, 0.4), {}, 110) +
      `<g transform="rotate(38 120 210)">${rr(110, 150, 12, 90, 6, c.metal('gold'))}${el(116, 148, 10, 14, c.metal('gold'))}</g>` +
      sparkle(318, 300, 9) +
      sparkle(92, 130, 7)
    );
  },
  toner(c, p, brand) {
    const d = rrPath(146, 132, 108, 210, 34);
    return (
      shadow(c, 200, 344, 90) +
      path(d, c.glass(p.art.color), { stroke: '#FFFFFF', 'stroke-width': 2, 'stroke-opacity': 0.85 }) +
      path(rrPath(152, 176, 96, 160, 28), c.cyl(p.art.color), { opacity: 0.8 }) +
      gloss(158, 148, 9, 150, 0.65) +
      rr(176, 92, 48, 44, 8, c.metal('white')) +
      rr(170, 128, 60, 10, 3, c.metal('rose')) +
      text(200, 238, brand.toUpperCase(), 11, PLUM, {}, 92) +
      text(200, 256, p.art.label, 8, dark(p.art.color, 0.6), {}, 92) +
      text(200, 270, '200 ML', 6, PLUM, { opacity: 0.6 }) +
      el(292, 300, 16, 9, '#F2A7C3', { transform: 'rotate(-30 292 300)', opacity: 0.9 }) +
      el(314, 318, 12, 7, '#E88BB5', { transform: 'rotate(20 314 318)', opacity: 0.8 }) +
      el(104, 318, 12, 7, '#F7CAD0', { transform: 'rotate(-10 104 318)', opacity: 0.9 }) +
      sparkle(108, 132, 10)
    );
  },
  tub(c, p, brand) {
    return (
      shadow(c, 200, 344, 140) +
      `<g transform="rotate(-8 200 150)">${el(200, 150, 112, 70, c.metal('white', true))}${el(200, 150, 96, 58, c.lin([[0, '#FFFFFF'], [1, '#F5E6EC']], 0, 0, 0, 1))}${text(200, 148, brand.toUpperCase(), 14, PLUM)}${text(200, 166, p.art.label, 9, dark(p.art.color, 0.4))}</g>` +
      path('M86 252V310Q86 342 200 342Q314 342 314 310V252Z', c.cyl('#FFFFFF')) +
      rr(86, 286, 228, 18, 0, p.art.color, { opacity: 0.85 }) +
      el(200, 252, 114, 32, c.metal('white', true)) +
      el(200, 252, 100, 26, c.pan(p.art.color)) +
      path('M130 254Q160 238 196 252T268 248', 'none', { stroke: light(p.art.color, 0.35), 'stroke-width': 7, 'stroke-linecap': 'round', opacity: 0.9 }) +
      path('M150 262Q180 252 214 262', 'none', { stroke: dark(p.art.color, 0.12), 'stroke-width': 4, 'stroke-linecap': 'round', opacity: 0.6 }) +
      text(200, 299, 'PURIFYING MASK', 8, '#FFFFFF') +
      sparkle(330, 220, 11)
    );
  },
};

const SHAPES: Record<string, Record<string, (c: Ctx, p: SeedProduct, brand: string) => string>> = {
  'nail-polish': NAIL,
  lipstick: LIP,
  'face-powder': POWDER,
  skincare: CREAM,
};

// ------------------------------------------------------------------ documents
function svgDoc(title: string, c: Ctx, body: string): string {
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 400" width="400" height="400" role="img" aria-label="${esc(title)}">`,
    `<title>${esc(title)}</title>`,
    `<defs>${c.defsXml()}</defs>`,
    body,
    '</svg>',
    '',
  ].join('\n');
}

function productSvg(p: SeedProduct): string {
  const brand = SEED_BRANDS.find((b) => b.key === p.brand)!.name;
  const draw = SHAPES[p.category]?.[p.art.shape];
  if (!draw) throw new Error(`${p.sku}: no "${p.art.shape}" illustration for ${p.category}`);
  const c = new Ctx(p.sku.toLowerCase());
  return svgDoc(`${p.nameEn} – ${brand}`, c, draw(c, p, brand));
}

/** Category badge: soft rose disc with the category's hero product. */
function categorySvg(cat: SeedCategory): string {
  const hero = SEED_PRODUCTS.find((p) => p.category === cat.key)!;
  const brand = SEED_BRANDS.find((b) => b.key === hero.brand)!.name;
  const c = new Ctx(`cat-${cat.key}`);
  const disc = circ(200, 200, 196, c.rad([[0, '#FFFFFF'], [0.7, '#FCE7F0'], [1, '#F7D3E2']], 0.45, 0.4, 0.7));
  const art = SHAPES[cat.key][hero.art.shape](c, hero, brand);
  return svgDoc(cat.nameEn, c, `${disc}<g transform="${scaleAbout(200, 210, 0.86)}">${art}</g>`);
}

function main() {
  let products = 0;
  for (const cat of SEED_CATEGORIES) {
    mkdirSync(join(OUT, 'products', cat.folder), { recursive: true });
  }
  for (const p of SEED_PRODUCTS) {
    writeFileSync(join(OUT, 'products', p.image), productSvg(p));
    products++;
  }
  mkdirSync(join(OUT, 'categories'), { recursive: true });
  for (const cat of SEED_CATEGORIES) writeFileSync(join(OUT, cat.image), categorySvg(cat));
  console.log(`✔ Wrote ${products} product and ${SEED_CATEGORIES.length} category illustrations to ${OUT}`);
}

main();
