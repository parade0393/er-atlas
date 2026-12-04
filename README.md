# ER Atlas

一个**纯本地、零依赖、无广告、免登录**的单文件 Mermaid 图表查看与高清导出工具，现已支持 `erDiagram` 与 `stateDiagram` / `stateDiagram-v2`，并采用可扩展的图表引擎架构以便后续接入更多 Mermaid 图表类型。

- 在线使用：**https://parade0393.github.io/er-atlas/**
- 离线使用：下载仓库中的 `index.html`，双击用任意现代浏览器打开即可使用（零外部 CDN，断网也能运行）。

## 为什么做这个工具？

日常写技术方案时，用 Mermaid 维护 ER 图、状态图很方便，但想**清爽地看全图**、**高清导出放进文档或 PPT** 时，市面上的在线工具往往要么需要注册登录、要么带水印广告、要么不支持直接读取 Markdown 文档里的代码块。

ER Atlas 只专注做好两件事：**看得舒服**、**导出干净**。不做复杂的编辑功能，打开就能用。

## 已支持的 Mermaid 图表类型

- **`erDiagram`（ER 图）**：支持中文别名、参数化字段类型、`PK / UK / FK` 徽章、字段注释、完整鸦脚基数（`||`、`o|`、`o{`、`|{`）、实线/虚线关系、1:1 SVG 鸦脚图例与悬停中文基数解读
- **`stateDiagram` / `stateDiagram-v2`（状态图）**：支持起始/结束伪状态 `[*]`、状态别名、多行状态说明、终态自动识别、条件分支 `<<choice>>`、分叉/汇合 `<<fork>>` / `<<join>>`、复合嵌套状态与 `--` 并发区域、备注 `note left/right of`、双向/并行流转分离、自环流转、1:1 SVG 状态图例与悬停中文流转解读

## 核心特性

- **三种零门槛载入方式**
  - 直接拖拽本地 `.md` / `.mmd` / `.txt` 文件到窗口
  - 点击「打开文件」或「粘贴代码」
  - 复制包含受支持 Mermaid 语法的内容后，在页面任意位置按 `Ctrl + V` 即刻渲染
  - 自动提取 Markdown 文档中的所有 ```` ```mermaid ```` 代码块；单篇文档含多张图表（支持 ER 图与状态图混排）时自动提供带类型前缀的切换下拉框
- **高精度排版与阅读体验**
  - 共享分层拓扑 + 重心交叉最小化自动排版，支持一键切换**横向 / 纵向布局**（支持识别源码中的 `direction LR/TB`）
  - 支持拖动表/状态卡片微调位置（拖动复合状态自动带动子节点），点击「重排」一键复原
  - 点击任意节点进入**关联聚焦模式**，高亮直接相连的节点与连线，淡化无关元素
  - 鼠标悬停任意连线即时高亮并在底部展示**中文解读**，左下角提供随图表类型动态切换的 1:1 **可视化 SVG 图例**（导出图标题栏同样内嵌对应图形图例）
  - 鼠标滚轮以指针为中心缩放，拖动画布平移，按 `/` 快速检索定位表或状态
  - 内置「制图纸 / 纯白 / 暗蓝图」三套主题，可独立开关各类图面信息、点阵网格与导出标题栏
- **全画布无损导出（不受当前缩放位置影响）**
  - 导出 **PNG 高清（2×）** / **PNG 超清（3×）** / **PNG 透明背景（2×）**
  - 一键**复制高清 PNG 到剪贴板**，直接 `Ctrl + V` 粘贴到飞书、Notion、Word、PPT
  - 导出独立 **SVG 矢量图**
  - 支持直接**打印 / 另存 PDF**

## 项目结构与扩展更多 Mermaid 图表

项目采用**源码模块化拆分 + 零依赖脚本内联打包**的方式：开发时按职责分文件维护，打包后输出根目录单文件 `index.html`，继续保留 GitHub Pages 托管与 `file://` 双击离线即用的零依赖体验（无任何 `node_modules`）。

```text
├── src/
│   ├── template.html        # HTML 骨架
│   ├── styles.css           # 主题与 UI 样式
│   ├── core/
│   │   ├── utils.js         # 文本测宽、XML 转义、几何工具
│   │   ├── layout.js        # 通用分层布局（layoutLayeredGraph）
│   │   ├── router.js        # 通用边路由、双向分离、自环与箭头
│   │   ├── registry.js      # 图表引擎注册中心与 Markdown 提取器
│   │   ├── export.js        # SVG / PNG / PDF 全画布导出引擎
│   │   └── app.js           # 画布交互、快捷键、UI 壳
│   └── engines/
│       ├── er.js            # erDiagram 引擎
│       └── state.js         # stateDiagram / stateDiagram-v2 引擎
├── tests/
│   └── engines.test.js      # Node 原生单测（node --test）
├── build.mjs                # 零依赖 Node 打包脚本，输出单文件 index.html
└── index.html               # 构建产物（单文件离线可用）
```

### 本地开发与新增图表类型

1. 后续新增 `flowchart`、`sequenceDiagram`、`classDiagram`、`mindmap`、`gantt` 等图表时，只需在 `src/engines/` 下新增一个 `.js` 文件，实现引擎契约并调用 `registerDiagramEngine(engine)`（`build.mjs` 会自动扫描 `src/engines/*.js`）。
2. 运行以下命令构建与测试（仅依赖 Node.js，无需 `npm install`）：

```bash
npm run build   # 等价于 node build.mjs，重新生成根目录单文件 index.html
npm test        # 等价于 node --test，运行引擎解析与布局单测
```

## 界面预览

![空白引导页](docs/images/01-empty-state.png)

![制图纸主题全景预览](docs/images/02-ivory-diagram.png)

![可视化鸦脚图例与悬停关系解读](docs/images/05-visual-legend.png)

![暗蓝图主题与关联聚焦模式](docs/images/03-dark-focus.png)

## 快捷键

| 快捷键 | 功能 |
| --- | --- |
| `/` 或 `Ctrl + K` | 快速检索并定位表或状态 |
| `F` 或双击画布空白 | 适应画布全览 |
| `0` | 重置缩放为 100% |
| `+` / `-` | 放大 / 缩小 |
| `Ctrl + V` | 直接粘贴剪贴板中的受支持 Mermaid / Markdown 渲染 |
| `Esc` | 清除聚焦状态 / 关闭弹窗 |

## 隐私与安全

所有解析、排版、渲染与 PNG/SVG 导出均在浏览器本地完成，不发起任何网络请求，不上传任何文档内容。

## License

MIT
