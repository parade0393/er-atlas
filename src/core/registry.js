/* ============================================================================
 * 2. EXTENSIBLE MERMAID DIAGRAM ENGINE REGISTRY
 *
 * To add a new Mermaid diagram type (e.g. flowchart / sequenceDiagram /
 * classDiagram / mindmap / gantt), implement the engine contract below and
 * call registerDiagramEngine(engine):
 *   - type, badge, label, keywords, syntaxHint
 *   - supportsDirection, defaultDirection, edgeLabelOptionText, searchPlaceholder
 *   - match(code), findRawStart(text), detectDirection(code)
 *   - parse(code), computeMetrics(model, opts), computeLayout(model, metrics, dir, opts)
 *   - computeBounds(model, positions, metrics, dir, opts)
 *   - renderSvg({ model, positions, metrics, direction, opts, palette, focusNode, focusEdge, forExport })
 *   - getStatsText(model), getSearchItems(model)
 *   - getNodeFocusText(model, nodeId), getEdgeHoverText(model, edgeId)
 *   - renderLegendHtml(), renderExportHeaderRight(ctx)
 *   - optional: onNodeDrag(model, nodeId, newPos, prevPos, positions)
 * ========================================================================== */
export const DIAGRAM_ENGINES = [];

export function registerDiagramEngine(engine) {
  DIAGRAM_ENGINES.push(engine);
}

export function findEngineForCode(code) {
  const clean = code.replace(/^﻿/, '');
  for (const engine of DIAGRAM_ENGINES) {
    if (engine.match(clean)) return engine;
  }
  return null;
}

export function getSupportedTypesSummary() {
  return DIAGRAM_ENGINES.map(e => e.syntaxHint || e.keywords[0]).join(' / ');
}

export function canHandleClipboardText(text) {
  if (!text) return false;
  const fenceRegex = /```mermaid[^\n]*\n([\s\S]*?)```/gi;
  let m;
  while ((m = fenceRegex.exec(text)) !== null) {
    if (findEngineForCode(m[1].trim())) return true;
  }
  return DIAGRAM_ENGINES.some(e => e.findRawStart(text) >= 0);
}

export function extractDiagramsFromText(rawText, fallbackTitle = '未命名图表') {
  const text = rawText.replace(/\r\n/g, '\n').trim();
  const headingMatch = text.match(/^#\s+(.+)$/m);
  const docHeading = headingMatch ? headingMatch[1].trim() : fallbackTitle;

  const diagrams = [];
  const unsupportedHeaders = new Set();
  const fenceRegex = /```mermaid[^\n]*\n([\s\S]*?)```/gi;
  let m;
  let idx = 1;
  while ((m = fenceRegex.exec(text)) !== null) {
    const code = m[1].trim();
    const engine = findEngineForCode(code);
    if (engine) {
      const before = text.slice(0, m.index);
      const headings = [...before.matchAll(/^#{1,4}\s+(.+)$/gm)];
      const localTitle = headings.length ? headings[headings.length - 1][1].trim() : `${docHeading} #${idx}`;
      diagrams.push({
        type: engine.type,
        engine,
        title: idx === 1 && !headings.length ? docHeading : localTitle,
        code
      });
      idx++;
    } else {
      const firstLine = (code.split('\n').map(l => l.trim()).find(l => l && !l.startsWith('%%')) || '').split(/\s+/)[0];
      if (firstLine) unsupportedHeaders.add(firstLine);
    }
  }

  if (diagrams.length > 0) {
    if (diagrams.length === 1) {
      diagrams[0].title = docHeading;
    }
    return diagrams;
  }

  // Raw Mermaid snippet without markdown fences: pick earliest matched engine
  let best = null;
  for (const engine of DIAGRAM_ENGINES) {
    const start = engine.findRawStart(text);
    if (start >= 0 && (!best || start < best.start)) {
      best = { engine, start };
    }
  }
  if (best) {
    return [{
      type: best.engine.type,
      engine: best.engine,
      title: docHeading,
      code: text.slice(best.start)
    }];
  }

  if (unsupportedHeaders.size > 0) {
    throw new Error(`检测到暂未支持的 Mermaid 图表类型（${[...unsupportedHeaders].join('、')}），当前支持：${getSupportedTypesSummary()}。`);
  }
  throw new Error(`未检测到受支持的 Mermaid 图表定义，当前支持：${getSupportedTypesSummary()}。`);
}
