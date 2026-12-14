import {
  Braces, ChevronRight, CircleAlert, FlaskConical, FolderOpen, Layers3, LoaderCircle,
  PanelLeft, X, PanelBottom,
} from "lucide-react";
import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import type { PromptAttachment } from "../shared/attachments";
import { availableModes, defaultMode, type Mode } from "../shared/protocol";
import { modelThinkingEfforts, providerIsReady, type ProviderProfile } from "../shared/providers";
import { Composer } from "./Composer";
import { ConsoleDrawer } from "./ConsoleDrawer";
import { ContextDock } from "./ContextDock";
import { SettingsPanel, type SettingsSection } from "./SettingsPanel";
import { loadProfileFromServer } from "./profile";
import {
  defaultSidebarWidth, loadPreferencesFromServer, maxSidebarWidth, minSidebarWidth,
  normalizeSidebarWidth, readPreferences, updatePreferences,
} from "./theme";
import type { GitPublishAction } from "../shared/preferences";
import { Transcript } from "./Transcript";
import { Sidebar, WorkspaceDialog, WorkspaceDropdown } from "./WorkspaceChrome";
import { useWorkspace } from "./useWorkspace";

const mobileQuery = "(max-width: 820px)";
type ComposerPreference = { providerId?: string; model?: string; mode?: Mode };

function clampSidebarWidth(width: number) {
  const ceiling = typeof window === "undefined"
    ? maxSidebarWidth
    : Math.min(maxSidebarWidth, Math.max(minSidebarWidth, Math.floor(window.innerWidth * 0.55)));
  return Math.round(Math.min(ceiling, Math.max(minSidebarWidth, width)));
}

const ideas = [
  {
    title: "了解项目",
    hint: "结构、技术栈、怎么跑",
    icon: Layers3,
    prompt: "请浏览这个项目，介绍它的主要用途、技术栈和目录结构。说明从哪里开始阅读，以及如何在本地运行。",
  },
  {
    title: "检查代码",
    hint: "优先找可能出错的边界",
    icon: Braces,
    prompt: "请检查当前项目的核心代码，优先找出可能导致错误的逻辑或边界情况。按影响排序，注明文件位置并建议如何修复，先不要修改文件。",
  },
  {
    title: "添加测试",
    hint: "补一处还没覆盖的逻辑",
    icon: FlaskConical,
    prompt: "请检查项目现有的测试，找到一处重要但未覆盖的逻辑，按仓库现有风格补充测试，并告诉我如何运行它。",
  },
];

function App() {
  const state = useWorkspace();
  const { workspace, workspaces, providers, summaries, selectedId, active, connectionError, threadError, notice, thread } = state;
  const [sidebarOpen, setSidebarOpen] = useState(() => !matchMedia(mobileQuery).matches);
  const [sidebarWidth, setSidebarWidth] = useState(() => normalizeSidebarWidth(readPreferences().sidebarWidth));
  const [preferredEffort, setPreferredEffort] = useState(() => readPreferences().thinkingEffort);
  const [gitAction, setGitAction] = useState<GitPublishAction>(() => readPreferences().gitPublishAction);
  const [sidebarResizing, setSidebarResizing] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [consoleOpen, setConsoleOpen] = useState(() => {
    try { return localStorage.getItem("zerok.consoleOpen") === "1"; } catch { return false; }
  });
  const [consoleHeight, setConsoleHeight] = useState(() => {
    const saved = Number(localStorage.getItem("zerok.consoleHeight"));
    return Number.isFinite(saved) && saved >= 140 ? saved : 240;
  });
  const [panel, setPanel] = useState<"workspace" | "settings" | null>(null);
  const [settingsSection, setSettingsSection] = useState<SettingsSection | undefined>();
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [settings, setSettings] = useState<Record<string, ComposerPreference>>({});
  const field = useRef<HTMLTextAreaElement>(null);
  const sidebarDrag = useRef<{ pointerId: number; startX: number; startWidth: number } | null>(null);
  const sidebarWidthRef = useRef(sidebarWidth);
  const draftId = `${workspace?.id ?? "pending"}/${selectedId ?? "new"}`;
  const draft = drafts[draftId] ?? "";
  const lastTurn = thread?.turns.at(-1);
  const summary = summaries.find((task) => task.id === selectedId);
  const preference = settings[draftId];
  const lastProviderId = lastTurn?.providerId;
  const preferredProviderId = preference?.providerId ?? lastProviderId;
  const provider = preferredProviderId
    ? providers.find(({ id }) => id === preferredProviderId)
    : providers.find(providerIsReady) ?? providers[0];
  const preferredModel = preference?.model ?? (provider?.id === lastProviderId ? lastTurn?.model : undefined);
  const model = provider && preferredModel && provider.models.includes(preferredModel) ? preferredModel : provider?.models[0] ?? "";
  const effortOptions = modelThinkingEfforts(provider?.baseUrl, model);
  const effort = effortOptions.includes(preferredEffort) ? preferredEffort : "default";
  const preferredMode = preference?.mode ?? lastTurn?.mode;
  const mode = preferredMode && (availableModes as readonly Mode[]).includes(preferredMode)
    ? preferredMode
    : defaultMode;
  const ownRun = active && active.workspaceId === workspace?.id
    && (active.threadId === selectedId || (!selectedId && !active.ready)) ? active : null;
  const title = thread?.title ?? summary?.title ?? (selectedId ? "任务详情" : "新建任务");
  const providerReady = provider ? providerIsReady(provider) : false;
  const connectionLabel = connectionError ? "服务未连接" : !workspace ? "连接本地服务"
    : !provider ? "请添加提供商" : providerReady ? provider.name : `${provider.name}（待配置）`;

  useEffect(() => {
    void loadPreferencesFromServer().then((preferences) => {
      applySidebarWidth(preferences.sidebarWidth);
      setPreferredEffort(readPreferences().thinkingEffort);
      setGitAction(readPreferences().gitPublishAction);
    }).catch(() => {
      // Keep local cache when the preferences endpoint is temporarily unavailable.
    });
    void loadProfileFromServer().catch(() => {
      // Keep local profile cache when the profile endpoint is temporarily unavailable.
    });
  }, []);

  function applySidebarWidth(width: number) {
    const next = clampSidebarWidth(width);
    sidebarWidthRef.current = next;
    setSidebarWidth(next);
    document.documentElement.style.setProperty("--sidebar-width", `${next}px`);
    return next;
  }

  function beginSidebarResize(event: ReactPointerEvent<HTMLButtonElement>) {
    if (matchMedia(mobileQuery).matches || !sidebarOpen) return;
    event.preventDefault();
    sidebarDrag.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startWidth: sidebarWidthRef.current,
    };
    setSidebarResizing(true);
    event.currentTarget.setPointerCapture(event.pointerId);
  }

  function moveSidebarResize(event: ReactPointerEvent<HTMLButtonElement>) {
    const drag = sidebarDrag.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    applySidebarWidth(drag.startWidth + (event.clientX - drag.startX));
  }

  function endSidebarResize(event: ReactPointerEvent<HTMLButtonElement>) {
    const drag = sidebarDrag.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    sidebarDrag.current = null;
    setSidebarResizing(false);
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    updatePreferences({ sidebarWidth: sidebarWidthRef.current });
  }

  function resetSidebarWidth() {
    const next = applySidebarWidth(defaultSidebarWidth);
    updatePreferences({ sidebarWidth: next });
  }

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
      } else if (mod && event.code === "KeyJ" && !window.zerok?.desktop) {
        event.preventDefault();
        setConsoleOpen((open) => !open);
      } else if (event.altKey && event.code === "KeyN") {
        event.preventDefault();
        newTask();
      } else if (event.key === "Escape") {
        if (searchOpen) setSearchOpen(false);
        else closeMobileSidebar();
      }
    };
    window.addEventListener("keydown", onShortcut);
    const unsubscribeMenu = window.zerok?.onMenuAction?.((action) => {
      if (action === "settings") {
        setSettingsSection(undefined);
        setPanel("settings");
      } else if (action === "new-task" && !panel) newTask();
      else if (action === "search" && !panel) openSearch();
      else if (action === "toggle-sidebar") setSidebarOpen((open) => !open);
      else if (action === "toggle-console") setConsoleOpen((open) => !open);
    });
    return () => {
      window.removeEventListener("keydown", onShortcut);
      unsubscribeMenu?.();
    };
  }, [searchOpen, panel, workspace?.id]);

  useEffect(() => {
    try { localStorage.setItem("zerok.consoleOpen", consoleOpen ? "1" : "0"); } catch { /* ignore */ }
  }, [consoleOpen]);
  useEffect(() => {
    try { localStorage.setItem("zerok.consoleHeight", String(consoleHeight)); } catch { /* ignore */ }
  }, [consoleHeight]);

  function setDraft(value: string) {
    setDrafts((current) => ({ ...current, [draftId]: value }));
  }

  function setPreference(next: ComposerPreference) {
    setSettings((current) => ({ ...current, [draftId]: { ...current[draftId], ...next } }));
  }

  function selectProvider(id: string, nextModel?: string) {
    if (id === provider?.id && nextModel === undefined) return;
    const profile = providers.find((item) => item.id === id);
    const model = nextModel && profile?.models.includes(nextModel)
      ? nextModel
      : profile?.models[0];
    setPreference({ providerId: id, model });
  }

  function chooseProvider(next: ProviderProfile) {
    selectProvider(next.id);
    setPanel(null);
    requestAnimationFrame(() => field.current?.focus());
  }

  function send(attachments: PromptAttachment[] = []) {
    if (!provider) return;
    void state.send({
      prompt: draft.trim(),
      attachments: attachments.length ? attachments : undefined,
      mode,
      providerId: provider.id,
      model,
      effort,
    }, () => {
      setDrafts((current) => current[draftId] === draft ? { ...current, [draftId]: "" } : current);
    });
  }

  const composer = (
    <Composer value={draft} onChange={setDraft} onSend={send}
      providers={providers} provider={provider} setProvider={selectProvider}
      model={model} setModel={(model) => setPreference({ model })}
      effort={effort} effortOptions={effortOptions} setEffort={(next) => {
        setPreferredEffort(next);
        updatePreferences({ thinkingEffort: next });
      }}
      mode={mode} setMode={(next) => {
        setPreference({ mode: next });
        if (ownRun && (next === "review" || next === "auto" || next === "read")) {
          void state.setPermissionMode(ownRun.turnId, next).catch(() => undefined);
        }
      }}
      workspaceId={workspace?.id} threadId={selectedId} followUp={Boolean(selectedId)} field={field}
      running={Boolean(ownRun)} stopAvailable={Boolean(ownRun?.ready)} stopping={Boolean(ownRun?.stopping)}
      disabled={Boolean((active && !ownRun) || connectionError || !workspace || !provider || !model)}
      onStop={() => { if (ownRun) void state.stop(ownRun.turnId); }}
      gitAction={gitAction}
      setGitAction={(next) => {
        setGitAction(next);
        updatePreferences({ gitPublishAction: next });
      }}
      turnEpoch={state.turnEpoch}
      onCommit={(next) => {
        if (!provider || !model) return "missing-model";
        const queued = Boolean(active);
        void state.send({
          prompt: next === "commit" ? "提交当前更改" : "提交并推送当前更改",
          mode: "auto",
          providerId: provider.id,
          model,
          effort,
          ephemeral: true,
          commitAction: next,
        }, () => undefined, { background: true });
        return queued ? "queued" : "started";
      }} />
  );
  const connectionTone = connectionError ? "offline" as const
    : !workspace ? "" as const
    : providerReady ? "online" as const
    : "waiting" as const;
  const noticeBanner = notice && (
    <div className="notice" role="alert">
      <CircleAlert size={16} /><span>{notice}</span>
      <button className="icon-button" type="button" aria-label="关闭提示" onClick={state.dismissNotice}><X size={15} /></button>
    </div>
  );

  return (
    <div className={`shell${sidebarResizing ? " is-resizing" : ""}`}>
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
        onSelect={(id, taskWorkspaceId) => { state.select(id, taskWorkspaceId); setSearchOpen(false); closeMobileSidebar(); }}
        removeWorkspaces={async (ids) => { await state.removeWorkspaces(ids); }}
        archiveThreads={async (ids, archived, taskWorkspaceId) => { await state.archiveThreads(ids, archived, taskWorkspaceId); }}
        updateThread={async (id, patch, taskWorkspaceId) => state.updateThread(id, patch, taskWorkspaceId)}
        autoTitleThread={async (id, taskWorkspaceId) => state.autoTitleThread(id, taskWorkspaceId)} />
      {sidebarOpen && (
        <button
          type="button"
          className={`shell-split${sidebarResizing ? " is-dragging" : ""}`}
          aria-label="调整侧栏宽度"
          title="拖动调整侧栏宽度，双击恢复默认"
          aria-orientation="vertical"
          aria-valuemin={minSidebarWidth}
          aria-valuemax={maxSidebarWidth}
          aria-valuenow={sidebarWidth}
          onPointerDown={beginSidebarResize}
          onPointerMove={moveSidebarResize}
          onPointerUp={endSidebarResize}
          onPointerCancel={endSidebarResize}
          onDoubleClick={resetSidebarWidth}
        />
      )}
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
          <div className="topbar-actions">
            {workspace?.branch && (
              <span className="topbar-branch" title={`Git 分支：${workspace.branch}`}>
                <span>{workspace.branch}</span>
              </span>
            )}
            <button type="button" className="connection-button" title="管理模型提供商"
              onClick={() => { setSettingsSection("providers"); setPanel("settings"); }}>
              <i className={`status-dot ${connectionTone}`} />
              <span>{connectionLabel}</span>
            </button>
            <button
              type="button"
              className={`topbar-console${consoleOpen ? " is-open" : ""}`}
              aria-label="切换终端抽屉"
              aria-pressed={consoleOpen}
              title="切换终端抽屉 (⌘J)"
              onClick={() => setConsoleOpen((open) => !open)}
            >
              <PanelBottom size={15} strokeWidth={1.8} />
            </button>
          </div>
        </header>

        <div className="main-stage">
          <div className="main-stage-body">
            {!selectedId ? (
              <div className="empty-stage">
                <div className="welcome">
                  <header className="welcome-header">
                    <div className="welcome-title-row">
                      <h1>新建任务</h1>
                      <WorkspaceDropdown
                        workspace={workspace}
                        workspaces={workspaces}
                        disabled={Boolean(connectionError)}
                        onSelect={(id) => switchWorkspace(id, false)}
                        onManage={() => setPanel("workspace")}
                      />
                    </div>
                    <p className="welcome-lead">描述想做的事，或从下面选一个起点。</p>
                  </header>
                  {noticeBanner}
                  {connectionError && <div className="notice" role="alert"><CircleAlert size={16} /><span>{connectionError}</span>
                    <button type="button" className="text-button" onClick={state.refresh}>重试</button></div>}
                  {composer}
                  <p className="welcome-hint"><kbd>Enter</kbd> 发送 <span aria-hidden="true">·</span> <kbd>Shift + Enter</kbd> 换行</p>
                  {active && !ownRun && <p className="busy-note" role="status">另一项任务正在运行，结束后可发送。</p>}
                  <div className="ideas" role="group" aria-label="任务模板">
                    <div className="ideas-heading">
                      <span>从这里开始</span>
                    </div>
                    {ideas.map(({ title, hint, icon: Icon, prompt }) => (
                      <button key={title} className="idea" type="button" onClick={() => { setDraft(prompt); field.current?.focus(); }}>
                        <span className="idea-icon" aria-hidden="true"><Icon size={16} strokeWidth={1.6} /></span>
                        <span className="idea-copy">
                          <strong>{title}</strong>
                          <span>{hint}</span>
                        </span>
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            ) : (
              <>
                {thread ? <Transcript thread={thread} active={ownRun} respond={state.respond}
                  onAllowSession={() => setPreference({ mode: "auto" })} /> : (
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
                      {workspace && !provider && preferredProviderId && <p className="busy-note">该任务之前使用的提供商已不可选，请重新选择。</p>}
                      {provider && lastProviderId && provider.id !== lastProviderId && (
                        <p className="busy-note">下一轮会将当前会话上下文发送给 {provider.name}。</p>
                      )}
                      {composer}
                    </div>
                  </div>
                )}
              </>
            )}
            {consoleOpen && (
              <ConsoleDrawer
                workspaceId={workspace?.id}
                workspaceName={workspace?.name}
                height={consoleHeight}
                onHeight={setConsoleHeight}
                onClose={() => setConsoleOpen(false)}
              />
            )}
          </div>
          <ContextDock
            workspaceName={workspace?.name}
            workspacePath={workspace?.path}
            branch={workspace?.branch}
            changeSummary={workspace?.changeSummary}
            sidebarOpen={sidebarOpen}
            onWorkspace={() => setPanel("workspace")}
            onToggleSidebar={() => setSidebarOpen((open) => !open)}
          />
        </div>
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
        chooseProvider={chooseProvider}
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
