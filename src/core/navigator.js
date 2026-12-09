/* ============================================================================
 * MULTI-DIAGRAM NAVIGATOR & SCALABLE TYPE HELPERS
 * Pure data/filtering/grouping/stepping helpers (DOM-free, unit-testable)
 * ========================================================================== */

const KNOWN_TYPE_TONES = {
  er: 0,
  state: 1,
  flowchart: 2,
  sequence: 3,
  class: 4,
  gantt: 5,
  mindmap: 3,
  timeline: 5,
  journey: 4
};

export const ENGINE_TONE_COUNT = 6;

export function getEngineToneIndex(type) {
  if (!type) return 0;
  if (Object.prototype.hasOwnProperty.call(KNOWN_TYPE_TONES, type)) {
    return KNOWN_TYPE_TONES[type];
  }
  let hash = 0;
  const s = String(type);
  for (let i = 0; i < s.length; i++) {
    hash = ((hash << 5) - hash + s.charCodeAt(i)) | 0;
  }
  return Math.abs(hash) % ENGINE_TONE_COUNT;
}

export function summarizeDiagramTypes(diagrams) {
  const map = new Map();
  for (const diagram of diagrams || []) {
    const type = diagram.type || (diagram.engine && diagram.engine.type) || 'unknown';
    let entry = map.get(type);
    if (!entry) {
      entry = {
        type,
        badge: (diagram.engine && diagram.engine.badge) || type.slice(0, 2).toUpperCase(),
        label: (diagram.engine && diagram.engine.label) || type,
        syntaxHint: (diagram.engine && (diagram.engine.syntaxHint || (diagram.engine.keywords && diagram.engine.keywords[0]))) || type,
        tone: getEngineToneIndex(type),
        count: 0
      };
      map.set(type, entry);
    }
    entry.count++;
  }
  return [...map.values()];
}

export function filterDiagrams(diagrams, { typeFilter = 'all', query = '' } = {}) {
  const needle = String(query || '').trim().toLowerCase();
  const result = [];
  (diagrams || []).forEach((diagram, index) => {
    const type = diagram.type || (diagram.engine && diagram.engine.type) || '';
    if (typeFilter && typeFilter !== 'all' && type !== typeFilter) return;
    if (needle) {
      const hay = [
        diagram.title || '',
        type,
        (diagram.engine && diagram.engine.label) || '',
        (diagram.engine && diagram.engine.badge) || '',
        (diagram.engine && diagram.engine.syntaxHint) || '',
        String(index + 1)
      ].join(' ').toLowerCase();
      if (!hay.includes(needle)) return;
    }
    result.push({ diagram, index });
  });
  return result;
}

export function groupFilteredDiagrams(filteredEntries) {
  const groups = new Map();
  for (const entry of filteredEntries || []) {
    const { diagram } = entry;
    const type = diagram.type || (diagram.engine && diagram.engine.type) || 'unknown';
    let group = groups.get(type);
    if (!group) {
      group = {
        type,
        badge: (diagram.engine && diagram.engine.badge) || type.slice(0, 2).toUpperCase(),
        label: (diagram.engine && diagram.engine.label) || type,
        tone: getEngineToneIndex(type),
        items: []
      };
      groups.set(type, group);
    }
    group.items.push(entry);
  }
  return [...groups.values()];
}

export function stepDiagramIndex(diagrams, currentIdx, delta, filterOpts = {}) {
  const list = diagrams || [];
  if (list.length <= 1) {
    return { nextIndex: null, position: list.length ? 1 : 0, total: list.length };
  }
  const filtered = filterDiagrams(list, filterOpts);
  const pool = filtered.length > 0 ? filtered.map(e => e.index) : list.map((_, i) => i);
  const pos = pool.indexOf(currentIdx);

  if (pos === -1) {
    const target = delta > 0 ? pool[0] : pool[pool.length - 1];
    const targetPos = pool.indexOf(target);
    return { nextIndex: target, position: targetPos + 1, total: pool.length };
  }

  const nextPos = pos + (delta >= 0 ? 1 : -1);
  if (nextPos < 0 || nextPos >= pool.length) {
    return { nextIndex: null, position: pos + 1, total: pool.length };
  }
  return { nextIndex: pool[nextPos], position: nextPos + 1, total: pool.length };
}

export function formatSupportedTypesInfo(engines, { maxInline = 4, emptyMaxVisible = 6 } = {}) {
  const list = engines || [];
  const total = list.length;
  const inlineOverflow = total > maxInline;
  const inlineEngines = inlineOverflow ? list.slice(0, Math.max(1, maxInline - 1)) : list;

  const emptyOverflow = total > emptyMaxVisible;
  const emptyVisibleEngines = emptyOverflow ? list.slice(0, Math.max(1, emptyMaxVisible - 1)) : list;
  const emptyHiddenCount = emptyOverflow ? total - emptyVisibleEngines.length : 0;

  return {
    total,
    inlineEngines,
    inlineOverflow,
    emptyVisibleEngines,
    emptyOverflow,
    emptyHiddenCount
  };
}

export function buildQuickPaletteItems({
  diagrams = [],
  currentDiagramIdx = 0,
  nodes = [],
  scope = 'all',
  query = ''
} = {}) {
  const needle = String(query || '').trim().toLowerCase();
  const items = [];
  const hasMultiDiagrams = diagrams.length > 1;

  if (hasMultiDiagrams && (scope === 'all' || scope === 'diagrams')) {
    const matchedDiagrams = filterDiagrams(diagrams, { typeFilter: 'all', query: needle });
    for (const { diagram, index } of matchedDiagrams) {
      const type = diagram.type || (diagram.engine && diagram.engine.type) || 'unknown';
      items.push({
        kind: 'diagram',
        index,
        title: diagram.title || `图表 #${index + 1}`,
        badge: (diagram.engine && diagram.engine.badge) || type.slice(0, 2).toUpperCase(),
        label: (diagram.engine && diagram.engine.label) || type,
        tone: getEngineToneIndex(type),
        active: index === currentDiagramIdx
      });
    }
  }

  if (scope === 'all' || scope === 'nodes') {
    for (const node of nodes || []) {
      const hay = [node.id || '', node.title || '', node.subtitle || ''].join(' ').toLowerCase();
      if (!needle || hay.includes(needle)) {
        items.push({
          kind: 'node',
          id: node.id,
          title: node.title || node.id,
          subtitle: node.subtitle || node.id
        });
      }
    }
  }

  return items;
}
