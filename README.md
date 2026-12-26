# Plugin Doctor 1.0.1

[MITNC-1.0](LICENSE) · [下载 v1.0.1](https://github.com/wuwangfanchai/dsh-plugin-doctor/releases/tag/v1.0.1)

[English](README.en.md) · [架构与数据流](ARCHITECTURE.md) · [Agent 指南](AGENTS.md) · [工具参数](tool.json) · [规则索引](RULES.md)

检查一个 DSH 工具插件。按问题选入口，避免把“源码看起来正常”误解成“安装后能用”。

| 要回答的问题 | 入口 | 可以验证什么 |
|---|---|---|
| 源码和配置有问题吗？ | DSH 工具 `plugin_doctor` | 清单、补丁、入口、依赖声明与源码提示 |
| 发布包漏文件了吗？ | CLI 加 `--archive` | 对照源码与实际 tgz 的关键字段和文件列表 |
| 哪个宿主能注册工具？ | CLI 加 `--trusted --host` | 在指定版本中安装、加载并核对新增工具名 |

例如遇到 `BUILD001`，先核对清单指向的入口是否已经构建。若本地有文件，打包后却报 `PUB001`，再检查 files 和 .npmignore。默认检查不需要模型密钥。

## 在 DSH 中使用

使用 Node 24.22.3、pnpm 11.28.5 和 DSH 0.3.0-rc.4 测试。进入 tgz 所在目录，在 PowerShell 运行以下命令，重启对应实例。headless 用户将 web 替换成 headless。保留安装包在固定位置。

~~~powershell
$pkg = (Resolve-Path .\dsh-plugin-doctor-1.0.1.tgz).Path
dsh plugin --profile web add $pkg
~~~

在插件项目目录发起本地会话，输入「调用 plugin_doctor 检查当前项目，列出规则编号、文件、行号和修复建议。」参数 path 是当前会话内的目录，默认点号。工具通过会话文件服务读取文件，拒绝上级目录、符号链接及远程会话。不会执行目标代码。最多显示 50 项。完整打包清单与动态验证使用 CLI。

## 命令行

解压源码，进入包含 package.json 的目录。以下命令可直接自检，第三条命令检查故意损坏的项目，预期退出 1。

~~~powershell
npm ci --ignore-scripts
npm test
node src/cli.js fixtures/broken
node src/cli.js . --json
~~~

要检查其他插件，请指定其项目目录。默认依据 npm-packlist 估算发布清单，不运行构建脚本，请先准备好构建产物。传入与源码相匹配的 --archive 可以直接核对成品中的文件及关键清单字段。只读归档目录，不解压。不检查文件内容是否与源码逐字一致。

~~~powershell
node src/cli.js ../my-plugin --archive ../my-plugin.tgz --out static.json
~~~

## 读懂 CLI 结果

- `checks.status` 表示静态结论。警告不会令进程失败。查看 `checks.issues` 中的规则编号、文件和建议。
- `artifact=packlist` 表示按源码推算。指定实包后，该字段是归档文件名。
- `matrix` 的每一行对应一个宿主。先看失败阶段，再看 `peers` 中的版本差异或 `missing` 中缺少的工具。空数组表示没有运行时结果。

## 真实宿主与兼容性矩阵

仅用于已信任的本地项目和依赖。--trusted 允许在本机执行插件代码。每个宿主使用独立进程、临时工作目录和 DSH_HOME，结束后清理。它不是操作系统沙箱，插件仍有当前用户的文件及网络权限。不要用它运行陌生插件。使用专门的虚拟机或容器评估第三方代码。

准备两个宿主，各自的目录下需要有 node_modules/@deepseek-ai/dsh。确认 npm、pnpm 可在 PATH 找到。在源码目录运行以下命令。

~~~powershell
npm install --prefix ../host3 @deepseek-ai/dsh@0.3.0-rc.3
npm install --prefix ../host4 @deepseek-ai/dsh@0.3.0-rc.4
npm pack
node src/cli.js . --trusted --host ../host3 --host ../host4 --archive ./dsh-plugin-doctor-1.0.1.tgz --expect plugin_doctor --out matrix.json
~~~

只测一个版本时保留一个 --host。多个工具重复指定 --expect。未指定时从直接调用 defineTool 的静态字符串中推断，推断为空时不会误报成功。未提供 --archive 时用 npm-packlist 和 tar 生成临时包，不触发生命周期脚本。--out 仅新建文件。

每一行按 init、baseline、install、compose、load、register 顺序执行。关闭 headless 任务运行器，读取干净注册表，通过 DSH 自身安装 tgz，核对组合配置，启动带探针的真实宿主并对比新增工具。探针在挂载 1.8 秒后读取工具名；延迟注册的插件可能需要延长观察时间。单个子进程最多 180 秒。失败会保留阶段、依赖差异和截断日志，后续宿主继续执行。报告可能包含本地路径，分享前请审阅。

验证不包含 UI、真实模型或目标工具业务调用。纯主题、配置包和自定义注册机制需要另外设计断言。版本比较以 npm 平铺安装的宿主依赖为准。退出 0 为通过或仅警告，1 为规则或宿主失败，2 为用法或运行环境错误。未执行的检查请查看 packageList、skipped 和 matrix。规则范围见 RULES.md。

## 回归

~~~powershell
node src/cli.js fixtures/unregistered --trusted --host ../host4 --expect missing_tool
~~~

该反例应在 register 失败。仓库包含 GitHub Actions 工作流，PR 只跑测试和静态检查。默认分支推送、手动或每周一运行两个固定版本和 npm latest，上传 JSON。latest 跟随 npm 标签，不保证是最高预发布版本。

## 许可证

© 2026 wuwangfanchai。本项目采用 [MIT + No Claude 1.0](LICENSE)（`LicenseRef-MITNC-1.0`），以源码可用形式发布。它不是标准 MIT，也不符合 OSI 开源定义。第 2 条排除 Anthropic 及其定义范围内的关联主体，并规定了再分发和独立第三方使用的条件。分发副本或衍生作品时请保留原许可要求的声明和限制。第三方依赖各自适用其原许可证。
