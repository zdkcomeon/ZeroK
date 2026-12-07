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
  providerId?: string;
  model: string;
  draft: string;
  running: boolean;
}

function ringStyle(percent: number) {
  const clamped = Math.max(0, Math.min(100, percent));
  const angle = (clamped / 100) * 360;
  // 0% 时仍保留一圈可见轨道，避免入口像坏掉的小点。
  return {
    background: `conic-gradient(var(--accent) ${angle}deg, color-mix(in srgb, var(--quiet) 45%, transparent) ${angle}deg)`,
  };
}

export function ContextUsageButton({ workspaceId, threadId, providerId, model, draft, running }: Props) {
  const panelId = useId();
  const root = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [report, setReport] = useState<ContextUsageReport | null>(null);
  const [error, setError] = useState("");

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
      setError("");
      const params = new URLSearchParams({ workspaceId });
      if (threadId) params.set("threadId", threadId);
      if (providerId && model) {
        params.set("providerId", providerId);
        params.set("model", model);
      }
      if (draft.trim()) params.set("draft", draft.trim().slice(0, 8_000));
      void get<ContextUsageReport>(`/context-usage?${params}`, controller.signal)
        .then((next) => {
          if (!controller.signal.aborted) setReport(next);
        })
        .catch((failure) => {
          if (controller.signal.aborted) return;
          if (open) setError(failure instanceof Error ? failure.message : "无法加载上下文用量。");
        });
    }, open ? 120 : 450);
    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [open, workspaceId, threadId, providerId, model, draft, running]);

  const windowTokens = report?.windowTokens;
  const percent = report?.percent;
  const knownWindow = windowTokens != null && percent != null;

  return (
    <div className="context-usage" ref={root}>
      <button
        type="button"
        className={`context-usage-trigger${open ? " is-open" : ""}`}
        aria-label="查看会话上下文用量"
        aria-expanded={open}
        aria-controls={panelId}
        title={report && !knownWindow ? "上下文用量（上限未知）" : "上下文用量"}
        onClick={() => setOpen((current) => !current)}
      >
        <span className="context-usage-ring" style={ringStyle(percent ?? 0)} aria-hidden="true">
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
          {!report && !error && <p className="context-usage-status">正在估算…</p>}
          {error && <p className="context-usage-status is-error" role="alert">{error}</p>}
          {report && (
            <>
              <div className="context-usage-summary">
                <span>{knownWindow ? `已用 ${percent}%` : "上下文上限未知"}</span>
                <span title={knownWindow ? `${windowTokens.toLocaleString()} Tokens` : undefined}>
                  ~{formatTokenCount(report.usedTokens)}{knownWindow && ` / ${formatTokenCount(windowTokens)}`} Tokens
                </span>
              </div>
              {knownWindow && (
                <div className="context-usage-bar" aria-hidden="true">
                  {report.segments.map((segment) => (
                    <span
                      key={segment.kind}
                      style={{ width: `${(segment.tokens / windowTokens) * 100}%`, background: contextUsageColors[segment.kind] }}
                      title={`${segment.label} · ${formatTokenCount(segment.tokens)}`}
                    />
                  ))}
                </div>
              )}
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
