import {
  Braces, ChevronRight, CircleAlert, FlaskConical, FolderOpen, Layers3, LoaderCircle,
  PanelLeft, X,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { agentModes, type Agent, type Mode } from "../shared/protocol";
import { providerIsReady, type ProviderProfile } from "../shared/providers";
import { Composer } from "./Composer";
import { SettingsPanel, type SettingsSection } from "./SettingsPanel";
import { loadProfileFromServer } from "./profile";
import { loadPreferencesFromServer } from "./theme";
import { Transcript } from "./Transcript";
import { Sidebar, WorkspaceDialog, WorkspaceDropdown } from "./WorkspaceChrome";
import { useWorkspace } from "./useWorkspace";

const mobileQuery = "(max-width: 820px)";
type ComposerPreference = { agent?: Agent; providerId?: string; model?: string; mode?: Mode };

const ideas = [
  {
    title: "了解项目",
    icon: Layers3,
    prompt: "请浏览这个项目，介绍它的主要用途、技术栈和目录结构。说明从哪里开始阅读，以及如何在本地运行。",
  },
  {
    title: "检查代码",
    icon: Braces,
    prompt: "请检查当前项目的核心代码，优先找出可能导致错误的逻辑或边界情况。按影响排序，注明文件位置并建议如何修复，先不要修改文件。",
  },
  {
    title: "添加测试",
    icon: FlaskConical,
    prompt: "请检查项目现有的测试，找到一处重要但未覆盖的逻辑，按仓库现有风格补充测试，并告诉我如何运行它。",
  },
];

function App() {
  const state = useWorkspace();
  const { workspace, workspaces, providers, summaries, selectedId, active, connectionError, threadError, notice, thread } = state;
  const [sidebarOpen, setSidebarOpen] = useState(() => !matchMedia(mobileQuery).matches);
  const [searchOpen, setSearchOpen] = useState(false);
  const [panel, setPanel] = useState<"workspace" | "settings" | null>(null);
  const [settingsSection, setSettingsSection] = useState<SettingsSection | undefined>();
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [settings, setSettings] = useState<Record<string, ComposerPreference>>({});
  const field = useRef<HTMLTextAreaElement>(null);
  const draftId = `${workspace?.id ?? "pending"}/${selectedId ?? "new"}`;
  const draft = drafts[draftId] ?? "";
  const lastTurn = thread?.turns.at(-1);
  const summary = summaries.find((task) => task.id === selectedId);
  const preference = settings[draftId];
  const agent = selectedId ? thread?.agent ?? summary?.agent ?? "claude" : preference?.agent ?? "claude";
  const usesClaude = agent === "claude";
  const lastProviderId = usesClaude && lastTurn ? lastTurn.providerId : undefined;
  const preferredProviderId = preference?.providerId ?? lastProviderId;
  const provider = preferredProviderId
    ? providers.find(({ id }) => id === preferredProviderId)
    : providers.find(providerIsReady) ?? providers[0];
  const preferredModel = preference?.model ?? (provider?.id === lastProviderId ? lastTurn?.model : undefined);
  const model = provider && preferredModel && provider.models.includes(preferredModel) ? preferredModel : provider?.models[0] ?? "";
  const availableModes = agentModes[agent];
  const preferredMode = preference?.mode ?? lastTurn?.mode;
  const mode = preferredMode && availableModes.includes(preferredMode) ? preferredMode : availableModes[0];
  const ownRun = active && active.workspaceId === workspace?.id
    && (active.threadId === selectedId || (!selectedId && !active.ready)) ? active : null;
  const title = thread?.title ?? summary?.title ?? (selectedId ? "任务详情" : "新建任务");
  const providerReady = provider ? providerIsReady(provider) : false;
  const connectionLabel = connectionError ? "服务未连接" : !workspace ? "连接本地服务"
    : !usesClaude ? "Codex · 本机配置"
    : !provider ? "请添加提供商" : providerReady ? provider.name : `${provider.name}（待配置）`;

  useEffect(() => {
    void loadPreferencesFromServer().catch(() => {
      // Keep local cache when the preferences endpoint is temporarily unavailable.
    });
    void loadProfileFromServer().catch(() => {
      // Keep local profile cache when the profile endpoint is temporarily unavailable.
    });
  }, []);

  function closeMobileSidebar() {
    if (matchMedia(mobileQuery).matches) setSidebarOpen(false);
  }

  function newTask() {
    state.select(null);
    setSearchOpen(false);
    closeMobileSidebar();
    requestAnimationFrame(() => field.current?.focus());
  }

  function switchWorkspace(id: string, closeSidebar = true) {
    state.selectWorkspace(id);
    setSearchOpen(false);
    setPanel(null);
    if (closeSidebar) closeMobileSidebar();
  }

  function openSearch() {
    setSidebarOpen(true);
    setSearchOpen(true);
    requestAnimationFrame(() => document.querySelector<HTMLInputElement>(".task-search")?.focus());
  }

  useEffect(() => {
    const onShortcut = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing) return;
      const mod = event.metaKey || event.ctrlKey;
      if (mod && event.key === ",") {
        event.preventDefault();
        setSettingsSection(undefined);
        setPanel("settings");
        return;
      }
      if (panel) return;
      if (mod && (event.code === "KeyK" || event.key.toLowerCase() === "k")) {
        event.preventDefault();
        openSearch();
      } else if (event.altKey && event.code === "KeyN") {
        event.preventDefault();
        newTask();
      } else if (event.key === "Escape") {
        if (searchOpen) setSearchOpen(false);
        else closeMobileSidebar();
      }
    };
    window.addEventListener("keydown", onShortcut);
    return () => window.removeEventListener("keydown", onShortcut);
  }, [searchOpen, panel, workspace?.id]);

  function setDraft(value: string) {
    setDrafts((current) => ({ ...current, [draftId]: value }));
  }

  function setPreference(next: ComposerPreference) {
    setSettings((current) => ({ ...current, [draftId]: { ...current[draftId], ...next } }));
  }

  function selectProvider(id: string) {
    if (id !== provider?.id) setPreference({ providerId: id, model: providers.find((item) => item.id === id)?.models[0] });
  }

  function chooseProvider(next: ProviderProfile) {
    if (usesClaude) selectProvider(next.id);
    else setPreference({ agent: "claude", mode: undefined, providerId: next.id, model: next.models[0] });
    setPanel(null);
    requestAnimationFrame(() => field.current?.focus());
  }

  function send() {
    if (usesClaude && !provider) return;
    const options = usesClaude ? { providerId: provider?.id, model } : {};
    void state.send({ prompt: draft.trim(), agent, mode, ...options }, () => {
      setDrafts((current) => current[draftId] === draft ? { ...current, [draftId]: "" } : current);
    });
  }

  const composer = (
    <Composer value={draft} onChange={setDraft} onSend={send} agent={agent} setAgent={(agent) => setPreference({ agent, mode: undefined })}
      providers={providers} provider={provider} setProvider={selectProvider}
      model={model} setModel={(model) => setPreference({ model })}
      mode={mode} setMode={(mode) => setPreference({ mode })} branch={workspace?.branch}
      workspaceId={workspace?.id} threadId={selectedId} followUp={Boolean(selectedId)} field={field}
      running={Boolean(ownRun)} stopAvailable={Boolean(ownRun?.ready)} stopping={Boolean(ownRun?.stopping)}
      disabled={Boolean((active && !ownRun) || connectionError || !workspace || (usesClaude && (!provider || !model)))}
      onStop={() => { if (ownRun) void state.stop(ownRun.turnId); }} />
  );
  const writeNote = mode === "write" && <p className="busy-note">Codex 可在当前工作区写入文件，无需逐次审批。</p>;
  const noticeBanner = notice && (
    <div className="notice" role="alert">
      <CircleAlert size={16} /><span>{notice}</span>
      <button className="icon-button" type="button" aria-label="关闭提示" onClick={state.dismissNotice}><X size={15} /></button>
    </div>
  );

  return (
    <div className="shell">
      {sidebarOpen && <button type="button" className="sidebar-scrim" aria-label="关闭任务栏" onClick={() => setSidebarOpen(false)} />}
      <Sidebar workspace={workspace} workspaces={workspaces} error={connectionError} historyError={state.historyError}
        historyLoading={state.historyLoading} open={sidebarOpen} searchOpen={searchOpen}
        toggleSearch={() => searchOpen ? setSearchOpen(false) : openSearch()} tasks={summaries} selectedId={selectedId}
        onNew={newTask} onClose={() => setSidebarOpen(false)} onWorkspace={() => setPanel("workspace")}
        onProviders={() => { setSettingsSection("providers"); setPanel("settings"); }}
        onSettings={() => { setSettingsSection(undefined); setPanel("settings"); }}
        onProfile={() => { setSettingsSection("profile"); setPanel("settings"); }}
        onArchivedChats={() => { setSettingsSection("archived"); setPanel("settings"); }}
        onSwitchWorkspace={(id) => switchWorkspace(id, false)}
        onSelect={(id) => { state.select(id); setSearchOpen(false); closeMobileSidebar(); }}
        removeWorkspaces={async (ids) => { await state.removeWorkspaces(ids); }}
        archiveThreads={async (ids, archived) => { await state.archiveThreads(ids, archived); }} />
      <main className="main-panel">
        <header className="topbar">
          <div className="breadcrumb">
            {!sidebarOpen && <button className="icon-button reveal-sidebar" type="button" aria-label="展开任务栏"
              onClick={() => setSidebarOpen(true)}><PanelLeft size={18} /></button>}
            <button type="button" className="crumb-workspace" title={workspace?.path} onClick={() => setPanel("workspace")}>
              <FolderOpen size={17} /><span>{workspace?.name ?? "工作区"}</span>
            </button>
            {selectedId && <><ChevronRight className="crumb-arrow" size={14} /><span className="crumb-title" title={title}>{title}</span></>}
          </div>
        </header>

        {!selectedId ? (
          <div className="empty-stage">
            <div className="welcome">
              <header className="welcome-header">
                <h1>新建任务</h1>
                <WorkspaceDropdown
                  workspace={workspace}
                  workspaces={workspaces}
                  disabled={Boolean(connectionError)}
                  onSelect={(id) => switchWorkspace(id, false)}
                  onManage={() => setPanel("workspace")}
                />
              </header>
              {noticeBanner}
              {connectionError && <div className="notice" role="alert"><CircleAlert size={16} /><span>{connectionError}</span>
                <button type="button" className="text-button" onClick={state.refresh}>重试</button></div>}
              {composer}
              {active && !ownRun && <p className="busy-note" role="status">另一项任务正在运行，结束后可发送。</p>}
              {writeNote}
              <div className="ideas" role="group" aria-label="任务模板">
                {ideas.map(({ title, icon: Icon, prompt }) => (
                  <button key={title} className="idea" type="button" onClick={() => { setDraft(prompt); field.current?.focus(); }}>
                    <Icon className="idea-icon" size={15} /><span>{title}</span>
                  </button>
                ))}
              </div>
            </div>
          </div>
        ) : (
          <>
            {thread ? <Transcript thread={thread} active={ownRun} respond={state.respond} /> : (
              <div className="thread-loading">
                {threadError ? <><CircleAlert size={22} /><p>{threadError}</p>
                  <button type="button" className="secondary-button" onClick={newTask}>返回新建任务</button></>
                  : <><LoaderCircle size={22} className="spin" /><p role="status">加载任务记录…</p></>}
              </div>
            )}
            {thread && (
              <div className="thread-composer">
                <div className="thread-composer-inner">
                  {noticeBanner}
                  {active && !ownRun && <p className="busy-note" role="status">另一项任务正在运行，结束后可发送。</p>}
                  {usesClaude && workspace && !provider && preferredProviderId && <p className="busy-note">该任务之前使用的提供商已不可选，请重新选择。</p>}
                  {usesClaude && provider && lastProviderId && provider.id !== lastProviderId && (
                    <p className="busy-note">下一轮会将当前会话上下文发送给 {provider.name}。</p>
                  )}
                  {writeNote}
                  {composer}
                </div>
              </div>
            )}
          </>
        )}

        <footer className="statusbar">
          {usesClaude ? (
            <button type="button" className="connection-button" title="管理模型提供商"
              onClick={() => { setSettingsSection("providers"); setPanel("settings"); }}>
              <i className={`status-dot ${connectionError ? "offline" : !workspace ? "" : providerReady ? "online" : "waiting"}`} />
              <span>{connectionLabel}</span>
            </button>
          ) : (
            <span className="connection-button">
              <i className={`status-dot ${connectionError ? "offline" : workspace ? "online" : ""}`} /><span>{connectionLabel}</span>
            </span>
          )}
          <span className="keyboard-help"><kbd>Enter</kbd> 发送 <span className="footer-dot">·</span> <kbd>Shift + Enter</kbd> 换行</span>
        </footer>
      </main>
      <WorkspaceDialog open={panel === "workspace"} close={() => setPanel((current) => current === "workspace" ? null : current)}
        workspace={workspace} workspaces={workspaces} error={connectionError} refresh={state.refresh} selectWorkspace={(id) => switchWorkspace(id)}
        addWorkspace={async (path) => { await state.addWorkspace(path); setSearchOpen(false); closeMobileSidebar(); }}
        removeWorkspaces={async (ids) => { await state.removeWorkspaces(ids); }} />
      <SettingsPanel
        open={panel === "settings"}
        initialSection={settingsSection}
        close={() => setPanel((current) => current === "settings" ? null : current)}
        providers={providers}
        selectedProviderId={provider?.id}
        chooseProvider={!selectedId || usesClaude ? chooseProvider : undefined}
        saveProvider={state.saveProvider}
        removeProvider={state.removeProvider}
        workspaces={workspaces}
        listArchived={state.listArchived}
        unarchiveThreads={async (workspaceId, ids) => { await state.archiveThreads(ids, false, workspaceId); }}
        removeThreads={async (workspaceId, ids) => { await state.removeThreads(ids, workspaceId); }}
      />
    </div>
  );
}

export default App;
