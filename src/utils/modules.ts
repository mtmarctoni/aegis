import { performance } from 'node:perf_hooks'

import { MODULE_DISPLAY_NAMES } from '../constants.js'
import type { AegisConfig, Finding, ModuleId, ModuleResult, Severity } from '../types.js'
import { getSeverityOverride } from './project.js'

export function beginModule(): number {
  return performance.now()
}

export function finishModule(options: {
  id: ModuleId
  startTime: number
  findings: Finding[]
  enabled?: boolean
  skipped?: string
  error?: string
}): ModuleResult {
  return {
    id: options.id,
    displayName: MODULE_DISPLAY_NAMES[options.id],
    enabled: options.enabled ?? true,
    findings: sortFindings(options.findings),
    durationMs: Math.round(performance.now() - options.startTime),
    ...(options.skipped ? { skipped: options.skipped } : {}),
    ...(options.error ? { error: options.error } : {}),
  }
}

export function createFinding(
  config: AegisConfig,
  moduleId: ModuleId,
  finding: Omit<Finding, 'module' | 'severity'> & { severity: Severity },
): Finding {
  return {
    ...finding,
    module: moduleId,
    severity: getSeverityOverride(config, moduleId, finding.id, finding.severity),
  }
}

export function sortFindings(findings: Finding[]): Finding[] {
  const rank: Record<Severity, number> = {
    error: 0,
    warn: 1,
    info: 2,
    pass: 3,
  }

  return [...findings].sort((left, right) => {
    const severityDelta = rank[left.severity] - rank[right.severity]
    if (severityDelta !== 0) {
      return severityDelta
    }
    return left.id.localeCompare(right.id)
  })
}
