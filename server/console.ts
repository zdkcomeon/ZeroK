import { existsSync } from "node:fs";
import type { Server as HttpServer } from "node:http";
import { spawn, type IPty } from "node-pty";
import { WebSocketServer, type RawData, type WebSocket } from "ws";

const maxSessions = 4;
const maxInput = 16_000;

function shellPath() {
  const preferred = process.env.SHELL;
  if (preferred && preferred.startsWith("/") && existsSync(preferred)) return preferred;
  if (process.platform === "win32") return process.env.COMSPEC || "powershell.exe";
  return existsSync("/bin/zsh") ? "/bin/zsh" : "/bin/bash";
}

function shellEnv(): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (typeof value === "string") env[key] = value;
  }
  delete env.ELECTRON_RUN_AS_NODE;
  env.TERM = "xterm-256color";
  env.COLORTERM = "truecolor";
  return env;
}

function clamp(value: unknown, min: number, max: number, fallback: number) {
  const number = Number(value);
  if (!Number.isInteger(number)) return fallback;
  return Math.min(max, Math.max(min, number));
}

function send(socket: WebSocket, payload: { type: string; data?: string; message?: string; code?: number }) {
  if (socket.readyState === socket.OPEN) socket.send(JSON.stringify(payload));
}

function rejectUpgrade(socket: import("node:stream").Duplex, status: number, message: string) {
  socket.write(`HTTP/1.1 ${status} ${message}\r\nConnection: close\r\n\r\n`);
  socket.destroy();
}

export function attachConsole(server: HttpServer, options: {
  localHosts: Set<string>;
  workspacePath: (id: string) => string | undefined;
}) {
  const wss = new WebSocketServer({ noServer: true });
  const sessions = new Set<IPty>();

  server.on("upgrade", (req, socket, head) => {
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    if (url.pathname !== "/api/console") return;
    const host = req.headers.host ?? "";
    if (!options.localHosts.has(host)) {
      rejectUpgrade(socket, 403, "Forbidden");
      return;
    }
    wss.handleUpgrade(req, socket, head, (ws) => openSession(ws, url));
  });

  function openSession(ws: WebSocket, url: URL) {
    const workspaceId = url.searchParams.get("workspaceId") ?? "";
    const cwd = options.workspacePath(workspaceId);
    if (!cwd) {
      send(ws, { type: "error", message: "找不到这个工作区，无法打开控制台。" });
      ws.close(4404);
      return;
    }
    if (sessions.size >= maxSessions) {
      send(ws, { type: "error", message: "控制台会话已满，请关闭其他终端后再试。" });
      ws.close(4409);
      return;
    }

    let pty: IPty;
    try {
      pty = spawn(shellPath(), [], {
        name: "xterm-256color",
        cols: clamp(url.searchParams.get("cols"), 20, 400, 80),
        rows: clamp(url.searchParams.get("rows"), 5, 120, 24),
        cwd,
        env: shellEnv(),
      });
    } catch (error) {
      console.error("console.spawn_failed", error);
      send(ws, { type: "error", message: "无法启动本机终端。请确认 shell 可执行。" });
      ws.close(1011);
      return;
    }
    sessions.add(pty);
    console.info(`console.session_started workspaceId=${workspaceId} sessions=${sessions.size}`);

    const onData = pty.onData((data) => send(ws, { type: "output", data }));
    const onExit = pty.onExit(({ exitCode }) => {
      send(ws, { type: "exit", code: exitCode });
      ws.close();
    });

    ws.on("message", (raw: RawData) => {
      let body: { type?: string; data?: unknown; cols?: unknown; rows?: unknown };
      try {
        body = JSON.parse(raw.toString()) as typeof body;
      } catch {
        return;
      }
      if (body.type === "input" && typeof body.data === "string") {
        if (body.data.length > maxInput) return;
        pty.write(body.data);
      } else if (body.type === "resize") {
        pty.resize(clamp(body.cols, 20, 400, pty.cols), clamp(body.rows, 5, 120, pty.rows));
      }
    });

    let stopped = false;
    const stop = () => {
      if (stopped) return;
      stopped = true;
      onData.dispose();
      onExit.dispose();
      sessions.delete(pty);
      try { pty.kill(); } catch { /* already exited */ }
      console.info(`console.session_stopped workspaceId=${workspaceId} sessions=${sessions.size}`);
    };
    ws.once("close", stop);
    ws.once("error", stop);
  }
}
