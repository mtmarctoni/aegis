import Table from "cli-table3";
import chalk from "chalk";
import wrapAnsi from "wrap-ansi";
import { severity as sev, icon, muted, dim, bold } from "./theme.js";
import type { Finding, Severity } from "../types.js";

// Calculate responsive column widths based on terminal width
function getColumnWidths(): {
  id: number;
  sev: number;
  title: number;
  location: number;
} {
  const termWidth = process.stdout.columns || 100;

  // Minimum viable widths
  const minId = 11;
  const minSev = 8;
  const minLocation = 28;
  const minTitle = 40;

  // If terminal is narrow, use minimums
  if (termWidth < 100) {
    return { id: minId, sev: minSev, title: minTitle, location: minLocation };
  }

  // Extra space beyond minimums
  const extra = termWidth - (minId + minSev + minTitle + minLocation + 10); // 10 for table borders/padding

  // Give extra space to title (70%) and location (30%)
  return {
    id: minId,
    sev: minSev,
    title: minTitle + Math.floor(extra * 0.7),
    location: minLocation + Math.floor(extra * 0.3),
  };
}

function sevIcon(s: Severity): string {
  return (
    { error: icon.error, warn: icon.warn, info: icon.info, pass: icon.pass }[
      s
    ] ?? ""
  );
}

function sevLabel(s: Severity): string {
  const labels: Record<Severity, (x: string) => string> = {
    error: sev.error,
    warn: sev.warn,
    info: sev.info,
    pass: sev.pass,
  };
  return (labels[s] ?? ((x: string) => x))(s);
}

export function renderFindingsTable(findings: Finding[]): string {
  if (findings.length === 0) return "";

  // Only show non-pass findings in the table (passes shown in summary or verbose)
  const visible = findings.filter((f) => f.severity !== "pass");
  if (visible.length === 0) return "";

  const widths = getColumnWidths();

  const table = new Table({
    head: [dim("id"), dim("sev"), dim("finding"), dim("location")],
    style: {
      head: [],
      border: ["dim"],
      compact: false,
    },
    colWidths: [widths.id, widths.sev, widths.title + 2, widths.location + 2],
    wordWrap: false, // We handle wrapping manually for ANSI safety
  });

  for (const f of visible) {
    const wrappedTitle = wrapAnsi(f.title, widths.title, { hard: true });
    const location = f.file ? (f.line ? `${f.file}:${f.line}` : f.file) : "";
    const wrappedLocation = wrapAnsi(location, widths.location, { hard: true });

    table.push([
      muted(f.id),
      `${sevIcon(f.severity)}  ${sevLabel(f.severity)}`,
      wrappedTitle,
      dim(wrappedLocation),
    ]);
  }

  return table.toString();
}

// Compact single-line format for verbose pass findings
export function renderPassLine(f: Finding): string {
  return `  ${icon.pass}  ${dim(f.id.padEnd(10))}  ${dim(f.title)}`;
}
