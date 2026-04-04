import { DEFAULT_CACHE_PATH } from '../constants.js'
import type { OsvVulnerability } from '../types.js'
import { getCachedValue, setCachedValue } from './cache.js'
import { fetchJson } from './http.js'

const DAY_MS = 24 * 60 * 60 * 1000

interface OsvBatchResponse {
  results: Array<{ vulns?: OsvVulnerability[] }>
}

export async function queryOsvBatch(
  root: string,
  packages: Array<{ name: string; version: string }>,
  cachePath = DEFAULT_CACHE_PATH,
): Promise<Record<string, OsvVulnerability[]>> {
  const key = `osv:${packages
    .map((item) => `${item.name}@${item.version}`)
    .sort()
    .join(',')}`

  const cached = await getCachedValue<Record<string, OsvVulnerability[]>>(root, key, cachePath)
  if (cached) {
    return cached
  }

  if (packages.length === 0) {
    return {}
  }

  const response = await fetchJson<OsvBatchResponse>('https://api.osv.dev/v1/querybatch', {
    method: 'POST',
    body: JSON.stringify({
      queries: packages.map((pkg) => ({
        package: { name: pkg.name, ecosystem: 'npm' },
        version: pkg.version,
      })),
    }),
  })

  const data = Object.fromEntries(
    packages.map((pkg, index) => [`${pkg.name}@${pkg.version}`, response.results[index]?.vulns ?? []]),
  )

  await setCachedValue(root, key, data, DAY_MS, cachePath)
  return data
}
