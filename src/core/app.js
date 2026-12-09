import { escapeXml } from './utils.js';
import { DIAGRAM_ENGINES, findEngineForCode, getSupportedTypesSummary, canHandleClipboardText, extractDiagramsFromText } from './registry.js';
import {
  getEngineToneIndex,
  summarizeDiagramTypes,
  filterDiagrams,
  groupFilteredDiagrams,
  stepDiagramIndex,
  formatSupportedTypesInfo,
  buildQuickPaletteItems
} from './navigator.js';
import { createExportController } from './export.js';

/* ============================================================================
 * APPLICATION STATE, ENGINE-AGNOSTIC SHELL & RENDERER
 * ========================================================================== */
const state = {
  diagrams: [],
  currentDiagramIdx: 0,
  diagramCache: new Map(),
  drawerOpen: false,
  drawerQuery: '',
  drawerTypeFilter: 'all',
  drawerGroupByType: false,
  drawerCollapsedGroups: new Set(),
  searchScope: 'all',
  searchActiveIdx: 0,
  searchItems: [],
  emptyTypesExpanded: false,
  engine: null,
  title: 'ER Atlas',
  source: '',
  model: null,
  metrics: new Map(),
  positions: new Map(),
  direction: 'LR', // 'LR' | 'TB' | 'RL' | 'BT'
  theme: 'ivory',  // 'ivory' | 'paper' | 'blueprint'
  opts: {
    showComments: true,
    showTypes: true,
    showStateDescriptions: true,
    showNotes: true,
    showEdgeLabels: true,
    showGrid: true,
    exportHeader: true
  },
  view: { x: 0, y: 0, scale: 1 },
  userMovedViewport: false,
  selectedNode: null,
  hoveredEdge: null
};

function getThemePalette() {
  const cs = getComputedStyle(document.body);
  const v = (name) => cs.getPropertyValue(name).trim();
  return {
    bgCanvas: v('--bg-canvas'),
    inkPrimary: v('--ink-primary'),
    inkSecondary: v('--ink-secondary'),
    inkMuted: v('--ink-muted'),
    accent: v('--accent'),
    cardBg: v('--card-bg'),
    cardHeaderBg: v('--card-header-bg'),
    cardBorder: v('--card-border'),
    cardDivider: v('--card-divider'),
    cardShadow: v('--card-shadow'),
    cardSelected: v('--card-selected'),
    badgePkBg: v('--badge-pk-bg'),
    badgePkFg: v('--badge-pk-fg'),
    badgePkBd: v('--badge-pk-bd'),
    badgeUkBg: v('--badge-uk-bg'),
    badgeUkFg: v('--badge-uk-fg'),
    badgeUkBd: v('--badge-uk-bd'),
    badgeFkBg: v('--badge-fk-bg'),
    badgeFkFg: v('--badge-fk-fg'),
    badgeFkBd: v('--badge-fk-bd'),
    edgeStroke: v('--edge-stroke'),
    edgeHighlight: v('--edge-highlight'),
    edgeLabelBg: v('--edge-label-bg'),
    edgeLabelBd: v('--edge-label-bd'),
    edgeLabelFg: v('--edge-label-fg'),
    compositeBg: v('--composite-bg'),
    noteBg: v('--note-bg'),
    noteBd: v('--note-bd'),
    noteFg: v('--note-fg')
  };
}

function computeContentBounds() {
  if (!state.model || !state.engine) {
    return { minX: 0, minY: 0, maxX: 800, maxY: 600, width: 800, height: 600 };
  }
  return state.engine.computeBounds(state.model, state.positions, state.metrics, state.direction, state.opts);
}

function buildDiagramSvgContent({ forExport = false } = {}) {
  if (!state.model || !state.engine) return '';
  return state.engine.renderSvg({
    model: state.model,
    positions: state.positions,
    metrics: state.metrics,
    direction: state.direction,
    opts: state.opts,
    palette: getThemePalette(),
    focusNode: forExport ? null : state.selectedNode,
    focusEdge: forExport ? null : state.hoveredEdge,
    forExport
  });
}

function render() {
  if (!state.model || !state.engine) return;
  const root = document.getElementById('viewport-root');
  root.innerHTML = buildDiagramSvgContent({ forExport: false });
  applyTransform();
  updateFocusPill();
}

function applyTransform() {
  const root = document.getElementById('viewport-root');
  root.setAttribute('transform', `translate(${state.view.x.toFixed(2)}, ${state.view.y.toFixed(2)}) scale(${state.view.scale.toFixed(4)})`);
  document.getElementById('zoom-readout').textContent = Math.round(state.view.scale * 100) + '%';

  // Sync subtle background grid with pan & zoom
  const stage = document.getElementById('stage');
  const gridSize = Math.max(12, 24 * state.view.scale);
  stage.style.backgroundSize = `${gridSize}px ${gridSize}px`;
  stage.style.backgroundPosition = `${state.view.x % gridSize}px ${state.view.y % gridSize}px`;
}

function recomputeMetricsAndLayout(keepPositions = false) {
  if (!state.model || !state.engine) return;
  state.metrics = state.engine.computeMetrics(state.model, state.opts, state.direction);
  if (!keepPositions || state.positions.size !== state.metrics.size) {
    state.positions = state.engine.computeLayout(state.model, state.metrics, state.direction, state.opts);
  }
}

function isDrawerOpenDesktop() {
  return state.diagrams.length > 1 && state.drawerOpen && window.innerWidth >= 960;
}

function fitToScreen() {
  const stage = document.getElementById('stage');
  const rect = stage.getBoundingClientRect();
  const bounds = computeContentBounds();
  const padTop = 78;
  const padBottom = state.diagrams.length > 1 && !state.drawerOpen ? 76 : 68;
  const padLeft = isDrawerOpenDesktop() ? 296 : 48;
  const padRight = 48;
  const availW = Math.max(200, rect.width - padLeft - padRight);
  const availH = Math.max(200, rect.height - padTop - padBottom);
  const scale = Math.min(1.15, Math.max(0.25, Math.min(availW / bounds.width, availH / bounds.height)));
  const x = padLeft + (availW - bounds.width * scale) / 2 - bounds.minX * scale;
  const y = padTop + (availH - bounds.height * scale) / 2 - bounds.minY * scale;

  state.view = { x, y, scale };
  state.userMovedViewport = false;
  applyTransform();
}

function getDirectionLabel(direction) {
  return { LR: '横向布局', TB: '纵向布局', RL: '从右到左', BT: '从下到上' }[direction] || '纵向布局';
}

function syncEngineUi() {
  const activeEngine = state.engine || DIAGRAM_ENGINES[0];
  if (!activeEngine) return;

  document.getElementById('brand-mark').textContent = state.engine ? activeEngine.badge : 'ER';
  const multiHint = state.diagrams.length > 1
    ? `<div class="legend-sub" style="margin-top:8px;padding-top:8px;">多图导航：<span class="kbd">[</span> / <span class="kbd">]</span> 切换上下张 · <span class="kbd">B</span> 展开/收起目录 · <span class="kbd">Ctrl</span>+<span class="kbd">K</span> 搜图表与节点</div>`
    : '';
  document.getElementById('legend-panel').innerHTML = activeEngine.renderLegendHtml() + multiHint;
  document.getElementById('search-input').placeholder = state.diagrams.length > 1
    ? '搜索图表标题或当前节点...'
    : (activeEngine.searchPlaceholder || '输入名称快速定位...');
  document.getElementById('opt-edge-labels-text').textContent = activeEngine.edgeLabelOptionText || '连线说明标签';

  const dirBtn = document.getElementById('btn-direction');
  dirBtn.style.display = activeEngine.supportsDirection === false ? 'none' : '';
  document.getElementById('direction-label').textContent = getDirectionLabel(state.direction);

  // Show only toggles applicable to the current diagram engine
  document.querySelectorAll('[data-opt][data-engines]').forEach(btn => {
    const allowed = btn.getAttribute('data-engines').split(',').map(s => s.trim());
    btn.hidden = !allowed.includes(activeEngine.type);
  });
}

function syncEmptyState() {
  const hasModel = Boolean(state.model);
  document.getElementById('empty-state').classList.toggle('hidden', hasModel);
  document.querySelector('.bottom-right').style.display = hasModel ? 'flex' : 'none';
  ['btn-search', 'btn-direction', 'btn-reset-layout', 'btn-export'].forEach(id => {
    document.getElementById(id).disabled = !hasModel;
  });
  syncEngineUi();
}

function saveCurrentDiagramCache() {
  if (!state.model || !state.diagrams[state.currentDiagramIdx]) return;
  state.diagramCache.set(state.currentDiagramIdx, {
    direction: state.direction,
    positions: new Map([...state.positions].map(([k, v]) => [k, { ...v }])),
    userMovedViewport: state.userMovedViewport,
    view: { ...state.view }
  });
}

function loadDiagramObject(diagram, { restoreCache = false } = {}) {
  const engine = diagram.engine || findEngineForCode(diagram.code);
  if (!engine) {
    throw new Error(`未找到匹配的图表引擎，当前支持：${getSupportedTypesSummary()}`);
  }
  const model = engine.parse(diagram.code);
  const cached = restoreCache ? state.diagramCache.get(state.currentDiagramIdx) : null;

  state.engine = engine;
  state.title = diagram.title || `未命名${engine.label}`;
  state.source = diagram.code;
  state.model = model;
  state.selectedNode = null;
  state.hoveredEdge = null;
  state.direction = (cached && cached.direction)
    || model.direction
    || engine.detectDirection(diagram.code)
    || engine.defaultDirection
    || 'LR';

  document.getElementById('doc-title').textContent = state.title;
  document.getElementById('doc-stats').textContent = `${engine.label} · ${engine.getStatsText(model)}`;
  const notices = document.getElementById('diagram-notices');
  const warnings = model.warnings || [];
  notices.hidden = warnings.length === 0;
  notices.open = false;
  document.getElementById('diagram-notices-summary').textContent = `${warnings.length} 项兼容提示`;
  document.getElementById('diagram-notices-list').replaceChildren(...warnings.map(warning => {
    const item = document.createElement('li');
    item.textContent = typeof warning === 'string' ? warning : warning.message;
    return item;
  }));

  syncEmptyState();
  state.metrics = engine.computeMetrics(model, state.opts, state.direction);
  if (cached && cached.positions && cached.positions.size === state.metrics.size) {
    state.positions = new Map([...cached.positions].map(([k, v]) => [k, { ...v }]));
  } else {
    state.positions = engine.computeLayout(model, state.metrics, state.direction, state.opts);
  }
  render();
  if (cached && cached.userMovedViewport && cached.view) {
    state.view = { ...cached.view };
    state.userMovedViewport = true;
    applyTransform();
  } else {
    fitToScreen();
  }
  syncNavigatorUi({ scrollActive: true });
}

function switchToDiagram(idx, { closeMobileDrawer = false } = {}) {
  if (idx == null || !state.diagrams[idx]) return;
  if (idx === state.currentDiagramIdx && state.model) return;
  saveCurrentDiagramCache();
  state.currentDiagramIdx = idx;
  if (closeMobileDrawer && window.innerWidth < 960) {
    state.drawerOpen = false;
  }
  try {
    loadDiagramObject(state.diagrams[idx], { restoreCache: true });
  } catch (err) {
    showToast('解析失败：' + err.message);
  }
}

function stepDiagram(delta) {
  const filterOpts = { typeFilter: state.drawerTypeFilter, query: state.drawerQuery };
  const res = stepDiagramIndex(state.diagrams, state.currentDiagramIdx, delta, filterOpts);
  if (res.nextIndex != null) {
    switchToDiagram(res.nextIndex);
  }
}

function setDrawerOpen(open) {
  if (state.diagrams.length <= 1) open = false;
  if (state.drawerOpen === open) return;
  state.drawerOpen = open;
  syncNavigatorUi({ scrollActive: open });
  if (state.model && !state.userMovedViewport) {
    fitToScreen();
  }
}

function renderDiagramItemHtml(diagram, index, { hideTypeInMeta = false } = {}) {
  const active = index === state.currentDiagramIdx;
  const engine = diagram.engine || findEngineForCode(diagram.code);
  const type = diagram.type || (engine && engine.type) || 'unknown';
  const badge = (engine && engine.badge) || type.slice(0, 2).toUpperCase();
  const label = (engine && engine.label) || type;
  const tone = getEngineToneIndex(type);
  const numStr = `#${String(index + 1).padStart(2, '0')}`;
  const metaText = hideTypeInMeta ? numStr : `${numStr} · ${label}`;
  const safeTitle = escapeXml(diagram.title || `图表 ${numStr}`);

  return `
    <button class="diagram-item ${active ? 'active' : ''}" role="option" aria-selected="${active}" data-diagram-idx="${index}" title="${safeTitle}">
      <span class="type-badge tone-${tone}">${escapeXml(badge)}</span>
      <span class="diagram-item-body">
        <span class="diagram-item-title">${safeTitle}</span>
        <span class="diagram-item-meta">${escapeXml(metaText)}</span>
      </span>
    </button>`;
}

function syncNavigatorUi({ scrollActive = false } = {}) {
  const count = state.diagrams.length;
  const isMulti = count > 1;
  const toggleBtn = document.getElementById('btn-toggle-drawer');
  const drawerEl = document.getElementById('diagram-drawer');
  const dockEl = document.getElementById('diagram-dock');

  toggleBtn.hidden = !isMulti;
  if (!isMulti) {
    state.drawerOpen = false;
    drawerEl.classList.remove('open');
    drawerEl.setAttribute('aria-hidden', 'true');
    dockEl.classList.remove('visible');
    dockEl.setAttribute('aria-hidden', 'true');
    document.body.classList.remove('dock-visible');
    return;
  }

  const curIdx = state.currentDiagramIdx;
  const curDiagram = state.diagrams[curIdx];
  const curEngine = (curDiagram && curDiagram.engine) || state.engine;
  const curTone = getEngineToneIndex(curDiagram && curDiagram.type);
  const posText = `${curIdx + 1}/${count}`;

  // Topbar toggle
  toggleBtn.classList.toggle('active', state.drawerOpen);
  document.getElementById('drawer-toggle-count').textContent = posText;

  // Drawer & bottom dock visibility
  drawerEl.classList.toggle('open', state.drawerOpen);
  drawerEl.setAttribute('aria-hidden', String(!state.drawerOpen));
  const showDock = !state.drawerOpen;
  dockEl.classList.toggle('visible', showDock);
  dockEl.setAttribute('aria-hidden', String(!showDock));
  document.body.classList.toggle('dock-visible', showDock);

  // Filter & type summaries
  const typeSummaries = summarizeDiagramTypes(state.diagrams);
  if (state.drawerTypeFilter !== 'all' && !typeSummaries.some(t => t.type === state.drawerTypeFilter)) {
    state.drawerTypeFilter = 'all';
  }
  const filterOpts = { typeFilter: state.drawerTypeFilter, query: state.drawerQuery };
  const filtered = filterDiagrams(state.diagrams, filterOpts);
  const prevStep = stepDiagramIndex(state.diagrams, curIdx, -1, filterOpts);
  const nextStep = stepDiagramIndex(state.diagrams, curIdx, 1, filterOpts);

  // Update bottom dock
  const dockBadge = document.getElementById('dock-type-badge');
  dockBadge.className = `type-badge tone-${curTone}`;
  dockBadge.textContent = (curEngine && curEngine.badge) || 'DG';
  document.getElementById('dock-title').textContent = (curDiagram && curDiagram.title) || state.title;
  document.getElementById('dock-pos').textContent = posText;
  document.getElementById('btn-dock-prev').disabled = prevStep.nextIndex == null;
  document.getElementById('btn-dock-next').disabled = nextStep.nextIndex == null;

  // Drawer header & controls
  document.getElementById('drawer-total').textContent = String(count);
  const groupBtn = document.getElementById('btn-drawer-group');
  const canGroup = typeSummaries.length > 1 && count >= 3;
  groupBtn.hidden = !canGroup;
  if (!canGroup) state.drawerGroupByType = false;
  groupBtn.classList.toggle('active', state.drawerGroupByType);
  groupBtn.title = state.drawerGroupByType ? '切换为按文档顺序显示' : '按图表类型分组显示';

  // Drawer search input visibility (auto-show when >= 5 diagrams)
  const searchWrap = document.getElementById('drawer-search-wrap');
  searchWrap.hidden = count < 5;
  const searchInputEl = document.getElementById('drawer-search-input');
  if (searchInputEl.value !== state.drawerQuery) searchInputEl.value = state.drawerQuery;
  document.getElementById('btn-drawer-search-clear').hidden = !state.drawerQuery;

  // Type filter bar (shown when >= 2 distinct types)
  const filterBar = document.getElementById('drawer-filter-bar');
  const hasMultiTypes = typeSummaries.length > 1;
  filterBar.hidden = !hasMultiTypes;
  if (hasMultiTypes) {
    const manyTypes = typeSummaries.length > 4;
    filterBar.classList.toggle('many-types', manyTypes);
    const pillsEl = document.getElementById('drawer-type-pills');
    const allActive = state.drawerTypeFilter === 'all';
    pillsEl.innerHTML = [
      `<button class="type-filter-pill ${allActive ? 'active' : ''}" data-filter-type="all">全部 <span class="pill-count">${count}</span></button>`,
      ...typeSummaries.map(t => `
        <button class="type-filter-pill ${state.drawerTypeFilter === t.type ? 'active' : ''}" data-filter-type="${escapeXml(t.type)}" title="${escapeXml(t.syntaxHint)}">
          <span class="pill-dot tone-${t.tone}"></span>
          <span>${escapeXml(t.label)}</span>
          <span class="pill-count">${t.count}</span>
        </button>`)
    ].join('');

    const moreWrap = document.getElementById('drawer-type-more-wrap');
    moreWrap.hidden = !manyTypes;
    if (manyTypes) {
      const activeType = typeSummaries.find(t => t.type === state.drawerTypeFilter);
      document.getElementById('drawer-type-more-label').textContent = activeType ? activeType.label : `${typeSummaries.length} 类`;
      const typeMenu = document.getElementById('drawer-type-menu');
      typeMenu.innerHTML = [
        `<div class="menu-section-label">按图表类型筛选（${typeSummaries.length} 类）</div>`,
        `<button class="menu-item ${allActive ? 'active' : ''}" data-filter-type="all"><span class="menu-item-left">全部图表</span><span class="menu-hint">${count}</span></button>`,
        `<div class="menu-divider"></div>`,
        ...typeSummaries.map(t => `
          <button class="menu-item ${state.drawerTypeFilter === t.type ? 'active' : ''}" data-filter-type="${escapeXml(t.type)}">
            <span class="menu-item-left"><span class="type-badge tone-${t.tone}">${escapeXml(t.badge)}</span>${escapeXml(t.label)}</span>
            <span class="menu-hint">${t.count}</span>
          </button>`)
      ].join('');
    }
  }

  // Render list (document order or grouped by type)
  const listEl = document.getElementById('diagram-list');
  if (!filtered.length) {
    listEl.innerHTML = `
      <div class="drawer-empty">
        <div>没有匹配的图表</div>
        <button class="btn" id="btn-reset-drawer-filter">重置筛选</button>
      </div>`;
  } else if (state.drawerGroupByType && hasMultiTypes) {
    const groups = groupFilteredDiagrams(filtered);
    listEl.innerHTML = groups.map(g => {
      const collapsed = state.drawerCollapsedGroups.has(g.type);
      return `
        <div class="drawer-group ${collapsed ? 'collapsed' : ''}" data-group-type="${escapeXml(g.type)}">
          <button class="drawer-group-header" data-toggle-group="${escapeXml(g.type)}">
            <span class="drawer-group-left">
              <svg class="drawer-group-chevron" viewBox="0 0 24 24"><polyline points="6 9 12 15 18 9"/></svg>
              <span class="type-badge tone-${g.tone}">${escapeXml(g.badge)}</span>
              <span>${escapeXml(g.label)}</span>
            </span>
            <span class="menu-hint">${g.items.length}</span>
          </button>
          <div class="drawer-group-items">
            ${g.items.map(({ diagram, index }) => renderDiagramItemHtml(diagram, index, { hideTypeInMeta: true })).join('')}
          </div>
        </div>`;
    }).join('');
  } else {
    listEl.innerHTML = filtered
      .map(({ diagram, index }) => renderDiagramItemHtml(diagram, index))
      .join('');
  }

  // Footer stepper
  document.getElementById('btn-drawer-prev').disabled = prevStep.nextIndex == null;
  document.getElementById('btn-drawer-next').disabled = nextStep.nextIndex == null;
  const filteredPos = filtered.findIndex(e => e.index === curIdx);
  document.getElementById('drawer-step-pos').textContent = (state.drawerTypeFilter !== 'all' || state.drawerQuery) && filtered.length > 0 && filteredPos >= 0
    ? `${filteredPos + 1} / ${filtered.length}`
    : `${curIdx + 1} / ${count}`;

  if (scrollActive && state.drawerOpen) {
    const activeEl = listEl.querySelector('.diagram-item.active');
    if (activeEl) activeEl.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }
}

function loadRawText(rawText, fallbackTitle) {
  const diagrams = extractDiagramsFromText(rawText, fallbackTitle);
  state.diagrams = diagrams;
  state.currentDiagramIdx = 0;
  state.diagramCache.clear();
  state.drawerQuery = '';
  state.drawerTypeFilter = 'all';
  state.drawerGroupByType = false;
  state.drawerCollapsedGroups.clear();
  state.drawerOpen = diagrams.length > 1 && window.innerWidth >= 1024;

  loadDiagramObject(diagrams[0], { restoreCache: false });
}

/* ============================================================================
 * 7. INTERACTIONS (PAN, ZOOM, NODE DRAG, FOCUS, HOVER, SEARCH, DRAG-DROP)
 * ========================================================================== */
const stage = document.getElementById('stage');
const svgEl = document.getElementById('diagram-svg');

let dragMode = null; // 'pan' | 'node'
let dragStartClient = { x: 0, y: 0 };
let dragStartView = { x: 0, y: 0 };
let dragNodeId = null;
let dragNodeOrigPos = null;
let dragMoved = false;

svgEl.addEventListener('pointerdown', (e) => {
  if (e.button !== 0) return;
  closeAllPopovers();

  const nodeG = e.target.closest('.diagram-node');
  dragStartClient = { x: e.clientX, y: e.clientY };
  dragMoved = false;

  if (nodeG) {
    dragMode = 'node';
    dragNodeId = nodeG.getAttribute('data-node-id');
    dragNodeOrigPos = { ...state.positions.get(dragNodeId) };
    stage.classList.add('dragging-node');
  } else {
    dragMode = 'pan';
    dragStartView = { x: state.view.x, y: state.view.y };
    stage.classList.add('panning');
  }
  try { svgEl.setPointerCapture(e.pointerId); } catch (_) {}
});

svgEl.addEventListener('pointermove', (e) => {
  if (!dragMode) return;
  const dx = e.clientX - dragStartClient.x;
  const dy = e.clientY - dragStartClient.y;
  if (Math.hypot(dx, dy) > 3) dragMoved = true;

  if (dragMode === 'pan') {
    state.view.x = dragStartView.x + dx;
    state.view.y = dragStartView.y + dy;
    state.userMovedViewport = true;
    applyTransform();
  } else if (dragMode === 'node' && dragNodeId) {
    const prevPos = state.positions.get(dragNodeId) || dragNodeOrigPos;
    const newPos = {
      x: Math.round(dragNodeOrigPos.x + dx / state.view.scale),
      y: Math.round(dragNodeOrigPos.y + dy / state.view.scale)
    };
    state.positions.set(dragNodeId, newPos);
    if (state.engine && typeof state.engine.onNodeDrag === 'function') {
      state.engine.onNodeDrag(state.model, dragNodeId, newPos, prevPos, state.positions);
    }
    render();
  }
});

svgEl.addEventListener('pointerup', (e) => {
  if (!dragMode) return;
  if (!dragMoved) {
    if (dragMode === 'node' && dragNodeId) {
      state.selectedNode = (state.selectedNode === dragNodeId) ? null : dragNodeId;
      state.hoveredEdge = null;
      render();
    } else if (dragMode === 'pan' && state.selectedNode) {
      state.selectedNode = null;
      render();
    }
  }
  dragMode = null;
  dragNodeId = null;
  stage.classList.remove('panning', 'dragging-node');
  try { svgEl.releasePointerCapture(e.pointerId); } catch (_) {}
});

// Edge hover highlight (only when not dragging and no locked node)
svgEl.addEventListener('mouseover', (e) => {
  if (dragMode || state.selectedNode) return;
  const edgeG = e.target.closest('.diagram-edge');
  const id = edgeG ? edgeG.getAttribute('data-edge-id') : null;
  if (id !== state.hoveredEdge) {
    state.hoveredEdge = id;
    render();
  }
});

svgEl.addEventListener('mouseleave', () => {
  if (state.hoveredEdge) {
    state.hoveredEdge = null;
    render();
  }
});

// Mouse wheel zoom centered at cursor
stage.addEventListener('wheel', (e) => {
  e.preventDefault();
  const factor = e.deltaY < 0 ? 1.11 : 1 / 1.11;
  zoomAt(e.clientX, e.clientY, state.view.scale * factor);
}, { passive: false });

stage.addEventListener('dblclick', (e) => {
  if (!e.target.closest('.diagram-node')) {
    fitToScreen();
  }
});

function zoomAt(clientX, clientY, targetScale) {
  const newScale = Math.min(2.6, Math.max(0.22, targetScale));
  const ratio = newScale / state.view.scale;
  state.view.x = clientX - (clientX - state.view.x) * ratio;
  state.view.y = clientY - (clientY - state.view.y) * ratio;
  state.view.scale = newScale;
  state.userMovedViewport = true;
  applyTransform();
}

function centerOnNode(nodeId) {
  const pos = state.positions.get(nodeId);
  const m = state.metrics.get(nodeId);
  if (!pos || !m) return;
  const rect = stage.getBoundingClientRect();
  const padLeft = isDrawerOpenDesktop() ? 296 : 0;
  const scale = Math.max(0.95, Math.min(1.2, state.view.scale));
  state.view.scale = scale;
  state.view.x = padLeft + (rect.width - padLeft) / 2 - (pos.x + m.width / 2) * scale;
  state.view.y = rect.height / 2 - (pos.y + m.height / 2) * scale;
  state.userMovedViewport = true;
  state.selectedNode = nodeId;
  render();
}

function updateFocusPill() {
  const pill = document.getElementById('focus-pill');
  const txt = document.getElementById('focus-text');
  const clearBtn = document.getElementById('btn-clear-focus');
  if (!state.model || !state.engine) {
    pill.classList.remove('visible');
    return;
  }
  if (state.selectedNode) {
    const html = state.engine.getNodeFocusText(state.model, state.selectedNode);
    if (html) {
      txt.innerHTML = html;
      clearBtn.style.display = '';
      pill.classList.add('visible');
      return;
    }
  }
  if (state.hoveredEdge) {
    const html = state.engine.getEdgeHoverText(state.model, state.hoveredEdge);
    if (html) {
      txt.innerHTML = html;
      clearBtn.style.display = 'none';
      pill.classList.add('visible');
      return;
    }
  }
  pill.classList.remove('visible');
}

/* ============================================================================
 * 8. UI CONTROLS, MODALS, SEARCH & FILE LOADING
 * ========================================================================== */
let toastTimer = null;
function showToast(msg) {
  const el = document.getElementById('toast');
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 2600);
}

function closeAllPopovers() {
  document.querySelectorAll('.dropdown-menu.open').forEach(el => el.classList.remove('open'));
  document.getElementById('legend-panel').classList.remove('open');
  document.getElementById('search-box').classList.remove('open');
}

function toggleDropdown(menuId) {
  const menu = document.getElementById(menuId);
  const wasOpen = menu.classList.contains('open');
  closeAllPopovers();
  if (!wasOpen) menu.classList.add('open');
}

document.addEventListener('click', (e) => {
  if (
    !e.target.closest('.dropdown-wrap')
    && !e.target.closest('#drawer-type-more-wrap')
    && !e.target.closest('#legend-panel')
    && !e.target.closest('#btn-legend')
    && !e.target.closest('#search-box')
    && !e.target.closest('#btn-search')
  ) {
    closeAllPopovers();
  }
});

// Top bar buttons
document.getElementById('btn-view-opts').addEventListener('click', (e) => {
  e.stopPropagation();
  toggleDropdown('menu-view-opts');
});
document.getElementById('btn-export').addEventListener('click', (e) => {
  e.stopPropagation();
  toggleDropdown('menu-export');
});
document.getElementById('btn-legend').addEventListener('click', (e) => {
  e.stopPropagation();
  const panel = document.getElementById('legend-panel');
  const wasOpen = panel.classList.contains('open');
  closeAllPopovers();
  if (!wasOpen) panel.classList.add('open');
});

document.getElementById('btn-clear-focus').addEventListener('click', () => {
  state.selectedNode = null;
  render();
});

// Layout direction toggle
document.getElementById('btn-direction').addEventListener('click', () => {
  if (!state.model || !state.engine) return;
  const directions = state.engine.layoutDirections || ['LR', 'TB'];
  state.direction = directions[(directions.indexOf(state.direction) + 1) % directions.length];
  document.getElementById('direction-label').textContent = getDirectionLabel(state.direction);
  recomputeMetricsAndLayout(false);
  render();
  fitToScreen();
});

document.getElementById('btn-reset-layout').addEventListener('click', () => {
  if (!state.model || !state.engine) return;
  state.diagramCache.delete(state.currentDiagramIdx);
  recomputeMetricsAndLayout(false);
  render();
  fitToScreen();
  showToast('已恢复自动排版');
});

// Zoom buttons
document.getElementById('btn-zoom-in').addEventListener('click', () => {
  const r = stage.getBoundingClientRect();
  zoomAt(r.width / 2, r.height / 2, state.view.scale * 1.18);
});
document.getElementById('btn-zoom-out').addEventListener('click', () => {
  const r = stage.getBoundingClientRect();
  zoomAt(r.width / 2, r.height / 2, state.view.scale / 1.18);
});
document.getElementById('zoom-readout').addEventListener('click', () => {
  const r = stage.getBoundingClientRect();
  zoomAt(r.width / 2, r.height / 2, 1);
});
document.getElementById('btn-fit').addEventListener('click', () => fitToScreen());

// Theme swatches
document.querySelectorAll('[data-set-theme]').forEach(btn => {
  btn.addEventListener('click', () => {
    const theme = btn.getAttribute('data-set-theme');
    state.theme = theme;
    document.body.setAttribute('data-theme', theme);
    document.querySelectorAll('[data-set-theme]').forEach(b => b.classList.toggle('active', b === btn));
    render();
  });
});

// View toggles (delegates relayout requirement to active engine)
document.querySelectorAll('[data-opt]').forEach(btn => {
  btn.addEventListener('click', () => {
    const key = btn.getAttribute('data-opt');
    state.opts[key] = !state.opts[key];
    btn.classList.toggle('checked', state.opts[key]);

    if (key === 'showGrid') {
      stage.classList.toggle('grid-on', state.opts.showGrid);
    } else if (state.model && state.engine) {
      const needsRelayout = (state.engine.relayoutOpts || []).includes(key)
        || (key === 'showEdgeLabels' && state.engine.type === 'state');
      if (needsRelayout) {
        recomputeMetricsAndLayout(false);
        render();
        fitToScreen();
      } else if (key === 'showEdgeLabels') {
        render();
      }
    }
  });
});

// Export menu items
const { handleExport } = createExportController({
  state,
  getThemePalette,
  computeContentBounds,
  buildDiagramSvgContent,
  fitToScreen,
  showToast
});

document.querySelectorAll('[data-export]').forEach(btn => {
  btn.addEventListener('click', () => {
    const mode = btn.getAttribute('data-export');
    closeAllPopovers();
    handleExport(mode);
  });
});

// Multi-diagram Navigator Drawer & Bottom Dock
document.getElementById('btn-toggle-drawer').addEventListener('click', () => {
  setDrawerOpen(!state.drawerOpen);
});
document.getElementById('btn-drawer-close').addEventListener('click', () => {
  setDrawerOpen(false);
});
document.getElementById('btn-dock-open').addEventListener('click', () => {
  setDrawerOpen(true);
});
document.getElementById('btn-drawer-prev').addEventListener('click', () => stepDiagram(-1));
document.getElementById('btn-drawer-next').addEventListener('click', () => stepDiagram(1));
document.getElementById('btn-dock-prev').addEventListener('click', () => stepDiagram(-1));
document.getElementById('btn-dock-next').addEventListener('click', () => stepDiagram(1));

document.getElementById('btn-drawer-group').addEventListener('click', () => {
  state.drawerGroupByType = !state.drawerGroupByType;
  state.drawerCollapsedGroups.clear();
  syncNavigatorUi({ scrollActive: true });
});

const drawerSearchInput = document.getElementById('drawer-search-input');
drawerSearchInput.addEventListener('input', () => {
  state.drawerQuery = drawerSearchInput.value;
  syncNavigatorUi();
});
drawerSearchInput.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    if (state.drawerQuery) {
      state.drawerQuery = '';
      syncNavigatorUi();
    } else {
      drawerSearchInput.blur();
    }
  } else if (e.key === 'Enter') {
    const first = document.querySelector('#diagram-list [data-diagram-idx]');
    if (first) {
      switchToDiagram(Number(first.getAttribute('data-diagram-idx')), { closeMobileDrawer: true });
    }
  }
});
document.getElementById('btn-drawer-search-clear').addEventListener('click', () => {
  state.drawerQuery = '';
  syncNavigatorUi();
  drawerSearchInput.focus();
});

const drawerTypePills = document.getElementById('drawer-type-pills');
drawerTypePills.addEventListener('click', (e) => {
  const pill = e.target.closest('[data-filter-type]');
  if (!pill) return;
  const type = pill.getAttribute('data-filter-type');
  state.drawerTypeFilter = (state.drawerTypeFilter === type && type !== 'all') ? 'all' : type;
  syncNavigatorUi({ scrollActive: true });
});
drawerTypePills.addEventListener('wheel', (e) => {
  if (drawerTypePills.scrollWidth > drawerTypePills.clientWidth && Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
    e.preventDefault();
    drawerTypePills.scrollLeft += e.deltaY;
  }
}, { passive: false });

document.getElementById('btn-drawer-type-more').addEventListener('click', (e) => {
  e.stopPropagation();
  toggleDropdown('drawer-type-menu');
});
document.getElementById('drawer-type-menu').addEventListener('click', (e) => {
  const item = e.target.closest('[data-filter-type]');
  if (!item) return;
  state.drawerTypeFilter = item.getAttribute('data-filter-type');
  closeAllPopovers();
  syncNavigatorUi({ scrollActive: true });
});

document.getElementById('diagram-list').addEventListener('click', (e) => {
  const resetBtn = e.target.closest('#btn-reset-drawer-filter');
  if (resetBtn) {
    state.drawerQuery = '';
    state.drawerTypeFilter = 'all';
    syncNavigatorUi({ scrollActive: true });
    return;
  }
  const groupHeader = e.target.closest('[data-toggle-group]');
  if (groupHeader) {
    const type = groupHeader.getAttribute('data-toggle-group');
    if (state.drawerCollapsedGroups.has(type)) state.drawerCollapsedGroups.delete(type);
    else state.drawerCollapsedGroups.add(type);
    syncNavigatorUi();
    return;
  }
  const item = e.target.closest('[data-diagram-idx]');
  if (item) {
    switchToDiagram(Number(item.getAttribute('data-diagram-idx')), { closeMobileDrawer: true });
  }
});

// File Picker
const fileInput = document.getElementById('file-input');
document.getElementById('btn-open-file').addEventListener('click', () => fileInput.click());
fileInput.addEventListener('change', (e) => {
  const file = e.target.files && e.target.files[0];
  if (file) readLocalFile(file);
  fileInput.value = '';
});

function readLocalFile(file) {
  const reader = new FileReader();
  reader.onload = () => {
    try {
      const baseName = file.name.replace(/\.(md|markdown|mmd|txt)$/i, '');
      loadRawText(String(reader.result || ''), baseName);
      showToast(`已载入：${file.name}`);
    } catch (err) {
      showToast('解析失败：' + err.message);
    }
  };
  reader.readAsText(file, 'utf-8');
}

// Drag & Drop local file onto window
const dropOverlay = document.getElementById('drop-overlay');
let dragDepth = 0;
window.addEventListener('dragenter', (e) => {
  e.preventDefault();
  dragDepth++;
  dropOverlay.classList.add('active');
});
window.addEventListener('dragover', (e) => e.preventDefault());
window.addEventListener('dragleave', (e) => {
  e.preventDefault();
  dragDepth = Math.max(0, dragDepth - 1);
  if (dragDepth === 0) dropOverlay.classList.remove('active');
});
window.addEventListener('drop', (e) => {
  e.preventDefault();
  dragDepth = 0;
  dropOverlay.classList.remove('active');
  const file = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
  if (file) readLocalFile(file);
});

// Paste Modal
const pasteModal = document.getElementById('paste-modal');
const pasteArea = document.getElementById('paste-textarea');
const pasteErr = document.getElementById('paste-error');

function openPasteModal() {
  closeAllPopovers();
  pasteArea.value = state.source;
  pasteErr.classList.remove('visible');
  pasteModal.classList.add('open');
  setTimeout(() => pasteArea.focus(), 40);
}
function closePasteModal() {
  pasteModal.classList.remove('open');
}

document.getElementById('btn-paste-modal').addEventListener('click', openPasteModal);
document.getElementById('btn-empty-open').addEventListener('click', () => fileInput.click());
document.getElementById('btn-empty-paste').addEventListener('click', openPasteModal);
document.getElementById('btn-close-modal').addEventListener('click', closePasteModal);
document.getElementById('btn-cancel-modal').addEventListener('click', closePasteModal);
pasteModal.addEventListener('click', (e) => {
  if (e.target === pasteModal) closePasteModal();
});

document.getElementById('btn-clear-paste').addEventListener('click', () => {
  pasteArea.value = '';
  pasteErr.classList.remove('visible');
  pasteArea.focus();
});

// Global Ctrl+V paste anywhere on the page (matches any registered diagram engine)
window.addEventListener('paste', (e) => {
  const tag = document.activeElement && document.activeElement.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA') return;
  const text = e.clipboardData && e.clipboardData.getData('text');
  if (!canHandleClipboardText(text)) return;
  e.preventDefault();
  try {
    loadRawText(text, '剪贴板图表');
    showToast(`已从剪贴板载入${state.engine ? state.engine.label : '图表'}`);
  } catch (err) {
    showToast('解析失败：' + err.message);
  }
});

document.getElementById('btn-apply-paste').addEventListener('click', () => {
  try {
    loadRawText(pasteArea.value, '自定义图表');
    closePasteModal();
    showToast(`已更新${state.engine ? state.engine.label : '图表'}预览`);
  } catch (err) {
    pasteErr.textContent = err.message || '无法解析 Mermaid 代码';
    pasteErr.classList.add('visible');
  }
});

// Unified Quick Command Palette (diagrams + current nodes)
const searchBox = document.getElementById('search-box');
const searchInput = document.getElementById('search-input');
const searchResults = document.getElementById('search-results');
const searchTabs = document.getElementById('search-tabs');

function syncSearchTabsUi() {
  const isMulti = state.diagrams.length > 1;
  searchTabs.hidden = !isMulti;
  if (!isMulti) {
    state.searchScope = 'nodes';
    return;
  }
  document.getElementById('search-tab-diagrams-count').textContent = String(state.diagrams.length);
  searchTabs.querySelectorAll('[data-search-scope]').forEach(btn => {
    btn.classList.toggle('active', btn.getAttribute('data-search-scope') === state.searchScope);
  });
  const placeholderMap = {
    all: '搜索文档中的图表或当前节点...',
    diagrams: '搜索并切换文档中的图表...',
    nodes: (state.engine && state.engine.searchPlaceholder) || '输入名称快速定位节点...'
  };
  searchInput.placeholder = placeholderMap[state.searchScope] || '搜索...';
}

function openSearch(preferredScope) {
  closeAllPopovers();
  const isMulti = state.diagrams.length > 1;
  state.searchScope = isMulti ? (preferredScope || 'all') : 'nodes';
  state.searchActiveIdx = 0;
  syncSearchTabsUi();
  searchBox.classList.add('open');
  searchInput.value = '';
  renderSearchResults('');
  setTimeout(() => searchInput.focus(), 20);
}

function activateSearchItem(item) {
  if (!item) return;
  searchBox.classList.remove('open');
  if (item.kind === 'diagram') {
    switchToDiagram(item.index, { closeMobileDrawer: true });
  } else if (item.kind === 'node') {
    centerOnNode(item.id);
  }
}

function updateSearchActiveRow() {
  const rows = searchResults.querySelectorAll('[data-palette-idx]');
  rows.forEach(row => {
    const isActive = Number(row.getAttribute('data-palette-idx')) === state.searchActiveIdx;
    row.classList.toggle('active', isActive);
    if (isActive) row.scrollIntoView({ block: 'nearest' });
  });
}

function renderSearchResults(q) {
  if (!state.model || !state.engine) return;
  const nodes = state.engine.getSearchItems(state.model);
  const items = buildQuickPaletteItems({
    diagrams: state.diagrams,
    currentDiagramIdx: state.currentDiagramIdx,
    nodes,
    scope: state.searchScope,
    query: q
  });
  state.searchItems = items;
  state.searchActiveIdx = 0;

  if (!items.length) {
    const emptyMsg = state.searchScope === 'diagrams'
      ? '没有匹配的图表'
      : (state.diagrams.length > 1 && state.searchScope === 'all' ? '没有匹配的图表或节点' : (state.engine.emptySearchText || '没有匹配的节点'));
    searchResults.innerHTML = `<div style="padding:14px;text-align:center;font-size:12px;color:var(--ink-muted)">${escapeXml(emptyMsg)}</div>`;
    return;
  }

  const showSections = state.diagrams.length > 1 && state.searchScope === 'all';
  const diagramItems = [];
  const nodeItems = [];
  items.forEach((it, idx) => {
    if (it.kind === 'diagram') diagramItems.push({ it, idx });
    else nodeItems.push({ it, idx });
  });

  const renderDiagramRow = ({ it, idx }) => `
    <button class="search-row ${idx === 0 ? 'active' : ''}" data-palette-idx="${idx}">
      <span class="search-row-main">
        <span class="type-badge tone-${it.tone}">${escapeXml(it.badge)}</span>
        <span class="search-row-title">${escapeXml(it.title)}</span>
      </span>
      ${it.active ? '<span class="search-row-current">当前</span>' : `<code>#${String(it.index + 1).padStart(2, '0')}</code>`}
    </button>`;

  const renderNodeRow = ({ it, idx }) => `
    <button class="search-row ${idx === 0 ? 'active' : ''}" data-palette-idx="${idx}">
      <span class="search-row-main">
        <span class="search-row-title">${escapeXml(it.title)}</span>
      </span>
      <code>${escapeXml(it.subtitle || it.id)}</code>
    </button>`;

  let html = '';
  if (diagramItems.length) {
    if (showSections) html += `<div class="search-section-header">切换图表（${diagramItems.length}）</div>`;
    html += diagramItems.map(renderDiagramRow).join('');
  }
  if (nodeItems.length) {
    if (showSections) html += `<div class="search-section-header">当前图表节点（${nodeItems.length}）</div>`;
    html += nodeItems.map(renderNodeRow).join('');
  }
  searchResults.innerHTML = html;
}

searchTabs.addEventListener('click', (e) => {
  const tab = e.target.closest('[data-search-scope]');
  if (!tab) return;
  state.searchScope = tab.getAttribute('data-search-scope');
  syncSearchTabsUi();
  renderSearchResults(searchInput.value);
  searchInput.focus();
});

searchResults.addEventListener('click', (e) => {
  const row = e.target.closest('[data-palette-idx]');
  if (!row) return;
  const idx = Number(row.getAttribute('data-palette-idx'));
  activateSearchItem(state.searchItems[idx]);
});

document.getElementById('btn-search').addEventListener('click', (e) => {
  e.stopPropagation();
  if (searchBox.classList.contains('open')) searchBox.classList.remove('open');
  else openSearch();
});

searchInput.addEventListener('input', () => renderSearchResults(searchInput.value));
searchInput.addEventListener('keydown', (e) => {
  if (e.key === 'ArrowDown') {
    e.preventDefault();
    if (state.searchItems.length) {
      state.searchActiveIdx = (state.searchActiveIdx + 1) % state.searchItems.length;
      updateSearchActiveRow();
    }
  } else if (e.key === 'ArrowUp') {
    e.preventDefault();
    if (state.searchItems.length) {
      state.searchActiveIdx = (state.searchActiveIdx - 1 + state.searchItems.length) % state.searchItems.length;
      updateSearchActiveRow();
    }
  } else if (e.key === 'Tab' && state.diagrams.length > 1) {
    e.preventDefault();
    const scopes = ['all', 'diagrams', 'nodes'];
    state.searchScope = scopes[(scopes.indexOf(state.searchScope) + 1) % scopes.length];
    syncSearchTabsUi();
    renderSearchResults(searchInput.value);
  } else if (e.key === 'Enter') {
    e.preventDefault();
    activateSearchItem(state.searchItems[state.searchActiveIdx] || state.searchItems[0]);
  } else if (e.key === 'Escape') {
    searchBox.classList.remove('open');
  }
});

// Keyboard shortcuts
window.addEventListener('keydown', (e) => {
  if (pasteModal.classList.contains('open')) {
    if (e.key === 'Escape') closePasteModal();
    return;
  }
  const activeTag = document.activeElement && document.activeElement.tagName;
  if (activeTag === 'INPUT' || activeTag === 'TEXTAREA') return;

  if (!state.model) {
    if (e.key === 'Escape') closeAllPopovers();
    return;
  }

  if (e.key === '/' || ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k')) {
    e.preventDefault();
    openSearch();
  } else if ((e.key === '[' || (e.altKey && e.key === 'ArrowLeft')) && state.diagrams.length > 1) {
    e.preventDefault();
    stepDiagram(-1);
  } else if ((e.key === ']' || (e.altKey && e.key === 'ArrowRight')) && state.diagrams.length > 1) {
    e.preventDefault();
    stepDiagram(1);
  } else if (!e.ctrlKey && !e.metaKey && !e.altKey && e.key.toLowerCase() === 'b' && state.diagrams.length > 1) {
    e.preventDefault();
    setDrawerOpen(!state.drawerOpen);
  } else if (!e.ctrlKey && !e.metaKey && e.key.toLowerCase() === 'f') {
    fitToScreen();
  } else if (e.key === '0') {
    const r = stage.getBoundingClientRect();
    zoomAt(r.width / 2, r.height / 2, 1);
  } else if (e.key === '=' || e.key === '+') {
    const r = stage.getBoundingClientRect();
    zoomAt(r.width / 2, r.height / 2, state.view.scale * 1.16);
  } else if (e.key === '-') {
    const r = stage.getBoundingClientRect();
    zoomAt(r.width / 2, r.height / 2, state.view.scale / 1.16);
  } else if (e.key === 'Escape') {
    closeAllPopovers();
    if (state.selectedNode) {
      state.selectedNode = null;
      render();
    }
  }
});

window.addEventListener('resize', () => {
  if (state.model && !state.userMovedViewport) {
    fitToScreen();
  }
});

/* ============================================================================
 * 9. INITIALIZE
 * ========================================================================== */
function renderSupportedTypeChips() {
  const info = formatSupportedTypesInfo(DIAGRAM_ENGINES);
  const labelEl = document.getElementById('supported-types-label');
  if (labelEl) {
    labelEl.textContent = `已支持 ${info.total} 种 Mermaid 图表（自动识别切换）`;
  }

  const container = document.getElementById('supported-type-chips');
  if (container) {
    const list = state.emptyTypesExpanded ? DIAGRAM_ENGINES : info.emptyVisibleEngines;
    const chipsHtml = list.map(e => {
      const tone = getEngineToneIndex(e.type);
      const syntax = e.syntaxHint || e.keywords[0];
      return `<span class="type-chip" title="${escapeXml(syntax)}"><span class="type-badge tone-${tone}">${escapeXml(e.badge)}</span><span>${escapeXml(e.label)}</span></span>`;
    }).join('');
    const moreBtn = info.emptyOverflow
      ? `<button type="button" class="type-chip type-chip-more" id="btn-toggle-empty-types">${state.emptyTypesExpanded ? '收起' : `+${info.emptyHiddenCount} 种更多`}</button>`
      : '';
    container.innerHTML = chipsHtml + moreBtn;

    const toggleMore = document.getElementById('btn-toggle-empty-types');
    if (toggleMore) {
      toggleMore.addEventListener('click', () => {
        state.emptyTypesExpanded = !state.emptyTypesExpanded;
        renderSupportedTypeChips();
      });
    }
  }

  const inlineCodes = info.inlineEngines
    .map(e => `<code>${escapeXml(e.syntaxHint || e.keywords[0])}</code>`)
    .join(' / ');
  const suffix = info.inlineOverflow ? ` 等 ${info.total} 种 Mermaid 图表` : '';

  const dropDesc = document.getElementById('drop-overlay-desc');
  if (dropDesc) {
    dropDesc.innerHTML = `支持包含 ${inlineCodes}${suffix} 的 .md / .mmd / .txt 文件`;
  }
  const pasteDesc = document.getElementById('paste-modal-desc');
  if (pasteDesc) {
    pasteDesc.innerHTML = `可直接粘贴完整的 Markdown 文档（自动识别其中的 <code>\`\`\`mermaid</code> 代码块），或直接粘贴 ${inlineCodes}${suffix} 片段。纯本地解析，不上传任何数据。`;
  }
}

renderSupportedTypeChips();
syncEmptyState();
syncNavigatorUi();
