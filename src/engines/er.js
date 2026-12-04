import { measureText, FONT_SANS, FONT_MONO, ACCENT_PALETTE, escapeXml } from '../core/utils.js';
import { layoutLayeredGraph } from '../core/layout.js';
import { routeGraphEdges } from '../core/router.js';
import { registerDiagramEngine } from '../core/registry.js';
/* ============================================================================
 * 3. ENGINE 1: MERMAID erDiagram
 * ========================================================================== */

function normalizeCard(token) {
  const t = token.trim().toLowerCase();
  if (t === '||' || t === '1' || t === 'only one') return 'ONE';
  if (t === 'o|' || t === '|o' || t === 'zero or one' || t === 'one or zero') return 'ZERO_OR_ONE';
  if (t === 'o{' || t === '}o' || t === '0+' || t === 'zero or more' || t === 'zero or many' || t === 'many') return 'ZERO_OR_MORE';
  if (t === '|{' || t === '}|' || t === '1+' || t === 'one or more' || t === 'one or many') return 'ONE_OR_MORE';
  return 'ONE';
}

function cardRawSymbol(type, side) {
  if (type === 'ONE') return '||';
  if (type === 'ZERO_OR_ONE') return side === 'left' ? '|o' : 'o|';
  if (type === 'ZERO_OR_MORE') return side === 'left' ? '}o' : 'o{';
  if (type === 'ONE_OR_MORE') return side === 'left' ? '}|' : '|{';
  return '||';
}

export function parseMermaidER(source) {
  const lines = source.replace(/\r\n/g, '\n').split('\n');
  const entityMap = new Map();
  const relations = [];

  function ensureEntity(id, alias) {
    const cleanId = id.replace(/^"|"$/g, '').trim();
    if (!entityMap.has(cleanId)) {
      entityMap.set(cleanId, {
        id: cleanId,
        alias: alias || cleanId,
        displayTitle: cleanId,
        displaySub: '',
        fields: []
      });
    }
    const ent = entityMap.get(cleanId);
    if (alias) {
      ent.alias = alias;
    }
    return ent;
  }

  let currentEntity = null;

  // Relationship regex covering Mermaid crow's foot + word forms
  const cardPattern = '(?:\\|\\||\\|o|o\\||\\}\\{|\\}\\|\\||\\|\\{|\\}\\|\\s?|\\}o|o\\{|\\}o|\\|\\{|\\}\\||1\\+|0\\+|1|only\\s+one|zero\\s+or\\s+one|one\\s+or\\s+zero|zero\\s+or\\s+more|zero\\s+or\\s+many|one\\s+or\\s+more|one\\s+or\\s+many|many)';
  const relRegex = new RegExp(
    '^("[^"]+"|[\\w\\-\\.]+)\\s+' +
    '(' + cardPattern + ')\\s*' +
    '(--|\\.\\.)\\s*' +
    '(' + cardPattern + ')\\s+' +
    '("[^"]+"|[\\w\\-\\.]+)' +
    '(?:\\s*:\\s*(.*))?$',
    'i'
  );

  const entityStartRegex = /^("[^"]+"|[\w\-\.]+)(?:\s*\[\s*(?:"([^"]*)"|([^\]]*))\s*\])?\s*\{\s*$/;

  for (let i = 0; i < lines.length; i++) {
    // Strip %% comments (outside quotes)
    let raw = lines[i].replace(/%%.*$/, '').trim();
    if (!raw) continue;
    if (/^erDiagram\b/i.test(raw)) continue;
    if (/^(direction|title|accTitle|accDescr|classDef|class|style|linkStyle)\b/i.test(raw)) continue;

    if (currentEntity) {
      if (raw === '}') {
        currentEntity = null;
        continue;
      }
      // Parse field line: type name [PK/FK/UK/PK,FK] ["comment"]
      let comment = '';
      const commentMatch = raw.match(/"([^"]*)"\s*$/);
      if (commentMatch) {
        comment = commentMatch[1].trim();
        raw = raw.slice(0, commentMatch.index).trim();
      }

      // Tokenize carefully allowing type like decimal(10,2) or varchar(64)
      const fieldMatch = raw.match(/^([^\s]+)\s+([^\s]+)(?:\s+(.*))?$/);
      if (fieldMatch) {
        const type = fieldMatch[1].replace(/~([^~]+)~/g, '<$1>');
        const name = fieldMatch[2];
        const keyPart = (fieldMatch[3] || '').trim();
        const keys = [];
        if (keyPart) {
          keyPart.split(/[\s,]+/).forEach(k => {
            const up = k.toUpperCase();
            if (up === 'PK' || up === 'FK' || up === 'UK') {
              if (!keys.includes(up)) keys.push(up);
            }
          });
        }
        currentEntity.fields.push({ type, name, keys, comment });
      }
      continue;
    }

    // Check entity block start
    const entMatch = raw.match(entityStartRegex);
    if (entMatch) {
      const id = entMatch[1].replace(/^"|"$/g, '');
      const alias = (entMatch[2] || entMatch[3] || '').trim();
      currentEntity = ensureEntity(id, alias || null);
      continue;
    }

    // Check single-line empty entity: foo["bar"] {}
    const emptyEntMatch = raw.match(/^("[^"]+"|[\w\-\.]+)(?:\s*\[\s*(?:"([^"]*)"|([^\]]*))\s*\])?\s*\{\s*\}\s*$/);
    if (emptyEntMatch) {
      const id = emptyEntMatch[1].replace(/^"|"$/g, '');
      const alias = (emptyEntMatch[2] || emptyEntMatch[3] || '').trim();
      ensureEntity(id, alias || null);
      continue;
    }

    // Check relationship
    const relMatch = raw.match(relRegex);
    if (relMatch) {
      const fromId = relMatch[1].replace(/^"|"$/g, '');
      const leftCard = normalizeCard(relMatch[2]);
      const lineStyle = relMatch[3] === '..' ? 'dashed' : 'solid';
      const rightCard = normalizeCard(relMatch[4]);
      const toId = relMatch[5].replace(/^"|"$/g, '');
      let label = (relMatch[6] || '').trim();
      if ((label.startsWith('"') && label.endsWith('"')) || (label.startsWith("'") && label.endsWith("'"))) {
        label = label.slice(1, -1);
      }
      ensureEntity(fromId);
      ensureEntity(toId);
      relations.push({
        id: `rel-${relations.length}`,
        from: fromId,
        to: toId,
        leftCard,
        rightCard,
        lineStyle,
        label
      });
    }
  }

  // Format displayTitle / displaySub gracefully for aliases like "Display Name (entity_id)"
  const entities = [...entityMap.values()];
  entities.forEach((ent, idx) => {
    const m = ent.alias.match(/^(.+?)\s*[（(]\s*([\w\-\.]+)\s*[)）]$/);
    if (m && m[2].toLowerCase() === ent.id.toLowerCase()) {
      ent.displayTitle = m[1].trim();
      ent.displaySub = ent.id;
    } else if (ent.alias !== ent.id) {
      ent.displayTitle = ent.alias;
      ent.displaySub = ent.id;
    } else {
      ent.displayTitle = ent.id;
      ent.displaySub = '';
    }
    ent.index = idx;
  });

  if (entities.length === 0) {
    throw new Error('未能解析出任何实体表，请检查 Mermaid erDiagram 语法。');
  }

  return { entities, relations };
}

export function computeErCardMetrics(entity, opts) {
  const padX = 16;
  const headerH = entity.displaySub ? 46 : 38;
  const rowH = 29;
  const footerPad = 8;

  const titleW = measureText(entity.displayTitle, `600 14px ${FONT_SANS}`);
  const subW = entity.displaySub ? measureText(entity.displaySub, `500 11px ${FONT_MONO}`) : 0;
  const headerNeed = Math.max(titleW, subW) + padX * 2 + 24;

  let maxTypeW = 0;
  let maxNameW = 0;
  let maxBadgeW = 0;
  let maxCommentW = 0;

  for (const f of entity.fields) {
    if (opts.showTypes) {
      maxTypeW = Math.max(maxTypeW, measureText(f.type, `500 11.5px ${FONT_MONO}`));
    }
    maxNameW = Math.max(maxNameW, measureText(f.name, `600 12.5px ${FONT_MONO}`));
    if (f.keys.length) {
      const bw = f.keys.length * 28 + (f.keys.length - 1) * 4;
      maxBadgeW = Math.max(maxBadgeW, bw);
    }
    if (opts.showComments && f.comment) {
      maxCommentW = Math.max(maxCommentW, measureText(f.comment, `400 11.5px ${FONT_SANS}`));
    }
  }

  const colGap = 12;
  let rowNeed = padX * 2 + maxNameW + 14;
  if (opts.showTypes && maxTypeW > 0) rowNeed += maxTypeW + colGap;
  if (maxBadgeW > 0) rowNeed += maxBadgeW + 12;
  if (opts.showComments && maxCommentW > 0) rowNeed += maxCommentW * 1.04 + 16;

  const width = Math.ceil(Math.max(226, headerNeed, rowNeed));
  const bodyH = entity.fields.length > 0 ? entity.fields.length * rowH + footerPad : 32;
  const height = headerH + bodyH;

  return {
    width,
    height,
    headerH,
    rowH,
    padX,
    maxTypeW,
    maxNameW,
    maxBadgeW,
    maxCommentW
  };
}

function isMany(card) {
  return card === 'ZERO_OR_MORE' || card === 'ONE_OR_MORE';
}
function isOne(card) {
  return card === 'ONE' || card === 'ZERO_OR_ONE';
}

export function computeErAutoLayout(model, metricsMap, direction) {
  const nodeIds = model.entities.map(e => e.id);
  const directedEdges = [];
  const undirectedPairs = [];
  for (const r of model.relations) {
    if (r.from === r.to) continue;
    let u = r.from;
    let v = r.to;
    if (isMany(r.leftCard) && isOne(r.rightCard)) {
      u = r.to;
      v = r.from;
    }
    directedEdges.push([u, v]);
    undirectedPairs.push([r.from, r.to]);
  }
  return layoutLayeredGraph({
    nodeIds,
    directedEdges,
    undirectedPairs,
    metricsMap,
    direction,
    colGapLR: 155,
    rowGapLR: 54,
    rowGapTB: 132,
    colGapTB: 96
  });
}

export function computeErEdgeRoutes(model, positions, metricsMap, direction) {
  return routeGraphEdges({
    nodeIds: model.entities.map(e => e.id),
    edges: model.relations,
    positions,
    metricsMap,
    direction,
    stubLength: 24,
    selfLoopMode: 'corner'
  });
}

/**
 * Builds crisp Crow's Foot SVG elements anchored at port `p` extending along outward unit normal `n`.
 */
export function buildCrowsFootMarkup(p, n, cardType, strokeColor, fillBg) {
  // Tangent perpendicular to normal
  const tx = -n.y;
  const ty = n.x;
  const pt = (along, perp) => ({
    x: (p.x + n.x * along + tx * perp).toFixed(1),
    y: (p.y + n.y * along + ty * perp).toFixed(1)
  });

  const parts = [];
  const bar = (along, half = 6.5) => {
    const a = pt(along, -half);
    const b = pt(along, half);
    parts.push(`<line x1="${a.x}" y1="${a.y}" x2="${b.x}" y2="${b.y}" stroke="${strokeColor}" stroke-width="1.65" stroke-linecap="round"/>`);
  };
  const circle = (along, r = 4.2) => {
    const c = pt(along, 0);
    parts.push(`<circle cx="${c.x}" cy="${c.y}" r="${r}" fill="${fillBg}" stroke="${strokeColor}" stroke-width="1.65"/>`);
  };
  const crow = () => {
    const tip = pt(13, 0);
    const top = pt(1.5, -7);
    const bot = pt(1.5, 7);
    parts.push(`<path d="M ${top.x} ${top.y} L ${tip.x} ${tip.y} L ${bot.x} ${bot.y}" fill="none" stroke="${strokeColor}" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"/>`);
  };

  if (cardType === 'ONE') {
    bar(7);
    bar(13);
  } else if (cardType === 'ZERO_OR_ONE') {
    bar(7);
    circle(16);
  } else if (cardType === 'ZERO_OR_MORE') {
    crow();
    circle(18.5);
  } else if (cardType === 'ONE_OR_MORE') {
    crow();
    bar(15);
  }
  return parts.join('');
}

export function formatCardZh(cardType) {
  switch (cardType) {
    case 'ONE': return '恰好 1 个';
    case 'ZERO_OR_ONE': return '0 或 1 个';
    case 'ZERO_OR_MORE': return '0 或多个';
    case 'ONE_OR_MORE': return '至少 1 个';
    default: return cardType || '';
  }
}

registerDiagramEngine({
  type: 'er',
  badge: 'ER',
  label: 'ER 图',
  keywords: ['erDiagram'],
  syntaxHint: 'erDiagram',
  supportsDirection: true,
  defaultDirection: 'LR',
  edgeLabelOptionText: '关系说明标签',
  searchPlaceholder: '输入表名或中文名快速定位...',
  emptySearchText: '没有匹配的表',
  relayoutOpts: ['showComments', 'showTypes'],

  match(code) {
    return /^\s*erDiagram\b/m.test(code);
  },
  findRawStart(text) {
    const m = text.match(/\berDiagram\b/);
    return m ? m.index : -1;
  },
  detectDirection(code) {
    const m = code.match(/^\s*direction\s+(LR|RL|TB|TD|BT)\b/im);
    if (!m) return null;
    const d = m[1].toUpperCase();
    return (d === 'TB' || d === 'TD' || d === 'BT') ? 'TB' : 'LR';
  },
  parse(code) {
    return parseMermaidER(code);
  },
  computeMetrics(model, opts) {
    const map = new Map();
    for (const ent of model.entities) {
      map.set(ent.id, computeErCardMetrics(ent, opts));
    }
    return map;
  },
  computeLayout(model, metricsMap, direction) {
    return computeErAutoLayout(model, metricsMap, direction);
  },
  computeBounds(model, positions, metricsMap, direction) {
    if (!model || !model.entities.length) {
      return { minX: 0, minY: 0, maxX: 800, maxY: 600, width: 800, height: 600 };
    }
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const ent of model.entities) {
      const p = positions.get(ent.id);
      const m = metricsMap.get(ent.id);
      if (!p || !m) continue;
      minX = Math.min(minX, p.x);
      minY = Math.min(minY, p.y);
      maxX = Math.max(maxX, p.x + m.width);
      maxY = Math.max(maxY, p.y + m.height);
    }
    const routes = computeErEdgeRoutes(model, positions, metricsMap, direction);
    for (const r of routes) {
      const pts = [r.p1, r.p2, r.s1, r.s2, r.c1, r.c2, r.labelPos];
      for (const pt of pts) {
        minX = Math.min(minX, pt.x - 60);
        maxX = Math.max(maxX, pt.x + 60);
        minY = Math.min(minY, pt.y - 24);
        maxY = Math.max(maxY, pt.y + 24);
      }
    }
    return {
      minX, minY, maxX, maxY,
      width: Math.max(200, maxX - minX),
      height: Math.max(200, maxY - minY)
    };
  },
  renderSvg({ model, positions, metrics, direction, opts, palette: pal, focusNode, focusEdge, forExport }) {
    const routes = computeErEdgeRoutes(model, positions, metrics, direction);
    const relatedEntities = new Set();
    const relatedEdges = new Set();

    if (focusNode) {
      relatedEntities.add(focusNode);
      for (const r of model.relations) {
        if (r.from === focusNode || r.to === focusNode) {
          relatedEdges.add(r.id);
          relatedEntities.add(r.from);
          relatedEntities.add(r.to);
        }
      }
    } else if (focusEdge) {
      relatedEdges.add(focusEdge);
      const rel = model.relations.find(r => r.id === focusEdge);
      if (rel) {
        relatedEntities.add(rel.from);
        relatedEntities.add(rel.to);
      }
    }
    const hasFocus = Boolean(focusNode || focusEdge);

    const defs = `
      <defs>
        <filter id="card-shadow" x="-8%" y="-8%" width="118%" height="122%">
          <feDropShadow dx="0" dy="4" stdDeviation="6" flood-color="${pal.cardShadow}" flood-opacity="1"/>
        </filter>
      </defs>`;

    const labelsMarkupList = [];
    const edgesMarkup = routes.map(route => {
      const rel = route.rel;
      const isActive = relatedEdges.has(rel.id);
      const isDimmed = hasFocus && !isActive;
      const stroke = isActive ? pal.edgeHighlight : pal.edgeStroke;
      const strokeWidth = isActive ? 2.1 : 1.5;
      const dash = rel.lineStyle === 'dashed' ? 'stroke-dasharray="5.5 4.5"' : '';
      const labelBg = isActive ? pal.accent : pal.edgeLabelBg;
      const labelBd = isActive ? pal.accent : pal.edgeLabelBd;
      const labelFg = isActive ? '#FFFFFF' : pal.edgeLabelFg;

      const leftFoot = buildCrowsFootMarkup(route.p1, route.n1, rel.leftCard, stroke, pal.bgCanvas);
      const rightFoot = buildCrowsFootMarkup(route.p2, route.n2, rel.rightCard, stroke, pal.bgCanvas);

      if (opts.showEdgeLabels && rel.label) {
        const tw = measureText(rel.label, `500 11.5px ${FONT_SANS}`);
        const bw = Math.ceil(tw + 18);
        const bh = 22;
        const lx = route.labelPos.x - bw / 2;
        const ly = route.labelPos.y - bh / 2;
        labelsMarkupList.push(`
          <g class="diagram-edge er-edge er-edge-label ${isDimmed ? 'diagram-dimmed' : ''}" data-edge-id="${escapeXml(rel.id)}">
            <rect x="${lx.toFixed(1)}" y="${ly.toFixed(1)}" width="${bw}" height="${bh}" rx="11"
                  fill="${labelBg}" stroke="${labelBd}" stroke-width="1"/>
            <text x="${route.labelPos.x.toFixed(1)}" y="${(route.labelPos.y + 4).toFixed(1)}"
                  text-anchor="middle" font-family='${FONT_SANS}' font-size="11.5" font-weight="500"
                  fill="${labelFg}">${escapeXml(rel.label)}</text>
          </g>`);
      }

      return `
        <g class="diagram-edge er-edge ${isDimmed ? 'diagram-dimmed' : ''}" data-edge-id="${escapeXml(rel.id)}">
          ${forExport ? '' : `<path class="diagram-edge-hit er-edge-hit" d="${route.d}" fill="none" stroke="transparent" stroke-width="14"/>`}
          <line x1="${route.p1.x.toFixed(1)}" y1="${route.p1.y.toFixed(1)}" x2="${route.s1.x.toFixed(1)}" y2="${route.s1.y.toFixed(1)}" stroke="${stroke}" stroke-width="${strokeWidth}" stroke-linecap="round"/>
          <line x1="${route.p2.x.toFixed(1)}" y1="${route.p2.y.toFixed(1)}" x2="${route.s2.x.toFixed(1)}" y2="${route.s2.y.toFixed(1)}" stroke="${stroke}" stroke-width="${strokeWidth}" stroke-linecap="round"/>
          <path d="${route.curveD}" fill="none" stroke="${stroke}" stroke-width="${strokeWidth}" ${dash} stroke-linecap="round"/>
          ${leftFoot}
          ${rightFoot}
        </g>`;
    }).join('');

    const nodesMarkup = model.entities.map(ent => {
      const pos = positions.get(ent.id);
      const m = metrics.get(ent.id);
      const isSelected = !forExport && focusNode === ent.id;
      const isDimmed = hasFocus && !relatedEntities.has(ent.id);
      const barColor = ACCENT_PALETTE[ent.index % ACCENT_PALETTE.length];
      const borderCol = isSelected ? pal.cardSelected : pal.cardBorder;
      const borderW = isSelected ? 2 : 1.1;
      const clipId = `clip-er-${ent.index}`;

      let headerText = '';
      if (ent.displaySub) {
        headerText = `
          <text x="${m.padX}" y="22" font-family='${FONT_SANS}' font-size="13.5" font-weight="600" fill="${pal.inkPrimary}">${escapeXml(ent.displayTitle)}</text>
          <text x="${m.padX}" y="37" font-family='${FONT_MONO}' font-size="10.8" font-weight="500" fill="${pal.inkMuted}">${escapeXml(ent.displaySub)}</text>`;
      } else {
        headerText = `
          <text x="${m.padX}" y="24.5" font-family='${FONT_MONO}' font-size="13.5" font-weight="600" fill="${pal.inkPrimary}">${escapeXml(ent.displayTitle)}</text>`;
      }

      const rowsMarkup = ent.fields.map((f, fIdx) => {
        const yTop = m.headerH + fIdx * m.rowH;
        const yMid = yTop + m.rowH / 2;
        const yText = yMid + 4;
        const divider = fIdx > 0
          ? `<line x1="12" y1="${yTop}" x2="${m.width - 12}" y2="${yTop}" stroke="${pal.cardDivider}" stroke-width="0.9"/>`
          : '';

        let curX = m.padX;
        let rowContent = '';
        const isPk = f.keys.includes('PK');
        rowContent += `<text x="${curX}" y="${yText}" font-family='${FONT_MONO}' font-size="12.2" font-weight="${isPk ? '600' : '500'}" fill="${pal.inkPrimary}">${escapeXml(f.name)}</text>`;
        curX += m.maxNameW + 10;

        if (m.maxBadgeW > 0) {
          let bx = curX;
          for (const k of f.keys) {
            let bBg = pal.badgeFkBg, bFg = pal.badgeFkFg, bBd = pal.badgeFkBd;
            if (k === 'PK') { bBg = pal.badgePkBg; bFg = pal.badgePkFg; bBd = pal.badgePkBd; }
            else if (k === 'UK') { bBg = pal.badgeUkBg; bFg = pal.badgeUkFg; bBd = pal.badgeUkBd; }
            rowContent += `
              <rect x="${bx}" y="${(yMid - 8.5).toFixed(1)}" width="26" height="17" rx="4" fill="${bBg}" stroke="${bBd}" stroke-width="0.8"/>
              <text x="${bx + 13}" y="${(yMid + 3.5).toFixed(1)}" text-anchor="middle" font-family='${FONT_MONO}' font-size="9.5" font-weight="700" fill="${bFg}">${k}</text>`;
            bx += 30;
          }
          curX += m.maxBadgeW + 10;
        }

        if (opts.showTypes && m.maxTypeW > 0) {
          rowContent += `<text x="${curX}" y="${yText}" font-family='${FONT_MONO}' font-size="11.2" font-weight="400" fill="${pal.inkMuted}">${escapeXml(f.type)}</text>`;
          curX += m.maxTypeW + 12;
        }

        if (opts.showComments && f.comment) {
          rowContent += `<text x="${curX}" y="${yText}" font-family='${FONT_SANS}' font-size="11.2" fill="${pal.inkSecondary}">${escapeXml(f.comment)}</text>`;
        }

        return divider + rowContent;
      }).join('');

      const emptyNote = ent.fields.length === 0
        ? `<text x="${m.padX}" y="${m.headerH + 20}" font-family='${FONT_SANS}' font-size="11.5" fill="${pal.inkMuted}">（未定义字段）</text>`
        : '';

      return `
        <g class="diagram-node er-node ${isDimmed ? 'diagram-dimmed' : ''}" data-node-id="${escapeXml(ent.id)}" transform="translate(${pos.x}, ${pos.y})">
          <clipPath id="${clipId}">
            <rect x="0" y="0" width="${m.width}" height="${m.height}" rx="10"/>
          </clipPath>
          <rect x="0" y="0" width="${m.width}" height="${m.height}" rx="10"
                fill="${pal.cardBg}" filter="url(#card-shadow)"/>
          <g clip-path="url(#${clipId})">
            <rect x="0" y="0" width="${m.width}" height="${m.headerH}" fill="${pal.cardHeaderBg}"/>
            <rect x="0" y="0" width="${m.width}" height="3.5" fill="${barColor}"/>
            <line x1="0" y1="${m.headerH}" x2="${m.width}" y2="${m.headerH}" stroke="${pal.cardDivider}" stroke-width="1"/>
          </g>
          ${headerText}
          ${rowsMarkup}
          ${emptyNote}
          <rect x="0" y="0" width="${m.width}" height="${m.height}" rx="10"
                fill="none" stroke="${borderCol}" stroke-width="${borderW}"/>
        </g>`;
    }).join('');

    return defs + `<g class="er-edges-layer">${edgesMarkup}</g><g class="er-nodes-layer">${nodesMarkup}</g><g class="er-labels-layer">${labelsMarkupList.join('')}</g>`;
  },
  getStatsText(model) {
    return `${model.entities.length} 张表 · ${model.relations.length} 条关系`;
  },
  getSearchItems(model) {
    return model.entities.map(e => ({ id: e.id, title: e.displayTitle, subtitle: e.id }));
  },
  getNodeFocusText(model, nodeId) {
    const ent = model.entities.find(e => e.id === nodeId);
    const relCount = model.relations.filter(r => r.from === nodeId || r.to === nodeId).length;
    return `已聚焦 <code>${escapeXml(ent ? ent.displayTitle : nodeId)}</code> · ${relCount} 条关联`;
  },
  getEdgeHoverText(model, edgeId) {
    const rel = model.relations.find(r => r.id === edgeId);
    if (!rel) return '';
    const fromEnt = model.entities.find(e => e.id === rel.from);
    const toEnt = model.entities.find(e => e.id === rel.to);
    const fromName = fromEnt ? fromEnt.displayTitle : rel.from;
    const toName = toEnt ? toEnt.displayTitle : rel.to;
    const lineSym = rel.lineStyle === 'dashed' ? '┄' : '──';
    const midLabel = rel.label ? `${lineSym} ${escapeXml(rel.label)} ${lineSym}` : `${lineSym}${lineSym}`;
    return `<code>${escapeXml(fromName)}</code>（${formatCardZh(rel.leftCard)}）${midLabel} <code>${escapeXml(toName)}</code>（${formatCardZh(rel.rightCard)}）`;
  },
  renderLegendHtml() {
    return `
      <div class="legend-title">
        <span>鸦脚记法（Crow's Foot）图例</span>
        <span class="legend-title-hint">右侧灰块代表表边框</span>
      </div>
      <div class="legend-grid">
        <span class="legend-icon" aria-hidden="true">
          <svg viewBox="0 0 56 22" fill="none">
            <rect x="46" y="2" width="8" height="18" rx="2" fill="currentColor" fill-opacity="0.14"/>
            <line x1="46" y1="2" x2="46" y2="20" stroke="currentColor" stroke-opacity="0.45" stroke-width="1.4"/>
            <line x1="4" y1="11" x2="46" y2="11" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/>
            <line x1="39" y1="4.5" x2="39" y2="17.5" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/>
            <line x1="33" y1="4.5" x2="33" y2="17.5" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/>
          </svg>
        </span>
        <span class="legend-desc"><span><strong>恰好一个</strong>（1）</span><span class="legend-syntax">||</span></span>

        <span class="legend-icon" aria-hidden="true">
          <svg viewBox="0 0 56 22" fill="none">
            <rect x="46" y="2" width="8" height="18" rx="2" fill="currentColor" fill-opacity="0.14"/>
            <line x1="46" y1="2" x2="46" y2="20" stroke="currentColor" stroke-opacity="0.45" stroke-width="1.4"/>
            <line x1="4" y1="11" x2="46" y2="11" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/>
            <line x1="39" y1="4.5" x2="39" y2="17.5" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/>
            <circle cx="29" cy="11" r="4" fill="var(--bg-ui-hover)" stroke="currentColor" stroke-width="1.7"/>
          </svg>
        </span>
        <span class="legend-desc"><span><strong>零个或一个</strong>（0..1）</span><span class="legend-syntax">o|</span></span>

        <span class="legend-icon" aria-hidden="true">
          <svg viewBox="0 0 56 22" fill="none">
            <rect x="46" y="2" width="8" height="18" rx="2" fill="currentColor" fill-opacity="0.14"/>
            <line x1="46" y1="2" x2="46" y2="20" stroke="currentColor" stroke-opacity="0.45" stroke-width="1.4"/>
            <line x1="4" y1="11" x2="46" y2="11" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/>
            <path d="M 44.5 4 L 33 11 L 44.5 18" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/>
            <circle cx="26" cy="11" r="4" fill="var(--bg-ui-hover)" stroke="currentColor" stroke-width="1.7"/>
          </svg>
        </span>
        <span class="legend-desc"><span><strong>零个或多个</strong>（0..N）</span><span class="legend-syntax">o{ / }o</span></span>

        <span class="legend-icon" aria-hidden="true">
          <svg viewBox="0 0 56 22" fill="none">
            <rect x="46" y="2" width="8" height="18" rx="2" fill="currentColor" fill-opacity="0.14"/>
            <line x1="46" y1="2" x2="46" y2="20" stroke="currentColor" stroke-opacity="0.45" stroke-width="1.4"/>
            <line x1="4" y1="11" x2="46" y2="11" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/>
            <path d="M 44.5 4 L 33 11 L 44.5 18" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/>
            <line x1="30" y1="4.5" x2="30" y2="17.5" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/>
          </svg>
        </span>
        <span class="legend-desc"><span><strong>至少一个</strong>（1..N）</span><span class="legend-syntax">|{ / }|</span></span>

        <span class="legend-icon" aria-hidden="true">
          <svg viewBox="0 0 56 22" fill="none">
            <line x1="5" y1="11" x2="51" y2="11" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>
          </svg>
        </span>
        <span class="legend-desc"><span>实线：强依赖 / 标识关系</span><span class="legend-syntax">--</span></span>

        <span class="legend-icon" aria-hidden="true">
          <svg viewBox="0 0 56 22" fill="none">
            <line x1="5" y1="11" x2="51" y2="11" stroke="currentColor" stroke-width="1.8" stroke-dasharray="5 4" stroke-linecap="round"/>
          </svg>
        </span>
        <span class="legend-desc"><span>虚线：业务引用 / 非标识关系</span><span class="legend-syntax">..</span></span>
      </div>
      <div class="legend-rule">
        读法：符号随连线方向自动贴近表边框；<strong>靠表侧</strong>表示上限（竖线=1，三叉=多），<strong>靠线侧</strong>表示下限（圆圈=0，竖线=1）。悬停任意连线可看中文解读。
      </div>
      <div class="legend-sub">
        操作：滚轮缩放，拖动画布平移，拖动表卡片可微调导出位置，点击表卡片聚焦关联。<br/>
        快捷键：<span class="kbd">F</span> 适应画布 · <span class="kbd">0</span> 100% · <span class="kbd">/</span> 定位表 · <span class="kbd">Esc</span> 清除选中
      </div>`;
  },
  renderExportHeaderRight({ palette: pal, rightEdge, hy, titleW, statsLabel, statsW, vbW, pad }) {
    const legendItems = [
      { type: 'ONE', label: '恰好一个' },
      { type: 'ZERO_OR_ONE', label: '零或一个' },
      { type: 'ZERO_OR_MORE', label: '零或多个' },
      { type: 'ONE_OR_MORE', label: '至少一个' }
    ];
    const iconW = 34;
    const itemGap = 14;
    const itemWidths = legendItems.map(it => iconW + 5 + Math.ceil(measureText(it.label, `400 11px ${FONT_SANS}`)));
    const legendTotalW = itemWidths.reduce((a, b) => a + b, 0) + itemGap * (legendItems.length - 1);
    const showVisualLegend = (vbW - pad * 2) > (titleW + statsW + legendTotalW + 56);
    if (!showVisualLegend) {
      return `<text x="${rightEdge}" y="${hy}" text-anchor="end" font-family='${FONT_MONO}' font-size="11" fill="${pal.inkMuted}">${escapeXml(statsLabel)}</text>`;
    }
    const legendStartX = rightEdge - legendTotalW;
    const statsX = legendStartX - 20;
    const cy = hy - 4;
    let cursorX = legendStartX;
    const iconParts = legendItems.map((it, idx) => {
      const x0 = cursorX;
      const borderX = x0 + iconW - 4;
      const p = { x: borderX, y: cy };
      const n = { x: -1, y: 0 };
      const foot = buildCrowsFootMarkup(p, n, it.type, pal.edgeStroke, pal.bgCanvas);
      const markup = `
        <g>
          <rect x="${borderX}" y="${cy - 6}" width="4" height="12" rx="1" fill="${pal.inkMuted}" fill-opacity="0.28"/>
          <line x1="${x0 + 2}" y1="${cy}" x2="${borderX}" y2="${cy}" stroke="${pal.edgeStroke}" stroke-width="1.4" stroke-linecap="round"/>
          ${foot}
          <text x="${x0 + iconW + 5}" y="${hy}" font-family='${FONT_SANS}' font-size="11" fill="${pal.inkMuted}">${it.label}</text>
        </g>`;
      cursorX += itemWidths[idx] + itemGap;
      return markup;
    }).join('');
    return `
      <text x="${statsX}" y="${hy}" text-anchor="end" font-family='${FONT_MONO}' font-size="11" fill="${pal.inkMuted}">${escapeXml(statsLabel)}</text>
      <line x1="${legendStartX - 10}" y1="${cy - 6}" x2="${legendStartX - 10}" y2="${cy + 6}" stroke="${pal.cardBorder}" stroke-width="1"/>
      ${iconParts}`;
  }
});
