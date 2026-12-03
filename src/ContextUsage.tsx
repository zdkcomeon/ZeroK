import { Minus } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import {
  contextUsageColors,
  formatTokenCount,
  type ContextUsageReport,
} from "../shared/context-usage";
import { get } from "./api";

interface Props {
  workspaceId: string;
  threadId?: string | null;
  draft: string;
}

function ringStyle(percent: number) {
  const clamped = Math.max(0, Math.min(100, percent));
  const angle = (clamped / 100) * 360;
  // 0% 时仍保留一圈可见轨道，避免入口像坏掉的小点。
  return {
    background: `conic-gradient(var(--accent) ${angle}deg, color-mix(in srgb, var(--quiet) 45%, transparent) ${angle}deg)`,
  };
}

export function ContextUsageButton({ workspaceId, threadId, draft }: Props) {
  const panelId = useId();
  const root = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [report, setReport] = useState<ContextUsageReport | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!open) return;
    const onPointer = (event: MouseEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onPointer);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onPointer);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  useEffect(() => {
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      if (open) setLoading(true);
      setError("");
      const params = new URLSearchParams({ workspaceId });
      if (threadId) params.set("threadId", threadId);
      if (draft.trim()) params.set("draft", draft.trim().slice(0, 8_000));
      void get<ContextUsageReport>(`/context-usage?${params}`, controller.signal)
        .then((next) => {
          setReport(next);
          setLoading(false);
        })
        .catch((failure) => {
          if (controller.signal.aborted) return;
          if (open) setError(failure instanceof Error ? failure.message : "无法加载上下文用量。");
          setLoading(false);
        });
    }, open ? 120 : 450);
    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [open, workspaceId, threadId, draft]);

  const percent = report?.percent ?? 0;

  return (
    <div className="context-usage" ref={root}>
      <button
        type="button"
        className={`context-usage-trigger${open ? " is-open" : ""}`}
        aria-label="查看会话上下文用量"
        aria-expanded={open}
        aria-controls={panelId}
        title="上下文用量"
        onClick={() => setOpen((current) => !current)}
      >
        <span className="context-usage-ring" style={ringStyle(percent)} aria-hidden="true">
          <span className="context-usage-ring-hole" />
        </span>
      </button>
      {open && (
        <div className="context-usage-panel" id={panelId} role="dialog" aria-label="上下文用量">
          <div className="context-usage-header">
            <strong>上下文用量</strong>
            <span className="context-usage-hint">估算</span>
            <button type="button" className="context-usage-collapse" aria-label="收起" onClick={() => setOpen(false)}>
              <Minus size={14} />
            </button>
          </div>
          {loading && !report && <p className="context-usage-status">正在估算…</p>}
          {error && <p className="context-usage-status is-error" role="alert">{error}</p>}
          {report && (
            <>
              <div className="context-usage-summary">
                <span>已用 {report.percent}%</span>
                <span>~{formatTokenCount(report.usedTokens)} / {formatTokenCount(report.windowTokens)} Tokens</span>
              </div>
              <div className="context-usage-bar" aria-hidden="true">
                {report.segments.map((segment) => {
                  const width = report.usedTokens > 0
                    ? Math.max(segment.tokens > 0 ? 1.2 : 0, (segment.tokens / report.windowTokens) * 100)
                    : 0;
                  return (
                    <span
                      key={segment.kind}
                      style={{ width: `${width}%`, background: contextUsageColors[segment.kind] }}
                      title={`${segment.label} · ${formatTokenCount(segment.tokens)}`}
                    />
                  );
                })}
              </div>
              <ul className="context-usage-list">
                {report.segments.map((segment) => (
                  <li key={segment.kind}>
                    <span className="context-usage-swatch" style={{ background: contextUsageColors[segment.kind] }} />
                    <span className="context-usage-label">{segment.label}</span>
                    <span className="context-usage-tokens">{formatTokenCount(segment.tokens)}</span>
                  </li>
                ))}
              </ul>
            </>
          )}
        </div>
      )}
    </div>
  );
}
