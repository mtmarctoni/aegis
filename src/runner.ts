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

// Modules that can safely run in parallel (no external API dependencies, file-only)
const PARALLEL_MODULES: ModuleId[] = [
  "lockfile",
  "npmrc",
  "packagejson",
  "secrets",
  "cihooks",
  "sast",
  "repohardening",
  "container",
  "runtime",
  "license",
  "dephealth",
];

// Modules that must run sequentially (have external API dependencies or are resource-intensive)
const SEQUENTIAL_MODULES: ModuleId[] = [
  "supplychain", // npm registry calls
  "vulnscan", // OSV API calls, rate-limited
  "sbom", // depends on all module results
];

function isSequentialModule(moduleId: ModuleId): boolean {
  return SEQUENTIAL_MODULES.includes(moduleId);
}

async function runParallelModules(
  modules: ModuleId[],
  env: ProjectEnv,
  config: AegisConfig,
  onModuleStart?: (mod: ModuleResult) => void,
  onModuleComplete?: (mod: ModuleResult) => void,
): Promise<ModuleResult[]> {
  // Start all modules in parallel
  const promises = modules.map(async (moduleId) => {
    const displayName = MODULE_DISPLAY_NAMES[moduleId];

    // Create placeholder for callback
    const placeholder: ModuleResult = {
      id: moduleId,
      displayName,
      enabled: true,
      findings: [],
      durationMs: 0,
    };

    // Call start callback
    onModuleStart?.(placeholder);

    // Run the module
    const result = await runModule(moduleId, env, config);

    // Call complete callback
    onModuleComplete?.(result);

    return result;
  });

  return Promise.all(promises);
}

async function runSequentialModules(
  modules: ModuleId[],
  env: ProjectEnv,
  config: AegisConfig,
  verbose?: boolean,
  onModuleStart?: (mod: ModuleResult) => void,
  onModuleComplete?: (mod: ModuleResult) => void,
  totalCount?: number,
  completedOffset?: number,
): Promise<ModuleResult[]> {
  const results: ModuleResult[] = [];
  const offset = completedOffset ?? 0;

  for (let i = 0; i < modules.length; i++) {
    const moduleId = modules[i]!;
    const displayName = MODULE_DISPLAY_NAMES[moduleId];

    // Create placeholder for callback
    const placeholder: ModuleResult = {
      id: moduleId,
      displayName,
      enabled: true,
      findings: [],
      durationMs: 0,
    };

    // Call start callback
    onModuleStart?.(placeholder);

    if (verbose && !onModuleStart) {
      const progress = renderProgress(
        displayName,
        totalCount ?? modules.length,
        offset + i + 1,
      );
      process.stdout.write(`\r${progress}`);
    }

    const result = await runModule(moduleId, env, config);
    results.push(result);

    // Call complete callback
    onModuleComplete?.(result);
  }

  return results;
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
  const deduped = new Map<string, Finding>();
  for (const finding of findings) {
    const key = `${finding.id}:${finding.file ?? ""}:${finding.line ?? ""}:${finding.col ?? ""}`;
    if (!deduped.has(key)) {
      deduped.set(key, finding);
    }
  }
  const uniqueFindings = Array.from(deduped.values());
  return uniqueFindings.sort((left, right) => {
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

  // Split modules into parallel and sequential groups
  const parallelModules = selectedModules.filter(
    (moduleId) => !isSequentialModule(moduleId),
  );
  const sequentialModules = selectedModules.filter((moduleId) =>
    isSequentialModule(moduleId),
  );

  // Track all results in a map to maintain MODULE_ORDER for final output
  const moduleResultsMap = new Map<ModuleId, ModuleResult>();

  // Phase 1: Run all parallel modules concurrently
  if (parallelModules.length > 0) {
    const parallelResults = await runParallelModules(
      parallelModules,
      options.env,
      options.config,
      options.onModuleStart,
      options.onModuleComplete,
    );
    for (const result of parallelResults) {
      moduleResultsMap.set(result.id, result);
    }
  }

  // Phase 2: Run sequential modules one-by-one
  if (sequentialModules.length > 0) {
    const sequentialResults = await runSequentialModules(
      sequentialModules,
      options.env,
      options.config,
      options.verbose,
      options.onModuleStart,
      options.onModuleComplete,
      selectedModules.length,
      parallelModules.length,
    );
    for (const result of sequentialResults) {
      moduleResultsMap.set(result.id, result);
    }
  }

  // Assemble results in MODULE_ORDER for consistent output
  const moduleResults: ModuleResult[] = selectedModules
    .map((moduleId) => moduleResultsMap.get(moduleId))
    .filter((result): result is ModuleResult => result !== undefined);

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
