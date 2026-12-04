import { PHOTO_STAMP_GLYPHS } from "./photoStampGlyphs.generated";

const BAND_COLOR = "#0C3060";
const BAND_OPACITY = 0.8;
const RULE_COLOR = "#24A8D8";
const TEXT_COLOR = "#ffffff";
/** Font size as a share of the image width, before any fitting. */
const FONT_WIDTH_RATIO = 0.019;
const MIN_FONT_SIZE = 12;
/** The band never takes more than this share of the photo's height. */
const MAX_BAND_HEIGHT_RATIO = 0.35;
const LINE_HEIGHT_EM = 1.4;
const PADDING_EM = 0.7;
/** A map smaller than this is only a smudge, so the stamp leaves it out. */
const MIN_MAP_SIDE = 64;

/** Where the mini map goes inside the band, in whole pixels. */
export interface PhotoStampMapBox {
  left: number;
  top: number;
  side: number;
}

/** Trims float noise so the SVG stays small. */
const formatNumber = (value: number, digits = 2): string =>
  Number(value.toFixed(digits)).toString();

const lineAdvanceUnits = (line: string): number =>
  [...line].reduce(
    (sum, character) =>
      sum +
      (PHOTO_STAMP_GLYPHS.glyphs[character] ?? PHOTO_STAMP_GLYPHS.glyphs["?"])
        .advanceWidth,
    0
  );

/**
 * SVG for the stamp band drawn along the bottom of a photo of `width` x `height`
 * pixels: a dark navy panel with a thin cyan rule on top and one
 * line of white text per entry in `lines`.
 *
 * Contains no `<text>`: it is rasterised on the image function, which has no
 * fonts installed, so every character is a `<path>` outline from the
 * pre-extracted glyph table. Text scales with the photo's width, and is shrunk
 * when a line would run off the edge or the band would cover too much of a
 * short photo. A character the table lacks draws as "?" rather than a gap.
 *
 * With `withMap` the band keeps a square slot at its left edge, as tall as the
 * text block, and the text moves right of it. The slot is returned as `mapBox`
 * for the caller to draw the map picture into whole (it carries its own
 * attribution, so it is never cropped); it is `null` when no map was asked for
 * or the photo is too small for one to be readable.
 */
export const renderPhotoStampSvg = ({
  width,
  height,
  lines,
  withMap = false,
}: {
  width: number;
  height: number;
  lines: readonly string[];
  withMap?: boolean;
}): {
  svg: string;
  bandHeight: number;
  fontSize: number;
  mapBox: PhotoStampMapBox | null;
} => {
  const { unitsPerEm, glyphs } = PHOTO_STAMP_GLYPHS;
  const baseSize = Math.max(MIN_FONT_SIZE, width * FONT_WIDTH_RATIO);
  const widestUnits = Math.max(0, ...lines.map(lineAdvanceUnits));
  const baseBand =
    lines.length * baseSize * LINE_HEIGHT_EM + 2 * baseSize * PADDING_EM;
  // The map slot is as tall as the text block and sits one padding from the
  // text, so it takes this much of the width before any text is drawn.
  const baseMapOffset = withMap
    ? baseSize * (lines.length * LINE_HEIGHT_EM + PADDING_EM)
    : 0;
  const fitToWidth =
    widestUnits > 0
      ? Math.min(
          1,
          (width - 2 * baseSize * PADDING_EM - baseMapOffset) /
            ((widestUnits * baseSize) / unitsPerEm)
        )
      : 1;
  const fitToHeight = Math.min(1, (height * MAX_BAND_HEIGHT_RATIO) / baseBand);
  const fontSize = baseSize * Math.max(0.1, Math.min(fitToWidth, fitToHeight));

  const padding = fontSize * PADDING_EM;
  const lineHeight = fontSize * LINE_HEIGHT_EM;
  const bandHeight = lines.length * lineHeight + 2 * padding;
  const bandTop = height - bandHeight;
  const scale = fontSize / unitsPerEm;
  // The baseline sits where a line's cap height is centred in its line box.
  const capHeightPx = PHOTO_STAMP_GLYPHS.capHeight * scale;
  const mapSide = Math.floor(bandHeight - 2 * padding);
  const mapBox: PhotoStampMapBox | null =
    withMap && mapSide >= MIN_MAP_SIDE
      ? {
          left: Math.round(padding),
          top: Math.round(bandTop + padding),
          side: mapSide,
        }
      : null;
  const textLeft = padding + (mapBox ? mapBox.side + padding : 0);

  const text = lines
    .map((line, index) => {
      const baseline =
        bandTop + padding + index * lineHeight + (lineHeight + capHeightPx) / 2;
      let cursor = 0;
      const paths = [...line]
        .map((character) => {
          const glyph = glyphs[character] ?? glyphs["?"];
          const offset = cursor;
          cursor += glyph.advanceWidth;
          return glyph.d
            ? `<path transform="translate(${formatNumber(offset, 1)} 0)" d="${glyph.d}"/>`
            : "";
        })
        .join("");
      return `<g transform="translate(${formatNumber(textLeft)} ${formatNumber(baseline)}) scale(${formatNumber(scale, 6)})">${paths}</g>`;
    })
    .join("");

  const ruleHeight = Math.max(2, fontSize * 0.12);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}"><rect x="0" y="${formatNumber(bandTop)}" width="${width}" height="${formatNumber(bandHeight)}" fill="${BAND_COLOR}" fill-opacity="${BAND_OPACITY}"/><rect x="0" y="${formatNumber(bandTop)}" width="${width}" height="${formatNumber(ruleHeight)}" fill="${RULE_COLOR}"/><g fill="${TEXT_COLOR}">${text}</g></svg>`;
  return { svg, bandHeight, fontSize, mapBox };
};
