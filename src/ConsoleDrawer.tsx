import { FitAddon } from "@xterm/addon-fit";
import { Terminal } from "@xterm/xterm";
import "@xterm/xterm/css/xterm.css";
import { X } from "lucide-react";
import { useEffect, useRef, type PointerEvent as ReactPointerEvent } from "react";

function terminalTheme() {
  const dark = document.documentElement.dataset.theme !== "light";
  return dark
    ? { background: "#0e0e0e", foreground: "#e7e7e7", cursor: "#e7e7e7", selectionBackground: "#3a3a3a" }
    : { background: "#f7f8fb", foreground: "#242638", cursor: "#242638", selectionBackground: "#d7dbe7" };
}

export function ConsoleDrawer({
  workspaceId,
  workspaceName,
  height,
  onHeight,
  onClose,
}: {
  workspaceId?: string;
  workspaceName?: string;
  height: number;
  onHeight: (height: number) => void;
  onClose: () => void;
}) {
  const host = useRef<HTMLDivElement>(null);
  const heightRef = useRef(height);
  heightRef.current = height;

  useEffect(() => {
    const element = host.current;
    if (!element || !workspaceId) return;
    const term = new Terminal({
      fontFamily: "var(--mono), ui-monospace, SFMono-Regular, Menlo, monospace",
      fontSize: 13,
      lineHeight: 1.2,
      cursorBlink: true,
      theme: terminalTheme(),
      scrollback: 2_000,
    });
    const fit = new FitAddon();
    term.loadAddon(fit);
    term.open(element);
    fit.fit();
    const protocol = location.protocol === "https:" ? "wss:" : "ws:";
    const socket = new WebSocket(
      `${protocol}//${location.host}/api/console?workspaceId=${encodeURIComponent(workspaceId)}&cols=${term.cols}&rows=${term.rows}`,
    );
    socket.addEventListener("message", (event) => {
      try {
        const message = JSON.parse(String(event.data)) as { type?: string; data?: string; message?: string };
        if (message.type === "output" && message.data) term.write(message.data);
        else if (message.type === "error" && message.message) term.write(`\r\n${message.message}\r\n`);
        else if (message.type === "exit") term.write("\r\n[进程已退出]\r\n");
      } catch {
        // Ignore malformed frames.
      }
    });
    socket.addEventListener("close", () => {
      if (term.element) term.write("\r\n[控制台已断开]\r\n");
    });
    const input = term.onData((data) => {
      if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ type: "input", data }));
    });
    const sendSize = () => {
      fit.fit();
      if (socket.readyState === WebSocket.OPEN) {
        socket.send(JSON.stringify({ type: "resize", cols: term.cols, rows: term.rows }));
      }
    };
    const observer = new ResizeObserver(sendSize);
    observer.observe(element);
    const themeObserver = new MutationObserver(() => { term.options.theme = terminalTheme(); });
    themeObserver.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
    const focus = window.setTimeout(() => term.focus(), 40);
    return () => {
      window.clearTimeout(focus);
      input.dispose();
      observer.disconnect();
      themeObserver.disconnect();
      socket.close();
      term.dispose();
    };
  }, [workspaceId]);

  function beginResize(event: ReactPointerEvent<HTMLButtonElement>) {
    event.preventDefault();
    const startY = event.clientY;
    const startHeight = heightRef.current;
    function move(next: PointerEvent) {
      onHeight(Math.min(window.innerHeight * 0.7, Math.max(140, startHeight + startY - next.clientY)));
    }
    function end() {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", end);
    }
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", end);
  }

  return (
    <section className="console-drawer" style={{ height }} aria-label="控制台">
      <button type="button" className="console-resize" aria-label="调整控制台高度" onPointerDown={beginResize} />
      <header className="console-bar">
        <strong>控制台</strong>
        <span>{workspaceName || "未选择工作区"}</span>
        <button type="button" className="icon-button" aria-label="关闭控制台" title="关闭控制台" onClick={onClose}>
          <X size={15} />
        </button>
      </header>
      {workspaceId ? (
        <div ref={host} className="console-term" />
      ) : (
        <p className="console-empty">请先选择工作区。</p>
      )}
    </section>
  );
}
