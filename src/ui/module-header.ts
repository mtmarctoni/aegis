import chalk from "chalk";
import { dim, bold, icon } from "./theme.js";
import type { ModuleResult } from "../types.js";

export function renderModuleHeader(result: ModuleResult): string {
  if (
    result.skipped ||
    result.findings.filter((f) => f.severity !== "pass").length === 0
  ) {
    return "";
  }
  const errors = result.findings.filter((f) => f.severity === "error").length;
  const warnings = result.findings.filter((f) => f.severity === "warn").length;
  const badge =
    errors > 0
      ? chalk
          .bgHex("#E24B4A")
          .white(` ${errors} error${errors > 1 ? "s" : ""} `)
      : warnings > 0
        ? chalk
            .bgHex("#EF9F27")
            .black(` ${warnings} warning${warnings > 1 ? "s" : ""} `)
        : "";

  const line = dim("─".repeat(52));
  return `\n${dim("──")} ${bold(result.displayName)}  ${badge}  ${line}\n`;
}
