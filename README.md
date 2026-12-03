# ZeroK · Agent 工作台

ZeroK 是支持多个项目目录的本地编码工作台。任务可以使用 Claude Agent SDK 或 Codex SDK 执行。

## 本地运行

需要 Node.js 22.13+（使用 `node:sqlite`）和 Bun。

```bash
bun install --frozen-lockfile
bun run dev
```

打开 [http://127.0.0.1:5173](http://127.0.0.1:5173)。Claude Agent 使用页面中的模型提供商，也可以复制 `.env.example` 为 `.env` 并设置 `ANTHROPIC_API_KEY`。Codex 使用运行 ZeroK 服务的用户已有的 Codex 登录和模型配置，也可通过 `OPENAI_API_KEY` 配置 API 密钥。默认工作区是 ZeroK 项目目录，也可以通过 `AGENT_WORKSPACE` 指定。

## Claude 模型提供商

1. 打开「模型提供商」→「添加提供商」。可选 Anthropic、DeepSeek、智谱 GLM、MiniMax、OpenRouter、Ollama 预设，也可输入自己的 Base URL、认证方式和模型 ID（每行一个）。
2. 保存后，从输入框底部选择提供商和模型。下一轮会沿用当前任务的上下文，并发往新选的提供商。

Base URL 必须提供 Anthropic Messages API。仅提供 OpenAI Chat Completions 格式的接口，需要通过 Anthropic 兼容网关接入。使用文件和终端工具时请选择支持工具调用的模型。

## 使用

- **添加和切换项目：** 打开「工作区」，输入本机项目目录的绝对路径，点击「添加工作区」。添加后可以在左侧直接切换项目，无需重启。各项目的任务记录独立显示，续聊仍在原项目目录中执行。
- **开始任务：** 点击「新建任务」，选择 Claude Agent 或 Codex，输入问题或选用页面上的任务模板。`Enter` 发送，`Shift+Enter` 换行。任务创建后会使用同一个框架续聊。
- **继续任务：** 从左侧任务记录选择会话。`Cmd/Ctrl+K` 搜索任务，`Alt+N` 新建任务。
- **选择权限：** Claude 的「需要审批」会在编辑、写入文件或执行终端命令前请求确认，「只读模式」提供只读工具。Codex 默认使用只读模式，也可以选择工作区写入。工作区写入允许 Codex 在沙盒允许的范围内执行命令和修改文件，期间不会逐条弹出审批。运行中可展开工具输入和输出，也可停止当前轮次。

## 数据

项目目录、任务记录、模型配置及 Claude SDK 会话写入 `.zerok/zerok.sqlite`。Claude SDK 执行时的工作副本放在临时目录。Codex 任务的会话由 Codex 在本机保存，ZeroK 保存其会话标识用于续聊。旧版 JSON 任务记录会自动导入，旧 Claude 会话在首次续聊时导入 SQLite。网页提交的 Claude 提供商 API 密钥由服务端保存在本地数据库中，查询接口不会返回密钥。

服务只监听 `127.0.0.1`，一次运行一个任务。批准的终端命令以启动服务的用户身份执行。

## 构建

```bash
bun run check
bun run build
bun run start
```
