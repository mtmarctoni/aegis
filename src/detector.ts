import { execFile } from 'node:child_process'
import path from 'node:path'
import { promisify } from 'node:util'

import yaml from 'js-yaml'

import type { PackageJson, ProjectEnv } from './types.js'
import { exists, glob, readFile, readJSON } from './utils/fs.js'

const execFileAsync = promisify(execFile)

const LOCKFILE_BY_MANAGER = [
  { file: 'bun.lockb', manager: 'bun' as const },
  { file: 'pnpm-lock.yaml', manager: 'pnpm' as const },
  { file: 'yarn.lock', manager: 'yarn' as const },
  { file: 'package-lock.json', manager: 'npm' as const },
]

async function detectLockfile(root: string): Promise<Pick<ProjectEnv, 'lockfile' | 'lockfilePath' | 'packageManager'>> {
  for (const entry of LOCKFILE_BY_MANAGER) {
    const lockfilePath = path.resolve(root, entry.file)
    if (await exists(lockfilePath)) {
      return {
        packageManager: entry.manager,
        lockfile: entry.file,
        lockfilePath,
      }
    }
  }

  return {
    packageManager: 'unknown',
    lockfile: null,
    lockfilePath: null,
  }
}

function extractWorkspacePatterns(packageJson: PackageJson, pnpmWorkspace: unknown): string[] {
  const patterns: string[] = []

  const workspaces = packageJson.workspaces
  if (Array.isArray(workspaces)) {
    patterns.push(...workspaces.filter((value): value is string => typeof value === 'string'))
  } else if (workspaces && typeof workspaces === 'object' && Array.isArray(workspaces.packages)) {
    patterns.push(...workspaces.packages.filter((value): value is string => typeof value === 'string'))
  }

  if (pnpmWorkspace && typeof pnpmWorkspace === 'object' && !Array.isArray(pnpmWorkspace)) {
    const packages = (pnpmWorkspace as { packages?: unknown }).packages
    if (Array.isArray(packages)) {
      patterns.push(...packages.filter((value): value is string => typeof value === 'string'))
    }
  }

  return [...new Set(patterns)]
}

async function detectWorkspacePackages(root: string, packageJson: PackageJson): Promise<string[]> {
  const pnpmWorkspacePath = path.resolve(root, 'pnpm-workspace.yaml')
  const lernaPath = path.resolve(root, 'lerna.json')

  const pnpmWorkspace = (await exists(pnpmWorkspacePath))
    ? yaml.load(await readFile(pnpmWorkspacePath))
    : undefined

  const lernaJson = (await exists(lernaPath)) ? ((await readJSON(lernaPath)) as { packages?: string[] }) : undefined
  const patterns = extractWorkspacePatterns(packageJson, pnpmWorkspace)
  if (Array.isArray(lernaJson?.packages)) {
    patterns.push(...lernaJson.packages)
  }

  const uniquePatterns = [...new Set(patterns)]
  const packageJsonFiles = await glob(uniquePatterns.map((pattern) => `${pattern.replace(/\/$/, '')}/package.json`), {
    cwd: root,
    ignore: ['**/node_modules/**'],
  }).catch(() => [])

  return [...new Set(packageJsonFiles.map((file) => path.dirname(file)))]
}

async function detectGit(root: string): Promise<Pick<ProjectEnv, 'isGitRepo' | 'remoteOrigin'>> {
  try {
    const [{ stdout: topLevel }, { stdout: remoteOrigin }] = await Promise.all([
      execFileAsync('git', ['rev-parse', '--show-toplevel'], { cwd: root }),
      execFileAsync('git', ['config', '--get', 'remote.origin.url'], { cwd: root }),
    ])

    const trimmed = remoteOrigin.trim()
    return {
      isGitRepo: topLevel.trim().length > 0,
      ...(trimmed ? { remoteOrigin: trimmed } : {}),
    }
  } catch {
    return { isGitRepo: false }
  }
}

export async function detectProject(root = process.cwd()): Promise<ProjectEnv> {
  const packageJsonPath = path.resolve(root, 'package.json')
  if (!(await exists(packageJsonPath))) {
    throw new Error(`No package.json found in ${root}`)
  }

  const packageJson = (await readJSON(packageJsonPath)) as PackageJson
  const lockfile = await detectLockfile(root)
  const dockerfiles = await glob(['Dockerfile*'], { cwd: root }).catch(() => [])
  const workflowPaths = await glob(['.github/workflows/*.{yml,yaml}'], { cwd: root }).catch(() => [])
  const workspacePackages = await detectWorkspacePackages(root, packageJson)
  const git = await detectGit(root)
  const dockerComposePaths = await glob(['docker-compose.yml', 'docker-compose.yaml'], { cwd: root }).catch(() => [])

  return {
    root,
    packageManager: lockfile.packageManager,
    lockfile: lockfile.lockfile,
    lockfilePath: lockfile.lockfilePath,
    packageJson,
    packageJsonPath,
    hasDockerfile: dockerfiles.length > 0 || dockerComposePaths.length > 0,
    ...(dockerfiles[0] ? { dockerfilePath: dockerfiles[0] } : {}),
    hasGitHubActions: workflowPaths.length > 0,
    workflowPaths,
    isMonorepo:
      workspacePackages.length > 0 ||
      Boolean(packageJson.workspaces) ||
      (await exists(path.resolve(root, 'pnpm-workspace.yaml'))) ||
      (await exists(path.resolve(root, 'lerna.json'))),
    workspacePackages,
    nodeVersion: process.version,
    isGitRepo: git.isGitRepo,
    ...(git.remoteOrigin ? { remoteOrigin: git.remoteOrigin } : {}),
  }
}
