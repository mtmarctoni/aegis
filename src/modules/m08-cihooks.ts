import type { AegisConfig, ModuleResult, ProjectEnv } from '../types.js'
import { beginModule, createFinding, finishModule } from '../utils/modules.js'
import { exists } from '../utils/fs.js'
import { analyzeWorkflowFile } from '../utils/workflows.js'

export async function runCihooks(env: ProjectEnv, config: AegisConfig): Promise<ModuleResult> {
  const startTime = beginModule()
  const findings: ModuleResult['findings'] = []

  if (!env.hasGitHubActions) {
    findings.push(
      createFinding(config, 'cihooks', {
        id: 'CI-001',
        severity: 'warn',
        title: 'No GitHub Actions workflows were found',
        description: 'Set up a workflow to run Aegis and your test suite on every push and pull request.',
      }),
    )
  }

  for (const workflowPath of env.workflowPaths) {
    const analysis = await analyzeWorkflowFile(env.root, workflowPath)

    for (const use of analysis.uses.filter((entry) => !entry.pinned)) {
      findings.push(
        createFinding(config, 'cihooks', {
          id: 'CI-002',
          severity: 'error',
          title: `GitHub Action ${use.action}@${use.ref} is not pinned`,
          description: 'Tag references can be moved by the action author. Pin actions to immutable commit SHAs to make workflow execution reproducible.',
          file: analysis.path,
          line: use.line,
        }),
      )
    }

    if (analysis.hasPullRequestTarget && analysis.checksOutHeadRef) {
      findings.push(
        createFinding(config, 'cihooks', {
          id: 'CI-003',
          severity: 'error',
          title: 'Workflow uses pull_request_target with PR head checkout',
          description: 'Checking out untrusted pull request code in pull_request_target runs that code with elevated repository permissions and secrets.',
          file: analysis.path,
        }),
      )
    }

    for (const secret of analysis.secretsInRun) {
      findings.push(
        createFinding(config, 'cihooks', {
          id: 'CI-004',
          severity: 'error',
          title: `Workflow references secrets directly in run steps`,
          description: `Secret ${secret.secret} is interpolated into a run step. Prefer passing secrets through env: blocks so accidental echoing is easier to spot and control.`,
          file: analysis.path,
          line: secret.line,
        }),
      )
    }

    if (analysis.hasWriteAllPermissions) {
      findings.push(
        createFinding(config, 'cihooks', {
          id: 'CI-005',
          severity: 'warn',
          title: 'Workflow permissions are overly broad',
          description: 'permissions: write-all grants unnecessary repository access. Use the least privilege needed per workflow or job.',
          file: analysis.path,
        }),
      )
    }
  }

  const hasDependabot = await exists(`${env.root}/.github/dependabot.yml`)
  const hasRenovate = await exists(`${env.root}/renovate.json`)
  if (!hasDependabot && !hasRenovate) {
    findings.push(
      createFinding(config, 'cihooks', {
        id: 'CI-006',
        severity: 'warn',
        title: 'No dependency update automation is configured',
        description: 'Dependabot or Renovate should keep dependencies moving so security patches do not stall.',
      }),
    )
  }

  const packageJsonHasHooks =
    Boolean(env.packageJson['simple-git-hooks']) ||
    Boolean(env.packageJson.husky) ||
    /pre-commit/.test(JSON.stringify(env.packageJson.scripts ?? {}))

  if (!packageJsonHasHooks) {
    findings.push(
      createFinding(config, 'cihooks', {
        id: 'CI-007',
        severity: 'warn',
        title: 'No pre-commit hook is configured',
        description: 'A fast pre-commit security scan catches lockfile, secret, and SAST regressions before code leaves a developer machine.',
        file: 'package.json',
      }),
    )
  }

  return finishModule({ id: 'cihooks', startTime, findings })
}
