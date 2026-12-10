/**
 * Pre-Rasterized JetBrains Mono Glyph Texture Atlas for GPU-accelerated Canvas2D blitting.
 * Eliminates per-frame CPU text shaping (`fillText`) and DOM text overlay churn on tick/crosshair updates.
 */

export const MONO_FONT_STACK =
  '"JetBrains Mono", "IBM Plex Mono", "SFMono-Regular", Menlo, Monaco, Consolas, monospace';

const ATLAS_CHARS: string[] = [];
for (let code = 32; code <= 126; code++) {
  ATLAS_CHARS.push(String.fromCharCode(code));
}
ATLAS_CHARS.push('·', '—', '±');

const CHAR_INDEX = new Map<string, number>();
ATLAS_CHARS.forEach((ch, idx) => CHAR_INDEX.set(ch, idx));

interface AtlasSheet {
  canvas: HTMLCanvasElement;
  dpr: number;
  fontSize: number;
  advanceW: number;
  cellW: number;
  cellH: number;
  baselineOffset: number;
  cols: number;
}

const ATLAS_CACHE = new Map<string, AtlasSheet>();
let fontListenerBound = false;

export function clearGlyphAtlasCache(): void {
  ATLAS_CACHE.clear();
}

export function bindGlyphAtlasFontSync(onFontReady: () => void): () => void {
  if (typeof document === 'undefined' || !('fonts' in document)) {
    return () => {};
  }
  let cancelled = false;
  const trigger = () => {
    if (cancelled) return;
    clearGlyphAtlasCache();
    onFontReady();
  };

  void document.fonts.ready.then(trigger);

  if (!fontListenerBound && typeof document.fonts.addEventListener === 'function') {
    fontListenerBound = true;
    document.fonts.addEventListener('loadingdone', () => {
      clearGlyphAtlasCache();
    });
  }

  return () => {
    cancelled = true;
  };
}

function getOrCreateAtlas(
  fontSize: number,
  bold: boolean,
  color: string,
  dpr: number
): AtlasSheet | null {
  if (typeof document === 'undefined') return null;
  const key = `${fontSize}:${bold ? '700' : '500'}:${color}:${dpr.toFixed(2)}`;
  const cached = ATLAS_CACHE.get(key);
  if (cached) return cached;

  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  const fontSpec = `${bold ? '700' : '500'} ${fontSize}px ${MONO_FONT_STACK}`;
  ctx.font = fontSpec;

  const sampleWidth = ctx.measureText('0000000000').width / 10;
  const advanceW = Math.max(4, Math.ceil(sampleWidth * 100) / 100);
  const cellW = Math.ceil(advanceW + 2);
  const cellH = Math.ceil(fontSize * 1.45);
  const baselineOffset = Math.round(fontSize * 1.05);
  const cols = 16;
  const rows = Math.ceil(ATLAS_CHARS.length / cols);

  canvas.width = Math.max(1, Math.ceil(cols * cellW * dpr));
  canvas.height = Math.max(1, Math.ceil(rows * cellH * dpr));

  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.font = fontSpec;
  ctx.textBaseline = 'alphabetic';
  ctx.textAlign = 'left';
  ctx.fillStyle = color;

  for (let i = 0; i < ATLAS_CHARS.length; i++) {
    const col = i % cols;
    const row = Math.floor(i / cols);
    const x = col * cellW;
    const y = row * cellH + baselineOffset;
    ctx.fillText(ATLAS_CHARS[i], x, y);
  }

  const sheet: AtlasSheet = {
    canvas,
    dpr,
    fontSize,
    advanceW,
    cellW,
    cellH,
    baselineOffset,
    cols,
  };

  // Cap cache size cleanly to prevent unbounded memory growth across theme toggles
  if (ATLAS_CACHE.size > 64) {
    const oldestKey = ATLAS_CACHE.keys().next().value;
    if (oldestKey) ATLAS_CACHE.delete(oldestKey);
  }
  ATLAS_CACHE.set(key, sheet);
  return sheet;
}

export interface DrawAtlasTextOptions {
  fontSize?: number;
  bold?: boolean;
  color: string;
  dpr?: number;
  align?: 'left' | 'right';
}

/**
 * Draws monospace text onto Canvas2D using pre-rasterized JetBrains Mono glyph sprites.
 * Falls back cleanly to native fillText only for out-of-atlas Unicode glyphs.
 */
export function drawAtlasText(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  baselineY: number,
  opts: DrawAtlasTextOptions
): number {
  const fontSize = opts.fontSize ?? 10;
  const bold = opts.bold ?? false;
  const dpr = opts.dpr ?? (typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1);
  const sheet = getOrCreateAtlas(fontSize, bold, opts.color, dpr);

  if (!sheet) {
    ctx.save();
    ctx.font = `${bold ? '700' : '500'} ${fontSize}px ${MONO_FONT_STACK}`;
    ctx.fillStyle = opts.color;
    ctx.textAlign = opts.align === 'right' ? 'right' : 'left';
    ctx.fillText(text, x, baselineY);
    ctx.restore();
    return text.length * fontSize * 0.6;
  }

  const totalWidth = text.length * sheet.advanceW;
  let cursorX = opts.align === 'right' ? x - totalWidth : x;
  const topY = Math.round(baselineY - sheet.baselineOffset);

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    const idx = CHAR_INDEX.get(ch);
    if (idx === undefined) {
      ctx.save();
      ctx.font = `${bold ? '700' : '500'} ${fontSize}px ${MONO_FONT_STACK}`;
      ctx.fillStyle = opts.color;
      ctx.fillText(ch, cursorX, baselineY);
      ctx.restore();
      cursorX += sheet.advanceW;
      continue;
    }

    const col = idx % sheet.cols;
    const row = Math.floor(idx / sheet.cols);
    const sx = col * sheet.cellW * sheet.dpr;
    const sy = row * sheet.cellH * sheet.dpr;
    const sw = sheet.cellW * sheet.dpr;
    const sh = sheet.cellH * sheet.dpr;

    ctx.drawImage(
      sheet.canvas,
      sx,
      sy,
      sw,
      sh,
      Math.round(cursorX),
      topY,
      sheet.cellW,
      sheet.cellH
    );
    cursorX += sheet.advanceW;
  }

  return totalWidth;
}

export function measureAtlasTextWidth(text: string, fontSize = 10, bold = false): number {
  if (typeof document === 'undefined') return text.length * fontSize * 0.6;
  const dpr = typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1;
  const sheet = getOrCreateAtlas(fontSize, bold, '#EEF2F7', dpr);
  if (!sheet) return text.length * fontSize * 0.6;
  return text.length * sheet.advanceW;
}
