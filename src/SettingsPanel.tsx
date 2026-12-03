import {
  Cable, Palette, Search, Settings2, SlidersHorizontal, X,
} from "lucide-react";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import {
  applyPreferences, fontFamilyLabels, fontSizeLabels, preferencesStorageKey, readPreferences, themeLabels,
  updatePreferences, type AppPreferences, type FontFamily, type FontSize, type Theme,
} from "./theme";

type SettingsSection = "general" | "appearance" | "providers";

interface NavItem {
  id: SettingsSection;
  label: string;
  icon: typeof Palette;
  group: string;
}

const navItems: NavItem[] = [
  { id: "general", label: "常规", icon: SlidersHorizontal, group: "应用" },
  { id: "appearance", label: "外观", icon: Palette, group: "应用" },
  { id: "providers", label: "模型提供商", icon: Cable, group: "集成" },
];

interface Props {
  open: boolean;
  close: () => void;
  onOpenProviders: () => void;
}

function SettingsRow({
  label,
  description,
  control,
}: {
  label: string;
  description: string;
  control: ReactNode;
}) {
  return (
    <div className="settings-row">
      <div className="settings-row-copy">
        <strong>{label}</strong>
        <span>{description}</span>
      </div>
      <div className="settings-row-control">{control}</div>
    </div>
  );
}

export function SettingsPanel({ open, close, onOpenProviders }: Props) {
  const [preferences, setPreferences] = useState<AppPreferences>(readPreferences);
  const [section, setSection] = useState<SettingsSection>("appearance");
  const [query, setQuery] = useState("");

  useEffect(() => {
    if (!open) return;
    setPreferences(readPreferences());
    setQuery("");
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const sync = (event: StorageEvent) => {
      if (event.key === preferencesStorageKey || event.key === null) {
        const next = readPreferences();
        setPreferences(next);
        applyPreferences(next);
      }
    };
    const systemTheme = matchMedia("(prefers-color-scheme: dark)");
    const onSystemTheme = () => {
      if (readPreferences().theme === "system") applyPreferences();
    };
    window.addEventListener("storage", sync);
    systemTheme.addEventListener("change", onSystemTheme);
    return () => {
      window.removeEventListener("storage", sync);
      systemTheme.removeEventListener("change", onSystemTheme);
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        close();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, close]);

  const filteredNav = useMemo(() => {
    const needle = query.trim().toLowerCase();
    if (!needle) return navItems;
    return navItems.filter((item) => item.label.toLowerCase().includes(needle) || item.group.toLowerCase().includes(needle));
  }, [query]);

  const groups = useMemo(() => {
    const map = new Map<string, NavItem[]>();
    for (const item of filteredNav) {
      const list = map.get(item.group) ?? [];
      list.push(item);
      map.set(item.group, list);
    }
    return [...map.entries()];
  }, [filteredNav]);

  function change(patch: Partial<AppPreferences>) {
    setPreferences(updatePreferences(patch));
  }

  if (!open) return null;

  const active = navItems.find((item) => item.id === section) ?? navItems[0];

  return (
    <div className="settings-page" role="dialog" aria-modal="true" aria-labelledby="settings-title">
      <aside className="settings-nav">
        <div className="settings-nav-top">
          <button type="button" className="icon-button settings-close" aria-label="关闭设置" onClick={close}>
            <X size={18} />
          </button>
          <label className="settings-search">
            <Search size={14} />
            <input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="搜索"
              aria-label="搜索设置"
            />
          </label>
        </div>

        <nav className="settings-nav-list" aria-label="设置分类">
          {groups.length === 0 ? (
            <p className="settings-nav-empty">没有匹配的设置</p>
          ) : groups.map(([group, items]) => (
            <div className="settings-nav-group" key={group}>
              <div className="settings-nav-group-label">{group}</div>
              {items.map((item) => {
                const Icon = item.icon;
                return (
                  <button
                    key={item.id}
                    type="button"
                    className={`settings-nav-item${section === item.id ? " is-active" : ""}`}
                    aria-current={section === item.id ? "page" : undefined}
                    onClick={() => setSection(item.id)}
                  >
                    <Icon size={15} />
                    <span>{item.label}</span>
                  </button>
                );
              })}
            </div>
          ))}
        </nav>
      </aside>

      <main className="settings-main">
        <header className="settings-main-header">
          <h2 id="settings-title">{active.label}</h2>
          <p>
            {section === "appearance" && "调整主题与文字显示。"}
            {section === "general" && "通用应用偏好。"}
            {section === "providers" && "管理 Claude Agent 使用的模型提供商。"}
          </p>
        </header>

        {section === "appearance" && (
          <section className="settings-block">
            <h3>显示</h3>
            <div className="settings-rows">
              <SettingsRow
                label="主题"
                description="选择白天、黑夜，或跟随系统外观。"
                control={(
                  <select aria-label="主题" value={preferences.theme}
                    onChange={(event) => change({ theme: event.target.value as Theme })}>
                    {(Object.keys(themeLabels) as Theme[]).map((id) => (
                      <option key={id} value={id}>{themeLabels[id]}</option>
                    ))}
                  </select>
                )}
              />
              <SettingsRow
                label="字体"
                description="界面正文使用的字体类型。"
                control={(
                  <select aria-label="字体" value={preferences.fontFamily}
                    onChange={(event) => change({ fontFamily: event.target.value as FontFamily })}>
                    {(Object.keys(fontFamilyLabels) as FontFamily[]).map((id) => (
                      <option key={id} value={id}>{fontFamilyLabels[id]}</option>
                    ))}
                  </select>
                )}
              />
              <SettingsRow
                label="字号"
                description="整体界面文字大小。"
                control={(
                  <select aria-label="字号" value={preferences.fontSize}
                    onChange={(event) => change({ fontSize: event.target.value as FontSize })}>
                    {(Object.keys(fontSizeLabels) as FontSize[]).map((id) => (
                      <option key={id} value={id}>{fontSizeLabels[id]}</option>
                    ))}
                  </select>
                )}
              />
            </div>
            <p className="settings-preview">
              预览：ZeroK 本地编码工作台 · The quick brown fox 0123456789
            </p>
          </section>
        )}

        {section === "general" && (
          <section className="settings-block">
            <h3>应用</h3>
            <div className="settings-rows">
              <SettingsRow
                label="本地偏好"
                description="主题与字体等设置保存在本机浏览器存储中。"
                control={<span className="settings-static">已启用</span>}
              />
              <SettingsRow
                label="后续设置"
                description="更多通用选项会陆续收进这一页。"
                control={<span className="settings-static">即将支持</span>}
              />
            </div>
          </section>
        )}

        {section === "providers" && (
          <section className="settings-block">
            <h3>集成</h3>
            <div className="settings-rows">
              <SettingsRow
                label="模型提供商"
                description="配置 Anthropic 兼容地址与 API 密钥。"
                control={(
                  <button type="button" className="settings-link-button" onClick={onOpenProviders}>
                    <Settings2 size={14} />
                    打开配置
                  </button>
                )}
              />
            </div>
          </section>
        )}
      </main>
    </div>
  );
}
