import {
  CircleAlert, CircleCheck, ChevronDown, FileCode2, LoaderCircle, MessageCircleQuestion, ShieldAlert, Terminal,
} from "lucide-react";
import { isValidElement, memo, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import Markdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { agents, type Decision, type Interaction, type Thread, type ToolPart } from "../shared/protocol";
import { defaultProviderId, modelLabel } from "../shared/providers";
import { AgentGlyph, CopyButton } from "./WorkspaceChrome";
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
  Bash: "运行命令", AskUserQuestion: "询问详情",
};
const toolStatuses = {
  running: "运行中", done: "已完成", failed: "未完成", stopped: "已停止", unknown: "结果未返回",
};

const ToolActivity = memo(function ToolActivity({ tool }: { tool: ToolPart }) {
  return (
    <details className="tool-activity">
      <summary>
        <span className="tool-icon">{tool.name === "Bash" ? <Terminal size={15} /> : <FileCode2 size={15} />}</span>
        <strong>{toolLabels[tool.name] ?? tool.name}</strong><code>{tool.name}</code>
        <span className={`tool-status ${tool.status}`}>
          {tool.status === "running" && <LoaderCircle size={12} className="spin" />}{toolStatuses[tool.status]}
        </span>
        <ChevronDown className="tool-chevron" size={14} />
      </summary>
      <div className="tool-details">
        <span>输入</span><pre>{tool.input}</pre>
        {tool.output && <><span>输出</span><pre>{tool.output}</pre></>}
      </div>
    </details>
  );
});

interface InteractionCardProps {
  interaction: Interaction;
  respond: (id: string, decision: Decision) => Promise<void>;
}

function InteractionCard({ interaction, respond }: InteractionCardProps) {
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
      await respond(interaction.id, decision);
    } catch (error) {
      setError(error instanceof Error ? error.message : "响应发送失败，请重试。");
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
          <button type="button" className="primary-button" disabled={busy} onClick={() => void answer({ action: "allow" })}>允许一次</button>
        ) : (
          <button type="button" className="primary-button" disabled={busy || answers.some((value) => !value)}
            onClick={() => void answer({ action: "answer", answers })}>提交答案</button>
        )}
      </div>
    </section>
  );
}

interface TranscriptProps {
  thread: Thread;
  active: ActiveTurn | null;
  respond: (turnId: string, id: string, decision: Decision) => Promise<void>;
}

export function Transcript({ thread, active, respond }: TranscriptProps) {
  const agent = thread.agent ?? "claude";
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
              <div className="user-row"><div className="user-message">{turn.prompt}</div></div>
              <div className="assistant-header">
                <span className="assistant-icon"><AgentGlyph size={19} /></span>
                <strong>{agents[agent]}</strong>
                {agent === "claude" ? (
                  <span className="assistant-model">
                    {turn.providerId && turn.providerId !== defaultProviderId && `${turn.providerName ?? "自定义提供商"} · `}
                    {modelLabel(turn.providerId ?? defaultProviderId, turn.model)}
                  </span>
                ) : turn.model && <span className="assistant-model">{turn.model}</span>}
              </div>
              <div className="assistant-content">
                {turn.parts.map((part) => part.kind === "text"
                  ? (part.text && <MarkdownText key={part.id} text={part.text} />)
                  : <ToolActivity key={part.id} tool={part} />)}
                {interactions.map((interaction) => (
                  <InteractionCard key={interaction.id} interaction={interaction}
                    respond={(id, decision) => respond(turn.id, id, decision)} />
                ))}
                {running && interactions.length === 0 && (
                  <div className="working" role="status">
                    <LoaderCircle size={15} className="spin" />
                    {active?.stopping ? "正在停止…" : !active ? "任务正在运行，刷新可查看最新进度。"
                      : turn.parts.length ? "Agent 正在处理…" : "Agent 正在准备…"}
                  </div>
                )}
                {turn.error && <div className="turn-error" role="alert"><CircleAlert size={16} />{turn.error}</div>}
                {!running && (
                  <div className="turn-meta">
                    {turn.status === "complete" && <><CircleCheck size={14} /> 已完成</>}
                    {turn.status === "stopped" && "已停止"}
                    {turn.status === "error" && "本轮结束"}
                    {turn.elapsedMs !== undefined && <span>· {Math.max(1, Math.round(turn.elapsedMs / 1_000))} 秒</span>}
                    {turn.costUsd !== undefined && turn.costUsd > 0 && <span>· ${turn.costUsd.toFixed(4)}</span>}
                  </div>
                )}
              </div>
            </section>
          );
        })}
      </div>
    </div>
  );
}
