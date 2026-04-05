import path from "node:path";

import type { AegisConfig, ModuleResult, ProjectEnv } from "../types.js";
import { DEFAULT_LICENSE_REPORT_PATH } from "../constants.js";
import { beginModule, createFinding, finishModule } from "../utils/modules.js";
import { listInstalledPackages } from "../utils/project.js";
import { writeFile, exists } from "../utils/fs.js";

function normalizeLicenses(value: string | undefined): string[] {
  if (!value) {
    return [];
  }
  return value
    .split(/\s+(?:OR|AND)\s+|\//)
    .map((part) => part.replace(/[()]/g, "").trim())
    .filter(Boolean);
}

async function packageHasLicenseFile(packagePath: string): Promise<boolean> {
  const licenseFiles = [
    "LICENSE",
    "LICENSE.md",
    "LICENSE.txt",
    "LICENSE-MIT",
    "LICENSE-APACHE",
    "LICENCE",
    "LICENCE.md",
    "COPYING",
  ];
  for (const file of licenseFiles) {
    if (await exists(path.join(packagePath, file))) {
      return true;
    }
  }
  return false;
}

export async function runLicense(
  env: ProjectEnv,
  config: AegisConfig,
): Promise<ModuleResult> {
  const startTime = beginModule();
  const findings = [];
  const packages = await listInstalledPackages(env);
  const blocklist = new Set(
    (Array.isArray(config.modules?.license?.options?.blocklist)
      ? config.modules?.license?.options?.blocklist
      : ["GPL-2.0", "GPL-3.0", "AGPL-3.0", "LGPL-2.0", "LGPL-2.1", "LGPL-3.0"]
    ).filter((value): value is string => typeof value === "string"),
  );
  const allowlist = new Set(
    (Array.isArray(config.modules?.license?.options?.allowlist)
      ? config.modules?.license?.options?.allowlist
      : ["MIT", "Apache-2.0", "ISC", "BSD-2-Clause", "BSD-3-Clause"]
    ).filter((value): value is string => typeof value === "string"),
  );

  const report = packages.map((pkg) => ({
    name: pkg.name,
    version: pkg.version,
    license: pkg.license ?? null,
    homepage: pkg.homepage ?? null,
  }));
  await writeFile(
    path.resolve(env.root, DEFAULT_LICENSE_REPORT_PATH),
    `${JSON.stringify(report, null, 2)}\n`,
  );

  for (const pkg of packages) {
    const licenses = normalizeLicenses(pkg.license);

    if (licenses.some((license) => blocklist.has(license))) {
      findings.push(
        createFinding(config, "license", {
          id: "LC-001",
          severity: "error",
          title: `${pkg.name}@${pkg.version} uses a blocklisted license`,
          description: `${pkg.name}@${pkg.version} declares ${pkg.license}. Replace or explicitly approve this dependency before shipping.`,
        }),
      );
    }

    if (pkg.direct && licenses.length === 0) {
      // Check if package has a LICENSE file before flagging
      const packagePath = path.resolve(env.root, "node_modules", pkg.name);
      const hasLicenseFile = await packageHasLicenseFile(packagePath);

      if (!hasLicenseFile) {
        findings.push(
          createFinding(config, "license", {
            id: "LC-002",
            severity: "info",
            title: `${pkg.name}@${pkg.version} has no license information`,
            description:
              "Direct dependencies without a license field or LICENSE file are legally ambiguous and should be reviewed before use.",
          }),
        );
      }
    }

    if (
      pkg.direct &&
      licenses.length > 0 &&
      !licenses.some((license) => allowlist.has(license)) &&
      !licenses.some((license) => blocklist.has(license))
    ) {
      findings.push(
        createFinding(config, "license", {
          id: "LC-003",
          severity: "info",
          title: `${pkg.name}@${pkg.version} uses a non-allowlisted license`,
          description: `${pkg.license} is not on the configured allowlist. Review whether it is acceptable for your project.`,
        }),
      );
    }
  }

  findings.push(
    createFinding(config, "license", {
      id: "LC-004",
      severity: "info",
      title: "Generated license inventory",
      description: `A machine-readable license inventory was written to ${DEFAULT_LICENSE_REPORT_PATH}.`,
      file: DEFAULT_LICENSE_REPORT_PATH,
    }),
  );

  return finishModule({ id: "license", startTime, findings });
}
