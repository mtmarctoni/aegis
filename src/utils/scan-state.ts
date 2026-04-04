import path from 'node:path'

import { DEFAULT_LAST_SCAN_PATH } from '../constants.js'
import type { ScanResult } from '../types.js'
import { exists, readJSON, writeFile } from './fs.js'

export async function writeLastScan(root: string, result: ScanResult): Promise<void> {
  await writeFile(path.resolve(root, DEFAULT_LAST_SCAN_PATH), `${JSON.stringify(result, null, 2)}\n`)
}

export async function readLastScan(root: string): Promise<ScanResult | undefined> {
  const filePath = path.resolve(root, DEFAULT_LAST_SCAN_PATH)
  if (!(await exists(filePath))) {
    return undefined
  }
  return (await readJSON(filePath)) as ScanResult
}
