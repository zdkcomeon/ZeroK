import {
  Archive, Blocks, Cable, Camera, LoaderCircle, MoreHorizontal, Palette, Puzzle, Search,
  ShieldCheck, SlidersHorizontal, UserRound, X,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  defaultPermissionRules, normalizePermissionRules, type PermissionRules,
} from "../shared/permissions";
import { type ThreadSummary, type Workspace } from "../shared/protocol";
import type { ProviderInput, ProviderProfile } from "../shared/providers";
import { get, post } from "./api";
import { McpSettingsSection, SkillsSettingsSection } from "./ExtensionsSettings";
import { ProvidersSettingsSection } from "./ProviderSettings";
import {
  compressAvatarFile, maxNicknameLength, profileDisplayName, profileInitial, readProfileCache, subscribeProfile,
  updateProfile, type UserProfile,
} from "./profile";
import {
  applyPreferences, fontFamilyLabels, fontSizeLabels, preferencesStorageKey, readPreferences, themeLabels,
  updatePreferences, type AppPreferences, type FontFamily, type FontSize, type Theme,
} from "./theme";

export type SettingsSection = "profile" | "general" | "appearance" | "permissions" | "archived" | "providers" | "mcp" | "skills";

interface NavItem {
  id: SettingsSection;
  label: string;
  icon: typeof Palette;
  group: string;
}

const navItems: NavItem[] = [
  { id: "profile", label: "我的信息", icon: UserRound, group: "账户" },
  { id: "general", label: "常规", icon: SlidersHorizontal, group: "应用" },
  { id: "appearance", label: "外观", icon: Palette, group: "应用" },
  { id: "permissions", label: "工具权限", icon: ShieldCheck, group: "应用" },
  { id: "archived", label: "已归档的聊天", icon: Archive, group: "数据与隐私" },
  { id: "providers", label: "模型提供商", icon: Cable, group: "集成" },
  { id: "mcp", label: "MCP", icon: Puzzle, group: "集成" },
  { id: "skills", label: "技能", icon: Blocks, group: "集成" },
];

function patternsToText(patterns: string[]) {
  return patterns.join("\n");
}

function textToPatterns(value: string) {
  return value.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
}

interface Props {
  open: boolean;
  close: () => void;
  initialSection?: SettingsSection;
  providers: ProviderProfile[];
  selectedProviderId?: string;
  chooseProvider?: (profile: ProviderProfile) => void;
  saveProvider: (input: ProviderInput, id?: string) => Promise<ProviderProfile>;
  removeProvider: (id: string) => Promise<void>;
  workspaces: Workspace[];
  listArchived: (workspaceId: string) => Promise<ThreadSummary[]>;
  unarchiveThreads: (workspaceId: string, ids: string[]) => Promise<void>;
  removeThreads: (workspaceId: string, ids: string[]) => Promise<void>;
}

function SettingsRow({
  label,
  description,
  control,
}: {
  label: string;
  description: string;
  control: ReactNode;
}) {
  return (
    <div className="settings-row">
      <div className="settings-row-copy">
        <strong>{label}</strong>
        <span>{description}</span>
      </div>
      <div className="settings-row-control">{control}</div>
    </div>
  );
}

function formatArchivedAt(value: number) {
  const date = new Date(value);
  const hours = date.getHours();
  const minutes = String(date.getMinutes()).padStart(2, "0");
  return `${date.getFullYear()}年${date.getMonth() + 1}月${date.getDate()}日, ${hours}:${minutes}`;
}

export function SettingsPanel({
  open, close, initialSection, providers, selectedProviderId, chooseProvider, saveProvider, removeProvider,
  workspaces, listArchived, unarchiveThreads, removeThreads,
}: Props) {
  const [preferences, setPreferences] = useState<AppPreferences>(readPreferences);
  const [profile, setProfile] = useState<UserProfile>(readProfileCache);
  const [nicknameDraft, setNicknameDraft] = useState(() => readProfileCache().nickname);
  const [profileBusy, setProfileBusy] = useState(false);
  const [profileError, setProfileError] = useState("");
  const [section, setSection] = useState<SettingsSection>(initialSection ?? "appearance");
  const [query, setQuery] = useState("");
  const [archiveQuery, setArchiveQuery] = useState("");
  const [projectFilter, setProjectFilter] = useState("all");
  const [archivedByWorkspace, setArchivedByWorkspace] = useState<Record<string, ThreadSummary[]>>({});
  const [archiveLoading, setArchiveLoading] = useState(false);
  const [archiveError, setArchiveError] = useState("");
  const [busyIds, setBusyIds] = useState<string[]>([]);
  const [groupMenuId, setGroupMenuId] = useState<string | null>(null);
  const [permissionRules, setPermissionRules] = useState<PermissionRules>(() => ({
    ...defaultPermissionRules,
    allowlist: [],
    denylist: [],
  }));
  const [allowlistDraft, setAllowlistDraft] = useState("");
  const [denylistDraft, setDenylistDraft] = useState("");
  const [permissionsBusy, setPermissionsBusy] = useState(false);
  const [permissionsError, setPermissionsError] = useState("");
  const [permissionsNotice, setPermissionsNotice] = useState("");
  const avatarInput = useRef<HTMLInputElement>(null);
  const listArchivedRef = useRef(listArchived);
  listArchivedRef.current = listArchived;
  const workspaceKey = workspaces.map((workspace) => workspace.id).join(",");

  useEffect(() => {
    if (!open) return;
    const cached = readProfileCache();
    setPreferences(readPreferences());
    setProfile(cached);
    setNicknameDraft(cached.nickname);
    setProfileError("");
    setQuery("");
    setSection(initialSection ?? "appearance");
    setArchiveQuery("");
    setProjectFilter("all");
    setGroupMenuId(null);
    setPermissionsError("");
    setPermissionsNotice("");
  }, [open, initialSection]);

  useEffect(() => {
    if (!open || section !== "permissions") return;
    let cancelled = false;
    setPermissionsBusy(true);
    setPermissionsError("");
    void get<PermissionRules>("/permissions").then((rules) => {
      if (cancelled) return;
      const normalized = normalizePermissionRules(rules);
      setPermissionRules(normalized);
      setAllowlistDraft(patternsToText(normalized.allowlist));
      setDenylistDraft(patternsToText(normalized.denylist));
    }).catch((failure) => {
      if (cancelled) return;
      setPermissionsError(failure instanceof Error ? failure.message : "无法加载权限规则。");
    }).finally(() => {
      if (!cancelled) setPermissionsBusy(false);
    });
    return () => { cancelled = true; };
  }, [open, section]);

  async function savePermissionRules() {
    setPermissionsBusy(true);
    setPermissionsError("");
    setPermissionsNotice("");
    try {
      const next = normalizePermissionRules({
        allowlist: textToPatterns(allowlistDraft),
        denylist: textToPatterns(denylistDraft),
      });
      const response = await post("/permissions", next, "PUT");
      const saved = normalizePermissionRules(await response.json());
      setPermissionRules(saved);
      setAllowlistDraft(patternsToText(saved.allowlist));
      setDenylistDraft(patternsToText(saved.denylist));
      setPermissionsNotice("权限规则已保存。");
    } catch (failure) {
      setPermissionsError(failure instanceof Error ? failure.message : "无法保存权限规则。");
    } finally {
      setPermissionsBusy(false);
    }
  }

  useEffect(() => subscribeProfile((next) => {
    setProfile(next);
    setNicknameDraft(next.nickname);
  }), []);

  useEffect(() => {
    if (!open) return;
    const sync = (event: StorageEvent) => {
      if (event.key === preferencesStorageKey || event.key === null) {
        const next = readPreferences();
        setPreferences(next);
        applyPreferences(next);
      }
    };
    const systemTheme = matchMedia("(prefers-color-scheme: dark)");
    const onSystemTheme = () => {
      if (readPreferences().theme === "system") applyPreferences();
    };
    window.addEventListener("storage", sync);
    systemTheme.addEventListener("change", onSystemTheme);
    return () => {
      window.removeEventListener("storage", sync);
      systemTheme.removeEventListener("change", onSystemTheme);
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        close();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, close]);

  useEffect(() => {
    if (!open || section !== "archived") return;
    let cancelled = false;
    setArchiveLoading(true);
    setArchiveError("");
    Promise.all(workspaces.map(async (workspace) => {
      const records = await listArchivedRef.current(workspace.id);
      return [workspace.id, records] as const;
    }))
      .then((entries) => {
        if (cancelled) return;
        setArchivedByWorkspace(Object.fromEntries(entries));
      })
      .catch((error) => {
        if (!cancelled) {
          setArchiveError(error instanceof Error ? error.message : "无法加载已归档聊天。");
        }
      })
      .finally(() => {
        if (!cancelled) setArchiveLoading(false);
      });
    return () => { cancelled = true; };
  }, [open, section, workspaceKey, workspaces]);

  useEffect(() => {
    if (!groupMenuId) return;
    const onPointer = () => setGroupMenuId(null);
    window.addEventListener("mousedown", onPointer);
    return () => window.removeEventListener("mousedown", onPointer);
  }, [groupMenuId]);

  const filteredNav = useMemo(() => {
    const needle = query.trim().toLowerCase();
    if (!needle) return navItems;
    return navItems.filter((item) => item.label.toLowerCase().includes(needle) || item.group.toLowerCase().includes(needle));
  }, [query]);

  const groups = useMemo(() => {
    const map = new Map<string, NavItem[]>();
    for (const item of filteredNav) {
      const list = map.get(item.group) ?? [];
      list.push(item);
      map.set(item.group, list);
    }
    return [...map.entries()];
  }, [filteredNav]);

  const archiveGroups = useMemo(() => {
    const needle = archiveQuery.trim().toLowerCase();
    return workspaces
      .filter((workspace) => projectFilter === "all" || workspace.id === projectFilter)
      .map((workspace) => {
        const tasks = (archivedByWorkspace[workspace.id] ?? [])
          .filter((task) => !needle || task.title.toLowerCase().includes(needle))
          .sort((a, b) => b.updatedAt - a.updatedAt);
        return { workspace, tasks };
      })
      .filter(({ tasks }) => tasks.length > 0);
  }, [workspaces, archivedByWorkspace, archiveQuery, projectFilter]);

  function change(patch: Partial<AppPreferences>) {
    setPreferences(updatePreferences(patch));
  }

  async function saveProfile(patch: Partial<UserProfile>) {
    setProfileBusy(true);
    setProfileError("");
    try {
      const next = await updateProfile(patch);
      setProfile(next);
      setNicknameDraft(next.nickname);
    } catch (error) {
      setProfileError(error instanceof Error ? error.message : "无法保存我的信息。");
    } finally {
      setProfileBusy(false);
    }
  }

  async function onAvatarSelected(file: File | undefined) {
    if (!file) return;
    setProfileBusy(true);
    setProfileError("");
    try {
      const avatarDataUrl = await compressAvatarFile(file);
      await saveProfile({ avatarDataUrl });
    } catch (error) {
      setProfileError(error instanceof Error ? error.message : "无法更新头像。");
      setProfileBusy(false);
    }
  }

  async function runTaskAction(workspaceId: string, ids: string[], action: "unarchive" | "remove") {
    if (!ids.length) return;
    setBusyIds((current) => [...new Set([...current, ...ids])]);
    setArchiveError("");
    try {
      if (action === "unarchive") await unarchiveThreads(workspaceId, ids);
      else await removeThreads(workspaceId, ids);
      setArchivedByWorkspace((current) => ({
        ...current,
        [workspaceId]: (current[workspaceId] ?? []).filter((task) => !ids.includes(task.id)),
      }));
    } catch (error) {
      setArchiveError(error instanceof Error ? error.message : action === "unarchive" ? "无法取消归档。" : "无法删除任务。");
    } finally {
      setBusyIds((current) => current.filter((id) => !ids.includes(id)));
      setGroupMenuId(null);
    }
  }

  if (!open) return null;

  const active = navItems.find((item) => item.id === section) ?? navItems[0];

  return (
    <div className="settings-scrim" onMouseDown={close}>
      <div
        className="settings-page"
        role="dialog"
        aria-modal="true"
        aria-labelledby="settings-title"
        onMouseDown={(event) => event.stopPropagation()}
      >
      <aside className="settings-nav">
        <div className="settings-nav-top">
          <button type="button" className="icon-button settings-close" aria-label="关闭设置" onClick={close}>
            <X size={18} />
          </button>
          <label className="settings-search">
            <Search size={14} />
            <input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="搜索"
              aria-label="搜索设置"
            />
          </label>
        </div>

        <nav className="settings-nav-list" aria-label="设置分类">
          {groups.length === 0 ? (
            <p className="settings-nav-empty">没有匹配的设置</p>
          ) : groups.map(([group, items]) => (
            <div className="settings-nav-group" key={group}>
              <div className="settings-nav-group-label">{group}</div>
              {items.map((item) => {
                const Icon = item.icon;
                return (
                  <button
                    key={item.id}
                    type="button"
                    className={`settings-nav-item${section === item.id ? " is-active" : ""}`}
                    aria-current={section === item.id ? "page" : undefined}
                    onClick={() => setSection(item.id)}
                  >
                    <Icon size={15} />
                    <span>{item.label}</span>
                  </button>
                );
              })}
            </div>
          ))}
        </nav>
      </aside>

      <main className="settings-main">
        <div className="settings-crumb">
          <span>设置</span>
          <span aria-hidden="true">/</span>
          <strong id="settings-title">{active.label}</strong>
        </div>
        <header className="settings-main-header">
          <h2>{active.label}</h2>
          <p>
            {section === "profile" && "自定义昵称和头像，显示在侧栏「我的」里。"}
            {section === "appearance" && "调整主题与文字显示。"}
            {section === "general" && "通用应用偏好。"}
            {section === "permissions" && "配置工具审批级别相关的命令白名单与黑名单。"}
            {section === "archived" && "查找已归档的聊天，并恢复你想继续使用的聊天。"}
            {section === "providers" && "管理 Claude Agent 使用的模型提供商。"}
            {section === "mcp" && "配置本地或远程 MCP 服务器，供 Claude Agent 调用。"}
            {section === "skills" && "管理 Skills 启用方式与自定义技能列表。"}
          </p>
        </header>

        {section === "profile" && (
          <section className="settings-block">
            <h3>详细信息</h3>
            {profileError && <p className="archived-error" role="alert">{profileError}</p>}
            <div className="settings-rows">
              <div className="settings-row profile-avatar-row">
                <div className="settings-row-copy">
                  <strong>头像</strong>
                  <span>支持上传本地图片，会自动压缩后保存在本机配置里。</span>
                </div>
                <div className="profile-avatar-controls">
                  <div className="profile-avatar-preview" aria-hidden="true">
                    {profile.avatarDataUrl
                      ? <img src={profile.avatarDataUrl} alt="" />
                      : <span>{profileInitial(profile)}</span>}
                  </div>
                  <input
                    ref={avatarInput}
                    type="file"
                    accept="image/*"
                    hidden
                    onChange={(event) => {
                      const file = event.target.files?.[0];
                      event.target.value = "";
                      void onAvatarSelected(file);
                    }}
                  />
                  <button type="button" className="settings-link-button" disabled={profileBusy}
                    onClick={() => avatarInput.current?.click()}>
                    <Camera size={14} />
                    上传头像
                  </button>
                  {profile.avatarDataUrl && (
                    <button type="button" className="settings-link-button is-quiet" disabled={profileBusy}
                      onClick={() => void saveProfile({ avatarDataUrl: "" })}>
                      恢复默认
                    </button>
                  )}
                </div>
              </div>
              <SettingsRow
                label="昵称"
                description="显示在侧栏「我的」入口，最多 24 个字。"
                control={(
                  <input
                    className="profile-nickname-input"
                    aria-label="昵称"
                    maxLength={maxNicknameLength}
                    value={nicknameDraft}
                    disabled={profileBusy}
                    placeholder="例如：shan"
                    onChange={(event) => setNicknameDraft(event.target.value.slice(0, maxNicknameLength))}
                    onBlur={() => {
                      if (nicknameDraft.trim() === profile.nickname) return;
                      void saveProfile({ nickname: nicknameDraft });
                    }}
                    onKeyDown={(event) => {
                      if (event.key === "Enter") {
                        event.preventDefault();
                        (event.currentTarget as HTMLInputElement).blur();
                      }
                    }}
                  />
                )}
              />
              <SettingsRow
                label="预览"
                description="侧栏里会这样显示你的信息。"
                control={(
                  <div className="profile-preview-chip">
                    <span className="profile-avatar-preview is-small" aria-hidden="true">
                      {profile.avatarDataUrl
                        ? <img src={profile.avatarDataUrl} alt="" />
                        : <span>{profileInitial({ ...profile, nickname: nicknameDraft })}</span>}
                    </span>
                    <strong>{profileDisplayName({ ...profile, nickname: nicknameDraft })}</strong>
                  </div>
                )}
              />
            </div>
          </section>
        )}

        {section === "appearance" && (
          <section className="settings-block">
            <h3>显示</h3>
            <div className="settings-rows">
              <SettingsRow
                label="主题"
                description="选择白天、黑夜，或跟随系统外观。"
                control={(
                  <select aria-label="主题" value={preferences.theme}
                    onChange={(event) => change({ theme: event.target.value as Theme })}>
                    {(Object.keys(themeLabels) as Theme[]).map((id) => (
                      <option key={id} value={id}>{themeLabels[id]}</option>
                    ))}
                  </select>
                )}
              />
              <SettingsRow
                label="字体"
                description="界面正文使用的字体类型。"
                control={(
                  <select aria-label="字体" value={preferences.fontFamily}
                    onChange={(event) => change({ fontFamily: event.target.value as FontFamily })}>
                    {(Object.keys(fontFamilyLabels) as FontFamily[]).map((id) => (
                      <option key={id} value={id}>{fontFamilyLabels[id]}</option>
                    ))}
                  </select>
                )}
              />
              <SettingsRow
                label="字号"
                description="整体界面文字大小。"
                control={(
                  <select aria-label="字号" value={preferences.fontSize}
                    onChange={(event) => change({ fontSize: event.target.value as FontSize })}>
                    {(Object.keys(fontSizeLabels) as FontSize[]).map((id) => (
                      <option key={id} value={id}>{fontSizeLabels[id]}</option>
                    ))}
                  </select>
                )}
              />
            </div>
            <p className="settings-preview">
              预览：ZeroK 本地编码工作台 · The quick brown fox 0123456789
            </p>
          </section>
        )}

        {section === "general" && (
          <section className="settings-block">
            <h3>应用</h3>
            <div className="settings-rows">
              <SettingsRow
                label="本地偏好"
                description="主题与字体等设置保存在本机浏览器存储中。"
                control={<span className="settings-static">已启用</span>}
              />
              <SettingsRow
                label="后续设置"
                description="更多通用选项会陆续收进这一页。"
                control={<span className="settings-static">即将支持</span>}
              />
            </div>
          </section>
        )}

        {section === "permissions" && (
          <section className="settings-block">
            <h3>命令名单</h3>
            <p className="settings-help">
              白名单命中后跳过审批；黑名单命中后直接拒绝。支持 `*` 通配，例如 `git *`、`rg *`，也可写工具名 `Bash` / `Edit` / `Write`。
              审批时点「此后自动允许」，会把当前指令写入白名单：简单命令记成 `git *`，复杂脚本记下完整命令。
              当前共 {permissionRules.allowlist.length} 条白名单、{permissionRules.denylist.length} 条黑名单。
            </p>
            {permissionsError && <p className="archived-error" role="alert">{permissionsError}</p>}
            {permissionsNotice && <p className="settings-notice" role="status">{permissionsNotice}</p>}
            <div className="permission-lists">
              <label className="permission-list">
                <strong>白名单</strong>
                <span>每行一条；匹配后无需审批。</span>
                <textarea
                  aria-label="权限白名单"
                  value={allowlistDraft}
                  disabled={permissionsBusy}
                  rows={8}
                  placeholder={"git *\nrg *\nls *"}
                  onChange={(event) => setAllowlistDraft(event.target.value)}
                />
              </label>
              <label className="permission-list">
                <strong>黑名单</strong>
                <span>每行一条；匹配后直接拒绝。</span>
                <textarea
                  aria-label="权限黑名单"
                  value={denylistDraft}
                  disabled={permissionsBusy}
                  rows={8}
                  placeholder={"rm -rf *\nsudo *"}
                  onChange={(event) => setDenylistDraft(event.target.value)}
                />
              </label>
            </div>
            <div className="permission-actions">
              <button type="button" className="primary-button" disabled={permissionsBusy} onClick={() => void savePermissionRules()}>
                {permissionsBusy ? "保存中…" : "保存权限规则"}
              </button>
            </div>
          </section>
        )}

        {section === "archived" && (
          <section className="settings-block settings-archived">
            <div className="archived-toolbar">
              <label className="archived-search">
                <Search size={14} />
                <input
                  value={archiveQuery}
                  onChange={(event) => setArchiveQuery(event.target.value)}
                  placeholder="搜索已归档的聊天"
                  aria-label="搜索已归档的聊天"
                />
              </label>
              <select aria-label="按项目筛选" value={projectFilter}
                onChange={(event) => setProjectFilter(event.target.value)}>
                <option value="all">所有项目</option>
                {workspaces.map((workspace) => (
                  <option key={workspace.id} value={workspace.id}>{workspace.name}</option>
                ))}
              </select>
            </div>

            {archiveError && <p className="archived-error" role="alert">{archiveError}</p>}

            {archiveLoading ? (
              <div className="archived-empty">
                <LoaderCircle size={18} className="spin" />
                <span>正在加载已归档聊天…</span>
              </div>
            ) : archiveGroups.length === 0 ? (
              <div className="archived-empty">
                <Archive size={18} />
                <span>{archiveQuery.trim() || projectFilter !== "all" ? "没有匹配的已归档聊天" : "还没有已归档的聊天"}</span>
              </div>
            ) : archiveGroups.map(({ workspace, tasks }) => (
              <div className="archived-group" key={workspace.id}>
                <div className="archived-group-heading">
                  <div className="archived-group-title">
                    <strong>{workspace.name}</strong>
                    <span>{tasks.length} 个聊天</span>
                  </div>
                  <div className="archived-group-menu">
                    <button type="button" className="icon-button" aria-label={`${workspace.name} 批量操作`}
                      aria-expanded={groupMenuId === workspace.id}
                      onMouseDown={(event) => event.stopPropagation()}
                      onClick={() => setGroupMenuId((current) => current === workspace.id ? null : workspace.id)}>
                      <MoreHorizontal size={16} />
                    </button>
                    {groupMenuId === workspace.id && (
                      <div className="archived-menu" role="menu" onMouseDown={(event) => event.stopPropagation()}>
                        <button type="button" role="menuitem"
                          disabled={tasks.some((task) => busyIds.includes(task.id))}
                          onClick={() => void runTaskAction(workspace.id, tasks.map((task) => task.id), "unarchive")}>
                          全部取消归档
                        </button>
                        <button type="button" role="menuitem" className="is-danger"
                          disabled={tasks.some((task) => busyIds.includes(task.id))}
                          onClick={() => {
                            if (!window.confirm(`确定永久删除「${workspace.name}」下的 ${tasks.length} 个已归档聊天？此操作无法撤销。`)) return;
                            void runTaskAction(workspace.id, tasks.map((task) => task.id), "remove");
                          }}>
                          全部删除
                        </button>
                      </div>
                    )}
                  </div>
                </div>
                <div className="archived-rows">
                  {tasks.map((task) => {
                    const busy = busyIds.includes(task.id);
                    return (
                      <div className="archived-row" key={task.id}>
                        <div className="archived-row-copy">
                          <strong title={task.title}>{task.title}</strong>
                          <span>{formatArchivedAt(task.updatedAt)}</span>
                        </div>
                        <div className="archived-row-actions">
                          <button type="button" className="archived-action" disabled={busy}
                            onClick={() => void runTaskAction(workspace.id, [task.id], "unarchive")}>
                            取消归档
                          </button>
                          <button type="button" className="archived-action is-danger" disabled={busy}
                            onClick={() => {
                              if (!window.confirm(`确定永久删除「${task.title}」？此操作无法撤销。`)) return;
                              void runTaskAction(workspace.id, [task.id], "remove");
                            }}>
                            删除
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            ))}
          </section>
        )}

        {section === "providers" && (
          <ProvidersSettingsSection
            profiles={providers}
            selectedId={selectedProviderId}
            choose={chooseProvider}
            save={saveProvider}
            remove={removeProvider}
          />
        )}

        {section === "mcp" && <McpSettingsSection />}
        {section === "skills" && <SkillsSettingsSection />}
      </main>
      </div>
    </div>
  );
}
