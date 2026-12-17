/**
 * @fileoverview Fits company logos to their avatar tile.
 *
 * Logos have no agreed framing, so each is read once and classified by its own backdrop. A tile (solid artwork,
 * even when inset in a margin) fills the avatar; a mark (shape on transparent or white) is trimmed and stays padded.
 */

/**
 * @typedef {object} LogoGrid A logo reduced to a small RGBA sample.
 * @property {number} width - Sample width in pixels.
 * @property {number} height - Sample height in pixels.
 * @property {Uint8ClampedArray} data - Four bytes per pixel (red, green, blue, alpha), row by row.
 */

/**
 * @typedef {Uint8ClampedArray} Pixel Four channel values (red, green, blue, alpha), each 0 to 255.
 */

/**
 * @typedef {object} Bounds A box of sample pixels, edges included.
 * @property {number} left - First column.
 * @property {number} right - Last column.
 * @property {number} top - First row.
 * @property {number} bottom - Last row.
 */

/**
 * @typedef {object} Backdrop What surrounds a logo's artwork.
 * @property {"transparent" | "white" | "own"} type - The kind of surround.
 * @property {string} [backingColor] - For "own", the average edge color as a CSS color.
 */

/**
 * @typedef {object} SampleFit How a logo sits in its avatar, in terms of the sample.
 * @property {"tile" | "mark"} kind - A tile of solid artwork, or a free-standing mark.
 * @property {boolean} fills - Whether the logo fills the whole avatar.
 * @property {string} backing - CSS color put behind the logo, or "" for the default.
 * @property {Bounds | null} bounds - The artwork's box, or null when the whole image is used.
 */

const SAMPLE_SIZE = 64;
const OUTPUT_SIZE = 256;
const FAINT_ALPHA = 24;
const VISIBLE_ALPHA = 128;
const SOLID_ALPHA = 200;
const NEAR_WHITE = 235;
const DOMINANT_SHARE = 0.5;
const EDGE_GAP_SHARE = 0.05;
const SOLID_EDGE_SHARE = 0.9;
const SOLID_BODY_SHARE = 0.5;
const BODY_INSET_SHARE = 0.08;
const SOLID_AREA_SHARE = 0.6;
const UNBROKEN_RIM_SHARE = 0.97;
const LIGHT_MARK_SHARE = 0.85;
const MAX_SQUARE_SKEW = 1.15;
const MIN_TRIM_SHARE = 0.03;
const MAX_REMEMBERED_LOGOS = 200;
const DARK_BACKING = "#111827";

const rememberedFits = new Map();

/**
 * Reads a logo as a small RGBA grid that keeps its proportions, or null when unreadable.
 * @param {HTMLImageElement} image - A loaded logo.
 * @returns {LogoGrid | null} The sample, or null when the canvas is unavailable or tainted.
 */
function readLogoGrid(image) {
  const ratio = SAMPLE_SIZE / Math.max(image.naturalWidth, image.naturalHeight);
  const width = Math.max(1, Math.round(image.naturalWidth * ratio));
  const height = Math.max(1, Math.round(image.naturalHeight * ratio));
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) return null;
  try {
    context.drawImage(image, 0, 0, width, height);
    return { width, height, data: context.getImageData(0, 0, width, height).data };
  } catch {
    return null;
  }
}

/**
 * Reads one pixel of a sample.
 * @param {LogoGrid} grid - The sample.
 * @param {number} x - Column.
 * @param {number} y - Row.
 * @returns {Pixel} The pixel's red, green, blue, and alpha values.
 */
function pixelAt({ width, data }, x, y) {
  const offset = (y * width + x) * 4;
  return data.subarray(offset, offset + 4);
}

const isTransparent = (pixel) => pixel[3] < FAINT_ALPHA;
/**
 * Tells whether a pixel is close to white in every color channel.
 * @param {Pixel} pixel - The pixel to test.
 * @returns {boolean} True for near-white.
 */
const isNearWhite = ([red, green, blue]) => Math.min(red, green, blue) >= NEAR_WHITE;
const isSolidArtwork = (pixel) => pixel[3] > SOLID_ALPHA && !isNearWhite(pixel);

/**
 * Lists the pixels along the sample's outer edge.
 * @param {LogoGrid} grid - The sample.
 * @returns {Pixel[]} Every edge pixel once.
 */
function perimeterPixels(grid) {
  const pixels = [];
  for (let x = 0; x < grid.width; x += 1) pixels.push(pixelAt(grid, x, 0), pixelAt(grid, x, grid.height - 1));
  for (let y = 1; y < grid.height - 1; y += 1) pixels.push(pixelAt(grid, 0, y), pixelAt(grid, grid.width - 1, y));
  return pixels;
}

/**
 * Averages the colors of some pixels.
 * @param {Pixel[]} pixels - The pixels to average; none gives black.
 * @returns {string} The average as a CSS `rgb()` color.
 */
function averageColor(pixels) {
  const totals = [0, 0, 0];
  pixels.forEach((pixel) =>
    totals.forEach((_, channel) => {
      totals[channel] += pixel[channel];
    }),
  );
  const [red, green, blue] = totals.map((total) => Math.round(total / (pixels.length || 1)));
  return `rgb(${red}, ${green}, ${blue})`;
}

/**
 * Names what surrounds the artwork: "transparent", "white", or "own" when the
 * logo's edges are its own painted background, which must never be trimmed.
 * Any gap in the edge rules out "own": rounded tiles and letters touching the
 * image bounds both leave gaps, and only shape analysis can tell them apart.
 * @param {LogoGrid} grid - The sample.
 * @returns {Backdrop} The surround and, for a painted background, its average color.
 */
function classifyBackdrop(grid) {
  const perimeter = perimeterPixels(grid);
  const painted = perimeter.filter((pixel) => !isTransparent(pixel));
  if (1 - painted.length / perimeter.length >= EDGE_GAP_SHARE) return { type: "transparent" };
  const isWhite = painted.filter(isNearWhite).length / perimeter.length >= DOMINANT_SHARE;
  return isWhite ? { type: "white" } : { type: "own", backingColor: averageColor(painted) };
}

/**
 * Finds the box around pixels accepted by a predicate.
 * @param {LogoGrid} grid - The sample.
 * @param {(pixel: Pixel) => boolean} isContent - Tells whether a pixel belongs to the artwork.
 * @returns {Bounds | null} The smallest box holding every accepted pixel, or null when there are none.
 */
function findBounds(grid, isContent) {
  const bounds = { left: grid.width, right: -1, top: grid.height, bottom: -1 };
  for (let y = 0; y < grid.height; y += 1) {
    for (let x = 0; x < grid.width; x += 1) {
      if (!isContent(pixelAt(grid, x, y))) continue;
      bounds.left = Math.min(bounds.left, x);
      bounds.right = Math.max(bounds.right, x);
      bounds.top = Math.min(bounds.top, y);
      bounds.bottom = Math.max(bounds.bottom, y);
    }
  }
  return bounds.right < 0 ? null : bounds;
}

/**
 * Measures a box of sample pixels.
 * @param {Bounds} bounds - The box.
 * @returns {{ width: number, height: number }} Its size in pixels.
 */
function boundsSize({ left, right, top, bottom }) {
  return { width: right - left + 1, height: bottom - top + 1 };
}

/**
 * Tells whether a size is close enough to square to fill the avatar.
 * @param {{ width: number, height: number }} size - Width and height of the artwork.
 * @returns {boolean} True when the longer side is within the allowed skew of the shorter.
 */
function isNearlySquare({ width, height }) {
  return Math.max(width, height) / Math.min(width, height) <= MAX_SQUARE_SKEW;
}

/**
 * Samples the middle of each side at an inset, so rounded corners do not count against a tile.
 * @param {LogoGrid} grid - The sample.
 * @param {Bounds} bounds - The artwork's box.
 * @param {number} inset - How many pixels inside each side to sample.
 * @returns {Pixel[]} The pixels at the middle half of each side, inset from the edge.
 */
function edgeSamples(grid, { left, right, top, bottom }, inset) {
  const quarterWidth = Math.floor((right - left) / 4);
  const quarterHeight = Math.floor((bottom - top) / 4);
  const insetTop = Math.min(top + inset, bottom);
  const insetBottom = Math.max(bottom - inset, top);
  const insetLeft = Math.min(left + inset, right);
  const insetRight = Math.max(right - inset, left);
  const samples = [];
  for (let x = left + quarterWidth; x <= right - quarterWidth; x += 1) {
    samples.push(pixelAt(grid, x, insetTop), pixelAt(grid, x, insetBottom));
  }
  for (let y = top + quarterHeight; y <= bottom - quarterHeight; y += 1) {
    samples.push(pixelAt(grid, insetLeft, y), pixelAt(grid, insetRight, y));
  }
  return samples;
}

/**
 * Measures how much of a set of pixels is solid artwork.
 * @param {Pixel[]} samples - Pixels to test.
 * @returns {number} The share of solid pixels, from 0 to 1.
 */
const solidShare = (samples) => samples.filter(isSolidArtwork).length / samples.length;

/**
 * Requires solid artwork past the rim, so an outlined frame is not mistaken for a tile.
 * @param {LogoGrid} grid - The sample.
 * @param {Bounds} bounds - The artwork's box.
 * @returns {boolean} True when the box is solid at its rim and just inside it.
 */
function isSolidTile(grid, bounds) {
  const { width, height } = boundsSize(bounds);
  const bodyInset = Math.max(1, Math.round(Math.min(width, height) * BODY_INSET_SHARE));
  return (
    solidShare(edgeSamples(grid, bounds, 1)) >= SOLID_EDGE_SHARE &&
    solidShare(edgeSamples(grid, bounds, bodyInset)) >= SOLID_BODY_SHARE
  );
}

/**
 * Separates a filled tile from a bold mark whose strokes merely reach its
 * bounds: the backdrop shows through a mark's gaps and cuts across its rim.
 * @param {LogoGrid} grid - The sample.
 * @param {Bounds} bounds - The artwork's box.
 * @returns {boolean} True when the rim is unbroken and the box is mostly solid.
 */
function isFilledShape(grid, bounds) {
  if (solidShare(edgeSamples(grid, bounds, 1)) < UNBROKEN_RIM_SHARE) return false;
  const { left, right, top, bottom } = bounds;
  let solid = 0;
  for (let y = top; y <= bottom; y += 1) {
    for (let x = left; x <= right; x += 1) {
      if (isSolidArtwork(pixelAt(grid, x, y))) solid += 1;
    }
  }
  const { width, height } = boundsSize(bounds);
  return solid / (width * height) >= SOLID_AREA_SHARE;
}

/**
 * Picks a backing that keeps a mark visible: white marks vanish on the default white tile.
 * @param {LogoGrid} grid - The sample.
 * @param {Bounds} bounds - The mark's box.
 * @param {Backdrop} backdrop - What surrounds the mark.
 * @returns {string} A dark CSS color for a mostly white mark, otherwise "" for the default backing.
 */
function markBacking(grid, bounds, backdrop) {
  if (backdrop.type === "white") return "";
  const visible = [];
  for (let y = bounds.top; y <= bounds.bottom; y += 1) {
    for (let x = bounds.left; x <= bounds.right; x += 1) {
      const pixel = pixelAt(grid, x, y);
      if (pixel[3] >= VISIBLE_ALPHA) visible.push(pixel);
    }
  }
  return visible.filter(isNearWhite).length / (visible.length || 1) >= LIGHT_MARK_SHARE ? DARK_BACKING : "";
}

/**
 * Fits a logo that has its own painted background.
 * @param {LogoGrid} grid - The sample.
 * @param {Backdrop} backdrop - The background, with its average color.
 * @returns {SampleFit} A tile when the whole image is solid, otherwise an untrimmed mark.
 */
function ownBackgroundFit(grid, backdrop) {
  const whole = { left: 0, right: grid.width - 1, top: 0, bottom: grid.height - 1 };
  if (!isSolidTile(grid, whole)) return { kind: "mark", fills: false, backing: "", bounds: null };
  const fills = isNearlySquare(grid);
  return { kind: "tile", fills, backing: fills ? "" : backdrop.backingColor, bounds: null };
}

/**
 * Classifies artwork on a removable backdrop as a solid tile or a free-standing mark.
 * @param {LogoGrid} grid - The sample.
 * @param {Backdrop} backdrop - The transparent or white surround.
 * @returns {SampleFit} The fit, with the artwork's box when it can be trimmed.
 */
function backdropFit(grid, backdrop) {
  const isFaintContent =
    backdrop.type === "white"
      ? (pixel) => pixel[3] >= FAINT_ALPHA && !isNearWhite(pixel)
      : (pixel) => pixel[3] >= FAINT_ALPHA;
  const isSolidContent = backdrop.type === "white" ? isFaintContent : (pixel) => pixel[3] >= VISIBLE_ALPHA;
  const solidBounds = findBounds(grid, isSolidContent);
  if (!solidBounds) return { kind: "mark", fills: false, backing: "", bounds: null };
  if (isSolidTile(grid, solidBounds) && isFilledShape(grid, solidBounds)) {
    const fills = isNearlySquare(boundsSize(solidBounds));
    const backing = fills ? "" : averageColor(edgeSamples(grid, solidBounds, 1));
    return { kind: "tile", fills, backing, bounds: solidBounds };
  }
  const bounds = findBounds(grid, isFaintContent);
  return { kind: "mark", fills: false, backing: markBacking(grid, solidBounds, backdrop), bounds };
}

/**
 * Measures how a loaded logo should sit in its avatar.
 *
 * @param {HTMLImageElement} image - A loaded logo.
 * @returns {{kind: string, fills: boolean, backing: string, crop: ?{left: number, top: number, width: number, height: number}}|null}
 *   The fit, with `crop` in fractions of the image as `{left, top, width, height}` or null for no trim, or null when
 *   unreadable.
 */
export function measureLogoFit(image) {
  if (!image.naturalWidth || !image.naturalHeight) return null;
  const grid = readLogoGrid(image);
  if (!grid) return null;
  const backdrop = classifyBackdrop(grid);
  const { bounds, ...fit } = backdrop.type === "own" ? ownBackgroundFit(grid, backdrop) : backdropFit(grid, backdrop);
  return { ...fit, crop: bounds ? cropFractions(grid, bounds) : null };
}

/**
 * Converts sample bounds to image fractions, dropping trims too small to matter.
 * @param {LogoGrid} grid - The sample.
 * @param {Bounds} bounds - The artwork's box.
 * @returns {{ left: number, top: number, width: number, height: number } | null} The box as fractions of the image, or
 *   null when trimming would change almost nothing.
 */
function cropFractions(grid, bounds) {
  const left = bounds.left / grid.width;
  const top = bounds.top / grid.height;
  const right = (bounds.right + 1) / grid.width;
  const bottom = (bounds.bottom + 1) / grid.height;
  const trimmed = Math.max(left, top, 1 - right, 1 - bottom);
  return trimmed < MIN_TRIM_SHARE ? null : { left, top, width: right - left, height: bottom - top };
}

/**
 * Redraws a logo without its margin, or returns null when the browser refuses.
 * The whole image is drawn at an offset because SVG source rectangles are unreliable.
 * @param {HTMLImageElement} image - A loaded logo.
 * @param {{ left: number, top: number, width: number, height: number }} crop - The part to keep, as fractions of the image.
 * @returns {string | null} The cropped image as a PNG data URL, or null.
 */
function cropLogo(image, crop) {
  const ratio = OUTPUT_SIZE / Math.max(crop.width * image.naturalWidth, crop.height * image.naturalHeight);
  const drawnWidth = image.naturalWidth * ratio;
  const drawnHeight = image.naturalHeight * ratio;
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(crop.width * drawnWidth));
  canvas.height = Math.max(1, Math.round(crop.height * drawnHeight));
  try {
    canvas.getContext("2d").drawImage(image, -crop.left * drawnWidth, -crop.top * drawnHeight, drawnWidth, drawnHeight);
    return canvas.toDataURL("image/png");
  } catch {
    return null;
  }
}

/**
 * Remembers a logo's fit, forgetting the oldest one when the memory is full.
 * @param {string} source - The logo's address.
 * @param {ApiRecord} fit - The fit to remember.
 */
function rememberFit(source, fit) {
  if (rememberedFits.size >= MAX_REMEMBERED_LOGOS) rememberedFits.delete(rememberedFits.keys().next().value);
  rememberedFits.set(source, fit);
}

/**
 * Returns a logo's fit, measuring each source once across avatar re-renders.
 * @param {HTMLImageElement} image - A loaded logo.
 * @returns {ApiRecord | null} The fit with its cropped image, or null when the logo cannot be measured.
 */
function resolveLogoFit(image) {
  const source = image.currentSrc || image.src;
  if (rememberedFits.has(source)) return rememberedFits.get(source);
  const fit = measureLogoFit(image);
  if (fit) rememberFit(source, { ...fit, croppedSrc: fit.crop ? cropLogo(image, fit.crop) : null });
  return rememberedFits.get(source) || null;
}

/**
 * Applies a logo's fit once; the cropped redraw fires `load` again and is ignored.
 *
 * @param {HTMLImageElement} image - A loaded logo.
 */
export function applyLogoFit(image) {
  if (image.dataset.logoFitted) return;
  image.dataset.logoFitted = "true";
  const fit = resolveLogoFit(image);
  if (!fit) return;
  image.classList.add(fit.kind === "tile" ? "company-logo-tile" : "company-logo-mark");
  image.classList.toggle("company-logo-fills", fit.fills);
  if (fit.backing) image.style.setProperty("--logo-backing", fit.backing);
  if (!fit.croppedSrc) return;
  image.dataset.logoSource = image.getAttribute("src");
  image.src = fit.croppedSrc;
}

/** Forgets measured logos. */
export function resetLogoFits() {
  rememberedFits.clear();
}
