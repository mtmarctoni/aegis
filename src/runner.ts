import { performance } from "node:perf_hooks";

import chalk from "chalk";

import {
  AEGIS_VERSION,
  MODULE_DISPLAY_NAMES,
  MODULE_ORDER,
} from "./constants.js";
import { calculateScore } from "./scorer.js";
import type {
  AegisConfig,
  Finding,
  ModuleId,
  ModuleResult,
  ProjectEnv,
  ScanResult,
  Severity,
} from "./types.js";
import { runCihooks } from "./modules/m08-cihooks.js";
import { runContainer } from "./modules/m12-container.js";
import { runDephealth } from "./modules/m14-dephealth.js";
import { runLicense } from "./modules/m13-license.js";
import { runLockfile } from "./modules/m01-lockfile.js";
import { runNpmrc } from "./modules/m02-npmrc.js";
import { runPackageJson } from "./modules/m03-packagejson.js";
import { runRepohardening } from "./modules/m11-repohardening.js";
import { runRuntime } from "./modules/m06-runtime.js";
import { runSast } from "./modules/m10-sast.js";
import { runSbom } from "./modules/m09-sbom.js";
import { runSecrets } from "./modules/m05-secrets.js";
import { runSupplychain } from "./modules/m04-supplychain.js";
import { runVulnscan } from "./modules/m07-vulnscan.js";
import { isModuleEnabled } from "./utils/project.js";

type ModuleRunner = (
  env: ProjectEnv,
  config: AegisConfig,
) => Promise<ModuleResult>;

const MODULE_RUNNERS: Record<ModuleId, ModuleRunner> = {
  lockfile: runLockfile,
  npmrc: runNpmrc,
  packagejson: runPackageJson,
  supplychain: runSupplychain,
  secrets: runSecrets,
  runtime: runRuntime,
  vulnscan: runVulnscan,
  cihooks: runCihooks,
  sbom: runSbom,
  sast: runSast,
  repohardening: runRepohardening,
  container: runContainer,
  license: runLicense,
  dephealth: runDephealth,
};

function moduleError(moduleId: ModuleId, error: unknown): ModuleResult {
  const message = error instanceof Error ? error.message : String(error);
  const finding: Finding = {
    id: `${moduleId.toUpperCase().slice(0, 2)}-000`,
    module: moduleId,
    severity: "error",
    title: `${MODULE_DISPLAY_NAMES[moduleId]} failed`,
    description: message,
    tags: ["module-error"],
  };

  return {
    id: moduleId,
    displayName: MODULE_DISPLAY_NAMES[moduleId],
    enabled: true,
    findings: [finding],
    durationMs: 0,
    error: message,
  };
}

function summarize(findings: Finding[]) {
  return findings.reduce(
    (summary, finding) => {
      summary.total += 1;
      if (finding.severity === "error") summary.errors += 1;
      if (finding.severity === "warn") summary.warnings += 1;
      if (finding.severity === "info") summary.infos += 1;
      if (finding.severity === "pass") summary.passes += 1;
      if (finding.fix?.safe) summary.fixable += 1;
      if (finding.fix && !finding.fix.safe) summary.fixableUnsafe += 1;
      return summary;
    },
    {
      total: 0,
      errors: 0,
      warnings: 0,
      infos: 0,
      passes: 0,
      fixable: 0,
      fixableUnsafe: 0,
    },
  );
}

function filteredModules(
  config: AegisConfig,
  requestedModules?: string,
): ModuleId[] {
  const requested = requestedModules
    ? new Set(
        requestedModules
          .split(",")
          .map((value) => value.trim())
          .filter((value): value is ModuleId =>
            MODULE_ORDER.includes(value as ModuleId),
          ),
      )
    : undefined;

  return MODULE_ORDER.filter(
    (moduleId) =>
      isModuleEnabled(config, moduleId) &&
      (!requested || requested.has(moduleId)),
  );
}

async function runModule(
  moduleId: ModuleId,
  env: ProjectEnv,
  config: AegisConfig,
): Promise<ModuleResult> {
  try {
    return await MODULE_RUNNERS[moduleId](env, config);
  } catch (error) {
    return moduleError(moduleId, error);
  }
}

function sortFindings(findings: Finding[]): Finding[] {
  const severityRank: Record<Severity, number> = {
    error: 0,
    warn: 1,
    info: 2,
    pass: 3,
  };
  return [...findings].sort((left, right) => {
    const delta = severityRank[left.severity] - severityRank[right.severity];
    if (delta !== 0) {
      return delta;
    }
    return left.id.localeCompare(right.id);
  });
}

function formatDuration(ms: number): string {
  if (ms < 1000) return `${ms}ms`;
  return `${(ms / 1000).toFixed(1)}s`;
}

function renderProgress(
  moduleName: string,
  total: number,
  current: number,
): string {
  const bar = current % 2 === 0 ? "▰" : "▯";
  return `${chalk.gray(bar.repeat(current))}${chalk.gray.dim("▯".repeat(total - current))} ${chalk.cyan(moduleName)}`;
}

export async function scan(options: {
  config: AegisConfig;
  env: ProjectEnv;
  modules?: string;
  verbose?: boolean;
  onModuleStart?: (mod: ModuleResult) => void;
  onModuleComplete?: (mod: ModuleResult) => void;
}): Promise<ScanResult> {
  const startTime = performance.now();
  const selectedModules = filteredModules(options.config, options.modules);

  if (options.verbose && !options.onModuleStart) {
    console.log(
      chalk.cyan("→ Scanning") + ` ${selectedModules.length} modules...\n`,
    );
  }

  const preSbomModules = selectedModules.filter(
    (moduleId) => moduleId !== "sbom",
  );

  const moduleResults: ModuleResult[] = [];
  for (let i = 0; i < preSbomModules.length; i++) {
    const moduleId = preSbomModules[i]!;
    const displayName = MODULE_DISPLAY_NAMES[moduleId];

    // Create placeholder for callback
    const placeholder: ModuleResult = {
      id: moduleId,
      displayName,
      enabled: true,
      findings: [],
      durationMs: 0,
    };

    // Call start callback if provided (for live reporter spinner)
    options.onModuleStart?.(placeholder);

    if (options.verbose && !options.onModuleStart) {
      const progress = renderProgress(
        displayName,
        preSbomModules.length,
        i + 1,
      );
      process.stdout.write(`\r${progress}`);
    }

    const result = await runModule(moduleId, options.env, options.config);
    moduleResults.push(result);

    // Call complete callback if provided
    options.onModuleComplete?.(result);
  }

  if (selectedModules.includes("sbom")) {
    const sbomPlaceholder: ModuleResult = {
      id: "sbom",
      displayName: MODULE_DISPLAY_NAMES["sbom"],
      enabled: true,
      findings: [],
      durationMs: 0,
    };
    options.onModuleStart?.(sbomPlaceholder);

    if (options.verbose && !options.onModuleStart) {
      process.stdout.write(
        `\r${renderProgress("M09 SBOM and reports", preSbomModules.length + 1, preSbomModules.length + 1)}`,
      );
    }

    const sbomResult = await runModule("sbom", options.env, options.config);
    moduleResults.push(sbomResult);
    options.onModuleComplete?.(sbomResult);
  }

  if (options.verbose && !options.onModuleStart) {
    process.stdout.write("\n\n");
  }

  const findings = sortFindings(
    moduleResults.flatMap((moduleResult) => moduleResult.findings),
  );
  const summary = summarize(findings);
  const scoreResult = calculateScore(findings, options.config);

  return {
    version: AEGIS_VERSION,
    timestamp: new Date().toISOString(),
    durationMs: Math.round(performance.now() - startTime),
    project: options.env,
    modules: moduleResults,
    findings,
    score: scoreResult.score,
    grade: scoreResult.grade,
    summary,
  };
}
