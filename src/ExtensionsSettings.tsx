import { Blocks, Pencil, Plus, Puzzle, Trash2, Wrench } from "lucide-react";
import { useEffect, useState, type FormEvent } from "react";
import {
  defaultMcpConfig, defaultSkillsConfig, normalizeMcpConfig, normalizeSkillsConfig, parseArgsInput,
  type McpConfigFile, type McpServerEntry, type McpTransport, type SkillEntry, type SkillsConfigFile,
} from "../shared/extensions";
import { get, post } from "./api";

const mcpNamePattern = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/;

function newId() {
  return crypto.randomUUID();
}

function emptyMcp(): Omit<McpServerEntry, "id"> {
  return { name: "", transport: "stdio", command: "", args: [], url: "", enabled: true };
}

function emptySkill(): Omit<SkillEntry, "id"> {
  return { name: "", description: "", path: "", enabled: true };
}

export function McpSettingsSection() {
  const [config, setConfig] = useState<McpConfigFile>(defaultMcpConfig);
  const [draft, setDraft] = useState(emptyMcp);
  const [argsText, setArgsText] = useState("");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [query, setQuery] = useState("");

  useEffect(() => {
    let cancelled = false;
    get<McpConfigFile>("/mcp")
      .then((next) => { if (!cancelled) setConfig(normalizeMcpConfig(next)); })
      .catch((failure) => { if (!cancelled) setError(failure instanceof Error ? failure.message : "无法加载 MCP 配置。"); });
    return () => { cancelled = true; };
  }, []);

  const filtered = config.servers.filter((server) => {
    const needle = query.trim().toLowerCase();
    if (!needle) return true;
    return server.name.toLowerCase().includes(needle) || server.command.toLowerCase().includes(needle) || server.url.toLowerCase().includes(needle);
  });

  async function save(next: McpConfigFile) {
    setBusy(true);
    setError("");
    try {
      const saved = normalizeMcpConfig(await (await post("/mcp", next, "PUT")).json());
      setConfig(saved);
      setDraft(emptyMcp());
      setArgsText("");
      setEditingId(null);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "无法保存 MCP 配置。");
    } finally {
      setBusy(false);
    }
  }

  function startEdit(server: McpServerEntry) {
    setEditingId(server.id);
    setDraft({
      name: server.name,
      transport: server.transport,
      command: server.command,
      args: server.args,
      url: server.url,
      enabled: server.enabled,
    });
    setArgsText(server.args.join(" "));
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    const name = draft.name.trim();
    if (!name) {
      setError("请填写 MCP 名称。");
      return;
    }
    if (!mcpNamePattern.test(name)) {
      setError("MCP 名称需以字母或数字开头，只能包含字母、数字、点、下划线和连字符。");
      return;
    }
    const entry: McpServerEntry = {
      id: editingId ?? newId(),
      name,
      transport: draft.transport,
      command: draft.command.trim(),
      args: parseArgsInput(argsText),
      url: draft.url.trim(),
      enabled: draft.enabled,
    };
    const without = config.servers.filter((server) => server.id !== entry.id && server.name !== entry.name);
    void save({ servers: [...without, entry] });
  }

  return (
    <section className="settings-block settings-extensions">
      <div className="extensions-toolbar">
        <label className="archived-search">
          <Puzzle size={14} />
          <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="搜索 MCP…" aria-label="搜索 MCP" />
        </label>
      </div>
      <div className="extensions-heading">
        <span>已配置 {filtered.length}</span>
      </div>
      {error && <p className="archived-error" role="alert">{error}</p>}
      <div className="extensions-list">
        {filtered.length === 0 ? (
          <div className="archived-empty"><Puzzle size={18} /><span>还没有 MCP 服务器</span></div>
        ) : filtered.map((server) => (
          <div className="extensions-row" key={server.id}>
            <div className="extensions-row-copy">
              <strong>{server.name}</strong>
              <span>
                {server.transport === "stdio"
                  ? `${server.command}${server.args.length ? ` ${server.args.join(" ")}` : ""}`
                  : server.url}
              </span>
            </div>
            <div className="extensions-row-actions">
              <label className="extensions-toggle">
                <input type="checkbox" checked={server.enabled} disabled={busy}
                  onChange={() => void save({
                    servers: config.servers.map((item) => item.id === server.id ? { ...item, enabled: !item.enabled } : item),
                  })} />
                <span>{server.enabled ? "已启用" : "已停用"}</span>
              </label>
              <button type="button" className="icon-button" aria-label={`编辑 ${server.name}`} disabled={busy} onClick={() => startEdit(server)}>
                <Pencil size={14} />
              </button>
              <button type="button" className="icon-button" aria-label={`删除 ${server.name}`} disabled={busy}
                onClick={() => {
                  if (!window.confirm(`确定删除 MCP「${server.name}」？`)) return;
                  void save({ servers: config.servers.filter((item) => item.id !== server.id) });
                }}>
                <Trash2 size={14} />
              </button>
            </div>
          </div>
        ))}
      </div>

      <form className="extensions-form" onSubmit={submit}>
        <h3><Plus size={16} /> {editingId ? "编辑 MCP" : "添加 MCP"}</h3>
        <label>名称
          <input required maxLength={64} value={draft.name} disabled={busy}
            onChange={(event) => setDraft((current) => ({ ...current, name: event.target.value }))}
            placeholder="例如：filesystem" />
        </label>
        <label>传输方式
          <select value={draft.transport} disabled={busy}
            onChange={(event) => setDraft((current) => ({ ...current, transport: event.target.value as McpTransport }))}>
            <option value="stdio">stdio（本地命令）</option>
            <option value="sse">SSE</option>
            <option value="http">HTTP</option>
          </select>
        </label>
        {draft.transport === "stdio" ? (
          <>
            <label>命令
              <input required value={draft.command} disabled={busy}
                onChange={(event) => setDraft((current) => ({ ...current, command: event.target.value }))}
                placeholder="例如：npx" />
            </label>
            <label>参数
              <input value={argsText} disabled={busy} onChange={(event) => setArgsText(event.target.value)}
                placeholder='例如：-y @modelcontextprotocol/server-filesystem /tmp' />
            </label>
          </>
        ) : (
          <label>URL
            <input required type="url" value={draft.url} disabled={busy}
              onChange={(event) => setDraft((current) => ({ ...current, url: event.target.value }))}
              placeholder="https://example.com/mcp" />
          </label>
        )}
        <div className="extensions-form-actions">
          {editingId && (
            <button type="button" className="secondary-button" disabled={busy}
              onClick={() => { setEditingId(null); setDraft(emptyMcp()); setArgsText(""); }}>
              取消编辑
            </button>
          )}
          <button type="submit" className="primary-button" disabled={busy}>
            {editingId ? "保存修改" : "添加"}
          </button>
        </div>
      </form>
    </section>
  );
}

export function SkillsSettingsSection() {
  const [config, setConfig] = useState<SkillsConfigFile>(defaultSkillsConfig);
  const [draft, setDraft] = useState(emptySkill);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [query, setQuery] = useState("");

  useEffect(() => {
    let cancelled = false;
    get<SkillsConfigFile>("/skills")
      .then((next) => { if (!cancelled) setConfig(normalizeSkillsConfig(next)); })
      .catch((failure) => { if (!cancelled) setError(failure instanceof Error ? failure.message : "无法加载 Skills 配置。"); });
    return () => { cancelled = true; };
  }, []);

  const filtered = config.skills.filter((skill) => {
    const needle = query.trim().toLowerCase();
    if (!needle) return true;
    return skill.name.toLowerCase().includes(needle)
      || skill.description.toLowerCase().includes(needle)
      || skill.path.toLowerCase().includes(needle);
  });

  async function save(next: SkillsConfigFile) {
    setBusy(true);
    setError("");
    try {
      const saved = normalizeSkillsConfig(await (await post("/skills", next, "PUT")).json());
      setConfig(saved);
      setDraft(emptySkill());
      setEditingId(null);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "无法保存 Skills 配置。");
    } finally {
      setBusy(false);
    }
  }

  function startEdit(skill: SkillEntry) {
    setEditingId(skill.id);
    setDraft({
      name: skill.name,
      description: skill.description,
      path: skill.path,
      enabled: skill.enabled,
    });
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    const name = draft.name.trim();
    if (!name) {
      setError("请填写技能名称。");
      return;
    }
    const entry: SkillEntry = {
      id: editingId ?? newId(),
      name,
      description: draft.description.trim(),
      path: draft.path.trim(),
      enabled: draft.enabled,
    };
    const without = config.skills.filter((skill) => skill.id !== entry.id && skill.name !== entry.name);
    void save({ ...config, skills: [...without, entry] });
  }

  return (
    <section className="settings-block settings-extensions">
      <div className="settings-rows extensions-mode-row">
        <div className="settings-row">
          <div className="settings-row-copy">
            <strong>启用方式</strong>
            <span>控制 Claude Agent 如何加载 Skills。</span>
          </div>
          <div className="settings-row-control">
            <select aria-label="Skills 启用方式" value={config.mode} disabled={busy}
              onChange={(event) => void save({
                ...config,
                mode: event.target.value as SkillsConfigFile["mode"],
              })}>
              <option value="selected">仅启用列表中勾选的</option>
              <option value="all">启用全部已发现技能</option>
              <option value="none">关闭 Skills</option>
            </select>
          </div>
        </div>
      </div>

      <div className="extensions-toolbar">
        <label className="archived-search">
          <Blocks size={14} />
          <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="搜索技能…" aria-label="搜索技能" />
        </label>
      </div>
      <div className="extensions-heading">
        <span>已配置 {filtered.length}</span>
      </div>
      {error && <p className="archived-error" role="alert">{error}</p>}
      <div className="extensions-list">
        {filtered.length === 0 ? (
          <div className="archived-empty"><Blocks size={18} /><span>还没有 Skills</span></div>
        ) : filtered.map((skill) => (
          <div className="extensions-row" key={skill.id}>
            <div className="extensions-row-copy">
              <strong>{skill.name}</strong>
              <span>{skill.description || skill.path || "未填写说明"}</span>
            </div>
            <div className="extensions-row-actions">
              <label className="extensions-toggle">
                <input type="checkbox" checked={skill.enabled} disabled={busy || config.mode !== "selected"}
                  onChange={() => void save({
                    ...config,
                    skills: config.skills.map((item) => item.id === skill.id ? { ...item, enabled: !item.enabled } : item),
                  })} />
                <span>{skill.enabled ? "已启用" : "已停用"}</span>
              </label>
              <button type="button" className="icon-button" aria-label={`编辑 ${skill.name}`} disabled={busy} onClick={() => startEdit(skill)}>
                <Pencil size={14} />
              </button>
              <button type="button" className="icon-button" aria-label={`删除 ${skill.name}`} disabled={busy}
                onClick={() => {
                  if (!window.confirm(`确定删除技能「${skill.name}」？`)) return;
                  void save({ ...config, skills: config.skills.filter((item) => item.id !== skill.id) });
                }}>
                <Trash2 size={14} />
              </button>
            </div>
          </div>
        ))}
      </div>

      <form className="extensions-form" onSubmit={submit}>
        <h3><Plus size={16} /> {editingId ? "编辑技能" : "添加技能"}</h3>
        <label>名称
          <input required maxLength={80} value={draft.name} disabled={busy}
            onChange={(event) => setDraft((current) => ({ ...current, name: event.target.value }))}
            placeholder="与 SKILL.md 中的 name 一致" />
        </label>
        <label>说明
          <input maxLength={200} value={draft.description} disabled={busy}
            onChange={(event) => setDraft((current) => ({ ...current, description: event.target.value }))}
            placeholder="可选，方便在列表里辨认" />
        </label>
        <label>本地路径
          <input value={draft.path} disabled={busy}
            onChange={(event) => setDraft((current) => ({ ...current, path: event.target.value }))}
            placeholder="可选，技能目录的绝对路径" />
        </label>
        <div className="extensions-form-actions">
          {editingId && (
            <button type="button" className="secondary-button" disabled={busy}
              onClick={() => { setEditingId(null); setDraft(emptySkill()); }}>
              取消编辑
            </button>
          )}
          <button type="submit" className="primary-button" disabled={busy}>
            {editingId ? "保存修改" : "添加"}
          </button>
        </div>
      </form>
      <p className="extensions-note">
        <Wrench size={14} />
        Skills 名称需能被 Claude Agent 发现；自定义目录请放到项目或用户技能目录，或保留路径备忘。
      </p>
    </section>
  );
}
