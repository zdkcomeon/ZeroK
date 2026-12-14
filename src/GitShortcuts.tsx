import { ChevronDown, LoaderCircle } from "lucide-react";
import { useEffect, useId, useRef, useState, type RefObject } from "react";
import type { GitPublishResult, GitStatus } from "../shared/protocol";
import { get, post } from "./api";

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
  providerId,
  model,
  onPublished,
}: {
  workspaceId: string;
  providerId?: string;
  model?: string;
  onPublished?: () => void;
}) {
  const menuId = useId();
  const filesId = useId();
  const root = useRef<HTMLDivElement>(null);
  const [status, setStatus] = useState<GitStatus | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [filesOpen, setFilesOpen] = useState(false);
  const [busy, setBusy] = useState(false);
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
          if (!controller.signal.aborted) setStatus(null);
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
  }, [workspaceId]);

  async function publish(action: "commit" | "commit-and-push") {
    setMenuOpen(false);
    setFilesOpen(false);
    setBusy(true);
    setFailed(false);
    setNote(action === "commit-and-push" ? "正在生成提交说明并推送…" : "正在生成提交说明…");
    try {
      const response = await post("/git/publish", {
        workspaceId,
        action,
        ...(providerId && model ? { providerId, model } : {}),
      });
      const result: GitPublishResult = await response.json();
      setNote(result.summary);
      setFailed(false);
      onPublished?.();
      const next = await get<GitStatus>(`/git/status?workspaceId=${encodeURIComponent(workspaceId)}`);
      setStatus(next);
    } catch (error) {
      setFailed(true);
      setNote(error instanceof Error ? error.message : "提交失败。");
    } finally {
      setBusy(false);
    }
  }

  if (!status?.files.length) return note
    ? <p className={`composer-shortcut-note${failed ? " is-error" : ""}`} role="status">{note}</p>
    : null;

  const shown = status.files.slice(0, 12);
  const rest = status.files.length - shown.length;

  return (
    <div className="composer-shortcuts" ref={root}>
      <div className="shortcut-menu">
        <button
          type="button"
          className={`shortcut-pill${filesOpen ? " is-open" : ""}`}
          aria-expanded={filesOpen}
          aria-controls={filesId}
          title="查看当前更改"
          onClick={() => {
            setFilesOpen((open) => !open);
            setMenuOpen(false);
          }}
        >
          <span>更改</span>
          <span className="shortcut-add">+{status.added}</span>
          <span className="shortcut-del">-{status.deleted}</span>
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
          <button type="button" disabled={busy} onClick={() => void publish("commit-and-push")}>
            {busy ? <LoaderCircle size={13} className="spin" /> : null}
            <span>提交并推送</span>
          </button>
          <button
            type="button"
            aria-label="更多提交方式"
            aria-expanded={menuOpen}
            aria-controls={menuId}
            disabled={busy}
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
            <button type="button" role="menuitem" onClick={() => void publish("commit-and-push")}>提交并推送</button>
            <button type="button" role="menuitem" onClick={() => void publish("commit")}>仅提交</button>
          </div>
        )}
      </div>
      {note && <p className={`composer-shortcut-note${failed ? " is-error" : ""}`} role="status">{note}</p>}
    </div>
  );
}
