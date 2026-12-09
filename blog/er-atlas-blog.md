# 没有称手工具了怎么办？搓一个！AI 时代顺手造了个单文件 Mermaid ER 查看器

事情的起因其实特别简单。

最近在写项目方案的时候，让 AI 顺手帮忙梳理了一版数据库表结构，输出成了一段 Mermaid 的 `erDiagram` 代码。文本写得挺清楚，但真想**看一眼全局关系**、**导张高清图贴进文档**时，卡壳了。

我先后试了市面上好几款工具——ProcessOn、Mermaid 在线编辑器、dbdiagram 等等，结果没一个顺手的：

- 有的强制注册登录，免费版还限制表数量，导出带水印或者弹广告；
- 有的页面一半被代码编辑区占满，表稍微一多，连线和中文注释就挤成一团；
- 还有很多产品想做“在线数据库建模平台”，按钮堆了一大堆，但我**根本不需要在网页里建表或改字段**——我只想把现成的 Markdown 或 `erDiagram` 丢进去，**看得舒服、导出干净，完事。**

要是在以前，遇到这种小痛点，常规流程基本就是：上 Google 搜一圈、去 GitHub 翻半天开源项目、下载装环境或者装浏览器插件，折腾一个小时，最后大概率还是得将就着凑合用。

但在 AI 时代，思路真的完全变了：**既然找不到称手的，干脆直接让 AI 自己造一个轮子！**

把想法抛给 AI，明确边界——**纯前端单文件、零外部依赖、免登录、无广告、只做查看和导出、不写死业务代码**——边看效果边提反馈微调细节（比如一开始图例写的是 `o{`、`{|` 这种文本符号，我觉得和图上画出来的鸦脚对不上，顺手就让它改成了和画布 1:1 对应的 SVG 图形图例，还加了悬停连线直接出中文解读）。很快，这个小工具 **ER Atlas** 就成型了，顺手传上 GitHub 开了 GitHub Pages，随时打开就能用。

- **在线直接使用（GitHub Pages）**：https://parade0393.github.io/er-atlas/
- **开源仓库（下载 `index.html` 即可离线双击使用）**：https://github.com/parade0393/er-atlas

> 说明：所有解析、排版与导出都在浏览器本地完成，不发起网络请求、不上传任何文档内容，断网也能直接跑。

---

## 效果演示

> 【上传视频位置：将本地 `er-atlas-demo.mp4` 上传至博客平台并插入此处】

打开页面后是一个干净的空白引导页，没有多余按钮，也没有登录弹窗：

![ER Atlas 空白引导页](https://parade0393.github.io/er-atlas/docs/images/01-empty-state.png)

把包含 `erDiagram` 的 Markdown 文档直接拖进浏览器（或者复制代码后在页面任意位置按 `Ctrl + V`），立刻自动排版渲染：

![制图纸主题全景预览](https://parade0393.github.io/er-atlas/docs/images/02-ivory-diagram.png)

很多人平时看 ER 图时对鸦脚记法（`||`、`o|`、`o{`、`|{`）容易犯迷糊。ER Atlas 在左下角内置了**与画布符号 1:1 对应的可视化 SVG 图例**，标明了表边框方向与上下限读法；鼠标悬停在任意一条关系连线上时，底部还会实时给出**中文基数解读**（比如 `购书订单（恰好 1 个）── 包含明细 ── 订单明细（至少 1 个）`），不用再靠背语法去猜：

![可视化鸦脚图例与悬停关系解读](https://parade0393.github.io/er-atlas/docs/images/05-visual-legend.png)

点击任意一张表卡片可以进入**关联聚焦模式**——直接相连的表与连线高亮显示，其它表自动淡化，顺着外键排查链路时非常省眼：

![暗蓝图主题与关联聚焦模式](https://parade0393.github.io/er-atlas/docs/images/03-dark-focus.png)

右上角一键导出，支持 2× / 3× 高清 PNG、透明底 PNG、直接复制高清 PNG 到剪贴板（直接 `Ctrl + V` 贴进飞书、Word、Notion）、SVG 矢量图以及 PDF 打印：

![一键导出菜单](https://parade0393.github.io/er-atlas/docs/images/04-export-menu.png)

---

## 自己搓工具的好处：只留自己真正要的功能

自己定制工具最爽的地方，就是**不用为用不上的功能买单**。ER Atlas 刻意守住了「只看 + 导出」的边界，把体验全砸在了平时真正高频的细节上：

### 1. 直接吃 Markdown 文档，零门槛载入

AI 生成的 ER 图大多直接躺在项目 `.md` 文档里，每次还要手动把 ```` ```mermaid ```` 里面的代码抠出来很烦。ER Atlas 支持：

- **直接拖拽**本地 `.md` / `.mmd` / `.txt` 文件到页面；
- **全局 `Ctrl + V`**：复制整篇 Markdown 或 `erDiagram` 片段，切到页面直接粘贴即刻渲染；
- **多图自动识别**：一篇文档里如果有多张 ER 图，顶部会自动出现下拉框，一键切换。

### 2. 针对中文表名与字段注释的阅读体验

- 支持 Mermaid 实体别名写法（如 `book["图书（book）"]`），自动拆分为主标题与等宽副表名；
- 字段按「字段名 / `PK·UK·FK` 徽章 / 字段类型 / 中文注释」四列整齐对齐，兼容 `decimal(10,2)`、`varchar(64)` 这类参数化类型；
- 滚轮以指针为中心缩放、拖动画布平移，按 `/` 可按中文名或英文表名快速检索定位；
- 悬停连线即时查看**中文基数解读**，左下角图例与导出图标题栏统一采用**可视化 SVG 鸦脚图标**，所见即所得；
- 支持一键切换**横向布局（LR）/ 纵向布局（TB）**；想微调截图构图时可以直接拖动表卡片，点「重排」随时恢复自动排版；
- 内置「制图纸 / 纯白 / 暗蓝图」三套主题，字段注释、类型、关系标签、点阵网格、导出标题栏均可独立开关。

### 3. 全画布高清导出，不受当前缩放影响

很多在线工具导出时容易把当前视口裁切掉。ER Atlas 导出时会重新计算整张图（所有表卡片、连线和标签）的完整包围盒：

- 导出时自动取消聚焦淡化状态，保证成图完整清晰；
- 纯原生 SVG 直接绘制到高倍 Canvas 输出 PNG，**零外部字体、零跨域图片**，就算下载单个 HTML 双击 `file://` 离线打开导出，也不会碰到 Canvas 跨域报错；
- 在线版（HTTPS）支持**一键复制高清 PNG 到剪贴板**，写方案文档时顺手极了。

---

## 顺手看看 AI 搓出来的几个实现细节

为了实现「单文件双击即用、离线零依赖」，ER Atlas 没有引入 Mermaid.js 或任何第三方图布局库，整个工具就是一个约 1000 行的原生 HTML 文件，核心由四部分拼成：

1. **轻量级 `erDiagram` 解析器**：直接解析实体别名、多键组合（`PK,FK` / `UK`）、参数化类型、行尾中文注释，以及完整鸦脚基数（`||`、`o|`、`o{`、`|{`）与实线 `--` / 虚线 `..`。
2. **拓扑分层 + 重心防交叉布局**：按「一端 → 多端」的业务基数构建有向层，DFS 破环、最长路径分层、源节点就近拉齐，再做多轮正反向重心排序减少连线交叉。
3. **正交端口分散 + 鸦脚短柄绘制**：核心表一侧同时接 4～5 条线时，按对端坐标排序均匀分散端口；每条线先引出一段垂直于卡片边框的实线短柄再接三次贝塞尔曲线，确保虚线也不会把鸦脚符号切碎。
4. **像素级文本宽测算**：用离屏 Canvas 的 `measureText()` 动态测算中英混排宽度，卡片既不会把文字截断，也不会留大片空白。

---

## 你可以直接复制下面这段代码去试试

打开 **https://parade0393.github.io/er-atlas/** ，复制下面这段通用示例，在页面里直接按 `Ctrl + V` 就能体验完整效果：

```mermaid
erDiagram
    author ||--o{ book : "创作"
    category o|..o{ book : "归属分类"
    customer ||--o{ order : "下单购买"
    order ||--|{ order_item : "包含明细"
    book ||..o{ order_item : "对应图书"
    customer ||..o{ review : "发表书评"
    book ||--o{ review : "收到书评"

    author["作者（author）"] {
        bigint id PK
        varchar pen_name "笔名"
        varchar country "国籍"
    }
    category["图书分类（category）"] {
        bigint id PK
        varchar code UK "分类编码"
        varchar name "分类名称"
    }
    book["图书（book）"] {
        bigint id PK
        varchar isbn UK "国际标准书号"
        bigint author_id FK
        bigint category_id FK
        varchar title "书名"
        decimal price "定价"
    }
    customer["读者会员（customer）"] {
        bigint id PK
        varchar email UK "登录邮箱"
        varchar nickname "昵称"
        varchar tier "会员等级"
    }
    order["购书订单（order）"] {
        bigint id PK
        varchar order_no UK "订单编号"
        bigint customer_id FK
        decimal total_amount "订单总额"
        varchar status "订单状态"
    }
    order_item["订单明细（order_item）"] {
        bigint id PK
        bigint order_id FK
        bigint book_id FK
        int quantity "购买数量"
        decimal unit_price "成交单价"
    }
    review["图书评价（review）"] {
        bigint id PK
        bigint book_id FK
        bigint customer_id FK
        tinyint rating "评分 1-5"
        datetime created_at "评价时间"
    }
```

---

## 常用快捷键速查

| 快捷键 | 功能 |
| --- | --- |
| `Ctrl + V` | 直接粘贴剪贴板中的 `erDiagram` 或 Markdown 渲染 |
| `/` 或 `Ctrl + K` | 按中文名或英文名快速定位表 |
| `F` 或双击空白处 | 适应画布全览 |
| `0` | 重置缩放比例为 100% |
| `+` / `-` | 放大 / 缩小 |
| `Esc` | 退出聚焦状态 / 关闭弹窗 |

---

## 最后一点感受

以前总觉得“不要重复造轮子”，遇到缺工具第一反应都是去 Google、去 GitHub 淘。但在 AI 时代，**造一个精准贴合自己需求的小轮子，成本已经低到比找工具、忍广告、填注册表单还划算了**。

很多时候我们并不需要一个大而全的商业软件，只需要一个干干净净、打开就能干活的小工具。ER Atlas 就这么顺手搓出来了，我也把它放到了 GitHub 上，内网环境的话直接把 `index.html` 存到本地双击即可离线长期用：

- **在线体验**：https://parade0393.github.io/er-atlas/
- **GitHub 仓库**：https://github.com/parade0393/er-atlas

如果你在用的时候遇到什么没兼容的 Mermaid ER 语法，欢迎提 Issue，或者干脆把这单个 HTML 丢给 AI 改成更顺手的样子；觉得好用的话，也欢迎点个 Star。
