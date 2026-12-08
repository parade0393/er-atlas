# 流程图语法与验收示例

将本文件拖入 ER Atlas，即可通过顶部下拉框切换各张图。也可以单独复制任一 Mermaid 代码块。

## 权限范围解析

```mermaid
flowchart TD
    A[服务端登录身份 + 当前权限码] --> B[校验权限定义、类型及启用状态]
    B --> C{是否 SUPER_ADMIN}
    C -->|是| D[保留权限归属绕过和全范围]
    C -->|否| E[只选授予当前权限的未删除角色]
    E --> F[按角色 dataScope 与员工有效归属解析]
    F --> G[对同一操作取并集并去重]
    D --> H[总部门禁、目标保护与业务规则]
    G --> H
    H --> I[Service / Mapper 应用范围条件]
```

## 经典节点形状

```mermaid
flowchart LR
    A[矩形步骤] --> B(圆角步骤) --> C([开始或结束])
    D[[子程序]] --> E[(数据库)] --> F((圆形)) --> G(((双圆)))
    H{条件判断} --> I{{准备步骤}} --> J>非对称步骤]
    K[/输入输出/] --> L[\反向平行四边形\]
    M[/梯形\] --> N[\反向梯形/]
```

## 连线、分支与并行目标

```mermaid
flowchart TB
    A[入口] -->|通过| B[校验]
    A -- 拒绝 --> C[提示]
    B & C --> D[汇总] & E[审计]
    D -. 异步通知 .-> F[消息]
    E == 重要事件 ==> G[告警]
    F --- H[无向关联]
    G <--> H
    H --o I[圆形端点]
    I --x J[叉形端点]
    J ~~~ K[仅参与布局]
    K ----> L[加长连线]
```

## 嵌套子图与局部方向

```mermaid
flowchart TB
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
    Query --> DB[(数据库)]
```

## 类样式、节点样式与连线样式

```mermaid
flowchart LR
    A([开始]):::entry --> B{校验通过}:::decision
    B -->|是| C[执行操作]:::success
    B -->|否| D[显示错误]:::failure
    C --> E([结束])
    D --> E
    classDef entry fill:#e0f2fe,stroke:#0369a1,color:#0c4a6e
    classDef decision fill:#fef3c7,stroke:#b45309,color:#78350f
    classDef success fill:#dcfce7,stroke:#15803d,color:#14532d
    classDef failure fill:#fee2e2,stroke:#b91c1c,color:#7f1d1d
    class E entry
    style C stroke-width:3px
    linkStyle 2 stroke:#b91c1c,stroke-width:2px
```

## 中文、换行、引号与实体编码

```mermaid
graph LR
    A["服务端身份<br/>当前权限码"] --> B["符号：#quot;角色#quot;、#35;、&amp;"]
    B --> C["条件中可以包含 (括号)、[方括号]、分号; 与 | 竖线"]
    C --> D["`多行 Markdown 文本
保留中文说明`"]
```

## 反向布局与循环

```mermaid
flowchart RL
    A([开始]) --> B{校验}
    B -->|通过| C[执行]
    B -->|补充信息| A
    C -->|重试| C
    C -->|结束| D([完成])
    A -->|记录| C
    C -->|反馈| A
```

## 从下到上与分号分隔

```mermaid
graph BT; A[提交]; B[审批]; C[归档]; A --> B --> C
```

## 属性语法与具名连线

```mermaid
flowchart LR
    A@{ shape: stadium, label: "开始" }
    B@{ shape: diamond, label: "需要审批？" }
    C@{ shape: doc, label: "审批单" }
    D@{ shape: cyl, label: "记录归档" }
    A request@--> B
    B -->|是| C --> D
    B -->|否| D
    classDef important stroke:#2563eb,stroke-width:3px
    class request important
```

## 图表混排：ER 模型

```mermaid
erDiagram
    role ||--o{ role_permission : "授予"
    role {
        bigint id PK
        string name "角色名称"
    }
    role_permission {
        bigint role_id FK
        string permission_code "权限码"
    }
```

## 图表混排：状态流转

```mermaid
stateDiagram-v2
    [*] --> CREATED
    CREATED --> APPROVED: 审批通过
    CREATED --> REJECTED: 审批拒绝
    APPROVED --> [*]
    REJECTED --> [*]
```
