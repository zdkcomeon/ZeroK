import { Cable, ChevronRight, CircleAlert, Plus } from "lucide-react";
import { useEffect, useState, type FormEvent } from "react";
import {
  isContextWindowTokens, modelContextPolicy, providerAuthLabels, providerPresets,
  type ModelContextSettings, type ProviderAuth, type ProviderInput, type ProviderProfile,
} from "../shared/providers";

export interface ProvidersSettingsProps {
  profiles: ProviderProfile[];
  selectedId?: string;
  choose?: (profile: ProviderProfile) => void;
  save: (input: ProviderInput, id?: string) => Promise<ProviderProfile>;
  remove: (id: string) => Promise<void>;
}

interface EditorProps {
  profile?: ProviderProfile;
  save: ProvidersSettingsProps["save"];
  remove: ProvidersSettingsProps["remove"];
  onSaved: (profile: ProviderProfile) => void;
  onRemoved: () => void;
  choose: ProvidersSettingsProps["choose"];
}

interface ModelContextDraft {
  maxTokens?: string;
  windowTokens?: string;
  compactPercent?: string;
}

function modelContextDrafts(profile?: ProviderInput): Record<string, ModelContextDraft> {
  return Object.fromEntries((profile?.models ?? []).map((model) => {
    const maxTokens = profile?.contextWindows?.[model];
    const settings = profile?.contextSettings?.[model];
    return [model, {
      maxTokens: typeof maxTokens === "number" ? String(maxTokens) : undefined,
      windowTokens: settings?.windowTokens?.toString(),
      compactPercent: settings?.compactionPercent?.toString(),
    }];
  }));
}

function draftContextPolicy(baseUrl: string, model: string, draft: ModelContextDraft) {
  const maxTokens = Number(draft.maxTokens);
  const windowTokens = Number(draft.windowTokens);
  const compactionPercent = Number(draft.compactPercent);
  return modelContextPolicy({
    baseUrl,
    contextWindows: isContextWindowTokens(maxTokens) ? { [model]: maxTokens } : undefined,
    contextSettings: { [model]: {
      windowTokens: isContextWindowTokens(windowTokens) ? windowTokens : undefined,
      compactionPercent: Number.isInteger(compactionPercent) ? compactionPercent : undefined,
    } },
  }, model);
}

function ProviderEditor({ profile, save, remove, onSaved, onRemoved, choose }: EditorProps) {
  const [fields, setFields] = useState(() => ({
    name: profile?.name ?? "",
    baseUrl: profile?.baseUrl ?? "",
    auth: profile?.auth ?? "bearer" as ProviderAuth,
    models: profile?.models.join("\n") ?? "",
  }));
  const [contextDrafts, setContextDrafts] = useState(() => modelContextDrafts(profile));
  const [selectedModel, setSelectedModel] = useState("");
  const [preset, setPreset] = useState("");
  const [apiKey, setApiKey] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const modelRows = fields.models.split(/\r?\n/).map((row) => row.trim().split(/\s+/));
  const models = [...new Set(modelRows.map(([model]) => model).filter(Boolean))];
  const contextModel = models.includes(selectedModel) ? selectedModel : models[0];
  const context = contextModel ? getContextDraft(contextModel) : {};
  const policy = draftContextPolicy(fields.baseUrl, contextModel ?? "", context);
  const { minimumCompactionPercent, maximumCompactionPercent, minimumWindowTokens, modelWindowTokens, recommendedWindowTokens,
    compactionThresholdTokens } = policy;

  function change(next: Partial<typeof fields>) {
    setFields((previous) => ({ ...previous, ...next }));
    setSaved(false);
  }

  function getContextDraft(model: string): ModelContextDraft {
    const draft = Object.hasOwn(contextDrafts, model) ? contextDrafts[model] : {};
    const [, inlineLimit] = modelRows.find(([id]) => id === model) ?? [];
    if (!inlineLimit) return draft;
    const documented = modelContextPolicy({ baseUrl: fields.baseUrl }, model).documentedWindowTokens;
    return documented === null
      ? { ...draft, maxTokens: draft.maxTokens ?? inlineLimit }
      : { ...draft, windowTokens: draft.windowTokens ?? inlineLimit };
  }

  function editModelContext(model: string, next: Partial<ModelContextDraft>) {
    setContextDrafts((previous) => ({
      ...previous,
      [model]: { ...(Object.hasOwn(previous, model) ? previous[model] : {}), ...next },
    }));
    setSaved(false);
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      const contextWindows = new Map<string, number>();
      const contextSettings = new Map<string, ModelContextSettings>();
      for (const [index, [model, limit, extra]] of modelRows.entries()) {
        if (!model) continue;
        if (limit === undefined) continue;
        const tokens = Number(limit);
        if (extra || !/^\d+$/.test(limit) || !isContextWindowTokens(tokens)) {
          throw new Error(`第 ${index + 1} 行的上下文上限需要填写正整数，例如 ${model} 262144。`);
        }
      }
      for (const model of models) {
        const draft = getContextDraft(model);
        const limits = draftContextPolicy(fields.baseUrl, model, draft);
        if (draft.maxTokens && limits.documentedWindowTokens === null) {
          const tokens = Number(draft.maxTokens);
          if (!isContextWindowTokens(tokens)) {
            setSelectedModel(model);
            throw new Error(`${model} 的模型上限需要填写正整数。`);
          }
          contextWindows.set(model, tokens);
        }
        const settings: ModelContextSettings = {};
        if (draft.windowTokens) {
          const tokens = Number(draft.windowTokens);
          if (!isContextWindowTokens(tokens) || limits.minimumWindowTokens === null || limits.modelWindowTokens === null
            || tokens < limits.minimumWindowTokens || tokens > limits.modelWindowTokens) {
            setSelectedModel(model);
            throw new Error(`${model} 的使用窗口超出可用范围，请检查模型上下文设置。`);
          }
          settings.windowTokens = tokens;
        }
        if (draft.compactPercent) {
          const percent = Number(draft.compactPercent);
          if (!Number.isInteger(percent) || limits.minimumCompactionPercent === null || limits.maximumCompactionPercent === null
            || percent < limits.minimumCompactionPercent || percent > limits.maximumCompactionPercent) {
            setSelectedModel(model);
            throw new Error(`${model} 的压缩阈值超出当前窗口的可用范围。可清空阈值并使用自动压缩。`);
          }
          settings.compactionPercent = percent;
        }
        if (settings.windowTokens !== undefined || settings.compactionPercent !== undefined) contextSettings.set(model, settings);
      }
      const result = await save({ ...fields, models, contextWindows: Object.fromEntries(contextWindows),
        contextSettings: Object.fromEntries(contextSettings), apiKey }, profile?.id);
      setApiKey("");
      setFields({ name: result.name, baseUrl: result.baseUrl, auth: result.auth, models: result.models.join("\n") });
      setContextDrafts(modelContextDrafts(result));
      setSaved(true);
      onSaved(result);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "保存失败，请重试。");
    } finally {
      setBusy(false);
    }
  }

  async function removeProfile() {
    if (!profile) return;
    setBusy(true);
    setError("");
    try {
      await remove(profile.id);
      onRemoved();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "移除失败，请重试。");
      setBusy(false);
    }
  }

  return (
    <form className="provider-form" onSubmit={(event) => void submit(event)}>
      <h3>{profile ? `编辑 ${profile.name}` : "添加提供商"}</h3>
      {!profile && (
        <label>选择预设
          <select value={preset} onChange={(event) => {
            const name = event.target.value;
            setPreset(name);
            const next = providerPresets.find((item) => item.name === name);
            if (next) {
              change({ name: next.name, baseUrl: next.baseUrl, auth: next.auth, models: next.models.join("\n") });
              setSelectedModel("");
              setContextDrafts(modelContextDrafts(next));
              setApiKey("");
            }
          }}>
            <option value="">自定义 Anthropic 兼容地址</option>
            {providerPresets.map(({ name }) => <option value={name} key={name}>{name}</option>)}
          </select>
        </label>
      )}
      <label>提供商名称
        <input required maxLength={60} value={fields.name} onChange={(event) => change({ name: event.target.value })} placeholder="例如：我的编码网关" />
      </label>
      <label>API Base URL
        <input type="url" required maxLength={500} value={fields.baseUrl}
          onChange={(event) => change({ baseUrl: event.target.value })} placeholder="https://gateway.example.com" />
        <small>支持 Anthropic Messages 格式。SDK 会在此地址后追加 <code>/v1/messages</code>。</small>
      </label>
      <label>认证方式
        <select value={fields.auth} onChange={(event) => change({ auth: event.target.value as ProviderAuth })}>
          {Object.entries(providerAuthLabels).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
        </select>
      </label>
      {fields.auth !== "none" && (
        <label>API 密钥
          <input type="password" autoComplete="new-password" required={!profile?.hasKey} maxLength={2048} value={apiKey}
            onChange={(event) => { setApiKey(event.target.value); setSaved(false); }}
            placeholder={profile?.hasKey ? "已保存；留空沿用" : "填写该提供商的密钥"} />
        </label>
      )}
      <label>模型 ID（每行一个）
        <textarea required rows={3} maxLength={9_000} value={fields.models} onChange={(event) => change({ models: event.target.value })}
          placeholder="例如：deepseek-flash" />
        <small>每行一个模型 ID。下方可查看并调整每个模型的上下文窗口与压缩阈值；默认使用推荐配置。</small>
      </label>
      {models.length > 0 && (
        <section className="provider-context" aria-label="模型上下文">
          <div className="provider-context-heading">
            <div>
              <h4>模型上下文</h4>
              <p>显示模型上限，并在允许范围内调整实际使用窗口与压缩阈值。留空或点恢复即用推荐值。</p>
            </div>
            <button className="secondary-button" type="button"
              disabled={busy || !(context.windowTokens || context.compactPercent)}
              onClick={() => editModelContext(contextModel, { windowTokens: "", compactPercent: "" })}>
              恢复推荐
            </button>
          </div>
          <div className="provider-model-chips" role="tablist" aria-label="选择要配置的模型">
            {models.map((model) => {
              const item = draftContextPolicy(fields.baseUrl, model, getContextDraft(model));
              const selected = model === contextModel;
              return (
                <button key={model} type="button" role="tab" aria-selected={selected}
                  className={`provider-model-chip${selected ? " is-selected" : ""}`}
                  onClick={() => setSelectedModel(model)}>
                  <strong>{model}</strong>
                  <span>{item.modelWindowTokens === null ? "未设上限" : `${item.modelWindowTokens.toLocaleString("zh-CN")} tokens`}</span>
                </button>
              );
            })}
          </div>
          {contextModel && (
            <>
              <div className="provider-context-summary" role="status">
                <span>上限 {modelWindowTokens === null ? "未设置" : `${modelWindowTokens.toLocaleString("zh-CN")} tokens`}</span>
                <span>窗口 {policy.windowTokens === null ? "—" : `${policy.windowTokens.toLocaleString("zh-CN")}${context.windowTokens ? "" : "（推荐）"}`}</span>
                <span>压缩 {policy.compactionPercent === null ? "自动（推荐）" : `${policy.compactionPercent}%`}</span>
              </div>
              <div className="provider-context-fields">
                <label>模型上限
                  {policy.documentedWindowTokens === null ? (
                    <input type="number" min={1} step={1} max={Number.MAX_SAFE_INTEGER} aria-label="模型上限" value={context.maxTokens ?? ""}
                      onChange={(event) => editModelContext(contextModel, { maxTokens: event.target.value })} placeholder="例如 131072" />
                  ) : (
                    <output className="provider-context-value" aria-label="模型上限">{policy.documentedWindowTokens.toLocaleString("zh-CN")}</output>
                  )}
                  <small>{policy.documentedWindowTokens === null ? "自定义模型请填写提供商公布的 token 上限。" : "该模型在提供商侧的上下文上限。"}</small>
                </label>
                <label>使用窗口
                  <div className="provider-context-control">
                    {minimumWindowTokens !== null && modelWindowTokens !== null && minimumWindowTokens < modelWindowTokens && (
                      <input type="range" aria-label="使用窗口滑块"
                        min={minimumWindowTokens} max={modelWindowTokens} step={1_024}
                        value={policy.windowTokens ?? recommendedWindowTokens ?? minimumWindowTokens}
                        disabled={busy}
                        onChange={(event) => editModelContext(contextModel, { windowTokens: event.target.value })} />
                    )}
                    <input type="number" min={minimumWindowTokens ?? undefined} max={modelWindowTokens ?? undefined} step={1} aria-label="使用窗口"
                      value={context.windowTokens ?? (recommendedWindowTokens?.toString() ?? "")}
                      disabled={modelWindowTokens === null && !context.windowTokens}
                      onChange={(event) => editModelContext(contextModel, { windowTokens: event.target.value })}
                      placeholder={recommendedWindowTokens?.toString() ?? "先填写模型上限"} />
                  </div>
                  <small>{recommendedWindowTokens === null ? "先填写模型上限后再调整。" : (
                    `推荐 ${recommendedWindowTokens.toLocaleString("zh-CN")} tokens${minimumWindowTokens !== null && modelWindowTokens !== null && minimumWindowTokens < modelWindowTokens
                      ? ` · 可调 ${minimumWindowTokens.toLocaleString("zh-CN")}–${modelWindowTokens.toLocaleString("zh-CN")}` : " · 当前无需缩小窗口"}`
                  )}</small>
                </label>
                <label>压缩阈值（%）
                  <div className="provider-context-control">
                    {minimumCompactionPercent !== null && maximumCompactionPercent !== null && (
                      <input type="range" aria-label="压缩阈值滑块"
                        min={minimumCompactionPercent} max={maximumCompactionPercent} step={1}
                        value={policy.compactionPercent ?? Math.round((minimumCompactionPercent + maximumCompactionPercent) / 2)}
                        disabled={busy}
                        onChange={(event) => editModelContext(contextModel, { compactPercent: event.target.value })} />
                    )}
                    <input type="number" min={minimumCompactionPercent ?? undefined} max={maximumCompactionPercent ?? undefined} step={1} aria-label="压缩阈值"
                      value={context.compactPercent ?? ""}
                      disabled={minimumCompactionPercent === null && !context.compactPercent}
                      onChange={(event) => editModelContext(contextModel, { compactPercent: event.target.value })}
                      placeholder="自动" />
                  </div>
                  <small>{minimumCompactionPercent === null || maximumCompactionPercent === null
                    ? "当前窗口由 SDK 自动压缩，无需手动设阈值。"
                    : `推荐自动。可设 ${minimumCompactionPercent}–${maximumCompactionPercent}%${compactionThresholdTokens === null
                      ? "" : `，约 ${compactionThresholdTokens.toLocaleString("zh-CN")} tokens 时触发压缩`}`}</small>
                </label>
              </div>
            </>
          )}
        </section>
      )}
      {error && <div className="notice" role="alert"><CircleAlert size={15} /><span>{error}</span></div>}
      {saved && <p className="provider-saved" role="status">配置已保存。</p>}
      {confirmRemove && <p className="provider-remove-note">移除后，使用此配置的任务需要重新选择提供商。</p>}
      <div className="provider-form-actions">
        {profile && !confirmRemove && (
          <button type="button" className="remove-provider" disabled={busy} onClick={() => setConfirmRemove(true)}>移除配置</button>
        )}
        {confirmRemove ? (
          <>
            <button type="button" className="secondary-button" disabled={busy} onClick={() => setConfirmRemove(false)}>取消</button>
            <button type="button" className="primary-button" disabled={busy} onClick={() => void removeProfile()}>确认移除</button>
          </>
        ) : (
          <>
            {profile && choose && <button className="secondary-button" type="button" disabled={busy} onClick={() => choose(profile)}>使用此提供商</button>}
            <button className="primary-button" type="submit" disabled={busy}>{busy ? "保存中…" : "保存配置"}</button>
          </>
        )}
      </div>
    </form>
  );
}

function firstEditableId(profiles: ProviderProfile[], selectedId?: string) {
  if (selectedId && profiles.some((item) => item.id === selectedId)) return selectedId;
  return profiles[0]?.id ?? "new";
}

export function ProvidersSettingsSection({ profiles, selectedId, choose, save, remove }: ProvidersSettingsProps) {
  const [editing, setEditing] = useState(() => firstEditableId(profiles, selectedId));

  useEffect(() => {
    if (editing === "new") return;
    if (profiles.some((item) => item.id === editing)) return;
    setEditing(firstEditableId(profiles, selectedId));
  }, [profiles, selectedId, editing]);

  const profile = profiles.find(({ id }) => id === editing);

  return (
    <section className="settings-block settings-providers">
      <div className="provider-list">
        {profiles.map((item) => (
          <button className={`provider-row${editing === item.id ? " is-selected" : ""}`} type="button" key={item.id}
            onClick={() => setEditing(item.id)} aria-pressed={editing === item.id}>
            <Cable size={15} /><strong>{item.name}</strong>
            <span>{item.auth === "none" ? "无需密钥" : item.hasKey ? `${item.models.length} 个模型` : "待配置"}</span>
            <ChevronRight size={14} />
          </button>
        ))}
        <button type="button" className="provider-row add-provider" onClick={() => setEditing("new")} aria-pressed={editing === "new"}>
          <Plus size={16} /> 添加提供商
        </button>
      </div>
      {profiles.length === 0 && (
        <p className="provider-empty">还没有模型提供商。添加 Anthropic 兼容地址和密钥后即可开始使用。</p>
      )}
      <ProviderEditor key={editing} profile={profile} choose={choose} save={save} remove={remove}
        onSaved={(saved) => setEditing(saved.id)}
        onRemoved={() => setEditing(firstEditableId(profiles.filter((item) => item.id !== profile?.id), selectedId))} />
    </section>
  );
}
