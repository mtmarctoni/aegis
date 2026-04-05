import semver from "semver";

import type {
  AegisConfig,
  ModuleResult,
  NpmPackageInfo,
  ProjectEnv,
} from "../types.js";
import { beginModule, createFinding, finishModule } from "../utils/modules.js";
import { TYPOSQUATTING_TARGETS } from "../utils/patterns.js";
import { batchPackageInfo, batchWeeklyDownloads } from "../utils/registry.js";
import {
  getDirectDependencies,
  packageHasInstallScript,
  getTrustedPackages,
} from "../utils/project.js";
import { exists, readFile } from "../utils/fs.js";

function levenshtein(left: string, right: string): number {
  const rows = left.length + 1;
  const cols = right.length + 1;
  const matrix = Array.from({ length: rows }, () =>
    new Array<number>(cols).fill(0),
  );

  for (let row = 0; row < rows; row += 1) {
    matrix[row]![0] = row;
  }
  for (let col = 0; col < cols; col += 1) {
    matrix[0]![col] = col;
  }

  for (let row = 1; row < rows; row += 1) {
    for (let col = 1; col < cols; col += 1) {
      const cost = left[row - 1] === right[col - 1] ? 0 : 1;
      matrix[row]![col] = Math.min(
        matrix[row - 1]![col]! + 1,
        matrix[row]![col - 1]! + 1,
        matrix[row - 1]![col - 1]! + cost,
      );
    }
  }

  return matrix[left.length]![right.length]!;
}

function getInstalledVersionInfo(
  packageInfo: NpmPackageInfo | undefined,
  spec: string,
): string | undefined {
  if (!packageInfo) {
    return undefined;
  }
  if (Object.hasOwn(packageInfo.versions, spec)) {
    return spec;
  }

  const available = Object.keys(packageInfo.versions).filter((version) =>
    semver.valid(version),
  );
  const matched = semver.maxSatisfying(available, spec);
  return matched ?? packageInfo["dist-tags"].latest;
}

export async function runSupplychain(
  env: ProjectEnv,
  config: AegisConfig,
): Promise<ModuleResult> {
  const startTime = beginModule();
  const findings: ModuleResult["findings"] = [];
  const directDependencies = getDirectDependencies(env);
  const uniquePackages = [
    ...new Set(directDependencies.map((dependency) => dependency.name)),
  ];

  if (uniquePackages.length === 0) {
    return finishModule({ id: "supplychain", startTime, findings });
  }

  const registry = config.registry ?? "https://registry.npmjs.org";
  const packageInfoByName = await batchPackageInfo(
    env.root,
    registry,
    uniquePackages,
    config.cacheDir,
  );
  const downloadsByName = await batchWeeklyDownloads(
    env.root,
    uniquePackages,
    config.cacheDir,
  );
  const minWeeklyDownloads = Number(
    config.modules?.supplychain?.options?.minWeeklyDownloads ?? 500,
  );
  const maxPackageAgeDays = Number(
    config.modules?.supplychain?.options?.maxPackageAgeDays ?? 7,
  );
  const projectScope =
    typeof env.packageJson.name === "string" &&
    env.packageJson.name.startsWith("@")
      ? env.packageJson.name.split("/")[0]
      : undefined;

  // Get trusted packages that can run install scripts
  const trustedPackages = getTrustedPackages(env);

  // Also add packages from aegis config
  const configTrustedPackages = config.modules?.supplychain?.options
    ?.trustedPackages as string[] | undefined;
  if (configTrustedPackages && Array.isArray(configTrustedPackages)) {
    for (const pkg of configTrustedPackages) {
      trustedPackages.add(pkg);
    }
  }

  // Check if ignore-scripts is enabled in .npmrc - if so, skip install-script warnings
  let ignoreScriptsEnabled = false;
  try {
    const npmrcPath = await import("path").then((path) =>
      path.resolve(env.root, ".npmrc"),
    );
    const npmrcContent = (await exists(npmrcPath))
      ? await readFile(npmrcPath)
      : "";
    ignoreScriptsEnabled = npmrcContent
      .split("\n")
      .some((line) => line.trim().startsWith("ignore-scripts"));
  } catch {
    // ignore errors
  }

  for (const dependency of directDependencies) {
    const packageInfo = packageInfoByName[dependency.name];
    const weeklyDownloads = downloadsByName[dependency.name];
    const installedVersion = getInstalledVersionInfo(
      packageInfo,
      dependency.version,
    );
    const versionInfo =
      installedVersion && packageInfo
        ? packageInfo.versions[installedVersion]
        : undefined;

    if (!packageInfo) {
      continue;
    }

    const nearMatch = TYPOSQUATTING_TARGETS.find((target) => {
      if (target === dependency.name) {
        return false;
      }
      const distance = levenshtein(target, dependency.name);
      return distance > 0 && distance <= 2;
    });
    if (nearMatch && (weeklyDownloads ?? 0) < 1000) {
      findings.push(
        createFinding(config, "supplychain", {
          id: "SC-001",
          severity: "error",
          title: `Potential typosquatting risk in ${dependency.name}`,
          description: `${dependency.name} is very similar to ${nearMatch} and has low weekly downloads. Verify the package name and publisher before trusting it.`,
          file: "package.json",
        }),
      );
    }

    if (
      dependency.name.startsWith("@") &&
      packageInfo &&
      (config.privateRegistry === true ||
        (projectScope && dependency.name.startsWith(`${projectScope}/`)))
    ) {
      findings.push(
        createFinding(config, "supplychain", {
          id: "SC-002",
          severity: "error",
          title: `Potential dependency confusion risk in ${dependency.name}`,
          description: `${dependency.name} exists on the public npm registry. If this package is meant to come from a private registry, validate registry scoping and publish protections.`,
          file: "package.json",
        }),
      );
    }

    if (
      typeof weeklyDownloads === "number" &&
      weeklyDownloads < minWeeklyDownloads
    ) {
      findings.push(
        createFinding(config, "supplychain", {
          id: "SC-003",
          severity: "warn",
          title: `${dependency.name} has low weekly download volume`,
          description: `${dependency.name} has ${weeklyDownloads} weekly downloads, which is below the configured threshold of ${minWeeklyDownloads}. Low-download packages deserve extra scrutiny.`,
          file: "package.json",
        }),
      );
    }

    const publishedDate = installedVersion
      ? packageInfo.time[installedVersion]
      : undefined;
    if (publishedDate) {
      const ageDays =
        (Date.now() - new Date(publishedDate).getTime()) /
        (24 * 60 * 60 * 1000);
      if (ageDays < maxPackageAgeDays) {
        findings.push(
          createFinding(config, "supplychain", {
            id: "SC-004",
            severity: "warn",
            title: `${dependency.name} was published recently`,
            description: `${dependency.name}@${installedVersion} was published ${Math.max(0, Math.floor(ageDays))} day(s) ago. Newly published packages should bake for a few days before adoption.`,
            file: "package.json",
          }),
        );
      }
    }

    const latestVersion = packageInfo["dist-tags"].latest;
    const latestInfo = latestVersion
      ? packageInfo.versions[latestVersion]
      : undefined;
    const installedMaintainers = versionInfo?.maintainers
      ?.map((maintainer) => maintainer.email ?? maintainer.name)
      .sort()
      .join(",");
    const latestMaintainers = latestInfo?.maintainers
      ?.map((maintainer) => maintainer.email ?? maintainer.name)
      .sort()
      .join(",");
    if (
      installedMaintainers &&
      latestMaintainers &&
      installedMaintainers !== latestMaintainers &&
      !trustedPackages.has(dependency.name)
    ) {
      findings.push(
        createFinding(config, "supplychain", {
          id: "SC-005",
          severity: "warn",
          title: `${dependency.name} appears to have changed maintainers`,
          description: `The installed version and latest version of ${dependency.name} list different maintainers. Review the package changelog and publication history before upgrading.`,
          file: "package.json",
        }),
      );
    }

    if (
      packageHasInstallScript(versionInfo) &&
      !trustedPackages.has(dependency.name) &&
      !ignoreScriptsEnabled
    ) {
      findings.push(
        createFinding(config, "supplychain", {
          id: "SC-006",
          severity: "error",
          title: `${dependency.name} runs install-time scripts`,
          description: `${dependency.name}@${installedVersion ?? dependency.version} declares preinstall/install/postinstall hooks. Direct dependencies with install hooks should be audited carefully. Set ignore-scripts=true in .npmrc, add to pnpm.onlyBuiltDependencies, or use supplychain.trustedPackages in aegis.config.js to allow.`,
          file: "package.json",
        }),
      );
    }

    if (
      typeof weeklyDownloads === "number" &&
      weeklyDownloads > 1_000_000 &&
      weeklyDownloads < 10_000_000 &&
      (packageInfo.maintainers?.length ?? 0) === 1 &&
      !trustedPackages.has(dependency.name)
    ) {
      findings.push(
        createFinding(config, "supplychain", {
          id: "SC-007",
          severity: "info",
          title: `${dependency.name} has a single-maintainer concentration risk`,
          description: `${dependency.name} has more than one million weekly downloads but only one listed maintainer. Review whether this dependency creates a critical supply-chain concentration risk.`,
          file: "package.json",
        }),
      );
    }
  }

  return finishModule({ id: "supplychain", startTime, findings });
}
