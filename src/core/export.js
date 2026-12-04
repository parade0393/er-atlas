import { measureText, FONT_SANS, FONT_MONO, escapeXml } from './utils.js';

/**
 * Creates the full-canvas export controller (SVG / PNG 2x / PNG 3x / Transparent / Clipboard / Print).
 */
export function createExportController({
  state,
  getThemePalette,
  computeContentBounds,
  buildDiagramSvgContent,
  fitToScreen,
  showToast
}) {
  function buildStandaloneExportSvg({ transparent = false } = {}) {
    const pal = getThemePalette();
    const bounds = computeContentBounds();
    const pad = 48;
    const headerBarH = state.opts.exportHeader ? 54 : 0;

    const vbX = Math.floor(bounds.minX - pad);
    const vbY = Math.floor(bounds.minY - pad - headerBarH);
    const vbW = Math.ceil(bounds.width + pad * 2);
    const vbH = Math.ceil(bounds.height + pad * 2 + headerBarH);

    const bgRect = transparent
      ? ''
      : `<rect x="${vbX}" y="${vbY}" width="${vbW}" height="${vbH}" fill="${pal.bgCanvas}"/>`;

    let headerMarkup = '';
    if (state.opts.exportHeader) {
      const hx = vbX + pad;
      const hy = vbY + 34;
      const rightEdge = vbX + vbW - pad;
      const statsLabel = state.engine.getStatsText(state.model);
      const titleW = measureText(state.title, `700 18px ${FONT_SANS}`);
      const statsW = Math.ceil(measureText(statsLabel, `400 11px ${FONT_MONO}`));

      const rightMarkup = state.engine.renderExportHeaderRight
        ? state.engine.renderExportHeaderRight({
            palette: pal, rightEdge, hy, titleW, statsLabel, statsW, vbW, pad
          })
        : `<text x="${rightEdge}" y="${hy}" text-anchor="end" font-family='${FONT_MONO}' font-size="11" fill="${pal.inkMuted}">${escapeXml(statsLabel)}</text>`;

      headerMarkup = `
        <g class="export-header">
          <text x="${hx}" y="${hy}" font-family='${FONT_SANS}' font-size="18" font-weight="700" fill="${pal.inkPrimary}">${escapeXml(state.title)}</text>
          ${rightMarkup}
          <line x1="${hx}" y1="${hy + 14}" x2="${rightEdge}" y2="${hy + 14}" stroke="${pal.cardBorder}" stroke-width="1"/>
        </g>`;
    }

    const inner = buildDiagramSvgContent({ forExport: true });

    const svgStr = `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${vbW}" height="${vbH}" viewBox="${vbX} ${vbY} ${vbW} ${vbH}">
  ${bgRect}
  ${headerMarkup}
  ${inner}
</svg>`;

    return { svgStr, width: vbW, height: vbH };
  }

  function safeFilename(ext) {
    const fallback = state.engine ? `${state.engine.type}-diagram` : 'mermaid-diagram';
    const base = (state.title || fallback)
      .replace(/[\\/:*?"<>|]/g, '_')
      .replace(/\s+/g, '_')
      .slice(0, 60);
    return `${base}.${ext}`;
  }

  function triggerDownload(blob, filename) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function renderSvgToPngBlob(svgStr, width, height, scale) {
    return new Promise((resolve, reject) => {
      const svgBlob = new Blob([svgStr], { type: 'image/svg+xml;charset=utf-8' });
      const url = URL.createObjectURL(svgBlob);
      const img = new Image();
      img.onload = () => {
        try {
          const canvas = document.createElement('canvas');
          canvas.width = Math.round(width * scale);
          canvas.height = Math.round(height * scale);
          const ctx = canvas.getContext('2d');
          ctx.scale(scale, scale);
          ctx.drawImage(img, 0, 0, width, height);
          URL.revokeObjectURL(url);
          canvas.toBlob(blob => {
            if (blob) resolve(blob);
            else reject(new Error('生成 PNG 失败'));
          }, 'image/png');
        } catch (err) {
          URL.revokeObjectURL(url);
          reject(err);
        }
      };
      img.onerror = () => {
        URL.revokeObjectURL(url);
        reject(new Error('SVG 渲染为图片失败'));
      };
      img.src = url;
    });
  }

  async function handleExport(mode) {
    if (!state.model || !state.engine) {
      showToast('请先载入 Mermaid 图表');
      return;
    }
    try {
      if (mode === 'svg') {
        const { svgStr } = buildStandaloneExportSvg({ transparent: false });
        const blob = new Blob([svgStr], { type: 'image/svg+xml;charset=utf-8' });
        triggerDownload(blob, safeFilename('svg'));
        showToast('已导出 SVG 矢量图');
        return;
      }

      if (mode === 'print') {
        fitToScreen();
        setTimeout(() => window.print(), 60);
        return;
      }

      const transparent = mode === 'png-transparent';
      const scale = mode === 'png-3x' ? 3 : 2;
      const { svgStr, width, height } = buildStandaloneExportSvg({ transparent });
      const pngBlob = await renderSvgToPngBlob(svgStr, width, height, scale);

      if (mode === 'copy-png') {
        if (navigator.clipboard && window.ClipboardItem) {
          await navigator.clipboard.write([new ClipboardItem({ 'image/png': pngBlob })]);
          showToast(`高清${state.engine.label}已复制到剪贴板，可直接 Ctrl+V 粘贴`);
        } else {
          triggerDownload(pngBlob, safeFilename('png'));
          showToast('当前环境不支持剪贴板写入，已改为下载 PNG');
        }
        return;
      }

      const suffix = transparent ? '-transparent' : (scale === 3 ? '@3x' : '@2x');
      triggerDownload(pngBlob, safeFilename('png').replace(/\.png$/, `${suffix}.png`));
      showToast(`已导出 ${scale}× ${transparent ? '透明底 ' : ''}PNG 图片`);
    } catch (err) {
      console.error(err);
      showToast('导出失败：' + (err.message || err));
    }
  }

  return { buildStandaloneExportSvg, renderSvgToPngBlob, handleExport };
}
