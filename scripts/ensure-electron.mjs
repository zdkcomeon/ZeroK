import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const electronDir = join(root, "node_modules", "electron");
const distDir = join(electronDir, "dist");
const pathFile = join(electronDir, "path.txt");
const relativeBinary = process.platform === "darwin"
  ? "Electron.app/Contents/MacOS/Electron"
  : process.platform === "win32"
    ? "electron.exe"
    : "electron";
const binaryPath = join(distDir, relativeBinary);

if (existsSync(binaryPath) && existsSync(pathFile) && readFileSync(pathFile, "utf8") === relativeBinary) {
  process.exit(0);
}

const { downloadArtifact } = require("@electron/get");
const { version } = require(join(electronDir, "package.json"));
const zip = await downloadArtifact({
  version,
  artifactName: "electron",
  platform: process.platform,
  arch: process.arch,
});

rmSync(distDir, { recursive: true, force: true });
mkdirSync(distDir, { recursive: true });
const unzip = spawnSync("unzip", ["-q", zip, "-d", distDir], { stdio: "inherit" });
if (unzip.status !== 0) {
  console.error("Failed to extract Electron with unzip. Install unzip or reinstall electron.");
  process.exit(unzip.status ?? 1);
}
writeFileSync(pathFile, relativeBinary);
console.info(`Electron ${version} ready at ${binaryPath}`);
