import { ArrowUp, Bot, Check, ChevronDown, Eye, FileText, GitBranch, Plus, ShieldCheck, SlidersHorizontal, Square, X, Zap } from "lucide-react";
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent, type RefObject } from "react";
import {
  guessMimeType, isImageMimeType, isSupportedAttachment, maxAttachmentBytes, maxAttachmentCount,
  maxAttachmentTotalBytes, type PromptAttachment,
} from "../shared/attachments";
import {
  defaultMcpConfig, defaultSkillsConfig,
  type McpConfigFile, type SkillsConfigFile,
} from "../shared/extensions";
import { availableModes, maxPromptLength, modes, type Mode, type ThinkingEffort } from "../shared/protocol";
import { modelLabel, providerIsReady, type ProviderProfile } from "../shared/providers";
import { commitTaskPrompt } from "../shared/commit-task";
import type { GitPublishAction } from "../shared/preferences";
import { get } from "./api";
import { CommandPalette } from "./CommandPalette";
import {
  activeMcpServers, activeSkills, applyCommandItem, buildCommandItems, detectCommandTrigger,
  filterCommandItems, type CommandItem, type TriggerMatch,
} from "./composer-commands";
import { ContextUsageButton } from "./ContextUsage";
import { GitShortcuts } from "./GitShortcuts";

const modeChipLabels: Record<(typeof availableModes)[number], string> = {
  auto: "自动写",
  review: "审批",
  read: "只读",
};
const modeDetails: Record<(typeof availableModes)[number], string> = {
  auto: "直接改工作区代码并执行命令",
  review: "改文件和执行命令前先确认",
  read: "只读取和搜索，不改文件",
};
const modeChipIcons = {
  review: ShieldCheck,
  auto: Zap,
  read: Eye,
} as const;

type DraftAttachment = PromptAttachment & { previewUrl?: string };

const attachmentAccept = [
  "image/jpeg", "image/png", "image/gif", "image/webp",
  "application/pdf",
  "text/*",
  ".md", ".markdown", ".txt", ".csv", ".tsv", ".json", ".yml", ".yaml", ".toml",
  ".xml", ".html", ".css", ".js", ".jsx", ".ts", ".tsx", ".mjs", ".cjs",
  ".py", ".go", ".rs", ".java", ".kt", ".swift", ".rb", ".php", ".sh", ".sql", ".log",
].join(",");

function formatBytes(size: number) {
  if (size < 1024) return `${size} B`;
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(size < 10_240 ? 1 : 0)} KB`;
  return `${(size / (1024 * 1024)).toFixed(1)} MB`;
}

function readAttachment(file: File): Promise<DraftAttachment> {
  return new Promise((resolve, reject) => {
    const mimeType = (file.type || guessMimeType(file.name)).toLowerCase();
    if (!isSupportedAttachment(mimeType, file.name)) {
      reject(new Error(`暂不支持「${file.name}」这类附件。`));
      return;
    }
    if (file.size > maxAttachmentBytes) {
      reject(new Error(`「${file.name}」超过 ${formatBytes(maxAttachmentBytes)} 上限。`));
      return;
    }
    const reader = new FileReader();
    reader.onerror = () => reject(new Error(`读取「${file.name}」失败。`));
    reader.onload = () => {
      const dataUrl = String(reader.result ?? "");
      const comma = dataUrl.indexOf(",");
      const data = comma >= 0 ? dataUrl.slice(comma + 1) : dataUrl;
      if (!data) {
        reject(new Error(`「${file.name}」内容为空。`));
        return;
      }
      resolve({
        id: crypto.randomUUID(),
        name: file.name,
        mimeType,
        size: file.size,
        data,
        previewUrl: isImageMimeType(mimeType) ? URL.createObjectURL(file) : undefined,
        previewDataUrl: isImageMimeType(mimeType) && file.size <= 400_000 ? dataUrl : undefined,
      });
    };
    reader.readAsDataURL(file);
  });
}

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
    <span className="composer-chip composer-branch" title={truncated ? branch : undefined} aria-label={`Git 分支：${branch}`}>
      <GitBranch size={13} aria-hidden="true" />
      <span ref={textRef}>{branch}</span>
    </span>
  );
}

const effortLabels: Record<ThinkingEffort, string> = {
  default: "默认",
  low: "低",
  medium: "中",
  high: "高",
  xhigh: "很高",
  max: "最高",
};

function useDismissibleOpen(open: boolean, root: RefObject<HTMLElement | null>, onClose: () => void) {
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  useEffect(() => {
    if (!open) return;
    function onPointerDown(event: PointerEvent) {
      if (!root.current?.contains(event.target as Node)) closeRef.current();
    }
    function onKeyDown(event: globalThis.KeyboardEvent) {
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

function ModelPicker({
  providers, provider, model, setProvider, setModel, disabled,
}: {
  providers: ProviderProfile[];
  provider: ProviderProfile | undefined;
  model: string;
  setProvider: (id: string, model?: string) => void;
  setModel: (model: string) => void;
  disabled: boolean;
}) {
  const panelId = useId();
  const root = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const visible = open && !disabled;
  const label = provider && model
    ? modelLabel(provider.id, model)
    : provider?.name ?? "选择模型";

  useDismissibleOpen(visible, root, () => setOpen(false));
  useEffect(() => {
    if (disabled) setOpen(false);
  }, [disabled]);

  return (
    <div className="composer-menu" ref={root}>
      <button
        type="button"
        className={`composer-chip composer-chip-button${visible ? " is-open" : ""}`}
        disabled={disabled || providers.length === 0}
        aria-label={`模型：${provider ? `${provider.name} · ${label}` : label}`}
        title={provider ? `${provider.name} · ${label}` : label}
        aria-expanded={visible}
        aria-controls={visible ? panelId : undefined}
        onClick={() => setOpen(!open)}
      >
        <Bot size={13} strokeWidth={1.75} aria-hidden="true" />
        <span className="composer-chip-text">{label}</span>
        <ChevronDown size={12} aria-hidden="true" />
      </button>
      {visible && (
        <div className="composer-menu-panel model-menu-panel" id={panelId} role="listbox" aria-label="选择模型">
          {providers.map((profile) => (
            <div key={profile.id} className="model-menu-group">
              <div className="model-menu-provider">
                {profile.name}
                {!providerIsReady(profile) ? " · 待配置" : ""}
              </div>
              {profile.models.map((id) => {
                const selected = provider?.id === profile.id && model === id;
                return (
                  <button
                    key={`${profile.id}:${id}`}
                    type="button"
                    role="option"
                    aria-selected={selected}
                    className={`model-menu-item${selected ? " is-selected" : ""}`}
                    onClick={() => {
                      if (profile.id !== provider?.id) setProvider(profile.id, id);
                      else setModel(id);
                      setOpen(false);
                    }}
                  >
                    <Bot size={14} aria-hidden="true" />
                    <span>{modelLabel(profile.id, id)}</span>
                    {selected && <Check size={14} aria-hidden="true" />}
                  </button>
                );
              })}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function ModePicker({ mode, setMode }: { mode: Mode; setMode: (mode: Mode) => void }) {
  const panelId = useId();
  const root = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  useDismissibleOpen(open, root, () => setOpen(false));
  const ChipIcon = Object.hasOwn(modeChipIcons, mode) ? modeChipIcons[mode as keyof typeof modeChipIcons] : ShieldCheck;

  return (
    <div className="composer-menu" ref={root}>
      <button
        type="button"
        className={`composer-chip composer-chip-button${open ? " is-open" : ""}`}
        aria-label={`工具权限：${modes[mode]}`}
        title={modes[mode]}
        aria-expanded={open}
        aria-controls={open ? panelId : undefined}
        onClick={() => setOpen(!open)}
      >
        <ChipIcon size={13} aria-hidden="true" />
        <span className="composer-chip-text">
          {Object.hasOwn(modeChipLabels, mode) ? modeChipLabels[mode as keyof typeof modeChipLabels] : modes[mode]}
        </span>
        <ChevronDown size={12} aria-hidden="true" />
      </button>
      {open && (
        <div className="composer-menu-panel mode-menu-panel" id={panelId} role="listbox" aria-label="工具权限">
          {availableModes.map((id) => {
            const Icon = modeChipIcons[id];
            return (
              <button
                key={id}
                type="button"
                role="option"
                aria-selected={mode === id}
                className={`model-menu-item${mode === id ? " is-selected" : ""}`}
                onClick={() => {
                  setMode(id);
                  setOpen(false);
                }}
              >
                <Icon size={14} aria-hidden="true" />
                <span className="mode-menu-copy">
                  <strong>{modeChipLabels[id]}</strong>
                  <span>{modeDetails[id]}</span>
                </span>
                {mode === id && <Check size={14} aria-hidden="true" />}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

function ThinkingEffortControl({ effort, effortOptions, setEffort, disabledReason }: {
  effort: ThinkingEffort;
  effortOptions: readonly ThinkingEffort[];
  setEffort: (effort: ThinkingEffort) => void;
  disabledReason?: string;
}) {
  const panelId = useId();
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const disabled = Boolean(disabledReason);
  const visible = open && !disabled;
  const label = effortLabels[effort];
  const lastOption = effortOptions.length - 1;

  useDismissibleOpen(visible, root, () => setOpen(false));
  useEffect(() => {
    if (disabled) setOpen(false);
  }, [disabled]);

  return (
    <div className="composer-menu thinking-effort" ref={root} title={disabledReason ?? `思考级别：${label}`}>
      <button
        ref={trigger}
        className={`composer-chip composer-chip-button${visible ? " is-open" : ""}`}
        type="button"
        disabled={disabled}
        aria-label={`思考级别：${label}${disabledReason ? `。${disabledReason}` : ""}`}
        aria-expanded={visible}
        aria-controls={visible ? panelId : undefined}
        onClick={() => setOpen(!open)}
      >
        <SlidersHorizontal size={13} aria-hidden="true" />
        <span className="composer-chip-text">{label}</span>
      </button>
      {visible && (
        <div className="composer-menu-panel thinking-effort-panel" id={panelId}>
          <div className="thinking-effort-heading">
            <label htmlFor={`${panelId}-slider`}>思考级别</label>
            <strong>{label}</strong>
          </div>
          <input
            id={`${panelId}-slider`}
            type="range"
            min={0}
            max={lastOption}
            step={1}
            value={Math.max(0, effortOptions.indexOf(effort))}
            aria-valuetext={label}
            autoFocus
            onChange={(event) => setEffort(effortOptions[event.currentTarget.valueAsNumber])}
          />
          <div className="thinking-effort-endpoints" aria-hidden="true">
            <span>{effortLabels[effortOptions[0]]}</span>
            <span>{effortLabels[effortOptions[lastOption]]}</span>
          </div>
        </div>
      )}
    </div>
  );
}

interface Props {
  value: string;
  onChange: (value: string) => void;
  onSend: (attachments: PromptAttachment[]) => void;
  onStop: () => void;
  providers: ProviderProfile[];
  provider: ProviderProfile | undefined;
  setProvider: (id: string, model?: string) => void;
  model: string;
  setModel: (model: string) => void;
  effort: ThinkingEffort;
  effortOptions: readonly ThinkingEffort[];
  setEffort: (effort: ThinkingEffort) => void;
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
  gitAction: GitPublishAction;
  setGitAction: (action: GitPublishAction) => void;
  turnEpoch: number;
  onCommit: (action: GitPublishAction) => "started" | "queued" | "missing-model";
}

export function Composer(props: Props) {
  const { value, onChange, onSend, onStop, providers, provider, setProvider, model, setModel, effort, effortOptions, setEffort, mode, setMode,
    branch, workspaceId, threadId, running, stopping, stopAvailable, disabled, field, followUp,
    gitAction, setGitAction, turnEpoch, onCommit } = props;
  const [attachments, setAttachments] = useState<DraftAttachment[]>([]);
  const [attachError, setAttachError] = useState("");
  const fileInput = useRef<HTMLInputElement>(null);
  const canSend = (value.trim() || attachments.length > 0) && !running && !disabled;
  const effortDisabledReason = !model ? "请先选择模型"
    : effortOptions.length < 2 ? "该模型使用默认思考设置"
    : running ? "任务运行期间无法更改思考级别" : undefined;
  const [skillsConfig, setSkillsConfig] = useState<SkillsConfigFile>(defaultSkillsConfig);
  const [mcpConfig, setMcpConfig] = useState<McpConfigFile>(defaultMcpConfig);
  const [cursor, setCursor] = useState(0);
  const [activeIndex, setActiveIndex] = useState(0);
  const [dismissedKey, setDismissedKey] = useState<string | null>(null);
  const pendingCursor = useRef<number | null>(null);

  useLayoutEffect(() => {
    if (!field.current) return;
    field.current.style.height = "auto";
    field.current.style.height = `${Math.min(field.current.scrollHeight, followUp ? 160 : 220)}px`;
  }, [field, value, followUp]);

  const wasRunning = useRef(running);

  function clearAttachments() {
    setAttachments((current) => {
      for (const item of current) {
        if (item.previewUrl) URL.revokeObjectURL(item.previewUrl);
      }
      return [];
    });
    setAttachError("");
  }

  useEffect(() => {
    clearAttachments();
  }, [workspaceId, threadId]);

  useEffect(() => {
    if (running && !wasRunning.current) clearAttachments();
    wasRunning.current = running;
  }, [running]);

  useLayoutEffect(() => {
    if (pendingCursor.current == null || !field.current) return;
    const next = pendingCursor.current;
    pendingCursor.current = null;
    field.current.setSelectionRange(next, next);
    setCursor(next);
  }, [field, value]);

  useEffect(() => {
    const controller = new AbortController();
    void Promise.all([
      get<SkillsConfigFile>("/skills", controller.signal),
      get<McpConfigFile>("/mcp", controller.signal),
    ]).then(([skills, mcp]) => {
      setSkillsConfig(skills);
      setMcpConfig(mcp);
    }).catch(() => {
      // Keep defaults when extensions config is unavailable.
    });
    return () => controller.abort();
  }, []);

  const commandCatalog = useMemo(
    () => buildCommandItems({
      skills: activeSkills(skillsConfig),
      mcpServers: activeMcpServers(mcpConfig.servers),
    }),
    [skillsConfig, mcpConfig],
  );

  const triggerMatch = useMemo(
    () => (disabled ? null : detectCommandTrigger(value, cursor)),
    [value, cursor, disabled],
  );

  const paletteItems = useMemo(
    () => (triggerMatch ? filterCommandItems(commandCatalog, triggerMatch.trigger, triggerMatch.query) : []),
    [commandCatalog, triggerMatch],
  );

  const triggerKey = triggerMatch ? `${triggerMatch.trigger}:${triggerMatch.start}` : null;
  const paletteOpen = Boolean(triggerMatch && triggerKey !== dismissedKey);

  useEffect(() => {
    setActiveIndex(0);
  }, [triggerMatch?.trigger, triggerMatch?.query, paletteItems.length]);

  useEffect(() => {
    if (!triggerMatch) setDismissedKey(null);
  }, [triggerMatch]);

  function syncCursor(node: HTMLTextAreaElement) {
    setCursor(node.selectionStart ?? 0);
  }

  function applyItem(item: CommandItem, match: TriggerMatch) {
    const next = applyCommandItem(value, cursor, match, item);
    if (item.action === "mode" && item.mode) setMode(item.mode);
    setDismissedKey(null);
    pendingCursor.current = next.cursor;
    onChange(next.value);
    field.current?.focus();
  }

  async function addFiles(fileList: FileList | File[] | null) {
    const files = [...(fileList ?? [])];
    if (!files.length || disabled || running) return;
    setAttachError("");
    const next = [...attachments];
    for (const file of files) {
      if (next.length >= maxAttachmentCount) {
        setAttachError(`最多上传 ${maxAttachmentCount} 个附件。`);
        break;
      }
      const total = next.reduce((sum, item) => sum + item.size, 0) + file.size;
      if (total > maxAttachmentTotalBytes) {
        setAttachError(`附件合计不能超过 ${formatBytes(maxAttachmentTotalBytes)}。`);
        break;
      }
      try {
        next.push(await readAttachment(file));
      } catch (error) {
        setAttachError(error instanceof Error ? error.message : "添加附件失败。");
        break;
      }
    }
    setAttachments(next);
  }

  function removeAttachment(id: string) {
    setAttachments((current) => {
      const target = current.find((item) => item.id === id);
      if (target?.previewUrl) URL.revokeObjectURL(target.previewUrl);
      return current.filter((item) => item.id !== id);
    });
    setAttachError("");
  }

  function payloadAttachments(): PromptAttachment[] {
    return attachments.map(({ previewUrl: _previewUrl, ...item }) => item);
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    if (canSend) onSend(payloadAttachments());
  }

  function onKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (paletteOpen) {
      if (event.key === "ArrowDown") {
        event.preventDefault();
        setActiveIndex((current) => (paletteItems.length === 0 ? 0 : (current + 1) % paletteItems.length));
        return;
      }
      if (event.key === "ArrowUp") {
        event.preventDefault();
        setActiveIndex((current) => (
          paletteItems.length === 0 ? 0 : (current - 1 + paletteItems.length) % paletteItems.length
        ));
        return;
      }
      if (event.key === "Escape") {
        event.preventDefault();
        if (triggerKey) setDismissedKey(triggerKey);
        return;
      }
      if ((event.key === "Enter" || event.key === "Tab") && !event.shiftKey && !event.nativeEvent.isComposing && event.keyCode !== 229) {
        const item = paletteItems[activeIndex];
        if (item && triggerMatch) {
          event.preventDefault();
          applyItem(item, triggerMatch);
          return;
        }
      }
    }

    if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing || event.keyCode === 229) return;
    event.preventDefault();
    if (canSend) onSend(payloadAttachments());
  }

  return (
    <>
      {workspaceId && (
        <GitShortcuts
          workspaceId={workspaceId}
          action={gitAction}
          onAction={setGitAction}
          refreshKey={`${threadId ?? "new"}:${running ? "run" : "idle"}:${turnEpoch}`}
          onCommit={onCommit}
        />
      )}
      <form className={`composer${followUp ? " is-follow-up" : " is-welcome"}`} onSubmit={submit}>
      <div className="composer-input-shell">
        {paletteOpen && triggerMatch && (
          <CommandPalette
            trigger={triggerMatch.trigger}
            items={paletteItems}
            activeIndex={activeIndex}
            onHover={setActiveIndex}
            onSelect={(item) => applyItem(item, triggerMatch)}
          />
        )}
        <textarea
          ref={field}
          aria-label="任务输入"
          title="Enter 发送，Shift + Enter 换行"
          aria-autocomplete="list"
          aria-expanded={paletteOpen}
          placeholder={followUp
            ? "继续这个任务，或输入 / 与 @ 触发指令…"
            : "描述任务，输入 / 选任务模板，或 @ 提及 Skills / MCP…"}
          value={value}
          maxLength={maxPromptLength}
          rows={followUp ? 2 : 3}
          onChange={(event) => {
            onChange(event.target.value);
            syncCursor(event.target);
          }}
          onClick={(event) => syncCursor(event.currentTarget)}
          onKeyUp={(event) => syncCursor(event.currentTarget)}
          onSelect={(event) => syncCursor(event.currentTarget)}
          onKeyDown={onKeyDown}
          onPaste={(event) => {
            const files = [...event.clipboardData.files];
            if (!files.length) return;
            event.preventDefault();
            void addFiles(files);
          }}
          onDragOver={(event) => {
            if (![...event.dataTransfer.types].includes("Files")) return;
            event.preventDefault();
          }}
          onDrop={(event) => {
            if (!event.dataTransfer.files?.length) return;
            event.preventDefault();
            void addFiles(event.dataTransfer.files);
          }}
        />
      </div>
      {(attachments.length > 0 || attachError) && (
        <div className="composer-attachments" aria-live="polite">
          {attachments.map((item) => (
            <div key={item.id} className="composer-attachment-chip">
              {item.previewUrl ? (
                <img src={item.previewUrl} alt="" className="composer-attachment-thumb" />
              ) : (
                <span className="composer-attachment-icon" aria-hidden="true"><FileText size={14} /></span>
              )}
              <span className="composer-attachment-copy">
                <span className="composer-attachment-name">{item.name}</span>
                <span className="composer-attachment-meta">{formatBytes(item.size)}</span>
              </span>
              <button
                type="button"
                className="composer-attachment-remove"
                aria-label={`移除附件 ${item.name}`}
                disabled={running}
                onClick={() => removeAttachment(item.id)}
              >
                <X size={13} />
              </button>
            </div>
          ))}
          {attachError && <div className="composer-attachment-error" role="alert">{attachError}</div>}
        </div>
      )}
      <div className="composer-bar">
        <div className="composer-options">
          <input
            ref={fileInput}
            className="composer-file-input"
            type="file"
            accept={attachmentAccept}
            multiple
            tabIndex={-1}
            onChange={(event) => {
              const files = event.target.files;
              event.target.value = "";
              void addFiles(files);
            }}
          />
          <button
            type="button"
            className="composer-attach-button"
            aria-label="上传附件"
            title="上传图片、PDF 或文本附件"
            disabled={disabled || running || attachments.length >= maxAttachmentCount}
            onClick={() => fileInput.current?.click()}
          >
            <Plus size={16} strokeWidth={2.2} />
          </button>
          <ModelPicker
            providers={providers}
            provider={provider}
            model={model}
            setProvider={setProvider}
            setModel={setModel}
            disabled={running || providers.length === 0}
          />
          <ThinkingEffortControl effort={effort} effortOptions={effortOptions} setEffort={setEffort} disabledReason={effortDisabledReason} />
          <ModePicker mode={mode} setMode={setMode} />
        </div>
        <div className="composer-actions">
          {branch && <BranchTag branch={branch} />}
          {workspaceId && (
            <ContextUsageButton
              key={JSON.stringify([workspaceId, threadId, provider?.id, provider?.baseUrl, model, provider?.contextWindows?.[model], provider?.contextSettings?.[model]?.windowTokens])}
              workspaceId={workspaceId}
              threadId={threadId}
              providerId={provider?.id}
              model={model}
              draft={value}
              running={running}
            />
          )}
          {running ? (
            <button className="send-button stop-button" type="button" aria-label="停止任务" title="停止任务"
              onClick={onStop} disabled={stopping || !stopAvailable}>
              <Square size={12} fill="currentColor" />
            </button>
          ) : (
            <button className="send-button" type="submit" disabled={!canSend} aria-label="发送任务" title="发送任务">
              <ArrowUp size={18} strokeWidth={2.4} />
            </button>
          )}
        </div>
      </div>
    </form>
    </>
  );
}
