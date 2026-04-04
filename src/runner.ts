import { performance } from 'node:perf_hooks'

import { AEGIS_VERSION, MODULE_DISPLAY_NAMES, MODULE_ORDER } from './constants.js'
import { calculateScore } from './scorer.js'
import type { AegisConfig, Finding, ModuleId, ModuleResult, ProjectEnv, ScanResult, Severity } from './types.js'
import { runCihooks } from './modules/m08-cihooks.js'
import { runContainer } from './modules/m12-container.js'
import { runDephealth } from './modules/m14-dephealth.js'
import { runLicense } from './modules/m13-license.js'
import { runLockfile } from './modules/m01-lockfile.js'
import { runNpmrc } from './modules/m02-npmrc.js'
import { runPackageJson } from './modules/m03-packagejson.js'
import { runRepohardening } from './modules/m11-repohardening.js'
import { runRuntime } from './modules/m06-runtime.js'
import { runSast } from './modules/m10-sast.js'
import { runSbom } from './modules/m09-sbom.js'
import { runSecrets } from './modules/m05-secrets.js'
import { runSupplychain } from './modules/m04-supplychain.js'
import { runVulnscan } from './modules/m07-vulnscan.js'
import { isModuleEnabled } from './utils/project.js'

type ModuleRunner = (env: ProjectEnv, config: AegisConfig) => Promise<ModuleResult>

const MODULE_RUNNERS: Record<ModuleId, ModuleRunner> = {
  lockfile: runLockfile,
  npmrc: runNpmrc,
  packagejson: runPackageJson,
  supplychain: runSupplychain,
  secrets: runSecrets,
  runtime: runRuntime,
  vulnscan: runVulnscan,
  cihooks: runCihooks,
  sbom: runSbom,
  sast: runSast,
  repohardening: runRepohardening,
  container: runContainer,
  license: runLicense,
  dephealth: runDephealth,
}

function moduleError(moduleId: ModuleId, error: unknown): ModuleResult {
  const message = error instanceof Error ? error.message : String(error)
  const finding: Finding = {
    id: `${moduleId.toUpperCase().slice(0, 2)}-000`,
    module: moduleId,
    severity: 'error',
    title: `${MODULE_DISPLAY_NAMES[moduleId]} failed`,
    description: message,
    tags: ['module-error'],
  }

  return {
    id: moduleId,
    displayName: MODULE_DISPLAY_NAMES[moduleId],
    enabled: true,
    findings: [finding],
    durationMs: 0,
    error: message,
  }
}

function summarize(findings: Finding[]) {
  return findings.reduce(
    (summary, finding) => {
      summary.total += 1
      if (finding.severity === 'error') summary.errors += 1
      if (finding.severity === 'warn') summary.warnings += 1
      if (finding.severity === 'info') summary.infos += 1
      if (finding.severity === 'pass') summary.passes += 1
      if (finding.fix?.safe) summary.fixable += 1
      if (finding.fix && !finding.fix.safe) summary.fixableUnsafe += 1
      return summary
    },
    {
      total: 0,
      errors: 0,
      warnings: 0,
      infos: 0,
      passes: 0,
      fixable: 0,
      fixableUnsafe: 0,
    },
  )
}

function filteredModules(config: AegisConfig, requestedModules?: string): ModuleId[] {
  const requested = requestedModules
    ? new Set(
        requestedModules
          .split(',')
          .map((value) => value.trim())
          .filter((value): value is ModuleId => MODULE_ORDER.includes(value as ModuleId)),
      )
    : undefined

  return MODULE_ORDER.filter((moduleId) => isModuleEnabled(config, moduleId) && (!requested || requested.has(moduleId)))
}

async function runModule(moduleId: ModuleId, env: ProjectEnv, config: AegisConfig): Promise<ModuleResult> {
  try {
    return await MODULE_RUNNERS[moduleId](env, config)
  } catch (error) {
    return moduleError(moduleId, error)
  }
}

function sortFindings(findings: Finding[]): Finding[] {
  const severityRank: Record<Severity, number> = { error: 0, warn: 1, info: 2, pass: 3 }
  return [...findings].sort((left, right) => {
    const delta = severityRank[left.severity] - severityRank[right.severity]
    if (delta !== 0) {
      return delta
    }
    return left.id.localeCompare(right.id)
  })
}

export async function scan(options: {
  config: AegisConfig
  env: ProjectEnv
  modules?: string
}): Promise<ScanResult> {
  const startTime = performance.now()
  const selectedModules = filteredModules(options.config, options.modules)
  const preSbomModules = selectedModules.filter((moduleId) => moduleId !== 'sbom')
  const moduleResults = await Promise.all(preSbomModules.map((moduleId) => runModule(moduleId, options.env, options.config)))

  if (selectedModules.includes('sbom')) {
    moduleResults.push(await runModule('sbom', options.env, options.config))
  }

  const findings = sortFindings(moduleResults.flatMap((moduleResult) => moduleResult.findings))
  const summary = summarize(findings)
  const scoreResult = calculateScore(findings, options.config)

  return {
    version: AEGIS_VERSION,
    timestamp: new Date().toISOString(),
    durationMs: Math.round(performance.now() - startTime),
    project: options.env,
    modules: moduleResults,
    findings,
    score: scoreResult.score,
    grade: scoreResult.grade,
    summary,
  }
}
