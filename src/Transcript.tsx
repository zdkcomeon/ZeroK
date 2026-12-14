import {
  CircleAlert, ChevronDown, FileCode2, LoaderCircle, MessageCircleQuestion, ShieldAlert, Terminal,
} from "lucide-react";
import { isValidElement, memo, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import Markdown from "react-markdown";
import remarkGfm from "remark-gfm";
import {
  type Decision, type Interaction, type Part, type ThinkingPart, type Thread, type ToolPart, type Turn,
} from "../shared/protocol";
import { modelLabel } from "../shared/providers";
import { CopyButton } from "./WorkspaceChrome";
import type { ActiveTurn } from "./useWorkspace";

function CodeBlock({ children }: { children?: ReactNode }) {
  const code = isValidElement<{ className?: string; children?: ReactNode }>(children) ? children.props : null;
  const text = typeof code?.children === "string" ? code.children.replace(/\n$/, "") : "";
  const language = code?.className?.replace(/^language-/, "") || "text";
  return (
    <div className="code-block">
      <div className="code-header"><span>{language}</span><CopyButton value={text} label="复制代码" /></div>
      <pre>{children}</pre>
    </div>
  );
}

const MarkdownText = memo(function MarkdownText({ text }: { text: string }) {
  return (
    <div className="markdown">
      <Markdown skipHtml remarkPlugins={[remarkGfm]} components={{
        pre: CodeBlock,
        a: ({ children, href }) => <a href={href} target="_blank" rel="noreferrer">{children}</a>,
        img: ({ alt }) => <span>{alt ? `[图片：${alt}]` : "[图片]"}</span>,
      }}>{text}</Markdown>
    </div>
  );
});

const toolLabels: Record<string, string> = {
  Read: "读取文件", Grep: "搜索内容", Glob: "查找文件", Edit: "编辑文件", Write: "写入文件",
  NotebookEdit: "编辑笔记本", Bash: "运行命令", AskUserQuestion: "询问详情",
  TodoWrite: "更新任务", WebSearch: "搜索网页", WebFetch: "读取网页", Skill: "使用技能",
};
const toolStatuses = {
  running: "运行中", done: "已完成", failed: "未完成", stopped: "已停止", unknown: "结果未返回",
};

/** Cursor 风格时长：2s / 2m 10s */
function formatDuration(ms?: number) {
  if (ms === undefined || !Number.isFinite(ms) || ms < 0) return undefined;
  const total = Math.max(1, Math.round(ms / 1_000));
  if (total < 60) return `${total}s`;
  const minutes = Math.floor(total / 60);
  const seconds = total % 60;
  return seconds ? `${minutes}m ${seconds}s` : `${minutes}m`;
}

function formatSeconds(ms?: number) {
  if (ms === undefined || !Number.isFinite(ms) || ms < 0) return undefined;
  return Math.max(1, Math.round(ms / 1_000));
}

function summarizeTools(tools: ToolPart[]) {
  let reads = 0;
  let searches = 0;
  let edits = 0;
  let commands = 0;
  let others = 0;
  for (const tool of tools) {
    if (tool.name === "Read" || tool.name === "Glob") reads += 1;
    else if (tool.name === "Grep") searches += 1;
    else if (tool.name === "Edit" || tool.name === "Write") edits += 1;
    else if (tool.name === "Bash") commands += 1;
    else others += 1;
  }
  const bits: string[] = [];
  if (reads) bits.push(`已探索 ${reads} 个文件`);
  if (searches) bits.push(`${searches} 次搜索`);
  if (edits) bits.push(`已编辑 ${edits} 个文件`);
  if (commands) bits.push(`运行了 ${commands} 个命令`);
  if (others) bits.push(`${others} 个工具`);
  return bits.join(" · ") || `调用了 ${tools.length} 个工具`;
}

const ToolActivity = memo(function ToolActivity({ tool }: { tool: ToolPart }) {
  const label = toolLabels[tool.name];
  return (
    <details className="trail-tool">
      <summary>
        <span className="trail-tool-icon">{tool.name === "Bash" ? <Terminal size={12} /> : <FileCode2 size={12} />}</span>
        <span className="trail-tool-name">{label ?? tool.name}</span>
        {label && <code>{tool.name}</code>}
        <span className={`trail-tool-status ${tool.status}`}>
          {tool.status === "running" && <LoaderCircle size={11} className="spin" />}{toolStatuses[tool.status]}
        </span>
        <ChevronDown className="trail-chevron" size={12} />
      </summary>
      <div className="trail-tool-details">
        <span>输入</span><pre>{tool.input}</pre>
        {tool.output && <><span>输出</span><pre>{tool.output}</pre></>}
      </div>
    </details>
  );
});

const ThinkingRow = memo(function ThinkingRow({
  parts, openDefault, live,
}: {
  parts: ThinkingPart[];
  openDefault: boolean;
  live: boolean;
}) {
  const text = parts.map((part) => part.text.trim()).filter(Boolean).join("\n\n");
  if (!text) return null;
  const duration = formatDuration(parts.reduce((sum, part) => sum + (part.elapsedMs ?? 0), 0) || undefined);
  return (
    <details className={`trail-row trail-thinking${live ? " is-live" : ""}`} {...(openDefault ? { open: true } : {})}>
      <summary>
        <span>{duration ? `思考了 ${duration}` : live ? "正在思考" : "思考过程"}</span>
        <ChevronDown className="trail-chevron" size={13} />
      </summary>
      <div className="trail-thinking-body">{text}</div>
    </details>
  );
});

const ToolsRow = memo(function ToolsRow({
  tools, openDefault, live,
}: {
  tools: ToolPart[];
  openDefault: boolean;
  live: boolean;
}) {
  if (!tools.length) return null;
  const running = tools.some((tool) => tool.status === "running");
  return (
    <details className={`trail-row trail-tools${live || running ? " is-live" : ""}`} {...(openDefault || running ? { open: true } : {})}>
      <summary>
        <span>{summarizeTools(tools)}</span>
        {running && <LoaderCircle size={12} className="spin trail-spin" />}
        <ChevronDown className="trail-chevron" size={13} />
      </summary>
      <div className="trail-tools-body">
        {tools.map((tool) => <ToolActivity key={tool.id} tool={tool} />)}
      </div>
    </details>
  );
});

type RenderChunk =
  | { type: "text"; part: Extract<Part, { kind: "text" }> }
  | { type: "thinking"; parts: ThinkingPart[] }
  | { type: "tools"; parts: ToolPart[] };

function groupParts(parts: Part[]): RenderChunk[] {
  const chunks: RenderChunk[] = [];
  for (const part of parts) {
    if (part.kind === "text") {
      if (part.text.trim()) chunks.push({ type: "text", part });
      continue;
    }
    if (part.kind === "thinking") {
      const last = chunks.at(-1);
      if (last?.type === "thinking") last.parts.push(part);
      else chunks.push({ type: "thinking", parts: [part] });
      continue;
    }
    const last = chunks.at(-1);
    if (last?.type === "tools") last.parts.push(part);
    else chunks.push({ type: "tools", parts: [part] });
  }
  return chunks;
}

/** 最终回答之前的思考 / 工具 / 中间文本，一并收进过程区。 */
function splitProcessAndAnswer(chunks: RenderChunk[]) {
  let lastProcess = -1;
  for (let index = 0; index < chunks.length; index++) {
    if (chunks[index].type !== "text") lastProcess = index;
  }
  if (lastProcess < 0) return { process: [] as RenderChunk[], answer: chunks };
  return {
    process: chunks.slice(0, lastProcess + 1),
    answer: chunks.slice(lastProcess + 1),
  };
}

function renderTrailChunk(chunk: RenderChunk, openDefault: boolean, live: boolean) {
  if (chunk.type === "text") {
    return <div key={chunk.part.id} className={`trail-note${live ? " is-live" : ""}`}>{chunk.part.text}</div>;
  }
  if (chunk.type === "thinking") {
    return (
      <ThinkingRow
        key={`thinking-${chunk.parts[0].id}`}
        parts={chunk.parts}
        openDefault={openDefault}
        live={live}
      />
    );
  }
  return (
    <ToolsRow
      key={`work-${chunk.parts[0].id}`}
      tools={chunk.parts}
      openDefault={openDefault}
      live={live}
    />
  );
}

function useLiveElapsed(startedAt: number | undefined, running: boolean) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!running || startedAt === undefined) return;
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [running, startedAt]);
  if (!running || startedAt === undefined) return undefined;
  return Math.max(0, now - startedAt);
}

/** Cursor 风格：已工作一行收起，展开后是思考 / 工具摘要时间线。 */
const ProcessTrail = memo(function ProcessTrail({
  chunks, elapsedMs, startedAt, running,
}: {
  chunks: RenderChunk[];
  elapsedMs?: number;
  startedAt?: number;
  running: boolean;
}) {
  const liveElapsed = useLiveElapsed(startedAt, running);
  if (!chunks.length) return null;
  const duration = formatDuration(running ? liveElapsed : elapsedMs);
  const steps = chunks.length;
  return (
    <details className={`trail-work${running ? " is-running" : ""}`} {...(running ? { open: true } : {})}>
      <summary>
        <span className="trail-work-label">
          {running && <LoaderCircle size={13} className="spin" />}
          <span>{running ? "工作中" : duration ? `已工作 用时 ${duration}` : "已工作"}</span>
          {running && duration && <span className="trail-work-meta">{duration}</span>}
          {running && steps > 0 && <span className="trail-work-meta">{steps} 步</span>}
        </span>
        <ChevronDown className="trail-chevron" size={14} />
      </summary>
      <div className="trail-work-body">
        {chunks.map((chunk, index) => renderTrailChunk(chunk, running && index === chunks.length - 1, running && index === chunks.length - 1))}
      </div>
    </details>
  );
});

interface InteractionCardProps {
  interaction: Interaction;
  respond: (id: string, decision: Decision) => Promise<void>;
  onAllowSession?: () => void;
}

function InteractionCard({ interaction, respond, onAllowSession }: InteractionCardProps) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const questions = interaction.kind === "question" ? interaction.questions : [];
  const [choices, setChoices] = useState<Record<number, string[]>>({});
  const [other, setOther] = useState<Record<number, string>>({});
  const answers = questions.map((_, index) => other[index]?.trim() || choices[index]?.join(", ") || "");

  function choose(index: number, label: string, multiSelect: boolean) {
    setOther((current) => ({ ...current, [index]: "" }));
    setChoices((current) => {
      const previous = current[index] || [];
      const next = !multiSelect ? [label] : previous.includes(label)
        ? previous.filter((value) => value !== label)
        : [...previous, label];
      return { ...current, [index]: next };
    });
  }

  async function answer(decision: Decision) {
    setBusy(true);
    setError("");
    try {
      if (decision.action === "allow-session") onAllowSession?.();
      await respond(interaction.id, decision);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "响应发送失败，请重试。");
      setBusy(false);
    }
  }

  return (
    <section className={`interaction-card ${interaction.kind}`} aria-label={interaction.kind === "approval" ? "工具审批" : "Agent 的问题"}>
      <div className="interaction-title">
        <span className="interaction-icon">{interaction.kind === "approval" ? <ShieldAlert size={18} /> : <MessageCircleQuestion size={18} />}</span>
        <div>
          <strong>{interaction.kind === "approval" ? `批准${toolLabels[interaction.name] ?? interaction.name}？` : "Agent 有几个问题"}</strong>
          <p>{interaction.kind === "approval" ? "请确认下方的操作内容。" : "回答后，Agent 将继续当前任务。"}</p>
        </div>
      </div>
      {interaction.kind === "approval" ? (
        <>
          {interaction.reason && <p className="interaction-reason">{interaction.reason}</p>}
          <pre className="interaction-input" tabIndex={0}>{interaction.input}</pre>
        </>
      ) : questions.map((question, index) => (
        <fieldset key={index} className="question" disabled={busy}>
          <legend>{question.question} {question.multiSelect && <span>（可多选）</span>}</legend>
          {question.options.map((option) => (
            <label className="question-option" key={option.label}>
              <input type={question.multiSelect ? "checkbox" : "radio"} name={`${interaction.id}-${index}`}
                checked={!other[index] && (choices[index] ?? []).includes(option.label)}
                onChange={() => choose(index, option.label, question.multiSelect)} />
              <span><strong>{option.label}</strong><small>{option.description}</small></span>
            </label>
          ))}
          <input className="other-answer" aria-label={`其他答案：${question.question}`} placeholder="或填写其他答案…"
            value={other[index] ?? ""} maxLength={4_000} onChange={(event) => {
              const value = event.target.value;
              setOther((current) => ({ ...current, [index]: value }));
              setChoices((current) => ({ ...current, [index]: [] }));
            }} />
        </fieldset>
      ))}
      {error && <p role="alert" className="interaction-error">{error}</p>}
      <div className="interaction-actions">
        <button type="button" className="secondary-button" disabled={busy} onClick={() => void answer({ action: "deny" })}>
          {interaction.kind === "approval" ? "拒绝" : "跳过"}
        </button>
        {interaction.kind === "approval" ? (
          <>
            <button type="button" className="secondary-button" disabled={busy}
              title="允许本次，本轮后续自动允许，并把这条指令写入白名单"
              onClick={() => void answer({ action: "allow-session" })}>
              此后自动允许
            </button>
            <button type="button" className="primary-button" disabled={busy} onClick={() => void answer({ action: "allow" })}>
              允许一次
            </button>
          </>
        ) : (
          <button type="button" className="primary-button" disabled={busy || answers.some((value) => !value)}
            onClick={() => void answer({ action: "answer", answers })}>提交答案</button>
        )}
      </div>
    </section>
  );
}

function TurnBody({
  turn, running, interactions, respond, onAllowSession,
}: {
  turn: Turn;
  running: boolean;
  interactions: Interaction[];
  respond: (id: string, decision: Decision) => Promise<void>;
  onAllowSession?: () => void;
}) {
  const { process, answer } = splitProcessAndAnswer(groupParts(turn.parts));
  const toolsRunning = process.some((chunk) => (
    chunk.type === "tools" && chunk.parts.some((tool) => tool.status === "running")
  ));
  return (
    <>
      {!running && (
        <div className="turn-meta">
          {turn.status === "complete" && "已完成"}
          {turn.status === "stopped" && "已停止"}
          {turn.status === "error" && "本轮结束"}
          {turn.elapsedMs !== undefined && <span>用时 {formatSeconds(turn.elapsedMs)} 秒</span>}
          {(turn.providerId || turn.model) && (
            <span>
              {turn.providerName ? `${turn.providerName} · ` : ""}
              {modelLabel(turn.providerId ?? "", turn.model)}
            </span>
          )}
          {turn.costUsd !== undefined && turn.costUsd > 0 && <span>${turn.costUsd.toFixed(4)}</span>}
        </div>
      )}
      <ProcessTrail chunks={process} elapsedMs={turn.elapsedMs} startedAt={turn.startedAt} running={running} />
      {answer.map((chunk) => chunk.type === "text"
        ? <MarkdownText key={chunk.part.id} text={chunk.part.text} />
        : null)}
      {interactions.map((interaction) => (
        <InteractionCard key={interaction.id} interaction={interaction} respond={respond} onAllowSession={onAllowSession} />
      ))}
      {running && interactions.length === 0 && !toolsRunning && (
        <div className="working" role="status">
          <LoaderCircle size={15} className="spin" />
          {turn.parts.some((part) => part.kind === "thinking" && !part.text.trim()) ? "正在思考…"
            : turn.parts.length ? "Agent 正在处理…" : "Agent 正在准备…"}
        </div>
      )}
      {turn.error && <div className="turn-error" role="alert"><CircleAlert size={16} />{turn.error}</div>}
    </>
  );
}

interface TranscriptProps {
  thread: Thread;
  active: ActiveTurn | null;
  respond: (turnId: string, id: string, decision: Decision) => Promise<void>;
  onAllowSession?: () => void;
}

export function Transcript({ thread, active, respond, onAllowSession }: TranscriptProps) {
  const scroller = useRef<HTMLDivElement>(null);
  const pinned = useRef(true);
  useLayoutEffect(() => {
    pinned.current = true;
  }, [thread.id]);
  useLayoutEffect(() => {
    const element = scroller.current;
    if (element && pinned.current) element.scrollTop = element.scrollHeight;
  }, [thread, active]);

  return (
    <div className="transcript" ref={scroller} onScroll={(event) => {
      const { scrollHeight, scrollTop, clientHeight } = event.currentTarget;
      pinned.current = scrollHeight - scrollTop - clientHeight < 120;
    }}>
      <div className="transcript-content">
        {thread.turns.map((turn) => {
          const interactions = active?.turnId === turn.id ? active.interactions : [];
          const running = turn.status === "running";
          return (
            <section className="turn" key={turn.id}>
              <div className="user-row">
                <div className="user-message">
                  {turn.prompt}
                  {turn.attachments && turn.attachments.length > 0 && (
                    <div className="user-attachments">
                      {turn.attachments.map((item) => (
                        <div key={item.id} className="user-attachment-chip" title={item.name}>
                          {item.previewDataUrl ? (
                            <img src={item.previewDataUrl} alt="" className="user-attachment-thumb" />
                          ) : null}
                          <span>{item.name}</span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
              <div className="assistant-content">
                <TurnBody
                  turn={turn}
                  running={running}
                  interactions={interactions}
                  respond={(id, decision) => respond(turn.id, id, decision)}
                  onAllowSession={onAllowSession}
                />
              </div>
            </section>
          );
        })}
      </div>
    </div>
  );
}
