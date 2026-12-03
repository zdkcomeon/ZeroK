# ZeroK · Agent 工作台

ZeroK 是支持多个项目目录的本地编码工作台，可在浏览器或 macOS Electron 应用中使用。任务可以使用 Claude Agent SDK 或 Codex SDK 执行。

## 本地运行

需要 Node.js 22.13+（使用 `node:sqlite`）和 Bun。

### 浏览器

```bash
bun install --frozen-lockfile
bun run dev
```

打开 [http://127.0.0.1:5173](http://127.0.0.1:5173)。

### macOS 应用（开发）

```bash
bun install --frozen-lockfile
bun run dev:app
```

Electron 会自动拉起本地服务并打开窗口。日常调试用这条命令即可，不必每次打包 `.app`。

Claude Agent 的 API 密钥在应用「设置 → 模型提供商」中配置，会写入本机 `.zerok/auth.json`，不再通过 `.env` 的 `ANTHROPIC_API_KEY` 读取。Codex 使用运行 ZeroK 服务的用户已有的 Codex 登录和模型配置，也可通过 `OPENAI_API_KEY` 配置 API 密钥。浏览器模式下默认工作区是 ZeroK 项目目录；桌面端默认是用户主目录，也可通过 `AGENT_WORKSPACE` 指定。

## Claude 模型提供商

1. 打开「设置 → 模型提供商」→「添加提供商」。可选 Anthropic、DeepSeek、智谱 GLM、MiniMax、OpenRouter、Ollama 预设，也可输入自己的 Base URL、认证方式和模型 ID（每行一个）。
2. 保存后，从输入框底部选择提供商和模型。下一轮会沿用当前任务的上下文，并发往新选的提供商。

Base URL 必须提供 Anthropic Messages API。仅提供 OpenAI Chat Completions 格式的接口，需要通过 Anthropic 兼容网关接入。使用文件和终端工具时请选择支持工具调用的模型。

## 使用

- **添加和切换项目：** 打开「工作区」，选择本机项目文件夹并添加。桌面端会使用系统文件夹对话框；浏览器端使用应用内目录浏览。添加后可以在左侧直接切换项目，无需重启。各项目的任务记录独立显示，续聊仍在原项目目录中执行。
- **开始任务：** 点击「新建任务」，选择 Claude Agent 或 Codex，输入问题或选用页面上的任务模板。`Enter` 发送，`Shift+Enter` 换行。任务创建后会使用同一个框架续聊。
- **继续任务：** 从左侧任务记录选择会话。`Cmd/Ctrl+K` 搜索任务，`Alt+N` 新建任务。
- **选择权限：** Claude 的「需要审批」会在编辑、写入文件或执行终端命令前请求确认，「只读模式」提供只读工具。Codex 默认使用只读模式，也可以选择工作区写入。工作区写入允许 Codex 在沙盒允许的范围内执行命令和修改文件，期间不会逐条弹出审批。运行中可展开工具输入和输出，也可停止当前轮次。

## 数据

存储方式对齐 Codex：配置与密钥用文件，会话历史用 SQLite。

| 文件 | 内容 |
|------|------|
| `.zerok/config.toml` | 模型提供商等非密钥配置 |
| `.zerok/auth.json` | 提供商 API 密钥（权限 `0600`） |
| `.zerok/zerok.sqlite` | 工作区、任务记录、Claude SDK transcript |

- 浏览器 / `bun run dev`：写在项目旁的 `.zerok/`。
- 桌面端：写在 `~/Library/Application Support/ZeroK/data/.zerok/`。

旧版 SQLite 里的提供商配置会在启动时自动迁移到 `config.toml` 与 `auth.json`。Claude SDK 执行时的工作副本放在临时目录。Codex 任务的会话由 Codex 在本机保存，ZeroK 保存其会话标识用于续聊。旧版 JSON 任务记录会自动导入。查询接口不会返回 API 密钥。

服务只监听 `127.0.0.1`，一次运行一个任务。批准的终端命令以启动服务的用户身份执行。桌面端退出应用时会一并停止本地服务。

## 构建

```bash
bun run check
bun run build
bun run start        # 浏览器生产模式
bun run start:app    # Electron 加载 dist
bun run pack         # 生成本地 .app 目录（release/）
bun run dist         # 生成 macOS 安装包
```

打包后的应用仍会调用本机 Node.js 22.13+（通过 `tsx`）来运行本地服务。`node:sqlite` 不能用 Bun 运行时执行。

如果 `bun install` 后 Electron 二进制不完整，可再执行一次 `bun run postinstall`。
