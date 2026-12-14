import { spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { createServer } from "node:net";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { app, BrowserWindow, dialog, ipcMain, Menu, nativeTheme, shell } from "electron";

const electronDir = dirname(fileURLToPath(import.meta.url));
const appRoot = app.isPackaged ? app.getAppPath() : join(electronDir, "..");
const isDev = !app.isPackaged
  && (process.env.ZEROK_ELECTRON_DEV === "1" || !existsSync(join(appRoot, "dist", "index.html")));
const pngIcon = [join(appRoot, "build", "icon.png"), join(appRoot, "public", "icon.png")].find((path) => existsSync(path));
const appIcon = [join(appRoot, "build", "icon.icns"), pngIcon].find((path) => path && existsSync(path));

let mainWindow;
let serverProcess;
let serverPort;
let isQuitting = false;
const darkWindowBackground = "#0e0e0e";
const lightWindowBackground = "#ffffff";

function readSavedTheme() {
  try {
    const text = readFileSync(join(app.getPath("userData"), "data", ".zerok", "config.toml"), "utf8");
    const match = text.match(/^\s*theme\s*=\s*"?(dark|light|system)"?\s*$/m);
    return match?.[1] ?? "system";
  } catch {
    return "system";
  }
}

function appearanceIsDark(theme = nativeTheme.themeSource) {
  if (theme === "dark") return true;
  if (theme === "light") return false;
  return nativeTheme.shouldUseDarkColors;
}

function applyWindowAppearance(theme) {
  const next = theme === "dark" || theme === "light" || theme === "system" ? theme : "system";
  nativeTheme.themeSource = next;
  const color = appearanceIsDark(next) ? darkWindowBackground : lightWindowBackground;
  mainWindow?.setBackgroundColor(color);
  return color;
}

function freePort() {
  return new Promise((resolve, reject) => {
    const probe = createServer();
    probe.listen(0, "127.0.0.1", () => {
      const address = probe.address();
      const port = typeof address === "object" && address ? address.port : 0;
      probe.close((error) => (error || !port ? reject(error ?? new Error("无法分配本地端口。")) : resolve(port)));
    });
    probe.on("error", reject);
  });
}

function serverArgs() {
  return ["server/index.ts", ...(isDev ? ["--dev"] : [])];
}

function trySpawn(command, args, env) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      cwd: appRoot,
      env,
      stdio: ["ignore", "pipe", "pipe"],
    });
    const onError = (error) => {
      cleanup();
      reject(error);
    };
    const onSpawn = () => {
      cleanup();
      resolve(child);
    };
    const cleanup = () => {
      child.off("error", onError);
      child.off("spawn", onSpawn);
    };
    child.once("error", onError);
    child.once("spawn", onSpawn);
  });
}

async function spawnServer(port) {
  const dataDir = join(app.getPath("userData"), "data");
  const env = {
    ...process.env,
    PORT: String(port),
    ZEROK_DATA_DIR: dataDir,
    AGENT_WORKSPACE: process.env.AGENT_WORKSPACE?.trim() || homedir(),
  };
  delete env.ELECTRON_RUN_AS_NODE;

  // node:sqlite requires Node.js 22.13+; do not run the server with the Bun runtime.
  const tsxCli = join(appRoot, "node_modules", "tsx", "dist", "cli.mjs");
  const candidates = [
    existsSync(tsxCli)
      ? { command: "node", args: [tsxCli, ...serverArgs()] }
      : { command: "node", args: ["--import", "tsx", ...serverArgs()] },
  ];

  let child;
  let lastError;
  for (const candidate of candidates) {
    try {
      child = await trySpawn(candidate.command, candidate.args, env);
      console.info(`ZeroK local server started with ${candidate.command}`);
      break;
    } catch (error) {
      lastError = error;
      console.warn(`ZeroK could not start with ${candidate.command}`, error);
    }
  }
  if (!child) {
    throw lastError ?? new Error("无法启动 ZeroK 本地服务。请确认已安装 Bun 或 Node.js 22.13+。");
  }

  child.stdout.on("data", (chunk) => process.stdout.write(chunk));
  child.stderr.on("data", (chunk) => process.stderr.write(chunk));
  child.on("exit", (code, signal) => {
    if (isQuitting) return;
    console.error(`ZeroK local server exited code=${code ?? "null"} signal=${signal ?? "null"}`);
  });
  return child;
}

async function waitForServer(port, child, timeoutMs = 45_000) {
  const startedAt = Date.now();
  while (Date.now() - startedAt < timeoutMs) {
    if (child.exitCode !== null) throw new Error("本地服务在就绪前退出。请检查终端日志。");
    try {
      const response = await fetch(`http://127.0.0.1:${port}/api/workspaces`, {
        signal: AbortSignal.timeout(1_000),
      });
      if (response.ok) return;
    } catch {
      // Keep polling until Express accepts connections.
    }
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  throw new Error("本地服务启动超时。");
}

function stopServer() {
  if (!serverProcess || serverProcess.killed) return;
  const child = serverProcess;
  child.kill("SIGTERM");
  setTimeout(() => {
    if (!child.killed) child.kill("SIGKILL");
  }, 3_000).unref?.();
}

function sendMenu(action) {
  mainWindow?.webContents.send("zerok:menu", action);
}

function installMenu() {
  const mac = process.platform === "darwin";
  const template = [
    ...(mac ? [{
      label: app.name,
      submenu: [
        { role: "about" },
        { type: "separator" },
        { label: "设置…", accelerator: "CommandOrControl+,", click: () => sendMenu("settings") },
        { type: "separator" },
        { role: "services" },
        { type: "separator" },
        { role: "hide" },
        { role: "hideOthers" },
        { role: "unhide" },
        { type: "separator" },
        { role: "quit" },
      ],
    }] : [{
      label: "文件",
      submenu: [
        { label: "新建任务", accelerator: "Alt+N", click: () => sendMenu("new-task") },
        { label: "设置…", accelerator: "CommandOrControl+,", click: () => sendMenu("settings") },
        { type: "separator" },
        { role: "quit" },
      ],
    }]),
    ...(mac ? [{
      label: "文件",
      submenu: [
        { label: "新建任务", accelerator: "Alt+N", click: () => sendMenu("new-task") },
        { type: "separator" },
        { role: "close" },
      ],
    }] : []),
    { role: "editMenu" },
    {
      label: "显示",
      submenu: [
        { label: "搜索任务", accelerator: "CommandOrControl+K", click: () => sendMenu("search") },
        { label: "显示或隐藏任务栏", click: () => sendMenu("toggle-sidebar") },
        { label: "切换终端抽屉", accelerator: "CommandOrControl+J", click: () => sendMenu("toggle-console") },
        { type: "separator" },
        { role: "togglefullscreen" },
        ...(isDev ? [{ type: "separator" }, { role: "reload" }, { role: "toggleDevTools" }] : []),
      ],
    },
    { role: "windowMenu" },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

function createWindow(port) {
  const theme = readSavedTheme();
  nativeTheme.themeSource = theme === "dark" || theme === "light" ? theme : "system";
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 840,
    minWidth: 960,
    minHeight: 640,
    title: "ZeroK",
    show: false,
    backgroundColor: appearanceIsDark(theme) ? darkWindowBackground : lightWindowBackground,
    ...(process.platform === "darwin" ? {
      titleBarStyle: "hiddenInset",
      trafficLightPosition: { x: 14, y: 14 },
    } : {}),
    ...(appIcon ? { icon: appIcon } : {}),
    webPreferences: {
      preload: join(electronDir, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  mainWindow.once("ready-to-show", () => mainWindow?.show());
  mainWindow.on("enter-full-screen", () => mainWindow?.webContents.send("zerok:fullscreen", true));
  mainWindow.on("leave-full-screen", () => mainWindow?.webContents.send("zerok:fullscreen", false));
  mainWindow.on("closed", () => {
    mainWindow = null;
  });
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    void shell.openExternal(url);
    return { action: "deny" };
  });
  void mainWindow.loadURL(`http://127.0.0.1:${port}`);
}

async function boot() {
  if (!app.requestSingleInstanceLock()) {
    app.quit();
    return;
  }

  app.on("second-instance", () => {
    if (!mainWindow) return;
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
  });

  await app.whenReady();
  app.setName("ZeroK");
  if (pngIcon && process.platform === "darwin") app.dock?.setIcon(pngIcon);
  installMenu();

  ipcMain.on("zerok:set-appearance", (_event, theme) => {
    if (theme !== "dark" && theme !== "light" && theme !== "system") return;
    applyWindowAppearance(theme);
  });

  ipcMain.handle("zerok:choose-directory", async () => {
    const result = await dialog.showOpenDialog(mainWindow ?? undefined, {
      title: "选择项目文件夹",
      properties: ["openDirectory", "createDirectory"],
    });
    return result.canceled ? null : result.filePaths[0] ?? null;
  });

  ipcMain.handle("zerok:reveal-path", async (_event, path) => {
    if (typeof path !== "string" || !path.trim()) return false;
    try {
      const error = await shell.openPath(path.trim());
      return !error;
    } catch (error) {
      console.error("zerok.reveal_path_failed", error);
      return false;
    }
  });

  serverPort = await freePort();
  serverProcess = await spawnServer(serverPort);
  await waitForServer(serverPort, serverProcess);
  createWindow(serverPort);

  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0 && serverPort) createWindow(serverPort);
  });
}

app.on("before-quit", () => {
  isQuitting = true;
  stopServer();
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});

boot().catch((error) => {
  console.error("ZeroK Electron failed to start", error);
  dialog.showErrorBox("ZeroK 启动失败", error instanceof Error ? error.message : String(error));
  stopServer();
  app.exit(1);
});
