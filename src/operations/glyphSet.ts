/** One glyph outline in font units, y pointing down, origin on the baseline. */
export interface Glyph {
  advanceWidth: number;
  d: string;
}

/**
 * Pre-extracted font outlines, so SVG text draws on a server with no fonts
 * installed.
 */
export interface GlyphSet {
  unitsPerEm: number;
  capHeight: number;
  glyphs: Record<string, Glyph>;
}
