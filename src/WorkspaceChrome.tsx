import {
  BookOpen, Cable, Check, ChevronRight, CircleAlert, Command, Copy, ExternalLink, Folder, FolderOpen, HardDrive,
  MessageSquare, PanelLeft, Plus, Search, X,
} from "lucide-react";
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import type { ThreadSummary, Workspace } from "../shared/protocol";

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

interface SidebarProps {
  workspace: Workspace | null;
  workspaces: Workspace[];
  error: string;
  historyError?: string;
  open: boolean;
  searchOpen: boolean;
  toggleSearch: () => void;
  onNew: () => void;
  onClose: () => void;
  onWorkspace: () => void;
  onSwitchWorkspace: (id: string) => void;
  onProviders: () => void;
  tasks: ThreadSummary[];
  selectedId: string | null;
  onSelect: (id: string) => void;
}

const timeFormatter = new Intl.DateTimeFormat("zh-CN", { hour: "2-digit", minute: "2-digit", hour12: false });
const dateFormatter = new Intl.DateTimeFormat("zh-CN", { month: "numeric", day: "numeric" });

function taskDate(timestamp: number) {
  const date = new Date(timestamp);
  return date.toDateString() === new Date().toDateString() ? timeFormatter.format(date) : dateFormatter.format(date);
}

export function Sidebar(props: SidebarProps) {
  const { workspace, workspaces, error, historyError, open, searchOpen, toggleSearch, onNew, onClose, onWorkspace,
    onSwitchWorkspace, onProviders, tasks, selectedId, onSelect } = props;
  const [filter, setFilter] = useState("");
  const query = searchOpen ? filter.trim().toLowerCase() : "";
  const matches = query ? tasks.filter((task) => task.title.toLowerCase().includes(query)) : tasks;
  return (
    <aside className="sidebar" hidden={!open} aria-label="任务栏">
      <div className="sidebar-brand">
        <span className="brand-mark"><AgentGlyph /></span>
        <div className="brand-copy">
          <strong>ZeroK<span>.</span></strong>
        </div>
        <button className="icon-button sidebar-toggle" type="button" aria-label="收起任务栏" title="收起任务栏" onClick={onClose}>
          <PanelLeft size={17} />
        </button>
      </div>
      <button className="new-task" type="button" onClick={onNew}>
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
            {workspaces.map((project) => (
              <button type="button" key={project.id} className="nav-item project-nav-item" title={project.path}
                aria-current={workspace?.id === project.id ? "true" : undefined} onClick={() => onSwitchWorkspace(project.id)}>
                <Folder size={14} /><span>{project.name}</span>
              </button>
            ))}
          </div>
        )}
        <button type="button" className="nav-item" onClick={onProviders}>
          <Cable size={16} /><span>模型提供商</span>
        </button>
      </nav>
      <div className="task-list">
        <div className="task-list-heading">
          <span>任务记录</span>
        </div>
        {matches.length ? (
          <div className="task-list-items">
            {matches.map((task) => (
              <button type="button" key={task.id} className={`task-item${task.id === selectedId ? " is-selected" : ""}`}
                aria-current={task.id === selectedId ? "page" : undefined} title={task.title} onClick={() => onSelect(task.id)}>
                {task.status === "running" ? <span className="active-dot" /> : <MessageSquare size={15} />}
                <span className="task-title">{task.title}</span><time dateTime={new Date(task.updatedAt).toISOString()}>{taskDate(task.updatedAt)}</time>
              </button>
            ))}
          </div>
        ) : (
          <div className="tasks-empty">
            <MessageSquare size={15} />
            <span>{historyError || (query ? "没有匹配的任务" : error ? "任务记录不可用" : "还没有任务")}</span>
          </div>
        )}
      </div>
      <button type="button" className="local-card" onClick={onWorkspace} aria-label="查看本机工作区">
        <span className="local-icon"><HardDrive size={17} /></span>
        <span className="local-copy"><strong>本机工作区</strong>
          <span><i className={`status-dot ${error ? "offline" : workspace ? "online" : ""}`} />
            {error ? "服务未连接" : workspace ? "本地服务已连接" : "正在连接本地服务"}
          </span>
        </span>
        <ChevronRight className="local-arrow" size={15} />
      </button>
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

export function WorkspaceDialog({ open, close, workspace, workspaces, error, refresh, addWorkspace, selectWorkspace }: DialogProps) {
  const [path, setPath] = useState("");
  const [busy, setBusy] = useState(false);
  const [addError, setAddError] = useState("");

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!path.trim() || busy) return;
    setBusy(true);
    setAddError("");
    try {
      await addWorkspace(path.trim());
      setPath("");
      close();
    } catch (failure) {
      setAddError(failure instanceof Error ? failure.message : "无法添加工作区，请重试。");
    } finally {
      setBusy(false);
    }
  }

  return (
    <SidePanel open={open} close={close} titleId="workspace-dialog-title">
      <div className="dialog-body">
        <header className="dialog-header">
          <div className="dialog-icon"><FolderOpen size={21} /></div>
          <button type="button" className="icon-button" aria-label="关闭工作区详情" onClick={close}><X size={19} /></button>
        </header>
        <h2 id="workspace-dialog-title">工作区</h2>
        <section className="dialog-section">
          <h3><Folder size={16} /> 项目目录</h3>
          {workspaces.length ? (
            <div className="dialog-projects" role="group" aria-label="已添加的项目">
              {workspaces.map((project) => (
                <div key={project.id} className="dialog-project">
                  <button type="button" className="project-option" title={project.path} disabled={busy}
                    aria-current={project.id === workspace?.id ? "true" : undefined} onClick={() => selectWorkspace(project.id)}>
                    <Folder size={16} />
                    <span><strong>{project.name}</strong><code>{project.path}</code></span>
                    {project.id === workspace?.id && <Check size={15} />}
                  </button>
                  <CopyButton value={project.path} label={`复制 ${project.name} 的目录路径`} />
                </div>
              ))}
            </div>
          ) : <p role={error ? "alert" : "status"}>{error || "正在读取工作区…"}</p>}
        </section>
        <form className="workspace-form" onSubmit={(event) => void submit(event)}>
          <label htmlFor="workspace-path">项目目录的绝对路径</label>
          <input id="workspace-path" required autoComplete="off" spellCheck={false} placeholder="/path/to/project"
            value={path} disabled={busy} onChange={(event) => { setPath(event.target.value); setAddError(""); }} />
          {addError && <div className="notice" role="alert"><CircleAlert size={16} /><span>{addError}</span></div>}
          <button type="submit" className="secondary-button primary-button" disabled={busy || !workspaces.length || Boolean(error) || !path.trim()}>
            <Plus size={15} />{busy ? "正在添加…" : "添加工作区"}
          </button>
        </form>
        <div className="dialog-bottom">
          <a href={quickstart} target="_blank" rel="noreferrer"><BookOpen size={15} /> SDK 快速开始 <ExternalLink size={12} /></a>
          <button className="secondary-button" type="button" onClick={refresh}>刷新状态</button>
        </div>
      </div>
    </SidePanel>
  );
}
