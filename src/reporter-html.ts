import { resolvePackagePath } from "./utils/runtime.js";
import { readFile } from "./utils/fs.js";
import type { ScanResult } from "./types.js";

export async function generateHTMLReport(
  scanResult: ScanResult,
): Promise<string> {
  const templatePath = resolvePackagePath("templates/report.html");
  const template = await readFile(templatePath);
  return template.replace("__AEGIS_REPORT_DATA__", JSON.stringify(scanResult));
}
