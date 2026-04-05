import * as p from "@clack/prompts";
import { icon, dim, severity } from "./theme.js";
import type { ModuleResult } from "../types.js";

export function createModuleSpinner() {
  const s = p.spinner();

  return {
    start(moduleName: string) {
      s.start(dim(`scanning ${moduleName}...`));
    },

    stop(result: ModuleResult) {
      const errors = result.findings.filter(
        (f) => f.severity === "error",
      ).length;
      const warnings = result.findings.filter(
        (f) => f.severity === "warn",
      ).length;

      if (result.skipped) {
        s.stop(
          dim(`${result.displayName}  ${dim("skipped — " + result.skipped)}`),
        );
        return;
      }
      if (result.error) {
        s.stop(
          `${icon.warn}  ${result.displayName}  ${severity.warn("module error")}`,
        );
        return;
      }
      if (errors > 0) {
        s.stop(
          `${icon.error}  ${result.displayName}  ${severity.error(`${errors} error${errors > 1 ? "s" : ""}`)}`,
        );
        return;
      }
      if (warnings > 0) {
        s.stop(
          `${icon.warn}  ${result.displayName}  ${severity.warn(`${warnings} warning${warnings > 1 ? "s" : ""}`)}`,
        );
        return;
      }
      s.stop(`${icon.pass}  ${result.displayName}  ${dim("clean")}`);
    },
  };
}
