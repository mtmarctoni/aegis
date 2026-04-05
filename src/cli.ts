import { Command } from "commander";
import * as p from "@clack/prompts";

import { loadConfig } from "./config.js";
import { detectProject } from "./detector.js";
import { fix } from "./fixer.js";
import { generateSBOM } from "./modules/m09-sbom.js";
import { createLiveReporter, reportTerminal, reportJSON } from "./reporter.js";
import { brand } from "./ui/index.js";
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
  .option(
    "--exit-code-mode <mode>",
    "Exit code mode: simple|detailed (default: simple)",
    "simple",
  )
  .option("--verbose", "Show descriptions for all findings including passes")
  .option("--no-color", "Disable color output")
  .action(async (opts) => {
    try {
      const env = await detectProject();
      const config = await loadConfig(env.root);

      // Wire up the live reporter for spinner-per-module output
      const liveReporter = createLiveReporter();

      const result = await scan({
        config,
        env,
        modules: opts.modules,
        verbose: opts.verbose,
        onModuleStart: liveReporter.onModuleStart,
        onModuleComplete: liveReporter.onModuleComplete,
      });
      await writeLastScan(env.root, result);

      // Render final report
      if (opts.format === "json") {
        const jsonOutput = reportJSON(result);
        if (opts.output) {
          const { writeFile } = await import("./utils/fs.js");
          await writeFile(opts.output, jsonOutput);
        } else {
          process.stdout.write(jsonOutput + "\n");
        }
      } else if (opts.format === "html") {
        // Import HTML generation dynamically
        const { generateHTMLReport } = await import("./reporter-html.js");
        const htmlOutput = await generateHTMLReport(result);
        if (opts.output) {
          const { writeFile } = await import("./utils/fs.js");
          await writeFile(opts.output, htmlOutput);
        } else {
          process.stdout.write(htmlOutput);
        }
      } else {
        // Terminal output with TUI
        await reportTerminal(result, { verbose: opts.verbose });
        // Optionally also write JSON to file if --output specified with terminal format
        if (opts.output) {
          const { writeFile } = await import("./utils/fs.js");
          await writeFile(opts.output, reportJSON(result));
        }
      }

      const failOnSeverity = normalizeSeverity(opts.failOn);
      const hasErrors = shouldFailOn(result, failOnSeverity);

      // Calculate exit code based on mode
      let exitCode: number;
      if (opts.exitCodeMode === "detailed") {
        // Detailed mode: exit code = weighted sum of findings at/above fail-on severity
        // Exit code 0 = clean (nothing at/above fail-on severity)
        // Weighted: errors=1, warnings=10, infos=100 per finding
        if (!hasErrors) {
          exitCode = 0;
        } else {
          // Count findings that meet the fail-on threshold
          const failOnRank = SEVERITY_EXIT_RANK[failOnSeverity];
          const relevantFindings = result.findings.filter(
            (f) =>
              SEVERITY_EXIT_RANK[f.severity] >= failOnRank &&
              f.severity !== "pass",
          );

          const errorCount = relevantFindings.filter(
            (f) => f.severity === "error",
          ).length;
          const warnCount = relevantFindings.filter(
            (f) => f.severity === "warn",
          ).length;
          const infoCount = relevantFindings.filter(
            (f) => f.severity === "info",
          ).length;

          exitCode = Math.min(
            errorCount * 1 + warnCount * 10 + infoCount * 100,
            99,
          );
        }
      } else {
        // Simple mode: 0 = clean, 1 = findings at fail-on severity
        exitCode = hasErrors ? 1 : 0;
      }

      if (exitCode > 0) {
        process.exit(exitCode);
      }
    } catch (error) {
      // Exit code 100 reserved for exceptions in both modes
      console.error(error instanceof Error ? error.message : String(error));
      process.exit(100);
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
      process.exitCode = 100;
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
      process.exitCode = 100;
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

      if (opts.format === "json") {
        const jsonOutput = reportJSON(result);
        if (opts.output) {
          const { writeFile } = await import("./utils/fs.js");
          await writeFile(opts.output, jsonOutput);
        } else {
          process.stdout.write(jsonOutput + "\n");
        }
      } else if (opts.format === "html") {
        const { generateHTMLReport } = await import("./reporter-html.js");
        const htmlOutput = await generateHTMLReport(result);
        if (opts.output) {
          const { writeFile } = await import("./utils/fs.js");
          await writeFile(opts.output, htmlOutput);
        } else {
          process.stdout.write(htmlOutput);
        }
      } else {
        await reportTerminal(result, { verbose: false });
      }
    } catch (error) {
      console.error(error instanceof Error ? error.message : String(error));
      process.exitCode = 100;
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
      process.exitCode = 100;
    }
  });

program.parseAsync().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 100;
});
