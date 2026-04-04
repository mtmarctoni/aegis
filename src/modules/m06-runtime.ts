import path from 'node:path'

import type { AegisConfig, ModuleResult, ProjectEnv } from '../types.js'
import { beginModule, createFinding, finishModule } from '../utils/modules.js'
import { exists, readFile } from '../utils/fs.js'

const SERVER_PACKAGES = ['express', 'fastify', 'koa', 'hapi', '@hapi/hapi', 'nestjs', 'next']
const SUPPORTED_NODE_MAJORS = new Set([20, 22, 24])

export async function runRuntime(env: ProjectEnv, config: AegisConfig): Promise<ModuleResult> {
  const startTime = beginModule()
  const findings = []
  const scripts = env.packageJson.scripts ?? {}
  const scriptEntries = Object.entries(scripts).filter(([name]) => ['start', 'dev', 'serve'].includes(name))

  for (const [name, script] of scriptEntries) {
    if (/--inspect(?:-brk)?\b/.test(script)) {
      findings.push(
        createFinding(config, 'runtime', {
          id: 'RT-001',
          severity: 'error',
          title: `${name} script enables the Node inspector`,
          description: 'The Node inspector opens a debugging port that should not be enabled in production-facing commands.',
          file: 'package.json',
        }),
      )
    }

    if (/NODE_OPTIONS=.*--(?:require|import)\b/.test(script)) {
      findings.push(
        createFinding(config, 'runtime', {
          id: 'RT-002',
          severity: 'warn',
          title: `${name} script injects code through NODE_OPTIONS`,
          description: 'Using --require or --import in NODE_OPTIONS loads code before the application starts. Validate and constrain this carefully.',
          file: 'package.json',
        }),
      )
    }
  }

  const procfilePath = path.resolve(env.root, 'Procfile')
  if (await exists(procfilePath)) {
    const procfile = await readFile(procfilePath)
    if (/--inspect(?:-brk)?\b/.test(procfile)) {
      findings.push(
        createFinding(config, 'runtime', {
          id: 'RT-001',
          severity: 'error',
          title: 'Procfile enables the Node inspector',
          description: 'Procfile commands include --inspect or --inspect-brk. Avoid exposing the V8 inspector in deployed processes.',
          file: 'Procfile',
        }),
      )
    }
  }

  if (config.modules?.packagejson?.enabled === false && !env.packageJson.engines?.node) {
    findings.push(
      createFinding(config, 'runtime', {
        id: 'RT-003',
        severity: 'warn',
        title: 'No engines.node field is set',
        description: 'Declaring the supported Node.js range keeps deploys on a patched runtime.',
        file: 'package.json',
      }),
    )
  }

  const nodeMajor = Number.parseInt(env.nodeVersion.replace(/^v/, '').split('.')[0] ?? '0', 10)
  if (!SUPPORTED_NODE_MAJORS.has(nodeMajor)) {
    findings.push(
      createFinding(config, 'runtime', {
        id: 'RT-004',
        severity: 'warn',
        title: 'Current Node.js runtime is outside the maintained set',
        description: `The scan is running on Node.js ${env.nodeVersion}. Stay on an actively maintained Node.js major to keep receiving security fixes.`,
      }),
    )
  }

  if (nodeMajor >= 20) {
    const npmrcPath = path.resolve(env.root, '.npmrc')
    const npmrcContent = (await exists(npmrcPath)) ? await readFile(npmrcPath) : ''
    if (!/node-options=.*--permission/.test(npmrcContent)) {
      findings.push(
        createFinding(config, 'runtime', {
          id: 'RT-005',
          severity: 'info',
          title: 'Node permission model is not configured',
          description: 'Node.js 20+ supports --permission to reduce filesystem and process access for application code.',
          file: '.npmrc',
        }),
      )
    }
  }

  const dependencies = Object.keys(env.packageJson.dependencies ?? {})
  const looksLikeServer = dependencies.some((dependency) => SERVER_PACKAGES.includes(dependency))
  const startScript = scripts.start ?? scripts.serve ?? ''
  if (looksLikeServer && !/--max-old-space-size=\d+/.test(startScript)) {
    findings.push(
      createFinding(config, 'runtime', {
        id: 'RT-006',
        severity: 'warn',
        title: 'Server start command does not set --max-old-space-size',
        description: 'Containerized Node.js services often fail more predictably when heap usage is capped explicitly.',
        file: 'package.json',
      }),
    )
  }

  return finishModule({ id: 'runtime', startTime, findings })
}
