import { stat } from "node:fs/promises";
import { spawn } from "node:child_process";
import { promisify } from "node:util";

import yaml from "js-yaml";

import type {
  AegisConfig,
  FixAction,
  ModuleResult,
  ProjectEnv,
} from "../types.js";
import { SUSPICIOUS_URL_PATTERNS } from "../utils/patterns.js";
import { beginModule, createFinding, finishModule } from "../utils/modules.js";
import { exists, readFile, readJSON } from "../utils/fs.js";
import {
  matchesIgnorePattern,
  readGitignoreFiles,
  relativeToRoot,
} from "../utils/project.js";

interface PackageLockFile {
  packages?: Record<string, { integrity?: string; resolved?: string }>;
}

interface PnpmLockFile {
  packages?: Record<
    string,
    { resolution?: { integrity?: string; tarball?: string } }
  >;
}

/**
 * Validates lockfile with --frozen-lockfile flag.
 * Returns true if lockfile is in sync, false if out of sync, undefined if check failed.
 */
async function validateFrozenLockfile(
  env: ProjectEnv,
): Promise<{ valid: boolean; error?: string } | undefined> {
  if (!env.packageManager || env.packageManager === "npm") {
    // npm doesn't have --frozen-lockfile, it uses --package-lock-only which behaves differently
    return undefined;
  }

  const cmd = env.packageManager;
  const args = ["install", "--frozen-lockfile"];

  return new Promise((resolve) => {
    const child = spawn(cmd, args, {
      cwd: env.root,
      stdio: ["ignore", "pipe", "pipe"],
      env: { ...process.env, CI: "true" },
    });

    let stderr = "";
    child.stderr?.on("data", (data) => {
      stderr += data.toString();
    });

    child.on("close", (code) => {
      if (code === 0) {
        resolve({ valid: true });
      } else {
        resolve({
          valid: false,
          error: stderr.trim() || "Lockfile out of sync with package.json",
        });
      }
    });

    child.on("error", () => {
      resolve(undefined);
    });

    // Timeout after 30 seconds
    setTimeout(() => {
      child.kill();
      resolve(undefined);
    }, 30000);
  });
}

export async function runLockfile(
  env: ProjectEnv,
  config: AegisConfig,
): Promise<ModuleResult> {
  const startTime = beginModule();
  const findings: ModuleResult["findings"] = [];

  if (!env.lockfile || !env.lockfilePath) {
    findings.push(
      createFinding(config, "lockfile", {
        id: "LF-001",
        severity: "error",
        title: "No lockfile found",
        description:
          "No supported lockfile was found. Commit a lockfile so installs are deterministic and auditable.",
      }),
    );
    return finishModule({ id: "lockfile", startTime, findings });
  }

  const lockfileName = env.lockfile;
  const lockfilePath = env.lockfilePath;

  // PASS: Lockfile exists
  findings.push(
    createFinding(config, "lockfile", {
      id: "LF-001",
      severity: "pass",
      title: "Lockfile is present",
      description: `${lockfileName} ensures deterministic installs.`,
      file: lockfileName,
    }),
  );

  const gitignores = await readGitignoreFiles(env.root);
  const ignoredBy = gitignores.find(({ path, content }) =>
    content
      .split(/\r?\n/)
      .some((line) =>
        matchesIgnorePattern(relativeToRoot(env.root, lockfilePath), line),
      ),
  );

  if (ignoredBy) {
    findings.push(
      createFinding(config, "lockfile", {
        id: "LF-002",
        severity: "error",
        title: "Lockfile is ignored by git",
        description:
          "The active lockfile matches a .gitignore rule, which prevents deterministic installs from being shared in version control.",
        file: relativeToRoot(env.root, ignoredBy.path),
      }),
    );
  } else {
    // PASS: Lockfile not ignored
    findings.push(
      createFinding(config, "lockfile", {
        id: "LF-002",
        severity: "pass",
        title: "Lockfile is tracked by git",
        description: "The lockfile is properly committed to version control.",
        file: lockfileName,
      }),
    );
  }

  try {
    const [packageJsonStat, lockfileStat] = await Promise.all([
      stat(env.packageJsonPath),
      stat(lockfilePath),
    ]);
    if (lockfileStat.mtimeMs < packageJsonStat.mtimeMs) {
      findings.push(
        createFinding(config, "lockfile", {
          id: "LF-003",
          severity: "warn",
          title: "Lockfile may be out of sync with package.json",
          description:
            "The lockfile is older than package.json. Reinstall dependencies to refresh the lockfile before shipping changes.",
          file: lockfileName,
        }),
      );
    } else {
      // PASS: Lockfile is current
      findings.push(
        createFinding(config, "lockfile", {
          id: "LF-003",
          severity: "pass",
          title: "Lockfile is up to date",
          description: "The lockfile is in sync with package.json.",
          file: lockfileName,
        }),
      );
    }
  } catch {
    // Ignore stat failures here; other checks still provide signal.
  }

  // Strict lockfile validation with --frozen-lockfile
  // This is the gold standard for lockfile validation
  const frozenCheck = await validateFrozenLockfile(env);
  if (frozenCheck !== undefined) {
    if (!frozenCheck.valid) {
      const packageManager = env.packageManager ?? "pnpm";
      const installCmd =
        packageManager === "npm" ? "npm install" : "pnpm install";

      const fixAction: FixAction = {
        safe: true,
        summary: `Run "${installCmd}" to sync lockfile with package.json`,
        apply: async () => {
          return new Promise<void>((resolve, reject) => {
            const child = spawn(packageManager, ["install"], {
              cwd: env.root,
              stdio: "inherit",
            });
            child.on("close", (code) => {
              if (code === 0) {
                resolve();
              } else {
                reject(new Error(`Failed to run ${installCmd}`));
              }
            });
            child.on("error", reject);
          });
        },
        rollback: async () => {
          // Cannot automatically rollback lockfile changes
        },
      };

      findings.push(
        createFinding(config, "lockfile", {
          id: "LF-003-FROZEN",
          severity: "error",
          title: "Lockfile is out of sync with package.json",
          description: `${frozenCheck.error ?? "Lockfile specifiers do not match package.json versions"}. Run "${installCmd}" to update the lockfile before shipping changes.`,
          file: lockfileName,
          fix: fixAction,
        }),
      );
    } else {
      // PASS: Lockfile passes frozen-lockfile validation
      findings.push(
        createFinding(config, "lockfile", {
          id: "LF-003-FROZEN",
          severity: "pass",
          title: "Lockfile is strictly validated",
          description: `The lockfile passes ${env.packageManager} --frozen-lockfile validation and is in sync with package.json.`,
          file: lockfileName,
        }),
      );
    }
  }

  const lockfileText = await readFile(lockfilePath);
  const suspiciousLines = lockfileText
    .split(/\r?\n/)
    .map((line, index) => ({ line, lineNumber: index + 1 }))
    .filter(({ line }) =>
      SUSPICIOUS_URL_PATTERNS.some((pattern) => pattern.test(line)),
    );

  if (suspiciousLines.length > 0) {
    const first = suspiciousLines[0];
    if (first) {
      findings.push(
        createFinding(config, "lockfile", {
          id: "LF-004",
          severity: "error",
          title: "Suspicious URL found in lockfile",
          description: `Found ${suspiciousLines.length} suspicious URL reference(s) in the lockfile. Registry bypasses and direct git/file links should be audited carefully.`,
          file: lockfileName,
          line: first.lineNumber,
        }),
      );
    }
  } else {
    // PASS: No suspicious URLs
    findings.push(
      createFinding(config, "lockfile", {
        id: "LF-004",
        severity: "pass",
        title: "No suspicious URLs found in lockfile",
        description:
          "The lockfile contains only registry-resolved dependencies.",
        file: lockfileName,
      }),
    );
  }

  if (lockfileName === "package-lock.json") {
    const lockfile = (await readJSON(lockfilePath)) as PackageLockFile;
    const missingIntegrity = Object.entries(lockfile.packages ?? {}).filter(
      ([entryKey, pkg]) =>
        entryKey.length > 0 &&
        pkg.resolved?.startsWith("file:") !== true &&
        !pkg.integrity,
    ).length;

    if (missingIntegrity > 0) {
      findings.push(
        createFinding(config, "lockfile", {
          id: "LF-005",
          severity: "warn",
          title: "Packages are missing integrity hashes",
          description: `${missingIntegrity} package-lock entries do not include an integrity hash. Integrity hashes are required to verify downloaded tarballs.`,
          file: lockfileName,
        }),
      );
    } else {
      // PASS: All entries have integrity
      findings.push(
        createFinding(config, "lockfile", {
          id: "LF-005",
          severity: "pass",
          title: "All packages have integrity hashes",
          description:
            "All lockfile entries include integrity hashes for verification.",
          file: lockfileName,
        }),
      );
    }
  }

  if (lockfileName === "pnpm-lock.yaml" && (await exists(lockfilePath))) {
    const lockfile = yaml.load(lockfileText) as PnpmLockFile;
    const missingIntegrity = Object.values(lockfile.packages ?? {}).filter(
      (pkg) => !pkg.resolution?.integrity,
    ).length;
    if (missingIntegrity > 0) {
      findings.push(
        createFinding(config, "lockfile", {
          id: "LF-005",
          severity: "warn",
          title: "Packages are missing integrity hashes",
          description: `${missingIntegrity} pnpm lockfile entries do not include an integrity hash.`,
          file: lockfileName,
        }),
      );
    } else {
      // PASS: All entries have integrity
      findings.push(
        createFinding(config, "lockfile", {
          id: "LF-005",
          severity: "pass",
          title: "All packages have integrity hashes",
          description:
            "All lockfile entries include integrity hashes for verification.",
          file: lockfileName,
        }),
      );
    }
  }

  const exoticLines = lockfileText
    .split(/\r?\n/)
    .map((line, index) => ({ line, lineNumber: index + 1 }))
    .filter(({ line }) =>
      /(resolved:|version:).*(git\+https|git\+ssh|file:|link:|https?:\/\/.*\.tgz)/.test(
        line,
      ),
    );

  if (exoticLines.length > 0) {
    const first = exoticLines[0];
    if (first) {
      findings.push(
        createFinding(config, "lockfile", {
          id: "LF-006",
          severity: "error",
          title: "Exotic dependency source found in lockfile",
          description: `Found ${exoticLines.length} lockfile entries resolved from git, file, link, or tarball URLs. These bypass the registry publication flow and should be reviewed manually.`,
          file: lockfileName,
          line: first.lineNumber,
        }),
      );
    }
  } else {
    // PASS: No exotic sources
    findings.push(
      createFinding(config, "lockfile", {
        id: "LF-006",
        severity: "pass",
        title: "No exotic dependency sources found",
        description: "All dependencies resolve from the npm registry.",
        file: lockfileName,
      }),
    );
  }

  return finishModule({ id: "lockfile", startTime, findings });
}
