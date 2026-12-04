import { evalCubic, sideNormal, getNodeRect } from './utils.js';

/**
 * Reusable graph edge router:
 * - Spreads ports evenly along card faces
 * - Separates parallel / bidirectional edges cleanly
 * - Draws crisp top-arched self-loops
 * - Avoids intermediate node collisions and de-overlaps labels
 */
export function routeGraphEdges({
  nodeIds,
  edges,
  positions,
  metricsMap,
  direction = 'LR',
  stubLength = 24,
  obstacleIds = null,
  selfLoopMode = 'top' // 'top' | 'corner'
}) {
  const portBuckets = new Map();
  const edgeMeta = [];
  const pairCounts = new Map();
  const pairIndexMap = new Map();

  // Group non-self edges by unordered endpoint pair to bow parallel/bidirectional edges apart
  for (const edge of edges) {
    if (edge.from === edge.to) continue;
    const pairKey = edge.from < edge.to ? `${edge.from}||${edge.to}` : `${edge.to}||${edge.from}`;
    const idx = pairCounts.get(pairKey) || 0;
    pairIndexMap.set(edge.id, { pairKey, idx });
    pairCounts.set(pairKey, idx + 1);
  }

  function addPort(nodeId, side, edgeId, end, otherCoord) {
    const key = `${nodeId}:${side}`;
    if (!portBuckets.has(key)) portBuckets.set(key, []);
    portBuckets.get(key).push({ edgeId, end, otherCoord });
  }

  const isHorizontal = direction === 'LR' || direction === 'RL';
  for (const edge of edges) {
    if (!positions.has(edge.from) || !positions.has(edge.to)) continue;
    const a = getNodeRect(edge.from, positions, metricsMap);
    const b = getNodeRect(edge.to, positions, metricsMap);

    let fromSide, toSide;
    const isSelf = edge.from === edge.to;
    if (isSelf) {
      if (selfLoopMode === 'top') {
        fromSide = 'top';
        toSide = 'top';
      } else {
        fromSide = 'right';
        toSide = 'bottom';
      }
    } else {
      const dx = b.cx - a.cx;
      const dy = b.cy - a.cy;
      const horizontalBias = isHorizontal ? 0.55 : 1.35;
      if (Math.abs(dx) >= Math.abs(dy) * horizontalBias) {
        fromSide = dx >= 0 ? 'right' : 'left';
        toSide = dx >= 0 ? 'left' : 'right';
      } else {
        fromSide = dy >= 0 ? 'bottom' : 'top';
        toSide = dy >= 0 ? 'top' : 'bottom';
      }
    }

    if (!isSelf || selfLoopMode !== 'top') {
      const fromOther = (fromSide === 'left' || fromSide === 'right') ? b.cy : b.cx;
      const toOther = (toSide === 'left' || toSide === 'right') ? a.cy : a.cx;
      addPort(edge.from, fromSide, edge.id, 'from', fromOther);
      addPort(edge.to, toSide, edge.id, 'to', toOther);
    }
    edgeMeta.push({ edge, fromSide, toSide, isSelf });
  }

  const portCoords = new Map();
  for (const [key, items] of portBuckets.entries()) {
    const sepIdx = key.lastIndexOf(':');
    const nodeId = key.slice(0, sepIdx);
    const side = key.slice(sepIdx + 1);
    const rect = getNodeRect(nodeId, positions, metricsMap);
    items.sort((p, q) => p.otherCoord - q.otherCoord);
    const n = items.length;
    items.forEach((item, idx) => {
      const frac = n === 1 ? 0.5 : 0.24 + (0.52 * idx) / (n - 1);
      let x, y;
      if (side === 'right') {
        x = rect.x + rect.w;
        y = rect.y + rect.h * frac;
      } else if (side === 'left') {
        x = rect.x;
        y = rect.y + rect.h * frac;
      } else if (side === 'bottom') {
        x = rect.x + rect.w * frac;
        y = rect.y + rect.h;
      } else {
        x = rect.x + rect.w * frac;
        y = rect.y;
      }
      portCoords.set(`${item.edgeId}:${item.end}`, { x, y });
    });
  }

  const routes = [];
  const obsList = (obstacleIds || nodeIds)
    .filter(id => positions.has(id) && metricsMap.has(id))
    .map(id => ({ id, ...getNodeRect(id, positions, metricsMap) }));

  for (const em of edgeMeta) {
    const edge = em.edge;
    if (em.isSelf && selfLoopMode === 'top') {
      const rect = getNodeRect(edge.from, positions, metricsMap);
      const span = Math.min(28, Math.max(12, rect.w * 0.2));
      const p1 = { x: rect.cx + span, y: rect.y };
      const p2 = { x: rect.cx - span, y: rect.y };
      const n1 = { x: 0, y: -1 };
      const n2 = { x: 0, y: -1 };
      const loopStub = Math.min(14, stubLength);
      const s1 = { x: p1.x, y: p1.y - loopStub };
      const s2 = { x: p2.x, y: p2.y - loopStub };
      const archH = 54;
      const c1 = { x: p1.x + 26, y: p1.y - archH };
      const c2 = { x: p2.x - 26, y: p2.y - archH };
      const mid = evalCubic(s1, c1, c2, s2, 0.5);
      const curveD = `M ${s1.x.toFixed(1)} ${s1.y.toFixed(1)} C ${c1.x.toFixed(1)} ${c1.y.toFixed(1)}, ${c2.x.toFixed(1)} ${c2.y.toFixed(1)}, ${s2.x.toFixed(1)} ${s2.y.toFixed(1)}`;
      const fullD = `M ${p1.x.toFixed(1)} ${p1.y.toFixed(1)} L ${s1.x.toFixed(1)} ${s1.y.toFixed(1)} C ${c1.x.toFixed(1)} ${c1.y.toFixed(1)}, ${c2.x.toFixed(1)} ${c2.y.toFixed(1)}, ${s2.x.toFixed(1)} ${s2.y.toFixed(1)} L ${p2.x.toFixed(1)} ${p2.y.toFixed(1)}`;
      routes.push({
        edge, rel: edge,
        p1, p2, n1, n2, s1, s2, c1, c2,
        d: fullD, curveD,
        labelPos: { x: mid.x, y: mid.y - 6 }
      });
      continue;
    }

    const p1 = portCoords.get(`${edge.id}:from`);
    const p2 = portCoords.get(`${edge.id}:to`);
    const n1 = sideNormal(em.fromSide);
    const n2 = sideNormal(em.toSide);

    const s1 = { x: p1.x + n1.x * stubLength, y: p1.y + n1.y * stubLength };
    const s2 = { x: p2.x + n2.x * stubLength, y: p2.y + n2.y * stubLength };

    const dist = Math.hypot(s2.x - s1.x, s2.y - s1.y);
    const handle = Math.max(36, Math.min(136, dist * 0.42));

    let c1 = { x: s1.x + n1.x * handle, y: s1.y + n1.y * handle };
    let c2 = { x: s2.x + n2.x * handle, y: s2.y + n2.y * handle };

    // Bow parallel / bidirectional edges apart in canonical pair space
    const pairInfo = pairIndexMap.get(edge.id);
    if (pairInfo) {
      const total = pairCounts.get(pairInfo.pairKey);
      if (total > 1) {
        const offsetStep = pairInfo.idx - (total - 1) / 2;
        const [idA, idB] = pairInfo.pairKey.split('||');
        const rA = getNodeRect(idA, positions, metricsMap);
        const rB = getNodeRect(idB, positions, metricsMap);
        const vx = rB.cx - rA.cx;
        const vy = rB.cy - rA.cy;
        const len = Math.hypot(vx, vy) || 1;
        const perpX = -vy / len;
        const perpY = vx / len;
        const bow = offsetStep * 54;
        c1.x += perpX * bow;
        c1.y += perpY * bow;
        c2.x += perpX * bow;
        c2.y += perpY * bow;
      }
    }

    // Check if curve midpoint passes directly through another node; arch around cleanly
    let mid = evalCubic(s1, c1, c2, s2, 0.5);
    for (const r of obsList) {
      if (r.id === edge.from || r.id === edge.to) continue;
      const pad = 16;
      if (mid.x > r.x - pad && mid.x < r.x + r.w + pad && mid.y > r.y - pad && mid.y < r.y + r.h + pad) {
        if (em.fromSide === 'left' || em.fromSide === 'right') {
          const goUp = mid.y < r.cy;
          const shift = goUp ? (r.y - 34 - mid.y) * 1.45 : (r.y + r.h + 34 - mid.y) * 1.45;
          c1.y += shift;
          c2.y += shift;
        } else {
          const goLeft = mid.x < r.cx;
          const shift = goLeft ? (r.x - 42 - mid.x) * 1.45 : (r.x + r.w + 42 - mid.x) * 1.45;
          c1.x += shift;
          c2.x += shift;
        }
        mid = evalCubic(s1, c1, c2, s2, 0.5);
        break;
      }
    }

    const curveD = `M ${s1.x.toFixed(1)} ${s1.y.toFixed(1)} ` +
                   `C ${c1.x.toFixed(1)} ${c1.y.toFixed(1)}, ${c2.x.toFixed(1)} ${c2.y.toFixed(1)}, ${s2.x.toFixed(1)} ${s2.y.toFixed(1)}`;
    const fullD = `M ${p1.x.toFixed(1)} ${p1.y.toFixed(1)} L ${s1.x.toFixed(1)} ${s1.y.toFixed(1)} ` +
                  `C ${c1.x.toFixed(1)} ${c1.y.toFixed(1)}, ${c2.x.toFixed(1)} ${c2.y.toFixed(1)}, ${s2.x.toFixed(1)} ${s2.y.toFixed(1)} ` +
                  `L ${p2.x.toFixed(1)} ${p2.y.toFixed(1)}`;

    routes.push({
      edge, rel: edge,
      p1, p2, n1, n2, s1, s2, c1, c2,
      d: fullD,
      curveD,
      labelPos: { x: mid.x, y: mid.y }
    });
  }

  // Gentle label collision de-overlap
  for (let iter = 0; iter < 5; iter++) {
    for (let i = 0; i < routes.length; i++) {
      for (let j = i + 1; j < routes.length; j++) {
        const a = routes[i].labelPos;
        const b = routes[j].labelPos;
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        if (Math.abs(dx) < 92 && Math.abs(dy) < 28) {
          const push = (30 - Math.abs(dy)) / 2;
          if (dy >= 0) {
            a.y -= push;
            b.y += push;
          } else {
            a.y += push;
            b.y -= push;
          }
        }
      }
    }
  }

  return routes;
}

/**
 * Builds a crisp architectural filled arrowhead pointing INTO port `p`
 * (where `n` is the outward unit normal from the target node border).
 */
export function buildArrowheadMarkup(p, n, fillColor, size = 10, halfW = 4.8) {
  const tx = -n.y;
  const ty = n.x;
  const tipX = p.x + n.x * 1;
  const tipY = p.y + n.y * 1;
  const base1X = p.x + n.x * size + tx * halfW;
  const base1Y = p.y + n.y * size + ty * halfW;
  const notchX = p.x + n.x * (size * 0.78);
  const notchY = p.y + n.y * (size * 0.78);
  const base2X = p.x + n.x * size - tx * halfW;
  const base2Y = p.y + n.y * size - ty * halfW;
  return `<path d="M ${tipX.toFixed(1)} ${tipY.toFixed(1)} L ${base1X.toFixed(1)} ${base1Y.toFixed(1)} L ${notchX.toFixed(1)} ${notchY.toFixed(1)} L ${base2X.toFixed(1)} ${base2Y.toFixed(1)} Z" fill="${fillColor}"/>`;
}
