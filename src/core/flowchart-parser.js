/* Local, dependency-free parser for Mermaid flowchart/graph syntax.
 * Text is data: HTML, callbacks, remote assets and arbitrary CSS never execute.
 */
const flowchartShapeAliases = new Map();
for (const [shape, aliases] of Object.entries({
  rect: ['rect', 'rectangle', 'process', 'proc'],
  rounded: ['rounded', 'round', 'event'],
  stadium: ['stadium', 'pill', 'terminal'],
  subroutine: ['subroutine', 'subproc', 'subprocess', 'fr-rect', 'framed-rectangle'],
  cylinder: ['cylinder', 'cyl', 'database', 'db'],
  circle: ['circle', 'circ'],
  'double-circle': ['double-circle', 'dbl-circ', 'double-circ'],
  diamond: ['diamond', 'diam', 'decision', 'question'],
  hexagon: ['hexagon', 'hex', 'prepare', 'preparation'],
  parallelogram: ['parallelogram', 'lean-r', 'lean-right', 'in-out'],
  'parallelogram-alt': ['parallelogram-alt', 'lean-l', 'lean-left', 'out-in'],
  trapezoid: ['trapezoid', 'trap-b', 'priority', 'trapezoid-bottom'],
  'trapezoid-alt': ['trapezoid-alt', 'trap-t', 'manual', 'manual-operation', 'inv-trapezoid', 'trapezoid-top'],
  asymmetric: ['asymmetric', 'odd'],
  document: ['document', 'doc'],
  documents: ['documents', 'docs', 'st-doc', 'stacked-document'],
  delay: ['delay', 'half-rounded-rectangle'],
  'stored-data': ['stored-data', 'bow-rect', 'bow-tie-rectangle'],
  'manual-input': ['manual-input', 'sl-rect', 'sloped-rectangle', 'sloped-rect'],
  display: ['display', 'curv-trap', 'curved-trapezoid'],
  text: ['text'], cloud: ['cloud'], triangle: ['triangle', 'tri', 'extract'],
  'internal-storage': ['internal-storage', 'win-pane', 'window-pane'],
  'notched-rect': ['notched-rect', 'notch-rect', 'notched-rectangle', 'card'],
  'lined-document': ['lined-document', 'lin-doc'],
  'lined-cylinder': ['lined-cylinder', 'lin-cyl', 'disk'],
  fork: ['fork', 'fork-join'], join: ['join'],
  'framed-circle': ['framed-circle', 'fr-circ', 'stop'],
  'crossed-circle': ['crossed-circle', 'cross-circ', 'summary'],
  'small-circle': ['small-circle', 'sm-circ', 'start'],
  'filled-circle': ['filled-circle', 'f-circ', 'junction'],
  'notched-pentagon': ['notched-pentagon', 'notch-pent', 'loop-limit'],
  hourglass: ['hourglass', 'collate'],
  'divided-rect': ['divided-rect', 'div-rect', 'divided-rectangle', 'div-proc', 'divided-process'],
  'tagged-rect': ['tagged-rect', 'tag-rect', 'tagged-rectangle', 'tag-proc', 'tagged-process'],
  'tagged-document': ['tagged-document', 'tag-doc'],
  flag: ['flag', 'paper-tape'],
  'lined-rect': ['lined-rect', 'lin-rect', 'lined-rectangle', 'shaded-process', 'lin-proc', 'lined-process'],
  'stacked-rect': ['stacked-rect', 'st-rect', 'stacked-rectangle', 'processes', 'procs'],
  'horizontal-cylinder': ['horizontal-cylinder', 'h-cyl', 'das', 'direct-access-storage'],
  'flipped-triangle': ['flipped-triangle', 'flip-tri', 'manual-file'],
  bang: ['bang'], browser: ['browser'], bucket: ['bucket'],
  bolt: ['bolt', 'com-link', 'lightning-bolt'],
  brace: ['brace', 'brace-l', 'comment'], 'brace-r': ['brace-r'], braces: ['braces'],
  console: ['console'], datastore: ['datastore', 'data-store'],
  folder: ['folder', 'directory'], person: ['person'],
})) {
  for (const alias of aliases) if (!flowchartShapeAliases.has(alias)) flowchartShapeAliases.set(alias, shape);
}

export function parseMermaidFlowchart(source) {
  const nodes = [], nodeMap = new Map(), edges = [], warnings = [];
  const classDefs = new Map(), classAssignments = [], styleAssignments = [], edgeAnnotations = [];
  const groupStack = [];
  let direction = 'TB', headerSeen = false, autoGroup = 0, generatedEdge = 0;
  const warn = (line, message) => {
    const messageWithLine = `第 ${line} 行：${message}`;
    if (!warnings.includes(messageWithLine)) warnings.push(messageWithLine);
  };
  const fail = (line, message) => { throw new Error(`流程图第 ${line} 行：${message}`); };
  const normalizeDirection = value => value.toUpperCase() === 'TD' ? 'TB' : value.toUpperCase();
  let input = String(source).replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  input = input.replace(/^(\s*---[^\n]*\n)[\s\S]*?^---\s*$/m, (block, opening, offset) => {
    if (input.slice(0, offset).trim()) return block;
    warn(1, 'YAML 配置未应用，使用本工具的主题和布局设置。');
    return block.replace(/[^\n]/g, ' ');
  });
  function splitStatements(text) {
    const output = [];
    let buffer = '', line = 1, firstLine = 1, quote = null, depth = 0, pipe = false;
    const push = () => {
      if (buffer.trim()) output.push({ text: buffer.trim(), line: firstLine });
      buffer = ''; firstLine = line;
    };
    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      if (!buffer.trim() && !/\s/.test(ch)) firstLine = line;
      if (quote) {
        buffer += ch;
        if (ch === '\\' && text[i + 1] === quote) { buffer += text[++i]; continue; }
        if (ch === quote) quote = null;
      } else if (ch === '"' || ch === '`' || (ch === "'" && /[{:,[=]\s*$/.test(buffer))) {
        quote = ch; buffer += ch;
      } else if (!depth && !pipe && ch === '%' && text[i + 1] === '%') {
        if (text[i + 2] === '{') {
          const end = text.indexOf('}%%', i + 3);
          if (end < 0) fail(line, '初始化指令 %%{ ... }%% 未闭合。');
          warn(line, 'Mermaid 初始化配置未应用，使用本工具的主题和布局设置。');
          line += (text.slice(i, end + 3).match(/\n/g) || []).length;
          i = end + 2;
          continue;
        }
        while (i < text.length && text[i] !== '\n') i++;
        i--; // The newline still terminates the current statement.
      } else if (!depth && ch === '|') {
        pipe = !pipe; buffer += ch;
      } else if ('[({'.includes(ch)) {
        depth++; buffer += ch;
      } else if ('])}'.includes(ch)) {
        depth = Math.max(0, depth - 1); buffer += ch;
      } else if (!depth && !pipe && (ch === ';' || ch === '\n') && text[i - 1] !== '\\') {
        push();
      } else buffer += ch;
      if (ch === '\n') line++;
    }
    if (quote) fail(firstLine, '文本引号未闭合。');
    if (depth) fail(firstLine, '节点形状或属性括号未闭合。');
    if (pipe) fail(firstLine, '连线标签的 | 未闭合。');
    push();
    return output;
  }

  function splitList(text, delimiter = ',') {
    const output = [];
    let quote = null, depth = 0, start = 0;
    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      if (c === '\\') { i++; continue; }
      if (quote) { if (c === quote) quote = null; continue; }
      if (c === '"' || c === "'" || c === '`') { quote = c; continue; }
      if ('[({'.includes(c)) depth++;
      if ('])}'.includes(c)) depth--;
      if (!depth && c === delimiter) { output.push(text.slice(start, i)); start = i + 1; }
    }
    output.push(text.slice(start));
    return output;
  }

  function unquote(value) {
    const trimmed = value.trim();
    if (trimmed.length >= 2 && ['"', "'", '`'].includes(trimmed[0]) && trimmed.at(-1) === trimmed[0]) {
      return trimmed.slice(1, -1).replace(/\\(["'`])/g, '$1');
    }
    return trimmed;
  }

  function labelText(raw, line) {
    let text = unquote(raw);
    if (text.startsWith('`') && text.endsWith('`')) {
      text = text.slice(1, -1);
      if (/[*_]/.test(text)) warn(line, 'Markdown 标签保留文本及换行，粗体和斜体格式显示为普通文本。');
      text = text.replace(/\*\*([^*]+)\*\*/g, '$1').replace(/__([^_]+)__/g, '$1').replace(/\*([^*\n]+)\*/g, '$1');
    }
    text = text.replace(/<br\s*\/?\s*>/gi, '\n').replace(/\\n/g, '\n');
    // Decode Mermaid numeric/name entities and standard HTML character entities.
    const entityNames = { quot: '"', apos: "'", amp: '&', lt: '<', gt: '>', nbsp: ' ', copy: '©', reg: '®', trade: '™', ndash: '–', mdash: '—' };
    text = text.replace(/(?:&?#(x[\da-f]+|\d+)|[&#]([a-z]+));/gi, (match, numeric, name) => {
      if (name) return entityNames[name.toLowerCase()] ?? match;
      const code = /^x/i.test(numeric) ? parseInt(numeric.slice(1), 16) : Number(numeric);
      return code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff) ? String.fromCodePoint(code) : '�';
    });
    if (/<\/?[a-z][^>]*>/i.test(text)) warn(line, 'HTML 标签作为普通文本显示，仅 <br> 转换为换行。');
    if (/\bfa[bsrldk]?:fa-[\w-]+/.test(text)) warn(line, 'Font Awesome 图标未载入，图标代码作为普通文本显示。');
    return text;
  }

  function safeStyle(text, line) {
    const result = {};
    for (const part of splitList(text)) {
      if (!part.trim()) continue;
      const colon = part.indexOf(':');
      if (colon < 0) { warn(line, `未应用样式“${part.trim()}”，应为 属性:值。`); continue; }
      const key = part.slice(0, colon).trim().toLowerCase();
      const value = part.slice(colon + 1).trim().replace(/\\,/g, ',');
      let allowed = false;
      if (['fill', 'stroke', 'color'].includes(key)) {
        allowed = /^(?:#[\da-f]{3,8}|[a-z]+|(?:rgb|hsl)a?\([\d\s.,%+-]+\))$/i.test(value);
      } else if (['stroke-width', 'font-size'].includes(key)) {
        allowed = /^\d+(?:\.\d+)?(?:px|pt)?$/.test(value) && parseFloat(value) <= (key === 'font-size' ? 48 : 12);
      } else if (['opacity', 'fill-opacity', 'stroke-opacity'].includes(key)) {
        allowed = /^(?:0(?:\.\d+)?|1(?:\.0+)?)$/.test(value);
      } else if (key === 'stroke-dasharray') allowed = /^(?:none|[\d.,\s]+)$/.test(value);
      else if (key === 'font-weight') allowed = /^(?:normal|bold|[1-9]00)$/.test(value);
      else if (key === 'font-style') allowed = /^(?:normal|italic|oblique)$/.test(value);
      if (allowed) result[key] = /pt$/.test(value) ? String(Math.min(key === 'font-size' ? 48 : 12, parseFloat(value) * 4 / 3)) + 'px' : value;
      else warn(line, `未应用样式 ${key}，该属性或值不在支持范围内。`);
    }
    return result;
  }

  function parseProperties(raw, line) {
    const props = {};
    for (const part of splitList(raw)) {
      const colon = part.indexOf(':');
      if (colon < 0) { if (part.trim()) fail(line, `属性“${part.trim()}”缺少冒号。`); continue; }
      const key = unquote(part.slice(0, colon));
      props[key] = unquote(part.slice(colon + 1));
    }
    return props;
  }

  function ensureNode(id, line, assignParent = true) {
    if (!nodeMap.has(id)) {
      const node = { id, label: id, shape: 'rect', parentId: null, children: [], isGroup: false, classes: [], style: {}, line };
      nodeMap.set(id, node); nodes.push(node);
    }
    const node = nodeMap.get(id);
    const parentId = groupStack.at(-1) || null;
    if (assignParent && parentId && node.parentId === null && id !== parentId) {
      let ancestor = parentId;
      while (ancestor) {
        if (ancestor === id) fail(line, '子图不能包含自身或祖先子图。');
        ancestor = nodeMap.get(ancestor)?.parentId;
      }
      node.parentId = parentId;
    }
    return node;
  }

  const shapeDelimiters = [
    ['(((', ')))', 'double-circle'], ['([', '])', 'stadium'], ['[[', ']]', 'subroutine'],
    ['[(', ')]', 'cylinder'], ['((', '))', 'circle'], ['{{', '}}', 'hexagon'],
    ['[/', '/]', 'parallelogram'], ['[\\', '\\]', 'parallelogram-alt'],
    ['[/', '\\]', 'trapezoid'], ['[\\', '/]', 'trapezoid-alt'],
    ['[', ']', 'rect'], ['(', ')', 'rounded'], ['{', '}', 'diamond'], ['>', ']', 'asymmetric']
  ];

  function consumeDelimited(text, start, opener, closer, line) {
    let quote = null, nesting = 0;
    for (let i = start + opener.length; i < text.length; i++) {
      const ch = text[i];
      if (quote) {
        if (ch === '\\' && text[i + 1] === quote) { i++; continue; }
        if (ch === quote) quote = null;
        continue;
      }
      if (ch === '"' || ch === '`' || (ch === "'" && /[{:,[=]\s*$/.test(text.slice(start, i)))) { quote = ch; continue; }
      if (!nesting && text.startsWith(closer, i)) return { raw: text.slice(start + opener.length, i), end: i + closer.length };
      // Different legacy shapes share an opening token. Do not scan past a
      // mismatching closing bracket into a later node on the same statement.
      if (opener !== '@{' && closer.endsWith(']') && ch === ']') return null;
      if (opener === '@{' && ch === '{') nesting++;
      if (opener === '@{' && ch === '}') nesting--;
    }
    return null;
  }

  function readId(text, start, line) {
    let end = start;
    while (end < text.length) {
      const ch = text[end];
      if (/\s/.test(ch) || '[](){}<>|&@:;=,'.includes(ch)) break;
      if (ch === '-' && /[-.]/.test(text[end + 1] || '')) break;
      if (ch === '~') break;
      end++;
    }
    if (end === start) fail(line, `此处需要节点 ID：“${text.slice(start, start + 28)}”。`);
    return { id: text.slice(start, end), end };
  }

  function readNode(text, start, line) {
    while (/\s/.test(text[start] || '') && start < text.length) start++;
    const parsed = readId(text, start, line);
    let index = parsed.end;
    const node = ensureNode(parsed.id, line);
    while (/\s/.test(text[index] || '') && index < text.length) index++;
    if (text.startsWith('@{', index)) {
      const block = consumeDelimited(text, index, '@{', '}', line);
      if (!block) fail(line, '节点属性 @{ ... } 未闭合。');
      const props = parseProperties(block.raw, line);
      if (props.shape) {
        const shape = flowchartShapeAliases.get(props.shape.toLowerCase());
        if (!shape) fail(line, `暂不支持节点形状“${props.shape}”。`);
        node.shape = shape;
      }
      if ('label' in props) node.label = labelText(props.label, line);
      for (const key of Object.keys(props)) {
        if (['shape', 'label'].includes(key)) continue;
        warn(line, ['icon', 'img'].includes(key)
          ? `节点属性 ${key} 未应用，不载入外部图标或图片。`
          : `节点属性 ${key} 未应用，使用本工具的静态节点显示。`);
      }
      index = block.end;
    } else {
      let parsedShape = false;
      for (const [opener, closer, shape] of shapeDelimiters) {
        if (!text.startsWith(opener, index)) continue;
        const block = consumeDelimited(text, index, opener, closer, line);
        if (!block) continue;
        node.shape = shape; node.label = labelText(block.raw, line); index = block.end;
        parsedShape = true; break;
      }
      if (!parsedShape && '[({>'.includes(text[index] || '\0')) fail(line, '节点形状括号不匹配。');
    }
    while (/\s/.test(text[index] || '') && index < text.length) index++;
    if (text.startsWith(':::', index)) {
      const classes = text.slice(index + 3).match(/^[\p{L}\p{N}_-]+(?:,[\p{L}\p{N}_-]+)*/u);
      if (!classes) fail(line, '::: 后缺少样式类名称。');
      for (const name of classes[0].split(',')) if (!node.classes.includes(name)) node.classes.push(name);
      index += 3 + classes[0].length;
    }
    return { node, end: index };
  }

  function readNodeList(text, start, line) {
    const ids = [];
    let index = start;
    do {
      const parsed = readNode(text, index, line);
      ids.push(parsed.node.id); index = parsed.end;
      while (/\s/.test(text[index] || '') && index < text.length) index++;
      if (text[index] !== '&') break;
      index++;
    } while (index <= text.length);
    return { ids, end: index };
  }

  function arrowKind(marker) { return marker === '<' || marker === '>' ? 'arrow' : marker === 'o' ? 'circle' : marker === 'x' ? 'cross' : 'none'; }
  function decodeLink(token) {
    const match = token.match(/^([<ox]?)([-=.~]+)([>ox]?)$/);
    if (!match) return null;
    const [, left, body, right] = match;
    let lineStyle, minLength;
    if (/^-{2,}$/.test(body) && (left || right || body.length >= 3)) {
      lineStyle = 'solid'; minLength = body.length - ((left || right) ? 1 : 2);
    } else if (/^={2,}$/.test(body) && (left || right || body.length >= 3)) {
      lineStyle = 'thick'; minLength = body.length - ((left || right) ? 1 : 2);
    } else if (/^-\.+-$/.test(body)) { lineStyle = 'dotted'; minLength = body.length - 2; }
    else if (/^~{3,}$/.test(body) && !left && !right) { lineStyle = 'invisible'; minLength = body.length - 2; }
    else return null;
    return { lineStyle, minLength: Math.max(1, minLength), startArrow: arrowKind(left), endArrow: arrowKind(right) };
  }

  function readLink(text, start, line) {
    let index = start;
    while (/\s/.test(text[index] || '') && index < text.length) index++;
    let explicitId = null;
    const idMatch = text.slice(index).match(/^([^\s\[\](){}<>|&@:;=,]+)@(?=[<ox\-=~])/);
    if (idMatch) { explicitId = idMatch[1]; index += idMatch[0].length; }
    const tokenMatch = text.slice(index).match(/^[<ox]?[-=.~]+[>ox]?/);
    let link = tokenMatch && decodeLink(tokenMatch[0]), label = '';
    if (link) index += tokenMatch[0].length;
    else {
      const opening = text.slice(index).match(/^(--|==|-\.)\s*/);
      if (!opening) fail(line, `无法识别连线或语句：“${text.slice(index, index + 40)}”。`);
      const contentStart = index + opening[0].length;
      let quote = null, found = false;
      for (let end = contentStart; end < text.length; end++) {
        const ch = text[end];
        if (quote) { if (ch === '\\') end++; else if (ch === quote) quote = null; continue; }
        if (ch === '"' || ch === '`') { quote = ch; continue; }
        const tail = text.slice(end).match(opening[1] === '-.' ? /^\.+-[>ox]?/ : opening[1] === '==' ? /^={2,}[>ox]?/ : /^-{2,}[>ox]?/);
        if (!tail) continue;
        const combined = opening[1] === '-.' ? '-' + tail[0] : tail[0];
        const decoded = decodeLink(combined);
        if (!decoded) continue;
        label = labelText(text.slice(contentStart, end), line);
        link = decoded; index = end + tail[0].length; found = true; break;
      }
      if (!found) fail(line, '连线标签或箭头不完整。');
    }
    while (/\s/.test(text[index] || '') && index < text.length) index++;
    if (text[index] === '|') {
      let end = index + 1, quote = null;
      for (; end < text.length; end++) {
        const ch = text[end];
        if (ch === '\\') { end++; continue; }
        if (quote) { if (ch === quote) quote = null; continue; }
        if (ch === '"' || ch === '`') { quote = ch; continue; }
        if (ch === '|') break;
      }
      if (end >= text.length) fail(line, '连线标签 |...| 未闭合。');
      label = labelText(text.slice(index + 1, end), line); index = end + 1;
    }
    return { ...link, label, explicitId, end: index };
  }

  function parseGraphStatement(text, line) {
    let sourceList = readNodeList(text, 0, line);
    let index = sourceList.end;
    while (index < text.length) {
      while (/\s/.test(text[index] || '') && index < text.length) index++;
      if (index >= text.length) break;
      const link = readLink(text, index, line);
      const targetList = readNodeList(text, link.end, line);
      const pairs = sourceList.ids.flatMap(from => targetList.ids.map(to => [from, to]));
      if (link.explicitId && pairs.length > 1) fail(line, '一个连线 ID 只能指定一条连线，请拆开 & 多节点连线。');
      for (const [from, to] of pairs) {
        let id = link.explicitId;
        if (id && edges.some(edge => edge.id === id)) fail(line, `连线 ID“${id}”重复。`);
        if (!id) {
          do { id = `flow-edge-${generatedEdge++}`; } while (edges.some(edge => edge.id === id));
        }
        edges.push({ id, from, to, label: link.label, lineStyle: link.lineStyle,
          startArrow: link.startArrow, endArrow: link.endArrow, minLength: link.minLength,
          classes: [], style: {}, line, explicitId: Boolean(link.explicitId) });
      }
      sourceList = targetList; index = targetList.end;
    }
  }

  for (const statement of splitStatements(input)) {
    let text = statement.text;
    const line = statement.line;
    if ((!headerSeen && /^(?:flowchart|graph)\b/i.test(text)) || /^(?:flowchart|graph)\s+(?:TD|TB|BT|LR|RL)(?=\s|$)/i.test(text)) {
      if (headerSeen) fail(line, '一段代码只能包含一个流程图定义。');
      const match = text.match(/^(?:flowchart|graph)(?:\s+(TD|TB|BT|LR|RL))?(?=\s|$)/i);
      if (!match) fail(line, '流程图方向应为 TD、TB、BT、LR 或 RL。');
      direction = normalizeDirection(match[1] || 'TB'); headerSeen = true;
      text = text.slice(match[0].length).trim();
      if (!text) continue;
      if (!match[1] && /^[A-Z]{2}\b/.test(text)) fail(line, '流程图方向应为 TD、TB、BT、LR 或 RL。');
    } else if (!headerSeen) fail(line, '请以 flowchart TD 或 graph LR 等流程图声明开头。');

    // Directives share words with perfectly valid node IDs. Only consume real
    // metadata syntax; a node called "title" must never swallow its outgoing
    // edge. A complete accDescr {...} block is metadata, while the same shape
    // followed by an arrow is a node declaration.
    if (/^(?:accTitle|accDescr)\s*:(?!:)/i.test(text) || /^accDescr\s*\{[\s\S]*\}$/i.test(text)) {
      warn(line, '无障碍元数据未应用；可使用 Markdown 标题设置图表名称。'); continue;
    }
    const keywordNode = text.match(/^(flowchart|graph|subgraph|direction|classDef|class|style|linkStyle|click|title|accTitle|accDescr|end)\b/i);
    if (keywordNode) {
      const remainder = text.slice(keywordNode[0].length).trimStart();
      const isBareNode = !remainder && keywordNode[1].toLowerCase() !== 'end';
      const isNodeSyntax = /^(?:[\[({>]|:::|@\{|&|[<ox]?[-=~]|[^\s@]+@[<ox]?[-=~])/.test(remainder);
      if (isBareNode || isNodeSyntax) { parseGraphStatement(text, line); continue; }
    }

    if (/^subgraph(?:\s|$)/i.test(text)) {
      let title = text.replace(/^subgraph\s*/i, '').trim();
      if (!title) fail(line, 'subgraph 缺少名称。');
      let id, label;
      const explicit = title.match(/^([^\s\[\](){}<>|&@:;=,]+)\s*\[([\s\S]*)\]$/);
      if (explicit) { id = explicit[1]; label = labelText(explicit[2], line); }
      else if (/^[^\s\[\](){}<>|&@:;=,"`]+$/.test(title)) { id = title; label = title; }
      else { do { id = `flow-group-${autoGroup++}`; } while (nodeMap.has(id)); label = labelText(title, line); }
      const node = ensureNode(id, line);
      if (node.isGroup) fail(line, `子图“${id}”重复定义。`);
      node.isGroup = true; node.shape = 'group'; node.label = label;
      groupStack.push(id); continue;
    }
    if (/^end$/i.test(text)) {
      if (!groupStack.length) fail(line, 'end 没有对应的 subgraph。');
      groupStack.pop(); continue;
    }
    if (/^direction(?:\s|$)/i.test(text)) {
      const match = text.match(/^direction\s+(TD|TB|BT|LR|RL)$/i);
      if (!match) fail(line, 'direction 应为 TD、TB、BT、LR 或 RL。');
      if (groupStack.length) nodeMap.get(groupStack.at(-1)).direction = normalizeDirection(match[1]);
      else direction = normalizeDirection(match[1]);
      continue;
    }
    if (/^classDef(?:\s|$)/i.test(text)) {
      const match = text.match(/^classDef\s+([^\s]+)\s+([\s\S]+)$/i);
      if (!match) fail(line, 'classDef 应包含类名与样式。');
      const style = safeStyle(match[2], line);
      for (const name of match[1].split(',')) classDefs.set(name, { ...(classDefs.get(name) || {}), ...style });
      continue;
    }
    if (/^class(?:\s|$)/i.test(text)) {
      const match = text.match(/^class\s+([^\s]+)\s+([^\s]+)$/i);
      if (!match) fail(line, 'class 应包含节点或连线 ID 与类名。');
      classAssignments.push({ ids: match[1].split(','), names: match[2].split(','), line }); continue;
    }
    if (/^(?:style|linkStyle)(?:\s|$)/i.test(text)) {
      const match = text.match(/^(style|linkStyle)\s+([^\s]+)\s+([\s\S]+)$/i);
      if (!match) fail(line, 'style/linkStyle 应包含对象与样式。');
      styleAssignments.push({ kind: match[1].toLowerCase(), ids: match[2].split(','), style: safeStyle(match[3], line), line }); continue;
    }
    if (/^click(?:\s|$)/i.test(text)) {
      const match = text.match(/^click\s+([^\s]+)\s+([\s\S]+)$/i);
      if (!match) fail(line, 'click 缺少节点或动作。');
      const node = ensureNode(match[1], line, false);
      const quoted = [...match[2].matchAll(/"((?:\\.|[^"\\])*)"/g)];
      if (quoted.length > 1) node.tooltip = labelText(quoted[1][1], line);
      else if (quoted.length === 1 && !/^\s*(?:href\s+)?["']/i.test(match[2])) node.tooltip = labelText(quoted[0][1], line);
      warn(line, 'click 链接和 JavaScript 回调不执行，节点保留图内聚焦与提示。'); continue;
    }
    const annotation = text.match(/^([^\s\[\](){}<>|&@:;=,]+)\s*@\{([\s\S]*)\}$/);
    if (annotation) {
      const props = parseProperties(annotation[2], line);
      if (!('shape' in props) && (edges.some(edge => edge.id === annotation[1]) || Object.keys(props).some(key => ['animate', 'animation', 'curve', 'step'].includes(key)))) {
        edgeAnnotations.push({ id: annotation[1], props, line }); continue;
      }
    }
    parseGraphStatement(text, line);
  }

  if (!headerSeen) fail(1, '未找到 flowchart 或 graph 流程图声明。');
  if (groupStack.length) fail(nodeMap.get(groupStack.at(-1)).line, 'subgraph 缺少结束标记 end。');
  if (!nodes.length) fail(1, '未能解析出任何流程图节点。');
  for (const node of nodes) {
    if (node.parentId) nodeMap.get(node.parentId).children.push(node.id);
  }
  const edgeMap = new Map(edges.map(edge => [edge.id, edge]));
  for (const assignment of classAssignments) {
    for (const id of assignment.ids) {
      const item = nodeMap.get(id) || edgeMap.get(id);
      if (!item) { warn(assignment.line, `class 引用了不存在的节点或连线“${id}”。`); continue; }
      for (const name of assignment.names) if (!item.classes.includes(name)) item.classes.push(name);
    }
  }
  for (const item of [...nodes, ...edges]) {
    item.style = { ...(nodeMap.get(item.id) === item ? classDefs.get('default') || {} : {}) };
    for (const name of item.classes) {
      if (!classDefs.has(name)) warn(item.line, `样式类“${name}”没有 classDef 定义。`);
      Object.assign(item.style, classDefs.get(name) || {});
    }
  }
  for (const assignment of styleAssignments) {
    for (const id of assignment.ids) {
      let items;
      if (assignment.kind === 'style') items = [nodeMap.get(id) || edgeMap.get(id)].filter(Boolean);
      else if (id === 'default') items = edges;
      else if (/^\d+$/.test(id)) items = edges[Number(id)] ? [edges[Number(id)]] : [];
      else items = edgeMap.has(id) ? [edgeMap.get(id)] : [];
      if (!items.length) warn(assignment.line, `样式引用了不存在的对象“${id}”。`);
      for (const item of items) Object.assign(item.style, assignment.style);
    }
  }
  for (const annotation of edgeAnnotations) {
    if (!edgeMap.has(annotation.id)) fail(annotation.line, `连线属性引用了不存在的 ID“${annotation.id}”。`);
    if ('label' in annotation.props) edgeMap.get(annotation.id).label = labelText(annotation.props.label, annotation.line);
    if (Object.keys(annotation.props).some(key => key !== 'label')) warn(annotation.line, '连线动画和自定义曲线配置未应用，使用静态连线路由。');
  }
  return { nodes, nodeMap, edges, direction, warnings };
}
