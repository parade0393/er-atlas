let measureCtx = null;
if (typeof document !== 'undefined') {
  const measureCanvas = document.createElement('canvas');
  measureCtx = measureCanvas.getContext('2d');
}
const widthCache = new Map();

export function measureText(text, font) {
  if (!text) return 0;
  const key = font + '||' + text;
  if (widthCache.has(key)) return widthCache.get(key);
  let w;
  if (measureCtx) {
    measureCtx.font = font;
    w = measureCtx.measureText(text).width;
  } else {
    // Fallback width estimate for Node unit tests without DOM Canvas
    w = [...text].reduce((acc, ch) => acc + (ch.charCodeAt(0) > 255 ? 13 : 7.5), 0);
  }
  widthCache.set(key, w);
  return w;
}

export const FONT_SANS = '"PingFang SC", "Microsoft YaHei UI", "Noto Sans SC", sans-serif';
export const FONT_MONO = '"JetBrains Mono", "Cascadia Code", Consolas, monospace';

// Subtle architectural accent palette (harmonious, muted editorial tones)
export const ACCENT_PALETTE = [
  '#2B6CB0', // slate blue
  '#0F766E', // deep teal
  '#B45309', // ochre amber
  '#4338CA', // indigo
  '#9D174D', // plum rose
  '#1D4ED8', // cobalt
  '#047857', // pine emerald
  '#C2410C', // vermilion
];

export function escapeXml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

export function evalCubic(p0, p1, p2, p3, t) {
  const mt = 1 - t;
  return {
    x: mt*mt*mt*p0.x + 3*mt*mt*t*p1.x + 3*mt*t*t*p2.x + t*t*t*p3.x,
    y: mt*mt*mt*p0.y + 3*mt*mt*t*p1.y + 3*mt*t*t*p2.y + t*t*t*p3.y
  };
}

export function sideNormal(side) {
  if (side === 'right') return { x: 1, y: 0 };
  if (side === 'left') return { x: -1, y: 0 };
  if (side === 'bottom') return { x: 0, y: 1 };
  return { x: 0, y: -1 };
}

export function getNodeRect(id, positions, metricsMap) {
  const pos = positions.get(id);
  const m = metricsMap.get(id);
  return {
    x: pos.x,
    y: pos.y,
    w: m.width,
    h: m.height,
    cx: pos.x + m.width / 2,
    cy: pos.y + m.height / 2
  };
}
