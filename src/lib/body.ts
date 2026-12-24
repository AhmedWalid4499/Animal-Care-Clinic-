// Body chart anatomy (change request, 20 Nov 2026; photographs since 24 Dec 2026): the whole animal from the side for
// dogs, cats, hamsters, turtles and birds. Each animal is a photograph (src/assets/animals, credits in
// src/lib/animals.ts) with its parts traced over it. The photographs face left, so they show the pet's LEFT side;
// the right-side view is the same photograph mirrored. Limbs, ears and wings come in pairs: '_NEAR' / '_FAR' in a
// part id become '_R' / '_L' depending on the side shown. A far limb hidden in the photograph is on the other side.
import { hexToRgb, mixHex, shadeHex } from './dental';
import dog from '../assets/animals/body-dog.webp';
import cat from '../assets/animals/body-cat.webp';
import hamster from '../assets/animals/body-hamster.webp';
import turtle from '../assets/animals/body-turtle.webp';
import bird from '../assets/animals/body-bird.webp';

export const BODY_SPECIES = ['DOG', 'CAT', 'HAMSTER', 'TURTLE', 'BIRD'] as const;
export type BodyAnimal = (typeof BODY_SPECIES)[number];
export const hasBody = (species: string): species is BodyAnimal => (BODY_SPECIES as readonly string[]).includes(species);
export type BodySide = 'R' | 'L';

type Pt = [number, number];
/** A part's outline over the photograph. It may run past the animal's edge: highlights are cut to the photograph. */
export interface Shape { part: string; pts: Pt[]; d: string; at: Pt }
export interface BodyModel {
  w: number;
  h: number;
  img: string;
  /** Average brightness of the coat in the photograph (0–1), the point that takes the pet's own colour. */
  mean: number;
  /** Later shapes lie on top of earlier ones. */
  shapes: Shape[];
  /** Parts that keep the photograph's own colours when the coat is recoloured. */
  keep: string[];
  /** Colour words the photograph already matches. */
  natural: RegExp;
  /** Parts with no place on the photograph (whole coat, body condition…): picked from the list. */
  listOnly: string[];
}

/** A closed smooth curve through the points. */
function smooth(p: Pt[]): string {
  const n = p.length;
  const f = (v: number) => Math.round(v * 10) / 10;
  let d = `M ${p[0][0]} ${p[0][1]}`;
  for (let i = 0; i < n; i++) {
    const [a, b, c, e] = [p[(i - 1 + n) % n], p[i], p[(i + 1) % n], p[(i + 2) % n]];
    d += ` C ${f(b[0] + (c[0] - a[0]) / 8)} ${f(b[1] + (c[1] - a[1]) / 8)}, ${f(c[0] - (e[0] - b[0]) / 8)} ${f(c[1] - (e[1] - b[1]) / 8)}, ${c[0]} ${c[1]}`;
  }
  return `${d} Z`;
}
/** 'x,y x,y …' → a shape, with the middle of its area as the place for its marker. */
function shape(part: string, points: string): Shape {
  const pts = points.split(' ').map((q) => q.split(',').map(Number) as Pt);
  let [area, x, y] = [0, 0, 0];
  pts.forEach(([x0, y0], i) => {
    const [x1, y1] = pts[(i + 1) % pts.length];
    const c = x0 * y1 - x1 * y0;
    area += c; x += (x0 + x1) * c; y += (y0 + y1) * c;
  });
  return { part, pts, d: smooth(pts), at: [Math.round(x / (3 * area)), Math.round(y / (3 * area))] };
}
const shapes = (o: [string, string][]) => o.map(([part, points]) => shape(part, points));

// ---------------------------------------------------------------- the traced parts (viewBox 0 0 w h, facing left)
const DOG: BodyModel = {
  w: 1000, h: 702, img: dog, mean: 0.62, natural: /tan|fawn|sandy|برونزي/i,
  keep: ['EYES', 'NOSE'],
  listOnly: ['SKIN', 'CONDITION'],
  shapes: shapes([
    ['FORELEG_FAR', '400,425 420,408 424,500 432,530 410,547 385,532 395,470'],
    ['FOREPAW_FAR', '370,555 388,534 428,530 410,580 372,590 352,572'],
    ['HINDLEG_FAR', '700,515 720,540 718,582 700,582 694,565'],
    ['HINDPAW_FAR', '628,582 700,566 718,582 712,610 670,612 628,598'],
    ['TAIL', '785,232 842,280 885,400 955,450 960,505 900,508 795,462 815,400 822,340 805,300'],
    ['PERINEUM', '800,300 824,342 817,388 798,384 792,335'],
    ['BACK', '250,130 330,150 450,180 620,190 702,208 692,285 420,285 340,240 262,218'],
    ['CHEST', '310,312 340,240 420,285 452,285 452,422 410,430 330,425 250,335'],
    ['ABDOMEN', '452,285 692,285 662,330 666,402 600,390 500,425 452,425'],
    ['NECK', '212,88 255,128 330,150 340,240 310,312 250,338 185,268 215,240 228,180'],
    ['RUMP', '700,203 790,232 822,272 802,330 660,330 692,285'],
    ['HEAD', '155,100 200,92 232,150 227,200 215,248 160,258 130,235 113,185 120,150'],
    ['EAR_FAR', '145,32 205,95 186,115 153,116'],
    ['MUZZLE', '62,212 115,178 137,215 132,245 80,240'],
    ['MOUTH', '70,240 130,240 160,257 100,270 70,256'],
    ['NOSE', '45,222 65,213 78,235 68,254 48,242'],
    ['EYES', '120,188 145,186 153,198 140,208 122,206'],
    ['EAR_NEAR', '180,103 202,108 217,162 195,174 176,150'],
    ['FORELEG_NEAR', '325,402 410,402 402,460 387,540 360,588 328,580 333,480'],
    ['FOREPAW_NEAR', '268,605 300,585 332,570 360,588 352,622 315,632 278,622'],
    ['HINDLEG_NEAR', '660,330 802,330 798,384 815,402 780,460 752,500 764,565 742,617 710,610 716,540 690,490 665,402'],
    ['HINDPAW_NEAR', '662,612 712,605 744,612 727,658 685,658 662,632'],
  ]),
};
const CAT: BodyModel = {
  w: 1000, h: 716, img: cat, mean: 0.34, natural: /tabby|تابي|brown|بني/i,
  keep: ['EYES', 'NOSE'],
  listOnly: ['SKIN', 'CONDITION'],
  shapes: shapes([
    ['HINDLEG_FAR', '665,575 700,553 714,590 690,612'],
    ['HINDPAW_FAR', '630,588 665,570 692,585 688,614 642,617'],
    ['TAIL', '868,222 922,243 955,290 950,400 885,485 780,515 747,498 760,468 848,425 865,330 850,300 880,288'],
    ['PERINEUM', '818,320 857,323 843,372 812,372'],
    ['BACK', '288,128 420,155 560,162 740,182 740,270 330,270 330,180'],
    ['CHEST', '213,302 330,270 460,270 460,463 400,455 320,442 236,367'],
    ['ABDOMEN', '460,270 650,270 620,380 600,440 645,528 598,523 540,478 460,463'],
    ['NECK', '185,92 288,128 330,180 330,270 213,307 180,260 200,200 205,150'],
    ['RUMP', '740,182 820,203 902,235 882,290 820,320 650,320 650,270 740,270'],
    ['HEAD', '58,152 110,92 185,92 206,150 202,245 150,252 100,235 95,190 58,185'],
    ['EAR_FAR', '80,33 157,88 115,98 98,102'],
    ['EAR_NEAR', '103,90 162,110 178,152 140,147 110,115'],
    ['MUZZLE', '56,205 95,200 122,233 100,245 63,235'],
    ['MOUTH', '63,236 120,232 152,250 90,262'],
    ['NOSE', '46,215 62,206 69,230 55,240'],
    ['EYES', '62,190 90,187 99,200 75,212'],
    ['FORELEG_NEAR', '298,420 402,442 394,540 382,560 333,545 326,470'],
    ['FOREPAW_NEAR', '315,582 328,545 388,550 384,602 330,610'],
    ['HINDLEG_NEAR', '650,320 820,320 814,372 800,420 767,470 784,560 757,612 710,600 700,560 650,527 600,440 620,380'],
    ['HINDPAW_NEAR', '627,642 660,615 710,600 757,612 702,668 648,668'],
  ]),
};
const HAMSTER: BodyModel = {
  w: 1000, h: 730, img: hamster, mean: 0.52, natural: /gold|ذهبي|orange|ginger|برتقالي|مشمشي/i,
  keep: ['EYES', 'NOSE'],
  listOnly: ['TAIL', 'PERINEUM', 'SKIN', 'CONDITION'],
  shapes: shapes([
    ['BACK', '400,85 480,36 620,50 762,120 825,200 700,215 690,170 630,118 560,130'],
    ['RUMP', '762,120 845,250 856,400 802,435 780,300 760,220 700,215'],
    ['ABDOMEN', '720,300 780,300 802,435 750,500 700,520 740,400'],
    ['CHEST', '498,582 560,550 690,500 745,520 650,605 540,612'],
    ['FLANK_GLANDS', '690,230 760,220 790,300 760,365 715,300'],
    ['HEAD', '285,125 400,85 560,130 600,160 575,270 600,300 625,420 560,500 480,592 400,645 290,625 235,520 205,400 212,280 270,255'],
    ['EAR_FAR', '203,108 300,118 288,230 250,268 205,200'],
    ['CHEEK_POUCHES', '560,330 680,300 742,400 700,500 560,560 480,592 520,480'],
    ['INCISORS', '303,602 402,602 380,650 300,650'],
    ['NOSE', '288,545 330,518 387,545 382,592 345,612 298,597'],
    ['EYES', '272,385 295,358 306,425 285,424'],
    ['EYES', '428,440 440,395 485,378 502,410 487,452 450,460'],
    ['EAR_NEAR', '588,150 630,115 693,170 684,250 625,293 568,265'],
    ['FORELEG_NEAR', '488,645 500,600 560,588 605,605 560,642 508,658'],
    ['HINDLEG_NEAR', '748,492 765,453 808,450 803,503 753,528'],
  ]),
};
const TURTLE: BodyModel = {
  w: 1000, h: 598, img: turtle, mean: 0.4, natural: /./,
  keep: [],
  listOnly: ['TAIL', 'CLOACA', 'SKIN', 'CONDITION'],
  shapes: shapes([
    ['PLASTRON', '175,342 290,330 307,432 200,398'],
    ['PLASTRON', '500,395 800,400 702,458 600,482 430,464 480,432'],
    ['FORELIMB_FAR', '95,283 192,300 176,360 190,444 78,448 42,405 62,340'],
    ['HINDLIMB_NEAR', '792,400 888,393 910,474 786,482'],
    ['CARAPACE', '207,162 300,106 430,50 500,33 620,45 742,106 824,200 864,270 960,350 902,394 800,400 520,398 480,340 400,290 280,225'],
    ['NECK', '200,178 250,180 282,230 277,328 200,302 190,250'],
    ['HEAD', '72,215 110,167 200,168 217,230 200,302 120,287 88,260'],
    ['BEAK', '72,220 95,213 126,262 121,292 95,287 75,262'],
    ['EARS', '200,235 235,235 235,277 203,277'],
    ['EYES', '143,208 155,190 178,190 187,210 172,227 150,224'],
    ['FORELIMB_NEAR', '273,253 330,258 402,310 490,380 490,432 436,440 438,502 382,555 318,540 298,462 288,350'],
  ]),
};
const BIRD: BodyModel = {
  w: 1000, h: 730, img: bird, mean: 0.42, natural: /green|أخضر|اخضر|yellow|أصفر|اصفر/i,
  keep: ['EYES', 'BEAK', 'CERE', 'LEG_NEAR', 'LEG_FAR', 'FOOT_NEAR', 'FOOT_FAR'],
  listOnly: ['FEATHERS', 'CONDITION'],
  shapes: shapes([
    ['TAIL', '640,335 700,358 800,412 892,443 958,500 902,516 700,428 600,408 610,360'],
    ['BACK', '285,102 340,111 465,186 560,250 660,335 560,260 440,190 330,175 258,155'],
    ['KEEL', '128,250 230,240 300,270 370,290 330,445 240,394 155,312'],
    ['ABDOMEN', '370,290 560,340 600,408 560,438 480,446 330,445'],
    ['CROP', '93,140 180,160 240,180 230,240 128,252 102,200'],
    ['VENT', '556,405 602,398 602,428 562,440'],
    ['HEAD', '93,85 140,43 190,35 252,62 287,103 260,155 180,160 120,150 105,130'],
    ['BEAK', '46,118 100,78 131,110 126,137 95,141'],
    ['CERE', '95,85 118,88 129,110 108,108'],
    ['EYES', '143,100 155,85 178,86 187,100 172,117 152,114'],
    ['WING_NEAR', '240,180 330,175 440,190 560,260 650,335 704,367 560,340 400,295 300,270'],
    ['PREEN_GLAND', '598,335 650,343 646,367 598,360'],
    ['LEG_FAR', '368,445 422,445 407,487 342,552 320,547 373,480'],
    ['FOOT_FAR', '225,600 240,573 320,543 412,548 402,577 330,582 282,597 257,668 238,652'],
    ['LEG_NEAR', '423,425 482,425 472,487 422,567 403,557 433,490'],
    ['FOOT_NEAR', '315,607 340,578 410,553 522,558 522,588 420,592 362,607 332,684 312,662'],
  ]),
};

export const BODY_MODELS: Record<BodyAnimal, BodyModel> = { DOG, CAT, HAMSTER, TURTLE, BIRD };

/** '_NEAR' / '_FAR' → '_R' / '_L' for the side shown. */
export function resolvePart(part: string, side: BodySide): string {
  const far = side === 'R' ? 'L' : 'R';
  return part.replace(/_NEAR$/, `_${side}`).replace(/_FAR$/, `_${far}`);
}
/** 'FORELEG_R' → { base: 'FORELEG', side: 'R' }. */
export function splitPart(part: string): { base: string; side: BodySide | null } {
  const m = part.match(/^(.*)_(R|L)$/);
  return m ? { base: m[1], side: m[2] as BodySide } : { base: part, side: null };
}
/** Every part of a species, in the order of the parts list (both sides of paired parts). */
export function bodyParts(a: BodyAnimal): string[] {
  const m = BODY_MODELS[a];
  const out: string[] = [];
  for (const s of m.shapes) {
    const r = resolvePart(s.part, 'R');
    const l = resolvePart(s.part, 'L');
    for (const p of r === l ? [r] : [r, l]) if (!out.includes(p)) out.push(p);
  }
  // Head to tail, right before left, whole-body items last.
  const rank = (p: string) => {
    const { base, side } = splitPart(p);
    const i = ORDER.indexOf(base);
    return (i < 0 ? ORDER.length : i) * 2 + (side === 'L' ? 1 : 0);
  };
  return [...out.sort((x, y) => rank(x) - rank(y)), ...m.listOnly];
}
const ORDER = [
  'HEAD', 'MUZZLE', 'NOSE', 'BEAK', 'CERE', 'INCISORS', 'CHEEK_POUCHES', 'MOUTH', 'EYES', 'EAR', 'EARS', 'NECK', 'CROP', 'CHEST',
  'KEEL', 'BACK', 'ABDOMEN', 'FLANK_GLANDS', 'RUMP', 'CARAPACE', 'PLASTRON', 'WING', 'FORELEG', 'FOREPAW', 'FORELIMB', 'HINDLEG',
  'HINDPAW', 'HINDLIMB', 'LEG', 'FOOT', 'TAIL', 'PREEN_GLAND', 'PERINEUM', 'CLOACA', 'VENT',
];

// ---------------------------------------------------------------- findings per kind of part
const GENERAL = ['NORMAL', 'WOUND', 'LUMP', 'SWELLING', 'PAIN', 'REDNESS', 'HAIR_LOSS', 'PARASITES', 'DISCHARGE', 'ITCHING', 'SCAR'];
const FEATHERED = ['NORMAL', 'WOUND', 'LUMP', 'SWELLING', 'PAIN', 'FEATHER_LOSS', 'PLUCKING', 'STRESS_BARS', 'PARASITES', 'SCAR'];
const SCALY = ['NORMAL', 'WOUND', 'LUMP', 'SWELLING', 'REDNESS', 'RETAINED_SHED', 'DISCHARGE', 'SCAR'];
const ORIFICE = ['NORMAL', 'DISCHARGE', 'SWELLING', 'REDNESS', 'LUMP', 'PARASITES', 'SOILING', 'PROLAPSE'];

export function bodyConditions(a: BodyAnimal, part: string): string[] {
  const { base } = splitPart(part);
  if (base === 'CONDITION') return ['NORMAL', 'UNDERWEIGHT', 'OVERWEIGHT', 'OBESE', 'DEHYDRATED'];
  if (base === 'SKIN') return a === 'TURTLE' ? ['NORMAL', 'RETAINED_SHED', 'FUNGAL', 'WOUND', 'LUMP', 'REDNESS'] : ['NORMAL', 'HAIR_LOSS', 'ITCHING', 'DRY_SCALY', 'RASH', 'PARASITES', 'LUMP', 'WOUND'];
  if (base === 'FEATHERS') return ['NORMAL', 'FEATHER_LOSS', 'PLUCKING', 'STRESS_BARS', 'PARASITES', 'DULL'];
  if (base === 'EYES') return ['NORMAL', 'DISCHARGE', 'SWELLING', 'REDNESS', 'CLOUDY', 'WOUND'];
  if (base === 'NOSE') return ['NORMAL', 'DISCHARGE', 'DRY_CRACKED', 'WOUND', 'SWELLING'];
  if (base === 'MOUTH') return ['NORMAL', 'WOUND', 'LUMP', 'SWELLING', 'DROOLING', 'BAD_BREATH'];
  if (base === 'INCISORS') return ['NORMAL', 'OVERGROWN', 'BROKEN', 'MISALIGNED'];
  if (base === 'BEAK') return ['NORMAL', 'OVERGROWN', 'BROKEN', 'FLAKING', ...(a === 'TURTLE' ? [] : ['DISCOLOURED'])];
  if (base === 'CERE') return ['NORMAL', 'DISCHARGE', 'BROWN_HYPERTROPHY', 'SWELLING'];
  if (base === 'CHEEK_POUCHES') return ['NORMAL', 'IMPACTED', 'SWELLING', 'WOUND'];
  if (base === 'CROP') return ['NORMAL', 'CROP_STASIS', 'SWELLING', 'WOUND', 'BURN'];
  if (base === 'CARAPACE' || base === 'PLASTRON') return ['NORMAL', 'SHELL_ROT', 'PYRAMIDING', 'SOFT_SHELL', 'CRACK', 'SCUTE_LOSS', 'WOUND'];
  if (base === 'EARS' && a === 'TURTLE') return ['NORMAL', 'ABSCESS', 'SWELLING'];
  if (base === 'EAR') return [...GENERAL, 'OTITIS', 'MITES'];
  if (base === 'CLOACA' || base === 'VENT' || base === 'PERINEUM') return a === 'HAMSTER' ? [...ORIFICE, 'WET_TAIL'] : ORIFICE;
  if (base === 'TAIL' && a === 'HAMSTER') return [...GENERAL, 'WET_TAIL'];
  if (base === 'FLANK_GLANDS' || base === 'PREEN_GLAND') return ['NORMAL', 'SWELLING', 'LUMP', 'REDNESS', 'DISCHARGE'];
  if (base === 'FOOT') return ['NORMAL', 'BUMBLEFOOT', 'OVERGROWN_NAILS', 'SWELLING', 'WOUND', 'LAMENESS'];
  if (base === 'WING') return [...FEATHERED, 'FRACTURE', 'DROOPING'];
  if (base === 'LEG') return ['NORMAL', 'WOUND', 'SWELLING', 'FRACTURE', 'LAMENESS', 'BAND_TIGHT'];
  if (base === 'KEEL') return [...FEATHERED, 'PROMINENT_KEEL'];
  if (a === 'BIRD') return FEATHERED;
  if (base === 'FORELIMB' || base === 'HINDLIMB') return [...SCALY, 'FRACTURE', 'OVERGROWN_NAILS', 'LAMENESS'];
  if (a === 'TURTLE') return SCALY;
  if (base === 'FORELEG' || base === 'HINDLEG') return [...GENERAL, 'FRACTURE', 'LAMENESS', ...(a === 'HAMSTER' ? ['OVERGROWN_NAILS'] : [])];
  if (base === 'FOREPAW' || base === 'HINDPAW') return [...GENERAL, 'OVERGROWN_NAILS', 'LAMENESS'];
  if (base === 'ABDOMEN') return [...GENERAL, 'DISTENDED', 'HERNIA'];
  return GENERAL;
}
/** These replace every other finding on the part. */
export const BODY_EXCLUSIVE = ['UNDERWEIGHT', 'OVERWEIGHT', 'OBESE'];

/** "How it looks": a tint over the part. */
export const BODY_SHADES: Record<string, string> = {
  RED: '#d64545', BRUISED: '#6f3f86', PALE: '#f3e3dc', YELLOW: '#e3c43c', DARK: '#2e2a2a', SWOLLEN: '#e88d8d',
};

// ---------------------------------------------------------------- colours
/** The coat / plumage colour from the pet's "Colour" text (English or Arabic): the first colour named. */
const WORDS: [RegExp, string][] = [
  [/black|أسود|اسود/i, '#2b2624'], [/white|أبيض|ابيض/i, '#ece7df'], [/cream|كريمي|بيج|beige/i, '#dfcaa4'],
  [/gold|ذهبي/i, '#c8954a'], [/yellow|أصفر|اصفر|lutino/i, '#dcc04a'], [/fawn|tan|sandy|برونزي/i, '#bb8a55'],
  [/chocolate|brown|liver|بني/i, '#6e4830'], [/ginger|orange|red|برتقالي|أحمر|احمر|مشمشي/i, '#bd7038'],
  [/silver|فضي/i, '#adadaa'], [/grey|gray|blue|رمادي|أزرق|ازرق/i, '#807f7e'], [/green|أخضر|اخضر|olive|زيتوني/i, '#6a9c45'],
  [/tabby|تابي/i, '#8c785c'], [/brindle/i, '#5f4431'], [/tortoise|calico|شيرازي/i, '#76553a'],
];
const BIRD_BLUE: [RegExp, string] = [/blue|أزرق|ازرق/i, '#4f80c4'];

/** The colour to give the photograph's coat, or null when its own colours are already right (or none is recorded). */
export function coatColour(a: BodyAnimal, colorText: string | null | undefined): string | null {
  const text = colorText ?? '';
  if (!text.trim() || BODY_MODELS[a].natural.test(text)) return null;
  let first: { at: number; hex: string } | null = null;
  for (const [re, hex] of a === 'BIRD' ? [BIRD_BLUE, ...WORDS] : WORDS) {
    const m = text.match(re);
    if (m?.index != null && (!first || m.index < first.at)) first = { at: m.index, hex };
  }
  return first?.hex ?? null;
}

/** Lookup tables (feComponentTransfer) that turn the photograph's brightness into shades of the coat colour, so hair,
 *  folds and shadows stay as photographed. A pale coat on a dark photograph is lifted; its darkest tones stay shadows. */
export function coatTables(coat: string, mean: number): [string, string, string] {
  const lum = hexToRgb(coat).reduce((s, v, i) => s + (v / 255) * [0.3, 0.59, 0.11][i], 0);
  const lift = 1 - 0.45 * lum;
  const dark = shadeHex(coat, -0.88 + 0.3 * lum);
  const point = Math.min(0.9, mean * (1 + 0.95 * lum * lum)); // the brightness that shows as the coat's own colour
  const steps = Array.from({ length: 33 }, (_, i) => {
    const k = i / 32 / point;
    const hex = k < 1 ? mixHex(dark, coat, k ** lift) : mixHex(coat, '#ffffff', ((k - 1) / (1 / point - 1)) * (0.35 + 0.35 * lum));
    return hexToRgb(hex).map((v) => (v / 255).toFixed(3));
  });
  return [0, 1, 2].map((c) => steps.map((s) => s[c]).join(' ')) as [string, string, string];
}

/** A part's name in the UI language: species-specific wording first (e.g. a bird's "Back"), then the general one. */
export function bodyPartName(t: (k: string) => string, a: BodyAnimal, part: string): string | null {
  if (part === 'NOTES') return t('body.general');
  const { base, side } = splitPart(part);
  const key = side ? `body.part.${base}_${side}` : `body.part.${base}`;
  const special = `body.part.${a}_${side ? `${base}_${side}` : base}`;
  const s1 = t(special);
  if (s1 !== special) return s1;
  const s2 = t(key);
  return s2 === key ? null : s2;
}
