import path from 'node:path'
import readline from 'node:readline/promises'
import { stdin as input, stdout as output } from 'node:process'

import type { Finding, ScanResult } from './types.js'
import { asFileFixAction, simpleDiff } from './utils/fixes.js'
import { exists, readFile, writeFile } from './utils/fs.js'

interface FixLogEntry {
  findingId: string
  summary: string
  file?: string
  diff?: string
}

interface FixLog {
  timestamp: string
  aegisVersion: string
  applied: FixLogEntry[]
  skipped: FixLogEntry[]
  failed: Array<FixLogEntry & { error: string }>
}

const FIX_LOG_PATH = '.aegis/aegis-fix.log'
const FIX_BACKUP_DIR = '.aegis/aegis-fix-backup'

function createFixLogEntry(entry: FixLogEntry): FixLogEntry {
  return {
    findingId: entry.findingId,
    summary: entry.summary,
    ...(entry.file ? { file: entry.file } : {}),
    ...(entry.diff ? { diff: entry.diff } : {}),
  }
}

async function promptUser(question: string): Promise<boolean> {
  const rl = readline.createInterface({ input, output })
  try {
    const answer = await rl.question(question)
    return /^y(es)?$/i.test(answer.trim())
  } finally {
    rl.close()
  }
}

async function backupAffectedFiles(root: string, findings: Finding[]): Promise<void> {
  const uniqueFiles = [...new Set(findings.flatMap((finding) => asFileFixAction(finding.fix)?.files ?? []))]
  for (const file of uniqueFiles) {
    const absolutePath = path.resolve(root, file)
    const backupPath = path.resolve(root, FIX_BACKUP_DIR, file)
    const content = (await exists(absolutePath)) ? await readFile(absolutePath) : ''
    await writeFile(backupPath, content)
  }
}

async function rollbackLastFix(root: string): Promise<void> {
  const logPath = path.resolve(root, FIX_LOG_PATH)
  if (!(await exists(logPath))) {
    throw new Error('No previous aegis fix log found to roll back.')
  }

  const log = JSON.parse(await readFile(logPath)) as FixLog
  for (const entry of [...log.applied].reverse()) {
    if (!entry.file) {
      continue
    }
    const backupPath = path.resolve(root, FIX_BACKUP_DIR, entry.file)
    const destination = path.resolve(root, entry.file)
    if (await exists(backupPath)) {
      await writeFile(destination, await readFile(backupPath))
    }
  }
}

export async function fix(opts: {
  scanResult: ScanResult
  safeOnly: boolean
  dryRun: boolean
  rollback: boolean
}): Promise<void> {
  if (opts.rollback) {
    await rollbackLastFix(opts.scanResult.project.root)
    return
  }

  const fixable = opts.scanResult.findings.filter((finding) => finding.fix)
  const selected = fixable.filter((finding) => (opts.safeOnly ? finding.fix?.safe : true))

  if (opts.dryRun) {
    for (const finding of selected) {
      console.log(`[${finding.id}] ${finding.fix?.summary}`)
    }
    return
  }

  await backupAffectedFiles(opts.scanResult.project.root, selected)
  const log: FixLog = {
    timestamp: new Date().toISOString(),
    aegisVersion: opts.scanResult.version,
    applied: [],
    skipped: [],
    failed: [],
  }

  const safeFixes = selected.filter((finding) => finding.fix?.safe)
  for (const finding of safeFixes) {
    const fileFix = asFileFixAction(finding.fix)
    const file = fileFix?.files[0]
    const absolutePath = file ? path.resolve(opts.scanResult.project.root, file) : undefined
    const before = absolutePath && (await exists(absolutePath)) ? await readFile(absolutePath) : ''
    try {
      await finding.fix?.apply()
      const after = absolutePath && (await exists(absolutePath)) ? await readFile(absolutePath) : ''
      log.applied.push(createFixLogEntry({
        findingId: finding.id,
        summary: finding.fix?.summary ?? '',
        ...(file ? { file } : {}),
        ...(file ? { diff: simpleDiff(file, before, after) } : {}),
      }))
    } catch (error) {
      log.failed.push({
        findingId: finding.id,
        summary: finding.fix?.summary ?? '',
        ...(file ? { file } : {}),
        error: error instanceof Error ? error.message : String(error),
      })
    }
  }

  if (!opts.safeOnly) {
    const unsafeFixes = selected.filter((finding) => !finding.fix?.safe)
    for (const finding of unsafeFixes) {
      const confirmed = await promptUser(`Apply ${finding.id}: ${finding.fix?.summary}? [y/N] `)
      if (!confirmed) {
        const skippedFile = asFileFixAction(finding.fix)?.files[0]
        log.skipped.push(
          skippedFile
            ? createFixLogEntry({
                findingId: finding.id,
                summary: finding.fix?.summary ?? '',
                file: skippedFile,
              })
            : createFixLogEntry({
                findingId: finding.id,
                summary: finding.fix?.summary ?? '',
              }),
        )
        continue
      }

      const fileFix = asFileFixAction(finding.fix)
      const file = fileFix?.files[0]
      const absolutePath = file ? path.resolve(opts.scanResult.project.root, file) : undefined
      const before = absolutePath && (await exists(absolutePath)) ? await readFile(absolutePath) : ''
      try {
        await finding.fix?.apply()
        const after = absolutePath && (await exists(absolutePath)) ? await readFile(absolutePath) : ''
        log.applied.push(createFixLogEntry({
          findingId: finding.id,
          summary: finding.fix?.summary ?? '',
          ...(file ? { file } : {}),
          ...(file ? { diff: simpleDiff(file, before, after) } : {}),
        }))
      } catch (error) {
        log.failed.push({
          findingId: finding.id,
          summary: finding.fix?.summary ?? '',
          ...(file ? { file } : {}),
          error: error instanceof Error ? error.message : String(error),
        })
      }
    }
  }

  await writeFile(path.resolve(opts.scanResult.project.root, FIX_LOG_PATH), `${JSON.stringify(log, null, 2)}\n`)
}
