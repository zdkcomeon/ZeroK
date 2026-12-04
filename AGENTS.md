# ZeroK Agent 约定

面向在本仓库工作的编码助手。改功能前先读这里，尤其是配置与持久化相关改动。

## 配置优先写入本地配置文件

用户可感知、需要跨重启保留的设置，**优先持久化到本机配置文件**，不要只写在浏览器 `localStorage`、内存或临时状态里。

### 权威存储

| 位置 | 用途 |
|------|------|
| `.zerok/config.toml` | 非密钥配置：模型提供商列表、`[ui]` 外观偏好（主题、字体、字号、侧栏宽度）、`[permissions]` 工具白名单/黑名单等 |
| `.zerok/profile.json` | 用户资料：昵称、自定义头像（data URL），文件权限 `0600` |
| `.zerok/auth.json` | 密钥：提供商 API Key 等，文件权限 `0600`，禁止写入 `config.toml` |
| `.zerok/mcp.json` | MCP 服务器列表（名称、传输方式、命令/URL、启用状态），文件权限 `0600` |
| `.zerok/skills.json` | Skills 启用方式（all/selected/none）与自定义技能列表，文件权限 `0600` |
| `.zerok/zerok.sqlite` | 工作区登记、任务/会话历史等结构化数据 |

数据根目录由 `ZEROK_DATA_DIR` 决定；未设置时开发模式用项目旁 `.zerok/`，桌面端用 Application Support 下的数据目录。读写配置统一走 `server/user-config.ts`（或同等封装），不要另起一套路径。

### 必须遵守

1. **新增或修改用户设置**（外观、行为开关、提供商、默认模型偏好等）时，先设计如何落到 `config.toml` / `auth.json` / SQLite，再写 UI。
2. **`localStorage` 只能当缓存**：例如首屏防闪烁、离线兜底。真正保存必须通过服务端 API 写入配置文件；启动时要从服务端加载并覆盖/对齐本地缓存。
3. **密钥与非密钥分离**：密钥只进 `auth.json`；`config.toml` 只放可分享、可进版本说明的非密钥字段。
4. **写配置要整文件合并**：更新某一段（如 `ui` 或 `providers`）时保留其余段落，避免把别的配置冲掉。
5. **改配置语义时同步**：更新读写代码、API、设置页文案，以及本文件或 README 里对应说明。

### 反例

- 只把主题/字体写进 `localStorage`，重启或换 Electron 数据目录后丢失。
- 把 API Key 写进 `config.toml` 或前端可导出的明文配置。
- 新增设置只改 React state，没有后端持久化路径。

## 相关入口

- 配置读写：`server/user-config.ts`
- 外观偏好类型：`shared/preferences.ts`
- 用户资料类型：`shared/profile.ts`
- MCP / Skills 类型：`shared/extensions.ts`
- 偏好 API：`GET/PUT /api/preferences`
- 工具权限名单：`GET/PUT /api/permissions`（`allowlist` / `denylist`，写入 `config.toml` 的 `[permissions]`）
- 资料 API：`GET/PUT /api/profile`
- MCP API：`GET/PUT /api/mcp`；扫描其他工具 `GET /api/mcp/discover`；一键同步 `POST /api/mcp/import`
- Skills API：`GET/PUT /api/skills`；扫描其他工具 `GET /api/skills/discover`；一键同步 `POST /api/skills/import`
- 上下文用量：`GET /api/context-usage?workspaceId=&threadId=&draft=`（字符启发式估算；前端 Composer 圆环入口）
- 上下文用量类型：`shared/context-usage.ts`；估算实现：`server/context-usage.ts`；面板：`src/ContextUsage.tsx`
- MCP 扫描实现：`server/mcp-discover.ts`（Cursor / Claude Desktop / Claude Code / VS Code / Copilot / Windsurf）
- Skills 扫描实现：`server/skills-discover.ts`（Claude Code / Cursor / Agents / Codex / Cherry Studio）
- 产品身份提示：`server/zerok-identity.ts`（经 Claude Agent SDK `systemPrompt.append` 注入）
- 运行时：仅 Claude Agent SDK（`server/agent.ts`）；已移除 Codex SDK
- 前端缓存与应用：`src/theme.ts`、`src/profile.ts`、设置页 `src/SettingsPanel.tsx`、`src/ExtensionsSettings.tsx`
