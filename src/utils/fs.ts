import { mkdir, readFile as fsReadFile, readdir as fsReaddir, stat, writeFile as fsWriteFile } from 'node:fs/promises'
import path from 'node:path'

import fastGlob from 'fast-glob'

export async function readFile(filePath: string): Promise<string> {
  return fsReadFile(filePath, 'utf8')
}

export async function readJSON(filePath: string): Promise<unknown> {
  return JSON.parse(await readFile(filePath)) as unknown
}

export async function writeFile(filePath: string, content: string): Promise<void> {
  await mkdir(path.dirname(filePath), { recursive: true })
  await fsWriteFile(filePath, content, 'utf8')
}

export async function exists(filePath: string): Promise<boolean> {
  try {
    await stat(filePath)
    return true
  } catch {
    return false
  }
}

export async function readdir(dirPath: string): Promise<string[]> {
  return fsReaddir(dirPath)
}

export async function glob(
  pattern: string | string[],
  options: { cwd: string; ignore?: string[] },
): Promise<string[]> {
  return fastGlob(pattern, {
    cwd: options.cwd,
    onlyFiles: true,
    dot: true,
    ...(options.ignore ? { ignore: options.ignore } : {}),
  })
}
