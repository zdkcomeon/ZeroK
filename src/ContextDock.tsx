import {
  ChevronLeft, ChevronRight, Diff, FileText, FolderOpen, Globe, MessageSquare, Paintbrush, Terminal,
} from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";

const dockOpenKey = "zerok.contextDockOpen";

function DockRow({
  icon,
  children,
  title,
  onClick,
  static: isStatic = false,
}: {
  icon: ReactNode;
  children: ReactNode;
  title?: string;
  onClick?: () => void;
  static?: boolean;
}) {
  if (isStatic || !onClick) {
    return (
      <div className="context-dock-item is-static" title={title}>
        <span className="context-dock-icon" aria-hidden="true">{icon}</span>
        <span className="context-dock-label">{children}</span>
      </div>
    );
  }
  return (
    <button type="button" className="context-dock-item" title={title} onClick={onClick}>
      <span className="context-dock-icon" aria-hidden="true">{icon}</span>
      <span className="context-dock-label">{children}</span>
    </button>
  );
}

/** Cursor Agent 右侧上下文章：可折叠，右侧小箭头。 */
export function ContextDock({
  workspaceName,
  workspacePath,
  branch,
  changeSummary,
  sidebarOpen,
  onWorkspace,
  onToggleSidebar,
}: {
  workspaceName?: string | null;
  workspacePath?: string | null;
  branch?: string | null;
  changeSummary?: string | null;
  sidebarOpen: boolean;
  onWorkspace: () => void;
  onToggleSidebar: () => void;
}) {
  const [open, setOpen] = useState(() => {
    try {
      return localStorage.getItem(dockOpenKey) !== "0";
    } catch {
      return true;
    }
  });
  const [fileNote, setFileNote] = useState("");

  useEffect(() => {
    try {
      localStorage.setItem(dockOpenKey, open ? "1" : "0");
    } catch {
      // Ignore storage failures.
    }
  }, [open]);

  async function openFiles() {
    setFileNote("");
    if (!workspacePath) {
      onWorkspace();
      return;
    }
    if (window.zerok?.revealPath) {
      try {
        const ok = await window.zerok.revealPath(workspacePath);
        if (!ok) setFileNote("无法打开");
        return;
      } catch {
        setFileNote("无法打开");
        return;
      }
    }
    try {
      await navigator.clipboard.writeText(workspacePath);
      setFileNote("已复制");
      window.setTimeout(() => setFileNote(""), 1600);
    } catch {
      onWorkspace();
    }
  }

  const changeLabel = changeSummary
    ? parseChangeSummary(changeSummary)
    : branch
      ? <>更改 <span className="context-dock-muted">{branch}</span></>
      : "更改";

  return (
    <aside className={`context-dock${open ? " is-open" : " is-collapsed"}`} aria-label="上下文">
      {open && (
        <div className="context-dock-body">
          <DockRow
            icon={<FolderOpen size={14} strokeWidth={1.75} />}
            title={workspacePath ?? undefined}
            onClick={onWorkspace}
          >
            工作位置{workspaceName ? `: ${workspaceName}` : ""}
          </DockRow>
          <DockRow
            icon={<FileText size={14} strokeWidth={1.75} />}
            title={workspacePath ?? undefined}
            onClick={() => void openFiles()}
          >
            {fileNote || "文件"}
          </DockRow>
          <DockRow
            icon={<Diff size={14} strokeWidth={1.75} />}
            title={branch ? `分支 ${branch}` : undefined}
            static
          >
            {changeLabel}
          </DockRow>
          <DockRow icon={<Terminal size={14} strokeWidth={1.75} />} static>
            <span className="context-dock-muted">终端</span>
          </DockRow>
          <DockRow icon={<Globe size={14} strokeWidth={1.75} />} static>
            <span className="context-dock-muted">浏览器</span>
          </DockRow>
          <DockRow icon={<Paintbrush size={14} strokeWidth={1.75} />} static>
            <span className="context-dock-muted">画布</span>
          </DockRow>
          <DockRow
            icon={<MessageSquare size={14} strokeWidth={1.75} />}
            onClick={onToggleSidebar}
            title={sidebarOpen ? "收起侧边任务" : "展开侧边任务"}
          >
            侧边对话
          </DockRow>
        </div>
      )}
      <button
        type="button"
        className="context-dock-toggle"
        aria-label={open ? "收起上下文" : "展开上下文"}
        aria-expanded={open}
        title={open ? "收起" : "展开"}
        onClick={() => setOpen((current) => !current)}
      >
        {open ? <ChevronRight size={14} strokeWidth={1.8} /> : <ChevronLeft size={14} strokeWidth={1.8} />}
      </button>
    </aside>
  );
}

function parseChangeSummary(summary: string) {
  const match = summary.match(/\+(\d+)\s+-(\d+)/);
  if (!match) return <>更改 {summary}</>;
  return (
    <>
      更改 <span className="context-dock-add">+{match[1]}</span>
      {" "}
      <span className="context-dock-del">-{match[2]}</span>
    </>
  );
}
