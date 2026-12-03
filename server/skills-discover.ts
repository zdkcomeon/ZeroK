import { randomUUID } from "node:crypto";
import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync, symlinkSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join } from "node:path";
import {
  normalizeSkillsConfig, parseSkillFrontmatter,
  type DiscoveredSkill, type SkillDiscoverResult, type SkillDiscoverSource, type SkillEntry, type SkillsConfigFile,
} from "../shared/extensions";
import { readSkillsConfig, writeSkillsConfig } from "./user-config";

interface SourceSpec {
  id: string;
  label: string;
  path: string;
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

  return [
    { id: "claude-code", label: "Claude Code", path: home(".claude", "skills") },
    { id: "cursor", label: "Cursor", path: home(".cursor", "skills") },
    { id: "cursor-builtin", label: "Cursor 内置", path: home(".cursor", "skills-cursor") },
    { id: "agents", label: "Agents", path: home(".agents", "skills") },
    { id: "codex", label: "Codex", path: home(".codex", "skills") },
    {
      id: "cherry-studio",
      label: "Cherry Studio",
      path: join(appSupport, "CherryStudio", "Data", "Agents", ".claude", "skills"),
    },
  ];
}

function resolvePath(path: string) {
  try {
    return realpathSync(path);
  } catch {
    return path;
  }
}

function listSkillMarkdownFiles(root: string, maxDepth = 4): string[] {
  const found: string[] = [];
  function walk(dir: string, depth: number) {
    if (depth > maxDepth) return;
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (entry.name === ".git" || entry.name === "node_modules" || entry.name === ".DS_Store") continue;
      const full = join(dir, entry.name);
      if (entry.isSymbolicLink()) {
        try {
          const target = realpathSync(full);
          const stats = lstatSync(target);
          if (stats.isDirectory()) walk(target, depth + 1);
          else if (stats.isFile() && entry.name === "SKILL.md") found.push(target);
        } catch {
          // Broken symlink — skip.
        }
        continue;
      }
      if (entry.isDirectory()) {
        if (entry.name.toLowerCase() === "synced") continue;
        walk(full, depth + 1);
        continue;
      }
      if (entry.isFile() && entry.name === "SKILL.md") found.push(full);
    }
  }
  walk(root, 0);
  return found;
}

function skillFromMarkdown(
  skillFile: string,
  meta: { sourceId: string; sourceLabel: string; sourcePath: string },
): Omit<DiscoveredSkill, "alreadyInstalled"> | null {
  let markdown = "";
  try {
    markdown = readFileSync(skillFile, "utf8");
  } catch {
    return null;
  }
  const frontmatter = parseSkillFrontmatter(markdown);
  const skillDir = dirname(skillFile);
  const folderName = basename(skillDir);
  const name = (frontmatter.name?.trim() || folderName).slice(0, 80);
  if (!name || name.toLowerCase() === "synced") return null;
  return {
    key: `${meta.sourceId}:${resolvePath(skillDir)}`,
    name,
    description: (frontmatter.description ?? "").slice(0, 200),
    path: resolvePath(skillDir),
    enabled: true,
    sourceId: meta.sourceId,
    sourceLabel: meta.sourceLabel,
    sourcePath: meta.sourcePath,
  };
}

function ensureClaudeUserSkillLink(name: string, skillDir: string): "linked" | "exists" | "skipped" {
  const claudeSkills = home(".claude", "skills");
  const linkPath = join(claudeSkills, name);
  const target = resolvePath(skillDir);
  if (resolvePath(dirname(skillDir)) === resolvePath(claudeSkills) || resolvePath(skillDir).startsWith(`${resolvePath(claudeSkills)}/`)) {
    return "exists";
  }
  try {
    mkdirSync(claudeSkills, { recursive: true, mode: 0o700 });
  } catch (error) {
    console.warn(`skills_discover.link_mkdir_failed path=${claudeSkills}`, error);
    return "skipped";
  }
  if (existsSync(linkPath)) {
    try {
      if (resolvePath(linkPath) === target) return "exists";
    } catch {
      // fall through
    }
    return "skipped";
  }
  try {
    symlinkSync(target, linkPath, "dir");
    console.info(`skills_discover.linked name=${name} path=${linkPath} target=${target}`);
    return "linked";
  } catch (error) {
    console.warn(`skills_discover.link_failed name=${name} path=${linkPath}`, error);
    return "skipped";
  }
}

export function discoverExternalSkills(dataRoot: string): SkillDiscoverResult {
  const installed = readSkillsConfig(dataRoot);
  const installedNames = new Set(installed.skills.map((skill) => skill.name));
  const sources: SkillDiscoverSource[] = [];
  const skills: DiscoveredSkill[] = [];
  const seenPaths = new Set<string>();
  const seenNames = new Set<string>();

  for (const spec of candidateSources()) {
    if (!existsSync(spec.path)) {
      sources.push({ id: spec.id, label: spec.label, path: spec.path, found: false, skillCount: 0 });
      continue;
    }
    try {
      const files = listSkillMarkdownFiles(spec.path);
      let count = 0;
      for (const file of files) {
        const parsed = skillFromMarkdown(file, {
          sourceId: spec.id,
          sourceLabel: spec.label,
          sourcePath: spec.path,
        });
        if (!parsed) continue;
        if (seenPaths.has(parsed.path) || seenNames.has(parsed.name)) continue;
        seenPaths.add(parsed.path);
        seenNames.add(parsed.name);
        skills.push({ ...parsed, alreadyInstalled: installedNames.has(parsed.name) });
        count += 1;
      }
      sources.push({ id: spec.id, label: spec.label, path: spec.path, found: true, skillCount: count });
      console.info(`skills_discover.source_ok source=${spec.id} path=${spec.path} count=${count}`);
    } catch (error) {
      const message = error instanceof Error ? error.message : "无法读取技能目录。";
      sources.push({ id: spec.id, label: spec.label, path: spec.path, found: true, skillCount: 0, error: message });
      console.warn(`skills_discover.source_failed source=${spec.id} path=${spec.path}`, error);
    }
  }

  skills.sort((a, b) => {
    if (a.alreadyInstalled !== b.alreadyInstalled) return a.alreadyInstalled ? 1 : -1;
    return a.name.localeCompare(b.name) || a.sourceLabel.localeCompare(b.sourceLabel);
  });
  return { sources, skills };
}

export function importDiscoveredSkills(dataRoot: string, keys?: string[]): {
  config: SkillsConfigFile;
  imported: number;
  skipped: number;
  linked: number;
} {
  const discovered = discoverExternalSkills(dataRoot);
  const selected = keys?.length
    ? discovered.skills.filter((skill) => keys.includes(skill.key))
    : discovered.skills.filter((skill) => !skill.alreadyInstalled);
  const current = readSkillsConfig(dataRoot);
  const byName = new Map(current.skills.map((skill) => [skill.name, skill]));
  let imported = 0;
  let skipped = 0;
  let linked = 0;
  for (const item of selected) {
    if (byName.has(item.name)) {
      skipped += 1;
      continue;
    }
    const entry: SkillEntry = {
      id: randomUUID(),
      name: item.name,
      description: item.description,
      path: item.path,
      enabled: true,
    };
    byName.set(entry.name, entry);
    imported += 1;
    if (ensureClaudeUserSkillLink(entry.name, entry.path) === "linked") linked += 1;
  }
  const config = normalizeSkillsConfig({ ...current, skills: [...byName.values()] });
  writeSkillsConfig(dataRoot, config);
  console.info(`skills_discover.imported count=${imported} skipped=${skipped} linked=${linked} total=${config.skills.length}`);
  return { config, imported, skipped, linked };
}
