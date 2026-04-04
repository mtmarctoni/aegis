import { DEFAULT_CACHE_PATH } from '../constants.js'
import { getCachedValue, setCachedValue } from './cache.js'
import { fetchJson, tryFetchJson } from './http.js'

const DAY_MS = 24 * 60 * 60 * 1000

function githubHeaders(token?: string): Record<string, string> {
  return {
    'x-github-api-version': '2022-11-28',
    ...(token ? { authorization: `Bearer ${token}` } : {}),
  }
}

export async function resolveActionSha(
  owner: string,
  repo: string,
  ref: string,
  token?: string,
): Promise<string | undefined> {
  const commit = await tryFetchJson<{ sha: string }>(
    `https://api.github.com/repos/${owner}/${repo}/commits/${encodeURIComponent(ref)}`,
    { headers: githubHeaders(token) },
  )
  return commit?.sha
}

export async function getBranchProtection(
  owner: string,
  repo: string,
  branch: string,
  token: string,
): Promise<unknown | undefined> {
  return tryFetchJson(
    `https://api.github.com/repos/${owner}/${repo}/branches/${encodeURIComponent(branch)}/protection`,
    { headers: githubHeaders(token) },
  )
}

export async function getCodeScanningAnalyses(
  owner: string,
  repo: string,
  token: string,
): Promise<unknown[] | undefined> {
  return tryFetchJson<unknown[]>(
    `https://api.github.com/repos/${owner}/${repo}/code-scanning/analyses`,
    { headers: githubHeaders(token) },
  )
}

export async function getRepoMetadata(
  root: string,
  owner: string,
  repo: string,
  token?: string,
  cachePath = DEFAULT_CACHE_PATH,
): Promise<{ archived?: boolean; default_branch?: string } | undefined> {
  const key = `github:repo:${owner}/${repo}`
  const cached = await getCachedValue<{ archived?: boolean; default_branch?: string }>(root, key, cachePath)
  if (cached) {
    return cached
  }

  const info = await tryFetchJson<{ archived?: boolean; default_branch?: string }>(
    `https://api.github.com/repos/${owner}/${repo}`,
    { headers: githubHeaders(token) },
  )

  if (info) {
    await setCachedValue(root, key, info, DAY_MS, cachePath)
  }

  return info
}

export async function getOpenCriticalIssues(
  root: string,
  owner: string,
  repo: string,
  token?: string,
  cachePath = DEFAULT_CACHE_PATH,
): Promise<number | undefined> {
  const key = `github:issues:${owner}/${repo}:critical`
  const cached = await getCachedValue<number>(root, key, cachePath)
  if (cached !== undefined) {
    return cached
  }

  const response = await fetchJson<{ total_count: number }>(
    `https://api.github.com/search/issues?q=${encodeURIComponent(`repo:${owner}/${repo} is:issue is:open label:critical`)}`,
    { headers: githubHeaders(token) },
  ).catch((error) => {
    if (error instanceof Error && error.message.includes('HTTP 422')) {
      return undefined
    }
    if (error instanceof Error && error.message.includes('HTTP 404')) {
      return undefined
    }
    throw error
  })

  if (!response) {
    return undefined
  }

  await setCachedValue(root, key, response.total_count, DAY_MS, cachePath)
  return response.total_count
}
