import { CanvasTexture, LinearFilter, LinearMipmapLinearFilter } from 'three';
import shapesDataJson from './shapes-data.json';

// Aircraft shape catalog vendored from tar1090 (GPL v2+).
// Source: https://github.com/wiedehopf/tar1090, html/markers.js
// We use four data blocks: the SVG shape table, the ICAO type → shape
// mapping, the type-description (e.g. "L2J-M") → shape mapping, and the
// ADS-B emitter category → shape mapping. The resolver below mirrors a
// trimmed version of tar1090's getBaseMarker() — no halloween, no AIS,
// no ATC mode, no square mania.

export interface ShapeDef {
  w: number;
  h: number;
  // Absent on the four ground-vehicle entries (ground_emergency,
  // ground_service, ground_unknown, ground_fixed), which tar1090 ships as
  // one finished drawing in `svg` instead of a viewBox and a path.
  viewBox: string;
  strokeScale?: number;
  /**
   * An SVG transform tar1090 puts on the drawing's group: the path is in
   * its own units and only lands in the viewBox once this is applied
   * (the C-2 / E-2 drawing is traced at 100x and mirrored). Anything
   * that reads `path` has to apply it; see `shapeGroupOpen`.
   */
  transform?: string;
  // Most shapes have a single `d` path string; a few (gyrocopter, etc.)
  // are multi-path arrays that draw multiple subpaths with the same fill.
  path: string | string[];
  accent?: string | string[];
  accentMult?: number;
  noRotate?: boolean;
  /** A whole SVG document with tar1090's SIZE / strokeColor / strokeWidth placeholders. */
  svg?: string;
}
type IconRef = readonly [shape: string, scaling: number];

const data = shapesDataJson as unknown as {
  shapes: Record<string, ShapeDef>;
  TypeDesignatorIcons: Record<string, IconRef>;
  TypeDescriptionIcons: Record<string, IconRef>;
  CategoryIcons: Record<string, IconRef>;
};

const FALLBACK: IconRef = ['airliner', 1];

// Lighter-than-air split. tar1090 sends every emitter category B2 contact
// without a type code to the hot-air balloon, which is how the Goodyear
// blimp ended up drawn as one (issue #13). An airship is recognised by
// its registration (Goodyear's Wingfoot fleet), a description naming it,
// or any type code on a B2 contact other than BALL: hot-air and gas
// balloons all file as BALL, so a typed B2 is a powered airship.
const AIRSHIP_REGISTRATIONS = new Set(['N1A', 'N2A', 'N3A']);
const AIRSHIP_DESCRIPTION = /zeppelin|airship|blimp/i;
const AIRSHIP_ICON: IconRef = ['blimp', 0.94];

function isAirship(
  category: string | null | undefined,
  typeDesignator: string | null | undefined,
  description: string | null | undefined,
  registration: string | null | undefined
): boolean {
  if (registration && AIRSHIP_REGISTRATIONS.has(registration.toUpperCase())) return true;
  if (description && AIRSHIP_DESCRIPTION.test(description)) return true;
  return category === 'B2' && !!typeDesignator && typeDesignator !== 'BALL';
}

/**
 * Resolve an aircraft to a (shape name, scaling) pair following tar1090's
 * lookup order: explicit type designator → airship check → type
 * description (+wtc) → emitter category → fallback airliner.
 */
export function resolveShape(
  category: string | null | undefined,
  typeDesignator: string | null | undefined,
  typeDescription: string | null | undefined,
  registration?: string | null
): IconRef {
  if (typeDesignator && typeDesignator in data.TypeDesignatorIcons) {
    return data.TypeDesignatorIcons[typeDesignator]!;
  }
  if (isAirship(category, typeDesignator, typeDescription, registration)) return AIRSHIP_ICON;
  if (typeDescription && typeDescription.length === 3) {
    // tar1090 also keys by `${desc}-${wtc}` but we don't have wtc
    // in our normalized aircraft. The plain 3-letter form covers the
    // common cases; airliner fallback handles the rest.
    if (typeDescription in data.TypeDescriptionIcons) {
      return data.TypeDescriptionIcons[typeDescription]!;
    }
  }
  if (category && category in data.CategoryIcons) {
    return data.CategoryIcons[category]!;
  }
  return FALLBACK;
}

// Per-shape texture cache. Each shape rasterizes once at white fill +
// black stroke; per-aircraft tinting happens via material.color multiply.
interface CachedTexture {
  texture: CanvasTexture;
  // Aspect ratio of the rasterized icon — used to size the plane mesh
  // so the SVG isn't squashed. 1 = square, >1 = wider than tall.
  aspect: number;
}

const textureCache = new Map<string, CachedTexture>();

const RASTER_PX = 128;
const ICON_ANISOTROPY = 8;

/**
 * A tar1090 drawing to our tinting convention: the body white so the
 * material colour shows through, the outline and the detail black.
 */
function buildRawSvg(svg: string): string {
  return svg
    .replace(' SIZE', '')
    .replace(/strokeColor/g, '#000')
    .replace(/strokeWidth/g, '0.5')
    .replace(/fill:#fff/g, 'fill:#000')
    .replace(/fill:#5a5a5a/g, 'fill:#fff');
}

/** The opening `<g>` every reader of a shape's paths wraps them in. */
export function shapeGroupOpen(def: ShapeDef): string {
  return def.transform ? `<g transform="${def.transform}">` : '<g>';
}

function buildSvg(def: ShapeDef): string {
  if (def.svg) return buildRawSvg(def.svg);
  // Render with white fill + black stroke. The stroke width is given in
  // the source viewBox's units (strokeScale is what tar1090 uses); we
  // apply it directly so outlines stay visible after the canvas resamples
  // the bitmap down to texture size.
  const stroke = def.strokeScale ?? 1;
  const mainPaths = Array.isArray(def.path) ? def.path : [def.path];
  const mainPathTags = mainPaths.map(
    (d) => `<path d="${d}" fill="#fff" stroke="#000" stroke-width="${stroke}" stroke-linejoin="round" stroke-linecap="round"/>`
  );
  const accentPaths: string[] = [];
  if (def.accent) {
    const acc = Array.isArray(def.accent) ? def.accent : [def.accent];
    for (const a of acc) {
      accentPaths.push(`<path d="${a}" fill="#000" stroke="none"/>`);
    }
  }
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${def.viewBox}">`,
    shapeGroupOpen(def),
    ...mainPathTags,
    ...accentPaths,
    `</g>`,
    `</svg>`,
  ].join('');
}

/**
 * Rasterize an SVG shape into a CanvasTexture, caching the result. The
 * texture is rendered with white fill + black stroke so a Three material's
 * `color` can tint it via RGB multiply (black stroke stays black, white
 * interior takes the tint).
 *
 * Returns `null` synchronously if the shape isn't in the catalog.
 */
export function getShapeTexture(shapeName: string): CachedTexture | null {
  const cached = textureCache.get(shapeName);
  if (cached) return cached;

  const def = data.shapes[shapeName];
  if (!def) return null;

  const aspect = def.w / def.h;
  // Keep the longer side at RASTER_PX so wide/tall shapes both rasterize
  // at full resolution. The plane mesh in reconciler.ts is sized using
  // `aspect` so the icon isn't squashed.
  const cw = aspect >= 1 ? RASTER_PX : Math.round(RASTER_PX * aspect);
  const ch = aspect >= 1 ? Math.round(RASTER_PX / aspect) : RASTER_PX;

  const canvas = document.createElement('canvas');
  canvas.width = cw;
  canvas.height = ch;
  const ctx = canvas.getContext('2d')!;

  const svgText = buildSvg(def);
  const blob = new Blob([svgText], { type: 'image/svg+xml' });
  const url = URL.createObjectURL(blob);

  const texture = new CanvasTexture(canvas);
  // Ground icons lie flat and are mostly seen small and at a grazing
  // angle, far below one texel per pixel. Without mipmaps that minification
  // skips texels and the outline breaks into jagged, shimmering steps
  // (most visible in a headset, issue #18); trilinear mipmaps average them
  // instead and anisotropic filtering keeps the icon from blurring along
  // the view direction. The renderer clamps anisotropy to what the GPU has.
  texture.minFilter = LinearMipmapLinearFilter;
  texture.magFilter = LinearFilter;
  texture.generateMipmaps = true;
  texture.anisotropy = ICON_ANISOTROPY;

  const img = new Image();
  img.onload = () => {
    ctx.clearRect(0, 0, cw, ch);
    ctx.drawImage(img, 0, 0, cw, ch);
    URL.revokeObjectURL(url);
    texture.needsUpdate = true;
  };
  img.onerror = () => {
    URL.revokeObjectURL(url);
  };
  img.src = url;

  const entry = { texture, aspect };
  textureCache.set(shapeName, entry);
  return entry;
}

/** True if tar1090 marks this shape as non-rotatable (e.g. balloon, tower). */
export function shapeRotates(shapeName: string): boolean {
  return !data.shapes[shapeName]?.noRotate;
}

/** Raw catalog entry for a shape, or null if unknown. Consumed by
 *  shape-geometry.ts to extrude the SVG outline into a 3D marker. */
export function getShapeDef(shapeName: string): ShapeDef | null {
  const def = data.shapes[shapeName];
  // No outline to extrude in a drawing-only entry: the caller's fallback
  // marker stands in, as for an unknown shape.
  if (!def || typeof def.viewBox !== 'string' || def.path === undefined) return null;
  return def;
}
