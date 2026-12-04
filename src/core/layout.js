/**
 * Reusable Sugiyama-style layered DAG auto-layout (LR / TB / RL / BT).
 * Shared across erDiagram, stateDiagram, and future graph-based Mermaid types.
 */
export function layoutLayeredGraph({
  nodeIds,
  directedEdges,
  undirectedPairs,
  metricsMap,
  direction = 'LR',
  colGapLR = 155,
  rowGapLR = 54,
  rowGapTB = 132,
  colGapTB = 96,
  originX = 60,
  originY = 60,
  startIds = null,
  endIds = null,
  leafBias = -0.12
}) {
  const ids = [...nodeIds];
  const idSet = new Set(ids);
  const adj = new Map(ids.map(id => [id, []]));
  const inDeg = new Map(ids.map(id => [id, 0]));

  const validEdges = directedEdges.filter(([u, v]) => u !== v && idSet.has(u) && idSet.has(v));

  // Break cycles via DFS
  const visitState = new Map(); // 0 unvisited, 1 visiting, 2 done
  const tempAdj = new Map(ids.map(id => [id, []]));
  for (const [u, v] of validEdges) tempAdj.get(u).push(v);

  const backSet = new Set();
  function dfs(u) {
    visitState.set(u, 1);
    for (const v of tempAdj.get(u)) {
      const st = visitState.get(v) || 0;
      if (st === 1) {
        backSet.add(`${u}->${v}`);
      } else if (st === 0) {
        dfs(v);
      }
    }
    visitState.set(u, 2);
  }
  // Start DFS from explicit start nodes first so forward flow stays intact
  const orderedIds = startIds && startIds.size
    ? [...ids.filter(id => startIds.has(id)), ...ids.filter(id => !startIds.has(id))]
    : ids;
  for (const id of orderedIds) {
    if (!visitState.get(id)) dfs(id);
  }

  for (const [u, v] of validEdges) {
    if (backSet.has(`${u}->${v}`)) continue;
    if (!adj.get(u).includes(v)) {
      adj.get(u).push(v);
      inDeg.set(v, inDeg.get(v) + 1);
    }
  }

  // Topological longest-path layer assignment
  const layer = new Map(ids.map(id => [id, 0]));
  const queue = orderedIds.filter(id => inDeg.get(id) === 0);
  const degCopy = new Map(inDeg);
  while (queue.length) {
    const u = queue.shift();
    for (const v of adj.get(u)) {
      layer.set(v, Math.max(layer.get(v), layer.get(u) + 1));
      degCopy.set(v, degCopy.get(v) - 1);
      if (degCopy.get(v) === 0) queue.push(v);
    }
  }

  // Pull non-start source nodes closer to their earliest child to avoid long jumps
  for (const id of ids) {
    if (startIds && startIds.has(id)) continue;
    if (inDeg.get(id) === 0 && adj.get(id).length > 0) {
      const minChildLayer = Math.min(...adj.get(id).map(c => layer.get(c)));
      if (minChildLayer - 1 > layer.get(id)) {
        layer.set(id, minChildLayer - 1);
      }
    }
  }

  // Pin explicit end pseudostates to the final layer when they have incoming edges
  let maxLayer = Math.max(0, ...layer.values());
  if (endIds && endIds.size) {
    for (const id of endIds) {
      if (idSet.has(id) && inDeg.get(id) > 0) {
        layer.set(id, maxLayer);
      }
    }
    maxLayer = Math.max(0, ...layer.values());
  }

  const layers = Array.from({ length: maxLayer + 1 }, () => []);
  for (const id of ids) {
    layers[layer.get(id)].push(id);
  }

  // Undirected neighbor lookup for barycenter crossing minimization
  const neighbors = new Map(ids.map(id => [id, new Set()]));
  for (const [u, v] of undirectedPairs) {
    if (u === v || !idSet.has(u) || !idSet.has(v)) continue;
    neighbors.get(u).add(v);
    neighbors.get(v).add(u);
  }

  const getNormPos = (layerArr) => {
    const map = new Map();
    const denom = Math.max(1, layerArr.length - 1);
    layerArr.forEach((id, idx) => map.set(id, layerArr.length === 1 ? 0.5 : idx / denom));
    return map;
  };

  for (let pass = 0; pass < 8; pass++) {
    for (let l = 1; l < layers.length; l++) {
      const curNorm = getNormPos(layers[l]);
      const prevCoords = new Map();
      for (let pl = 0; pl < l; pl++) {
        const nm = getNormPos(layers[pl]);
        nm.forEach((v, k) => prevCoords.set(k, v));
      }
      layers[l].sort((a, b) => {
        const score = (id) => {
          const arr = [...neighbors.get(id)].filter(n => prevCoords.has(n)).map(n => prevCoords.get(n));
          if (!arr.length) return curNorm.get(id);
          const avg = arr.reduce((s, x) => s + x, 0) / arr.length;
          const hasForward = [...neighbors.get(id)].some(n => layer.get(n) > l);
          return hasForward ? avg : avg + leafBias;
        };
        return score(a) - score(b);
      });
    }
    for (let l = layers.length - 2; l >= 0; l--) {
      const curNorm = getNormPos(layers[l]);
      const nextCoords = new Map();
      for (let nl = l + 1; nl < layers.length; nl++) {
        const nm = getNormPos(layers[nl]);
        nm.forEach((v, k) => nextCoords.set(k, v));
      }
      layers[l].sort((a, b) => {
        const score = (id) => {
          const arr = [...neighbors.get(id)].filter(n => nextCoords.has(n)).map(n => nextCoords.get(n));
          if (!arr.length) return curNorm.get(id);
          return arr.reduce((s, x) => s + x, 0) / arr.length;
        };
        return score(a) - score(b);
      });
    }
  }

  const orderedLayers = (direction === 'RL' || direction === 'BT') ? [...layers].reverse() : layers;
  const isHorizontal = direction === 'LR' || direction === 'RL';
  const positions = new Map();

  if (isHorizontal) {
    const colWidths = orderedLayers.map(col =>
      col.length ? Math.max(...col.map(id => metricsMap.get(id).width)) : 0
    );
    const colHeights = orderedLayers.map(col =>
      col.reduce((sum, id) => sum + metricsMap.get(id).height, 0) + Math.max(0, col.length - 1) * rowGapLR
    );
    const maxColH = Math.max(...colHeights, 1);

    let curX = originX;
    orderedLayers.forEach((col, cIdx) => {
      if (!col.length) return;
      let curY = originY + (maxColH - colHeights[cIdx]) / 2;
      for (const id of col) {
        const m = metricsMap.get(id);
        const xOffset = (colWidths[cIdx] - m.width) / 2;
        positions.set(id, { x: Math.round(curX + xOffset), y: Math.round(curY) });
        curY += m.height + rowGapLR;
      }
      curX += colWidths[cIdx] + colGapLR;
    });
  } else {
    const rowHeights = orderedLayers.map(row =>
      row.length ? Math.max(...row.map(id => metricsMap.get(id).height)) : 0
    );
    const rowWidths = orderedLayers.map(row =>
      row.reduce((sum, id) => sum + metricsMap.get(id).width, 0) + Math.max(0, row.length - 1) * colGapTB
    );
    const maxRowW = Math.max(...rowWidths, 1);

    let curY = originY;
    orderedLayers.forEach((row, rIdx) => {
      if (!row.length) return;
      let curX = originX + (maxRowW - rowWidths[rIdx]) / 2;
      for (const id of row) {
        const m = metricsMap.get(id);
        const yOffset = (rowHeights[rIdx] - m.height) / 2;
        positions.set(id, { x: Math.round(curX), y: Math.round(curY + yOffset) });
        curX += m.width + colGapTB;
      }
      curY += rowHeights[rIdx] + rowGapTB;
    });
  }

  return positions;
}
