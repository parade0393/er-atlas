import { escapeXml } from './utils.js';
import { DIAGRAM_ENGINES, findEngineForCode, getSupportedTypesSummary, canHandleClipboardText, extractDiagramsFromText } from './registry.js';
import { createExportController } from './export.js';

/* ============================================================================
 * APPLICATION STATE, ENGINE-AGNOSTIC SHELL & RENDERER
 * ========================================================================== */
const state = {
  diagrams: [],
  currentDiagramIdx: 0,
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

function fitToScreen() {
  const stage = document.getElementById('stage');
  const rect = stage.getBoundingClientRect();
  const bounds = computeContentBounds();
  const padTop = 78;
  const padBottom = 68;
  const padX = 48;
  const availW = Math.max(200, rect.width - padX * 2);
  const availH = Math.max(200, rect.height - padTop - padBottom);
  const scale = Math.min(1.15, Math.max(0.25, Math.min(availW / bounds.width, availH / bounds.height)));
  const x = (rect.width - bounds.width * scale) / 2 - bounds.minX * scale;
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
  document.getElementById('legend-panel').innerHTML = activeEngine.renderLegendHtml();
  document.getElementById('search-input').placeholder = activeEngine.searchPlaceholder || '输入名称快速定位...';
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

function loadDiagramObject(diagram) {
  const engine = diagram.engine || findEngineForCode(diagram.code);
  if (!engine) {
    throw new Error(`未找到匹配的图表引擎，当前支持：${getSupportedTypesSummary()}`);
  }
  const model = engine.parse(diagram.code);
  state.engine = engine;
  state.title = diagram.title || `未命名${engine.label}`;
  state.source = diagram.code;
  state.model = model;
  state.selectedNode = null;
  state.hoveredEdge = null;
  state.direction = model.direction || engine.detectDirection(diagram.code) || engine.defaultDirection || 'LR';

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
  recomputeMetricsAndLayout(false);
  render();
  fitToScreen();
}

function loadRawText(rawText, fallbackTitle) {
  const diagrams = extractDiagramsFromText(rawText, fallbackTitle);
  state.diagrams = diagrams;
  state.currentDiagramIdx = 0;

  const sel = document.getElementById('diagram-select');
  if (diagrams.length > 1) {
    const multiTypes = new Set(diagrams.map(d => d.type)).size > 1;
    sel.innerHTML = diagrams.map((d, i) => {
      const prefix = multiTypes ? `[${d.engine.label}] ` : '';
      return `<option value="${i}">${escapeXml(prefix + d.title)}</option>`;
    }).join('');
    sel.classList.add('visible');
  } else {
    sel.classList.remove('visible');
  }

  loadDiagramObject(diagrams[0]);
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
  const scale = Math.max(0.95, Math.min(1.2, state.view.scale));
  state.view.scale = scale;
  state.view.x = rect.width / 2 - (pos.x + m.width / 2) * scale;
  state.view.y = rect.height / 2 - (pos.y + m.height / 2) * scale;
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
  if (!e.target.closest('.dropdown-wrap') && !e.target.closest('#legend-panel') && !e.target.closest('#btn-legend') && !e.target.closest('#search-box') && !e.target.closest('#btn-search')) {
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

// Multi-diagram selector
document.getElementById('diagram-select').addEventListener('change', (e) => {
  const idx = Number(e.target.value);
  if (state.diagrams[idx]) {
    state.currentDiagramIdx = idx;
    loadDiagramObject(state.diagrams[idx]);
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

// Quick Node Search (engine-agnostic)
const searchBox = document.getElementById('search-box');
const searchInput = document.getElementById('search-input');
const searchResults = document.getElementById('search-results');

function openSearch() {
  closeAllPopovers();
  searchBox.classList.add('open');
  searchInput.value = '';
  renderSearchResults('');
  setTimeout(() => searchInput.focus(), 20);
}

function renderSearchResults(q) {
  if (!state.model || !state.engine) return;
  const needle = q.trim().toLowerCase();
  const items = state.engine.getSearchItems(state.model);
  const matches = items.filter(it =>
    !needle ||
    it.id.toLowerCase().includes(needle) ||
    it.title.toLowerCase().includes(needle) ||
    (it.subtitle && it.subtitle.toLowerCase().includes(needle))
  );
  if (!matches.length) {
    const emptyMsg = state.engine.emptySearchText || '没有匹配的节点';
    searchResults.innerHTML = `<div style="padding:12px;text-align:center;font-size:12px;color:var(--ink-muted)">${escapeXml(emptyMsg)}</div>`;
    return;
  }
  searchResults.innerHTML = matches.map((it, i) => `
    <button class="search-row ${i === 0 ? 'active' : ''}" data-jump-id="${escapeXml(it.id)}">
      <span>${escapeXml(it.title)}</span>
      <code>${escapeXml(it.subtitle || it.id)}</code>
    </button>
  `).join('');

  searchResults.querySelectorAll('[data-jump-id]').forEach(btn => {
    btn.addEventListener('click', () => {
      centerOnNode(btn.getAttribute('data-jump-id'));
      searchBox.classList.remove('open');
    });
  });
}

document.getElementById('btn-search').addEventListener('click', (e) => {
  e.stopPropagation();
  if (searchBox.classList.contains('open')) searchBox.classList.remove('open');
  else openSearch();
});

searchInput.addEventListener('input', () => renderSearchResults(searchInput.value));
searchInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') {
    const first = searchResults.querySelector('[data-jump-id]');
    if (first) {
      centerOnNode(first.getAttribute('data-jump-id'));
      searchBox.classList.remove('open');
    }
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
  if (document.activeElement === searchInput) return;

  if (!state.model) {
    if (e.key === 'Escape') closeAllPopovers();
    return;
  }

  if (e.key === '/' || ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k')) {
    e.preventDefault();
    openSearch();
  } else if (e.key.toLowerCase() === 'f') {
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
  const container = document.getElementById('supported-type-chips');
  if (!container) return;
  container.innerHTML = DIAGRAM_ENGINES
    .map(e => `<span class="type-chip">${escapeXml(e.syntaxHint || e.keywords[0])} · ${escapeXml(e.label)}</span>`)
    .join('');
  const dropDesc = document.getElementById('drop-overlay-desc');
  if (dropDesc) {
    dropDesc.innerHTML = `支持包含 ${DIAGRAM_ENGINES.map(e => `<code>${escapeXml(e.syntaxHint || e.keywords[0])}</code>`).join(' / ')} 的 .md / .mmd / .txt 文件`;
  }
}

renderSupportedTypeChips();
syncEmptyState();
