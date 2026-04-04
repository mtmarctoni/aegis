import path from 'node:path'

import { resolveActionSha } from '../utils/github.js'
import { readFile, writeFile } from '../utils/fs.js'
import type { ProjectEnv } from '../types.js'
import { resolvePackagePath } from '../utils/runtime.js'

async function pinWorkflowActions(template: string, token?: string): Promise<string> {
  const lines = template.split(/\r?\n/)
  const output: string[] = []
  for (const line of lines) {
    const match = line.match(/uses:\s*([^@\s]+)@([^\s#]+)/)
    if (!match) {
      output.push(line)
      continue
    }
    const action = match[1]
    const ref = match[2]
    if (!action || !ref) {
      output.push(line)
      continue
    }
    if (!token || /^[0-9a-f]{40}$/i.test(ref)) {
      output.push(line)
      continue
    }
    const [owner, repo] = action.split('/')
    if (!owner || !repo) {
      output.push(line)
      continue
    }
    const sha = await resolveActionSha(owner, repo, ref, token).catch(() => undefined)
    if (!sha) {
      output.push(line)
      continue
    }
    output.push(line.replace(`@${ref}`, `@${sha} # ${ref}`))
  }
  return output.join('\n')
}

export async function runCiInit(options: {
  env: ProjectEnv
  workflow?: boolean
  dependabot?: boolean
  hooks?: boolean
}): Promise<void> {
  const token = process.env.GITHUB_TOKEN
  const workflowOnly = options.workflow || (!options.workflow && !options.dependabot && !options.hooks)
  const dependabotOnly = options.dependabot || (!options.workflow && !options.dependabot && !options.hooks)
  const hooksOnly = options.hooks || (!options.workflow && !options.dependabot && !options.hooks)

  if (workflowOnly) {
    const template = await readFile(resolvePackagePath('templates/aegis-ci.yml'))
    const cache = options.env.packageManager === 'pnpm' ? 'pnpm' : options.env.packageManager === 'yarn' ? 'yarn' : 'npm'
    const installCommand = options.env.packageManager === 'pnpm' ? 'pnpm install --frozen-lockfile' : options.env.packageManager === 'yarn' ? 'yarn install --frozen-lockfile' : 'npm ci'
    const adjusted = template.replace("cache: 'npm'", `cache: '${cache}'`).replace('run: npm ci', `run: ${installCommand}`)
    const pinned = await pinWorkflowActions(adjusted, token)
    await writeFile(path.resolve(options.env.root, '.github/workflows/aegis.yml'), `${pinned}\n`)
  }

  if (dependabotOnly) {
    const template = await readFile(resolvePackagePath('templates/dependabot.yml'))
    await writeFile(path.resolve(options.env.root, '.github/dependabot.yml'), `${template.trimEnd()}\n`)
  }

  if (hooksOnly) {
    const packageJsonPath = path.resolve(options.env.root, 'package.json')
    const packageJson = JSON.parse(await readFile(packageJsonPath)) as Record<string, unknown>
    const hooks =
      packageJson['simple-git-hooks'] && typeof packageJson['simple-git-hooks'] === 'object' && !Array.isArray(packageJson['simple-git-hooks'])
        ? { ...(packageJson['simple-git-hooks'] as Record<string, string>) }
        : {}

    hooks['pre-commit'] = 'npx aegis scan --modules lockfile,secrets,sast --fail-on error --no-color'
    packageJson['simple-git-hooks'] = hooks

    const devDependencies =
      packageJson.devDependencies && typeof packageJson.devDependencies === 'object' && !Array.isArray(packageJson.devDependencies)
        ? { ...(packageJson.devDependencies as Record<string, string>) }
        : {}
    if (!devDependencies['simple-git-hooks']) {
      devDependencies['simple-git-hooks'] = '^2.13.1'
    }
    packageJson.devDependencies = devDependencies

    await writeFile(packageJsonPath, `${JSON.stringify(packageJson, null, 2)}\n`)
  }
}
