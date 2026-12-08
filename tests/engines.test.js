import test from 'node:test';
import assert from 'node:assert/strict';

// Register built-in engines
import '../src/engines/er.js';
import '../src/engines/state.js';
import '../src/engines/flowchart.js';

import {
  DIAGRAM_ENGINES,
  extractDiagramsFromText,
  canHandleClipboardText
} from '../src/core/registry.js';
import { parseMermaidER, computeErCardMetrics, computeErAutoLayout } from '../src/engines/er.js';
import { parseMermaidState, computeStateLayoutAndMetrics } from '../src/engines/state.js';

test('registry loads er, state and flowchart engines', () => {
  const types = DIAGRAM_ENGINES.map(e => e.type);
  assert.deepEqual(types, ['er', 'state', 'flowchart']);
});

test('parses order stateDiagram-v2 from Markdown document', () => {
  const md = `# P2 W1 D3 权限矩阵与订单状态图

## 2. 订单状态图

\`\`\`mermaid
stateDiagram-v2
    [*] --> CREATED: 下单，逐条扣减库存
    CREATED --> COMPLETED: 完成，记录完成时间
    CREATED --> CANCELLED: 取消，逐条等量回补
\`\`\`
`;
  const diagrams = extractDiagramsFromText(md, 'fallback');
  assert.equal(diagrams.length, 1);
  assert.equal(diagrams[0].type, 'state');
  assert.equal(diagrams[0].title, 'P2 W1 D3 权限矩阵与订单状态图');

  const model = parseMermaidState(diagrams[0].code);
  assert.equal(model.transitions.length, 3);
  assert.equal(model.transitions[0].label, '下单，逐条扣减库存');
  assert.equal(model.transitions[1].label, '完成，记录完成时间');
  assert.equal(model.transitions[2].label, '取消，逐条等量回补');

  const start = model.nodeMap.get('__start__');
  const created = model.nodeMap.get('CREATED');
  const completed = model.nodeMap.get('COMPLETED');
  const cancelled = model.nodeMap.get('CANCELLED');

  assert.equal(start.kind, 'start');
  assert.equal(created.isTerminal, false);
  assert.equal(completed.isTerminal, true);
  assert.equal(cancelled.isTerminal, true);

  // Verify layout assigns finite coordinates for both LR and TB
  for (const dir of ['LR', 'TB']) {
    const { metricsMap, positions } = computeStateLayoutAndMetrics(model, dir, {
      showStateDescriptions: true,
      showNotes: true,
      showEdgeLabels: true
    });
    assert.equal(positions.size, model.nodes.length);
    assert.equal(metricsMap.size, model.nodes.length);
    if (dir === 'LR') {
      assert.ok(positions.get('__start__').x < positions.get('CREATED').x);
      assert.ok(positions.get('CREATED').x < positions.get('COMPLETED').x);
    } else {
      assert.ok(positions.get('__start__').y < positions.get('CREATED').y);
      assert.ok(positions.get('CREATED').y < positions.get('COMPLETED').y);
    }
  }
});

test('parses complex composite stateDiagram with regions, choice, notes, self-loop and end', () => {
  const code = `stateDiagram-v2
    direction TB
    [*] --> Pending : 提交
    state "待审核 (Pending)" as Pending
    Pending : 等待认领
    note right of Pending : 仅总部可见
    state check <<choice>>
    Pending --> check
    check --> Active : 通过
    state "处理中" as Active {
        [*] --> Work : 开始
        Work --> Work : 更新进度
        Work --> [*]
        --
        [*] --> Audit : 并行审计
        Audit --> [*]
    }
    Active --> [*]
`;
  const model = parseMermaidState(code);
  assert.equal(model.nodeMap.get('Pending').displayTitle, '待审核');
  assert.equal(model.nodeMap.get('Pending').displaySub, 'Pending');
  assert.deepEqual(model.nodeMap.get('Pending').descriptions, ['等待认领']);
  assert.equal(model.nodeMap.get('check').kind, 'choice');
  assert.equal(model.nodeMap.get('Active').isComposite, true);
  assert.equal(model.notes.length, 1);
  assert.equal(model.nodeMap.get('__end__').kind, 'end');

  const { metricsMap, positions } = computeStateLayoutAndMetrics(model, 'TB', {
    showStateDescriptions: true,
    showNotes: true,
    showEdgeLabels: true
  });
  const activeMet = metricsMap.get('Active');
  assert.equal(activeMet.regionDividers.length, 1);
  // Child node positions must lie inside parent composite bounding box
  const activePos = positions.get('Active');
  const workPos = positions.get('Work');
  assert.ok(workPos.x >= activePos.x && workPos.x < activePos.x + activeMet.width);
  assert.ok(workPos.y >= activePos.y && workPos.y < activePos.y + activeMet.height);
});

test('extracts mixed erDiagram and stateDiagram-v2 blocks from one Markdown file', () => {
  const md = `# 综合设计文档

## ER 模型
\`\`\`mermaid
erDiagram
    order ||..|{ order_item : "包含明细"
    order["订单（order）"] {
        bigint id PK
        decimal(10,2) amount "总金额"
    }
    order_item["明细（order_item）"] {
        bigint id PK
        bigint order_id FK
    }
\`\`\`

## 状态流转
\`\`\`mermaid
stateDiagram-v2
    [*] --> CREATED
    CREATED --> DONE
\`\`\`
`;
  const diagrams = extractDiagramsFromText(md);
  assert.equal(diagrams.length, 2);
  assert.equal(diagrams[0].type, 'er');
  assert.equal(diagrams[1].type, 'state');

  const erModel = parseMermaidER(diagrams[0].code);
  assert.equal(erModel.entities.length, 2);
  assert.equal(erModel.relations.length, 1);
  const metrics = new Map(erModel.entities.map(e => [e.id, computeErCardMetrics(e, { showTypes: true, showComments: true })]));
  const positions = computeErAutoLayout(erModel, metrics, 'LR');
  assert.equal(positions.size, 2);
});

test('reports clear error for unsupported Mermaid diagram types and clipboard detection', () => {
  assert.equal(canHandleClipboardText('stateDiagram-v2\n[*] --> A'), true);
  assert.equal(canHandleClipboardText('erDiagram\nA ||--o{ B : x'), true);
  assert.equal(canHandleClipboardText('sequenceDiagram\nA->>B: hi'), false);

  assert.throws(
    () => extractDiagramsFromText('```mermaid\nsequenceDiagram\nAlice->>Bob: hi\n```'),
    /sequenceDiagram/
  );
});
