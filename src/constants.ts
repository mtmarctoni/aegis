import type { ModuleId, Severity } from './types.js'

export const AEGIS_VERSION = '0.1.0'
export const DEFAULT_CACHE_PATH = '.aegis-cache.json'
export const DEFAULT_LAST_SCAN_PATH = '.aegis/last-scan.json'
export const DEFAULT_LICENSE_REPORT_PATH = 'license-report.json'

export const MODULE_ORDER: ModuleId[] = [
  'lockfile',
  'npmrc',
  'packagejson',
  'supplychain',
  'secrets',
  'runtime',
  'vulnscan',
  'cihooks',
  'sast',
  'repohardening',
  'container',
  'license',
  'dephealth',
  'sbom',
]

export const MODULE_DISPLAY_NAMES: Record<ModuleId, string> = {
  lockfile: 'M01 Lockfile integrity',
  npmrc: 'M02 .npmrc hardening',
  packagejson: 'M03 package.json hygiene',
  supplychain: 'M04 Supply chain intelligence',
  secrets: 'M05 Secret scanning',
  runtime: 'M06 Runtime protection',
  vulnscan: 'M07 Vulnerability scanner',
  cihooks: 'M08 CI and git hooks',
  sbom: 'M09 SBOM and reports',
  sast: 'M10 SAST lite',
  repohardening: 'M11 Repository hardening',
  container: 'M12 Container security',
  license: 'M13 License compliance',
  dephealth: 'M14 Dependency health',
}

export const SEVERITY_ORDER: Severity[] = ['error', 'warn', 'info', 'pass']

export const SEVERITY_EXIT_RANK: Record<Severity, number> = {
  pass: 0,
  info: 1,
  warn: 2,
  error: 3,
}
