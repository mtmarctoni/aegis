import type { AegisConfig, ModuleResult, ProjectEnv } from '../types.js'
import { beginModule, createFinding, finishModule } from '../utils/modules.js'
import { createJsonFileFix, createTextFileFix } from '../utils/fixes.js'
import { DANGEROUS_SCRIPT_PATTERNS } from '../utils/patterns.js'
import { exists } from '../utils/fs.js'
import { extractInstalledVersion, getDirectDependencies, listInstalledPackages, packageSpecLooksPinned } from '../utils/project.js'

export async function runPackageJson(env: ProjectEnv, config: AegisConfig): Promise<ModuleResult> {
  const startTime = beginModule()
  const findings = []
  const installedPackages = await listInstalledPackages(env)
  const packageJson = env.packageJson

  const versionDrift = getDirectDependencies(env).filter(
    (dependency) =>
      (dependency.section === 'dependencies' || dependency.section === 'devDependencies') &&
      !packageSpecLooksPinned(dependency.version),
  )
  if (versionDrift.length > 0) {
    findings.push(
      createFinding(config, 'packagejson', {
        id: 'PJ-001',
        severity: 'warn',
        title: 'Dependency versions are not pinned',
        description: `${versionDrift.length} dependency specifier(s) use ranges instead of exact versions. Pinning versions improves reproducibility and makes malicious upgrades easier to spot.`,
        file: 'package.json',
        fix: createJsonFileFix({
          root: env.root,
          file: 'package.json',
          safe: false,
          summary: 'Pinned package.json dependency ranges to installed versions',
          transform: (content) => {
            for (const section of ['dependencies', 'devDependencies'] as const) {
              const entries = content[section]
              if (!entries || typeof entries !== 'object' || Array.isArray(entries)) {
                continue
              }
              for (const [name, spec] of Object.entries(entries as Record<string, string>)) {
                if (!packageSpecLooksPinned(spec)) {
                  const installed = extractInstalledVersion(name, env, installedPackages)
                  if (installed) {
                    ;(entries as Record<string, string>)[name] = installed
                  }
                }
              }
            }
            return content
          },
        }),
      }),
    )
  }

  if (!packageJson.engines?.node) {
    const target = `>=${env.nodeVersion.replace(/^v/, '').split('.')[0]}.0.0`
    findings.push(
      createFinding(config, 'packagejson', {
        id: 'PJ-002',
        severity: 'warn',
        title: 'No engines.node field is set',
        description: 'Declaring a supported Node.js range helps CI, deployment platforms, and developers converge on a patched runtime.',
        file: 'package.json',
        fix: createJsonFileFix({
          root: env.root,
          file: 'package.json',
          safe: true,
          summary: `Added engines.node=${target} to package.json`,
          transform: (content) => ({
            ...content,
            engines: {
              ...(typeof content.engines === 'object' && !Array.isArray(content.engines) ? content.engines : {}),
              node: target,
            },
          }),
        }),
      }),
    )
  }

  if (!(await exists(`${env.root}/.nvmrc`))) {
    findings.push(
      createFinding(config, 'packagejson', {
        id: 'PJ-003',
        severity: 'warn',
        title: 'No .nvmrc file is present',
        description: 'A checked-in .nvmrc keeps local development and CI aligned on the Node.js runtime version.',
        file: '.nvmrc',
        fix: createTextFileFix({
          root: env.root,
          file: '.nvmrc',
          safe: true,
          summary: 'Created .nvmrc from the current Node.js version',
          createIfMissing: true,
          transform: () => `${env.nodeVersion}\n`,
        }),
      }),
    )
  }

  const dangerousScripts = Object.entries(packageJson.scripts ?? {}).filter(([, script]) =>
    DANGEROUS_SCRIPT_PATTERNS.some((pattern) => pattern.test(script)),
  )
  for (const [name, script] of dangerousScripts) {
    findings.push(
      createFinding(config, 'packagejson', {
        id: 'PJ-004',
        severity: 'error',
        title: `Dangerous npm script pattern in "${name}"`,
        description: `The script "${name}" contains a dangerous execution pattern: ${script}. Review whether it downloads or evaluates remote code.`,
        file: 'package.json',
      }),
    )
  }

  for (const hookName of ['preinstall', 'postinstall']) {
    const script = packageJson.scripts?.[hookName]
    if (script) {
      findings.push(
        createFinding(config, 'packagejson', {
          id: 'PJ-005',
          severity: 'warn',
          title: `${hookName} script is present`,
          description: `${hookName} runs implicitly during installs and is a common supply-chain attack vector. Audit the script contents before trusting it.`,
          file: 'package.json',
        }),
      )
    }
  }

  if (packageJson.private !== true && !Array.isArray(packageJson.files)) {
    findings.push(
      createFinding(config, 'packagejson', {
        id: 'PJ-006',
        severity: 'warn',
        title: 'Publishable package has no files allowlist',
        description: 'Without a files allowlist, npm may publish secrets, fixtures, or development-only files accidentally.',
        file: 'package.json',
        fix: createJsonFileFix({
          root: env.root,
          file: 'package.json',
          safe: true,
          summary: 'Added a minimal files allowlist to package.json',
          transform: (content) => ({
            ...content,
            files: ['dist', 'README.md', 'LICENSE'],
          }),
        }),
      }),
    )
  }

  if (Array.isArray(packageJson.bundledDependencies) && packageJson.bundledDependencies.length > 0) {
    findings.push(
      createFinding(config, 'packagejson', {
        id: 'PJ-007',
        severity: 'info',
        title: 'bundledDependencies is present',
        description: 'Bundled dependencies bypass the registry publication and audit path. Review the bundled dependency contents before publishing.',
        file: 'package.json',
      }),
    )
  }

  if (packageJson.private !== true && typeof packageJson.name === 'string' && packageJson.name.startsWith('@') && !packageJson.publishConfig) {
    findings.push(
      createFinding(config, 'packagejson', {
        id: 'PJ-008',
        severity: 'warn',
        title: 'Scoped package is not marked private',
        description: 'Scoped internal packages are often not meant to be published. Setting private=true prevents accidental npm publish operations.',
        file: 'package.json',
        fix: createJsonFileFix({
          root: env.root,
          file: 'package.json',
          safe: true,
          summary: 'Added private=true to package.json',
          transform: (content) => ({
            ...content,
            private: true,
          }),
        }),
      }),
    )
  }

  return finishModule({ id: 'packagejson', startTime, findings })
}
