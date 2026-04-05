import os from "node:os";
import path from "node:path";

import ini from "ini";

import type { AegisConfig, ModuleResult, ProjectEnv } from "../types.js";
import { beginModule, createFinding, finishModule } from "../utils/modules.js";
import { appendUniqueLines, createTextFileFix } from "../utils/fixes.js";
import { exists, readFile } from "../utils/fs.js";
import { relativeToRoot } from "../utils/project.js";

function parseIniValue(content: string): Record<string, string | undefined> {
  const parsed = ini.parse(content);
  return Object.fromEntries(
    Object.entries(parsed).map(([key, value]) => [
      key,
      typeof value === "string" ? value : String(value),
    ]),
  );
}

function hasTruthy(
  config: Record<string, string | undefined>,
  key: string,
  expected = "true",
): boolean {
  return config[key]?.toLowerCase() === expected.toLowerCase();
}

function upsertNpmrc(content: string, key: string, value: string): string {
  const line = `${key}=${value}`;
  const regex = new RegExp(
    `^${key.replace(/[.*+?^${}()|[\\]\\]/g, "\\$&")}=.*$`,
    "m",
  );
  if (regex.test(content)) {
    return content.replace(regex, line);
  }
  return appendUniqueLines(content, [line]);
}

function createSettingFix(
  root: string,
  summary: string,
  key: string,
  value: string,
) {
  return createTextFileFix({
    root,
    file: ".npmrc",
    safe: true,
    summary,
    createIfMissing: true,
    transform: (content) => upsertNpmrc(content, key, value),
  });
}

export async function runNpmrc(
  env: ProjectEnv,
  config: AegisConfig,
): Promise<ModuleResult> {
  const startTime = beginModule();
  const findings = [];

  const localPath = path.resolve(env.root, ".npmrc");
  const homePath = path.resolve(os.homedir(), ".npmrc");
  const localContent = (await exists(localPath))
    ? await readFile(localPath)
    : "";
  const homeContent = (await exists(homePath)) ? await readFile(homePath) : "";
  const localConfig = parseIniValue(localContent);

  if (!hasTruthy(localConfig, "ignore-scripts")) {
    findings.push(
      createFinding(config, "npmrc", {
        id: "NR-001",
        severity: "warn",
        title: "ignore-scripts is not enabled",
        description:
          "Install scripts are a common supply-chain malware vector. Set ignore-scripts=true in .npmrc to disable implicit script execution.",
        file: ".npmrc",
        fix: createSettingFix(
          env.root,
          "Added ignore-scripts=true to .npmrc",
          "ignore-scripts",
          "true",
        ),
      }),
    );
  } else {
    findings.push(
      createFinding(config, "npmrc", {
        id: "NR-001",
        severity: "pass",
        title: "ignore-scripts is enabled",
        description:
          "Install scripts are disabled, preventing a common supply-chain attack vector.",
        file: ".npmrc",
      }),
    );
  }

  if (!hasTruthy(localConfig, "save-exact")) {
    findings.push(
      createFinding(config, "npmrc", {
        id: "NR-002",
        severity: "warn",
        title: "save-exact is not enabled",
        description:
          "Pinned dependency versions reduce accidental upgrades and make diffs easier to review.",
        file: ".npmrc",
        fix: createSettingFix(
          env.root,
          "Added save-exact=true to .npmrc",
          "save-exact",
          "true",
        ),
      }),
    );
  } else {
    findings.push(
      createFinding(config, "npmrc", {
        id: "NR-002",
        severity: "pass",
        title: "save-exact is enabled",
        description: "Dependency versions are pinned for reproducibility.",
        file: ".npmrc",
      }),
    );
  }

  if (!localConfig["minimum-release-age"]) {
    findings.push(
      createFinding(config, "npmrc", {
        id: "NR-003",
        severity: "warn",
        title: "minimum-release-age is not configured",
        description:
          "Delaying adoption of freshly published packages reduces exposure to short-lived supply-chain attacks.",
        file: ".npmrc",
        fix: createSettingFix(
          env.root,
          "Added minimum-release-age=10080 to .npmrc",
          "minimum-release-age",
          "10080",
        ),
      }),
    );
  }

  if (!localConfig["audit-level"]) {
    findings.push(
      createFinding(config, "npmrc", {
        id: "NR-004",
        severity: "warn",
        title: "audit-level is not configured",
        description:
          "Setting audit-level=high keeps installs and CI aligned on which audit severities should block releases.",
        file: ".npmrc",
        fix: createSettingFix(
          env.root,
          "Added audit-level=high to .npmrc",
          "audit-level",
          "high",
        ),
      }),
    );
  }

  if ((localConfig.registry ?? "").startsWith("http://")) {
    findings.push(
      createFinding(config, "npmrc", {
        id: "NR-005",
        severity: "error",
        title: "Registry URL uses HTTP",
        description:
          "Package registry traffic must use HTTPS. HTTP allows dependency metadata and tarballs to be intercepted or modified in transit.",
        file: ".npmrc",
        fix: createTextFileFix({
          root: env.root,
          file: ".npmrc",
          safe: true,
          summary: "Replaced HTTP registry URL with HTTPS in .npmrc",
          transform: (content) =>
            content.replace(/registry=http:\/\//g, "registry=https://"),
        }),
      }),
    );
  }

  const hardcodedLocalToken = localContent.match(
    /_authToken=(?!\$\{?[A-Z0-9_]+\}?)(\S+)/i,
  );
  if (hardcodedLocalToken) {
    findings.push(
      createFinding(config, "npmrc", {
        id: "NR-006",
        severity: "warn",
        title: "Hardcoded npm auth token found in .npmrc",
        description:
          "Raw auth tokens in .npmrc are easy to leak in source control and CI logs. Prefer _authToken=${NPM_TOKEN}.",
        file: ".npmrc",
        fix: createTextFileFix({
          root: env.root,
          file: ".npmrc",
          safe: true,
          summary: "Replaced hardcoded npm auth token with ${NPM_TOKEN}",
          transform: (content) =>
            content.replace(
              /_authToken=(?!\$\{?[A-Z0-9_]+\}?)(\S+)/gi,
              "_authToken=${NPM_TOKEN}",
            ),
        }),
      }),
    );
  }

  const hardcodedHomeToken = homeContent.match(
    /_authToken=(?!\$\{?[A-Z0-9_]+\}?)(\S+)/i,
  );
  if (hardcodedHomeToken) {
    findings.push(
      createFinding(config, "npmrc", {
        id: "NR-006",
        severity: "warn",
        title: "Hardcoded npm auth token found in home .npmrc",
        description:
          "A token in ~/.npmrc can leak into CI or local installs unexpectedly. Prefer an environment variable backed token.",
        file: relativeToRoot(env.root, homePath),
      }),
    );
  }

  if (!hasTruthy(localConfig, "fund", "false")) {
    findings.push(
      createFinding(config, "npmrc", {
        id: "NR-007",
        severity: "warn",
        title: "fund=false is not configured",
        description:
          "Suppressing funding output helps important install warnings stand out in logs.",
        file: ".npmrc",
        fix: createSettingFix(
          env.root,
          "Added fund=false to .npmrc",
          "fund",
          "false",
        ),
      }),
    );
  }

  if (
    env.packageManager === "pnpm" &&
    !hasTruthy(localConfig, "block-exotic-subdeps")
  ) {
    findings.push(
      createFinding(config, "npmrc", {
        id: "NR-008",
        severity: "warn",
        title: "block-exotic-subdeps is not enabled",
        description:
          "pnpm can block exotic subdependencies that resolve from git, file, or other non-registry sources.",
        file: ".npmrc",
        fix: createSettingFix(
          env.root,
          "Added block-exotic-subdeps=true to .npmrc",
          "block-exotic-subdeps",
          "true",
        ),
      }),
    );
  }

  if (
    env.packageManager === "pnpm" &&
    localConfig["trust-policy"] !== "no-downgrade"
  ) {
    findings.push(
      createFinding(config, "npmrc", {
        id: "NR-009",
        severity: "warn",
        title: "pnpm trust-policy is not configured",
        description:
          "trust-policy=no-downgrade reduces downgrade attacks when package metadata changes unexpectedly.",
        file: ".npmrc",
        fix: createSettingFix(
          env.root,
          "Added trust-policy=no-downgrade to .npmrc",
          "trust-policy",
          "no-downgrade",
        ),
      }),
    );
  } else if (env.packageManager === "pnpm") {
    findings.push(
      createFinding(config, "npmrc", {
        id: "NR-009",
        severity: "pass",
        title: "pnpm trust-policy is configured",
        description: "Downgrade attacks via package metadata are mitigated.",
        file: ".npmrc",
      }),
    );
  }

  // NR-011: verify-store-before-sharing (pnpm security setting)
  if (
    env.packageManager === "pnpm" &&
    !hasTruthy(localConfig, "verify-store-before-sharing")
  ) {
    findings.push(
      createFinding(config, "npmrc", {
        id: "NR-011",
        severity: "warn",
        title: "verify-store-before-sharing is not enabled",
        description:
          "verify-store-before-sharing=true validates package integrity before using the shared store across machines. This prevents cache poisoning attacks in CI environments.",
        file: ".npmrc",
        fix: createSettingFix(
          env.root,
          "Added verify-store-before-sharing=true to .npmrc",
          "verify-store-before-sharing",
          "true",
        ),
      }),
    );
  } else if (env.packageManager === "pnpm") {
    findings.push(
      createFinding(config, "npmrc", {
        id: "NR-011",
        severity: "pass",
        title: "verify-store-before-sharing is enabled",
        description:
          "Package integrity is validated before using shared store.",
        file: ".npmrc",
      }),
    );
  }

  // NR-012: side-effects-cache (CVE-2024-53866 mitigation)
  if (
    env.packageManager === "pnpm" &&
    !hasTruthy(localConfig, "side-effects-cache", "false")
  ) {
    findings.push(
      createFinding(config, "npmrc", {
        id: "NR-012",
        severity: "warn",
        title: "side-effects-cache should be disabled",
        description:
          "side-effects-cache=false mitigates CVE-2024-53866 (global cache poisoning via overrides). When enabled, malicious packages could poison the cache and affect other workspaces.",
        file: ".npmrc",
        fix: createSettingFix(
          env.root,
          "Added side-effects-cache=false to .npmrc",
          "side-effects-cache",
          "false",
        ),
      }),
    );
  } else if (env.packageManager === "pnpm") {
    findings.push(
      createFinding(config, "npmrc", {
        id: "NR-012",
        severity: "pass",
        title: "side-effects-cache is disabled",
        description:
          "Global cache poisoning attack vector (CVE-2024-53866) is mitigated.",
        file: ".npmrc",
      }),
    );
  }

  // NR-013: onlyBuiltDependenciesFile (pnpm best practice)
  if (env.packageManager === "pnpm") {
    const packageJsonPath = path.resolve(env.root, "package.json");
    const packageJsonContent = (await exists(packageJsonPath))
      ? await readFile(packageJsonPath)
      : "";
    const hasInlineOnlyBuiltDeps = packageJsonContent.includes(
      '"onlyBuiltDependencies"',
    );
    const hasExternalFile = localConfig["onlyBuiltDependenciesFile"];

    if (hasInlineOnlyBuiltDeps && !hasExternalFile) {
      findings.push(
        createFinding(config, "npmrc", {
          id: "NR-013",
          severity: "info",
          title: "onlyBuiltDependencies should use external file",
          description:
            "Using onlyBuiltDependenciesFile instead of inline pnpm.onlyBuiltDependencies in package.json keeps configuration separate and reduces noise in lockfile diffs.",
          file: ".npmrc",
          fix: {
            safe: true,
            summary: "Configure onlyBuiltDependenciesFile in .npmrc",
            apply: async () => {
              // Create the external file
              const builtDepsMatch = packageJsonContent.match(
                /"onlyBuiltDependencies":\s*\[([^\]]*)\]/,
              );
              let deps: string[] = [];
              if (builtDepsMatch && builtDepsMatch[1]) {
                deps = builtDepsMatch[1]
                  .split(",")
                  .map((d) => d.trim().replace(/"/g, ""))
                  .filter(Boolean);
              }
              const fs = await import("node:fs/promises");
              await fs.writeFile(
                path.resolve(env.root, ".pnpm-only-built-dependencies.json"),
                JSON.stringify(deps, null, 2) + "\n",
              );
            },
            rollback: async () => {
              // Cannot automatically rollback file creation
            },
          },
        }),
      );
    } else if (hasExternalFile) {
      findings.push(
        createFinding(config, "npmrc", {
          id: "NR-013",
          severity: "pass",
          title: "onlyBuiltDependenciesFile is configured",
          description:
            "Built dependencies are configured via external file for cleaner package.json.",
          file: ".npmrc",
        }),
      );
    }
  }

  const nodeMajor = Number.parseInt(
    env.nodeVersion.replace(/^v/, "").split(".")[0] ?? "0",
    10,
  );
  if (
    nodeMajor >= 20 &&
    !(localConfig["node-options"] ?? "").includes("--permission")
  ) {
    findings.push(
      createFinding(config, "npmrc", {
        id: "NR-010",
        severity: "info",
        title: "Node permission model is not configured",
        description:
          "Node.js 20+ supports --permission to reduce ambient filesystem and process access. Enabling this sandboxes dependencies and prevents malicious packages from accessing files or spawning child processes.",
        file: ".npmrc",
      }),
    );
  }

  return finishModule({ id: "npmrc", startTime, findings });
}
