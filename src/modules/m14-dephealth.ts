import path from "node:path";

import semver from "semver";

import type {
  AegisConfig,
  ModuleResult,
  NpmPackageInfo,
  PackageJson,
  ProjectEnv,
} from "../types.js";
import { beginModule, createFinding, finishModule } from "../utils/modules.js";
import { getOpenCriticalIssues, getRepoMetadata } from "../utils/github.js";
import { batchPackageInfo } from "../utils/registry.js";
import { exists, glob, readFile } from "../utils/fs.js";
import {
  getDirectDependencies,
  getTrustedPackages,
  listInstalledPackages,
  parseGitHubRepo,
} from "../utils/project.js";
import { createCommandFix, createJsonFileFix } from "../utils/fixes.js";

function previousPublishedVersion(
  info: NpmPackageInfo,
  version: string,
): string | undefined {
  const sorted = Object.keys(info.versions)
    .filter((candidate) => semver.valid(candidate))
    .sort(semver.compare);
  const index = sorted.indexOf(version);
  if (index <= 0) {
    return undefined;
  }
  return sorted[index - 1];
}

function dependencyTreeDepthFromLockfileText(text: string): number {
  return Math.max(
    0,
    ...text
      .split(/\r?\n/)
      .filter((line) => /node_modules\//.test(line))
      .map((line) => (line.match(/node_modules\//g) ?? []).length),
  );
}

export async function runDephealth(
  env: ProjectEnv,
  config: AegisConfig,
): Promise<ModuleResult> {
  const startTime = beginModule();
  const findings: ModuleResult["findings"] = [];
  const directDependencies = getDirectDependencies(env);
  const directNames = [
    ...new Set(directDependencies.map((dependency) => dependency.name)),
  ];
  const packageInfoByName = await batchPackageInfo(
    env.root,
    config.registry ?? "https://registry.npmjs.org",
    directNames,
    config.cacheDir,
  );
  const installedPackages = await listInstalledPackages(env);
  const abandonedAfterDays = Number(
    config.modules?.dephealth?.options?.abandonedAfterDays ?? 730,
  );
  const sizeAnomalyMultiplier = Number(
    config.modules?.dephealth?.options?.sizeAnomalyMultiplier ?? 5,
  );
  const token = process.env.GITHUB_TOKEN;

  // Get trusted packages that are exempt from abandonment warnings
  const trustedPackages = getTrustedPackages(env);

  // Also add packages from aegis config supplychain options (shared trusted list)
  const configTrustedPackages = config.modules?.supplychain?.options
    ?.trustedPackages as string[] | undefined;
  if (configTrustedPackages && Array.isArray(configTrustedPackages)) {
    for (const pkg of configTrustedPackages) {
      trustedPackages.add(pkg);
    }
  }

  for (const dependency of directDependencies) {
    const packageInfo = packageInfoByName[dependency.name];
    if (!packageInfo) {
      continue;
    }
    const installedVersion =
      installedPackages.find(
        (pkg) => pkg.name === dependency.name && pkg.direct,
      )?.version ?? packageInfo["dist-tags"].latest;
    if (!installedVersion) {
      continue;
    }
    const latestPublished = Object.values(packageInfo.time)
      .filter((value) => !Number.isNaN(new Date(value).getTime()))
      .sort()
      .at(-1);
    if (latestPublished) {
      const ageDays =
        (Date.now() - new Date(latestPublished).getTime()) /
        (24 * 60 * 60 * 1000);
      if (
        ageDays > abandonedAfterDays &&
        !trustedPackages.has(dependency.name)
      ) {
        const repo = parseGitHubRepo(packageInfo.repository);
        const archived = repo
          ? (
              await getRepoMetadata(
                env.root,
                repo.owner,
                repo.repo,
                token,
                config.cacheDir,
              )
            )?.archived
          : undefined;
        findings.push(
          createFinding(config, "dephealth", {
            id: "DH-001",
            severity: "warn",
            title: `${dependency.name} appears abandoned`,
            description: `${dependency.name} has not published a new version in ${Math.floor(ageDays)} day(s)${archived ? " and its repository is archived" : ""}. Review whether this dependency is still maintained.`,
            file: "package.json",
          }),
        );
      }
    }

    const currentVersionInfo = packageInfo.versions[installedVersion];
    const previousVersion = previousPublishedVersion(
      packageInfo,
      installedVersion,
    );
    const previousInfo = previousVersion
      ? packageInfo.versions[previousVersion]
      : undefined;
    const currentSize = currentVersionInfo?.dist?.unpackedSize;
    const previousSize = previousInfo?.dist?.unpackedSize;
    if (
      currentSize &&
      previousSize &&
      currentSize / previousSize > sizeAnomalyMultiplier
    ) {
      findings.push(
        createFinding(config, "dephealth", {
          id: "DH-002",
          severity: "error",
          title: `${dependency.name} has a package size anomaly`,
          description: `${dependency.name}@${installedVersion} is ${(currentSize / previousSize).toFixed(1)}x larger than ${previousVersion}. Sudden size jumps can indicate malicious payloads or accidental bundle bloat.`,
          file: "package.json",
        }),
      );
    }

    const repo = parseGitHubRepo(
      currentVersionInfo?.repository ?? packageInfo.repository,
    );
    if (repo) {
      const criticalIssues = await getOpenCriticalIssues(
        env.root,
        repo.owner,
        repo.repo,
        token,
        config.cacheDir,
      ).catch(() => undefined);
      if (typeof criticalIssues === "number" && criticalIssues > 0) {
        findings.push(
          createFinding(config, "dephealth", {
            id: "DH-006",
            severity: "info",
            title: `${dependency.name} has open critical GitHub issues`,
            description: `${dependency.name}'s upstream repository currently has ${criticalIssues} open issue(s) labelled critical. Review whether they impact your usage.`,
            file: "package.json",
          }),
        );
      }
    }
  }

  const versionGroups = new Map<string, Set<string>>();
  for (const pkg of installedPackages) {
    const group = versionGroups.get(pkg.name) ?? new Set<string>();
    group.add(pkg.version);
    versionGroups.set(pkg.name, group);
  }

  // Collect duplicate packages that are direct dependencies (can be upgraded)
  const upgradableDuplicates: Array<{
    name: string;
    versions: string[];
    maxVersion: string;
  }> = [];
  const otherDuplicates: Array<{ name: string; versions: string[] }> = [];

  for (const [packageName, versions] of versionGroups) {
    if (versions.size > 1) {
      const isDirectDep =
        env.packageJson.dependencies?.[packageName] ||
        env.packageJson.devDependencies?.[packageName];

      const sortedVersions = [...versions].sort(semver.compare);
      const maxVersion = sortedVersions[sortedVersions.length - 1]!;

      // Check if duplicates are from different major versions (incompatible)
      const majorVersions = new Set(
        sortedVersions
          .map((v) => {
            const parts = v.split(".");
            const firstPart = parts[0];
            return firstPart ? parseInt(firstPart, 10) : NaN;
          })
          .filter((m): m is number => !isNaN(m)),
      );
      const hasIncompatibleMajors = majorVersions.size > 1;

      if (hasIncompatibleMajors) {
        // Different major versions can't be consolidated - skip warning
        continue;
      }

      if (isDirectDep) {
        upgradableDuplicates.push({
          name: packageName,
          versions: sortedVersions,
          maxVersion,
        });
      } else {
        otherDuplicates.push({
          name: packageName,
          versions: sortedVersions,
        });
      }
    }
  }

  // Create findings for upgradable duplicates with auto-fix
  for (const duplicate of upgradableDuplicates) {
    const depType = env.packageJson.dependencies?.[duplicate.name]
      ? "dependencies"
      : "devDependencies";

    findings.push(
      createFinding(config, "dephealth", {
        id: "DH-003",
        severity: "warn",
        title: `${duplicate.name} is installed at multiple versions`,
        description: `${duplicate.name} appears at ${duplicate.versions.length} different versions (${duplicate.versions.join(", ")}). Multiple versions expand the attack surface and complicate patching.`,
        file: "package.json",
        fix: createJsonFileFix({
          root: env.root,
          file: "package.json",
          safe: false,
          summary: `Upgrade ${duplicate.name} to ${duplicate.maxVersion} to resolve version conflict`,
          transform: (content: PackageJson) => {
            const updated = { ...content };
            if (updated[depType] && typeof updated[depType] === "object") {
              const deps = updated[depType] as Record<string, string>;
              if (deps[duplicate.name]) {
                // Update to exact version to match what's installed (no caret to prevent automatic upgrades)
                deps[duplicate.name] = duplicate.maxVersion;
              }
            }
            return updated;
          },
        }),
      }),
    );
  }

  // Create single finding for other duplicates (transitive dependencies)
  // These CANNOT be fixed with dedupe - they are incompatible version requirements
  if (otherDuplicates.length > 0) {
    const duplicateList = otherDuplicates
      .map((d) => `${d.name} (${d.versions.join(", ")})`)
      .join(", ");

    findings.push(
      createFinding(config, "dephealth", {
        id: "DH-003",
        severity: "warn",
        title: `${otherDuplicates.length} transitive package(s) installed at multiple versions`,
        description: `The following packages appear at multiple versions due to incompatible dependency requirements: ${duplicateList}. These are transitive dependencies with conflicting version ranges that cannot be deduplicated. This is a low-risk informational warning.`,
      }),
    );
  }

  if (env.lockfilePath && (await exists(env.lockfilePath))) {
    const lockfileText = await readFile(env.lockfilePath);
    const depth = dependencyTreeDepthFromLockfileText(lockfileText);
    if (depth > 8) {
      findings.push(
        createFinding(config, "dephealth", {
          id: "DH-004",
          severity: "warn",
          title: "Dependency tree is unusually deep",
          description: `The dependency tree reaches approximately ${depth} levels deep. Deep trees are harder to audit and patch reliably.`,
          ...(env.lockfile ? { file: env.lockfile } : {}),
        }),
      );
    }
  }

  const patchPackageInstalled = Boolean(
    env.packageJson.devDependencies?.["patch-package"],
  );
  const patchesDir = path.resolve(env.root, "patches");
  if (patchPackageInstalled && (await exists(patchesDir))) {
    const patchFiles = await glob(["patches/*.patch"], { cwd: env.root }).catch(
      () => [],
    );
    const suspiciousPatch =
      /\+.*(?:eval\(|exec\(|spawn\(|https?\.get\(|fetch\(|axios\(|got\(|fs\.(?:writeFile|appendFile))/;
    for (const patchFile of patchFiles) {
      const content = await readFile(path.resolve(env.root, patchFile));
      if (suspiciousPatch.test(content)) {
        findings.push(
          createFinding(config, "dephealth", {
            id: "DH-005",
            severity: "error",
            title: `Patch file ${patchFile} introduces risky behavior`,
            description:
              "The patch adds code that executes commands, performs network requests, or writes files. Audit the patch before trusting it in production.",
            file: patchFile,
          }),
        );
      }
    }
  }

  return finishModule({ id: "dephealth", startTime, findings });
}
