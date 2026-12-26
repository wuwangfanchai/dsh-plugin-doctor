# Plugin Doctor 架构

[使用指南](README.md) · [规则索引](RULES.md) · [Agent 调用指南](AGENTS.md) · [工具协议示例](tool.json)

Plugin Doctor 回答三个不同的问题。源项目是否存在可见缺陷？准备分发的包里有什么？指定宿主实际注册了哪些工具？每个问题都要有对应证据。

~~~mermaid
flowchart TD
 A[DSH 会话] --> B[index.js]
 B --> C[io.js 只读文件接口]
 D[cli.js] --> C
 D --> E[发布清单或实际 tgz]
 C --> F[audit.js]
 E --> F
 F --> G[source.js 语法树检查]
 F --> H[静态结果]
 H --> B
 H --> D
 D -->|通过静态检查且显式授权| I[runtime.js]
 I --> J[peers.js 版本比对]
 I --> K[临时 headless 配置]
 K --> L[安装前后工具列表差异]
 J --> M[逐宿主结果]
 L --> M
~~~

## 从一次检查追踪到源码

| 入口与边界 | 输入 | 产出 |
|---|---|---|
| `src/index.js` | DSH 本地会话与项目相对目录 | 只读诊断字符串，最多 50 项 |
| `src/io.js` | 项目根、宿主文件服务或 Node 文件系统 | 逐段检查路径，限量读取普通文件 |
| `src/audit.js` | 文件接口和可选的发布清单 | 清单、补丁、依赖、入口、发布缺项 |
| `src/source.js` | 单个入口源码 | TypeScript AST 语法、注入提示和工具名候选 |
| `src/cli.js` | 参数、目录、可选 tgz 和宿主目录 | 组织检查，生成完整报告与退出码 |
| `src/peers.js` | peer 范围与宿主实际版本 | 版本不匹配列表 |
| `src/runtime.js` | 可信安装包、独立宿主、期望工具名 | 阶段记录、新增和缺失的工具名、失败原因 |

## 运行时如何判断通过

先核对宿主身份与依赖，再为每个版本创建临时目录和 DSH_HOME。`init` 初始化 headless 配置，`baseline` 读取原有工具，`install` 安装包，`compose` 核对组合配置，`load` 启动带探针的宿主。最后 `register` 用加载后的工具集合减去基线，逐个核对期望名称。

例如 `fixtures/unregistered` 可以加载，但没有注册 `missing_tool`。静态检查可能通过，运行时在 `register` 失败。已有同名工具不会被误算作本次新增。探针有固定等待时间，异步延迟注册也可能造成漏检。这里只检查可见性，不检验业务结果。

## 改动指南

- 增加静态规则时，在 `audit.js` 或 `source.js` 中通过 add 记录规则编号、路径、解释和下一步。同步修改 `RULES.md`，补一个触发样例和一个应通过的样例。
- 改 CLI 时保留 `--trusted` 保护、静态失败时跳过安装、临时目录清理和超时处理。切勿把执行目标项目代码的路径接入 DSH 只读工具。
- 改注册协议时同步维护 `tool.json` 与 `AGENTS.md`。在项目根运行 `npm test`、`npm run check`、`npm pack`，然后按 README 复测固定宿主。
- 依赖范围比较只反映宿主目录中能解析到的版本。发布清单估算、实包文件核对与真实宿主结果必须分别保留。
