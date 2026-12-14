import { ChevronDown } from "lucide-react";
import { useEffect, useId, useRef, useState, type RefObject } from "react";
import type { GitStatus } from "../shared/protocol";
import type { GitPublishAction } from "../shared/preferences";
import { get } from "./api";

const actionLabels: Record<GitPublishAction, string> = {
  commit: "仅提交",
  "commit-and-push": "提交并推送",
};
const statusLabels = {
  added: "新增",
  modified: "修改",
  deleted: "删除",
  renamed: "重命名",
  untracked: "未跟踪",
} as const;

function useDismissible(open: boolean, root: RefObject<HTMLElement | null>, onClose: () => void) {
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  useEffect(() => {
    if (!open) return;
    function onPointerDown(event: PointerEvent) {
      if (!root.current?.contains(event.target as Node)) closeRef.current();
    }
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") closeRef.current();
    }
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open, root]);
}

export function GitShortcuts({
  workspaceId,
  action,
  onAction,
  refreshKey,
  onCommit,
}: {
  workspaceId: string;
  action: GitPublishAction;
  onAction: (action: GitPublishAction) => void;
  refreshKey: string;
  onCommit: (action: GitPublishAction) => "started" | "queued" | "missing-model";
}) {
  const menuId = useId();
  const filesId = useId();
  const root = useRef<HTMLDivElement>(null);
  const [status, setStatus] = useState<GitStatus | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [filesOpen, setFilesOpen] = useState(false);
  const [note, setNote] = useState("");
  const [failed, setFailed] = useState(false);
  useDismissible(menuOpen || filesOpen, root, () => {
    setMenuOpen(false);
    setFilesOpen(false);
  });

  useEffect(() => {
    const controller = new AbortController();
    let timer = 0;
    const load = () => {
      if (document.hidden) return;
      get<GitStatus>(`/git/status?workspaceId=${encodeURIComponent(workspaceId)}`, controller.signal)
        .then((next) => {
          if (!controller.signal.aborted) setStatus(next);
        })
        .catch(() => {
          // Keep the last counts. A failed refresh should not hide the shortcuts.
        });
    };
    load();
    timer = window.setInterval(load, 5_000);
    window.addEventListener("focus", load);
    return () => {
      controller.abort();
      window.clearInterval(timer);
      window.removeEventListener("focus", load);
    };
  }, [workspaceId, refreshKey]);

  function choose(next: GitPublishAction) {
    onAction(next);
    start(next);
  }

  function start(next: GitPublishAction) {
    setMenuOpen(false);
    setFilesOpen(false);
    const result = onCommit(next);
    setFailed(result === "missing-model");
    setNote(result === "queued"
      ? "已排在当前任务之后，会先总结提交说明再提交。"
      : result === "missing-model"
        ? "请先选择模型。"
        : "已在后台开始：先总结提交说明，再提交代码。");
  }

  const added = status?.added ?? 0;
  const deleted = status?.deleted ?? 0;
  const hasChanges = !status || status.files.length > 0;
  const shown = status?.files.slice(0, 12) ?? [];
  const rest = (status?.files.length ?? 0) - shown.length;

  return (
    <div className="composer-shortcuts" ref={root}>
      <div className="shortcut-menu">
        <button
          type="button"
          className={`shortcut-pill${filesOpen ? " is-open" : ""}`}
          aria-expanded={filesOpen}
          aria-controls={filesId}
          title={hasChanges ? "查看当前更改" : "没有可提交的更改"}
          disabled={!shown.length}
          onClick={() => {
            setFilesOpen((open) => !open);
            setMenuOpen(false);
          }}
        >
          <span>更改</span>
          <span className="shortcut-add">+{added}</span>
          <span className="shortcut-del">-{deleted}</span>
        </button>
        {filesOpen && (
          <div className="shortcut-popover" id={filesId} role="listbox" aria-label="当前更改">
            {shown.map((file) => (
              <div key={`${file.status}:${file.path}`} className="shortcut-file" role="option">
                <span>{statusLabels[file.status]}</span>
                <code title={file.path}>{file.path}</code>
              </div>
            ))}
            {rest > 0 && <div className="shortcut-file-more">还有 {rest} 个文件</div>}
          </div>
        )}
      </div>
      <div className="shortcut-menu">
        <div className={`shortcut-pill shortcut-publish${menuOpen ? " is-open" : ""}`}>
          <button type="button" disabled={!hasChanges} title={hasChanges ? actionLabels[action] : "没有可提交的更改"} onClick={() => start(action)}>
            <span>{actionLabels[action]}</span>
          </button>
          <button
            type="button"
            aria-label="更多提交方式"
            aria-expanded={menuOpen}
            aria-controls={menuId}
            disabled={false}
            onClick={() => {
              setMenuOpen((open) => !open);
              setFilesOpen(false);
            }}
          >
            <ChevronDown size={13} />
          </button>
        </div>
        {menuOpen && (
          <div className="shortcut-popover" id={menuId} role="menu">
            <button type="button" role="menuitem" className={action === "commit-and-push" ? "is-selected" : ""} onClick={() => choose("commit-and-push")}>提交并推送</button>
            <button type="button" role="menuitem" className={action === "commit" ? "is-selected" : ""} onClick={() => choose("commit")}>仅提交</button>
          </div>
        )}
      </div>
      {note && <p className={`composer-shortcut-note${failed ? " is-error" : ""}`} role="status">{note}</p>}
    </div>
  );
}
