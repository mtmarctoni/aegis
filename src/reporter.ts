import path from "node:path";

import chalkModule, { Chalk } from "chalk";

import { AEGIS_VERSION } from "./constants.js";
import type { Finding, ScanResult, Severity } from "./types.js";
import { readFile, writeFile } from "./utils/fs.js";
import { resolvePackagePath } from "./utils/runtime.js";

type ReportFormat = "terminal" | "json" | "html";

function severityLabel(severity: Severity): string {
  return severity === "warn" ? "warning" : severity;
}

function createChalk(noColor?: boolean) {
  return noColor ? new Chalk({ level: 0 }) : chalkModule;
}

type ChalkRenderer = ReturnType<typeof createChalk>;

function colorize(
  chalk: ChalkRenderer,
  severity: Severity,
  value: string,
): string {
  switch (severity) {
    case "error":
      return chalk.red(value);
    case "warn":
      return chalk.yellow(value);
    case "info":
      return chalk.cyan(value);
    case "pass":
      return chalk.green(value);
  }
}

function findingIcon(severity: Severity): string {
  switch (severity) {
    case "error":
      return "✖";
    case "warn":
      return "⚠";
    case "info":
      return "ℹ";
    case "pass":
      return "✔";
  }
}

function renderFinding(
  chalk: ChalkRenderer,
  finding: Finding,
  verbose = false,
): string[] {
  const lines = [
    `  ${colorize(chalk, finding.severity, findingIcon(finding.severity))} [${finding.id}] ${finding.title} ${chalk.dim(severityLabel(finding.severity))}`,
  ];

  if (finding.file) {
    lines.push(`    ${finding.file}${finding.line ? `:${finding.line}` : ""}`);
  }

  if (verbose || finding.severity !== "pass") {
    lines.push(`    ${finding.description}`);
  }

  if (finding.fix) {
    lines.push(
      `    Fix available: ${finding.fix.safe ? "aegis fix --safe-only" : "aegis fix"}`,
    );
  }

  return lines;
}

export function renderTerminalReport(
  result: ScanResult,
  options: { verbose?: boolean; noColor?: boolean } = {},
): string {
  const chalk = createChalk(options.noColor);
  const header = `${chalk.bold(`Aegis v${AEGIS_VERSION}`)}  ·  ${result.project.packageJson.name ?? result.project.root}  ·  ${result.project.packageManager}  ·  ${new Date(result.timestamp).toLocaleString()}`;
  const lines = [header, ""];

  for (const moduleResult of result.modules) {
    lines.push(chalk.bold(`── ${moduleResult.displayName} ──`));
    if (moduleResult.skipped) {
      lines.push(`  ${chalk.dim(moduleResult.skipped)}`);
    }
    if (moduleResult.findings.length === 0) {
      lines.push(`  ${chalk.green("✔")} No findings`);
    } else {
      for (const finding of moduleResult.findings) {
        lines.push(...renderFinding(chalk, finding, options.verbose));
      }
    }
    lines.push("");
  }

  lines.push(chalk.bold("── Summary ──"));
  lines.push(
    `  ${chalk.bold("Score:")} ${result.score}/100  ${chalk.bold("Grade:")} ${result.grade}`,
  );
  lines.push(
    `  ${result.summary.errors} ${result.summary.errors > 0 ? chalk.red("errors") : "errors"} · ${result.summary.warnings} ${result.summary.warnings > 0 ? chalk.yellow("warnings") : "warnings"} · ${result.summary.infos} ${chalk.cyan("info")} · ${result.summary.passes} ${chalk.green("passes")}`,
  );
  lines.push(
    `  ${result.summary.fixable} safe fixes · ${result.summary.fixableUnsafe} unsafe fixes`,
  );
  lines.push(
    `  ${chalk.dim("Scanned in " + (result.durationMs < 1000 ? `${result.durationMs}ms` : `${(result.durationMs / 1000).toFixed(1)}s`))}`,
  );

  return lines.join("\n");
}

export async function generateJSONReport(
  scanResult: ScanResult,
): Promise<string> {
  return `${JSON.stringify(scanResult, null, 2)}\n`;
}

export async function generateHTMLReport(
  scanResult: ScanResult,
): Promise<string> {
  const templatePath = resolvePackagePath("templates/report.html");
  const template = await readFile(templatePath);
  return template.replace("__AEGIS_REPORT_DATA__", JSON.stringify(scanResult));
}

export async function writeReport(
  scanResult: ScanResult,
  format: ReportFormat,
  outputPath?: string,
  options: { verbose?: boolean; noColor?: boolean } = {},
): Promise<string> {
  const content =
    format === "json"
      ? await generateJSONReport(scanResult)
      : format === "html"
        ? await generateHTMLReport(scanResult)
        : renderTerminalReport(scanResult, options);

  if (outputPath) {
    await writeFile(path.resolve(scanResult.project.root, outputPath), content);
  }

  return content;
}
