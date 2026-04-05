import { execFile } from "node:child_process";
import { promisify } from "node:util";

import type {
  AegisConfig,
  ModuleResult,
  OsvVulnerability,
  ProjectEnv,
  Severity,
} from "../types.js";
import { beginModule, createFinding, finishModule } from "../utils/modules.js";
import { createJsonFileFix } from "../utils/fixes.js";
import { queryOsvBatch } from "../utils/osv.js";
import {
  getDirectDependencies,
  listInstalledPackages,
} from "../utils/project.js";

const execFileAsync = promisify(execFile);

interface AuditAdvisory {
  package: string;
  severity: string | undefined;
  title: string | undefined;
  url: string | undefined;
}

function severityFromAudit(value: string | undefined): Severity {
  switch (value) {
    case "critical":
    case "high":
      return "error";
    case "moderate":
      return "warn";
    case "low":
      return "info";
    default:
      return "warn";
  }
}

function auditCommand(
  packageManager: ProjectEnv["packageManager"],
): { command: string; args: string[] } | undefined {
  switch (packageManager) {
    case "npm":
      return { command: "npm", args: ["audit", "--json"] };
    case "pnpm":
      return { command: "pnpm", args: ["audit", "--json"] };
    case "yarn":
      return { command: "yarn", args: ["audit", "--json"] };
    case "bun":
      return { command: "bun", args: ["audit", "--json"] };
    default:
      return undefined;
  }
}

function parseAuditOutput(raw: string): AuditAdvisory[] {
  if (!raw.trim()) {
    return [];
  }

  const parsedObjects: unknown[] = [];
  try {
    parsedObjects.push(JSON.parse(raw) as unknown);
  } catch {
    for (const line of raw.split(/\r?\n/)) {
      if (!line.trim()) {
        continue;
      }
      try {
        parsedObjects.push(JSON.parse(line) as unknown);
      } catch {
        // Ignore non-JSON lines from audit stderr.
      }
    }
  }

  const results: AuditAdvisory[] = [];
  for (const parsed of parsedObjects) {
    if (!parsed || typeof parsed !== "object") {
      continue;
    }

    const advisories = (
      parsed as {
        advisories?: Record<
          string,
          {
            module_name?: string;
            severity?: string;
            title?: string;
            url?: string;
          }
        >;
      }
    ).advisories;
    for (const advisory of Object.values(advisories ?? {})) {
      if (advisory.module_name) {
        results.push({
          package: advisory.module_name,
          severity: advisory.severity,
          title: advisory.title,
          url: advisory.url,
        });
      }
    }

    const vulnerabilities = (
      parsed as {
        vulnerabilities?: Record<
          string,
          {
            severity?: string;
            title?: string;
            via?: Array<{ title?: string; url?: string }>;
          }
        >;
      }
    ).vulnerabilities;
    for (const [packageName, vulnerability] of Object.entries(
      vulnerabilities ?? {},
    )) {
      results.push({
        package: packageName,
        severity: vulnerability.severity,
        title:
          vulnerability.title ??
          vulnerability.via?.find((via) => typeof via === "object")?.title,
        url: vulnerability.via?.find((via) => typeof via === "object")?.url,
      });
    }

    if ((parsed as { type?: string }).type === "auditAdvisory") {
      const advisory = (
        parsed as {
          data?: {
            advisory?: {
              module_name?: string;
              severity?: string;
              title?: string;
              url?: string;
            };
          };
        }
      ).data?.advisory;
      if (advisory?.module_name) {
        results.push({
          package: advisory.module_name,
          severity: advisory.severity,
          title: advisory.title,
          url: advisory.url,
        });
      }
    }
  }

  return results;
}

function formatOsvFinding(vulnerability: OsvVulnerability): string {
  return vulnerability.summary || vulnerability.details || vulnerability.id;
}

export async function runVulnscan(
  env: ProjectEnv,
  config: AegisConfig,
): Promise<ModuleResult> {
  const startTime = beginModule();
  const findings: ModuleResult["findings"] = [];
  const audit = auditCommand(env.packageManager);
  const seenKeys = new Set<string>();

  if (audit) {
    let rawAudit = "";
    try {
      const result = await execFileAsync(audit.command, audit.args, {
        cwd: env.root,
        maxBuffer: 10 * 1024 * 1024,
      });
      rawAudit = `${result.stdout}${result.stderr}`;
    } catch (error) {
      const failed = error as { stdout?: string; stderr?: string };
      rawAudit = `${failed.stdout ?? ""}${failed.stderr ?? ""}`;
    }

    for (const advisory of parseAuditOutput(rawAudit)) {
      const key = `npm:${advisory.package}:${advisory.title ?? advisory.url ?? advisory.severity ?? "unknown"}`;
      seenKeys.add(key);
      findings.push(
        createFinding(config, "vulnscan", {
          id: "VS-001",
          severity: severityFromAudit(advisory.severity),
          title: `${advisory.package} is flagged by package manager audit`,
          description: advisory.title
            ? `${advisory.title}${advisory.url ? ` (${advisory.url})` : ""}`
            : `Package manager audit reported a vulnerability in ${advisory.package}.`,
          file: "package.json",
          raw: advisory,
        }),
      );
    }
  }

  const installedPackages = await listInstalledPackages(env);
  const osvResults = await queryOsvBatch(
    env.root,
    installedPackages.map((pkg) => ({ name: pkg.name, version: pkg.version })),
    config.cacheDir,
  );

  for (const pkg of installedPackages) {
    const vulnerabilities = osvResults[`${pkg.name}@${pkg.version}`] ?? [];
    for (const vulnerability of vulnerabilities) {
      const key = `osv:${pkg.name}:${vulnerability.id}`;
      if (seenKeys.has(key)) {
        continue;
      }
      seenKeys.add(key);
      findings.push(
        createFinding(config, "vulnscan", {
          id: "VS-002",
          severity: "error",
          title: `${pkg.name}@${pkg.version} is affected by ${vulnerability.id}`,
          description: formatOsvFinding(vulnerability),
          file: "package.json",
          raw: vulnerability,
        }),
      );
    }
  }

  const expiredIgnores = (config.ignore ?? []).filter(
    (entry) => entry.expires && new Date(entry.expires).getTime() < Date.now(),
  );
  for (const expired of expiredIgnores) {
    findings.push(
      createFinding(config, "vulnscan", {
        id: "VS-003",
        severity: "warn",
        title: `Ignored finding ${expired.id} has expired`,
        description: `The ignore entry for ${expired.id} expired on ${expired.expires}. Re-evaluate the risk and either remediate or renew the exception.`,
      }),
    );
  }

  const devOnlyPackages = new Set([
    "eslint",
    "prettier",
    "jest",
    "vitest",
    "typescript",
    "nodemon",
    "ts-node",
  ]);
  const dependencyEntries = env.packageJson.dependencies ?? {};
  const prodDevTools = Object.keys(dependencyEntries).filter((name) =>
    devOnlyPackages.has(name),
  );
  if (prodDevTools.length > 0) {
    findings.push(
      createFinding(config, "vulnscan", {
        id: "VS-004",
        severity: "warn",
        title: "Development-only tooling is listed in dependencies",
        description: `The following packages appear to be development tools but are installed in production dependencies: ${prodDevTools.join(", ")}.`,
        file: "package.json",
        fix: createJsonFileFix({
          root: env.root,
          file: "package.json",
          safe: false,
          summary:
            "Moved development tooling from dependencies to devDependencies",
          transform: (content) => {
            const dependencies = {
              ...((typeof content.dependencies === "object" &&
              !Array.isArray(content.dependencies)
                ? content.dependencies
                : {}) as Record<string, string>),
            };
            const devDependencies = {
              ...((typeof content.devDependencies === "object" &&
              !Array.isArray(content.devDependencies)
                ? content.devDependencies
                : {}) as Record<string, string>),
            };
            for (const pkg of prodDevTools) {
              const version = dependencies[pkg];
              if (version) {
                devDependencies[pkg] = version;
                delete dependencies[pkg];
              }
            }
            return {
              ...content,
              dependencies,
              devDependencies,
            };
          },
        }),
      }),
    );
  }

  // If no vulnerabilities found, report a pass
  const vulns = findings.filter((f) => f.id === "VS-001" || f.id === "VS-002");
  if (vulns.length === 0) {
    findings.push(
      createFinding(config, "vulnscan", {
        id: "VS-000",
        severity: "pass",
        title: "No known vulnerabilities found",
        description:
          "Package manager audit and OSV database show no security advisories for installed dependencies.",
        file: "package.json",
      }),
    );
  }

  return finishModule({ id: "vulnscan", startTime, findings });
}
