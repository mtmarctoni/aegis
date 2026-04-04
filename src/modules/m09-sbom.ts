import path from 'node:path'

import { AEGIS_VERSION } from '../constants.js'
import type { AegisConfig, ModuleResult, ProjectEnv, ScanResult } from '../types.js'
import { listInstalledPackages } from '../utils/project.js'
import { beginModule, finishModule } from '../utils/modules.js'
import { readFile } from '../utils/fs.js'
import { resolvePackagePath } from '../utils/runtime.js'

export async function runSbom(env: ProjectEnv, _config: AegisConfig): Promise<ModuleResult> {
  const startTime = beginModule()
  return finishModule({ id: 'sbom', startTime, findings: [] })
}

export async function generateSBOM(
  env: ProjectEnv,
  scanResult: ScanResult,
  format: 'cyclonedx' | 'spdx',
): Promise<string> {
  const packages = await listInstalledPackages(env)

  if (format === 'spdx') {
    return `${JSON.stringify(
      {
        SPDXID: 'SPDXRef-DOCUMENT',
        spdxVersion: 'SPDX-2.3',
        creationInfo: {
          created: scanResult.timestamp,
          creators: [`Tool: aegis@${AEGIS_VERSION}`],
        },
        name: env.packageJson.name ?? path.basename(env.root),
        packages: packages.map((pkg) => ({
          SPDXID: `SPDXRef-Package-${pkg.name.replace(/[^A-Za-z0-9.-]/g, '-')}`,
          name: pkg.name,
          versionInfo: pkg.version,
          licenseConcluded: pkg.license ?? 'NOASSERTION',
          homepage: pkg.homepage,
        })),
      },
      null,
      2,
    )}\n`
  }

  return `${JSON.stringify(
    {
      bomFormat: 'CycloneDX',
      specVersion: '1.4',
      version: 1,
      metadata: {
        timestamp: scanResult.timestamp,
        tools: [{ name: 'aegis', version: AEGIS_VERSION }],
      },
      components: packages.map((pkg) => ({
        type: 'library',
        name: pkg.name,
        version: pkg.version,
        purl: `pkg:npm/${pkg.name}@${pkg.version}`,
        licenses: pkg.license ? [{ license: { id: pkg.license } }] : undefined,
        hashes: pkg.integrity ? [{ alg: 'SHA-512', content: pkg.integrity }] : undefined,
      })),
      vulnerabilities: scanResult.findings
        .filter((finding) => finding.module === 'vulnscan')
        .map((finding) => ({
          id: finding.id,
          description: finding.description,
          ratings: [{ severity: finding.severity }],
        })),
    },
    null,
    2,
  )}\n`
}

export async function generateHTMLReport(scanResult: ScanResult): Promise<string> {
  const template = await readFile(resolvePackagePath('templates/report.html'))
  return template.replace('__AEGIS_REPORT_DATA__', JSON.stringify(scanResult))
}

export async function generateJSONReport(scanResult: ScanResult): Promise<string> {
  return `${JSON.stringify(scanResult, null, 2)}\n`
}
