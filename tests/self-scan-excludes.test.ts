import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { tmpdir } from 'node:os'

import { afterEach, describe, expect, it } from 'vitest'

import { DEFAULT_CONFIG } from '../src/config.js'
import { runSast } from '../src/modules/m10-sast.js'
import { runSecrets } from '../src/modules/m05-secrets.js'
import type { ProjectEnv } from '../src/types.js'

const tempDirs: string[] = []

async function createTempRoot(): Promise<string> {
  const root = await mkdtemp(path.join(tmpdir(), 'aegis-scan-test-'))
  tempDirs.push(root)
  return root
}

function createEnv(root: string): ProjectEnv {
  return {
    root,
    packageManager: 'npm',
    lockfile: null,
    lockfilePath: null,
    packageJson: { name: 'fixture', version: '1.0.0' },
    packageJsonPath: path.join(root, 'package.json'),
    hasDockerfile: false,
    hasGitHubActions: false,
    workflowPaths: [],
    isMonorepo: false,
    workspacePackages: [],
    nodeVersion: '20.0.0',
    isGitRepo: false,
  }
}

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((root) => rm(root, { recursive: true, force: true })))
})

describe('self-scan excludes', () => {
  it('does not flag secret patterns defined in scanner internals', async () => {
    const root = await createTempRoot()
    await mkdir(path.join(root, 'src/utils'), { recursive: true })
    await writeFile(path.join(root, 'package.json'), '{"name":"fixture","version":"1.0.0"}', 'utf8')
    await writeFile(path.join(root, 'src/utils/patterns.ts'), "export const pattern = /ghp_[A-Za-z0-9]{36}/\n", 'utf8')
    await writeFile(path.join(root, 'src/app.ts'), "const token = 'ghp_123456789012345678901234567890123456'\n", 'utf8')

    const result = await runSecrets(createEnv(root), DEFAULT_CONFIG)

    expect(result.findings.some((finding) => finding.file === 'src/utils/patterns.ts')).toBe(false)
    expect(result.findings.some((finding) => finding.file === 'src/app.ts' && finding.id === 'SS-001')).toBe(true)
  })

  it('does not flag SAST signatures defined in scanner internals', async () => {
    const root = await createTempRoot()
    await mkdir(path.join(root, 'src/utils'), { recursive: true })
    await writeFile(path.join(root, 'package.json'), '{"name":"fixture","version":"1.0.0"}', 'utf8')
    await writeFile(path.join(root, 'src/utils/patterns.ts'), 'export const pattern = /eval\\s*\\(/\n', 'utf8')
    await writeFile(path.join(root, 'src/app.ts'), 'eval("danger")\n', 'utf8')

    const result = await runSast(createEnv(root), DEFAULT_CONFIG)

    expect(result.findings.some((finding) => finding.file === 'src/utils/patterns.ts')).toBe(false)
    expect(result.findings.some((finding) => finding.file === 'src/app.ts' && finding.id === 'SA-001')).toBe(true)
  })
})
