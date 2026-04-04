import path from 'node:path'

import yaml from 'js-yaml'

import type { AegisConfig, ModuleResult, ProjectEnv } from '../types.js'
import { beginModule, createFinding, finishModule } from '../utils/modules.js'
import { appendUniqueLines, createTextFileFix } from '../utils/fixes.js'
import { exists, glob, readFile } from '../utils/fs.js'
import { SECRET_PATTERNS } from '../utils/patterns.js'

const REQUIRED_DOCKERIGNORE = ['.git', '.env', '.env.*', '*.key', '*.pem', 'node_modules', 'dist', '.github', 'test', 'coverage']

export async function runContainer(env: ProjectEnv, config: AegisConfig): Promise<ModuleResult> {
  const startTime = beginModule()
  const findings: ModuleResult['findings'] = []

  const dockerfiles = await glob(['Dockerfile*'], { cwd: env.root }).catch(() => [])
  const composeFiles = await glob(['docker-compose.yml', 'docker-compose.yaml'], { cwd: env.root }).catch(() => [])
  if (dockerfiles.length === 0 && composeFiles.length === 0) {
    return finishModule({ id: 'container', startTime, findings, skipped: 'No Dockerfile found - skipping container checks.' })
  }

  const dockerfile = dockerfiles[0]
  if (dockerfile) {
    const dockerfilePath = path.resolve(env.root, dockerfile)
    const content = await readFile(dockerfilePath)
    const lines = content.split(/\r?\n/)
    const fromLines = lines.filter((line) => /^FROM\s+/i.test(line))
    const userLines = lines.filter((line) => /^USER\s+/i.test(line))

    if (userLines.length === 0 || /^USER\s+root\b/i.test(userLines[userLines.length - 1] ?? '')) {
      findings.push(
        createFinding(config, 'container', {
          id: 'CT-001',
          severity: 'error',
          title: 'Container runs as root',
          description: 'The final Docker stage does not switch to a non-root user. Running as root increases the impact of container escapes and filesystem writes.',
          file: dockerfile,
          fix: createTextFileFix({
            root: env.root,
            file: dockerfile,
            safe: true,
            summary: `Added USER node to ${dockerfile}`,
            transform: (current) => {
              if (/^CMD\s+/m.test(current)) {
                return current.replace(/^(CMD\s+.*)$/m, 'USER node\n$1')
              }
              return `${current.trimEnd()}\nUSER node\n`
            },
          }),
        }),
      )
    }

    for (let index = 0; index < fromLines.length; index += 1) {
      const line = fromLines[index] ?? ''
      const image = (line.replace(/^FROM\s+/i, '').split(/\s+AS\s+/i)[0] ?? '').trim()
      if (!image.includes(':') || /:latest$/i.test(image)) {
        findings.push(
          createFinding(config, 'container', {
            id: 'CT-002',
            severity: 'error',
            title: `Base image is not pinned in stage ${index + 1}`,
            description: `Docker base image "${image}" uses the latest tag or no tag at all. Pin to a specific version or digest.`,
            file: dockerfile,
          }),
        )
      }
    }

    if (/^COPY\s+\.\s+(?:\.\s*$|\/app\s*$)/m.test(content)) {
      const dockerignorePath = path.resolve(env.root, '.dockerignore')
      const dockerignoreContent = (await exists(dockerignorePath)) ? await readFile(dockerignorePath) : ''
      const missingEntries = REQUIRED_DOCKERIGNORE.filter(
        (entry) => !new RegExp(`^${entry.replace(/[|\\{}()[\]^$+?.]/g, '\\$&')}$`, 'm').test(dockerignoreContent),
      )
      if (missingEntries.length > 0) {
        findings.push(
          createFinding(config, 'container', {
            id: 'CT-003',
            severity: 'error',
            title: 'COPY . . is used without a comprehensive .dockerignore',
            description: `COPY . . was found and .dockerignore is missing ${missingEntries.join(', ')}. This can bake secrets and git history into container images.`,
            file: dockerfile,
            fix: createTextFileFix({
              root: env.root,
              file: '.dockerignore',
              safe: true,
              summary: 'Added recommended entries to .dockerignore',
              createIfMissing: true,
              transform: (current) => appendUniqueLines(current, missingEntries),
            }),
          }),
        )
      }
    }

    for (let index = 0; index < lines.length; index += 1) {
      const line = lines[index] ?? ''
      if (/^(ENV|ARG)\s+/i.test(line) && SECRET_PATTERNS.some((pattern) => pattern.regex.test(line))) {
        findings.push(
          createFinding(config, 'container', {
            id: 'CT-004',
            severity: 'error',
            title: 'Secret-like value found in Dockerfile ENV or ARG',
            description: 'Secrets declared through ENV or ARG are stored in image layers and can be recovered from image history.',
            file: dockerfile,
            line: index + 1,
          }),
        )
      }
    }

    if (!/ENV\s+NODE_ENV=production/i.test(content)) {
      findings.push(
        createFinding(config, 'container', {
          id: 'CT-005',
          severity: 'warn',
          title: 'NODE_ENV is not set to production',
          description: 'Production containers should set NODE_ENV=production so frameworks disable development-only behavior.',
          file: dockerfile,
        }),
      )
    }

    if (/\b(?:npm|pnpm|yarn)\s+(?:install|ci)\b/.test(content) && !/(--omit=dev|--only=production|--production)/.test(content)) {
      findings.push(
        createFinding(config, 'container', {
          id: 'CT-006',
          severity: 'warn',
          title: 'Production image may include devDependencies',
          description: 'The Dockerfile installs dependencies without an explicit production-only flag. Dev dependencies increase the attack surface of the runtime image.',
          file: dockerfile,
        }),
      )
    }

    if (fromLines.length < 2) {
      findings.push(
        createFinding(config, 'container', {
          id: 'CT-007',
          severity: 'info',
          title: 'Dockerfile does not use a multi-stage build',
          description: 'Multi-stage builds keep build tooling out of the final runtime image and usually reduce image size.',
          file: dockerfile,
        }),
      )
    }
  }

  for (const composeFile of composeFiles) {
    const compose = yaml.load(await readFile(path.resolve(env.root, composeFile))) as {
      services?: Record<string, { privileged?: boolean }>
    }
    for (const [serviceName, service] of Object.entries(compose.services ?? {})) {
      if (service.privileged === true) {
        findings.push(
          createFinding(config, 'container', {
            id: 'CT-008',
            severity: 'warn',
            title: `${serviceName} runs with privileged=true`,
            description: 'Privileged containers have near-host-level access. Avoid privileged=true unless the service genuinely needs it.',
            file: composeFile,
          }),
        )
      }
    }
  }

  return finishModule({ id: 'container', startTime, findings })
}
