import { measureText, FONT_SANS, FONT_MONO, ACCENT_PALETTE, escapeXml } from '../core/utils.js';
import { layoutLayeredGraph } from '../core/layout.js';
import { routeGraphEdges, buildArrowheadMarkup } from '../core/router.js';
import { registerDiagramEngine } from '../core/registry.js';
/* ============================================================================
 * 4. ENGINE 2: MERMAID stateDiagram / stateDiagram-v2
 * ========================================================================== */
function stripStateClassSuffix(token) {
  return token.replace(/:::[^\s]+$/, '').replace(/^"|"$/g, '').trim();
}

export function parseMermaidState(source) {
  const lines = source.replace(/\r\n/g, '\n').split('\n');
  const nodeMap = new Map();
  const transitions = [];
  const notes = [];

  const scopeStack = [{ id: null, regionIndex: 0 }];
  let activeNote = null;

  function currentScope() {
    return scopeStack[scopeStack.length - 1];
  }

  function ensureNode(rawToken, opts = {}) {
    const { kind = 'state', alias = null, scopeId = null, regionIndex = 0, isComposite = false } = opts;
    const cleanId = rawToken;
    if (!nodeMap.has(cleanId)) {
      nodeMap.set(cleanId, {
        id: cleanId,
        rawId: cleanId,
        kind, // 'start' | 'end' | 'state' | 'choice' | 'fork' | 'join'
        alias: alias || '',
        displayTitle: kind === 'start' ? '起始' : (kind === 'end' ? '结束' : cleanId),
        displaySub: '',
        descriptions: [],
        parentId: scopeId,
        regionIndex,
        isComposite: Boolean(isComposite),
        children: [],
        inDeg: 0,
        outDeg: 0,
        isTerminal: false,
        colorIndex: 0
      });
    }
    const node = nodeMap.get(cleanId);
    if (alias) node.alias = alias;
    if (kind !== 'state' && node.kind === 'state') node.kind = kind;
    if (isComposite) node.isComposite = true;
    if (scopeId && !node.parentId && cleanId !== scopeId) {
      node.parentId = scopeId;
      node.regionIndex = regionIndex;
    }
    return node;
  }

  function resolveEndpoint(token, role) {
    const scope = currentScope();
    if (token === '[*]') {
      const prefix = scope.id ? `${scope.id}::` : '';
      const id = role === 'from' ? `${prefix}__start__` : `${prefix}__end__`;
      return ensureNode(id, {
        kind: role === 'from' ? 'start' : 'end',
        scopeId: scope.id,
        regionIndex: scope.regionIndex
      });
    }
    const clean = stripStateClassSuffix(token);
    return ensureNode(clean, { scopeId: scope.id, regionIndex: scope.regionIndex });
  }

  const transRegex = /^(\[\*\]|"[^"]+"|[^\s:\->]+(?::::[^\s:\->]+)?)\s*(-->|->)\s*(\[\*\]|"[^"]+"|[^\s:\->]+(?::::[^\s:\->]+)?)(?:\s*:\s*(.*))?$/;
  const compositeAliasRegex = /^state\s+"([^"]*)"\s+as\s+([^\s{]+)\s*\{\s*$/i;
  const compositeSimpleRegex = /^state\s+("[^"]+"|[^\s{]+)\s*\{\s*$/i;
  const stereoRegex = /^state\s+("[^"]+"|[^\s]+)\s*(?:<<|\[\[)\s*(choice|fork|join)\s*(?:>>|\]\])\s*$/i;
  const aliasRegex = /^state\s+"([^"]*)"\s+as\s+([^\s]+)\s*$/i;
  const noteSingleRegex = /^note\s+(left|right)\s+of\s+("[^"]+"|[^\s:]+)\s*:\s*(.+)$/i;
  const noteStartRegex = /^note\s+(left|right)\s+of\s+("[^"]+"|[^\s]+)\s*$/i;
  const descRegex = /^("[^"]+"|[^\s:]+)\s*:\s*(.+)$/;

  for (let i = 0; i < lines.length; i++) {
    const rawLine = lines[i].replace(/%%.*$/, '');
    const trimmed = rawLine.trim();

    if (activeNote) {
      if (/^end\s+note\b/i.test(trimmed)) {
        notes.push(activeNote);
        activeNote = null;
      } else if (trimmed) {
        activeNote.lines.push(trimmed);
      }
      continue;
    }

    if (!trimmed) continue;
    if (/^stateDiagram(?:-v2)?\b/i.test(trimmed)) continue;
    if (/^(direction|title|accTitle|accDescr|classDef|class|style|linkStyle|click)\b/i.test(trimmed)) continue;

    if (trimmed === '}') {
      if (scopeStack.length > 1) scopeStack.pop();
      continue;
    }

    if (trimmed === '--' && scopeStack.length > 1) {
      currentScope().regionIndex += 1;
      continue;
    }

    // Notes
    const noteSingle = trimmed.match(noteSingleRegex);
    if (noteSingle) {
      const targetId = stripStateClassSuffix(noteSingle[2]);
      ensureNode(targetId, { scopeId: currentScope().id, regionIndex: currentScope().regionIndex });
      notes.push({
        id: `note-${notes.length}`,
        side: noteSingle[1].toLowerCase(),
        targetId,
        lines: noteSingle[3].trim().split(/\\n|<br\s*\/?>/i).map(s => s.trim()).filter(Boolean)
      });
      continue;
    }
    const noteStart = trimmed.match(noteStartRegex);
    if (noteStart) {
      const targetId = stripStateClassSuffix(noteStart[2]);
      ensureNode(targetId, { scopeId: currentScope().id, regionIndex: currentScope().regionIndex });
      activeNote = {
        id: `note-${notes.length}`,
        side: noteStart[1].toLowerCase(),
        targetId,
        lines: []
      };
      continue;
    }

    // Composite state start
    const compAlias = trimmed.match(compositeAliasRegex);
    if (compAlias) {
      const scope = currentScope();
      const id = stripStateClassSuffix(compAlias[2]);
      ensureNode(id, { alias: compAlias[1].trim(), scopeId: scope.id, regionIndex: scope.regionIndex, isComposite: true });
      scopeStack.push({ id, regionIndex: 0 });
      continue;
    }
    const compSimple = trimmed.match(compositeSimpleRegex);
    if (compSimple) {
      const scope = currentScope();
      const id = stripStateClassSuffix(compSimple[1]);
      ensureNode(id, { scopeId: scope.id, regionIndex: scope.regionIndex, isComposite: true });
      scopeStack.push({ id, regionIndex: 0 });
      continue;
    }

    // Stereotypes: <<choice>>, <<fork>>, <<join>>
    const stereo = trimmed.match(stereoRegex);
    if (stereo) {
      const scope = currentScope();
      const id = stripStateClassSuffix(stereo[1]);
      ensureNode(id, { kind: stereo[2].toLowerCase(), scopeId: scope.id, regionIndex: scope.regionIndex });
      continue;
    }

    // State alias declaration
    const aliasM = trimmed.match(aliasRegex);
    if (aliasM) {
      const scope = currentScope();
      const id = stripStateClassSuffix(aliasM[2]);
      ensureNode(id, { alias: aliasM[1].trim(), scopeId: scope.id, regionIndex: scope.regionIndex });
      continue;
    }

    // Transition
    const transM = trimmed.match(transRegex);
    if (transM) {
      const fromNode = resolveEndpoint(transM[1], 'from');
      const toNode = resolveEndpoint(transM[3], 'to');
      let label = (transM[4] || '').trim();
      if ((label.startsWith('"') && label.endsWith('"')) || (label.startsWith("'") && label.endsWith("'"))) {
        label = label.slice(1, -1);
      }
      transitions.push({
        id: `st-edge-${transitions.length}`,
        from: fromNode.id,
        to: toNode.id,
        label,
        scopeId: currentScope().id
      });
      continue;
    }

    // State description: s1 : some description
    const descM = trimmed.match(descRegex);
    if (descM && !/^state\b/i.test(descM[1])) {
      const scope = currentScope();
      const id = stripStateClassSuffix(descM[1]);
      const node = ensureNode(id, { scopeId: scope.id, regionIndex: scope.regionIndex });
      const descText = descM[2].trim();
      if (descText) {
        descText.split(/\\n|<br\s*\/?>/i).forEach(part => {
          const p = part.trim();
          if (p) node.descriptions.push(p);
        });
      }
    }
  }

  if (activeNote && activeNote.lines.length) {
    notes.push(activeNote);
  }

  // Link children to composite parents & compute degrees
  const nodes = [...nodeMap.values()];
  for (const node of nodes) {
    if (node.parentId && nodeMap.has(node.parentId)) {
      const parent = nodeMap.get(node.parentId);
      parent.isComposite = true;
      if (!parent.children.includes(node.id)) {
        parent.children.push(node.id);
      }
    }
  }
  for (const tr of transitions) {
    const fn = nodeMap.get(tr.from);
    const tn = nodeMap.get(tr.to);
    if (fn) fn.outDeg += 1;
    if (tn) tn.inDeg += 1;
  }

  let colorCounter = 0;
  nodes.forEach((node, idx) => {
    node.index = idx;
    if (node.kind === 'state') {
      node.colorIndex = colorCounter++;
      node.isTerminal = !node.isComposite && node.inDeg > 0 && node.outDeg === 0;
      if (node.alias) {
        const m = node.alias.match(/^(.+?)\s*[（(]\s*([\w\-\.]+)\s*[)）]$/);
        if (m && m[2].toLowerCase() === node.id.toLowerCase()) {
          node.displayTitle = m[1].trim();
          node.displaySub = node.id;
        } else if (node.alias !== node.id) {
          node.displayTitle = node.alias;
          node.displaySub = node.id;
        } else {
          node.displayTitle = node.id;
          node.displaySub = '';
        }
      } else {
        node.displayTitle = node.id;
        node.displaySub = '';
      }
    } else if (node.kind === 'choice') {
      node.displayTitle = node.alias || node.id;
    } else if (node.kind === 'fork' || node.kind === 'join') {
      node.displayTitle = node.alias || node.id;
    }
  });

  if (nodes.length === 0) {
    throw new Error('未能解析出任何状态节点，请检查 Mermaid stateDiagram 语法。');
  }

  return { nodes, nodeMap, transitions, notes };
}

function computeStateNodeMetric(node, opts, direction) {
  if (node.kind === 'start') {
    return { width: 30, height: 30, kind: 'start' };
  }
  if (node.kind === 'end') {
    return { width: 34, height: 34, kind: 'end' };
  }
  if (node.kind === 'choice') {
    return { width: 44, height: 44, kind: 'choice' };
  }
  if (node.kind === 'fork' || node.kind === 'join') {
    const isHorizontal = direction === 'LR' || direction === 'RL';
    return isHorizontal
      ? { width: 12, height: 74, kind: node.kind }
      : { width: 74, height: 12, kind: node.kind };
  }

  const padX = 18;
  const glyphW = 20; // status dot / terminal bullseye on left
  const showDesc = Boolean(opts.showStateDescriptions && node.descriptions.length > 0);
  const titleFont = node.displaySub ? `600 14px ${FONT_SANS}` : `600 13.5px ${FONT_MONO}`;
  const titleW = measureText(node.displayTitle, titleFont);
  const subW = node.displaySub ? measureText(node.displaySub, `500 11px ${FONT_MONO}`) : 0;
  const headerNeed = padX * 2 + glyphW + Math.max(titleW, subW) + 8;

  let maxDescW = 0;
  if (showDesc) {
    for (const line of node.descriptions) {
      maxDescW = Math.max(maxDescW, measureText(line, `400 12px ${FONT_SANS}`));
    }
  }
  const bodyNeed = showDesc ? padX * 2 + maxDescW + 10 : 0;
  const width = Math.ceil(Math.max(134, headerNeed, bodyNeed));

  if (!showDesc) {
    const height = node.displaySub ? 56 : 48;
    return { width, height, headerH: height, rowH: 24, padX, glyphW, showDesc: false, kind: 'state' };
  }

  const headerH = node.displaySub ? 46 : 38;
  const rowH = 24;
  const height = headerH + node.descriptions.length * rowH + 12;
  return { width, height, headerH, rowH, padX, glyphW, showDesc: true, kind: 'state' };
}

function getStateMaxLabelWidth(transitions, opts) {
  if (!opts.showEdgeLabels) return 0;
  let maxW = 0;
  for (const tr of transitions) {
    if (tr.label) {
      maxW = Math.max(maxW, measureText(tr.label, `500 11.5px ${FONT_SANS}`) + 20);
    }
  }
  return maxW;
}

function computeStateNoteMetrics(note) {
  const padX = 12;
  const padY = 9;
  const lineH = 18;
  const lines = note.lines.length ? note.lines : [''];
  const maxW = Math.max(...lines.map(l => measureText(l, `400 11.5px ${FONT_SANS}`)), 60);
  return {
    width: Math.ceil(maxW + padX * 2 + 10),
    height: Math.ceil(lines.length * lineH + padY * 2),
    padX,
    padY,
    lineH
  };
}

function computeStateNotePositions(model, positions, metricsMap, opts, direction = 'LR') {
  const noteLayout = new Map();
  if (!opts.showNotes || !model.notes.length) return noteLayout;
  const isHorizontal = direction === 'LR' || direction === 'RL';
  const perTargetCount = new Map();
  for (const note of model.notes) {
    const tPos = positions.get(note.targetId);
    const tMet = metricsMap.get(note.targetId);
    if (!tPos || !tMet) continue;
    const nm = computeStateNoteMetrics(note);
    const idx = perTargetCount.get(note.targetId) || 0;
    perTargetCount.set(note.targetId, idx + 1);
    if (isHorizontal) {
      // Place notes above/below target in LR mode so they never cover horizontal transition arrows
      const placeAbove = idx % 2 === 0;
      const x = Math.round(tPos.x + (tMet.width - nm.width) / 2);
      const y = placeAbove
        ? Math.round(tPos.y - nm.height - 28)
        : Math.round(tPos.y + tMet.height + 28);
      noteLayout.set(note.id, { note, x, y, placement: placeAbove ? 'top' : 'bottom', ...nm });
    } else {
      const gap = 36;
      const x = note.side === 'left' ? Math.round(tPos.x - nm.width - gap) : Math.round(tPos.x + tMet.width + gap);
      const y = Math.round(tPos.y + (tMet.height - nm.height) / 2 + idx * (nm.height + 12));
      noteLayout.set(note.id, { note, x, y, placement: note.side, ...nm });
    }
  }
  return noteLayout;
}

export function computeStateLayoutAndMetrics(model, direction, opts) {
  const metricsMap = new Map();
  for (const node of model.nodes) {
    if (!node.isComposite) {
      metricsMap.set(node.id, computeStateNodeMetric(node, opts, direction));
    }
  }

  // Compute depth for each composite state so we lay out innermost composites first
  function getDepth(node) {
    let d = 0;
    let cur = node;
    const seen = new Set();
    while (cur && cur.parentId && !seen.has(cur.id)) {
      seen.add(cur.id);
      d++;
      cur = model.nodeMap.get(cur.parentId);
    }
    return d;
  }

  const composites = model.nodes
    .filter(n => n.isComposite)
    .sort((a, b) => getDepth(b) - getDepth(a));

  function layoutScope(childIds, scopeTransitions, isNested) {
    const childSet = new Set(childIds);
    const dirEdges = [];
    const undirPairs = [];
    const startIds = new Set();
    const endIds = new Set();

    for (const id of childIds) {
      const n = model.nodeMap.get(id);
      if (n && n.kind === 'start') startIds.add(id);
      if (n && n.kind === 'end') endIds.add(id);
    }
    for (const tr of scopeTransitions) {
      if (childSet.has(tr.from) && childSet.has(tr.to)) {
        dirEdges.push([tr.from, tr.to]);
        undirPairs.push([tr.from, tr.to]);
      }
    }

    const maxLabelW = getStateMaxLabelWidth(
      scopeTransitions.filter(tr => childSet.has(tr.from) && childSet.has(tr.to)),
      opts
    );
    const colGapLR = isNested
      ? Math.max(105, Math.min(200, Math.ceil(maxLabelW) + 56))
      : Math.max(150, Math.min(265, Math.ceil(maxLabelW) + 86));
    const rowGapLR = isNested ? 46 : 64;
    const rowGapTB = isNested ? 92 : 118;
    const colGapTB = isNested
      ? Math.max(88, Math.min(180, Math.ceil(maxLabelW * 0.65) + 34))
      : Math.max(116, Math.min(220, Math.ceil(maxLabelW * 0.72) + 46));

    return layoutLayeredGraph({
      nodeIds: childIds,
      directedEdges: dirEdges,
      undirectedPairs: undirPairs,
      metricsMap,
      direction,
      colGapLR,
      rowGapLR,
      rowGapTB,
      colGapTB,
      originX: isNested ? 0 : 60,
      originY: isNested ? 0 : 60,
      startIds,
      endIds,
      leafBias: 0
    });
  }

  // Bottom-up composite sizing
  for (const comp of composites) {
    const headerH = comp.displaySub ? 44 : 36;
    const padX = 28;
    const padTop = headerH + 22;
    const padBottom = 24;
    const regionGap = 32;

    const byRegion = new Map();
    for (const cid of comp.children) {
      const cn = model.nodeMap.get(cid);
      const rIdx = cn ? cn.regionIndex : 0;
      if (!byRegion.has(rIdx)) byRegion.set(rIdx, []);
      byRegion.get(rIdx).push(cid);
    }
    const regionKeys = [...byRegion.keys()].sort((a, b) => a - b);
    const childOffsets = new Map();
    const regionDividers = [];

    let contentW = 160;
    let curY = padTop;

    regionKeys.forEach((rKey, idx) => {
      const rIds = byRegion.get(rKey);
      const rPos = layoutScope(rIds, model.transitions, true);
      let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
      for (const id of rIds) {
        const p = rPos.get(id);
        const m = metricsMap.get(id);
        minX = Math.min(minX, p.x);
        minY = Math.min(minY, p.y);
        maxX = Math.max(maxX, p.x + m.width);
        maxY = Math.max(maxY, p.y + m.height);
      }
      if (!isFinite(minX)) { minX = 0; minY = 0; maxX = 120; maxY = 48; }
      const rW = maxX - minX;
      const rH = maxY - minY;
      contentW = Math.max(contentW, rW);

      if (idx > 0) {
        regionDividers.push(curY - regionGap / 2);
      }
      const hasSelfLoop = rIds.some(id => model.transitions.some(t => t.from === id && t.to === id));
      const loopTopHeadroom = hasSelfLoop ? 54 : 0;
      for (const id of rIds) {
        const p = rPos.get(id);
        childOffsets.set(id, {
          dx: Math.round(padX + (p.x - minX)),
          dy: Math.round(curY + loopTopHeadroom + (p.y - minY))
        });
      }
      curY += loopTopHeadroom + rH + (idx < regionKeys.length - 1 ? regionGap : 0);
    });

    const titleW = measureText(comp.displayTitle, `600 13.5px ${FONT_SANS}`) + 48;
    const width = Math.ceil(Math.max(contentW + padX * 2, titleW));
    const height = Math.ceil(Math.max(100, curY + padBottom));
    metricsMap.set(comp.id, {
      width,
      height,
      headerH,
      padX: 16,
      isComposite: true,
      childOffsets,
      regionDividers,
      kind: 'composite'
    });
  }

  // Map any transition endpoint inside a composite to its top-level ancestor for top-level layering
  function topAncestor(id) {
    let cur = model.nodeMap.get(id);
    const seen = new Set();
    while (cur && cur.parentId && model.nodeMap.has(cur.parentId) && !seen.has(cur.id)) {
      seen.add(cur.id);
      cur = model.nodeMap.get(cur.parentId);
    }
    return cur ? cur.id : id;
  }

  const topIds = model.nodes.filter(n => !n.parentId).map(n => n.id);
  const topTransitions = model.transitions.map(tr => ({
    ...tr,
    from: topAncestor(tr.from),
    to: topAncestor(tr.to)
  })).filter(tr => tr.from !== tr.to);

  const positions = layoutScope(topIds, topTransitions, false);

  // Propagate positions top-down to composite children
  const topDownComposites = [...composites].reverse();
  for (const comp of topDownComposites) {
    const cPos = positions.get(comp.id);
    const cMet = metricsMap.get(comp.id);
    if (!cPos || !cMet || !cMet.childOffsets) continue;
    for (const [cid, off] of cMet.childOffsets.entries()) {
      positions.set(cid, { x: cPos.x + off.dx, y: cPos.y + off.dy });
    }
  }

  return { metricsMap, positions };
}

export function computeStateRoutes(model, positions, metricsMap, direction) {
  // Exclude composite containers from obstacle dodging so internal/crossing edges route cleanly
  const leafObstacleIds = model.nodes.filter(n => !n.isComposite).map(n => n.id);
  return routeGraphEdges({
    nodeIds: model.nodes.map(n => n.id),
    edges: model.transitions,
    positions,
    metricsMap,
    direction,
    stubLength: 18,
    obstacleIds: leafObstacleIds,
    selfLoopMode: 'top'
  });
}

registerDiagramEngine({
  type: 'state',
  badge: 'ST',
  label: '状态图',
  keywords: ['stateDiagram-v2', 'stateDiagram'],
  syntaxHint: 'stateDiagram-v2',
  supportsDirection: true,
  defaultDirection: 'LR',
  edgeLabelOptionText: '流转说明标签',
  searchPlaceholder: '输入状态名或说明快速定位...',
  emptySearchText: '没有匹配的状态',
  relayoutOpts: ['showStateDescriptions', 'showNotes'],

  match(code) {
    return /^\s*stateDiagram(?:-v2)?\b/m.test(code);
  },
  findRawStart(text) {
    const m = text.match(/\bstateDiagram(?:-v2)?\b/);
    return m ? m.index : -1;
  },
  detectDirection(code) {
    const m = code.match(/^\s*direction\s+(LR|RL|TB|TD|BT)\b/im);
    if (!m) return null;
    const d = m[1].toUpperCase();
    return (d === 'TB' || d === 'TD' || d === 'BT') ? 'TB' : 'LR';
  },
  parse(code) {
    return parseMermaidState(code);
  },
  computeMetrics(model, opts, direction = 'LR') {
    return computeStateLayoutAndMetrics(model, direction, opts).metricsMap;
  },
  computeLayout(model, metricsMap, direction, opts) {
    const res = computeStateLayoutAndMetrics(model, direction, opts);
    metricsMap.clear();
    res.metricsMap.forEach((v, k) => metricsMap.set(k, v));
    return res.positions;
  },
  onNodeDrag(model, nodeId, newPos, prevPos, positions) {
    const node = model.nodeMap.get(nodeId);
    if (!node || !node.isComposite) return;
    const dx = newPos.x - prevPos.x;
    const dy = newPos.y - prevPos.y;
    const shiftChildren = (parentId) => {
      const parent = model.nodeMap.get(parentId);
      if (!parent || !parent.children.length) return;
      for (const cid of parent.children) {
        const cp = positions.get(cid);
        if (cp) {
          positions.set(cid, { x: cp.x + dx, y: cp.y + dy });
        }
        shiftChildren(cid);
      }
    };
    shiftChildren(nodeId);
  },
  computeBounds(model, positions, metricsMap, direction, opts) {
    if (!model || !model.nodes.length) {
      return { minX: 0, minY: 0, maxX: 800, maxY: 600, width: 800, height: 600 };
    }
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const node of model.nodes) {
      const p = positions.get(node.id);
      const m = metricsMap.get(node.id);
      if (!p || !m) continue;
      minX = Math.min(minX, p.x);
      minY = Math.min(minY, p.y);
      maxX = Math.max(maxX, p.x + m.width);
      maxY = Math.max(maxY, p.y + m.height);
    }
    const routes = computeStateRoutes(model, positions, metricsMap, direction);
    for (const r of routes) {
      const labelHalfW = (opts.showEdgeLabels && r.edge.label)
        ? Math.ceil(measureText(r.edge.label, `500 11.5px ${FONT_SANS}`) / 2 + 16)
        : 24;
      const pts = [r.p1, r.p2, r.s1, r.s2, r.c1, r.c2];
      for (const pt of pts) {
        minX = Math.min(minX, pt.x - 24);
        maxX = Math.max(maxX, pt.x + 24);
        minY = Math.min(minY, pt.y - 24);
        maxY = Math.max(maxY, pt.y + 24);
      }
      minX = Math.min(minX, r.labelPos.x - labelHalfW);
      maxX = Math.max(maxX, r.labelPos.x + labelHalfW);
      minY = Math.min(minY, r.labelPos.y - 20);
      maxY = Math.max(maxY, r.labelPos.y + 20);
    }
    const noteLayout = computeStateNotePositions(model, positions, metricsMap, opts, direction);
    for (const nl of noteLayout.values()) {
      minX = Math.min(minX, nl.x);
      minY = Math.min(minY, nl.y);
      maxX = Math.max(maxX, nl.x + nl.width);
      maxY = Math.max(maxY, nl.y + nl.height);
    }
    return {
      minX, minY, maxX, maxY,
      width: Math.max(200, maxX - minX),
      height: Math.max(160, maxY - minY)
    };
  },
  renderSvg({ model, positions, metrics, direction, opts, palette: pal, focusNode, focusEdge, forExport }) {
    const routes = computeStateRoutes(model, positions, metrics, direction);
    const noteLayout = computeStateNotePositions(model, positions, metrics, opts, direction);

    const relatedNodes = new Set();
    const relatedEdges = new Set();
    if (focusNode) {
      relatedNodes.add(focusNode);
      const fn = model.nodeMap.get(focusNode);
      if (fn && fn.isComposite) {
        const addDesc = (id) => {
          const cur = model.nodeMap.get(id);
          if (!cur) return;
          for (const cid of cur.children) {
            relatedNodes.add(cid);
            addDesc(cid);
          }
        };
        addDesc(focusNode);
      }
      for (const tr of model.transitions) {
        if (relatedNodes.has(tr.from) || relatedNodes.has(tr.to)) {
          relatedEdges.add(tr.id);
          relatedNodes.add(tr.from);
          relatedNodes.add(tr.to);
        }
      }
    } else if (focusEdge) {
      relatedEdges.add(focusEdge);
      const tr = model.transitions.find(t => t.id === focusEdge);
      if (tr) {
        relatedNodes.add(tr.from);
        relatedNodes.add(tr.to);
      }
    }
    const hasFocus = Boolean(focusNode || focusEdge);

    const defs = `
      <defs>
        <filter id="card-shadow" x="-12%" y="-12%" width="128%" height="132%">
          <feDropShadow dx="0" dy="4" stdDeviation="6" flood-color="${pal.cardShadow}" flood-opacity="1"/>
        </filter>
      </defs>`;

    // 1. Composite containers rendered beneath edges & leaf nodes
    const compositeNodes = model.nodes.filter(n => n.isComposite);
    const compositesMarkup = compositeNodes.map(node => {
      const pos = positions.get(node.id);
      const m = metrics.get(node.id);
      if (!pos || !m) return '';
      const isSelected = !forExport && focusNode === node.id;
      const isDimmed = hasFocus && !relatedNodes.has(node.id);
      const borderCol = isSelected ? pal.cardSelected : pal.cardBorder;
      const borderW = isSelected ? 2 : 1.2;
      const clipId = `clip-st-comp-${node.index}`;
      const dividers = (m.regionDividers || []).map(y =>
        `<line x1="12" y1="${y}" x2="${m.width - 12}" y2="${y}" stroke="${pal.cardBorder}" stroke-width="1.2" stroke-dasharray="6 5"/>`
      ).join('');
      const headerText = node.displaySub
        ? `<text x="16" y="20" font-family='${FONT_SANS}' font-size="13" font-weight="600" fill="${pal.inkPrimary}">${escapeXml(node.displayTitle)}</text>
           <text x="16" y="35" font-family='${FONT_MONO}' font-size="10.5" font-weight="500" fill="${pal.inkMuted}">${escapeXml(node.displaySub)}</text>`
        : `<text x="16" y="23" font-family='${FONT_MONO}' font-size="13" font-weight="600" fill="${pal.inkPrimary}">${escapeXml(node.displayTitle)}</text>`;
      return `
        <g class="diagram-node ${isDimmed ? 'diagram-dimmed' : ''}" data-node-id="${escapeXml(node.id)}" transform="translate(${pos.x}, ${pos.y})">
          <clipPath id="${clipId}">
            <rect x="0" y="0" width="${m.width}" height="${m.height}" rx="14"/>
          </clipPath>
          <rect x="0" y="0" width="${m.width}" height="${m.height}" rx="14" fill="${pal.compositeBg}" filter="url(#card-shadow)"/>
          <g clip-path="url(#${clipId})">
            <rect x="0" y="0" width="${m.width}" height="${m.headerH}" fill="${pal.cardHeaderBg}"/>
            <line x1="0" y1="${m.headerH}" x2="${m.width}" y2="${m.headerH}" stroke="${pal.cardDivider}" stroke-width="1"/>
          </g>
          ${headerText}
          ${dividers}
          <rect x="0" y="0" width="${m.width}" height="${m.height}" rx="14" fill="none" stroke="${borderCol}" stroke-width="${borderW}"/>
        </g>`;
    }).join('');

    // 2. Notes & dashed tethers
    const notesMarkup = [...noteLayout.values()].map(nl => {
      const tPos = positions.get(nl.note.targetId);
      const tMet = metrics.get(nl.note.targetId);
      const isDimmed = hasFocus && !relatedNodes.has(nl.note.targetId);
      let tx, ty, nx, ny;
      if (nl.placement === 'top') {
        tx = tPos.x + tMet.width / 2; ty = tPos.y;
        nx = nl.x + nl.width / 2; ny = nl.y + nl.height;
      } else if (nl.placement === 'bottom') {
        tx = tPos.x + tMet.width / 2; ty = tPos.y + tMet.height;
        nx = nl.x + nl.width / 2; ny = nl.y;
      } else if (nl.placement === 'left') {
        tx = tPos.x; ty = tPos.y + tMet.height / 2;
        nx = nl.x + nl.width; ny = nl.y + nl.height / 2;
      } else {
        tx = tPos.x + tMet.width; ty = tPos.y + tMet.height / 2;
        nx = nl.x; ny = nl.y + nl.height / 2;
      }
      const fold = 10;
      const foldPath = `M 0 0 L ${nl.width - fold} 0 L ${nl.width} ${fold} L ${nl.width} ${nl.height} L 0 ${nl.height} Z`;
      const creasePath = `M ${nl.width - fold} 0 L ${nl.width - fold} ${fold} L ${nl.width} ${fold}`;
      const textLines = nl.note.lines.map((line, i) =>
        `<text x="${nl.padX}" y="${nl.padY + 12 + i * nl.lineH}" font-family='${FONT_SANS}' font-size="11.5" fill="${pal.noteFg}">${escapeXml(line)}</text>`
      ).join('');
      return `
        <g class="diagram-edge ${isDimmed ? 'diagram-dimmed' : ''}">
          <line x1="${tx.toFixed(1)}" y1="${ty.toFixed(1)}" x2="${nx.toFixed(1)}" y2="${ny.toFixed(1)}"
                stroke="${pal.noteBd}" stroke-width="1.3" stroke-dasharray="4 3.5"/>
          <g transform="translate(${nl.x}, ${nl.y})">
            <path d="${foldPath}" fill="${pal.noteBg}" stroke="${pal.noteBd}" stroke-width="1.1" filter="url(#card-shadow)"/>
            <path d="${creasePath}" fill="none" stroke="${pal.noteBd}" stroke-width="1"/>
            ${textLines}
          </g>
        </g>`;
    }).join('');

    // 3. Transitions (arrows + label pills collected for top layer)
    const labelsMarkupList = [];
    const edgesMarkup = routes.map(route => {
      const tr = route.edge;
      const isActive = relatedEdges.has(tr.id);
      const isDimmed = hasFocus && !isActive;
      const stroke = isActive ? pal.edgeHighlight : pal.edgeStroke;
      const strokeWidth = isActive ? 2.15 : 1.6;
      const labelBg = isActive ? pal.accent : pal.edgeLabelBg;
      const labelBd = isActive ? pal.accent : pal.edgeLabelBd;
      const labelFg = isActive ? '#FFFFFF' : pal.edgeLabelFg;

      // End the incoming stub slightly behind the arrowhead tip so linecap never pokes through
      const stubEnd2 = {
        x: route.p2.x + route.n2.x * 8,
        y: route.p2.y + route.n2.y * 8
      };
      const arrow = buildArrowheadMarkup(route.p2, route.n2, stroke, 10.5, 4.8);

      if (opts.showEdgeLabels && tr.label) {
        const tw = measureText(tr.label, `500 11.5px ${FONT_SANS}`);
        const bw = Math.ceil(tw + 20);
        const bh = 23;
        const lx = route.labelPos.x - bw / 2;
        const ly = route.labelPos.y - bh / 2;
        labelsMarkupList.push(`
          <g class="diagram-edge ${isDimmed ? 'diagram-dimmed' : ''}" data-edge-id="${escapeXml(tr.id)}">
            <rect x="${lx.toFixed(1)}" y="${ly.toFixed(1)}" width="${bw}" height="${bh}" rx="11.5"
                  fill="${labelBg}" stroke="${labelBd}" stroke-width="1"/>
            <text x="${route.labelPos.x.toFixed(1)}" y="${(route.labelPos.y + 4).toFixed(1)}"
                  text-anchor="middle" font-family='${FONT_SANS}' font-size="11.5" font-weight="500"
                  fill="${labelFg}">${escapeXml(tr.label)}</text>
          </g>`);
      }

      return `
        <g class="diagram-edge ${isDimmed ? 'diagram-dimmed' : ''}" data-edge-id="${escapeXml(tr.id)}">
          ${forExport ? '' : `<path class="diagram-edge-hit" d="${route.d}" fill="none" stroke="transparent" stroke-width="15"/>`}
          <line x1="${route.p1.x.toFixed(1)}" y1="${route.p1.y.toFixed(1)}" x2="${route.s1.x.toFixed(1)}" y2="${route.s1.y.toFixed(1)}" stroke="${stroke}" stroke-width="${strokeWidth}" stroke-linecap="round"/>
          <line x1="${route.s2.x.toFixed(1)}" y1="${route.s2.y.toFixed(1)}" x2="${stubEnd2.x.toFixed(1)}" y2="${stubEnd2.y.toFixed(1)}" stroke="${stroke}" stroke-width="${strokeWidth}" stroke-linecap="round"/>
          <path d="${route.curveD}" fill="none" stroke="${stroke}" stroke-width="${strokeWidth}" stroke-linecap="round"/>
          ${arrow}
        </g>`;
    }).join('');

    // 4. Leaf state nodes
    const leafNodes = model.nodes.filter(n => !n.isComposite);
    const nodesMarkup = leafNodes.map(node => {
      const pos = positions.get(node.id);
      const m = metrics.get(node.id);
      if (!pos || !m) return '';
      const isSelected = !forExport && focusNode === node.id;
      const isDimmed = hasFocus && !relatedNodes.has(node.id);
      const borderCol = isSelected ? pal.cardSelected : pal.cardBorder;

      if (node.kind === 'start') {
        const cx = m.width / 2, cy = m.height / 2;
        return `
          <g class="diagram-node ${isDimmed ? 'diagram-dimmed' : ''}" data-node-id="${escapeXml(node.id)}" transform="translate(${pos.x}, ${pos.y})">
            <circle cx="${cx}" cy="${cy}" r="14" fill="${pal.cardBg}" stroke="${isSelected ? pal.cardSelected : pal.cardBorder}" stroke-width="${isSelected ? 2 : 1.2}" filter="url(#card-shadow)"/>
            <circle cx="${cx}" cy="${cy}" r="8.2" fill="${isSelected ? pal.accent : pal.inkPrimary}"/>
          </g>`;
      }

      if (node.kind === 'end') {
        const cx = m.width / 2, cy = m.height / 2;
        return `
          <g class="diagram-node ${isDimmed ? 'diagram-dimmed' : ''}" data-node-id="${escapeXml(node.id)}" transform="translate(${pos.x}, ${pos.y})">
            <circle cx="${cx}" cy="${cy}" r="15" fill="${pal.cardBg}" stroke="${isSelected ? pal.cardSelected : pal.inkPrimary}" stroke-width="2" filter="url(#card-shadow)"/>
            <circle cx="${cx}" cy="${cy}" r="8.2" fill="${isSelected ? pal.accent : pal.inkPrimary}"/>
          </g>`;
      }

      if (node.kind === 'choice') {
        const cx = m.width / 2, cy = m.height / 2;
        const pts = `${cx},2 ${m.width - 2},${cy} ${cx},${m.height - 2} 2,${cy}`;
        return `
          <g class="diagram-node ${isDimmed ? 'diagram-dimmed' : ''}" data-node-id="${escapeXml(node.id)}" transform="translate(${pos.x}, ${pos.y})">
            <polygon points="${pts}" fill="${pal.cardBg}" stroke="${isSelected ? pal.cardSelected : pal.accent}" stroke-width="${isSelected ? 2.2 : 1.6}" stroke-linejoin="round" filter="url(#card-shadow)"/>
            <circle cx="${cx}" cy="${cy}" r="3.2" fill="${pal.accent}"/>
          </g>`;
      }

      if (node.kind === 'fork' || node.kind === 'join') {
        return `
          <g class="diagram-node ${isDimmed ? 'diagram-dimmed' : ''}" data-node-id="${escapeXml(node.id)}" transform="translate(${pos.x}, ${pos.y})">
            <rect x="0" y="0" width="${m.width}" height="${m.height}" rx="5" fill="${isSelected ? pal.accent : pal.inkPrimary}" filter="url(#card-shadow)"/>
          </g>`;
      }

      // Regular state card
      const barColor = ACCENT_PALETTE[node.colorIndex % ACCENT_PALETTE.length];
      const borderW = isSelected ? 2 : 1.15;
      const clipId = `clip-st-${node.index}`;
      const glyphX = m.padX + 6;
      const glyphY = m.showDesc ? (m.headerH / 2 + 1) : (m.height / 2 + 1);
      const textX = m.padX + m.glyphW;

      const statusGlyph = node.isTerminal
        ? `<circle cx="${glyphX}" cy="${glyphY}" r="5.4" fill="none" stroke="${barColor}" stroke-width="1.4"/>
           <circle cx="${glyphX}" cy="${glyphY}" r="2.7" fill="${barColor}"/>`
        : `<circle cx="${glyphX}" cy="${glyphY}" r="4.5" fill="${pal.cardBg}" stroke="${barColor}" stroke-width="2"/>`;

      let titleMarkup = '';
      if (node.displaySub) {
        const y1 = m.showDesc ? 21 : 24;
        const y2 = m.showDesc ? 36 : 41;
        titleMarkup = `
          <text x="${textX}" y="${y1}" font-family='${FONT_SANS}' font-size="13.5" font-weight="600" fill="${pal.inkPrimary}">${escapeXml(node.displayTitle)}</text>
          <text x="${textX}" y="${y2}" font-family='${FONT_MONO}' font-size="10.8" font-weight="500" fill="${pal.inkMuted}">${escapeXml(node.displaySub)}</text>`;
      } else {
        const ty = m.showDesc ? (m.headerH / 2 + 5) : (m.height / 2 + 5);
        titleMarkup = `
          <text x="${textX}" y="${ty}" font-family='${FONT_MONO}' font-size="13.5" font-weight="600" fill="${pal.inkPrimary}">${escapeXml(node.displayTitle)}</text>`;
      }

      const descMarkup = m.showDesc
        ? node.descriptions.map((line, i) => {
            const ly = m.headerH + 18 + i * m.rowH;
            return `<text x="${m.padX}" y="${ly}" font-family='${FONT_SANS}' font-size="11.8" fill="${pal.inkSecondary}">${escapeXml(line)}</text>`;
          }).join('')
        : '';

      const headerBand = m.showDesc
        ? `<rect x="0" y="0" width="${m.width}" height="${m.headerH}" fill="${pal.cardHeaderBg}"/>
           <line x1="0" y1="${m.headerH}" x2="${m.width}" y2="${m.headerH}" stroke="${pal.cardDivider}" stroke-width="1"/>`
        : '';

      // Subtle inner double-frame hint for terminal states (no outgoing transitions)
      const terminalInner = node.isTerminal
        ? `<rect x="3.5" y="3.5" width="${m.width - 7}" height="${m.height - 7}" rx="9" fill="none" stroke="${barColor}" stroke-opacity="0.28" stroke-width="1"/>`
        : '';

      return `
        <g class="diagram-node ${isDimmed ? 'diagram-dimmed' : ''}" data-node-id="${escapeXml(node.id)}" transform="translate(${pos.x}, ${pos.y})">
          <clipPath id="${clipId}">
            <rect x="0" y="0" width="${m.width}" height="${m.height}" rx="12"/>
          </clipPath>
          <rect x="0" y="0" width="${m.width}" height="${m.height}" rx="12" fill="${pal.cardBg}" filter="url(#card-shadow)"/>
          <g clip-path="url(#${clipId})">
            ${headerBand}
            <rect x="0" y="0" width="${m.width}" height="3.5" fill="${barColor}"/>
          </g>
          ${terminalInner}
          ${statusGlyph}
          ${titleMarkup}
          ${descMarkup}
          <rect x="0" y="0" width="${m.width}" height="${m.height}" rx="12" fill="none" stroke="${borderCol}" stroke-width="${borderW}"/>
        </g>`;
    }).join('');

    return defs +
      `<g class="st-composites-layer">${compositesMarkup}</g>` +
      `<g class="st-notes-layer">${notesMarkup}</g>` +
      `<g class="st-edges-layer">${edgesMarkup}</g>` +
      `<g class="st-nodes-layer">${nodesMarkup}</g>` +
      `<g class="st-labels-layer">${labelsMarkupList.join('')}</g>`;
  },
  getStatsText(model) {
    const stateCount = model.nodes.filter(n => n.kind === 'state').length;
    return `${stateCount} 个状态 · ${model.transitions.length} 条流转`;
  },
  getSearchItems(model) {
    return model.nodes
      .filter(n => n.kind !== 'start' && n.kind !== 'end')
      .map(n => ({
        id: n.id,
        title: n.displayTitle,
        subtitle: n.isTerminal ? `${n.id} · 终态` : n.id
      }));
  },
  getNodeFocusText(model, nodeId) {
    const node = model.nodeMap.get(nodeId);
    if (!node) return '';
    const inCount = model.transitions.filter(t => t.to === nodeId).length;
    const outCount = model.transitions.filter(t => t.from === nodeId).length;
    const tag = node.isTerminal ? '（终态）' : (node.kind === 'start' ? '（起始）' : (node.kind === 'end' ? '（结束）' : ''));
    return `已聚焦 <code>${escapeXml(node.displayTitle)}</code>${tag} · ${inCount} 条入边 · ${outCount} 条出边`;
  },
  getEdgeHoverText(model, edgeId) {
    const tr = model.transitions.find(t => t.id === edgeId);
    if (!tr) return '';
    const fn = model.nodeMap.get(tr.from);
    const tn = model.nodeMap.get(tr.to);
    const fromName = fn ? fn.displayTitle : tr.from;
    const toName = tn ? tn.displayTitle : tr.to;
    const mid = tr.label ? `── ${escapeXml(tr.label)} ──▶` : '────▶';
    return `<code>${escapeXml(fromName)}</code> ${mid} <code>${escapeXml(toName)}</code>`;
  },
  renderLegendHtml() {
    return `
      <div class="legend-title">
        <span>状态图（State Diagram）图例</span>
        <span class="legend-title-hint">与画布图形 1:1 对应</span>
      </div>
      <div class="legend-grid">
        <span class="legend-icon" aria-hidden="true">
          <svg viewBox="0 0 56 22" fill="none">
            <circle cx="28" cy="11" r="8" fill="var(--card-bg)" stroke="currentColor" stroke-opacity="0.4" stroke-width="1.2"/>
            <circle cx="28" cy="11" r="5" fill="currentColor"/>
          </svg>
        </span>
        <span class="legend-desc"><span><strong>起始状态</strong>（流程入口）</span><span class="legend-syntax">[*] --&gt;</span></span>

        <span class="legend-icon" aria-hidden="true">
          <svg viewBox="0 0 56 22" fill="none">
            <rect x="7" y="3" width="42" height="16" rx="5" fill="var(--card-bg)" stroke="currentColor" stroke-opacity="0.55" stroke-width="1.3"/>
            <circle cx="15" cy="11" r="2.7" fill="none" stroke="var(--accent)" stroke-width="1.5"/>
            <line x1="22" y1="11" x2="42" y2="11" stroke="currentColor" stroke-opacity="0.55" stroke-width="1.6" stroke-linecap="round"/>
          </svg>
        </span>
        <span class="legend-desc"><span><strong>普通状态</strong>（含后续流转）</span><span class="legend-syntax">STATE</span></span>

        <span class="legend-icon" aria-hidden="true">
          <svg viewBox="0 0 56 22" fill="none">
            <rect x="7" y="3" width="42" height="16" rx="5" fill="var(--card-bg)" stroke="currentColor" stroke-opacity="0.55" stroke-width="1.3"/>
            <rect x="9.5" y="5.5" width="37" height="11" rx="3" fill="none" stroke="var(--accent)" stroke-opacity="0.45" stroke-width="1"/>
            <circle cx="16" cy="11" r="3" fill="none" stroke="var(--accent)" stroke-width="1.2"/>
            <circle cx="16" cy="11" r="1.4" fill="var(--accent)"/>
            <line x1="23" y1="11" x2="41" y2="11" stroke="currentColor" stroke-opacity="0.55" stroke-width="1.6" stroke-linecap="round"/>
          </svg>
        </span>
        <span class="legend-desc"><span><strong>终态</strong>（无后续出边）</span><span class="legend-syntax">终态</span></span>

        <span class="legend-icon" aria-hidden="true">
          <svg viewBox="0 0 56 22" fill="none">
            <circle cx="28" cy="11" r="8" fill="var(--card-bg)" stroke="currentColor" stroke-width="1.8"/>
            <circle cx="28" cy="11" r="4.5" fill="currentColor"/>
          </svg>
        </span>
        <span class="legend-desc"><span><strong>结束伪状态</strong>（显式终止）</span><span class="legend-syntax">--&gt; [*]</span></span>

        <span class="legend-icon" aria-hidden="true">
          <svg viewBox="0 0 56 22" fill="none">
            <polygon points="28,3 36,11 28,19 20,11" fill="var(--card-bg)" stroke="var(--accent)" stroke-width="1.4"/>
            <circle cx="28" cy="11" r="1.8" fill="var(--accent)"/>
          </svg>
        </span>
        <span class="legend-desc"><span><strong>条件分支</strong>（Choice）</span><span class="legend-syntax">&lt;&lt;choice&gt;&gt;</span></span>

        <span class="legend-icon" aria-hidden="true">
          <svg viewBox="0 0 56 22" fill="none">
            <line x1="6" y1="11" x2="44" y2="11" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/>
            <path d="M 50 11 L 41 6.5 L 43 11 L 41 15.5 Z" fill="currentColor"/>
          </svg>
        </span>
        <span class="legend-desc"><span><strong>状态流转</strong>（触发事件/条件）</span><span class="legend-syntax">--&gt;</span></span>
      </div>
      <div class="legend-rule">
        支持 <code>stateDiagram</code> / <code>stateDiagram-v2</code>、中文流转说明、状态别名、复合嵌套状态、并发区域、条件分支与备注。悬停任意连线可在左下角查看中文流转解读。
      </div>
      <div class="legend-sub">
        操作：滚轮缩放，拖动画布平移，拖动状态卡片可微调导出位置，点击状态卡片聚焦上下游。<br/>
        快捷键：<span class="kbd">F</span> 适应画布 · <span class="kbd">0</span> 100% · <span class="kbd">/</span> 定位状态 · <span class="kbd">Esc</span> 清除选中
      </div>`;
  },
  renderExportHeaderRight({ palette: pal, rightEdge, hy, titleW, statsLabel, statsW, vbW, pad }) {
    const cy = hy - 4;
    const items = [
      {
        label: '起始',
        iconW: 16,
        draw: (x0) => `
          <circle cx="${x0 + 8}" cy="${cy}" r="6.5" fill="${pal.cardBg}" stroke="${pal.cardBorder}" stroke-width="1"/>
          <circle cx="${x0 + 8}" cy="${cy}" r="3.8" fill="${pal.inkPrimary}"/>`
      },
      {
        label: '终态',
        iconW: 16,
        draw: (x0) => `
          <circle cx="${x0 + 8}" cy="${cy}" r="6" fill="none" stroke="${pal.accent}" stroke-width="1.3"/>
          <circle cx="${x0 + 8}" cy="${cy}" r="2.8" fill="${pal.accent}"/>`
      },
      {
        label: '流转',
        iconW: 24,
        draw: (x0) => `
          <line x1="${x0 + 1}" y1="${cy}" x2="${x0 + 18}" y2="${cy}" stroke="${pal.edgeStroke}" stroke-width="1.5" stroke-linecap="round"/>
          <path d="M ${x0 + 23} ${cy} L ${x0 + 16} ${cy - 3.6} L ${x0 + 17.5} ${cy} L ${x0 + 16} ${cy + 3.6} Z" fill="${pal.edgeStroke}"/>`
      }
    ];
    const itemGap = 14;
    const itemWidths = items.map(it => it.iconW + 5 + Math.ceil(measureText(it.label, `400 11px ${FONT_SANS}`)));
    const legendTotalW = itemWidths.reduce((a, b) => a + b, 0) + itemGap * (items.length - 1);
    const showVisualLegend = (vbW - pad * 2) > (titleW + statsW + legendTotalW + 56);
    if (!showVisualLegend) {
      return `<text x="${rightEdge}" y="${hy}" text-anchor="end" font-family='${FONT_MONO}' font-size="11" fill="${pal.inkMuted}">${escapeXml(statsLabel)}</text>`;
    }
    const legendStartX = rightEdge - legendTotalW;
    const statsX = legendStartX - 20;
    let cursorX = legendStartX;
    const parts = items.map((it, idx) => {
      const x0 = cursorX;
      const markup = `<g>${it.draw(x0)}<text x="${x0 + it.iconW + 5}" y="${hy}" font-family='${FONT_SANS}' font-size="11" fill="${pal.inkMuted}">${it.label}</text></g>`;
      cursorX += itemWidths[idx] + itemGap;
      return markup;
    }).join('');
    return `
      <text x="${statsX}" y="${hy}" text-anchor="end" font-family='${FONT_MONO}' font-size="11" fill="${pal.inkMuted}">${escapeXml(statsLabel)}</text>
      <line x1="${legendStartX - 10}" y1="${cy - 6}" x2="${legendStartX - 10}" y2="${cy + 6}" stroke="${pal.cardBorder}" stroke-width="1"/>
      ${parts}`;
  }
});
