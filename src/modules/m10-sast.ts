import path from 'node:path'

import type { AegisConfig, ModuleResult, ProjectEnv } from '../types.js'
import { beginModule, createFinding, finishModule } from '../utils/modules.js'
import { exists, glob, readFile } from '../utils/fs.js'
import { SAST_PATTERNS } from '../utils/patterns.js'

function getScanPaths(config: AegisConfig): string[] {
  const configured = config.modules?.sast?.options?.scanPaths
  if (Array.isArray(configured) && configured.every((value) => typeof value === 'string')) {
    return configured
  }
  return ['src', 'lib']
}

function getExcludePaths(config: AegisConfig): string[] {
  const defaults = ['**/*.test.*', '**/*.spec.*', '**/node_modules/**', '**/dist/**', '**/build/**', '**/fixtures/**', '**/src/utils/patterns.ts']
  const configured = config.modules?.sast?.options?.excludePaths
  if (Array.isArray(configured) && configured.every((value) => typeof value === 'string')) {
    return [...new Set([...defaults, ...configured])]
  }
  return defaults
}

const WEAK_CRYPTO_REGEX = /create(?:Cipher|Cipheriv)\s*\(\s*['"](?:des|des-ede3|rc4)['"]/i
const INPUT_VALIDATION_REGEX = /(req\.(?:body|query|params)\.[A-Za-z0-9_]+).*(?:query\(|db\.|exec\(|spawn\(|writeFile\(|appendFile\(|resolve\(|join\()/

export async function runSast(env: ProjectEnv, config: AegisConfig): Promise<ModuleResult> {
  const startTime = beginModule()
  const findings: ModuleResult['findings'] = []
  const scanPaths = getScanPaths(config)
  const excludePaths = getExcludePaths(config)
  const files = await glob(
    scanPaths.map((scanPath) => `${scanPath.replace(/\/$/, '')}/**/*.{ts,tsx,js,jsx,mjs,cjs}`),
    {
      cwd: env.root,
      ignore: excludePaths,
    },
  ).catch(() => [])

  for (const file of files) {
    const absolutePath = path.resolve(env.root, file)
    if (!(await exists(absolutePath))) {
      continue
    }
    const content = await readFile(absolutePath)
    const lines = content.split(/\r?\n/)
    for (let index = 0; index < lines.length; index += 1) {
      const line = lines[index] ?? ''
      for (const [patternIndex, pattern] of SAST_PATTERNS.entries()) {
        if (pattern.regex.test(line)) {
          findings.push(
            createFinding(config, 'sast', {
              id: `SA-${String(patternIndex + 1).padStart(3, '0')}`,
              severity: pattern.severity,
              title: pattern.name,
              description: pattern.description,
              file,
              line: index + 1,
              cwe: pattern.cwe,
            }),
          )
        }
      }

      if (/require\s*\(\s*(?!['"`])[^)]+\)/.test(line)) {
        findings.push(
          createFinding(config, 'sast', {
            id: 'SA-012',
            severity: 'warn',
            title: 'Dynamic require() usage',
            description: 'Dynamic require() calls can load arbitrary modules or paths when fed untrusted input.',
            file,
            line: index + 1,
          }),
        )
      }

      if (WEAK_CRYPTO_REGEX.test(line)) {
        findings.push(
          createFinding(config, 'sast', {
            id: 'SA-013',
            severity: 'info',
            title: 'Weak legacy cipher usage',
            description: 'Legacy ciphers like DES and RC4 are cryptographically broken. Prefer modern authenticated encryption modes.',
            file,
            line: index + 1,
            cwe: 'CWE-327',
          }),
        )
      }

      if (INPUT_VALIDATION_REGEX.test(line) && !/(zod|joi|validate|schema|assert)/i.test(line)) {
        findings.push(
          createFinding(config, 'sast', {
            id: 'SA-014',
            severity: 'warn',
            title: 'Unvalidated request input used in a sensitive sink',
            description: 'HTTP request parameters appear to flow into a database, file, or process operation without obvious validation. Review this path manually.',
            file,
            line: index + 1,
          }),
        )
      }
    }
  }

  return finishModule({ id: 'sast', startTime, findings })
}
