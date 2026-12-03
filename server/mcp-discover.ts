import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import {
  normalizeMcpConfig, parseClaudeCodeProjectServers, parseExternalMcpServers,
  type DiscoveredMcpServer, type McpConfigFile, type McpDiscoverResult, type McpDiscoverSource, type McpServerEntry,
} from "../shared/extensions";
import { readMcpConfig, writeMcpConfig } from "./user-config";

interface SourceSpec {
  id: string;
  label: string;
  paths: string[];
  /** Claude Code 用户级文件还要扫 projects.*.mcpServers */
  claudeCode?: boolean;
}

function home(...parts: string[]) {
  return join(homedir(), ...parts);
}

function candidateSources(): SourceSpec[] {
  const appSupport = process.platform === "darwin"
    ? home("Library", "Application Support")
    : process.platform === "win32"
      ? join(process.env.APPDATA?.trim() || home("AppData", "Roaming"))
      : home(".config");
  const xdgConfig = process.env.XDG_CONFIG_HOME?.trim() || home(".config");

  return [
    { id: "cursor", label: "Cursor", paths: [home(".cursor", "mcp.json")] },
    {
      id: "claude-desktop",
      label: "Claude Desktop",
      paths: [
        join(appSupport, "Claude", "claude_desktop_config.json"),
        join(xdgConfig, "Claude", "claude_desktop_config.json"),
      ],
    },
    {
      id: "claude-code",
      label: "Claude Code",
      paths: [home(".claude.json")],
      claudeCode: true,
    },
    {
      id: "vscode",
      label: "VS Code",
      paths: [
        join(appSupport, "Code", "User", "mcp.json"),
        join(xdgConfig, "Code", "User", "mcp.json"),
      ],
    },
    {
      id: "vscode-insiders",
      label: "VS Code Insiders",
      paths: [
        join(appSupport, "Code - Insiders", "User", "mcp.json"),
        join(xdgConfig, "Code - Insiders", "User", "mcp.json"),
      ],
    },
    {
      id: "copilot",
      label: "GitHub Copilot",
      paths: [
        process.env.COPILOT_HOME?.trim() ? join(process.env.COPILOT_HOME.trim(), "mcp-config.json") : "",
        home(".copilot", "mcp-config.json"),
      ].filter(Boolean),
    },
    {
      id: "windsurf",
      label: "Windsurf",
      paths: [
        join(xdgConfig, "devin", "mcp_config.json"),
        home(".codeium", "windsurf", "mcp_config.json"),
        process.platform === "win32" ? join(appSupport, "devin", "mcp_config.json") : "",
      ].filter(Boolean),
    },
  ];
}

function readJsonFile(path: string): unknown {
  return JSON.parse(readFileSync(path, "utf8")) as unknown;
}

function fingerprint(server: Pick<McpServerEntry, "name" | "transport" | "command" | "args" | "url">) {
  return [
    server.name,
    server.transport,
    server.command,
    server.args.join("\0"),
    server.url,
  ].join("|");
}

export function discoverExternalMcp(dataRoot: string): McpDiscoverResult {
  const installed = readMcpConfig(dataRoot);
  const installedNames = new Set(installed.servers.map((server) => server.name));
  const sources: McpDiscoverSource[] = [];
  const servers: DiscoveredMcpServer[] = [];
  const seenKeys = new Set<string>();
  const seenFingerprints = new Set<string>();

  for (const spec of candidateSources()) {
    const existingPath = spec.paths.find((path) => path && existsSync(path));
    if (!existingPath) {
      sources.push({ id: spec.id, label: spec.label, path: spec.paths[0] ?? "", found: false, serverCount: 0 });
      continue;
    }
    try {
      const raw = readJsonFile(existingPath);
      const parsed = parseExternalMcpServers(raw, {
        sourceId: spec.id,
        sourceLabel: spec.label,
        sourcePath: existingPath,
      });
      const fromProjects = spec.claudeCode
        ? parseClaudeCodeProjectServers(raw, {
          sourceId: spec.id,
          sourceLabel: spec.label,
          sourcePath: existingPath,
        })
        : [];
      let count = 0;
      for (const item of [...parsed, ...fromProjects]) {
        if (seenKeys.has(item.key)) continue;
        const print = fingerprint(item);
        if (seenFingerprints.has(print)) continue;
        seenKeys.add(item.key);
        seenFingerprints.add(print);
        servers.push({ ...item, alreadyInstalled: installedNames.has(item.name) });
        count += 1;
      }
      sources.push({ id: spec.id, label: spec.label, path: existingPath, found: true, serverCount: count });
      console.info(`mcp_discover.source_ok source=${spec.id} path=${existingPath} count=${count}`);
    } catch (error) {
      const message = error instanceof Error ? error.message : "无法解析配置文件。";
      sources.push({ id: spec.id, label: spec.label, path: existingPath, found: true, serverCount: 0, error: message });
      console.warn(`mcp_discover.source_failed source=${spec.id} path=${existingPath}`, error);
    }
  }

  servers.sort((a, b) => {
    if (a.alreadyInstalled !== b.alreadyInstalled) return a.alreadyInstalled ? 1 : -1;
    return a.name.localeCompare(b.name) || a.sourceLabel.localeCompare(b.sourceLabel);
  });
  return { sources, servers };
}

export function importDiscoveredMcp(dataRoot: string, keys?: string[]): {
  config: McpConfigFile;
  imported: number;
  skipped: number;
} {
  const discovered = discoverExternalMcp(dataRoot);
  const selected = keys?.length
    ? discovered.servers.filter((server) => keys.includes(server.key))
    : discovered.servers.filter((server) => !server.alreadyInstalled);
  const current = readMcpConfig(dataRoot);
  const byName = new Map(current.servers.map((server) => [server.name, server]));
  let imported = 0;
  let skipped = 0;
  for (const item of selected) {
    if (byName.has(item.name)) {
      skipped += 1;
      continue;
    }
    const entry: McpServerEntry = {
      id: randomUUID(),
      name: item.name,
      transport: item.transport,
      command: item.command,
      args: item.args,
      url: item.url,
      enabled: item.enabled,
    };
    byName.set(entry.name, entry);
    imported += 1;
  }
  const config = normalizeMcpConfig({ servers: [...byName.values()] });
  writeMcpConfig(dataRoot, config);
  console.info(`mcp_discover.imported count=${imported} skipped=${skipped} total=${config.servers.length}`);
  return { config, imported, skipped };
}
