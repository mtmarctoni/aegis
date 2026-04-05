import chalk from "chalk";
import figures from "figures";

// Brand
export const brand = {
  name: chalk.bold.hex("#7F77DD")("  aegis  "),
  tagline: chalk.dim("node.js security scanner"),
};

// Severity colors — used everywhere findings are displayed
export const severity = {
  error: (s: string) => chalk.hex("#E24B4A")(s),
  warn: (s: string) => chalk.hex("#EF9F27")(s),
  info: (s: string) => chalk.hex("#378ADD")(s),
  pass: (s: string) => chalk.hex("#1D9E75")(s),
};

// Severity icons
export const icon = {
  error: chalk.hex("#E24B4A")(figures.cross),
  warn: chalk.hex("#EF9F27")(figures.warning),
  info: chalk.hex("#378ADD")(figures.info),
  pass: chalk.hex("#1D9E75")(figures.tick),
  bullet: chalk.dim(figures.bullet),
  arrow: chalk.dim(figures.arrowRight),
  pointer: chalk.hex("#7F77DD")(figures.pointer),
};

// Grade colors
export const gradeColor = (score: number) =>
  score >= 90
    ? chalk.hex("#1D9E75")
    : score >= 75
      ? chalk.hex("#639922")
      : score >= 60
        ? chalk.hex("#EF9F27")
        : score >= 40
          ? chalk.hex("#D85A30")
          : chalk.hex("#E24B4A");

// Dim helper
export const dim = chalk.dim;
export const bold = chalk.bold;
export const muted = (s: string) => chalk.hex("#888780")(s);
