import * as p from "@clack/prompts";
import chalk from "chalk";
import {
  brand,
  createModuleSpinner,
  renderFindingsTable,
  renderPassLine,
  renderScoreCard,
  renderModuleHeader,
  icon,
  dim,
  muted,
} from "./ui/index.js";
import type { ScanResult, ModuleResult } from "./types.js";

// ── Terminal reporter ─────────────────────────────────────────────────────────

export async function reportTerminal(
  result: ScanResult,
  opts: { verbose?: boolean } = {},
): Promise<void> {
  // Header
  p.intro(`${brand.name}  ${brand.tagline}`);

  // Per-module output
  for (const mod of result.modules) {
    if (!mod.enabled) continue;

    // Module section header (only if it has visible findings)
    const header = renderModuleHeader(mod);
    if (header) process.stdout.write(header);

    // Findings table for this module
    const modFindings = result.findings.filter((f) => f.module === mod.id);
    const table = renderFindingsTable(modFindings);
    if (table) {
      process.stdout.write(table + "\n");
    }

    // Show fix hints inline
    const fixable = modFindings.filter((f) => f.fix?.safe);
    if (fixable.length > 0) {
      process.stdout.write(
        muted(
          `  ${fixable.length} safe fix${fixable.length > 1 ? "es" : ""} available for this module\n`,
        ),
      );
    }

    // Verbose: show passing checks too
    if (opts.verbose) {
      const passes = modFindings.filter((f) => f.severity === "pass");
      for (const f of passes) {
        process.stdout.write(renderPassLine(f) + "\n");
      }
    }
  }

  // Score card
  process.stdout.write(renderScoreCard(result));
  process.stdout.write("\n");

  // Outro hint
  if (result.summary.fixable > 0) {
    p.outro(
      dim(
        `run ${chalk.hex("#7F77DD")("aegis fix --safe-only")} to apply ${result.summary.fixable} safe fix${result.summary.fixable > 1 ? "es" : ""} automatically`,
      ),
    );
  } else if (result.score === 100) {
    p.outro(`${icon.pass}  ${chalk.hex("#1D9E75")("all checks passed")}`);
  } else {
    p.outro(
      dim(
        "run " +
          chalk.hex("#7F77DD")("aegis fix") +
          " to review available fixes",
      ),
    );
  }
}

// ── Live scan reporter (used by runner.ts during scan) ────────────────────────
// This is called during the scan itself — shows spinners per module live.

export function createLiveReporter() {
  const spinner = createModuleSpinner();
  let currentModule = "";

  return {
    onModuleStart(mod: ModuleResult) {
      currentModule = mod.displayName;
      spinner.start(mod.displayName);
    },
    onModuleComplete(mod: ModuleResult) {
      spinner.stop(mod);
    },
    onScanStart() {
      // nothing — p.intro is called in CLI
    },
    onScanComplete(result: ScanResult) {
      // nothing — reportTerminal() handles final output
    },
  };
}

// ── JSON reporter ─────────────────────────────────────────────────────────────

export function reportJSON(result: ScanResult): string {
  return JSON.stringify(result, null, 2);
}
