import { mkdir, rename, writeFile as fsWriteFile } from 'node:fs/promises'
import path from 'node:path'

import { DEFAULT_CACHE_PATH } from '../constants.js'
import type { CacheEntry } from '../types.js'
import { exists, readFile } from './fs.js'

type CacheStore = Record<string, CacheEntry<unknown>>

const pendingWrites = new Map<string, Promise<void>>()

function resolveCachePath(root: string, cachePath: string): string {
  return path.resolve(root, cachePath)
}

async function readCacheStore(root: string, cachePath = DEFAULT_CACHE_PATH): Promise<CacheStore> {
  const absolutePath = resolveCachePath(root, cachePath)
  if (!(await exists(absolutePath))) {
    return {}
  }

  try {
    const raw = JSON.parse(await readFile(absolutePath)) as unknown
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      return {}
    }

    return raw as CacheStore
  } catch {
    return {}
  }
}

async function writeCacheStore(root: string, cachePath: string, store: CacheStore): Promise<void> {
  const absolutePath = resolveCachePath(root, cachePath)
  const directory = path.dirname(absolutePath)
  const tempPath = `${absolutePath}.${process.pid}.${Date.now()}.${Math.random().toString(16).slice(2)}.tmp`
  await mkdir(directory, { recursive: true })
  await fsWriteFile(tempPath, JSON.stringify(store, null, 2), 'utf8')
  await rename(tempPath, absolutePath)
}

async function withWriteLock(root: string, cachePath: string, action: () => Promise<void>): Promise<void> {
  const absolutePath = resolveCachePath(root, cachePath)
  const previous = pendingWrites.get(absolutePath) ?? Promise.resolve()
  const current = previous.catch(() => undefined).then(action)
  pendingWrites.set(absolutePath, current)

  try {
    await current
  } finally {
    if (pendingWrites.get(absolutePath) === current) {
      pendingWrites.delete(absolutePath)
    }
  }
}

export async function getCachedValue<T>(
  root: string,
  key: string,
  cachePath = DEFAULT_CACHE_PATH,
): Promise<T | undefined> {
  const store = await readCacheStore(root, cachePath)
  const entry = store[key] as CacheEntry<T> | undefined
  if (!entry) {
    return undefined
  }

  if (Date.now() - entry.timestamp > entry.ttlMs) {
    return undefined
  }

  return entry.data
}

export async function setCachedValue<T>(
  root: string,
  key: string,
  data: T,
  ttlMs: number,
  cachePath = DEFAULT_CACHE_PATH,
): Promise<void> {
  await withWriteLock(root, cachePath, async () => {
    const store = await readCacheStore(root, cachePath)
    store[key] = {
      timestamp: Date.now(),
      ttlMs,
      data,
    }
    await writeCacheStore(root, cachePath, store)
  })
}
