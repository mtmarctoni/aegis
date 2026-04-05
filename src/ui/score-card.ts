import boxen from "boxen";
import chalk from "chalk";
import {
  gradeColor,
  bold,
  dim,
  muted,
  severity as sev,
  icon,
} from "./theme.js";
import type { ScanResult } from "../types.js";

export function renderScoreCard(result: ScanResult): string {
  const { score, grade, summary, project } = result;
  const color = gradeColor(score);

  // Score line
  const scoreDisplay = `${bold(color(`${score}`))}${color("/100")}  ${color(bold(grade))}`;

  // Stats line
  const stats = [
    summary.errors > 0
      ? sev.error(`${summary.errors} error${summary.errors > 1 ? "s" : ""}`)
      : null,
    summary.warnings > 0
      ? sev.warn(
          `${summary.warnings} warning${summary.warnings > 1 ? "s" : ""}`,
        )
      : null,
    summary.infos > 0 ? sev.info(`${summary.infos} info`) : null,
    summary.passes > 0 ? sev.pass(`${summary.passes} passed`) : null,
  ]
    .filter(Boolean)
    .join(dim("  ·  "));

  // Fix line
  const fixLine =
    summary.fixable > 0
      ? `\n${muted(`  ${summary.fixable} fix${summary.fixable > 1 ? "es" : ""} available — run `)}${chalk.hex("#7F77DD")("aegis fix")}`
      : "";

  const content =
    `${dim(project.packageJson.name ?? "project")}  ${dim("·")}  ${dim(project.packageManager)}\n\n` +
    `${bold("score")}  ${scoreDisplay}\n` +
    `${stats}` +
    fixLine;

  const borderColor = score >= 90 ? "green" : score >= 60 ? "yellow" : "red";

  return boxen(content, {
    padding: { top: 1, bottom: 1, left: 2, right: 2 },
    margin: { top: 1, bottom: 0, left: 0, right: 0 },
    borderStyle: "round",
    borderColor,
  });
}
