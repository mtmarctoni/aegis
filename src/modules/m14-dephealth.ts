import path from 'node:path'

import semver from 'semver'

import type { AegisConfig, ModuleResult, NpmPackageInfo, ProjectEnv } from '../types.js'
import { beginModule, createFinding, finishModule } from '../utils/modules.js'
import { getOpenCriticalIssues, getRepoMetadata } from '../utils/github.js'
import { batchPackageInfo } from '../utils/registry.js'
import { exists, glob, readFile } from '../utils/fs.js'
import { getDirectDependencies, listInstalledPackages, parseGitHubRepo } from '../utils/project.js'

function previousPublishedVersion(info: NpmPackageInfo, version: string): string | undefined {
  const sorted = Object.keys(info.versions)
    .filter((candidate) => semver.valid(candidate))
    .sort(semver.compare)
  const index = sorted.indexOf(version)
  if (index <= 0) {
    return undefined
  }
  return sorted[index - 1]
}

function dependencyTreeDepthFromLockfileText(text: string): number {
  return Math.max(
    0,
    ...text
      .split(/\r?\n/)
      .filter((line) => /node_modules\//.test(line))
      .map((line) => (line.match(/node_modules\//g) ?? []).length),
  )
}

export async function runDephealth(env: ProjectEnv, config: AegisConfig): Promise<ModuleResult> {
  const startTime = beginModule()
  const findings: ModuleResult['findings'] = []
  const directDependencies = getDirectDependencies(env)
  const directNames = [...new Set(directDependencies.map((dependency) => dependency.name))]
  const packageInfoByName = await batchPackageInfo(env.root, config.registry ?? 'https://registry.npmjs.org', directNames, config.cacheDir)
  const installedPackages = await listInstalledPackages(env)
  const abandonedAfterDays = Number(config.modules?.dephealth?.options?.abandonedAfterDays ?? 730)
  const sizeAnomalyMultiplier = Number(config.modules?.dephealth?.options?.sizeAnomalyMultiplier ?? 5)
  const token = process.env.GITHUB_TOKEN

  for (const dependency of directDependencies) {
    const packageInfo = packageInfoByName[dependency.name]
    if (!packageInfo) {
      continue
    }
    const installedVersion = installedPackages.find((pkg) => pkg.name === dependency.name && pkg.direct)?.version ?? packageInfo['dist-tags'].latest
    if (!installedVersion) {
      continue
    }
    const latestPublished = Object.values(packageInfo.time)
      .filter((value) => !Number.isNaN(new Date(value).getTime()))
      .sort()
      .at(-1)
    if (latestPublished) {
      const ageDays = (Date.now() - new Date(latestPublished).getTime()) / (24 * 60 * 60 * 1000)
      if (ageDays > abandonedAfterDays) {
        const repo = parseGitHubRepo(packageInfo.repository)
        const archived = repo ? (await getRepoMetadata(env.root, repo.owner, repo.repo, token, config.cacheDir))?.archived : undefined
        findings.push(
          createFinding(config, 'dephealth', {
            id: 'DH-001',
            severity: 'warn',
            title: `${dependency.name} appears abandoned`,
            description: `${dependency.name} has not published a new version in ${Math.floor(ageDays)} day(s)${archived ? ' and its repository is archived' : ''}. Review whether this dependency is still maintained.`,
            file: 'package.json',
          }),
        )
      }
    }

    const currentVersionInfo = packageInfo.versions[installedVersion]
    const previousVersion = previousPublishedVersion(packageInfo, installedVersion)
    const previousInfo = previousVersion ? packageInfo.versions[previousVersion] : undefined
    const currentSize = currentVersionInfo?.dist?.unpackedSize
    const previousSize = previousInfo?.dist?.unpackedSize
    if (currentSize && previousSize && currentSize / previousSize > sizeAnomalyMultiplier) {
      findings.push(
        createFinding(config, 'dephealth', {
          id: 'DH-002',
          severity: 'error',
          title: `${dependency.name} has a package size anomaly`,
          description: `${dependency.name}@${installedVersion} is ${(currentSize / previousSize).toFixed(1)}x larger than ${previousVersion}. Sudden size jumps can indicate malicious payloads or accidental bundle bloat.`,
          file: 'package.json',
        }),
      )
    }

    const repo = parseGitHubRepo(currentVersionInfo?.repository ?? packageInfo.repository)
    if (repo) {
      const criticalIssues = await getOpenCriticalIssues(env.root, repo.owner, repo.repo, token, config.cacheDir).catch(() => undefined)
      if (typeof criticalIssues === 'number' && criticalIssues > 0) {
        findings.push(
          createFinding(config, 'dephealth', {
            id: 'DH-006',
            severity: 'info',
            title: `${dependency.name} has open critical GitHub issues`,
            description: `${dependency.name}'s upstream repository currently has ${criticalIssues} open issue(s) labelled critical. Review whether they impact your usage.`,
            file: 'package.json',
          }),
        )
      }
    }
  }

  const versionGroups = new Map<string, Set<string>>()
  for (const pkg of installedPackages) {
    const group = versionGroups.get(pkg.name) ?? new Set<string>()
    group.add(pkg.version)
    versionGroups.set(pkg.name, group)
  }
  for (const [packageName, versions] of versionGroups) {
    if (versions.size > 1) {
      findings.push(
        createFinding(config, 'dephealth', {
          id: 'DH-003',
          severity: 'warn',
          title: `${packageName} is installed at multiple versions`,
          description: `${packageName} appears at ${versions.size} different versions (${[...versions].join(', ')}). Multiple versions expand the attack surface and complicate patching.`,
        }),
      )
    }
  }

  if (env.lockfilePath && (await exists(env.lockfilePath))) {
    const lockfileText = await readFile(env.lockfilePath)
    const depth = dependencyTreeDepthFromLockfileText(lockfileText)
    if (depth > 8) {
      findings.push(
        createFinding(config, 'dephealth', {
          id: 'DH-004',
          severity: 'warn',
          title: 'Dependency tree is unusually deep',
          description: `The dependency tree reaches approximately ${depth} levels deep. Deep trees are harder to audit and patch reliably.`,
          ...(env.lockfile ? { file: env.lockfile } : {}),
        }),
      )
    }
  }

  const patchPackageInstalled = Boolean(env.packageJson.devDependencies?.['patch-package'])
  const patchesDir = path.resolve(env.root, 'patches')
  if (patchPackageInstalled && (await exists(patchesDir))) {
    const patchFiles = await glob(['patches/*.patch'], { cwd: env.root }).catch(() => [])
    const suspiciousPatch = /\+.*(?:eval\(|exec\(|spawn\(|https?\.get\(|fetch\(|axios\(|got\(|fs\.(?:writeFile|appendFile))/
    for (const patchFile of patchFiles) {
      const content = await readFile(path.resolve(env.root, patchFile))
      if (suspiciousPatch.test(content)) {
        findings.push(
          createFinding(config, 'dephealth', {
            id: 'DH-005',
            severity: 'error',
            title: `Patch file ${patchFile} introduces risky behavior`,
            description: 'The patch adds code that executes commands, performs network requests, or writes files. Audit the patch before trusting it in production.',
            file: patchFile,
          }),
        )
      }
    }
  }

  return finishModule({ id: 'dephealth', startTime, findings })
}
