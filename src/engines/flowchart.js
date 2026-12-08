import { escapeXml, measureText, FONT_SANS, evalCubic } from '../core/utils.js';
import { layoutLayeredGraph } from '../core/layout.js';
import { routeGraphEdges, buildArrowheadMarkup } from '../core/router.js';
import { registerDiagramEngine } from '../core/registry.js';
import { parseMermaidFlowchart } from '../core/flowchart-parser.js';

// Flowchart uses the same local SVG/export contract as ER and state diagrams.
// Shape outlines are shared by drawing and port intersection so arrows remain
// attached to diamonds, circles and sloping faces when nodes are dragged.
const FC_FONT_SIZE = 13;
const FC_SAFE_STYLE = new Set(['fill', 'stroke', 'stroke-width', 'stroke-dasharray', 'color', 'opacity', 'fill-opacity', 'stroke-opacity', 'font-size', 'font-weight', 'font-style']);

function fcStyle(style = {}) {
  return Object.fromEntries(Object.entries(style).filter(([key, value]) =>
    FC_SAFE_STYLE.has(key) && !/[<>"'{};\\]|url\s*\(|expression\s*\(|@/i.test(String(value))
  ));
}

function fcFontSize(style = {}) {
  return Math.min(48, Math.max(8, parseFloat(style['font-size']) || FC_FONT_SIZE));
}

function fcWrapText(value, maxWidth, font) {
  const lines = [];
  for (const explicitLine of String(value ?? '').split('\n')) {
    if (!explicitLine) { lines.push(''); continue; }
    const tokens = explicitLine.match(/[A-Za-z0-9_]+|\s+|./gu) || [];
    let line = '';
    for (const token of tokens) {
      if (measureText(line + token, font) <= maxWidth) { line += token; continue; }
      if (line.trim()) lines.push(line.trimEnd());
      line = '';
      if (measureText(token, font) <= maxWidth) { line = token.trimStart(); continue; }
      for (const ch of token) {
        if (line && measureText(line + ch, font) > maxWidth) { lines.push(line); line = ''; }
        line += ch;
      }
    }
    if (line || !lines.length) lines.push(line.trimEnd());
  }
  return lines.length ? lines : [''];
}

function fcNodeMetric(node) {
  const style = fcStyle(node.style);
  const fontSize = fcFontSize(style);
  const fontWeight = style['font-weight'] || '500';
  const fontStyle = style['font-style'] || 'normal';
  const font = `${fontStyle} ${fontWeight} ${fontSize}px ${FONT_SANS}`;
  const lines = fcWrapText(node.label || '', node.isGroup ? 420 : 280, font);
  const lineHeight = Math.ceil(fontSize * 1.5);
  const textWidth = Math.max(0, ...lines.map(line => measureText(line, font)));
  const textHeight = lines.length * lineHeight;
  let width = Math.max(90, textWidth + 40);
  let height = Math.max(48, textHeight + 26);
  let textOffsetY = 0;
  const shape = node.shape;
  if (shape === 'diamond') { width = Math.max(120, (textWidth + 28) * 2); height = Math.max(90, (textHeight + 18) * 2); }
  if (['hexagon', 'parallelogram', 'parallelogram-alt', 'trapezoid', 'trapezoid-alt', 'asymmetric', 'notched-pentagon', 'hourglass', 'bow-rect', 'manual-operation', 'sloped-trapezoid'].includes(shape)) width += 44;
  if (['circle', 'double-circle', 'framed-circle', 'crossed-circle', 'summary'].includes(shape)) {
    width = height = Math.max(76, Math.ceil(Math.hypot(textWidth, textHeight) + 38));
  }
  if (['small-circle', 'filled-circle'].includes(shape)) {
    width = height = node.label && node.label !== node.id ? Math.max(40, Math.ceil(Math.hypot(textWidth, textHeight) + 24)) : 28;
  }
  if (['cylinder', 'lined-cylinder', 'stored-data', 'document', 'documents', 'lined-document', 'tagged-document', 'paper-tape', 'flag'].includes(shape)) height += 20;
  if (shape === 'stored-data') width += 16;
  if (['document', 'documents', 'lined-document', 'tagged-document'].includes(shape)) textOffsetY = -5;
  if (shape === 'documents' || shape === 'stacked-rect') { width += 12; textOffsetY = 0; }
  if (shape === 'horizontal-cylinder') width += 24;
  if (['browser', 'console', 'folder'].includes(shape)) { height += 24; textOffsetY = 11; }
  if (shape === 'bucket') { width += 32; height += 24; }
  if (shape === 'person') { height += 52; textOffsetY = 22; }
  // These silhouettes narrow inside their bounding boxes. Size the usable
  // middle region, not just the outer width, to keep long/multiline labels in it.
  if (shape === 'hourglass') width = Math.max(width, (textWidth + 32) / 0.4);
  if (shape === 'bang') { width = Math.max(width + 80, (textWidth + 20) * 2.2); height = Math.max(height + 60, (textHeight + 16) * 2.2); }
  if (shape === 'bolt') { width = Math.max(width + 100, (textWidth + 40) / 0.6); height = Math.max(height + 48, (textHeight + 16) * 6); }
  if (['brace', 'brace-r', 'braces'].includes(shape)) width += 24;
  if (shape === 'triangle' || shape === 'flipped-triangle') { width = Math.max(120, textWidth * 2 + 46); height = Math.max(100, textHeight * 2 + 48); textOffsetY = height * (shape === 'triangle' ? 0.17 : -0.17); }
  if (shape === 'cloud') { width = Math.max(width + 60, (textWidth + 24) * 1.9); height = Math.max(height + 46, (textHeight + 16) * 1.9); }
  if (shape === 'manual-input' || shape === 'sloped-rect') { height += 16; textOffsetY = 5; }
  if (shape === 'internal-storage' || shape === 'divided-rect') height += 16;
  if (shape === 'fork' || shape === 'join') { width = Math.max(120, textWidth + 32); height = Math.max(14, textHeight + 14); }
  if (shape === 'text') { width = Math.max(20, textWidth + 16); height = textHeight + 12; }
  if (node.isGroup) { width = Math.max(180, textWidth + 48); height = 110; }
  return { width: Math.ceil(width), height: Math.ceil(height), lines, fontSize, fontWeight, fontStyle, lineHeight, textWidth, textHeight, textOffsetY, shape, style };
}

export function computeFlowchartMetrics(model, opts = {}) {
  const metrics = new Map(model.nodes.map(node => [node.id, fcNodeMetric(node)]));
  metrics.showEdgeLabels = opts.showEdgeLabels !== false;
  return metrics;
}

function fcDirection(value) {
  const direction = String(value || 'TB').toUpperCase();
  return direction === 'TD' ? 'TB' : direction;
}

function fcDepth(model, node) {
  let depth = 0;
  const seen = new Set();
  while (node && node.parentId && !seen.has(node.id)) {
    seen.add(node.id);
    depth++;
    node = model.nodeMap.get(node.parentId);
  }
  return depth;
}

function fcLabelMetric(edge) {
  const style = fcStyle(edge.style);
  const fontSize = Math.min(32, Math.max(8, parseFloat(style['font-size']) || 11.5));
  const fontWeight = style['font-weight'] || '500';
  const fontStyle = style['font-style'] || 'normal';
  const lines = fcWrapText(edge.label || '', 230, `${fontStyle} ${fontWeight} ${fontSize}px ${FONT_SANS}`);
  const lineHeight = Math.ceil(fontSize * 1.45);
  return {
    lines, fontSize, fontWeight, fontStyle, lineHeight,
    width: Math.ceil(Math.max(...lines.map(line => measureText(line, `${fontStyle} ${fontWeight} ${fontSize}px ${FONT_SANS}`)), 0) + 22),
    height: lines.length * lineHeight + 12
  };
}

export function computeFlowchartLayout(model, metrics, direction = model.direction || 'TB') {
  const groups = model.nodes.filter(node => node.isGroup).sort((a, b) => fcDepth(model, b) - fcDepth(model, a));
  const layoutScope = (ids, scopeId, scopeDirection) => {
    const idSet = new Set(ids);
    const localMetric = new Map(ids.map(id => [id, metrics.get(id)]));
    const directChild = (id) => {
      let node = model.nodeMap.get(id);
      const seen = new Set();
      while (node && !seen.has(node.id)) {
        if (idSet.has(node.id)) return node.id;
        seen.add(node.id);
        node = node.parentId ? model.nodeMap.get(node.parentId) : null;
      }
      return null;
    };
    const directedEdges = [], undirectedPairs = [];
    let maxLabelWidth = 0, maxLabelHeight = 0;
    for (const edge of model.edges) {
      const from = directChild(edge.from), to = directChild(edge.to);
      if (!from || !to || from === to) continue;
      const minLength = Math.min(24, Math.max(1, edge.minLength || 1));
      let previous = from;
      for (let i = 1; i < minLength; i++) {
        let virtualId = `\u0000fc:${scopeId || 'root'}:${edge.id}:${i}`;
        while (localMetric.has(virtualId)) virtualId += ':';
        localMetric.set(virtualId, { width: 1, height: 1 });
        directedEdges.push([previous, virtualId]);
        undirectedPairs.push([previous, virtualId]);
        previous = virtualId;
      }
      directedEdges.push([previous, to]);
      undirectedPairs.push([previous, to]);
      if (metrics.showEdgeLabels && edge.label && edge.lineStyle !== 'invisible') {
        const lm = fcLabelMetric(edge);
        maxLabelWidth = Math.max(maxLabelWidth, lm.width);
        maxLabelHeight = Math.max(maxLabelHeight, lm.height);
      }
    }
    const result = layoutLayeredGraph({
      nodeIds: [...localMetric.keys()], directedEdges, undirectedPairs,
      metricsMap: localMetric, direction: fcDirection(scopeDirection),
      colGapLR: Math.max(110, maxLabelWidth + 52), rowGapLR: Math.max(70, maxLabelHeight + 35),
      rowGapTB: Math.max(100, maxLabelHeight + 66), colGapTB: Math.max(90, maxLabelWidth * 0.6 + 32),
      originX: 0, originY: 0, leafBias: 0
    });
    return new Map([...result].filter(([id]) => idSet.has(id)));
  };
  const inheritedDirection = (node) => {
    const seen = new Set();
    while (node && !seen.has(node.id)) {
      if (node.direction) return fcDirection(node.direction);
      seen.add(node.id);
      node = node.parentId ? model.nodeMap.get(node.parentId) : null;
    }
    return fcDirection(direction);
  };
  for (const group of groups) {
    const childIds = model.nodes.filter(node => node.parentId === group.id).map(node => node.id);
    const local = layoutScope(childIds, group.id, inheritedDirection(group));
    const gm = metrics.get(group.id);
    const headerHeight = gm.lines.length * gm.lineHeight + 22;
    let minX = 0, minY = 0, maxX = 120, maxY = 40;
    if (childIds.length) {
      minX = Math.min(...[...local.values()].map(p => p.x));
      minY = Math.min(...[...local.values()].map(p => p.y));
      maxX = Math.max(...childIds.map(id => local.get(id).x + metrics.get(id).width));
      maxY = Math.max(...childIds.map(id => local.get(id).y + metrics.get(id).height));
    }
    const selfLoopHeadroom = model.edges.some(edge => edge.from === edge.to && childIds.includes(edge.from)) ? 70 : 0;
    const width = Math.max(maxX - minX + 64, gm.textWidth + 48, 180);
    const height = maxY - minY + headerHeight + 54 + selfLoopHeadroom;
    const childOffsets = new Map([...local].map(([id, p]) => [id, { dx: p.x - minX + (width - (maxX - minX)) / 2, dy: p.y - minY + headerHeight + 24 + selfLoopHeadroom }]));
    metrics.set(group.id, { ...gm, width: Math.ceil(width), height: Math.ceil(height), headerHeight, childOffsets });
  }
  const positions = layoutScope(model.nodes.filter(node => !node.parentId).map(node => node.id), null, direction);
  positions.forEach(p => { p.x += 60; p.y += 60; });
  for (const group of [...groups].reverse()) {
    const origin = positions.get(group.id);
    if (!origin) continue;
    for (const [id, offset] of metrics.get(group.id).childOffsets || []) positions.set(id, { x: origin.x + offset.dx, y: origin.y + offset.dy });
  }
  return positions;
}

function fcPolygon(shape, w, h) {
  const inset = Math.min(24, w * 0.16), fold = Math.min(18, w * 0.12);
  switch (shape) {
    case 'diamond': return [[w / 2, 0], [w, h / 2], [w / 2, h], [0, h / 2]];
    case 'hexagon': return [[inset, 0], [w - inset, 0], [w, h / 2], [w - inset, h], [inset, h], [0, h / 2]];
    case 'parallelogram': return [[inset, 0], [w, 0], [w - inset, h], [0, h]];
    case 'parallelogram-alt': return [[0, 0], [w - inset, 0], [w, h], [inset, h]];
    case 'trapezoid-alt': case 'manual-operation': return [[0, 0], [w, 0], [w - inset, h], [inset, h]];
    case 'trapezoid': return [[inset, 0], [w - inset, 0], [w, h], [0, h]];
    case 'asymmetric': return [[0, 0], [w, 0], [w, h], [0, h], [inset, h / 2]];
    case 'notched-pentagon': return [[inset, 0], [w - inset, 0], [w, h * 0.3], [w, h], [0, h], [0, h * 0.3]];
    case 'triangle': return [[w / 2, 0], [w, h], [0, h]];
    case 'flipped-triangle': return [[0, 0], [w, 0], [w / 2, h]];
    case 'sloped-trapezoid': return [[inset, h * 0.22], [w, 0], [w - inset, h], [0, h]];
    case 'manual-input': case 'sloped-rect': return [[0, h * 0.23], [w, 0], [w, h], [0, h]];
    case 'notched-rect': return [[fold, 0], [w, 0], [w, h], [0, h], [0, fold]];
    case 'hourglass': return [[0, 0], [w, 0], [w * 0.7, h / 2], [w, h], [0, h], [w * 0.3, h / 2]];
    case 'bow-rect': return [[0, 0], [w, 0], [w - inset, h / 2], [w, h], [0, h], [inset, h / 2]];
    case 'folder': return [[0, 0], [w * 0.36, 0], [w * 0.43, 12], [w, 12], [w, h], [0, h]];
    case 'bang': return Array.from({ length: 24 }, (_, i) => { const a = 2 * Math.PI * i / 24; const r = i % 2 ? 0.72 : 1; return [w / 2 + w / 2 * r * Math.cos(a), h / 2 + h / 2 * r * Math.sin(a)]; });
    case 'bolt': return [[w * 0.45, 0], [w, 0], [w * 0.68, h * 0.4], [w, h * 0.4], [w * 0.25, h], [w * 0.4, h * 0.6], [0, h * 0.6]];
    case 'display': {
      const pts = [[inset, 0], [w - h * 0.3, 0]];
      for (let i = 0; i <= 20; i++) { const a = -Math.PI / 2 + Math.PI * i / 20; pts.push([w - h * 0.3 + h * 0.3 * Math.cos(a), h / 2 + h / 2 * Math.sin(a)]); }
      return [...pts, [inset, h], [0, h / 2]];
    }
    case 'delay': {
      const pts = [[0, 0], [w - h / 2, 0]];
      for (let i = 0; i <= 24; i++) { const a = -Math.PI / 2 + Math.PI * i / 24; pts.push([w - h / 2 + h / 2 * Math.cos(a), h / 2 + h / 2 * Math.sin(a)]); }
      return [...pts, [0, h]];
    }
    case 'document': case 'lined-document': case 'tagged-document': {
      const pts = [[0, 0], [w, 0], [w, h - 12]];
      for (let i = 0; i <= 30; i++) { const x = w * (1 - i / 30); pts.push([x, h - 12 + 10 * Math.sin(2 * Math.PI * x / w)]); }
      return pts;
    }
    case 'paper-tape': case 'flag': {
      const pts = [];
      for (let i = 0; i <= 30; i++) { const x = w * i / 30; pts.push([x, 10 + 9 * Math.sin(2 * Math.PI * x / w)]); }
      for (let i = 0; i <= 30; i++) { const x = w * (1 - i / 30); pts.push([x, h - 10 + 9 * Math.sin(2 * Math.PI * x / w)]); }
      return pts;
    }
    case 'cloud': {
      const pts = [];
      for (let i = 0; i < 100; i++) {
        const a = 2 * Math.PI * i / 100;
        const ripple = 0.89 + 0.11 * Math.cos(a * 10);
        pts.push([w / 2 + w / 2 * ripple * Math.cos(a), h / 2 + h / 2 * ripple * Math.sin(a)]);
      }
      return pts;
    }
    default: return null;
  }
}

function fcShapeOutline(node, metric) {
  const w = metric.width, h = metric.height;
  const polygon = fcPolygon(node.shape, w, h);
  if (polygon) return polygon;
  if (['circle', 'double-circle', 'framed-circle', 'crossed-circle', 'small-circle', 'filled-circle', 'summary'].includes(node.shape)) {
    return Array.from({ length: 96 }, (_, i) => { const a = 2 * Math.PI * i / 96; return [w / 2 + w / 2 * Math.cos(a), h / 2 + h / 2 * Math.sin(a)]; });
  }
  if (['cylinder', 'lined-cylinder'].includes(node.shape)) {
    const ry = 10;
    const pts = [];
    for (let i = 0; i <= 32; i++) { const a = Math.PI + Math.PI * i / 32; pts.push([w / 2 + w / 2 * Math.cos(a), ry + ry * Math.sin(a)]); }
    for (let i = 0; i <= 32; i++) { const a = Math.PI * i / 32; pts.push([w / 2 + w / 2 * Math.cos(a), h - ry + ry * Math.sin(a)]); }
    return pts;
  }
  if (node.shape === 'horizontal-cylinder') {
    const pts = [];
    for (let i = 0; i <= 32; i++) { const a = -Math.PI / 2 + Math.PI * i / 32; pts.push([w - 10 + 10 * Math.cos(a), h / 2 + h / 2 * Math.sin(a)]); }
    for (let i = 0; i <= 32; i++) { const a = Math.PI / 2 + Math.PI * i / 32; pts.push([10 + 10 * Math.cos(a), h / 2 + h / 2 * Math.sin(a)]); }
    return pts;
  }
  if (node.shape === 'bucket') {
    const pts = [], ry = 10, taper = Math.min(16, w * 0.15);
    for (let i = 0; i <= 32; i++) { const a = Math.PI + Math.PI * i / 32; pts.push([w / 2 + w / 2 * Math.cos(a), ry + ry * Math.sin(a)]); }
    for (let i = 0; i <= 32; i++) { const a = Math.PI * i / 32; pts.push([w / 2 + (w / 2 - taper) * Math.cos(a), h - ry + ry * Math.sin(a)]); }
    return pts;
  }
  if (node.shape === 'stored-data') {
    const r = 12, pts = [];
    for (let i = 0; i <= 32; i++) { const a = -Math.PI / 2 + Math.PI * i / 32; pts.push([w - r + r * Math.cos(a), h / 2 + h / 2 * Math.sin(a)]); }
    for (let i = 0; i <= 32; i++) { const a = Math.PI / 2 - Math.PI * i / 32; pts.push([r + r * Math.cos(a), h / 2 + h / 2 * Math.sin(a)]); }
    return pts;
  }
  if (node.shape === 'stadium' || node.shape === 'rounded') {
    const r = node.shape === 'stadium' ? h / 2 : Math.min(12, h / 2);
    const pts = [];
    for (const [cx, cy, a0] of [[w - r, r, -Math.PI / 2], [w - r, h - r, 0], [r, h - r, Math.PI / 2], [r, r, Math.PI]]) {
      for (let i = 0; i <= 12; i++) { const a = a0 + Math.PI * i / 24; pts.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]); }
    }
    return pts;
  }
  return [[0, 0], [w, 0], [w, h], [0, h]];
}

function fcIntersectShape(node, position, metric, port) {
  const cx = metric.width / 2, cy = metric.height / 2;
  const dx = port.x - position.x - cx, dy = port.y - position.y - cy;
  const polygon = fcShapeOutline(node, metric);
  let bestT = Infinity;
  for (let i = 0; i < polygon.length; i++) {
    const a = polygon[i], b = polygon[(i + 1) % polygon.length];
    const ex = b[0] - a[0], ey = b[1] - a[1];
    const det = dx * ey - dy * ex;
    if (Math.abs(det) < 1e-8) continue;
    const ax = a[0] - cx, ay = a[1] - cy;
    const t = (ax * ey - ay * ex) / det;
    const u = (ax * dy - ay * dx) / det;
    if (t >= 0 && u >= -1e-6 && u <= 1 + 1e-6) bestT = Math.min(bestT, t);
  }
  return Number.isFinite(bestT) ? { x: position.x + cx + dx * bestT, y: position.y + cy + dy * bestT } : port;
}

function fcRoutePath(route) {
  const p = q => `${q.x.toFixed(1)} ${q.y.toFixed(1)}`;
  if (route.waypoints) {
    route.curveD = route.waypoints.map((point, i) => `${i ? 'L' : 'M'} ${p(point)}`).join(' ');
    route.d = `M ${p(route.p1)} ${route.waypoints.map(point => `L ${p(point)}`).join(' ')} L ${p(route.p2)}`;
    return;
  }
  route.curveD = `M ${p(route.s1)} C ${p(route.c1)}, ${p(route.c2)}, ${p(route.s2)}`;
  route.d = `M ${p(route.p1)} L ${p(route.s1)} C ${p(route.c1)}, ${p(route.c2)}, ${p(route.s2)} L ${p(route.p2)}`;
}

function fcSegmentHitsRect(a, b, rect) {
  // Clip the complete segment against the open rectangle, including both
  // stubs. Testing just endpoints or the cubic midpoint misses long jump edges.
  let low = 0, high = 1;
  for (const [axis, min, max] of [['x', rect.left + 1e-5, rect.right - 1e-5], ['y', rect.top + 1e-5, rect.bottom - 1e-5]]) {
    const delta = b[axis] - a[axis];
    if (Math.abs(delta) < 1e-9) { if (a[axis] < min || a[axis] > max) return false; continue; }
    const t1 = (min - a[axis]) / delta, t2 = (max - a[axis]) / delta;
    low = Math.max(low, Math.min(t1, t2));
    high = Math.min(high, Math.max(t1, t2));
    if (low > high) return false;
  }
  return high >= 0 && low <= 1;
}

function fcRouteSamplePoints(route) {
  if (route.waypoints) return [route.p1, ...route.waypoints, route.p2];
  const length = Math.hypot(route.c1.x - route.s1.x, route.c1.y - route.s1.y) +
    Math.hypot(route.c2.x - route.c1.x, route.c2.y - route.c1.y) + Math.hypot(route.s2.x - route.c2.x, route.s2.y - route.c2.y);
  const steps = Math.max(24, Math.min(1200, Math.ceil(length / 6)));
  const points = [route.p1, route.s1];
  for (let i = 1; i < steps; i++) points.push(evalCubic(route.s1, route.c1, route.c2, route.s2, i / steps));
  return [...points, route.s2, route.p2];
}

function fcPointAlongRoute(route, fraction) {
  if (!route.waypoints) return evalCubic(route.s1, route.c1, route.c2, route.s2, fraction);
  const points = route.waypoints;
  const lengths = points.slice(1).map((point, i) => Math.hypot(point.x - points[i].x, point.y - points[i].y));
  let distance = lengths.reduce((sum, length) => sum + length, 0) * fraction;
  for (let i = 0; i < lengths.length; i++) {
    if (distance <= lengths[i] || i === lengths.length - 1) {
      const t = lengths[i] ? distance / lengths[i] : 0;
      return { x: points[i].x + (points[i + 1].x - points[i].x) * t, y: points[i].y + (points[i + 1].y - points[i].y) * t };
    }
    distance -= lengths[i];
  }
  return points[0];
}

function fcObstaclePath(start, end, obstacles) {
  const clear = (a, b) => !obstacles.some(rect => fcSegmentHitsRect(a, b, rect));
  const simplify = points => {
    const unique = points.filter((point, i) => !i || point.x !== points[i - 1].x || point.y !== points[i - 1].y);
    return unique.filter((point, i) => !i || i === unique.length - 1 ||
      !((point.x === unique[i - 1].x && point.x === unique[i + 1].x) || (point.y === unique[i - 1].y && point.y === unique[i + 1].y)));
  };
  const xs = [...new Set([start.x, end.x, ...obstacles.flatMap(rect => [rect.left, rect.right])])].sort((a, b) => a - b);
  const ys = [...new Set([start.y, end.y, ...obstacles.flatMap(rect => [rect.top, rect.bottom])])].sort((a, b) => a - b);
  const candidates = [
    ...xs.map(x => [start, { x, y: start.y }, { x, y: end.y }, end]),
    ...ys.map(y => [start, { x: start.x, y }, { x: end.x, y }, end])
  ].filter(points => points.slice(1).every((point, i) => clear(points[i], point)));
  if (candidates.length) {
    const cost = points => points.slice(1).reduce((sum, point, i) => sum + Math.abs(point.x - points[i].x) + Math.abs(point.y - points[i].y), 0);
    candidates.sort((a, b) => cost(a) - cost(b));
    return simplify(candidates[0]);
  }
  // Dense/dragged diagrams may need several turns. Search the sparse rectangle
  // boundary grid only when a simple outside lane cannot clear the obstacles.
  const width = xs.length, startIndex = ys.indexOf(start.y) * width + xs.indexOf(start.x), endIndex = ys.indexOf(end.y) * width + xs.indexOf(end.x);
  const pointAt = index => ({ x: xs[index % width], y: ys[Math.floor(index / width)] });
  const heap = [], costs = new Map(), parents = new Map(), segmentCache = new Map();
  const push = item => {
    heap.push(item); let i = heap.length - 1;
    while (i) { const parent = (i - 1) >> 1; if (heap[parent].score <= item.score) break; heap[i] = heap[parent]; i = parent; }
    heap[i] = item;
  };
  const pop = () => {
    const first = heap[0], last = heap.pop();
    if (heap.length) { let i = 0; while (i * 2 + 1 < heap.length) { let child = i * 2 + 1; if (child + 1 < heap.length && heap[child + 1].score < heap[child].score) child++; if (heap[child].score >= last.score) break; heap[i] = heap[child]; i = child; } heap[i] = last; }
    return first;
  };
  const startKey = `${startIndex}:0`;
  costs.set(startKey, 0); push({ index: startIndex, axis: 0, key: startKey, cost: 0, score: 0 });
  while (heap.length) {
    const current = pop();
    if (current.cost !== costs.get(current.key)) continue;
    if (current.index === endIndex) {
      const points = [];
      for (let key = current.key; key; key = parents.get(key)) points.push(pointAt(Number(key.split(':')[0])));
      return simplify(points.reverse());
    }
    const p = pointAt(current.index), xi = current.index % width, yi = Math.floor(current.index / width);
    const neighbors = [];
    if (xi) neighbors.push([current.index - 1, 1]);
    if (xi + 1 < width) neighbors.push([current.index + 1, 1]);
    if (yi) neighbors.push([current.index - width, 2]);
    if (yi + 1 < ys.length) neighbors.push([current.index + width, 2]);
    for (const [index, axis] of neighbors) {
      const next = pointAt(index), cacheKey = current.index < index ? `${current.index}:${index}` : `${index}:${current.index}`;
      if (!segmentCache.has(cacheKey)) segmentCache.set(cacheKey, clear(p, next));
      if (!segmentCache.get(cacheKey)) continue;
      const cost = current.cost + Math.abs(next.x - p.x) + Math.abs(next.y - p.y) + (current.axis && current.axis !== axis ? 18 : 0);
      const key = `${index}:${axis}`;
      if (cost >= (costs.get(key) ?? Infinity)) continue;
      costs.set(key, cost); parents.set(key, current.key);
      push({ index, axis, key, cost, score: cost + Math.abs(next.x - end.x) + Math.abs(next.y - end.y) });
    }
  }
  return null; // Overlapping user-positioned nodes can make a port inaccessible.
}

function fcGroupTitleRect(node, position, metric) {
  const halfWidth = metric.textWidth / 2 + 12;
  return {
    id: `\u0000title:${node.id}`,
    left: position.x + metric.width / 2 - halfWidth,
    right: position.x + metric.width / 2 + halfWidth,
    top: position.y + 8,
    bottom: position.y + (metric.headerHeight || metric.textHeight + 22) - 5
  };
}

export function computeFlowchartRoutes(model, positions, metrics, direction = model.direction || 'TB') {
  const routes = routeGraphEdges({
    nodeIds: model.nodes.map(node => node.id), edges: model.edges.filter(edge => edge.lineStyle !== 'invisible'),
    positions, metricsMap: metrics, direction: fcDirection(direction), stubLength: 20,
    obstacleIds: model.nodes.filter(node => !node.isGroup).map(node => node.id), selfLoopMode: 'top'
  });
  const loopCounts = new Map();
  const obstacles = model.nodes.map(node => {
    const p = positions.get(node.id), m = metrics.get(node.id), gap = 14;
    // A whole subgraph cannot be an obstacle: edges must enter its children.
    // Its title is an obstacle, including when the group itself is an endpoint.
    if (node.isGroup) return fcGroupTitleRect(node, p, m);
    return { id: node.id, left: p.x - gap, top: p.y - gap, right: p.x + m.width + gap, bottom: p.y + m.height + gap };
  });
  for (const route of routes) {
    if (route.edge.from === route.edge.to) {
      const index = loopCounts.get(route.edge.from) || 0;
      loopCounts.set(route.edge.from, index + 1);
      if (index) {
        const lift = index * 40;
        route.c1 = { x: route.c1.x + index * 16, y: route.c1.y - lift };
        route.c2 = { x: route.c2.x - index * 16, y: route.c2.y - lift };
        const middle = evalCubic(route.s1, route.c1, route.c2, route.s2, 0.5);
        route.labelPos = { x: middle.x, y: middle.y - 6 };
      }
    }
    for (const [key, nodeId] of [['p1', route.edge.from], ['p2', route.edge.to]]) {
      const node = model.nodeMap.get(nodeId);
      route[key] = fcIntersectShape(node, positions.get(nodeId), metrics.get(nodeId), route[key]);
    }
    const intermediate = obstacles.filter(rect => rect.id !== route.edge.from && rect.id !== route.edge.to);
    let portChanged = false;
    // A user can drag a node directly in front of an existing stub. Select an
    // accessible face before finding the detour, rather than retaining a short
    // segment that already crosses that node.
    for (const [portKey, stubKey, normalKey, nodeId, oppositeKey] of [
      ['p1', 's1', 'n1', route.edge.from, 'p2'], ['p2', 's2', 'n2', route.edge.to, 'p1']
    ]) {
      if (!intermediate.some(rect => fcSegmentHitsRect(route[portKey], route[stubKey], rect))) continue;
      const node = model.nodeMap.get(nodeId), position = positions.get(nodeId), metric = metrics.get(nodeId);
      const cx = position.x + metric.width / 2, cy = position.y + metric.height / 2;
      const options = [
        { port: { x: position.x, y: cy }, normal: { x: -1, y: 0 } },
        { port: { x: position.x + metric.width, y: cy }, normal: { x: 1, y: 0 } },
        { port: { x: cx, y: position.y }, normal: { x: 0, y: -1 } },
        { port: { x: cx, y: position.y + metric.height }, normal: { x: 0, y: 1 } }
      ].map(option => ({
        ...option,
        stub: { x: option.port.x + option.normal.x * 20, y: option.port.y + option.normal.y * 20 },
        port: fcIntersectShape(node, position, metric, option.port)
      })).filter(option => !intermediate.some(rect => fcSegmentHitsRect(option.port, option.stub, rect)));
      options.sort((a, b) => Math.hypot(a.stub.x - route[oppositeKey].x, a.stub.y - route[oppositeKey].y) - Math.hypot(b.stub.x - route[oppositeKey].x, b.stub.y - route[oppositeKey].y));
      if (options.length) {
        route[portKey] = options[0].port; route[stubKey] = options[0].stub; route[normalKey] = options[0].normal;
        portChanged = true;
      }
    }
    const points = fcRouteSamplePoints(route);
    if (portChanged || points.slice(1).some((point, i) => intermediate.some(rect => fcSegmentHitsRect(points[i], point, rect)))) {
      const waypoints = fcObstaclePath(route.s1, route.s2, obstacles);
      if (waypoints) {
        route.waypoints = waypoints;
        route.labelPos = fcPointAlongRoute(route, 0.5);
      }
    }
    fcRoutePath(route);
    route.labelMetric = fcLabelMetric(route.edge);
  }
  // Lay labels on the actual curve and avoid node faces and each other. This is
  // separate from the shared router's fixed-size pills because flow labels wrap.
  const placed = [];
  for (const route of routes) {
    if (!route.edge.label || metrics.showEdgeLabels === false) continue;
    const lm = route.labelMetric;
    const initial = { ...route.labelPos };
    const rects = model.nodes.filter(node => !node.isGroup || node.id === route.edge.from || node.id === route.edge.to).map(node => {
      const p = positions.get(node.id), m = metrics.get(node.id);
      return { x: p.x, y: p.y, width: m.width, height: m.height };
    });
    for (const node of model.nodes.filter(node => node.isGroup)) {
      const rect = fcGroupTitleRect(node, positions.get(node.id), metrics.get(node.id));
      rects.push({ x: rect.left, y: rect.top, width: rect.right - rect.left, height: rect.bottom - rect.top });
    }
    const overlaps = pos => [...rects, ...placed].some(r =>
      pos.x + lm.width / 2 + 6 > r.x && pos.x - lm.width / 2 - 6 < r.x + r.width &&
      pos.y + lm.height / 2 + 6 > r.y && pos.y - lm.height / 2 - 6 < r.y + r.height
    );
    const candidates = [initial];
    for (const t of [0.35, 0.65, 0.2, 0.8]) candidates.push(fcPointAlongRoute(route, t));
    for (let step = 1; step <= 12; step++) {
      candidates.push({ x: initial.x, y: initial.y - step * (lm.height + 12) });
      candidates.push({ x: initial.x, y: initial.y + step * (lm.height + 12) });
    }
    route.labelPos = candidates.find(p => !overlaps(p)) || initial;
    placed.push({ x: route.labelPos.x - lm.width / 2, y: route.labelPos.y - lm.height / 2, width: lm.width, height: lm.height });
  }
  return routes;
}

function fcShapeMarkup(node, metric, attrs) {
  const w = metric.width, h = metric.height, shape = node.shape;
  const polygon = fcPolygon(shape, w, h);
  const rect = (x, y, width, height, rx = 0, extra = '') => `<rect x="${x}" y="${y}" width="${width}" height="${height}" rx="${rx}" ${attrs} ${extra}/>`;
  const path = d => `<path d="${d}" ${attrs}/>`;
  const outlineAttrs = attrs.replace(/fill="[^"]*"/, 'fill="none"');
  const detail = d => `<path d="${d}" ${outlineAttrs}/>`;
  let base;
  if (polygon) base = `<polygon points="${polygon.map(point => point.join(',')).join(' ')}" ${attrs}/>`;
  else if (['circle', 'double-circle', 'framed-circle', 'crossed-circle', 'small-circle', 'filled-circle', 'summary'].includes(shape)) {
    base = `<ellipse cx="${w / 2}" cy="${h / 2}" rx="${w / 2}" ry="${h / 2}" ${attrs}/>`;
    if (shape === 'double-circle' || shape === 'framed-circle') base += `<ellipse cx="${w / 2}" cy="${h / 2}" rx="${w / 2 - 7}" ry="${h / 2 - 7}" ${outlineAttrs}/>`;
    if (shape === 'crossed-circle' || shape === 'summary') base += detail(`M ${w * 0.15} ${h * 0.15} L ${w * 0.85} ${h * 0.85} M ${w * 0.85} ${h * 0.15} L ${w * 0.15} ${h * 0.85}`);
  } else if (shape === 'cylinder' || shape === 'lined-cylinder') {
    base = path(`M 0 10 A ${w / 2} 10 0 0 1 ${w} 10 L ${w} ${h - 10} A ${w / 2} 10 0 0 1 0 ${h - 10} Z`);
    base += detail(`M 0 10 A ${w / 2} 10 0 0 0 ${w} 10`);
    if (shape === 'lined-cylinder') base += detail(`M 0 17 A ${w / 2} 10 0 0 0 ${w} 17`);
  } else if (shape === 'horizontal-cylinder') {
    base = path(`M 10 0 H ${w - 10} A 10 ${h / 2} 0 0 1 ${w - 10} ${h} H 10 A 10 ${h / 2} 0 0 1 10 0 Z`);
    base += detail(`M 10 0 A 10 ${h / 2} 0 0 1 10 ${h}`);
  } else if (shape === 'bucket') {
    const taper = Math.min(16, w * 0.15);
    base = path(`M 0 10 A ${w / 2} 10 0 0 1 ${w} 10 L ${w - taper} ${h - 10} A ${w / 2 - taper} 10 0 0 1 ${taper} ${h - 10} Z`);
    base += detail(`M 0 10 A ${w / 2} 10 0 0 0 ${w} 10`);
  } else if (shape === 'stored-data') {
    base = path(`M 12 0 L ${w - 12} 0 A 12 ${h / 2} 0 0 1 ${w - 12} ${h} L 12 ${h} A 12 ${h / 2} 0 0 0 12 0 Z`);
  } else if (shape === 'documents' || shape === 'stacked-rect') {
    base = rect(12, 0, w - 12, h - 12) + rect(6, 6, w - 12, h - 12);
    if (shape === 'documents') {
      const points = fcPolygon('document', w - 12, h - 12).map(([x, y]) => `${x},${y + 12}`).join(' ');
      base += `<polygon points="${points}" ${attrs}/>`;
    } else base += rect(0, 12, w - 12, h - 12);
  } else if (['brace', 'brace-r', 'braces'].includes(shape)) {
    const bracePath = `M 16 0 C 5 0 10 ${h / 2 - 10} 0 ${h / 2} C 10 ${h / 2 + 10} 5 ${h} 16 ${h}`;
    base = shape === 'brace' || shape === 'braces' ? detail(bracePath) : '';
    if (shape === 'brace-r' || shape === 'braces') base += `<g transform="translate(${w}, 0) scale(-1, 1)">${detail(bracePath)}</g>`;
  } else if (shape === 'person') {
    base = `<circle cx="${w / 2}" cy="18" r="18" ${attrs}/>` + rect(0, 42, w, h - 42, 16);
  } else if (shape === 'datastore') base = detail(`M 0 0 H ${w} M 0 ${h} H ${w}`);
  else if (shape === 'text') base = '';
  else base = rect(0, 0, w, h, shape === 'stadium' ? h / 2 : (shape === 'rounded' ? 12 : 0));
  if (shape === 'subroutine') base += detail(`M 10 0 V ${h} M ${w - 10} 0 V ${h}`);
  if (shape === 'lined-rect') base += detail(`M 11 0 V ${h}`);
  if (shape === 'internal-storage') base += detail(`M 14 0 V ${h} M 0 14 H ${w}`);
  if (shape === 'divided-rect') base += detail(`M 0 14 H ${w}`);
  if (shape === 'lined-document') base += detail(`M 11 0 V ${h - 12}`);
  if (shape === 'tagged-rect' || shape === 'tagged-document') base += detail(`M ${w - 18} 0 V 18 H ${w}`);
  if (shape === 'browser' || shape === 'console') {
    base += detail(`M 0 22 H ${w}`);
    if (shape === 'browser') for (const x of [10, 20, 30]) base += `<circle cx="${x}" cy="11" r="2" ${attrs}/>`;
    else base += detail('M 9 6 L 14 11 L 9 16 M 19 16 H 26');
  }
  if (shape === 'folder') base += detail(`M 0 12 H ${w * 0.43}`);
  return base;
}

function fcTextMarkup(lines, x, y, lineHeight, attributes) {
  return `<text x="${x}" y="${y}" ${attributes}>${lines.map((line, index) => `<tspan x="${x}" dy="${index ? lineHeight : 0}">${escapeXml(line) || '&#160;'}</tspan>`).join('')}</text>`;
}

function fcArrowMarkup(kind, point, normal, stroke, background) {
  if (kind === 'arrow') return buildArrowheadMarkup(point, normal, stroke, 10, 4.5);
  if (kind === 'circle') return `<circle cx="${point.x + normal.x * 4.5}" cy="${point.y + normal.y * 4.5}" r="4.5" fill="${background}" stroke="${stroke}" stroke-width="1.7"/>`;
  if (kind === 'cross') {
    const cx = point.x + normal.x * 5, cy = point.y + normal.y * 5;
    return `<path d="M ${cx - 4} ${cy - 4} L ${cx + 4} ${cy + 4} M ${cx - 4} ${cy + 4} L ${cx + 4} ${cy - 4}" fill="none" stroke="${stroke}" stroke-width="1.7"/>`;
  }
  return '';
}

function fcFocusSets(model, focusNode, focusEdge) {
  const nodes = new Set(), edges = new Set();
  const addChildren = id => {
    if (nodes.has(id)) return;
    nodes.add(id);
    for (const child of model.nodes.filter(node => node.parentId === id)) addChildren(child.id);
  };
  if (focusNode) {
    addChildren(focusNode);
    const initial = new Set(nodes);
    for (const edge of model.edges) if (initial.has(edge.from) || initial.has(edge.to)) { edges.add(edge.id); nodes.add(edge.from); nodes.add(edge.to); }
  } else if (focusEdge) {
    const edge = model.edges.find(item => item.id === focusEdge);
    if (edge) { edges.add(edge.id); nodes.add(edge.from); nodes.add(edge.to); }
  }
  for (const id of [...nodes]) {
    let parent = model.nodeMap.get(id)?.parentId;
    const seen = new Set();
    while (parent && !seen.has(parent)) { nodes.add(parent); seen.add(parent); parent = model.nodeMap.get(parent)?.parentId; }
  }
  return { nodes, edges };
}

function fcRenderSvg({ model, positions, metrics, direction, opts = {}, palette: pal, focusNode, focusEdge, forExport }) {
  const routes = computeFlowchartRoutes(model, positions, metrics, direction);
  const focused = fcFocusSets(model, forExport ? null : focusNode, forExport ? null : focusEdge);
  const hasFocus = !forExport && Boolean(focusNode || focusEdge);
  const labels = [];
  const edges = routes.map(route => {
    const edge = route.edge, style = fcStyle(edge.style);
    const active = focused.edges.has(edge.id), dimmed = hasFocus && !active;
    const stroke = escapeXml(active ? pal.edgeHighlight : (style.stroke || pal.edgeStroke));
    const width = Math.max(0, style['stroke-width'] === undefined ? (edge.lineStyle === 'thick' ? 3.3 : 1.65) : parseFloat(style['stroke-width'])) + (active ? 0.55 : 0);
    const dash = style['stroke-dasharray'] || (edge.lineStyle === 'dotted' ? '5 4' : '');
    const startKind = edge.startArrow || 'none', endKind = edge.endArrow || 'none';
    const start = { x: route.p1.x + route.n1.x * (startKind === 'none' ? 0 : 8), y: route.p1.y + route.n1.y * (startKind === 'none' ? 0 : 8) };
    const end = { x: route.p2.x + route.n2.x * (endKind === 'none' ? 0 : 8), y: route.p2.y + route.n2.y * (endKind === 'none' ? 0 : 8) };
    const displayRoute = { ...route, p1: start, p2: end };
    fcRoutePath(displayRoute);
    if (opts.showEdgeLabels !== false && edge.label) {
      const lm = route.labelMetric, x = route.labelPos.x, y = route.labelPos.y;
      const text = fcTextMarkup(lm.lines, x, y - (lm.lines.length - 1) * lm.lineHeight / 2 + lm.fontSize * 0.34, lm.lineHeight,
        `text-anchor="middle" font-family='${FONT_SANS}' font-size="${lm.fontSize}" font-weight="${escapeXml(lm.fontWeight)}" font-style="${escapeXml(lm.fontStyle)}" fill="${escapeXml(active ? '#FFFFFF' : style.color || pal.edgeLabelFg)}"`);
      labels.push(`<g class="diagram-edge ${dimmed ? 'diagram-dimmed' : ''}" data-edge-id="${escapeXml(edge.id)}"><rect x="${x - lm.width / 2}" y="${y - lm.height / 2}" width="${lm.width}" height="${lm.height}" rx="8" fill="${escapeXml(active ? pal.accent : pal.edgeLabelBg)}" stroke="${escapeXml(active ? pal.accent : pal.edgeLabelBd)}"/>${text}</g>`);
    }
    return `<g class="diagram-edge ${dimmed ? 'diagram-dimmed' : ''}" data-edge-id="${escapeXml(edge.id)}" opacity="${escapeXml(style.opacity || '1')}">
      ${forExport ? '' : `<path class="diagram-edge-hit" d="${route.d}" fill="none" stroke="transparent" stroke-width="15"/>`}
      <path d="${displayRoute.d}" fill="none" stroke="${stroke}" stroke-width="${width}" stroke-linecap="round" stroke-linejoin="round"${dash ? ` stroke-dasharray="${escapeXml(dash)}"` : ''}${style['stroke-opacity'] ? ` stroke-opacity="${escapeXml(style['stroke-opacity'])}"` : ''}/>
      ${fcArrowMarkup(startKind, route.p1, route.n1, stroke, escapeXml(pal.cardBg))}${fcArrowMarkup(endKind, route.p2, route.n2, stroke, escapeXml(pal.cardBg))}</g>`;
  }).join('');
  const renderNode = node => {
    const p = positions.get(node.id), m = metrics.get(node.id);
    if (!p || !m) return '';
    const style = fcStyle(node.style), selected = !forExport && node.id === focusNode;
    const dimmed = hasFocus && !focused.nodes.has(node.id);
    const solid = ['fork', 'join', 'filled-circle'].includes(node.shape);
    const fill = style.fill || (solid ? pal.inkPrimary : node.isGroup ? pal.compositeBg || pal.cardBg : pal.cardBg);
    const stroke = selected ? pal.cardSelected : (style.stroke || pal.cardBorder);
    const strokeWidth = Math.max(0, style['stroke-width'] === undefined ? 1.3 : parseFloat(style['stroke-width'])) + (selected ? 1 : 0);
    const attrs = `fill="${escapeXml(fill)}" stroke="${escapeXml(stroke)}" stroke-width="${strokeWidth}" stroke-linejoin="round"${style['stroke-dasharray'] ? ` stroke-dasharray="${escapeXml(style['stroke-dasharray'])}"` : ''}${style['fill-opacity'] ? ` fill-opacity="${escapeXml(style['fill-opacity'])}"` : ''}${style['stroke-opacity'] ? ` stroke-opacity="${escapeXml(style['stroke-opacity'])}"` : ''}`;
    const textAttributes = `text-anchor="middle" font-family='${FONT_SANS}' font-size="${m.fontSize}" font-weight="${escapeXml(m.fontWeight)}" font-style="${escapeXml(m.fontStyle)}" fill="${escapeXml(style.color || (solid ? pal.cardBg : pal.inkPrimary))}"`;
    const hideText = ['small-circle', 'filled-circle'].includes(node.shape) && node.label === node.id;
    let markup;
    if (node.isGroup) {
      markup = `<rect width="${m.width}" height="${m.height}" rx="10" ${attrs}/><path d="M 0 ${m.headerHeight} H ${m.width}" fill="none" stroke="${escapeXml(stroke)}" stroke-opacity="0.35"/>`;
      markup += fcTextMarkup(m.lines, m.width / 2, 16 + m.fontSize, m.lineHeight, textAttributes);
    } else {
      markup = fcShapeMarkup(node, m, attrs);
      if (!hideText) markup += fcTextMarkup(m.lines, m.width / 2, m.height / 2 - (m.lines.length - 1) * m.lineHeight / 2 + m.fontSize * 0.34 + m.textOffsetY, m.lineHeight, textAttributes);
    }
    return `<g class="diagram-node ${dimmed ? 'diagram-dimmed' : ''}" data-node-id="${escapeXml(node.id)}" data-shape="${escapeXml(node.shape)}" transform="translate(${p.x}, ${p.y})" opacity="${escapeXml(style.opacity || '1')}"><title>${escapeXml(node.tooltip || node.label || node.id)}</title>${markup}</g>`;
  };
  const groups = model.nodes.filter(node => node.isGroup).sort((a, b) => fcDepth(model, a) - fcDepth(model, b)).map(renderNode).join('');
  const nodes = model.nodes.filter(node => !node.isGroup).map(renderNode).join('');
  return `<g class="fc-groups-layer">${groups}</g><g class="fc-edges-layer">${edges}</g><g class="fc-nodes-layer">${nodes}</g><g class="fc-labels-layer">${labels.join('')}</g>`;
}

function fcBounds(model, positions, metrics, direction, opts = {}) {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  const include = (x, y, width = 0, height = 0, pad = 4) => { minX = Math.min(minX, x - pad); minY = Math.min(minY, y - pad); maxX = Math.max(maxX, x + width + pad); maxY = Math.max(maxY, y + height + pad); };
  for (const node of model.nodes) { const p = positions.get(node.id), m = metrics.get(node.id); if (p && m) include(p.x, p.y, m.width, m.height, Math.max(4, parseFloat(node.style?.['stroke-width']) || 0)); }
  for (const route of computeFlowchartRoutes(model, positions, metrics, direction)) {
    for (const key of ['p1', 'p2', 's1', 's2', 'c1', 'c2']) include(route[key].x, route[key].y, 0, 0, 12);
    for (const point of route.waypoints || []) include(point.x, point.y, 0, 0, 12);
    if (opts.showEdgeLabels !== false && route.edge.label) include(route.labelPos.x - route.labelMetric.width / 2, route.labelPos.y - route.labelMetric.height / 2, route.labelMetric.width, route.labelMetric.height);
  }
  if (!Number.isFinite(minX)) return { minX: 0, minY: 0, maxX: 800, maxY: 600, width: 800, height: 600 };
  return { minX, minY, maxX, maxY, width: Math.max(100, maxX - minX), height: Math.max(100, maxY - minY) };
}

registerDiagramEngine({
  type: 'flowchart', badge: 'FL', label: '流程图', keywords: ['flowchart', 'graph'], syntaxHint: 'flowchart / graph',
  supportsDirection: true, defaultDirection: 'TB', layoutDirections: ['TB', 'LR', 'BT', 'RL'], edgeLabelOptionText: '分支与连线标签',
  searchPlaceholder: '输入步骤名、判断条件或子图名...', emptySearchText: '没有匹配的流程节点', relayoutOpts: ['showEdgeLabels'],
  match(code) { return /^[ \t]*(?:flowchart|graph)\b/m.test(code); },
  findRawStart(text) {
    const match = text.match(/^[ \t]*(?:flowchart|graph)\b/m);
    if (!match) return -1;
    // Preserve valid leading Mermaid configuration so the parser can surface
    // its warnings. Ordinary Markdown/prose before a raw snippet is excluded.
    let prefix = text.slice(0, match.index).replace(/^\uFEFF/, '');
    prefix = prefix.replace(/^\s*---[^\n]*\n[\s\S]*?^---[ \t]*\r?$/m, '');
    prefix = prefix.replace(/%%\{[\s\S]*?\}%%/g, '');
    prefix = prefix.replace(/^[ \t]*%%[^\n]*(?:\n|$)/gm, '');
    return prefix.trim() ? match.index : 0;
  },
  detectDirection(code) { const match = code.match(/^\s*(?:flowchart|graph)\s+(TB|TD|BT|LR|RL)\b/m); return match ? fcDirection(match[1]) : null; },
  parse: parseMermaidFlowchart,
  computeMetrics: computeFlowchartMetrics,
  computeLayout: computeFlowchartLayout,
  computeBounds: fcBounds,
  renderSvg: fcRenderSvg,
  onNodeDrag(model, nodeId, newPos, oldPos, positions) {
    const shift = id => { for (const node of model.nodes.filter(item => item.parentId === id)) { const p = positions.get(node.id); if (p) positions.set(node.id, { x: p.x + newPos.x - oldPos.x, y: p.y + newPos.y - oldPos.y }); shift(node.id); } };
    if (model.nodeMap.get(nodeId)?.isGroup) shift(nodeId);
  },
  getStatsText(model) { return `${model.nodes.filter(node => !node.isGroup).length} 个节点 · ${model.edges.length} 条连线${model.nodes.some(node => node.isGroup) ? ` · ${model.nodes.filter(node => node.isGroup).length} 个子图` : ''}`; },
  getSearchItems(model) { return model.nodes.map(node => ({ id: node.id, title: node.label || node.id, subtitle: node.isGroup ? `${node.id} · 子图` : node.id })); },
  getNodeFocusText(model, nodeId) {
    const node = model.nodeMap.get(nodeId);
    if (!node) return '';
    return `已聚焦 <code>${escapeXml(node.label || node.id)}</code>${node.isGroup ? '（子图）' : ''} · ${model.edges.filter(edge => edge.to === nodeId).length} 条入边 · ${model.edges.filter(edge => edge.from === nodeId).length} 条出边`;
  },
  getEdgeHoverText(model, edgeId) {
    const edge = model.edges.find(item => item.id === edgeId);
    if (!edge) return '';
    const from = model.nodeMap.get(edge.from)?.label || edge.from, to = model.nodeMap.get(edge.to)?.label || edge.to;
    const type = edge.lineStyle === 'dotted' ? '虚线' : edge.lineStyle === 'thick' ? '粗线' : '连线';
    return `<code>${escapeXml(from)}</code> ${edge.startArrow === 'arrow' ? '◀' : ''}──${edge.label ? ` ${escapeXml(edge.label)} ──` : ''}${edge.endArrow === 'arrow' ? '▶' : ''} <code>${escapeXml(to)}</code> · ${type}`;
  },
  renderLegendHtml() {
    return `<div class="legend-title"><span>流程图（Flowchart）图例</span><span class="legend-title-hint">形状与画布一致</span></div><div class="legend-grid">
      <span class="legend-icon"><svg viewBox="0 0 56 22"><rect x="8" y="3" width="40" height="16" fill="var(--card-bg)" stroke="currentColor"/></svg></span><span class="legend-desc"><span><strong>处理步骤</strong></span><span class="legend-syntax">A[步骤]</span></span>
      <span class="legend-icon"><svg viewBox="0 0 56 22"><polygon points="28,2 48,11 28,20 8,11" fill="var(--card-bg)" stroke="currentColor"/></svg></span><span class="legend-desc"><span><strong>条件判断</strong></span><span class="legend-syntax">B{条件}</span></span>
      <span class="legend-icon"><svg viewBox="0 0 56 22"><rect x="8" y="3" width="40" height="16" rx="8" fill="var(--card-bg)" stroke="currentColor"/></svg></span><span class="legend-desc"><span><strong>开始 / 结束</strong></span><span class="legend-syntax">C([开始])</span></span>
      <span class="legend-icon"><svg viewBox="0 0 56 22"><path d="M 5 11 H 48 M 42 7 L 48 11 L 42 15" fill="none" stroke="currentColor"/></svg></span><span class="legend-desc"><span><strong>方向与分支</strong></span><span class="legend-syntax">--&gt;|是|</span></span>
      </div><div class="legend-rule">支持矩形、菱形、圆形、数据库、文档等形状；实线、虚线、粗线与双向连接；嵌套子图、节点和连线样式。悬停连线查看分支说明。</div><div class="legend-sub">拖动节点或子图微调位置，点击聚焦上下游。<br/>快捷键：<span class="kbd">F</span> 全览 · <span class="kbd">/</span> 查找 · <span class="kbd">Esc</span> 清除选中</div>`;
  },
  renderExportHeaderRight({ palette: pal, rightEdge, hy, statsLabel, titleW, statsW, vbW, pad }) {
    const stats = x => `<text x="${x}" y="${hy}" text-anchor="end" font-family='${FONT_SANS}' font-size="11" fill="${escapeXml(pal.inkMuted)}">${escapeXml(statsLabel)}</text>`;
    const legendWidth = 184;
    if (vbW - pad * 2 < titleW + statsW + legendWidth + 56) return stats(rightEdge);
    const x = rightEdge - legendWidth, y = hy - 10, color = escapeXml(pal.inkMuted), fill = escapeXml(pal.cardBg);
    const text = (dx, value) => `<text x="${x + dx}" y="${hy}" font-family='${FONT_SANS}' font-size="11" fill="${color}">${value}</text>`;
    return stats(x - 20) +
      `<rect x="${x}" y="${y}" width="17" height="11" fill="${fill}" stroke="${color}"/>${text(23, '步骤')}` +
      `<polygon points="${x + 70},${y - 1} ${x + 80},${y + 5.5} ${x + 70},${y + 12} ${x + 60},${y + 5.5}" fill="${fill}" stroke="${color}"/>${text(86, '判断')}` +
      `<path d="M ${x + 122} ${y + 5.5} H ${x + 142} M ${x + 137} ${y + 2} L ${x + 142} ${y + 5.5} L ${x + 137} ${y + 9}" fill="none" stroke="${color}"/>${text(148, '连线')}`;
  }
});
