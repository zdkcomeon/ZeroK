# ZeroK

<img src="public/icon.png" alt="ZeroK 应用图标" width="88" align="right">

ZeroK 是一个本地编码 Agent 工作台。把常用的项目目录加进来，在浏览器或 macOS 应用里切换项目、继续任务，并随时查看 Agent 读了哪些文件、改了什么、执行了哪些命令。

![Node.js 22.13+](https://img.shields.io/badge/Node.js-22.13%2B-339933)
![Bun](https://img.shields.io/badge/Package%20manager-Bun-fbf0df)
![Browser and macOS](https://img.shields.io/badge/Platform-Browser%20%7C%20macOS-2675d8)
![Claude Agent SDK](https://img.shields.io/badge/Runtime-Claude%20Agent%20SDK-d97757)

```sh
git clone https://github.com/zdkcomeon/ZeroK.git
cd ZeroK
bun install --frozen-lockfile
bun run dev
```

打开 [http://127.0.0.1:5173](http://127.0.0.1:5173)，到 `设置 → 模型提供商` 添加模型，然后新建任务。在 macOS 上也可以运行 `bun run dev:app` 打开桌面窗口。

**为什么做 ZeroK？** 在多个项目里用 Agent 时，切完目录还得找上次的对话，想确认 Agent 做了什么又得翻终端。ZeroK 按项目保存任务记录，把回复、工具调用和审批放在同一条对话里。

## 目录

- [功能](#功能)
- [环境要求](#环境要求)
- [使用](#使用)
- [本地数据与权限](#本地数据与权限)
- [开发与打包](#开发与打包)
- [English](#english)

## 功能

- **多项目工作区**。添加本机目录，在侧栏切换项目。任务记录按项目显示，继续任务时仍从该项目目录运行。
- **任务记录**。按标题搜索当前工作区的任务，也可以重命名、置顶、归档或标记为未读。
- **模型提供商**。使用内置预设或填写自己的 Anthropic Messages API 地址，在输入框下方切换提供商和模型。
- **思考级别**。点击模型旁的思考档位并拖动滑块。可选档位随模型变化，所选档位从下一轮生效，ZeroK 会记住选择。
- **自动写代码**。新任务默认直接修改工作区文件并执行命令，无需逐次审批。也可以改回需要审批或只读。
- **提交并推送**。输入框上方的按钮记住上次选择。点击后在后台复用同一套「提交更改」指令：先总结提交说明，再提交代码。
- **控制台**。右上角或 `⌘J` 打开终端抽屉，在当前工作区目录里运行本机 shell。
- **执行过程**。实时查看回复，展开工具的输入和输出，回应 Agent 的提问或审批请求，也可以停止当前轮次。输入框旁可以查看估算的上下文用量。
- **MCP 与技能**。手动添加或从其他本机工具导入 MCP 配置和技能，按需启用。
- **外观与个人资料**。在设置中调整主题、字体、字号和侧栏宽度，也可以设置昵称和头像。

## 环境要求

| 环境 | 要求 |
| --- | --- |
| 浏览器 | Node.js 22.13+ 和 Bun。服务默认监听 `127.0.0.1:5173`。 |
| macOS 桌面开发 | Node.js 22.13+ 和 Bun。Electron 会自动启动本地服务并分配端口。 |
| macOS 打包版 | 系统 `PATH` 中需有 Node.js 22.13+，应用使用它运行本地服务。 |

## 使用

### 配置模型

1. 打开 `设置 → 模型提供商 → 添加提供商`。可以选 Anthropic、DeepSeek、智谱 GLM、MiniMax、OpenRouter、Ollama 预设，也可以手动填写 Base URL、认证方式和模型 ID，每行一个模型 ID。
2. 保存后，在任务输入框下方选择提供商和模型。可以在同一个任务里继续对话，并在下一轮切换模型。

Base URL 需要支持 Anthropic Messages API。只有 OpenAI Chat Completions 接口时，可以通过兼容网关接入。要让 Agent 使用文件和终端工具，请选择支持工具调用的模型。

### 调整模型的思考级别

选择 `默认` 时由模型或服务决定思考级别。显式档位通过模型请求的 `output_config.effort` 生效。切换到不支持当前档位的模型时，输入框会显示 `默认`。

| 提供商与预设模型 | 可选档位 | 官方说明 |
| --- | --- | --- |
| Anthropic Claude Opus、Sonnet、Haiku 预设 | `low`、`medium`、`high`、`xhigh`、`max`。显式指定较早的模型 ID 时按该版本调整。 | [Claude](https://platform.claude.com/docs/en/build-with-claude/effort#effort-levels) |
| DeepSeek Flash、V4 Pro | `low`、`high`、`max` | [DeepSeek](https://api-docs.deepseek.com/api/list-models/) |
| 智谱 GLM-5.4、GLM-5.3-Flash | `low`、`high`、`max` | [智谱](https://docs.bigmodel.cn/cn/guide/capabilities/thinking) |
| MiniMax M3.1 Flash、M4 | `low`、`medium`、`high`、`xhigh`、`max` | [MiniMax 国内站](https://platform.minimax.cn/docs/api-reference/text-anthropic-api)、[国际站](https://platform.minimax.io/docs/api-reference/text-anthropic-api) |
| OpenRouter Auto | 由路由器决定 | [OpenRouter](https://openrouter.ai/docs/guides/routing/routers/auto-router) |
| Ollama Qwen 3.5 | 使用本机模型的默认设置 | [Ollama](https://docs.ollama.com/api/anthropic-compatibility) |

尚未确认档位的自定义端点和模型使用默认设置。

### 查看模型的上下文用量

点击输入框右侧的圆环可查看用量。比例以当前所选模型的使用窗口为准，已用 token 数为估算。OpenRouter Auto、Ollama 本地模型等窗口不固定的配置，会先显示估算用量和上限未知。

在 `设置 → 模型提供商 → 模型上下文` 选中模型，可以查看模型上限、调整使用窗口，以及指定自动压缩比例。使用窗口默认采用推荐值，例如 GLM-5.4 推荐 512,000 tokens。其他已知预设使用模型上限，压缩阈值默认由 Claude Code 自动选择。知道自定义模型的上限时，可在同一区域填写。

压缩比例按该模型的使用窗口换算。例如，300,000 tokens 的窗口设为 60%，会在约 180,000 tokens 时触发自动压缩。可设范围取决于窗口大小和 Claude Code 为输出及压缩预留的空间。`恢复推荐` 只重置正在编辑的模型，保存后从下一轮生效。模型上限和覆盖设置分别保存在 `.zerok/config.toml` 的 `context_windows` 和 `context_settings` 中。 [Claude Code 自动压缩](https://code.claude.com/docs/en/model-config#context-window-and-auto-compaction) · [智谱 GLM-5.4 推荐配置](https://docs.bigmodel.cn/cn/coding-plan/latest-model)

| 模型 | 内置上下文窗口（token） |
| --- | --- |
| Claude Opus、Sonnet、Haiku 5.5 | 1,000,000。Opus 4.6、Sonnet 4.6 默认 200,000，带 `[1m]` 时为 1,000,000。 [Claude Code](https://code.claude.com/docs/en/model-config#extended-context) |
| DeepSeek Flash、V4 Pro | 1,048,576。 [DeepSeek](https://api-docs.deepseek.com/api/list-models/) |
| GLM-5.4、GLM-5.3-Flash | 1,000,000。 [GLM-5.4](https://docs.bigmodel.cn/cn/guide/models/glm-5.4) · [GLM-5.3-Flash](https://docs.bigmodel.cn/cn/guide/models/vlm/glm-5.3-flash) |
| MiniMax M3.1 Flash、M4 | 1,000,000。 [MiniMax](https://platform.minimax.io/docs/api-reference/text-anthropic-api) |

### 添加项目和开始任务

1. 在 `工作区` 中选择项目文件夹并添加。macOS 桌面端会打开系统文件夹选择窗口，浏览器端会打开应用内的目录浏览器。
2. 点击 `新建任务`，输入要求后按 `Enter` 发送。`Shift+Enter` 可以换行。
3. 从侧栏打开旧任务即可继续。`Cmd/Ctrl+K` 搜索任务，`Alt+N` 新建任务。

浏览器模式的初始工作区是 ZeroK 项目目录，macOS 桌面端的初始工作区是用户主目录。也可以在启动时用 `AGENT_WORKSPACE` 指定初始目录。

### 导入 MCP 和技能

| 设置入口 | 导入来源 | 导入后的操作 |
| --- | --- | --- |
| `设置 → MCP` | Cursor、Claude Desktop、Claude Code、VS Code、Copilot、Windsurf | 编辑连接配置，启用或停用服务。支持 stdio、SSE 和 Streamable HTTP。 |
| `设置 → 技能` | Claude Code、Cursor、Agents、Codex、Cherry Studio | 启用全部、仅启用所选技能，或停用全部技能。 |

在对应页面点击 `扫描其他工具`，勾选要导入的项目，再点击 `一键同步`。

## 本地数据与权限

### 数据存放位置

- 浏览器模式默认写入项目根目录下的 `.zerok/`。启动时设置 `ZEROK_DATA_DIR` 可以指定其父目录。
- macOS 桌面端默认写入 `~/Library/Application Support/ZeroK/data/.zerok/`。

| 文件 | 内容 |
| --- | --- |
| `config.toml` | 模型提供商、外观设置、思考档位（`[ui].thinking_effort`）和工具权限规则 |
| `auth.json` | 模型提供商的 API 密钥，文件权限为 `0600` |
| `profile.json` | 昵称和自定义头像 |
| `mcp.json` | MCP 服务配置 |
| `skills.json` | 技能列表和启用方式 |
| `zerok.sqlite` | 工作区、任务记录和 Claude Agent SDK 会话历史 |

模型密钥通过 `设置 → 模型提供商` 保存，查询接口只返回密钥是否已配置。旧版 SQLite 中的提供商配置和旧版 JSON 任务记录会自动迁移。

### 工具权限

| 模式 | Agent 对文件和终端的操作 |
| --- | --- |
| `自动写代码` | 直接编辑已有文件、新建文件并执行命令，无需逐次审批。仍受黑名单和工作区边界约束，不能改 `.env`、`.zerok` 或工作区以外的路径。新任务默认使用此模式。 |
| `需要审批` | 编辑、写入文件或执行命令前请求确认，命中白名单的操作直接放行。 |
| `只读模式` | 可读取和搜索文件，禁止编辑、写入文件和执行终端命令。 |

通过 `设置 → 工具权限` 管理文件写入和终端命令的白名单、黑名单，黑名单优先。启用的 MCP 工具有各自的能力，调用时不经过上表的文件与终端审批。

服务只监听本机地址，同一时间运行一个任务。终端命令以启动服务的本机用户身份执行。退出桌面应用时，本地服务随之停止。

## 开发与打包

```sh
bun run check        # TypeScript 类型检查
bun run build        # 类型检查并构建前端到 dist/
bun run start        # 构建后启动浏览器生产模式
bun run start:app    # 构建后用 Electron 加载前端产物
bun run pack         # 打包 macOS .app 目录到 release/
bun run dist         # 生成 macOS .dmg 安装包到 release/
```

桌面开发使用 `bun run dev:app`。如果安装依赖后缺少 Electron 二进制文件，运行 `bun run postinstall` 补装。

| 目录 | 用途 |
| --- | --- |
| [`src/`](src/) | React 界面、任务列表和设置页 |
| [`server/`](server/) | 本地 HTTP 服务、Agent 运行和数据持久化 |
| [`shared/`](shared/) | 前后端共用类型、配置和工具权限规则 |
| [`electron/`](electron/) | macOS 窗口、本地服务启动和系统目录选择器 |

## English

ZeroK is a local coding agent workspace for the browser and macOS. Add project folders, resume tasks in their original workspace, and inspect tool calls as the agent works. It uses the Claude Agent SDK with Anthropic Messages-compatible providers and supports MCP and skills.

With Node.js 22.13+ and Bun installed, run `bun install --frozen-lockfile` and `bun run dev` from the checkout, then open [http://127.0.0.1:5173](http://127.0.0.1:5173). On macOS, run `bun run dev:app` to open the desktop window. Add a provider in Settings before starting a task.
