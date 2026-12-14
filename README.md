# ZeroK

<img src="public/icon.png" alt="ZeroK" width="72" align="right">

本地编码 Agent 工作台。添加本机项目目录，在浏览器或 macOS 里切换项目、继续任务，并查看 Agent 读了什么、改了什么、执行了哪些命令。

## 开始

需要 Node.js 22.13+ 和 Bun。

```sh
git clone https://github.com/zdkcomeon/ZeroK.git
cd ZeroK
bun install --frozen-lockfile
bun run dev
```

打开 [http://127.0.0.1:5173](http://127.0.0.1:5173)。macOS 桌面窗口用 `bun run dev:app`。先到 `设置 → 模型提供商` 添加模型，再新建任务。

提供商需兼容 Anthropic Messages API。可选 Anthropic、DeepSeek、智谱、MiniMax、OpenRouter、Ollama，也可以填写自己的地址。浏览器的初始目录是本仓库，桌面端是用户主目录，也可用 `AGENT_WORKSPACE` 指定。

## 使用

- 在侧栏切换项目。任务按项目保存，继续时仍在该目录运行。`Cmd/Ctrl+K` 搜索，`Alt+N` 新建。`Enter` 发送，`Shift+Enter` 换行。
- 三种权限：自动写（默认，直接改文件并执行命令）、审批、只读。黑名单优先，不能改 `.env`、`.zerok` 或工作区以外的路径。
- 输入框可切换模型和思考档位，并查看估算的上下文用量。档位和上下文窗口可在设置里调整。
- 输入框上方可提交，或提交并推送，会记住上次选择。右上角或 `⌘J` 打开当前工作区的控制台。
- 在 `设置 → MCP` 和 `设置 → 技能` 中启用，或从本机其他工具导入。主题、字体、昵称和头像也在设置里。

服务只监听本机，同一时间只运行一个任务。

## 数据

浏览器模式写在项目根目录的 `.zerok/`，可用 `ZEROK_DATA_DIR` 指定其父目录。macOS 桌面端写在 `~/Library/Application Support/ZeroK/data/.zerok/`。

| 文件 | 内容 |
| --- | --- |
| `config.toml` | 提供商、外观、思考档位、权限规则 |
| `auth.json` | API 密钥，权限 `0600`，接口不返回密钥原文 |
| `profile.json` | 昵称和头像 |
| `mcp.json` / `skills.json` | MCP 与技能 |
| `zerok.sqlite` | 工作区、任务和会话历史 |

可选环境变量还有 `PORT`（默认 5173；桌面端自动分配）。

## 开发

```sh
bun run check      # 类型检查
bun run build      # 构建前端到 dist/
bun run start      # 浏览器生产模式，需要先 build
bun run start:app  # Electron 加载 dist/
bun run pack       # macOS .app → release/
bun run dist       # macOS .dmg → release/
```

打包版需要系统 `PATH` 中有 Node.js 22.13+。安装后若缺少 Electron，运行 `bun run postinstall`。

`src/` 界面，`server/` 本地服务与 Agent，`shared/` 共用类型，`electron/` 桌面窗口。本地服务用 Node 运行，不要用 Bun 跑 `server/`。

## English

ZeroK is a local coding-agent workbench for the browser and macOS. Add project folders, resume tasks in place, and see what the agent reads, edits, and runs. It uses the Claude Agent SDK with Anthropic Messages-compatible providers.

Requires Node.js 22.13+ and Bun. Run `bun install --frozen-lockfile` and `bun run dev`, then open [http://127.0.0.1:5173](http://127.0.0.1:5173). On macOS, `bun run dev:app` opens the desktop window. Add a provider in Settings before starting a task.
