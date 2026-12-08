import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import '../src/engines/er.js';
import '../src/engines/state.js';
import {
  computeFlowchartMetrics,
  computeFlowchartLayout,
  computeFlowchartRoutes
} from '../src/engines/flowchart.js';
import { parseMermaidFlowchart } from '../src/core/flowchart-parser.js';
import { DIAGRAM_ENGINES, extractDiagramsFromText, canHandleClipboardText } from '../src/core/registry.js';

const flowEngine = DIAGRAM_ENGINES.find(engine => engine.type === 'flowchart');
const opts = { showEdgeLabels: true };
const palette = {
  bgCanvas: '#fff', inkPrimary: '#111', inkSecondary: '#333', inkMuted: '#666',
  accent: '#2563eb', cardBg: '#fff', cardHeaderBg: '#eee', cardBorder: '#999',
  cardDivider: '#ccc', cardShadow: '#000', cardSelected: '#2563eb',
  edgeStroke: '#555', edgeHighlight: '#2563eb', edgeLabelBg: '#fff',
  edgeLabelBd: '#ccc', edgeLabelFg: '#222', compositeBg: '#f5f5f5'
};

const permissionCode = `flowchart TD
    A[服务端登录身份 + 当前权限码] --> B[校验权限定义、类型及启用状态]
    B --> C{是否 SUPER_ADMIN}
    C -->|是| D[保留权限归属绕过和全范围]
    C -->|否| E[只选授予当前权限的未删除角色]
    E --> F[按角色 dataScope 与员工有效归属解析]
    F --> G[对同一操作取并集并去重]
    D --> H[总部门禁、目标保护与业务规则]
    G --> H
    H --> I[Service / Mapper 应用范围条件]`;

function layout(code, direction) {
  const model = parseMermaidFlowchart(code);
  const dir = direction || model.direction;
  const metrics = computeFlowchartMetrics(model, opts);
  const positions = computeFlowchartLayout(model, metrics, dir);
  return { model, metrics, positions, direction: dir };
}

function svg(result, more = {}) {
  return flowEngine.renderSvg({ ...result, opts, palette, forExport: true, ...more });
}

function sampleRoute(route) {
  const points = [];
  const segment = (a, b) => {
    const steps = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / 2));
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      points.push({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
    }
  };
  if (route.waypoints) {
    const vertices = [route.p1, ...route.waypoints, route.p2];
    for (let i = 1; i < vertices.length; i++) segment(vertices[i - 1], vertices[i]);
  } else {
    segment(route.p1, route.s1);
    const controlLength = Math.hypot(route.c1.x - route.s1.x, route.c1.y - route.s1.y) +
      Math.hypot(route.c2.x - route.c1.x, route.c2.y - route.c1.y) +
      Math.hypot(route.s2.x - route.c2.x, route.s2.y - route.c2.y);
    const steps = Math.max(30, Math.ceil(controlLength / 2));
    for (let i = 0; i <= steps; i++) {
      const t = i / steps, u = 1 - t;
      points.push({
        x: u ** 3 * route.s1.x + 3 * u ** 2 * t * route.c1.x + 3 * u * t ** 2 * route.c2.x + t ** 3 * route.s2.x,
        y: u ** 3 * route.s1.y + 3 * u ** 2 * t * route.c1.y + 3 * u * t ** 2 * route.c2.y + t ** 3 * route.s2.y
      });
    }
    segment(route.s2, route.p2);
  }
  return points;
}

function assertRouteAvoids(route, rectangles, context) {
  for (const point of sampleRoute(route)) {
    for (const rect of rectangles) {
      const inside = point.x > rect.x + 0.5 && point.x < rect.x + rect.width - 0.5 &&
        point.y > rect.y + 0.5 && point.y < rect.y + rect.height - 0.5;
      assert.equal(inside, false, `${context}: ${route.edge.from} → ${route.edge.to} crosses ${rect.id} at ${point.x.toFixed(1)},${point.y.toFixed(1)}`);
    }
  }
}

test('registers flowchart and graph aliases alongside ER and state diagrams', () => {
  assert.ok(flowEngine);
  assert.equal(canHandleClipboardText(permissionCode), true);
  assert.equal(canHandleClipboardText('graph LR; A --> B'), true);
  assert.equal(canHandleClipboardText('flowchart\nA --> B'), true);
  assert.equal(extractDiagramsFromText('graph\nA --> B')[0].type, 'flowchart');
  assert.equal(parseMermaidFlowchart('flowchart\nA --> B').direction, 'TB');
  const md = '# 混排\n```mermaid\nerDiagram\nA ||--o{ B : has\n```\n' +
    '```mermaid\nflowchart TD\nA --> B\n```\n' +
    '```mermaid\nstateDiagram-v2\n[*] --> Done\n```';
  assert.deepEqual(extractDiagramsFromText(md).map(item => item.type), ['er', 'flowchart', 'state']);
});

test('parses the exact permission flow without losing labels or merge edges', () => {
  const model = parseMermaidFlowchart(permissionCode);
  assert.equal(model.nodes.length, 9);
  assert.equal(model.edges.length, 9);
  assert.equal(model.direction, 'TB');
  assert.equal(model.nodeMap.get('C').shape, 'diamond');
  assert.equal(model.nodeMap.get('C').label, '是否 SUPER_ADMIN');
  assert.equal(model.nodeMap.get('I').label, 'Service / Mapper 应用范围条件');
  assert.deepEqual(model.edges.filter(edge => edge.from === 'C').map(edge => edge.label), ['是', '否']);
  assert.deepEqual(model.edges.filter(edge => edge.to === 'H').map(edge => edge.from), ['D', 'G']);
});

test('parses all classic node shapes and preserves explicit definitions on later references', () => {
  const code = String.raw`flowchart LR
    A[矩形]; B(圆角); C([终端]); D[[子程序]]; E[(数据库)]
    F((圆形)); G(((双圆))); H{判断}; I{{六边形}}; J>非对称]
    K[/输入输出/]; L[\反向\]; M[/梯形\]; N[\反梯形/]
    A --> H --> E
    A[新的标题] --> B`;
  const model = parseMermaidFlowchart(code);
  const expected = ['rect', 'rounded', 'stadium', 'subroutine', 'cylinder', 'circle',
    'double-circle', 'diamond', 'hexagon', 'asymmetric', 'parallelogram',
    'parallelogram-alt', 'trapezoid', 'trapezoid-alt'];
  assert.deepEqual(model.nodes.map(node => node.shape), expected);
  assert.equal(model.nodeMap.get('A').label, '新的标题');
  assert.equal(model.nodeMap.get('H').label, '判断');
});

test('trapezoids and asymmetric nodes retain the orientation represented by their syntax', () => {
  const result = layout(String.raw`flowchart LR; A[/梯形\]; B[\反向梯形/]; C>非对称]`);
  const markup = svg(result);
  function polygonFor(id) {
    const group = markup.split(`data-node-id="${id}"`)[1];
    const match = group.match(/<polygon points="([^"]+)"/);
    assert.ok(match, `${id} has a polygon outline`);
    return match[1].trim().split(/\s+/).map(point => point.split(',').map(Number));
  }
  function edgeWidth(points, y) {
    const xs = points.filter(point => point[1] === y).map(point => point[0]);
    return Math.max(...xs) - Math.min(...xs);
  }
  const a = polygonFor('A'), b = polygonFor('B'), c = polygonFor('C');
  assert.ok(edgeWidth(a, 0) < edgeWidth(a, result.metrics.get('A').height), '[/text\\] widens toward the bottom');
  assert.ok(edgeWidth(b, 0) > edgeWidth(b, result.metrics.get('B').height), '[\\text/] narrows toward the bottom');
  const cm = result.metrics.get('C');
  assert.ok(c.some(([x, y]) => x > 0 && x < cm.width / 2 && y === cm.height / 2), '>text] has a notch on its left');
  assert.equal(c.filter(([x]) => x === cm.width).length, 2, '>text] has a straight right edge');
});

test('supports chained connections and cartesian products for ampersand endpoints', () => {
  const model = parseMermaidFlowchart('flowchart LR; A & B --> C & D --> E');
  assert.equal(model.nodes.length, 5);
  assert.deepEqual(model.edges.map(edge => `${edge.from}:${edge.to}`).sort(),
    ['A:C', 'A:D', 'B:C', 'B:D', 'C:E', 'D:E']);
});

test('handles arrows, line types, long connections, inline and pipe labels', () => {
  const code = `flowchart LR
    A --> B
    B --- C
    C -. 虚线文字 .-> D
    D == 粗线文字 ==> E
    E <--> F
    F o--o G
    G x--x H
    H ~~~ I
    I ----> J
    J -->|是| K
    K -- 标签 --> L`;
  const edges = parseMermaidFlowchart(code).edges;
  assert.equal(edges.length, 11);
  assert.equal(edges[0].endArrow, 'arrow');
  assert.equal(edges[1].endArrow, 'none');
  assert.equal(edges[2].lineStyle, 'dotted');
  assert.equal(edges[2].label, '虚线文字');
  assert.equal(edges[3].lineStyle, 'thick');
  assert.equal(edges[3].label, '粗线文字');
  assert.deepEqual([edges[4].startArrow, edges[4].endArrow], ['arrow', 'arrow']);
  assert.deepEqual([edges[5].startArrow, edges[5].endArrow], ['circle', 'circle']);
  assert.deepEqual([edges[6].startArrow, edges[6].endArrow], ['cross', 'cross']);
  assert.equal(edges[7].lineStyle, 'invisible');
  assert.ok(edges[8].minLength > edges[0].minLength);
  assert.equal(edges[9].label, '是');
  assert.equal(edges[10].label, '标签');
});

test('respects separators inside quoted labels, Chinese ids, comments and line breaks', () => {
  const model = parseMermaidFlowchart(`flowchart TD
    %% 这条注释不能成为节点
    入口["文字; | [方括号] (括号) %% 正文"] --> B["第一行<br/>第二行"]
    B --> C["真实
换行"]
    C --> D["#quot;引号#quot; #35; &amp; &#60;"]`);
  assert.equal(model.nodes.length, 4);
  assert.equal(model.nodeMap.get('入口').label, '文字; | [方括号] (括号) %% 正文');
  assert.equal(model.nodeMap.get('B').label, '第一行\n第二行');
  assert.equal(model.nodeMap.get('C').label, '真实\n换行');
  assert.equal(model.nodeMap.get('D').label, '"引号" # & <');
});

test('nested subgraphs retain membership, titles and local direction', () => {
  const code = `flowchart TB
    subgraph outer[外层]
      direction LR
      A[入口]
      subgraph inner[内层]
        direction BT
        B --> C
      end
      A --> B
    end
    outer --> Z[外部]
    C --> Z`;
  const result = layout(code);
  const { model, metrics, positions } = result;
  assert.equal(model.nodeMap.get('outer').isGroup, true);
  assert.equal(model.nodeMap.get('outer').label, '外层');
  assert.equal(model.nodeMap.get('inner').parentId, 'outer');
  assert.equal(model.nodeMap.get('B').parentId, 'inner');
  assert.equal(model.nodeMap.get('outer').direction, 'LR');
  assert.equal(model.nodeMap.get('inner').direction, 'BT');
  assert.equal(model.nodeMap.get('Z').parentId, null);
  for (const child of model.nodes.filter(node => node.parentId)) {
    const cp = positions.get(child.id), cm = metrics.get(child.id);
    const pp = positions.get(child.parentId), pm = metrics.get(child.parentId);
    assert.ok(cp.x >= pp.x && cp.y >= pp.y, `${child.id} begins within its parent`);
    assert.ok(cp.x + cm.width <= pp.x + pm.width + 1, `${child.id} fits parent width`);
    assert.ok(cp.y + cm.height <= pp.y + pm.height + 1, `${child.id} fits parent height`);
  }
  assert.ok(positions.get('B').y > positions.get('C').y);
  const routes = computeFlowchartRoutes(model, positions, metrics, 'TB');
  assert.equal(routes.length, model.edges.filter(edge => edge.lineStyle !== 'invisible').length);
});

test('combines classes, direct styles, default and indexed link styles and edge ids', () => {
  const model = parseMermaidFlowchart(`flowchart LR
    A[开始]:::hot request@--> B[完成]
    classDef default fill:#fff,color:#111
    classDef hot fill:#fee,stroke:#f00
    classDef edgeClass stroke:#00f,stroke-width:3px
    class B hot
    class request edgeClass
    style A fill:#efe,stroke-width:2px
    linkStyle default opacity:0.8
    linkStyle 0 stroke-dasharray:5\\,3`);
  assert.equal(model.nodeMap.get('A').style.fill, '#efe');
  assert.equal(model.nodeMap.get('B').style.fill, '#fee');
  assert.equal(model.nodeMap.get('A').style.color, '#111');
  assert.equal(model.nodeMap.get('A').style['stroke-width'], '2px');
  assert.equal(model.edges[0].id, 'request');
  assert.equal(model.edges[0].style.stroke, '#00f');
  assert.equal(model.edges[0].style.opacity, '0.8');
  assert.ok(model.edges[0].style['stroke-dasharray']);
});

test('supports modern shape metadata, aliases and explicit labels', () => {
  const model = parseMermaidFlowchart(`flowchart LR
    A@{ shape: process, label: "处理" }
    B@{ shape: doc, label: "单据" }
    C@{ shape: cyl, label: "记录" }
    D@{ shape: cloud, label: "云" }
    A --> B --> C --> D`);
  assert.deepEqual(model.nodes.map(node => node.shape), ['rect', 'document', 'cylinder', 'cloud']);
  assert.equal(model.nodeMap.get('A').label, '处理');
  assert.equal(model.nodeMap.get('B').label, '单据');
});

test('renders the extended built-in shape families with usable geometry', () => {
  const aliases = ['notch-rect', 'hourglass', 'bolt', 'brace', 'brace-r', 'braces',
    'lean-r', 'lean-l', 'cyl', 'diam', 'delay', 'h-cyl', 'lin-cyl', 'curv-trap',
    'div-rect', 'doc', 'rounded', 'tri', 'fork', 'win-pane', 'f-circ', 'lin-doc',
    'lin-rect', 'notch-pent', 'flip-tri', 'sl-rect', 'trap-t', 'docs', 'st-rect',
    'odd', 'flag', 'hex', 'trap-b', 'rect', 'circle', 'sm-circ', 'dbl-circ',
    'fr-circ', 'bow-rect', 'fr-rect', 'cross-circ', 'tag-doc', 'tag-rect', 'text',
    'cloud', 'bang', 'browser', 'bucket', 'console', 'datastore', 'folder', 'person'];
  const code = 'flowchart LR\n' + aliases.map((shape, i) =>
    `n${i}@{ shape: ${shape}, label: "节点 ${i}" }`).join('\n');
  const result = layout(code);
  const markup = svg(result);
  assert.equal(result.model.nodes.length, aliases.length);
  assert.equal(result.positions.size, aliases.length);
  assert.equal((markup.match(/data-node-id=/g) || []).length, aliases.length);
  assert.doesNotMatch(markup, /NaN|Infinity|undefined/);
  for (const metric of result.metrics.values()) {
    assert.ok(metric.width >= metric.textWidth, `${metric.shape}: label fits width`);
    assert.ok(metric.height >= metric.textHeight, `${metric.shape}: label fits height`);
  }
});

test('reports unsupported configuration and behavior while keeping the static graph', () => {
  const model = parseMermaidFlowchart(`---
config:
  theme: dark
---
%%{init: {"flowchart": {"curve": "linear"}}}%%
flowchart LR
    A e1@--> B
    e1@{ animate: true }
    click A callback "节点提示"`);
  assert.equal(model.nodes.length, 2);
  assert.equal(model.edges.length, 1);
  assert.equal(model.nodeMap.get('A').tooltip, '节点提示');
  assert.ok(model.warnings.length >= 3);
  assert.ok(model.warnings.every(warning => /第\s*\d+\s*行/.test(warning)));
  assert.throws(() => parseMermaidFlowchart('flowchart LR\nA@{shape: nonexistent-shape}'), /第\s*2\s*行/);
});

test('metadata names used as node ids do not discard steps or connections', () => {
  const model = parseMermaidFlowchart('flowchart LR\nstart --> title[填写标题]\ntitle --> done[提交]');
  assert.deepEqual(model.nodes.map(node => node.id), ['start', 'title', 'done']);
  assert.equal(model.edges.length, 2);
  assert.deepEqual(model.warnings, []);
  const names = ['accTitle', 'accDescr', 'style', 'class', 'classDef', 'click', 'direction', 'subgraph', 'graph', 'flowchart'];
  for (const id of [...names, ...names.map(name => `${name}.node`)]) {
    const named = parseMermaidFlowchart(`flowchart LR\n${id}[普通步骤] --> B`);
    assert.equal(named.nodeMap.get(id).label, '普通步骤', id);
    assert.equal(named.edges.length, 1, id);
    assert.deepEqual(named.warnings, [], id);
  }
  const decision = parseMermaidFlowchart('flowchart LR\naccDescr{判断} --> B');
  assert.equal(decision.nodeMap.get('accDescr').shape, 'diamond');
});

test('actual accessibility metadata produces notices without changing the graph', () => {
  const model = parseMermaidFlowchart(`flowchart LR
    accTitle: 审批流程
    accDescr: 说明文本
    accDescr {
      多行说明
    }
    A --> B`);
  assert.equal(model.nodes.length, 2);
  assert.equal(model.edges.length, 1);
  assert.equal(model.warnings.length, 3);
});

test('default node classes do not leak onto an edge with the same generated id', () => {
  const model = parseMermaidFlowchart(`flowchart LR
    flow-edge-0[节点] --> B
    classDef default fill:#f00,stroke:#0f0`);
  assert.equal(model.edges[0].id, 'flow-edge-0');
  assert.equal(model.nodeMap.get('flow-edge-0').style.fill, '#f00');
  assert.equal(model.edges[0].style.fill, undefined);
  assert.equal(model.edges[0].style.stroke, undefined);
});

test('raw Mermaid import preserves leading configuration so compatibility notices remain visible', () => {
  const source = `---
config:
  theme: dark
---
%%{init: {"flowchart": {"curve": "linear"}}}%%
flowchart LR
    A --> B`;
  const [diagram] = extractDiagramsFromText(source);
  const direct = parseMermaidFlowchart(source);
  const imported = diagram.engine.parse(diagram.code);
  assert.deepEqual(imported.warnings, direct.warnings);
  assert.equal(imported.warnings.length, 2);
  assert.equal(imported.edges.length, 1);
});

test('long hourglass labels fit inside the narrow middle of the visible shape', () => {
  const result = layout('flowchart TD\nA@{shape:hourglass,label:"总部权限与业务规则统一校验"}');
  const metric = result.metrics.get('A');
  const polygon = svg(result).match(/<polygon points="([^"]+)"/)[1]
    .split(/\s+/).map(point => point.split(',').map(Number));
  const atMiddle = polygon.filter(([, y]) => y === metric.height / 2).map(([x]) => x);
  const left = Math.min(...atMiddle), right = Math.max(...atMiddle);
  const textLeft = metric.width / 2 - metric.textWidth / 2;
  const textRight = metric.width / 2 + metric.textWidth / 2;
  assert.ok(textLeft >= left + 6, 'text starts inside the left waist edge');
  assert.ok(textRight <= right - 6, 'text ends inside the right waist edge');
});

for (const [direction, axis, sign] of [['LR', 'x', 1], ['RL', 'x', -1], ['TB', 'y', 1], ['BT', 'y', -1]]) {
  test(`preserves ${direction} source direction with finite separated node geometry`, () => {
    const { model, positions, metrics } = layout(`graph ${direction}; A[开始] --> B{校验} --> C[完成]`);
    assert.equal(model.direction, direction);
    assert.equal(positions.size, 3);
    for (const id of ['A', 'B', 'C']) {
      const pos = positions.get(id), metric = metrics.get(id);
      assert.ok(Number.isFinite(pos.x) && Number.isFinite(pos.y));
      assert.ok(metric.width > 0 && metric.height > 0);
    }
    assert.ok(sign * (positions.get('B')[axis] - positions.get('A')[axis]) > 0);
    assert.ok(sign * (positions.get('C')[axis] - positions.get('B')[axis]) > 0);
    assert.equal(flowEngine.detectDirection(`flowchart ${direction}\nA --> B`), direction);
  });
}

test('connects diamond arrows to the visible polygon instead of its bounding rectangle', () => {
  const { model, metrics, positions } = layout('flowchart TB; A --> D{是否通过}; D -->|是| B; D -->|否| C');
  const routes = computeFlowchartRoutes(model, positions, metrics, 'TB');
  const p = positions.get('D'), m = metrics.get('D');
  for (const route of routes) {
    const endpoint = route.edge.from === 'D' ? route.p1 : route.edge.to === 'D' ? route.p2 : null;
    if (!endpoint) continue;
    const distance = Math.abs((endpoint.x - p.x - m.width / 2) / (m.width / 2)) +
      Math.abs((endpoint.y - p.y - m.height / 2) / (m.height / 2));
    assert.ok(Math.abs(distance - 1) < 0.08, `diamond endpoint lies on shape boundary: ${distance}`);
  }
});

test('permission-flow routes avoid all intermediate nodes in every layout direction', () => {
  for (const direction of ['LR', 'RL', 'TB', 'BT']) {
    const result = layout(permissionCode, direction);
    const { model, metrics, positions } = result;
    const routes = computeFlowchartRoutes(model, positions, metrics, direction);
    assert.equal(routes.length, model.edges.length);
    const bounds = flowEngine.computeBounds(model, positions, metrics, direction, opts);
    for (const route of routes) {
      const obstacles = model.nodes.filter(node => !node.isGroup && node.id !== route.edge.from && node.id !== route.edge.to)
        .map(node => ({ id: node.id, ...positions.get(node.id), width: metrics.get(node.id).width, height: metrics.get(node.id).height }));
      assertRouteAvoids(route, obstacles, direction);
      for (const point of route.waypoints || []) {
        assert.ok(point.x >= bounds.minX && point.x <= bounds.maxX, `${direction}: detour x is exported`);
        assert.ok(point.y >= bounds.minY && point.y <= bounds.maxY, `${direction}: detour y is exported`);
      }
    }
  }
});

test('reroutes around a dragged node immediately in front of the source port', () => {
  const result = layout('flowchart LR\nA --> B\nC[中间障碍]');
  const { model, positions, metrics } = result;
  positions.set('A', { x: 0, y: 60 });
  positions.set('B', { x: 500, y: 60 });
  positions.set('C', { x: metrics.get('A').width + 8, y: 60 });
  const [route] = computeFlowchartRoutes(model, positions, metrics, 'LR');
  assertRouteAvoids(route, [{ id: 'C', ...positions.get('C'), width: metrics.get('C').width, height: metrics.get('C').height }], 'dragged obstacle');
});

test('connections between nested subgraphs avoid their title text', () => {
  const result = layout(`flowchart TB
    subgraph gateway[接入层]
      direction LR
      Request[请求] --> Auth{已登录}
    end
    subgraph service[业务层]
      direction LR
      subgraph scope[权限范围]
        direction TB
        Role[有效角色] --> Union[范围合并]
      end
      Union --> Query[业务查询]
    end
    Auth -->|是| Role
    Auth -->|否| Login[重新登录]
    Query --> DB[(数据库)]`);
  const { model, positions, metrics } = result;
  const titleRects = model.nodes.filter(node => node.isGroup).map(node => {
    const p = positions.get(node.id), m = metrics.get(node.id);
    return { id: `${node.id} title`, x: p.x + (m.width - m.textWidth) / 2 - 12,
      y: p.y + 8, width: m.textWidth + 24, height: m.headerHeight - 13 };
  });
  for (const route of computeFlowchartRoutes(model, positions, metrics, result.direction)) {
    assertRouteAvoids(route, titleRects, 'subgraph titles');
  }
});

test('keeps cycles, repeated self loops and parallel edges distinct and inside export bounds', () => {
  const result = layout('flowchart LR; A -->|第一条| B; A -->|第二条| B; B --> A; A -->|重试| A; A -->|刷新| A');
  const routes = computeFlowchartRoutes(result.model, result.positions, result.metrics, result.direction);
  assert.equal(routes.length, 5);
  assert.equal(new Set(routes.map(route => route.d)).size, 5);
  const bounds = flowEngine.computeBounds(result.model, result.positions, result.metrics, result.direction, opts);
  for (const route of routes) {
    for (const point of [route.p1, route.p2, route.s1, route.s2, route.c1, route.c2, route.labelPos].filter(Boolean)) {
      assert.ok(Number.isFinite(point.x) && Number.isFinite(point.y));
      assert.ok(point.x >= bounds.minX && point.x <= bounds.maxX);
      assert.ok(point.y >= bounds.minY && point.y <= bounds.maxY);
    }
  }
  assert.doesNotMatch(svg(result), /NaN|Infinity|undefined/);
});

test('dragging a subgraph shifts all descendants by the same displacement', () => {
  const result = layout('flowchart LR\nsubgraph G[组]\nA --> B\nend\nB --> C');
  const before = new Map([...result.positions].map(([id, pos]) => [id, { ...pos }]));
  const previous = before.get('G');
  const next = { x: previous.x + 37, y: previous.y - 19 };
  result.positions.set('G', next);
  flowEngine.onNodeDrag(result.model, 'G', next, previous, result.positions);
  for (const id of ['A', 'B']) {
    assert.equal(result.positions.get(id).x, before.get(id).x + 37);
    assert.equal(result.positions.get(id).y, before.get(id).y - 19);
  }
  assert.deepEqual(result.positions.get('C'), before.get('C'));
});

test('malformed input fails with useful line numbers instead of silently dropping data', () => {
  for (const code of [
    'flowchart TD\nA[未闭合',
    'flowchart TD\nA -->',
    'flowchart TD\nsubgraph G\nA --> B',
    'flowchart TD\nend',
    'flowchart TD\nA ==> B\nthis is not valid'
  ]) {
    assert.throws(() => parseMermaidFlowchart(code), /第\s*\d+\s*行/);
  }
});

test('HTML labels and unsafe style values cannot introduce SVG scripts or external requests', () => {
  const result = layout(`flowchart LR
    A["<script>alert(1)</script>"] --> B["<img src=x onerror=alert(1)>"]
    style A fill:url(https://example.invalid/image.svg)
    click B "javascript:alert(1)" "提示"`);
  const markup = svg(result);
  assert.doesNotMatch(markup, /<script\b|<img\b|<foreignObject\b|<[^>]*\b(?:onerror|onclick)\s*=|<[^>]*(?:href|src)\s*=\s*["'](?:javascript:|https?:)/i);
  assert.doesNotMatch(markup, /url\(https?:/i);
  assert.ok(result.model.warnings.length > 0);
});

test('every documented example parses and renders with finite geometry', () => {
  const document = readFileSync(new URL('../docs/flowchart-examples.md', import.meta.url), 'utf8');
  const examples = extractDiagramsFromText(document);
  assert.ok(examples.length >= 10);
  for (const example of examples.filter(item => item.type === 'flowchart')) {
    const result = layout(example.code);
    const markup = svg(result);
    assert.doesNotMatch(markup, /NaN|Infinity|undefined/, example.title);
    assert.equal(result.positions.size, result.model.nodes.length, example.title);
    const bounds = flowEngine.computeBounds(result.model, result.positions, result.metrics, result.direction, opts);
    assert.ok(Number.isFinite(bounds.width) && bounds.width > 0, example.title);
    assert.ok(Number.isFinite(bounds.height) && bounds.height > 0, example.title);
    for (const node of result.model.nodes) {
      assert.ok(result.metrics.has(node.id), `${example.title}: ${node.id}`);
    }
  }
});
