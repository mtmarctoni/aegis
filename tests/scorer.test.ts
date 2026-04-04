import { describe, expect, it } from 'vitest'

import { DEFAULT_CONFIG } from '../src/config.js'
import { calculateScore } from '../src/scorer.js'

describe('calculateScore', () => {
  it('deducts weights by severity', () => {
    const result = calculateScore(
      [
        { id: 'X-001', module: 'lockfile', severity: 'error', title: '', description: '' },
        { id: 'X-002', module: 'npmrc', severity: 'warn', title: '', description: '' },
        { id: 'X-003', module: 'secrets', severity: 'info', title: '', description: '' },
      ],
      DEFAULT_CONFIG,
    )

    expect(result.score).toBe(86)
    expect(result.grade).toBe('B')
  })
})
