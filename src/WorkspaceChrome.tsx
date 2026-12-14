import {
  Archive, ArrowUp, BookOpen, Cable, Check, ChevronDown, ChevronRight, CircleAlert, Command, Copy,
  Eye, EyeOff, ExternalLink, Folder, FolderOpen, HardDrive, History, Keyboard, MessageSquare, PanelLeft, Pencil,
  Pin, PinOff, Plus, Search, Settings, Sparkles, Square, SquareCheck, Trash2, UserRound, X,
} from "lucide-react";
import { useEffect, useRef, useState, type MouseEvent as ReactMouseEvent, type ReactNode } from "react";
import {
  deriveSessionTitle, type DirectoryListing, type Thread, type ThreadSummary, type UpdateThreadRequest, type Workspace,
} from "../shared/protocol";
import { get } from "./api";
import {
  profileDisplayName, profileInitial, readProfileCache, subscribeProfile, type UserProfile,
} from "./profile";
import { applyPreferences, readPreferences } from "./theme";

export function WorkspaceDropdown({
  workspace,
  workspaces,
  onSelect,
  onManage,
  disabled = false,
}: {
  workspace: Workspace | null;
  workspaces: Workspace[];
  onSelect: (id: string) => void;
  onManage?: () => void;
  disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onPointer = (event: MouseEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    window.addEventListener("mousedown", onPointer);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("mousedown", onPointer);
      window.removeEventListener("keydown", onKey);
    };
  }, [open]);

  return (
    <div className="workspace-dropdown" ref={root}>
      <button type="button" className="welcome-project" title={workspace?.path} disabled={disabled || (!workspaces.length && !onManage)}
        aria-haspopup="listbox" aria-expanded={open} onClick={() => setOpen((current) => !current)}>
        <FolderOpen size={15} />
        <span>{workspace?.name ?? "选择工作区"}</span>
        <ChevronDown size={13} className={open ? "is-open" : undefined} />
      </button>
      {open && (
        <div className="workspace-dropdown-menu" role="listbox" aria-label="选择工作区">
          {workspaces.length ? workspaces.map((project) => {
            const selected = project.id === workspace?.id;
            return (
              <button key={project.id} type="button" role="option" className={`workspace-dropdown-item${selected ? " is-selected" : ""}`}
                aria-selected={selected} title={project.path}
                onClick={() => {
                  setOpen(false);
                  if (!selected) onSelect(project.id);
                }}>
                <Folder size={14} />
                <span>
                  <strong>{project.name}</strong>
                  <code>{project.path}</code>
                </span>
                {selected && <Check size={14} />}
              </button>
            );
          }) : <div className="workspace-dropdown-empty">还没有工作区</div>}
          {onManage && (
            <button type="button" className="workspace-dropdown-item workspace-dropdown-manage"
              onClick={() => { setOpen(false); onManage(); }}>
              <FolderOpen size={14} /><span><strong>管理工作区…</strong></span>
            </button>
          )}
        </div>
      )}
    </div>
  );
}

const quickstart = "https://code.claude.com/docs/zh-CN/agent-sdk/quickstart";

export function CopyButton({ value, label = "复制" }: { value: string; label?: string }) {
  const [status, setStatus] = useState<"idle" | "copied" | "error">("idle");
  useEffect(() => {
    if (status === "idle") return;
    const timer = window.setTimeout(() => setStatus("idle"), 1_700);
    return () => window.clearTimeout(timer);
  }, [status]);

  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      setStatus("copied");
    } catch {
      setStatus("error");
    }
  }
  const title = status === "idle" ? label : status === "copied" ? "已复制" : "复制失败";
  return (
    <button type="button" className="copy-button" title={title} aria-label={title} onClick={() => void copy()}>
      {status === "copied" ? <Check size={14} /> : <Copy size={14} />}
    </button>
  );
}

export function AgentGlyph({ size = 18 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 36 36" fill="none" aria-hidden="true">
      <path d="m11.5 10.5-7 7.5 7 7.5m13-15 7 7.5-7 7.5M21.5 8.5l-7 19"
        stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

interface ContextMenuItem {
  id: string;
  label: string;
  icon?: ReactNode;
  shortcut?: string;
  danger?: boolean;
  disabled?: boolean;
  onSelect: () => void;
}

interface ContextMenuState {
  x: number;
  y: number;
  items: ContextMenuItem[];
}

interface SidebarProps {
  workspace: Workspace | null;
  workspaces: Workspace[];
  error: string;
  historyError?: string;
  historyLoading?: boolean;
  open: boolean;
  searchOpen: boolean;
  toggleSearch: () => void;
  onNew: () => void;
  onClose: () => void;
  onWorkspace: () => void;
  onSwitchWorkspace: (id: string) => void;
  onProviders: () => void;
  onSettings: () => void;
  onProfile: () => void;
  onArchivedChats: () => void;
  removeWorkspaces: (ids: string[]) => Promise<void>;
  tasks: ThreadSummary[];
  selectedId: string | null;
  onSelect: (id: string, workspaceId: string) => void;
  archiveThreads: (ids: string[], archived: boolean, workspaceId?: string) => Promise<void>;
  updateThread: (id: string, patch: UpdateThreadRequest, workspaceId?: string) => Promise<ThreadSummary | undefined>;
  autoTitleThread: (id: string, workspaceId?: string) => Promise<ThreadSummary | undefined>;
}

function ContextMenu({ menu, onClose }: { menu: ContextMenuState; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const node = ref.current;
    if (!node) return;
    const rect = node.getBoundingClientRect();
    const left = Math.min(menu.x, window.innerWidth - rect.width - 8);
    const top = Math.min(menu.y, window.innerHeight - rect.height - 8);
    node.style.left = `${Math.max(8, left)}px`;
    node.style.top = `${Math.max(8, top)}px`;
  }, [menu.x, menu.y, menu.items]);
  useEffect(() => {
    const run = (item: ContextMenuItem) => {
      if (item.disabled) return;
      item.onSelect();
      onClose();
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        onClose();
        return;
      }
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      const key = event.key.toLowerCase();
      const match = menu.items.find((item) => item.shortcut?.toLowerCase() === key);
      if (!match) return;
      event.preventDefault();
      run(match);
    };
    const onPointer = (event: MouseEvent) => {
      if (!ref.current?.contains(event.target as Node)) onClose();
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("mousedown", onPointer);
    window.addEventListener("scroll", onClose, true);
    window.addEventListener("resize", onClose);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("mousedown", onPointer);
      window.removeEventListener("scroll", onClose, true);
      window.removeEventListener("resize", onClose);
    };
  }, [menu.items, onClose]);
  return (
    <div ref={ref} className="context-menu" role="menu" style={{ left: menu.x, top: menu.y }}>
      {menu.items.map((item) => (
        <button key={item.id} type="button" role="menuitem" className={`context-menu-item${item.danger ? " is-danger" : ""}`}
          disabled={item.disabled} onClick={() => { if (item.disabled) return; item.onSelect(); onClose(); }}>
          {item.icon}<span className="context-menu-label">{item.label}</span>
          {item.shortcut ? <kbd className="context-menu-shortcut">{item.shortcut}</kbd> : null}
        </button>
      ))}
    </div>
  );
}

const timeFormatter = new Intl.DateTimeFormat("zh-CN", { hour: "2-digit", minute: "2-digit", hour12: false });
const dateFormatter = new Intl.DateTimeFormat("zh-CN", { month: "numeric", day: "numeric" });

function taskDate(timestamp: number) {
  const date = new Date(timestamp);
  return date.toDateString() === new Date().toDateString() ? timeFormatter.format(date) : dateFormatter.format(date);
}

export function Sidebar(props: SidebarProps) {
  const { workspace, workspaces, error, historyError, historyLoading, open, searchOpen, toggleSearch, onNew, onClose, onWorkspace,
    onSwitchWorkspace, onProviders, onSettings, onProfile, onArchivedChats, removeWorkspaces, tasks, selectedId, onSelect,
    archiveThreads, updateThread, autoTitleThread } = props;
  const [filter, setFilter] = useState("");
  const [expandedWorkspaceId, setExpandedWorkspaceId] = useState<string | null>(null);
  const [archiveBusy, setArchiveBusy] = useState(false);
  const [menu, setMenu] = useState<ContextMenuState | null>(null);
  const [accountOpen, setAccountOpen] = useState(false);
  const [actionError, setActionError] = useState("");
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState("");
  const [metaBusy, setMetaBusy] = useState(false);
  const [profile, setProfile] = useState<UserProfile>(readProfileCache);
  const accountRef = useRef<HTMLDivElement>(null);
  const renameInputRef = useRef<HTMLInputElement>(null);
  const renameLock = useRef<string | null>(null);
  const modKey = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform) ? "⌘" : "Ctrl";
  useEffect(() => {
    applyPreferences(readPreferences());
    const systemTheme = matchMedia("(prefers-color-scheme: dark)");
    const update = () => {
      if (readPreferences().theme === "system") applyPreferences();
    };
    systemTheme.addEventListener("change", update);
    return () => systemTheme.removeEventListener("change", update);
  }, []);
  useEffect(() => {
    if (selectedId && workspace?.id) setExpandedWorkspaceId(workspace.id);
  }, [selectedId, workspace?.id]);
  useEffect(() => {
    if (!accountOpen) return;
    const onPointer = (event: MouseEvent) => {
      if (!accountRef.current?.contains(event.target as Node)) setAccountOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setAccountOpen(false);
    };
    window.addEventListener("mousedown", onPointer);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("mousedown", onPointer);
      window.removeEventListener("keydown", onKey);
    };
  }, [accountOpen]);
  useEffect(() => subscribeProfile(setProfile), []);
  useEffect(() => {
    if (!renamingId) return;
    renameInputRef.current?.focus();
    renameInputRef.current?.select();
  }, [renamingId]);
  const query = searchOpen ? filter.trim().toLowerCase() : "";
  const matches = query ? tasks.filter((task) => task.title.toLowerCase().includes(query)) : tasks;

  async function applyArchive(archived: boolean, ids: string[], taskWorkspaceId?: string) {
    if (!ids.length || archiveBusy) return;
    setArchiveBusy(true);
    setActionError("");
    try {
      await archiveThreads(ids, archived, taskWorkspaceId);
    } catch (failure) {
      setActionError(failure instanceof Error ? failure.message : "无法更新任务归档状态。");
    } finally {
      setArchiveBusy(false);
    }
  }

  async function applyThreadMeta(id: string, patch: UpdateThreadRequest, taskWorkspaceId?: string) {
    if (metaBusy) return;
    setMetaBusy(true);
    setActionError("");
    try {
      await updateThread(id, patch, taskWorkspaceId);
    } catch (failure) {
      setActionError(failure instanceof Error ? failure.message : "无法更新任务。");
    } finally {
      setMetaBusy(false);
    }
  }

  async function applyAutoRename(task: ThreadSummary) {
    if (metaBusy || archiveBusy || renamingId) return;
    setMetaBusy(true);
    setActionError("");
    try {
      await autoTitleThread(task.id, task.workspaceId);
    } catch (failure) {
      try {
        const thread = await get<Thread>(`/threads/${task.id}?${new URLSearchParams({ workspaceId: task.workspaceId })}`);
        const prompt = thread.turns[0]?.prompt?.trim() ?? "";
        if (!prompt) throw failure;
        await updateThread(task.id, { title: deriveSessionTitle(prompt), titleSource: "auto" }, task.workspaceId);
      } catch (fallbackError) {
        setActionError(fallbackError instanceof Error ? fallbackError.message : "自动重命名失败。");
      }
    } finally {
      setMetaBusy(false);
    }
  }

  function beginRename(task: ThreadSummary) {
    renameLock.current = null;
    setRenamingId(task.id);
    setRenameDraft(task.title);
    setActionError("");
  }

  async function commitRename(id: string) {
    if (renameLock.current === id) return;
    renameLock.current = id;
    const title = renameDraft.trim();
    setRenamingId(null);
    try {
      if (!title) return;
      const current = tasks.find((task) => task.id === id);
      if (current && current.title === title) return;
      await applyThreadMeta(id, { title }, current?.workspaceId);
    } finally {
      renameLock.current = null;
    }
  }

  async function copyText(value: string) {
    try {
      await navigator.clipboard.writeText(value);
    } catch {
      setActionError("复制失败，请检查剪贴板权限。");
    }
  }

  function openMenu(event: ReactMouseEvent, items: ContextMenuItem[]) {
    event.preventDefault();
    event.stopPropagation();
    setMenu({ x: event.clientX, y: event.clientY, items });
  }

  function openWorkspaceMenu(event: ReactMouseEvent, project: Workspace) {
    openMenu(event, [
      {
        id: "switch",
        label: "切换到此工作区",
        icon: <Folder size={14} />,
        disabled: project.id === workspace?.id,
        onSelect: () => {
          setExpandedWorkspaceId(project.id);
          onSwitchWorkspace(project.id);
        },
      },
      {
        id: "copy",
        label: "复制路径",
        icon: <Copy size={14} />,
        onSelect: () => { void copyText(project.path); },
      },
      {
        id: "manage",
        label: "管理工作区",
        icon: <FolderOpen size={14} />,
        onSelect: onWorkspace,
      },
      {
        id: "remove",
        label: "移除工作区",
        icon: <Trash2 size={14} />,
        danger: true,
        disabled: archiveBusy,
        onSelect: () => {
          setArchiveBusy(true);
          setActionError("");
          void removeWorkspaces([project.id]).catch((failure) => {
            setActionError(failure instanceof Error ? failure.message : "无法移除工作区。");
          }).finally(() => setArchiveBusy(false));
        },
      },
    ]);
  }

  function openTaskMenu(event: ReactMouseEvent, task: ThreadSummary) {
    const renameBusy = metaBusy || Boolean(renamingId);
    openMenu(event, [
      {
        id: "rename",
        label: "重命名",
        icon: <Pencil size={14} />,
        shortcut: "R",
        disabled: renameBusy,
        onSelect: () => beginRename(task),
      },
      {
        id: "auto-rename",
        label: "自动重命名会话",
        icon: <Sparkles size={14} />,
        shortcut: "A",
        disabled: renameBusy || archiveBusy || !workspace,
        onSelect: () => { void applyAutoRename(task); },
      },
      {
        id: "pin",
        label: task.pinned ? "取消置顶" : "置顶",
        icon: task.pinned ? <PinOff size={14} /> : <Pin size={14} />,
        shortcut: "P",
        disabled: metaBusy,
        onSelect: () => { void applyThreadMeta(task.id, { pinned: !task.pinned }, task.workspaceId); },
      },
      {
        id: "unread",
        label: task.unread ? "标记为已读" : "标记为未读",
        icon: task.unread ? <Eye size={14} /> : <EyeOff size={14} />,
        shortcut: "U",
        disabled: metaBusy,
        onSelect: () => { void applyThreadMeta(task.id, { unread: !task.unread }, task.workspaceId); },
      },
      {
        id: "archive",
        label: "归档任务",
        icon: <Archive size={14} />,
        disabled: archiveBusy || task.status === "running",
        onSelect: () => { void applyArchive(true, [task.id], task.workspaceId); },
      },
    ]);
  }

  function taskRowClass(task: ThreadSummary) {
    return [
      task.id === selectedId ? "is-selected" : "",
      task.unread ? "is-unread" : "",
      task.pinned ? "is-pinned" : "",
    ].filter(Boolean).join(" ");
  }

  function renderTaskTitle(task: ThreadSummary) {
    if (renamingId === task.id) {
      return (
        <input
          ref={renameInputRef}
          className="task-rename-input"
          value={renameDraft}
          aria-label="重命名任务"
          maxLength={200}
          onChange={(event) => setRenameDraft(event.target.value)}
          onClick={(event) => event.stopPropagation()}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              event.preventDefault();
              void commitRename(task.id);
            } else if (event.key === "Escape") {
              event.preventDefault();
              setRenamingId(null);
            }
          }}
          onBlur={() => { void commitRename(task.id); }}
        />
      );
    }
    return <span className="task-title">{task.title}</span>;
  }

  function renderTaskLeading(task: ThreadSummary) {
    if (task.status === "running") return <span className="active-dot" />;
    if (task.unread) return <span className="unread-dot" aria-hidden="true" />;
    if (task.pinned) return <Pin size={14} className="task-pin-icon" aria-hidden="true" />;
    return <MessageSquare size={14} />;
  }

  return (
    <aside className="sidebar" hidden={!open} aria-label="任务栏" onContextMenu={() => setMenu(null)}>
      <div className="sidebar-brand">
        <span className="brand-mark"><AgentGlyph /></span>
        <div className="brand-copy">
          <strong>ZeroK<span>.</span></strong>
        </div>
        <button className="icon-button sidebar-toggle" type="button" aria-label="收起任务栏" title="收起任务栏" onClick={onClose}>
          <PanelLeft size={17} />
        </button>
      </div>
      <button className={`new-task${!selectedId ? " is-current" : ""}`} type="button"
        aria-current={selectedId ? undefined : "page"} onClick={onNew}>
        <Plus size={18} /><span>新建任务</span><kbd>⌥ N</kbd>
      </button>
      <nav className="side-nav" aria-label="工作台">
        <button type="button" className="nav-item" aria-expanded={searchOpen} onClick={toggleSearch}>
          <Search size={16} /><span>搜索任务</span><kbd><Command size={11} /> K</kbd>
        </button>
        {searchOpen && (
          <input className="task-search" type="search" aria-label="按标题搜索任务" placeholder="输入任务标题…"
            value={filter} onChange={(event) => setFilter(event.target.value)} autoFocus />
        )}
        <button type="button" className="nav-item" onClick={onWorkspace}>
          <FolderOpen size={16} /><span>工作区</span>
        </button>
        {workspaces.length > 0 && (
          <div className="sidebar-projects" role="group" aria-label="切换项目">
            {workspaces.map((project) => {
              const expanded = workspace?.id === project.id && expandedWorkspaceId === project.id;
              const listId = `workspace-tasks-${project.id}`;
              const projectTasks = tasks.filter((task) => task.workspaceId === project.id);
              return (
                <div key={project.id} className="project-group">
                  <button type="button" className="nav-item project-nav-item" title={project.path}
                    aria-current={workspace?.id === project.id ? "true" : undefined} aria-expanded={expanded}
                    aria-controls={listId}
                    onContextMenu={(event) => openWorkspaceMenu(event, project)}
                    onClick={() => {
                      if (workspace?.id !== project.id) {
                        setExpandedWorkspaceId(project.id);
                        onSwitchWorkspace(project.id);
                      } else {
                        setExpandedWorkspaceId(expanded ? null : project.id);
                      }
                    }}>
                    <Folder size={14} /><span>{project.name}</span>
                    <ChevronRight className={`project-chevron${expanded ? " is-expanded" : ""}`} size={13} />
                  </button>
                  <div id={listId} className="project-tasks" role="group" aria-label={`${project.name} 的任务`} hidden={!expanded}>
                    {expanded && (historyError ? <div className="project-tasks-status" role="alert">{historyError}</div>
                      : historyLoading ? <div className="project-tasks-status" role="status">正在加载任务…</div>
                      : projectTasks.length ? projectTasks.map((task) => (
                        <div
                          key={task.id}
                          className={`project-task-row ${taskRowClass(task)}`.trim()}
                          onContextMenu={(event) => openTaskMenu(event, task)}
                        >
                          {renamingId === task.id ? (
                            <div className="project-task-main is-editing">
                              {renderTaskLeading(task)}
                              {renderTaskTitle(task)}
                            </div>
                          ) : (
                            <button
                              type="button"
                              className="project-task-main"
                              aria-current={task.id === selectedId ? "page" : undefined}
                              title={task.title}
                              onClick={() => onSelect(task.id, task.workspaceId)}
                            >
                              {renderTaskLeading(task)}
                              {renderTaskTitle(task)}
                            </button>
                          )}
                        </div>
                      )) : <div className="project-tasks-status">还没有任务</div>)}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </nav>
      <div className="task-list">
        <div className="task-list-heading">
          <History size={13} strokeWidth={1.75} aria-hidden="true" />
          <span>任务记录</span>
        </div>
        {matches.length ? (
          <div className="task-list-items">
            {matches.map((task) => (
              renamingId === task.id ? (
                <div key={task.id} className={`task-item is-editing ${taskRowClass(task)}`.trim()}
                  onContextMenu={(event) => openTaskMenu(event, task)}>
                  {renderTaskLeading(task)}
                  {renderTaskTitle(task)}
                </div>
              ) : (
                <button key={task.id} type="button" className={`task-item ${taskRowClass(task)}`.trim()}
                  aria-current={task.id === selectedId && task.workspaceId === workspace?.id ? "page" : undefined} title={task.title}
                  onContextMenu={(event) => openTaskMenu(event, task)}
                  onClick={() => onSelect(task.id, task.workspaceId)}>
                  {renderTaskLeading(task)}
                  {renderTaskTitle(task)}
                  {workspaces.length > 1 && (
                    <span className="task-workspace">{workspaces.find((project) => project.id === task.workspaceId)?.name}</span>
                  )}
                  <time dateTime={new Date(task.updatedAt).toISOString()}>{taskDate(task.updatedAt)}</time>
                </button>
              )
            ))}
          </div>
        ) : (
          <div className="tasks-empty">
            <MessageSquare size={15} />
            <span>{historyLoading ? "正在加载任务…" : historyError || (query ? "没有匹配的任务" : error ? "任务记录不可用" : "还没有任务")}</span>
          </div>
        )}
      </div>
      <div className="account-menu" ref={accountRef}>
        {accountOpen && (
          <div className="account-popover" role="menu" aria-label="我的菜单">
            <button type="button" role="menuitem" className="account-popover-item" onClick={() => {
              setAccountOpen(false);
              onProfile();
            }}>
              <UserRound size={15} /><span>我的信息</span>
            </button>
            <button type="button" role="menuitem" className="account-popover-item" onClick={() => {
              setAccountOpen(false);
              onSettings();
            }}>
              <Settings size={15} /><span>设置</span><kbd>{modKey},</kbd>
            </button>
            <button type="button" role="menuitem" className="account-popover-item" onClick={() => {
              setAccountOpen(false);
              onWorkspace();
            }}>
              <HardDrive size={15} /><span>本机工作区</span>
            </button>
            <button type="button" role="menuitem" className="account-popover-item" onClick={() => {
              setAccountOpen(false);
              onArchivedChats();
            }}>
              <Archive size={15} /><span>已归档的聊天</span>
            </button>
            <button type="button" role="menuitem" className="account-popover-item" onClick={() => {
              setAccountOpen(false);
              onProviders();
            }}>
              <Cable size={15} /><span>模型提供商</span>
            </button>
            <a className="account-popover-item" role="menuitem" href={quickstart} target="_blank" rel="noreferrer"
              onClick={() => setAccountOpen(false)}>
              <BookOpen size={15} /><span>文档</span><ExternalLink size={12} className="account-popover-external" />
            </a>
            <div className="account-popover-sep" />
            <button type="button" role="menuitem" className="account-popover-item" disabled title="快捷键说明即将支持">
              <Keyboard size={15} /><span>快捷键</span><kbd>⌃⇧/</kbd>
            </button>
          </div>
        )}
        <button type="button" className={`local-card account-card${accountOpen ? " is-open" : ""}`}
          aria-label="打开我的菜单" aria-haspopup="menu" aria-expanded={accountOpen}
          onClick={() => setAccountOpen((current) => !current)}>
          <span className="account-avatar" aria-hidden="true">
            {profile.avatarDataUrl
              ? <img src={profile.avatarDataUrl} alt="" />
              : <span>{profileInitial(profile)}</span>}
          </span>
          <span className="local-copy">
            <strong>{profileDisplayName(profile)}</strong>
            <span>
              <i className={`status-dot ${error ? "offline" : workspace ? "online" : ""}`} />
              {error ? "服务未连接" : workspace ? "本地服务已连接" : "正在连接本地服务"}
            </span>
          </span>
          <Settings className="local-arrow" size={15} />
        </button>
      </div>
      {actionError && (
        <div className="sidebar-action-error" role="alert">
          <CircleAlert size={14} /><span>{actionError}</span>
          <button type="button" className="icon-button" aria-label="关闭提示" onClick={() => setActionError("")}><X size={13} /></button>
        </div>
      )}
      {menu && <ContextMenu menu={menu} onClose={() => setMenu(null)} />}
    </aside>
  );
}

interface DialogProps {
  open: boolean;
  close: () => void;
  workspace: Workspace | null;
  workspaces: Workspace[];
  error: string;
  refresh: () => void;
  addWorkspace: (path: string) => Promise<void>;
  removeWorkspaces: (ids: string[]) => Promise<void>;
  selectWorkspace: (id: string) => void;
}

export function SidePanel({ open, close, titleId, className = "", children }: {
  open: boolean;
  close: () => void;
  titleId: string;
  className?: string;
  children: ReactNode;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    if (open && !dialog.current?.open) dialog.current?.showModal();
    if (!open && dialog.current?.open) dialog.current.close();
  }, [open]);
  return (
    <dialog ref={dialog} className={`workspace-dialog ${className}`} aria-labelledby={titleId}
      onCancel={(event) => { event.preventDefault(); close(); }}
      onClick={(event) => { if (event.target === event.currentTarget) close(); }}>
      {children}
    </dialog>
  );
}

export function WorkspaceDialog({ open, close, workspace, workspaces, error, refresh, addWorkspace, removeWorkspaces, selectWorkspace }: DialogProps) {
  const [choosing, setChoosing] = useState(false);
  const [requestedPath, setRequestedPath] = useState<string | null>(null);
  const [listing, setListing] = useState<DirectoryListing | null>(null);
  const [loading, setLoading] = useState(false);
  const [retry, setRetry] = useState(0);
  const [busy, setBusy] = useState(false);
  const [addError, setAddError] = useState("");
  const [checkedIds, setCheckedIds] = useState<string[]>([]);

  useEffect(() => {
    if (!open) {
      setChoosing(false);
      setRequestedPath(null);
      setListing(null);
      setAddError("");
      setCheckedIds([]);
    }
  }, [open]);

  useEffect(() => {
    const available = new Set(workspaces.map(({ id }) => id));
    setCheckedIds((current) => current.filter((id) => available.has(id)));
  }, [workspaces]);

  useEffect(() => {
    if (!open || !choosing) return;
    const controller = new AbortController();
    const path = requestedPath === null ? "/directories" : `/directories?${new URLSearchParams({ path: requestedPath })}`;
    setLoading(true);
    setAddError("");
    get<DirectoryListing>(path, controller.signal).then((result) => {
      if (!controller.signal.aborted) setListing(result);
    }).catch((failure) => {
      if (!controller.signal.aborted) setAddError(failure instanceof Error ? failure.message : "无法读取目录，请重试。");
    }).finally(() => {
      if (!controller.signal.aborted) setLoading(false);
    });
    return () => controller.abort();
  }, [open, choosing, requestedPath, retry]);

  function navigate(path: string | null) {
    setLoading(true);
    if (requestedPath === path) setRetry((value) => value + 1);
    else setRequestedPath(path);
  }

  async function submit() {
    if (!listing || loading || addError || busy) return;
    setBusy(true);
    setAddError("");
    try {
      await addWorkspace(listing.path);
      close();
    } catch (failure) {
      setAddError(failure instanceof Error ? failure.message : "无法添加工作区，请重试。");
    } finally {
      setBusy(false);
    }
  }

  async function chooseFolder() {
    setAddError("");
    if (window.zerok?.chooseDirectory) {
      setBusy(true);
      try {
        const path = await window.zerok.chooseDirectory();
        if (!path) return;
        await addWorkspace(path);
        close();
      } catch (failure) {
        setAddError(failure instanceof Error ? failure.message : "无法添加工作区，请重试。");
      } finally {
        setBusy(false);
      }
      return;
    }
    setRequestedPath(null);
    setListing(null);
    setChoosing(true);
  }

  function toggleChecked(id: string) {
    setCheckedIds((current) => current.includes(id) ? current.filter((item) => item !== id) : [...current, id]);
  }

  function toggleAll() {
    setCheckedIds((current) => current.length === workspaces.length ? [] : workspaces.map(({ id }) => id));
  }

  async function deleteSelected() {
    if (!checkedIds.length || busy) return;
    setBusy(true);
    setAddError("");
    try {
      await removeWorkspaces(checkedIds);
      setCheckedIds([]);
    } catch (failure) {
      setAddError(failure instanceof Error ? failure.message : "无法移除工作区，请重试。");
    } finally {
      setBusy(false);
    }
  }

  const allChecked = workspaces.length > 0 && checkedIds.length === workspaces.length;

  return (
    <SidePanel open={open} close={close} titleId="workspace-dialog-title">
      <div className="dialog-body">
        <header className="dialog-header">
          <div className="dialog-icon"><FolderOpen size={21} /></div>
          <button type="button" className="icon-button" aria-label="关闭工作区详情" onClick={close}><X size={19} /></button>
        </header>
        <h2 id="workspace-dialog-title">工作区</h2>
        <section className="dialog-section">
          <div className="dialog-section-heading">
            <h3><Folder size={16} /> 项目目录</h3>
            {workspaces.length > 0 && (
              <div className="workspace-select-actions">
                <button type="button" className="text-button" disabled={busy} onClick={toggleAll}>
                  {allChecked ? "取消全选" : "全选"}
                </button>
                <button type="button" className="text-button danger-text" disabled={busy || checkedIds.length === 0}
                  onClick={() => void deleteSelected()}>
                  <Trash2 size={14} />删除{checkedIds.length ? ` (${checkedIds.length})` : ""}
                </button>
              </div>
            )}
          </div>
          {workspaces.length ? (
            <div className="dialog-projects" role="group" aria-label="已添加的项目">
              {workspaces.map((project) => {
                const checked = checkedIds.includes(project.id);
                return (
                  <div key={project.id} className={`dialog-project${checked ? " is-checked" : ""}`}>
                    <button type="button" className="project-check" aria-label={checked ? `取消选择 ${project.name}` : `选择 ${project.name}`}
                      aria-pressed={checked} disabled={busy} onClick={() => toggleChecked(project.id)}>
                      {checked ? <SquareCheck size={16} /> : <Square size={16} />}
                    </button>
                    <button type="button" className="project-option" title={project.path} disabled={busy}
                      aria-current={project.id === workspace?.id ? "true" : undefined} onClick={() => selectWorkspace(project.id)}>
                      <Folder size={16} />
                      <span><strong>{project.name}</strong><code>{project.path}</code></span>
                      {project.id === workspace?.id && <Check size={15} />}
                    </button>
                    <CopyButton value={project.path} label={`复制 ${project.name} 的目录路径`} />
                  </div>
                );
              })}
            </div>
          ) : <p role={error ? "alert" : "status"}>{error || "正在读取工作区…"}</p>}
          {addError && !choosing && (
            <div className="notice" role="alert"><CircleAlert size={16} /><span>{addError}</span></div>
          )}
        </section>
        <section className="workspace-form" aria-label="添加工作区">
          {!choosing ? (
            <button type="button" className="secondary-button primary-button" disabled={Boolean(error) || busy}
              onClick={() => void chooseFolder()}>
              <Plus size={15} />选择文件夹
            </button>
          ) : (
            <>
              <h3>选择项目文件夹</h3>
              <div className="directory-toolbar">
                <button type="button" className="icon-button" aria-label="上一级目录" title="上一级目录"
                  disabled={busy || loading || !listing?.parent} onClick={() => { if (listing?.parent) navigate(listing.parent); }}>
                  <ArrowUp size={16} />
                </button>
                <code title={listing?.path}>{listing?.path ?? "正在读取目录…"}</code>
              </div>
              {listing && listing.roots.length > 0 && (
                <div className="directory-roots" aria-label="磁盘">
                  {listing.roots.map((root) => (
                    <button key={root} type="button" className="secondary-button" disabled={busy || loading}
                      onClick={() => navigate(root)}>{root}</button>
                  ))}
                </div>
              )}
              <div className="directory-list" role="group" aria-label="文件夹列表" aria-busy={loading}>
                {loading ? <p role="status">正在读取文件夹…</p>
                  : !addError && listing?.directories.length ? listing.directories.map((directory) => (
                    <button type="button" key={directory.path} className="directory-row" disabled={busy}
                      title={directory.name} onClick={() => navigate(directory.path)}>
                      <Folder size={16} /><span>{directory.name}</span><ChevronRight size={14} />
                    </button>
                  )) : !addError && <p>没有子文件夹</p>}
              </div>
              {addError && <div className="notice" role="alert"><CircleAlert size={16} /><span>{addError}</span>
                <button type="button" className="text-button" onClick={() => setRetry((value) => value + 1)}>重试</button></div>}
              <div className="directory-actions">
                <button type="button" className="secondary-button" disabled={busy} onClick={() => setChoosing(false)}>取消</button>
                <button type="button" className="secondary-button primary-button" disabled={busy || loading || !listing || Boolean(addError)}
                  onClick={() => void submit()}>{busy ? "正在添加…" : "选择当前文件夹"}</button>
              </div>
            </>
          )}
        </section>
        <div className="dialog-bottom">
          <a href={quickstart} target="_blank" rel="noreferrer"><BookOpen size={15} /> SDK 快速开始 <ExternalLink size={12} /></a>
          <button className="secondary-button" type="button" onClick={refresh}>刷新状态</button>
        </div>
      </div>
    </SidePanel>
  );
}
