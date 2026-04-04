export type Severity = 'error' | 'warn' | 'info' | 'pass'

export type ModuleId =
  | 'lockfile'
  | 'npmrc'
  | 'packagejson'
  | 'supplychain'
  | 'secrets'
  | 'runtime'
  | 'vulnscan'
  | 'cihooks'
  | 'sbom'
  | 'sast'
  | 'repohardening'
  | 'container'
  | 'license'
  | 'dephealth'

export interface Finding {
  id: string
  module: ModuleId
  severity: Severity
  title: string
  description: string
  file?: string
  line?: number
  col?: number
  fix?: FixAction
  cwe?: string
  cvss?: number
  tags?: string[]
  raw?: unknown
}

export interface FixAction {
  safe: boolean
  summary: string
  apply: () => Promise<void>
  rollback: () => Promise<void>
}

export interface ModuleResult {
  id: ModuleId
  displayName: string
  enabled: boolean
  skipped?: string
  findings: Finding[]
  durationMs: number
  error?: string
}

export interface ProjectEnv {
  root: string
  packageManager: 'npm' | 'yarn' | 'pnpm' | 'bun' | 'unknown'
  lockfile: string | null
  lockfilePath: string | null
  packageJson: PackageJson
  packageJsonPath: string
  hasDockerfile: boolean
  dockerfilePath?: string
  hasGitHubActions: boolean
  workflowPaths: string[]
  isMonorepo: boolean
  workspacePackages: string[]
  nodeVersion: string
  isGitRepo: boolean
  remoteOrigin?: string
}

export interface PackageJson {
  name?: string
  version?: string
  description?: string
  main?: string
  type?: 'module' | 'commonjs'
  private?: boolean
  scripts?: Record<string, string>
  dependencies?: Record<string, string>
  devDependencies?: Record<string, string>
  peerDependencies?: Record<string, string>
  optionalDependencies?: Record<string, string>
  bundledDependencies?: string[]
  engines?: Record<string, string>
  files?: string[]
  license?: string
  repository?: string | { type: string; url: string }
  bugs?: string | { url: string }
  homepage?: string
  workspaces?: string[] | { packages: string[] }
  [key: string]: unknown
}

export interface ScanResult {
  version: string
  timestamp: string
  durationMs: number
  project: ProjectEnv
  modules: ModuleResult[]
  findings: Finding[]
  score: number
  grade: 'A' | 'B' | 'C' | 'D' | 'F'
  summary: ScanSummary
}

export interface ScanSummary {
  total: number
  errors: number
  warnings: number
  infos: number
  passes: number
  fixable: number
  fixableUnsafe: number
}

export interface AegisConfig {
  modules?: Partial<Record<ModuleId, ModuleConfig>>
  scoring?: ScoringConfig
  ignore?: IgnoreEntry[]
  registry?: string
  privateRegistry?: boolean
  cacheDir?: string
  ci?: CiConfig
}

export interface ModuleConfig {
  enabled?: boolean
  severity?: Partial<Record<string, Severity>>
  options?: Record<string, unknown>
}

export interface ScoringConfig {
  weights?: Partial<Record<Severity, number>>
  passBonuses?: boolean
}

export interface IgnoreEntry {
  id: string
  reason: string
  expires?: string
}

export interface CiConfig {
  failOnSeverity?: Severity
  generateWorkflow?: boolean
  generateDependabot?: boolean
}

export interface SastPattern {
  id: string
  name: string
  regex: RegExp
  severity: Severity
  cwe: string
  description: string
}

export interface SecretPattern {
  id: string
  name: string
  regex: RegExp
  cwe: string
}

export interface NpmPackageInfo {
  name: string
  description?: string
  'dist-tags': Record<string, string>
  versions: Record<string, NpmVersionInfo>
  time: Record<string, string>
  maintainers: Array<{ name: string; email: string }>
  _npmUser?: { name: string; email: string }
  repository?: string | { type?: string; url?: string }
}

export interface NpmVersionInfo {
  name: string
  version: string
  license?: string
  scripts?: Record<string, string>
  repository?: string | { type?: string; url?: string }
  bugs?: string | { url?: string }
  dist?: {
    shasum: string
    integrity: string
    unpackedSize?: number
    fileCount?: number
  }
  maintainers?: Array<{ name: string; email: string }>
}

export interface OsvVulnerability {
  id: string
  summary: string
  details: string
  severity?: Array<{ type: string; score: string }>
  affected: Array<{
    package: { name: string; ecosystem: string }
    ranges: Array<{ type: string; events: Array<{ introduced?: string; fixed?: string }> }>
  }>
  references: Array<{ type: string; url: string }>
  published: string
  modified: string
}

export interface CacheEntry<T> {
  timestamp: number
  ttlMs: number
  data: T
}
