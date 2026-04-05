import { execFile } from "node:child_process";
import path from "node:path";
import { promisify } from "node:util";

import yaml from "js-yaml";

import type {
  AegisConfig,
  ModuleConfig,
  ModuleId,
  NpmVersionInfo,
  PackageJson,
  ProjectEnv,
  Severity,
} from "../types.js";
import { readJSON, readFile, exists, glob } from "./fs.js";

const execFileAsync = promisify(execFile);

export interface DirectDependency {
  name: string;
  version: string;
  section:
    | "dependencies"
    | "devDependencies"
    | "peerDependencies"
    | "optionalDependencies";
}

export interface InstalledPackage {
  name: string;
  version: string;
  direct: boolean;
  license?: string;
  integrity?: string;
  homepage?: string;
  repository?: string;
  scripts?: Record<string, string>;
  unpackedSize?: number;
}

export function getModuleConfig(
  config: AegisConfig,
  moduleId: ModuleId,
): ModuleConfig {
  return config.modules?.[moduleId] ?? {};
}

export function isModuleEnabled(
  config: AegisConfig,
  moduleId: ModuleId,
): boolean {
  return getModuleConfig(config, moduleId).enabled !== false;
}

export function getSeverityOverride(
  config: AegisConfig,
  moduleId: ModuleId,
  findingId: string,
  severity: Severity,
): Severity {
  return getModuleConfig(config, moduleId).severity?.[findingId] ?? severity;
}

export function relativeToRoot(root: string, targetPath: string): string {
  return path.relative(root, targetPath) || ".";
}

export function getDirectDependencies(env: ProjectEnv): DirectDependency[] {
  const sections: DirectDependency["section"][] = [
    "dependencies",
    "devDependencies",
    "peerDependencies",
    "optionalDependencies",
  ];

  return sections.flatMap((section) => {
    const entries = env.packageJson[section];
    if (!entries || typeof entries !== "object" || Array.isArray(entries)) {
      return [];
    }
    return Object.entries(entries as Record<string, string>).map(
      ([name, version]) => ({
        name,
        version,
        section,
      }),
    );
  });
}

function parseNpmPackageEntryKey(entryKey: string): string | undefined {
  const marker = "node_modules/";
  const index = entryKey.lastIndexOf(marker);
  if (index === -1) {
    return undefined;
  }
  return entryKey.slice(index + marker.length);
}

function normalizeRepository(
  repository?: string | { type?: string; url?: string },
): string | undefined {
  if (!repository) {
    return undefined;
  }

  const raw = typeof repository === "string" ? repository : repository.url;
  if (!raw) {
    return undefined;
  }

  return raw.replace(/^git\+/, "").replace(/\.git$/, "");
}

export async function listInstalledPackages(
  env: ProjectEnv,
): Promise<InstalledPackage[]> {
  if (
    env.lockfilePath &&
    env.lockfile === "package-lock.json" &&
    (await exists(env.lockfilePath))
  ) {
    const lockfile = (await readJSON(env.lockfilePath)) as {
      packages?: Record<
        string,
        { version?: string; license?: string; integrity?: string }
      >;
    };

    const directNames = new Set(
      getDirectDependencies(env).map((dependency) => dependency.name),
    );
    const packages: InstalledPackage[] = [];
    for (const [entryKey, value] of Object.entries(lockfile.packages ?? {})) {
      if (entryKey.length === 0 || !value.version) {
        continue;
      }
      const name = parseNpmPackageEntryKey(entryKey);
      if (!name) {
        continue;
      }
      packages.push({
        name,
        version: value.version,
        direct: directNames.has(name),
        ...(value.license ? { license: value.license } : {}),
        ...(value.integrity ? { integrity: value.integrity } : {}),
      });
    }

    if (packages.length > 0) {
      return packages;
    }
  }

  if (
    env.lockfilePath &&
    env.lockfile === "pnpm-lock.yaml" &&
    (await exists(env.lockfilePath))
  ) {
    const lockfile = yaml.load(await readFile(env.lockfilePath)) as {
      packages?: Record<string, { resolution?: { integrity?: string } }>;
    };
    const directNames = new Set(
      getDirectDependencies(env).map((dependency) => dependency.name),
    );
    const packages: InstalledPackage[] = [];
    for (const [entryKey, value] of Object.entries(lockfile.packages ?? {})) {
      const cleaned = entryKey.replace(/^\//, "");
      const slashIndex = cleaned.lastIndexOf("@");
      if (slashIndex <= 0) {
        continue;
      }
      const name = cleaned.slice(0, slashIndex);
      const version = cleaned.slice(slashIndex + 1).split("(")[0];
      if (!version) {
        continue;
      }
      packages.push({
        name,
        version,
        direct: directNames.has(name),
        ...(value.resolution?.integrity
          ? { integrity: value.resolution.integrity }
          : {}),
      });
    }

    if (packages.length > 0) {
      return packages;
    }
  }

  const directNames = new Set(
    getDirectDependencies(env).map((dependency) => dependency.name),
  );
  const packageFiles = await glob(
    ["node_modules/*/package.json", "node_modules/@*/*/package.json"],
    {
      cwd: env.root,
      ignore: ["**/node_modules/**/node_modules/**"],
    },
  );

  const packages = await Promise.all(
    packageFiles.map(async (file) => {
      const packageJson = (await readJSON(
        path.resolve(env.root, file),
      )) as PackageJson;
      if (!packageJson.name || !packageJson.version) {
        return undefined;
      }

      const repository = normalizeRepository(packageJson.repository);

      return {
        name: packageJson.name,
        version: packageJson.version,
        direct: directNames.has(packageJson.name),
        ...(packageJson.license ? { license: packageJson.license } : {}),
        ...(packageJson.homepage ? { homepage: packageJson.homepage } : {}),
        ...(repository ? { repository } : {}),
        ...(packageJson.scripts ? { scripts: packageJson.scripts } : {}),
      } satisfies InstalledPackage;
    }),
  );

  return packages.filter(
    (value): value is InstalledPackage => value !== undefined,
  );
}

export function parseGitHubRepo(
  input?: string | { type?: string; url?: string },
): { owner: string; repo: string } | undefined {
  const repository = normalizeRepository(input);
  if (!repository) {
    return undefined;
  }

  const httpsMatch = repository.match(/github\.com[:/]([^/]+)\/([^/]+)/);
  if (httpsMatch) {
    const owner = httpsMatch[1];
    const repo = httpsMatch[2];
    if (!owner || !repo) {
      return undefined;
    }
    return {
      owner,
      repo,
    };
  }

  return undefined;
}

export async function listTrackedFiles(
  root: string,
  files: string[],
): Promise<string[]> {
  try {
    const { stdout } = await execFileAsync("git", ["ls-files", ...files], {
      cwd: root,
    });
    return stdout
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean);
  } catch {
    return [];
  }
}

export async function readGitignoreFiles(
  root: string,
): Promise<Array<{ path: string; content: string }>> {
  const results: Array<{ path: string; content: string }> = [];
  let current = root;
  while (true) {
    const gitignorePath = path.join(current, ".gitignore");
    if (await exists(gitignorePath)) {
      results.push({
        path: gitignorePath,
        content: await readFile(gitignorePath),
      });
    }
    const parent = path.dirname(current);
    if (parent === current) {
      break;
    }
    current = parent;
  }
  return results;
}

function escapeRegExp(value: string): string {
  return value.replace(/[|\\{}()[\]^$+?.*]/g, "\\$&");
}

export function matchesIgnorePattern(
  filePath: string,
  pattern: string,
): boolean {
  const normalizedFile = filePath.replace(/\\/g, "/");
  const normalizedPattern = pattern
    .trim()
    .replace(/^!/, "")
    .replace(/\\/g, "/");
  if (normalizedPattern.length === 0 || normalizedPattern.startsWith("#")) {
    return false;
  }

  const regex = new RegExp(
    `^${escapeRegExp(normalizedPattern)
      .replace(/\\\*\\\*/g, ".*")
      .replace(/\\\*/g, "[^/]*")
      .replace(/\\\?/g, "[^/]")}$`,
  );

  if (regex.test(normalizedFile)) {
    return true;
  }

  return (
    normalizedFile === normalizedPattern ||
    normalizedFile.endsWith(`/${normalizedPattern}`)
  );
}

export function packageSpecLooksPinned(spec: string): boolean {
  return /^\d+\.\d+\.\d+(?:[-+].+)?$/.test(spec);
}

export function extractInstalledVersion(
  packageName: string,
  env: ProjectEnv,
  installedPackages: InstalledPackage[],
): string | undefined {
  const installed = installedPackages.find(
    (item) => item.name === packageName && item.direct,
  );
  if (installed) {
    return installed.version;
  }

  if (env.lockfilePath && env.lockfile === "package-lock.json") {
    return undefined;
  }

  return undefined;
}

export function packageHasInstallScript(versionInfo?: NpmVersionInfo): boolean {
  const scripts = versionInfo?.scripts ?? {};
  return ["preinstall", "install", "postinstall"].some(
    (name) => typeof scripts[name] === "string",
  );
}

/**
 * Get the list of trusted packages that are allowed to run install-time scripts.
 * Currently only supports pnpm configuration.
 */
export function getTrustedPackages(env: ProjectEnv): Set<string> {
  const trusted = new Set<string>();

  // Check pnpm configuration in package.json
  // https://pnpm.io/package_json#pnpmonlybuiltdependencies
  const pnpmConfig = env.packageJson["pnpm"] as
    | { onlyBuiltDependencies?: string[] }
    | undefined;
  if (
    pnpmConfig?.onlyBuiltDependencies &&
    Array.isArray(pnpmConfig.onlyBuiltDependencies)
  ) {
    for (const pkg of pnpmConfig.onlyBuiltDependencies) {
      trusted.add(pkg);
    }
  }

  // Check for pnpm-workspace.yaml or .pnpmfile.cjs configs
  // (future enhancement: read from workspace config)

  return trusted;
}
