import path from 'node:path'

function derivePackageRoot(): string {
  if (typeof __dirname !== 'undefined') {
    return path.basename(__dirname) === 'dist' ? path.resolve(__dirname, '..') : path.resolve(__dirname, '../..')
  }

  const entrypoint = process.argv[1]
  if (entrypoint) {
    const entryDir = path.dirname(path.resolve(entrypoint))
    const dirName = path.basename(entryDir)
    if (dirName === 'dist' || dirName === 'src') {
      return path.resolve(entryDir, '..')
    }
  }

  return process.cwd()
}

const packageRoot = derivePackageRoot()

export function resolvePackagePath(relativePath: string): string {
  return path.resolve(packageRoot, relativePath)
}
