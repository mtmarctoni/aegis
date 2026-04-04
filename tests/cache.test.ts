import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { tmpdir } from 'node:os'

import { afterEach, describe, expect, it } from 'vitest'

import { getCachedValue, setCachedValue } from '../src/utils/cache.js'

const tempDirs: string[] = []

async function createTempRoot(): Promise<string> {
  const root = await mkdtemp(path.join(tmpdir(), 'aegis-cache-test-'))
  tempDirs.push(root)
  return root
}

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((root) => rm(root, { recursive: true, force: true })))
})

describe('cache', () => {
  it('preserves entries across concurrent writes', async () => {
    const root = await createTempRoot()
    const cachePath = '.aegis-cache.json'

    await Promise.all(
      Array.from({ length: 25 }, (_, index) => setCachedValue(root, `key-${index}`, { value: index }, 60_000, cachePath)),
    )

    await Promise.all(
      Array.from({ length: 25 }, async (_, index) => {
        await expect(getCachedValue<{ value: number }>(root, `key-${index}`, cachePath)).resolves.toEqual({ value: index })
      }),
    )
  })

  it('treats malformed cache files as empty', async () => {
    const root = await createTempRoot()
    const cachePath = '.aegis-cache.json'
    await mkdir(root, { recursive: true })
    await writeFile(path.join(root, cachePath), '{"broken": true}garbage', 'utf8')

    await expect(getCachedValue(root, 'missing', cachePath)).resolves.toBeUndefined()
  })
})
