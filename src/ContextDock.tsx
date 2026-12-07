import {
  ChevronLeft, ChevronRight, Diff, Folder, FolderOpen, GitBranch, MessageSquare,
} from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";

const dockOpenKey = "zerok.contextDockOpen";

function DockButton({
  icon,
  children,
  title,
  onClick,
}: {
  icon: ReactNode;
  children: ReactNode;
  title?: string;
  onClick?: () => void;
}) {
  return (
    <button type="button" className="context-card-row" title={title} onClick={onClick}>
      <span className="context-card-icon" aria-hidden="true">{icon}</span>
      <span className="context-card-text">{children}</span>
    </button>
  );
}

/** 右侧上下文卡片：只包住内容，不拉成一整条滚动槽。 */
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
      setFileNote("已复制路径");
      window.setTimeout(() => setFileNote(""), 1600);
    } catch {
      onWorkspace();
    }
  }

  const stats = changeSummary ? parseChangeSummary(changeSummary) : null;
  const showGit = Boolean(branch || stats);

  return (
    <aside className={`context-dock${open ? " is-open" : " is-collapsed"}`} aria-label="上下文">
      {open && (
        <div className="context-card">
          <div className="context-card-head">
            <button type="button" className="context-card-main" title={workspacePath ?? undefined} onClick={onWorkspace}>
              <span className="context-card-icon" aria-hidden="true"><Folder size={15} strokeWidth={1.75} /></span>
              <span className="context-card-text">{workspaceName || "未选择工作区"}</span>
            </button>
            <button
              type="button"
              className="context-card-ghost"
              title={fileNote || workspacePath || "打开文件夹"}
              aria-label={fileNote || "打开文件夹"}
              onClick={() => void openFiles()}
            >
              <FolderOpen size={15} strokeWidth={1.75} />
            </button>
          </div>
          {showGit && (
            <>
              <div className="context-card-sep" role="separator" />
              {branch && (
                <div className="context-card-row is-static" title={`分支 ${branch}`}>
                  <span className="context-card-icon" aria-hidden="true"><GitBranch size={15} strokeWidth={1.75} /></span>
                  <span className="context-card-text">{branch}</span>
                </div>
              )}
              {stats && (
                <div className="context-card-row is-static" title={changeSummary ?? undefined}>
                  <span className="context-card-icon" aria-hidden="true"><Diff size={15} strokeWidth={1.75} /></span>
                  <span className="context-card-text">更改</span>
                  <span className="context-card-stats">{stats}</span>
                </div>
              )}
            </>
          )}
          <div className="context-card-sep" role="separator" />
          <DockButton
            icon={<MessageSquare size={15} strokeWidth={1.75} />}
            title={sidebarOpen ? "收起侧边任务" : "展开侧边任务"}
            onClick={onToggleSidebar}
          >
            {sidebarOpen ? "收起侧边任务" : "展开侧边任务"}
          </DockButton>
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
  if (!match) return summary;
  return (
    <>
      <span className="context-dock-add">+{match[1]}</span>
      <span className="context-dock-del">-{match[2]}</span>
    </>
  );
}
