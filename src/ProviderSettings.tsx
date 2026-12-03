import { Cable, ChevronRight, CircleAlert, Plus } from "lucide-react";
import { useEffect, useState, type FormEvent } from "react";
import {
  providerAuthLabels, providerPresets,
  type ProviderAuth, type ProviderInput, type ProviderProfile,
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

function ProviderEditor({ profile, save, remove, onSaved, onRemoved, choose }: EditorProps) {
  const [fields, setFields] = useState(() => ({
    name: profile?.name ?? "",
    baseUrl: profile?.baseUrl ?? "",
    auth: profile?.auth ?? "bearer" as ProviderAuth,
    models: profile?.models.join("\n") ?? "",
  }));
  const [preset, setPreset] = useState("");
  const [apiKey, setApiKey] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState(false);

  function change(next: Partial<typeof fields>) {
    setFields((previous) => ({ ...previous, ...next }));
    setSaved(false);
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      const result = await save({ ...fields, models: fields.models.split(/\r?\n/).map((line) => line.trim()).filter(Boolean), apiKey }, profile?.id);
      setApiKey("");
      setFields({ name: result.name, baseUrl: result.baseUrl, auth: result.auth, models: result.models.join("\n") });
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
              change({ ...next, models: next.models.join("\n") });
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
        <textarea required rows={3} maxLength={8_100} value={fields.models} onChange={(event) => change({ models: event.target.value })}
          placeholder="例如：anthropic/claude-sonnet-5" />
        <small>填写该提供商可用的模型 ID；使用文件与终端工具请选择支持工具调用的模型。</small>
      </label>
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
