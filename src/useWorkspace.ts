import { useEffect, useRef, useState } from "react";
import {
  compareThreadSummaries, summarize, updateParts, type ArchiveThreadsRequest, type ArchiveThreadsResponse,
  type CreateTurnRequest, type Decision, type Interaction, type RegisterWorkspaceRequest, type RemoveThreadsRequest,
  type RemoveThreadsResponse, type RemoveWorkspacesRequest, type RemoveWorkspacesResponse, type Thread,
  type ThreadSummary, type UpdateThreadRequest, type UpdateThreadResponse, type Workspace,
} from "../shared/protocol";
import type { ProviderInput, ProviderProfile } from "../shared/providers";
import { get, post, readEvents, request } from "./api";
import { isDocumentAttentive, notifyTaskFinished } from "./notifications";

export interface ActiveTurn {
  workspaceId: string;
  threadId: string;
  turnId: string;
  ready: boolean;
  stopping: boolean;
  interactions: Interaction[];
}

const workspaceStorageKey = "zerok.workspaceId";

function locationView() {
  const threadId = /^#[\da-f-]{36}$/i.test(location.hash) ? location.hash.slice(1) : null;
  const workspaceId = new URLSearchParams(location.search).get("workspaceId");
  return { workspaceId: workspaceId ?? (threadId ? null : localStorage.getItem(workspaceStorageKey)), threadId };
}

function workspaceRoute(path: string, workspaceId: string) {
  return `${path}?${new URLSearchParams({ workspaceId })}`;
}

function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : "请求失败，请重试。";
}

export function useWorkspace() {
  const [workspaces, setWorkspaces] = useState<Workspace[]>([]);
  const [providers, setProviders] = useState<ProviderProfile[]>([]);
  const [summaries, setSummaries] = useState<Record<string, ThreadSummary[]>>({});
  const [threads, setThreads] = useState<Record<string, Thread>>({});
  const [view, setView] = useState(locationView);
  const [active, setActive] = useState<ActiveTurn | null>(null);
  const [connectionError, setConnectionError] = useState("");
  const [historyError, setHistoryError] = useState<{ workspaceId: string; message: string } | null>(null);
  const [threadError, setThreadError] = useState("");
  const [notice, setNotice] = useState<{ workspaceId: string; message: string } | null>(null);
  const [revision, setRevision] = useState(0);
  const viewRef = useRef(view);
  const sending = useRef(false);
  const backgroundQueue = useRef<Array<{
    workspaceId: string;
    turn: Omit<CreateTurnRequest, "id">;
    accepted: () => void;
  }>>([]);
  const [turnEpoch, setTurnEpoch] = useState(0);
  const workspace = workspaces.find(({ id }) => id === view.workspaceId) ?? workspaces[0] ?? null;
  const workspaceId = workspace?.id;
  const selectedId = !view.workspaceId || view.workspaceId === workspaceId ? view.threadId : null;
  const thread = workspaceId && selectedId ? threads[`${workspaceId}/${selectedId}`] : undefined;

  function showView(next: ReturnType<typeof locationView>) {
    viewRef.current = next;
    setView(next);
    setThreadError("");
  }

  function selectView(nextWorkspaceId: string | null, threadId: string | null) {
    showView({ workspaceId: nextWorkspaceId, threadId });
    if (nextWorkspaceId) localStorage.setItem(workspaceStorageKey, nextWorkspaceId);
    const url = new URL(location.href);
    if (nextWorkspaceId) url.searchParams.set("workspaceId", nextWorkspaceId);
    else url.searchParams.delete("workspaceId");
    url.hash = threadId ?? "";
    history.replaceState(null, "", url);
  }

  function select(id: string | null, targetWorkspaceId = workspaceId) {
    setNotice(null);
    selectView(targetWorkspaceId ?? null, id);
    if (id && targetWorkspaceId) {
      const summary = summaries[targetWorkspaceId]?.find((task) => task.id === id);
      if (summary?.unread) {
        void updateThread(id, { unread: false }, targetWorkspaceId).catch(() => undefined);
      }
    }
  }

  useEffect(() => {
    if (!workspaceId || !selectedId || !isDocumentAttentive()) return;
    const summary = summaries[workspaceId]?.find((task) => task.id === selectedId);
    if (!summary?.unread) return;
    void updateThread(selectedId, { unread: false }, workspaceId).catch(() => undefined);
  }, [workspaceId, selectedId, summaries]);

  useEffect(() => {
    const update = () => {
      const next = locationView();
      if (next.workspaceId === viewRef.current.workspaceId && next.threadId === viewRef.current.threadId) return;
      showView(next);
    };
    window.addEventListener("hashchange", update);
    window.addEventListener("popstate", update);
    return () => {
      window.removeEventListener("hashchange", update);
      window.removeEventListener("popstate", update);
    };
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    const signal = controller.signal;
    Promise.all([
      get<Workspace[]>("/workspaces", signal),
      get<ProviderProfile[]>("/providers", signal),
    ]).then(([projects, profiles]) => {
      if (signal.aborted) return;
      setWorkspaces((current) => [...projects, ...current.filter(({ id }) => !projects.some((project) => project.id === id))]);
      setProviders(profiles);
      setConnectionError("");
    }).catch((error) => {
      if (!signal.aborted) setConnectionError(errorMessage(error));
    });
    return () => controller.abort();
  }, [revision]);

  function saveSummaries(id: string, records: ThreadSummary[]) {
    setSummaries((current) => {
      const merged = new Map(current[id]?.map((item) => [item.id, item]));
      for (const item of records) {
        const previous = merged.get(item.id);
        if (!previous || item.updatedAt > previous.updatedAt || (item.updatedAt === previous.updatedAt && item.status !== "running")
          || item.pinned !== previous.pinned || item.unread !== previous.unread || item.title !== previous.title
          || item.pinnedAt !== previous.pinnedAt || item.titleSource !== previous.titleSource) {
          merged.set(item.id, item);
        }
      }
      return { ...current, [id]: [...merged.values()].sort(compareThreadSummaries) };
    });
  }

  async function updateThread(threadId: string, patch: UpdateThreadRequest, targetWorkspaceId = workspaceId) {
    if (!targetWorkspaceId || !threadId) return;
    const response = await post(workspaceRoute(`/threads/${threadId}/update`, targetWorkspaceId), patch);
    const result: UpdateThreadResponse = await response.json();
    saveSummaries(targetWorkspaceId, [result.thread]);
    setThreads((current) => {
      const key = `${targetWorkspaceId}/${threadId}`;
      const existing = current[key];
      if (!existing) return current;
      return { ...current, [key]: { ...existing, ...result.thread } };
    });
    return result.thread;
  }

  async function autoTitleThread(threadId: string, targetWorkspaceId = workspaceId) {
    if (!targetWorkspaceId || !threadId) return;
    const response = await post(workspaceRoute(`/threads/${threadId}/auto-title`, targetWorkspaceId), {});
    const result: UpdateThreadResponse = await response.json();
    saveSummaries(targetWorkspaceId, [result.thread]);
    setThreads((current) => {
      const key = `${targetWorkspaceId}/${threadId}`;
      const existing = current[key];
      if (!existing) return current;
      return { ...current, [key]: { ...existing, ...result.thread } };
    });
    return result.thread;
  }

  const workspaceKey = workspaces.map((project) => project.id).join("\0");
  useEffect(() => {
    if (!workspaces.length) return;
    const controller = new AbortController();
    const signal = controller.signal;
    void Promise.all(workspaces.map(async (project) => {
      try {
        const records = await get<ThreadSummary[]>(workspaceRoute("/threads", project.id), signal);
        return [project.id, records] as const;
      } catch (error) {
        if (!signal.aborted) setHistoryError({ workspaceId: project.id, message: errorMessage(error) });
        return null;
      }
    })).then((results) => {
      if (signal.aborted) return;
      setSummaries((current) => {
        const next = { ...current };
        for (const result of results) {
          if (result) next[result[0]] = result[1];
        }
        return next;
      });
    });
    return () => controller.abort();
  }, [workspaceKey, revision]);

  const viewingActiveThread = Boolean(active && active.workspaceId === workspaceId && active.threadId === selectedId);
  useEffect(() => {
    if (!workspaceId || !selectedId || viewingActiveThread) return;
    const controller = new AbortController();
    const signal = controller.signal;
    get<Thread>(workspaceRoute(`/threads/${selectedId}`, workspaceId), signal)
      .then((thread) => {
        if (signal.aborted) return;
        saveView(thread);
        setThreadError("");
      })
      .catch((error) => {
        if (!signal.aborted) setThreadError(errorMessage(error));
      });
    return () => controller.abort();
  }, [workspaceId, selectedId, viewingActiveThread, revision]);

  function saveView(thread: Thread) {
    setThreads((current) => ({ ...current, [`${thread.workspaceId}/${thread.id}`]: thread }));
    saveSummaries(thread.workspaceId, [summarize(thread)]);
  }

  async function send(turn: Omit<CreateTurnRequest, "id">, accepted: () => void, options?: { background?: boolean; workspaceId?: string }) {
    const targetWorkspaceId = options?.workspaceId ?? workspaceId;
    if (!targetWorkspaceId) return;
    if (sending.current) {
      if (options?.background) {
        backgroundQueue.current.push({ workspaceId: targetWorkspaceId, turn, accepted });
        setNotice({ workspaceId: targetWorkspaceId, message: "提交已排在当前任务之后。" });
      }
      return;
    }
    if (!turn.prompt.trim() && !(turn.attachments?.length)) return;
    sending.current = true;
    const sourceView = viewRef.current;
    const existingId = options?.background ? undefined : selectedId;
    const threadId = existingId ?? crypto.randomUUID();
    const key = `${targetWorkspaceId}/${threadId}`;
    const turnId = crypto.randomUUID();
    setNotice(null);
    setActive({ workspaceId: targetWorkspaceId, threadId, turnId, ready: false, stopping: false, interactions: [] });
    let finished = false;
    let started = false;
    try {
      const response = await post(workspaceRoute(`/threads/${threadId}/turns`, targetWorkspaceId), { id: turnId, ...turn });
      await readEvents(response, (event) => {
        switch (event.type) {
          case "start":
            started = true;
            if (!event.thread.ephemeral) {
              saveView(event.thread);
              if (!options?.background && !existingId && viewRef.current === sourceView) selectView(targetWorkspaceId, threadId);
            }
            accepted();
            setActive((run) => run && { ...run, ready: true });
            break;
          case "part":
          case "delta":
            setThreads((current) => {
              const thread = current[key];
              if (!thread) return current;
              const turns = thread.turns.map((turn) => turn.id === turnId
                ? { ...turn, parts: updateParts(turn.parts, event) }
                : turn);
              return { ...current, [key]: { ...thread, turns } };
            });
            break;
          case "interaction":
            setActive((run) => run && { ...run, interactions: [...run.interactions, event.interaction] });
            break;
          case "interaction-end":
            setActive((run) => run && { ...run, interactions: run.interactions.filter(({ id }) => id !== event.id) });
            break;
          case "permission-mode":
            // Composer preference is updated by the approval card; keep stream resilient.
            break;
          case "finish": {
            finished = true;
            if (event.thread.ephemeral) {
              setSummaries((current) => ({
                ...current,
                [event.thread.workspaceId]: (current[event.thread.workspaceId] ?? []).filter((task) => task.id !== event.thread.id),
              }));
              setThreads((current) => {
                const next = { ...current };
                delete next[`${event.thread.workspaceId}/${event.thread.id}`];
                return next;
              });
              if (viewRef.current.threadId === event.thread.id) selectView(event.thread.workspaceId, null);
              break;
            }
            saveView(event.thread);
            if (event.thread.status !== "running") {
              const viewing = viewRef.current.workspaceId === targetWorkspaceId && viewRef.current.threadId === threadId;
              const attentive = viewing && isDocumentAttentive();
              if (!viewing) {
                void updateThread(threadId, { unread: true }, targetWorkspaceId).catch(() => undefined);
              } else if (event.thread.unread) {
                void updateThread(threadId, { unread: false }, targetWorkspaceId).catch(() => undefined);
              }
              if (!attentive) {
                void notifyTaskFinished(event.thread.title, event.thread.status, threadId);
              }
            }
            break;
          }
        }
      });
      if (!finished) throw new Error("与 Agent 的连接已中断，可刷新任务查看已保存的记录。");
    } catch (error) {
      const message = started && !finished ? "与 Agent 的连接已中断，可刷新任务查看已保存的记录。" : errorMessage(error);
      setNotice({ workspaceId: targetWorkspaceId, message });
    } finally {
      sending.current = false;
      setActive(null);
      setTurnEpoch((value) => value + 1);
      const next = backgroundQueue.current.shift();
      if (next) void send(next.turn, next.accepted, { background: true, workspaceId: next.workspaceId });
    }
  }

  async function stop(turnId: string) {
    setActive((run) => run?.turnId === turnId ? { ...run, stopping: true } : run);
    try {
      await post(`/turns/${turnId}/stop`, {});
    } catch (error) {
      if (active?.turnId === turnId) setNotice({ workspaceId: active.workspaceId, message: errorMessage(error) });
      setActive((run) => run?.turnId === turnId ? { ...run, stopping: false } : run);
    }
  }

  return {
    workspace, workspaces, providers, summaries: Object.values(summaries).flat().filter((task) => !task.ephemeral).sort(compareThreadSummaries),
    selectedId, active, connectionError, threadError, thread,
    historyLoading: workspaces.length > 0 && workspaces.every((project) => !Object.hasOwn(summaries, project.id)) && !historyError,
    historyError: historyError && historyError.workspaceId === workspaceId ? historyError.message : undefined,
    notice: notice && notice.workspaceId === workspaceId ? notice.message : undefined,
    select, send, stop, updateThread, autoTitleThread, turnEpoch,
    selectWorkspace(id: string) {
      if (id !== workspaceId) selectView(id, null);
    },
    async addWorkspace(path: string) {
      const input: RegisterWorkspaceRequest = { path };
      const response = await post("/workspaces", input);
      const saved: Workspace = await response.json();
      setWorkspaces((current) => current.some(({ id }) => id === saved.id)
        ? current.map((item) => item.id === saved.id ? saved : item)
        : [...current, saved]);
      if (saved.id !== workspaceId) selectView(saved.id, null);
    },
    async removeWorkspaces(ids: string[]) {
      const input: RemoveWorkspacesRequest = { ids };
      const response = await post("/workspaces/remove", input);
      const result: RemoveWorkspacesResponse = await response.json();
      const removed = new Set(result.removed);
      setWorkspaces(result.workspaces);
      setSummaries((current) => {
        const next = { ...current };
        for (const id of removed) delete next[id];
        return next;
      });
      setThreads((current) => {
        const next = { ...current };
        for (const key of Object.keys(next)) {
          if (removed.has(key.split("/")[0])) delete next[key];
        }
        return next;
      });
      if (active && removed.has(active.workspaceId)) setActive(null);
      if (workspaceId && removed.has(workspaceId)) {
        selectView(result.workspaces[0]?.id ?? null, null);
      }
      return result;
    },
    async listArchived(targetWorkspaceId: string) {
      return get<ThreadSummary[]>(`${workspaceRoute("/threads", targetWorkspaceId)}&archived=1`);
    },
    async archiveThreads(ids: string[], archived: boolean, targetWorkspaceId = workspaceId) {
      if (!targetWorkspaceId || ids.length === 0) return;
      const input: ArchiveThreadsRequest = { ids, archived };
      const response = await post(workspaceRoute("/threads/archive", targetWorkspaceId), input);
      const result: ArchiveThreadsResponse = await response.json();
      const updated = new Map(result.threads.map((thread) => [thread.id, thread]));
      setSummaries((current) => {
        const existing = current[targetWorkspaceId] ?? [];
        if (!archived) {
          const restored = result.threads.filter((thread) => !thread.archived);
          const merged = new Map(existing.map((task) => [task.id, task]));
          for (const thread of restored) merged.set(thread.id, thread);
          return {
            ...current,
            [targetWorkspaceId]: [...merged.values()].sort(compareThreadSummaries),
          };
        }
        return {
          ...current,
          [targetWorkspaceId]: existing.filter((task) => !updated.has(task.id)),
        };
      });
      if (archived && selectedId && updated.has(selectedId) && targetWorkspaceId === workspaceId) select(null);
      return result;
    },
    async removeThreads(ids: string[], targetWorkspaceId = workspaceId) {
      if (!targetWorkspaceId || ids.length === 0) return { removed: [] as string[] };
      const input: RemoveThreadsRequest = { ids };
      const response = await post(workspaceRoute("/threads/remove", targetWorkspaceId), input);
      const result: RemoveThreadsResponse = await response.json();
      const removed = new Set(result.removed);
      setSummaries((current) => ({
        ...current,
        [targetWorkspaceId]: (current[targetWorkspaceId] ?? []).filter((task) => !removed.has(task.id)),
      }));
      setThreads((current) => {
        const next = { ...current };
        for (const id of removed) delete next[`${targetWorkspaceId}/${id}`];
        return next;
      });
      if (selectedId && removed.has(selectedId) && targetWorkspaceId === workspaceId) select(null);
      if (active && removed.has(active.threadId) && active.workspaceId === targetWorkspaceId) setActive(null);
      return result;
    },
    async saveProvider(input: ProviderInput, id?: string) {
      const response = id ? await post(`/providers/${id}`, input, "PUT") : await post("/providers", input);
      const saved: ProviderProfile = await response.json();
      setProviders((current) => current.some((provider) => provider.id === saved.id)
        ? current.map((provider) => provider.id === saved.id ? saved : provider)
        : [...current, saved]);
      return saved;
    },
    async removeProvider(id: string) {
      await request(`/providers/${id}`, { method: "DELETE" });
      setProviders((current) => current.filter((provider) => provider.id !== id));
    },
    async respond(turnId: string, id: string, decision: Decision) {
      await post(`/turns/${turnId}/interactions/${id}`, decision);
    },
    async setPermissionMode(turnId: string, mode: "review" | "auto" | "read") {
      await post(`/turns/${turnId}/permission-mode`, { mode });
    },
    refresh: () => setRevision((value) => value + 1),
    dismissNotice: () => setNotice(null),
  };
}
