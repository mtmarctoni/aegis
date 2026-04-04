import { DEFAULT_CACHE_PATH } from '../constants.js'
import type { NpmPackageInfo } from '../types.js'
import { getCachedValue, setCachedValue } from './cache.js'
import { mapWithConcurrency } from './async.js'
import { fetchJson } from './http.js'

const DAY_MS = 24 * 60 * 60 * 1000

function encodePackageName(packageName: string): string {
  return packageName.replace('/', '%2f')
}

function registryUrl(base: string, packageName: string): string {
  return `${base.replace(/\/$/, '')}/${encodePackageName(packageName)}`
}

export async function getNpmPackageInfo(
  root: string,
  registry: string,
  packageName: string,
  cachePath = DEFAULT_CACHE_PATH,
): Promise<NpmPackageInfo | undefined> {
  const cacheKey = `registry:${registry}:${packageName}`
  const cached = await getCachedValue<NpmPackageInfo>(root, cacheKey, cachePath)
  if (cached) {
    return cached
  }

  const info = await fetchJson<NpmPackageInfo>(registryUrl(registry, packageName)).catch((error) => {
    if (error instanceof Error && error.message.includes('HTTP 404')) {
      return undefined
    }
    throw error
  })

  if (info) {
    await setCachedValue(root, cacheKey, info, DAY_MS, cachePath)
  }

  return info
}

interface DownloadInfo {
  downloads: number
  package: string
  start: string
  end: string
}

export async function getWeeklyDownloads(
  root: string,
  packageName: string,
  cachePath = DEFAULT_CACHE_PATH,
): Promise<number | undefined> {
  const cacheKey = `downloads:${packageName}`
  const cached = await getCachedValue<number>(root, cacheKey, cachePath)
  if (cached !== undefined) {
    return cached
  }

  const info = await fetchJson<DownloadInfo>(
    `https://api.npmjs.org/downloads/point/last-week/${encodeURIComponent(packageName)}`,
  ).catch((error) => {
    if (error instanceof Error && error.message.includes('HTTP 404')) {
      return undefined
    }
    throw error
  })

  if (!info) {
    return undefined
  }

  await setCachedValue(root, cacheKey, info.downloads, DAY_MS, cachePath)
  return info.downloads
}

export async function batchPackageInfo(
  root: string,
  registry: string,
  packageNames: string[],
  cachePath = DEFAULT_CACHE_PATH,
): Promise<Record<string, NpmPackageInfo | undefined>> {
  const results = await mapWithConcurrency(packageNames, 10, async (packageName) => {
    const info = await getNpmPackageInfo(root, registry, packageName, cachePath)
    return [packageName, info] as const
  })
  return Object.fromEntries(results)
}

export async function batchWeeklyDownloads(
  root: string,
  packageNames: string[],
  cachePath = DEFAULT_CACHE_PATH,
): Promise<Record<string, number | undefined>> {
  const results = await mapWithConcurrency(packageNames, 10, async (packageName) => {
    const downloads = await getWeeklyDownloads(root, packageName, cachePath)
    return [packageName, downloads] as const
  })
  return Object.fromEntries(results)
}
