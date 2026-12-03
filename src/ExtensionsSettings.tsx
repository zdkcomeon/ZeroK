import { Blocks, Download, LoaderCircle, Pencil, Plus, Puzzle, RefreshCw, Trash2, Wrench } from "lucide-react";
import { useEffect, useMemo, useState, type FormEvent } from "react";
import {
  defaultMcpConfig, defaultSkillsConfig, normalizeMcpConfig, normalizeSkillsConfig, parseArgsInput,
  type DiscoveredMcpServer, type DiscoveredSkill, type McpConfigFile, type McpDiscoverResult, type McpServerEntry,
  type McpTransport, type SkillDiscoverResult, type SkillEntry, type SkillsConfigFile,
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

function mcpSummary(server: Pick<McpServerEntry, "transport" | "command" | "args" | "url">) {
  return server.transport === "stdio"
    ? `${server.command}${server.args.length ? ` ${server.args.join(" ")}` : ""}`
    : server.url;
}

export function McpSettingsSection() {
  const [config, setConfig] = useState<McpConfigFile>(defaultMcpConfig);
  const [draft, setDraft] = useState(emptyMcp);
  const [argsText, setArgsText] = useState("");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [query, setQuery] = useState("");
  const [discover, setDiscover] = useState<McpDiscoverResult | null>(null);
  const [selectedKeys, setSelectedKeys] = useState<string[]>([]);
  const [scanning, setScanning] = useState(false);
  const [importNote, setImportNote] = useState("");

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

  const importable = useMemo(
    () => (discover?.servers ?? []).filter((server) => selectedKeys.includes(server.key) && !server.alreadyInstalled),
    [discover, selectedKeys],
  );

  async function save(next: McpConfigFile) {
    setBusy(true);
    setError("");
    try {
      const saved = normalizeMcpConfig(await (await post("/mcp", next, "PUT")).json());
      setConfig(saved);
      setDraft(emptyMcp());
      setArgsText("");
      setEditingId(null);
      setDiscover((current) => current ? {
        ...current,
        servers: current.servers.map((server) => ({
          ...server,
          alreadyInstalled: saved.servers.some((item) => item.name === server.name),
        })),
      } : current);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "无法保存 MCP 配置。");
    } finally {
      setBusy(false);
    }
  }

  async function scanExternal() {
    setScanning(true);
    setError("");
    setImportNote("");
    try {
      const result = await get<McpDiscoverResult>("/mcp/discover");
      setDiscover(result);
      setSelectedKeys(result.servers.filter((server) => !server.alreadyInstalled).map((server) => server.key));
      if (result.servers.length === 0) {
        setImportNote("未在本机其他 AI 工具中发现可导入的 MCP。");
      }
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "扫描 MCP 失败。");
    } finally {
      setScanning(false);
    }
  }

  async function syncSelected() {
    if (!importable.length) {
      setImportNote("没有可同步的新 MCP。");
      return;
    }
    setBusy(true);
    setError("");
    setImportNote("");
    try {
      const result = await (await post("/mcp/import", { keys: importable.map((server) => server.key) })).json() as {
        config: McpConfigFile;
        imported: number;
        skipped: number;
      };
      const saved = normalizeMcpConfig(result.config);
      setConfig(saved);
      setDiscover((current) => current ? {
        ...current,
        servers: current.servers.map((server) => ({
          ...server,
          alreadyInstalled: saved.servers.some((item) => item.name === server.name),
        })),
      } : current);
      setSelectedKeys([]);
      setImportNote(result.imported > 0
        ? `已同步 ${result.imported} 个 MCP${result.skipped ? `，跳过 ${result.skipped} 个已存在项` : ""}。`
        : "没有新增 MCP（所选名称已存在）。");
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "同步 MCP 失败。");
    } finally {
      setBusy(false);
    }
  }

  function toggleDiscovered(server: DiscoveredMcpServer) {
    if (server.alreadyInstalled) return;
    setSelectedKeys((current) => current.includes(server.key)
      ? current.filter((key) => key !== server.key)
      : [...current, server.key]);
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
        <button type="button" className="secondary-button extensions-scan-button" disabled={busy || scanning} onClick={() => void scanExternal()}>
          {scanning ? <LoaderCircle size={14} className="spin" /> : <RefreshCw size={14} />}
          {scanning ? "扫描中…" : "扫描其他工具"}
        </button>
      </div>

      {discover && (
        <div className="mcp-discover">
          <div className="mcp-discover-heading">
            <div>
              <strong>扫描结果</strong>
              <span>
                发现 {discover.servers.length} 个，可同步 {discover.servers.filter((server) => !server.alreadyInstalled).length} 个
              </span>
            </div>
            <button type="button" className="primary-button" disabled={busy || importable.length === 0} onClick={() => void syncSelected()}>
              <Download size={14} />
              一键同步{importable.length ? `（${importable.length}）` : ""}
            </button>
          </div>
          <div className="mcp-discover-sources">
            {discover.sources.filter((source) => source.found).map((source) => (
              <span key={source.id} className="mcp-discover-source" title={source.path}>
                {source.label} · {source.error ? "读取失败" : `${source.serverCount} 个`}
              </span>
            ))}
          </div>
          {discover.servers.length === 0 ? (
            <div className="archived-empty"><Puzzle size={16} /><span>没有发现可导入的 MCP</span></div>
          ) : (
            <div className="mcp-discover-list">
              {discover.servers.map((server) => {
                const checked = selectedKeys.includes(server.key);
                return (
                  <label key={server.key} className={`mcp-discover-row${server.alreadyInstalled ? " is-installed" : ""}`}>
                    <input type="checkbox" checked={checked || server.alreadyInstalled} disabled={busy || server.alreadyInstalled}
                      onChange={() => toggleDiscovered(server)} />
                    <div className="extensions-row-copy">
                      <strong>{server.name}<span className="mcp-discover-badge">{server.sourceLabel}</span></strong>
                      <span>{mcpSummary(server)}</span>
                    </div>
                    <em>{server.alreadyInstalled ? "已安装" : server.transport}</em>
                  </label>
                );
              })}
            </div>
          )}
        </div>
      )}

      <div className="extensions-heading">
        <span>已配置 {filtered.length}</span>
      </div>
      {error && <p className="archived-error" role="alert">{error}</p>}
      {importNote && <p className="provider-saved" role="status">{importNote}</p>}
      <div className="extensions-list">
        {filtered.length === 0 ? (
          <div className="archived-empty"><Puzzle size={18} /><span>还没有 MCP 服务器</span></div>
        ) : filtered.map((server) => (
          <div className="extensions-row" key={server.id}>
            <div className="extensions-row-copy">
              <strong>{server.name}</strong>
              <span>{mcpSummary(server)}</span>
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
  const [discover, setDiscover] = useState<SkillDiscoverResult | null>(null);
  const [selectedKeys, setSelectedKeys] = useState<string[]>([]);
  const [scanning, setScanning] = useState(false);
  const [importNote, setImportNote] = useState("");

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

  const importable = useMemo(
    () => (discover?.skills ?? []).filter((skill) => selectedKeys.includes(skill.key) && !skill.alreadyInstalled),
    [discover, selectedKeys],
  );

  async function save(next: SkillsConfigFile) {
    setBusy(true);
    setError("");
    try {
      const saved = normalizeSkillsConfig(await (await post("/skills", next, "PUT")).json());
      setConfig(saved);
      setDraft(emptySkill());
      setEditingId(null);
      setDiscover((current) => current ? {
        ...current,
        skills: current.skills.map((skill) => ({
          ...skill,
          alreadyInstalled: saved.skills.some((item) => item.name === skill.name),
        })),
      } : current);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "无法保存 Skills 配置。");
    } finally {
      setBusy(false);
    }
  }

  async function scanExternal() {
    setScanning(true);
    setError("");
    setImportNote("");
    try {
      const result = await get<SkillDiscoverResult>("/skills/discover");
      setDiscover(result);
      setSelectedKeys(result.skills.filter((skill) => !skill.alreadyInstalled).map((skill) => skill.key));
      if (result.skills.length === 0) {
        setImportNote("未在本机其他 AI 工具中发现可导入的技能。");
      }
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "扫描技能失败。");
    } finally {
      setScanning(false);
    }
  }

  async function syncSelected() {
    if (!importable.length) {
      setImportNote("没有可同步的新技能。");
      return;
    }
    setBusy(true);
    setError("");
    setImportNote("");
    try {
      const result = await (await post("/skills/import", { keys: importable.map((skill) => skill.key) })).json() as {
        config: SkillsConfigFile;
        imported: number;
        skipped: number;
        linked: number;
      };
      const saved = normalizeSkillsConfig(result.config);
      setConfig(saved);
      setDiscover((current) => current ? {
        ...current,
        skills: current.skills.map((skill) => ({
          ...skill,
          alreadyInstalled: saved.skills.some((item) => item.name === skill.name),
        })),
      } : current);
      setSelectedKeys([]);
      const parts = [`已同步 ${result.imported} 个技能`];
      if (result.linked) parts.push(`并链接 ${result.linked} 个到 ~/.claude/skills`);
      if (result.skipped) parts.push(`跳过 ${result.skipped} 个已存在项`);
      setImportNote(`${parts.join("，")}。`);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "同步技能失败。");
    } finally {
      setBusy(false);
    }
  }

  function toggleDiscovered(skill: DiscoveredSkill) {
    if (skill.alreadyInstalled) return;
    setSelectedKeys((current) => current.includes(skill.key)
      ? current.filter((key) => key !== skill.key)
      : [...current, skill.key]);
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
        <button type="button" className="secondary-button extensions-scan-button" disabled={busy || scanning} onClick={() => void scanExternal()}>
          {scanning ? <LoaderCircle size={14} className="spin" /> : <RefreshCw size={14} />}
          {scanning ? "扫描中…" : "扫描其他工具"}
        </button>
      </div>

      {discover && (
        <div className="mcp-discover">
          <div className="mcp-discover-heading">
            <div>
              <strong>扫描结果</strong>
              <span>
                发现 {discover.skills.length} 个，可同步 {discover.skills.filter((skill) => !skill.alreadyInstalled).length} 个
              </span>
            </div>
            <button type="button" className="primary-button" disabled={busy || importable.length === 0} onClick={() => void syncSelected()}>
              <Download size={14} />
              一键同步{importable.length ? `（${importable.length}）` : ""}
            </button>
          </div>
          <div className="mcp-discover-sources">
            {discover.sources.filter((source) => source.found).map((source) => (
              <span key={source.id} className="mcp-discover-source" title={source.path}>
                {source.label} · {source.error ? "读取失败" : `${source.skillCount} 个`}
              </span>
            ))}
          </div>
          {discover.skills.length === 0 ? (
            <div className="archived-empty"><Blocks size={16} /><span>没有发现可导入的技能</span></div>
          ) : (
            <div className="mcp-discover-list">
              {discover.skills.map((skill) => {
                const checked = selectedKeys.includes(skill.key);
                return (
                  <label key={skill.key} className={`mcp-discover-row${skill.alreadyInstalled ? " is-installed" : ""}`}>
                    <input type="checkbox" checked={checked || skill.alreadyInstalled} disabled={busy || skill.alreadyInstalled}
                      onChange={() => toggleDiscovered(skill)} />
                    <div className="extensions-row-copy">
                      <strong>{skill.name}<span className="mcp-discover-badge">{skill.sourceLabel}</span></strong>
                      <span>{skill.description || skill.path}</span>
                    </div>
                    <em>{skill.alreadyInstalled ? "已安装" : "SKILL.md"}</em>
                  </label>
                );
              })}
            </div>
          )}
        </div>
      )}

      <div className="extensions-heading">
        <span>已配置 {filtered.length}</span>
      </div>
      {error && <p className="archived-error" role="alert">{error}</p>}
      {importNote && <p className="provider-saved" role="status">{importNote}</p>}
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
        一键同步会写入技能列表；若技能不在 Claude 用户目录，会尝试链接到 ~/.claude/skills，便于 Agent 发现。
      </p>
    </section>
  );
}
