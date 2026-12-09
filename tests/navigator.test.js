import test from 'node:test';
import assert from 'node:assert/strict';

import {
  ENGINE_TONE_COUNT,
  getEngineToneIndex,
  summarizeDiagramTypes,
  filterDiagrams,
  groupFilteredDiagrams,
  stepDiagramIndex,
  formatSupportedTypesInfo,
  buildQuickPaletteItems
} from '../src/core/navigator.js';

function makeDiagram(type, badge, label, title, syntaxHint = type) {
  return {
    type,
    title,
    code: `${syntaxHint}\nA --> B`,
    engine: { type, badge, label, syntaxHint, keywords: [syntaxHint] }
  };
}

test('getEngineToneIndex maps built-in types distinctly and hashes future types deterministically', () => {
  assert.equal(getEngineToneIndex('er'), 0);
  assert.equal(getEngineToneIndex('state'), 1);
  assert.equal(getEngineToneIndex('flowchart'), 2);

  const customA = getEngineToneIndex('architecture-beta');
  const customB = getEngineToneIndex('architecture-beta');
  assert.equal(customA, customB);
  assert.ok(customA >= 0 && customA < ENGINE_TONE_COUNT);
});

test('summarizeDiagramTypes counts and preserves first-appearance order across many types', () => {
  const diagrams = [
    makeDiagram('flowchart', 'FC', '流程图', '权限解析'),
    makeDiagram('er', 'ER', 'ER 图', '订单模型'),
    makeDiagram('flowchart', 'FC', '流程图', '退款流程'),
    makeDiagram('state', 'ST', '状态图', '订单状态'),
    makeDiagram('sequence', 'SQ', '时序图', '支付回调'),
    makeDiagram('class', 'CL', '类图', '领域对象'),
    makeDiagram('gantt', 'GT', '甘特图', '迭代排期')
  ];

  const summary = summarizeDiagramTypes(diagrams);
  assert.deepEqual(summary.map(s => [s.type, s.count]), [
    ['flowchart', 2],
    ['er', 1],
    ['state', 1],
    ['sequence', 1],
    ['class', 1],
    ['gantt', 1]
  ]);
});

test('filterDiagrams and groupFilteredDiagrams filter by type, title, and type label', () => {
  const diagrams = [
    makeDiagram('flowchart', 'FC', '流程图', '权限范围解析', 'flowchart'),
    makeDiagram('er', 'ER', 'ER 图', '权限数据模型', 'erDiagram'),
    makeDiagram('state', 'ST', '状态图', '审批状态流转', 'stateDiagram-v2'),
    makeDiagram('flowchart', 'FC', '流程图', '嵌套子图示例', 'flowchart')
  ];

  const byType = filterDiagrams(diagrams, { typeFilter: 'flowchart' });
  assert.deepEqual(byType.map(e => e.index), [0, 3]);

  const byTitle = filterDiagrams(diagrams, { query: '权限' });
  assert.deepEqual(byTitle.map(e => e.index), [0, 1]);

  const byLabel = filterDiagrams(diagrams, { query: '状态图' });
  assert.deepEqual(byLabel.map(e => e.index), [2]);

  const grouped = groupFilteredDiagrams(filterDiagrams(diagrams));
  assert.deepEqual(grouped.map(g => ({ type: g.type, indices: g.items.map(i => i.index) })), [
    { type: 'flowchart', indices: [0, 3] },
    { type: 'er', indices: [1] },
    { type: 'state', indices: [2] }
  ]);
});

test('stepDiagramIndex steps within active filter and respects boundaries', () => {
  const diagrams = [
    makeDiagram('flowchart', 'FC', '流程图', '图 1'),
    makeDiagram('er', 'ER', 'ER 图', '图 2'),
    makeDiagram('flowchart', 'FC', '流程图', '图 3'),
    makeDiagram('state', 'ST', '状态图', '图 4')
  ];

  assert.equal(stepDiagramIndex(diagrams, 0, -1).nextIndex, null);
  assert.equal(stepDiagramIndex(diagrams, 0, 1).nextIndex, 1);
  assert.equal(stepDiagramIndex(diagrams, 3, 1).nextIndex, null);

  // Filtered stepping skips non-matching types
  const nextFc = stepDiagramIndex(diagrams, 0, 1, { typeFilter: 'flowchart' });
  assert.equal(nextFc.nextIndex, 2);
  assert.equal(nextFc.position, 2);
  assert.equal(nextFc.total, 2);

  // Current diagram outside filter jumps into filtered pool cleanly
  const fromOutside = stepDiagramIndex(diagrams, 1, 1, { typeFilter: 'flowchart' });
  assert.equal(fromOutside.nextIndex, 0);
});

test('formatSupportedTypesInfo scales cleanly when supported engines grow past thresholds', () => {
  const threeEngines = [
    { type: 'er', badge: 'ER', label: 'ER 图', syntaxHint: 'erDiagram' },
    { type: 'state', badge: 'ST', label: '状态图', syntaxHint: 'stateDiagram-v2' },
    { type: 'flowchart', badge: 'FC', label: '流程图', syntaxHint: 'flowchart' }
  ];
  const small = formatSupportedTypesInfo(threeEngines);
  assert.equal(small.inlineOverflow, false);
  assert.equal(small.inlineEngines.length, 3);
  assert.equal(small.emptyOverflow, false);
  assert.equal(small.emptyHiddenCount, 0);

  const eightEngines = [
    ...threeEngines,
    { type: 'sequence', badge: 'SQ', label: '时序图', syntaxHint: 'sequenceDiagram' },
    { type: 'class', badge: 'CL', label: '类图', syntaxHint: 'classDiagram' },
    { type: 'gantt', badge: 'GT', label: '甘特图', syntaxHint: 'gantt' },
    { type: 'mindmap', badge: 'MM', label: '思维导图', syntaxHint: 'mindmap' },
    { type: 'timeline', badge: 'TL', label: '时间轴', syntaxHint: 'timeline' }
  ];
  const large = formatSupportedTypesInfo(eightEngines);
  assert.equal(large.total, 8);
  assert.equal(large.inlineOverflow, true);
  assert.equal(large.inlineEngines.length, 3);
  assert.equal(large.emptyOverflow, true);
  assert.equal(large.emptyVisibleEngines.length, 5);
  assert.equal(large.emptyHiddenCount, 3);
});

test('buildQuickPaletteItems combines diagrams and nodes cleanly in multi-diagram mode', () => {
  const diagrams = [
    makeDiagram('flowchart', 'FC', '流程图', '权限范围解析'),
    makeDiagram('er', 'ER', 'ER 图', '订单数据模型'),
    makeDiagram('state', 'ST', '状态图', '订单状态流转')
  ];
  const nodes = [
    { id: 'order', title: '订单表', subtitle: 'order' },
    { id: 'role', title: '角色权限', subtitle: 'role' }
  ];

  const allMatches = buildQuickPaletteItems({
    diagrams,
    currentDiagramIdx: 1,
    nodes,
    scope: 'all',
    query: '订单'
  });
  assert.deepEqual(allMatches.map(i => `${i.kind}:${i.title}`), [
    'diagram:订单数据模型',
    'diagram:订单状态流转',
    'node:订单表'
  ]);
  assert.equal(allMatches[0].active, true);
  assert.equal(allMatches[1].active, false);

  const diagramsOnly = buildQuickPaletteItems({
    diagrams,
    currentDiagramIdx: 0,
    nodes,
    scope: 'diagrams',
    query: ''
  });
  assert.equal(diagramsOnly.length, 3);
  assert.ok(diagramsOnly.every(i => i.kind === 'diagram'));
});
