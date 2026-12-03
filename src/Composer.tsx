import { ArrowUp, Bot, Cable, ChevronDown, Cpu, GitBranch, ShieldCheck, Square } from "lucide-react";
import { useLayoutEffect, useRef, useState, type FormEvent, type KeyboardEvent, type RefObject } from "react";
import { agentModes, agents, maxPromptLength, modes, type Agent, type Mode } from "../shared/protocol";
import { modelLabel, providerIsReady, type ProviderProfile } from "../shared/providers";
import { ContextUsageButton } from "./ContextUsage";

function BranchTag({ branch }: { branch: string }) {
  const textRef = useRef<HTMLSpanElement>(null);
  const [truncated, setTruncated] = useState(false);

  useLayoutEffect(() => {
    const node = textRef.current;
    if (!node) return;
    const update = () => setTruncated(node.scrollWidth > node.clientWidth + 1);
    update();
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(update);
    observer?.observe(node);
    return () => observer?.disconnect();
  }, [branch]);

  return (
    <span className="branch-tag composer-branch" title={truncated ? branch : undefined} aria-label={`Git 分支：${branch}`}>
      <GitBranch size={13} aria-hidden="true" />
      <span ref={textRef}>{branch}</span>
    </span>
  );
}

interface Props {
  value: string;
  onChange: (value: string) => void;
  onSend: () => void;
  onStop: () => void;
  agent: Agent;
  setAgent: (agent: Agent) => void;
  providers: ProviderProfile[];
  provider: ProviderProfile | undefined;
  setProvider: (id: string) => void;
  model: string;
  setModel: (model: string) => void;
  mode: Mode;
  setMode: (mode: Mode) => void;
  branch?: string | null;
  workspaceId?: string | null;
  threadId?: string | null;
  running: boolean;
  stopping: boolean;
  stopAvailable: boolean;
  disabled: boolean;
  field: RefObject<HTMLTextAreaElement | null>;
  followUp?: boolean;
}

export function Composer(props: Props) {
  const { value, onChange, onSend, onStop, agent, setAgent, providers, provider, setProvider, model, setModel, mode, setMode,
    branch, workspaceId, threadId, running, stopping, stopAvailable, disabled, field, followUp } = props;
  const canSend = value.trim() && !running && !disabled;
  useLayoutEffect(() => {
    if (!field.current) return;
    field.current.style.height = "auto";
    field.current.style.height = `${Math.min(field.current.scrollHeight, followUp ? 160 : 220)}px`;
  }, [field, value, followUp]);

  function submit(event: FormEvent) {
    event.preventDefault();
    if (canSend) onSend();
  }

  function onKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing || event.keyCode === 229) return;
    event.preventDefault();
    if (canSend) onSend();
  }

  return (
    <form className={`composer${followUp ? " is-follow-up" : " is-welcome"}`} onSubmit={submit}>
      <textarea
        ref={field}
        aria-label="任务输入"
        placeholder={followUp ? "继续这个任务，或补充更多细节…" : "描述任务，或询问关于这个项目的问题…"}
        value={value}
        maxLength={maxPromptLength}
        rows={followUp ? 2 : 3}
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={onKeyDown}
      />
      <div className="composer-bar">
        <div className="composer-options">
          <label className="select-control agent-select" title={followUp ? "已有任务沿用创建时的执行框架" : "执行框架"}>
            <Bot size={15} />
            <select aria-label="执行框架" value={agent} disabled={running || followUp} onChange={(event) => setAgent(event.target.value as Agent)}>
              {Object.entries(agents).map(([id, name]) => <option key={id} value={id}>{name}</option>)}
            </select>
            <ChevronDown size={13} className="select-chevron" />
          </label>
          {agent === "claude" && (
            <>
              <label className="select-control provider-select">
                <Cable size={15} />
                <select aria-label="提供商" title={provider?.name} value={provider?.id ?? ""} disabled={running || providers.length === 0}
                  onChange={(event) => setProvider(event.target.value)}>
                  <option value="" disabled>选择提供商</option>
                  {providers.map((profile) => (
                    <option key={profile.id} value={profile.id}>
                      {profile.name}{!providerIsReady(profile) ? "（待配置）" : ""}
                    </option>
                  ))}
                </select>
                <ChevronDown size={13} className="select-chevron" />
              </label>
              <label className="select-control model-select">
                <Cpu size={15} />
                <select aria-label="模型" title={model} value={model} disabled={running || !provider} onChange={(event) => setModel(event.target.value)}>
                  {!provider && <option value="">选择模型</option>}
                  {provider?.models.map((id) => <option key={id} value={id}>{modelLabel(provider.id, id)}</option>)}
                </select>
                <ChevronDown size={13} className="select-chevron" />
              </label>
            </>
          )}
          <label className="select-control">
            <ShieldCheck size={15} />
            <select aria-label="工具权限" value={mode} disabled={running} onChange={(event) => setMode(event.target.value as Mode)}>
              {agentModes[agent].map((id) => <option key={id} value={id}>{modes[id]}</option>)}
            </select>
            <ChevronDown size={13} className="select-chevron" />
          </label>
        </div>
        <div className="composer-actions">
          {branch && <BranchTag branch={branch} />}
          {workspaceId && (
            <ContextUsageButton workspaceId={workspaceId} threadId={threadId} draft={value} />
          )}
          {running ? (
            <button className="send-button stop-button" type="button" aria-label="停止任务" title="停止任务"
              onClick={onStop} disabled={stopping || !stopAvailable}>
              <Square size={13} fill="currentColor" />
            </button>
          ) : (
            <button className="send-button" type="submit" disabled={!canSend} aria-label="发送任务" title="发送任务">
              <ArrowUp size={20} strokeWidth={2.3} />
            </button>
          )}
        </div>
      </div>
    </form>
  );
}
