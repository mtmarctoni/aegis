import { Command } from "commander";

import { loadConfig } from "./config.js";
import { detectProject } from "./detector.js";
import { fix } from "./fixer.js";
import { generateSBOM } from "./modules/m09-sbom.js";
import { writeReport } from "./reporter.js";
import { scan } from "./runner.js";
import { readLastScan, writeLastScan } from "./utils/scan-state.js";
import { SEVERITY_EXIT_RANK } from "./constants.js";
import { runCiInit } from "./commands/ci-init.js";
import type { Severity } from "./types.js";

function normalizeSeverity(value?: string): Severity {
  switch (value) {
    case "info":
    case "warn":
    case "error":
    case "pass":
      return value;
    default:
      return "error";
  }
}

function shouldFailOn(
  result: Awaited<ReturnType<typeof scan>>,
  failOn: Severity,
): boolean {
  return result.findings.some(
    (finding) =>
      SEVERITY_EXIT_RANK[finding.severity] >= SEVERITY_EXIT_RANK[failOn] &&
      finding.severity !== "pass",
  );
}

const program = new Command();

program
  .name("aegis")
  .description("Node.js project security scanner")
  .version("0.1.0");

program
  .command("scan")
  .description("Scan current project for security issues")
  .option(
    "-m, --modules <ids>",
    "Comma-separated module IDs to run (default: all)",
  )
  .option(
    "-f, --format <fmt>",
    "Output format: terminal|json|html (default: terminal)",
    "terminal",
  )
  .option("-o, --output <path>", "Write report to file")
  .option(
    "--fail-on <severity>",
    "Exit 1 if any finding at this severity (default: error)",
    "error",
  )
  .option("--verbose", "Show descriptions for all findings including passes")
  .option("--no-color", "Disable color output")
  .action(async (opts) => {
    try {
      const env = await detectProject();
      const config = await loadConfig(env.root);
      const result = await scan({
        config,
        env,
        modules: opts.modules,
        verbose: opts.verbose,
      });
      await writeLastScan(env.root, result);

      const output = await writeReport(result, opts.format, opts.output, {
        verbose: opts.verbose,
        noColor: opts.color === false,
      });

      if (opts.format === "terminal" || !opts.output) {
        console.log(output);
      }

      const hasErrors = shouldFailOn(result, normalizeSeverity(opts.failOn));
      if (hasErrors) {
        process.exit(1);
      }
    } catch (error) {
      console.error(error instanceof Error ? error.message : String(error));
      process.exit(2);
    }
  });

program
  .command("fix")
  .description("Auto-fix safe issues; prompt for risky ones")
  .option("--safe-only", "Only apply fixes marked as safe (no prompts)")
  .option("--dry-run", "Show what would be changed without applying")
  .option("--rollback", "Undo the last aegis fix run")
  .action(async (opts) => {
    try {
      const env = await detectProject();
      const config = await loadConfig(env.root);
      // Always run a fresh scan for fix - cached results lose fix.apply() functions during JSON serialization
      const scanResult = await scan({ config, env });
      await fix({
        scanResult,
        safeOnly: Boolean(opts.safeOnly),
        dryRun: Boolean(opts.dryRun),
        rollback: Boolean(opts.rollback),
      });
    } catch (error) {
      console.error(error instanceof Error ? error.message : String(error));
      process.exitCode = 2;
    }
  });

program
  .command("ci-init")
  .description("Generate CI workflow, Dependabot, and git hooks")
  .option("--workflow", "Generate GitHub Actions workflow only")
  .option("--dependabot", "Generate Dependabot config only")
  .option("--hooks", "Install pre-commit hooks only")
  .action(async (opts) => {
    try {
      const env = await detectProject();
      await runCiInit({
        env,
        workflow: Boolean(opts.workflow),
        dependabot: Boolean(opts.dependabot),
        hooks: Boolean(opts.hooks),
      });
    } catch (error) {
      console.error(error instanceof Error ? error.message : String(error));
      process.exitCode = 2;
    }
  });

program
  .command("report")
  .description("Re-render last scan in a different format")
  .option("-f, --format <fmt>", "terminal|json|html", "terminal")
  .option("-o, --output <path>", "Write to file")
  .action(async (opts) => {
    try {
      const env = await detectProject();
      const result = await readLastScan(env.root);
      if (!result) {
        throw new Error(
          "No previous scan result found. Run `aegis scan` first.",
        );
      }
      const output = await writeReport(result, opts.format, opts.output);
      if (opts.format === "terminal" || !opts.output) {
        console.log(output);
      }
    } catch (error) {
      console.error(error instanceof Error ? error.message : String(error));
      process.exitCode = 2;
    }
  });

program
  .command("sbom")
  .description("Export SBOM from the last scan")
  .option("--format <fmt>", "cyclonedx|spdx (default: cyclonedx)", "cyclonedx")
  .option(
    "-o, --output <path>",
    "Output path (default: sbom.json)",
    "sbom.json",
  )
  .action(async (opts) => {
    try {
      const env = await detectProject();
      const result = await readLastScan(env.root);
      if (!result) {
        throw new Error(
          "No previous scan result found. Run `aegis scan` first.",
        );
      }
      const content = await generateSBOM(
        env,
        result,
        opts.format === "spdx" ? "spdx" : "cyclonedx",
      );
      const { writeFile } = await import("./utils/fs.js");
      await writeFile(`${env.root}/${opts.output}`, content);
      console.log(`Wrote ${opts.format} SBOM to ${opts.output}`);
    } catch (error) {
      console.error(error instanceof Error ? error.message : String(error));
      process.exitCode = 2;
    }
  });

program.parseAsync().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 2;
});
