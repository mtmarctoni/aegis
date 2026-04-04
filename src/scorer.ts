import type { AegisConfig, Finding } from './types.js'

export function calculateScore(findings: Finding[], config: AegisConfig): {
  score: number
  grade: 'A' | 'B' | 'C' | 'D' | 'F'
} {
  const weights = config.scoring?.weights ?? { error: 10, warn: 3, info: 1 }
  const deductions = findings
    .filter((finding) => finding.severity !== 'pass')
    .reduce((total, finding) => total + (weights[finding.severity] ?? 0), 0)

  const passBonus = config.scoring?.passBonuses
    ? findings.filter((finding) => finding.severity === 'pass').length
    : 0

  const score = Math.max(0, Math.min(100, 100 - deductions + passBonus))
  const grade = score >= 90 ? 'A' : score >= 75 ? 'B' : score >= 60 ? 'C' : score >= 40 ? 'D' : 'F'
  return { score, grade }
}
