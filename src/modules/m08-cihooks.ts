import type { AegisConfig, ModuleResult, ProjectEnv } from "../types.js";
import { beginModule, createFinding, finishModule } from "../utils/modules.js";
import { exists } from "../utils/fs.js";
import { analyzeWorkflowFile } from "../utils/workflows.js";
import { createTextFileFix } from "../utils/fixes.js";

const GITHUB_WORKFLOW_TEMPLATE = `name: CI

on:
  push:
    branches: [main, master]
  pull_request:
    branches: [main, master]

permissions:
  contents: read

jobs:
  ci:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@11bd71901bbe5b1630ceea73d27597364c9af683 # v4.2.2
      - uses: actions/setup-node@1d0ff469b7ec7b3cb9d8673fde0c81c44821de2a # v4.2.0
        with:
          node-version: '20'
          cache: 'npm'

      - name: Install dependencies
        run: npm ci

      - name: Run tests
        run: npm test
`;

const DEPENDABOT_TEMPLATE = `version: 2
updates:
  - package-ecosystem: "npm"
    directory: "/"
    schedule:
      interval: "weekly"
      day: "monday"
    open-pull-requests-limit: 10
`;

export async function runCihooks(
  env: ProjectEnv,
  config: AegisConfig,
): Promise<ModuleResult> {
  const startTime = beginModule();
  const findings: ModuleResult["findings"] = [];

  if (!env.hasGitHubActions) {
    findings.push(
      createFinding(config, "cihooks", {
        id: "CI-001",
        severity: "warn",
        title: "No GitHub Actions workflows were found",
        description:
          "Set up a workflow to run Aegis and your test suite on every push and pull request.",
        fix: createTextFileFix({
          root: env.root,
          file: ".github/workflows/ci.yml",
          safe: true,
          summary: "Created .github/workflows/ci.yml",
          createIfMissing: true,
          transform: () => GITHUB_WORKFLOW_TEMPLATE,
        }),
      }),
    );
  }

  for (const workflowPath of env.workflowPaths) {
    const analysis = await analyzeWorkflowFile(env.root, workflowPath);

    for (const use of analysis.uses.filter((entry) => !entry.pinned)) {
      findings.push(
        createFinding(config, "cihooks", {
          id: "CI-002",
          severity: "error",
          title: `GitHub Action ${use.action}@${use.ref} is not pinned`,
          description:
            "Tag references can be moved by the action author. Pin actions to immutable commit SHAs to make workflow execution reproducible.",
          file: analysis.path,
          line: use.line,
        }),
      );
    }

    if (analysis.hasPullRequestTarget && analysis.checksOutHeadRef) {
      findings.push(
        createFinding(config, "cihooks", {
          id: "CI-003",
          severity: "error",
          title: "Workflow uses pull_request_target with PR head checkout",
          description:
            "Checking out untrusted pull request code in pull_request_target runs that code with elevated repository permissions and secrets.",
          file: analysis.path,
        }),
      );
    }

    for (const secret of analysis.secretsInRun) {
      findings.push(
        createFinding(config, "cihooks", {
          id: "CI-004",
          severity: "error",
          title: `Workflow references secrets directly in run steps`,
          description: `Secret ${secret.secret} is interpolated into a run step. Prefer passing secrets through env: blocks so accidental echoing is easier to spot and control.`,
          file: analysis.path,
          line: secret.line,
        }),
      );
    }

    if (analysis.hasWriteAllPermissions) {
      findings.push(
        createFinding(config, "cihooks", {
          id: "CI-005",
          severity: "warn",
          title: "Workflow permissions are overly broad",
          description:
            "permissions: write-all grants unnecessary repository access. Use the least privilege needed per workflow or job.",
          file: analysis.path,
        }),
      );
    }
  }

  const hasDependabot = await exists(`${env.root}/.github/dependabot.yml`);
  const hasRenovate = await exists(`${env.root}/renovate.json`);
  if (!hasDependabot && !hasRenovate) {
    findings.push(
      createFinding(config, "cihooks", {
        id: "CI-006",
        severity: "warn",
        title: "No dependency update automation is configured",
        description:
          "Dependabot or Renovate should keep dependencies moving so security patches do not stall.",
        fix: createTextFileFix({
          root: env.root,
          file: ".github/dependabot.yml",
          safe: true,
          summary: "Created .github/dependabot.yml",
          createIfMissing: true,
          transform: () => DEPENDABOT_TEMPLATE,
        }),
      }),
    );
  }

  const packageJsonHasHooks =
    Boolean(env.packageJson["simple-git-hooks"]) ||
    Boolean(env.packageJson.husky) ||
    /pre-commit/.test(JSON.stringify(env.packageJson.scripts ?? {}));

  const hasHuskyPrecommit = await exists(`${env.root}/.husky/pre-commit`);

  if (!packageJsonHasHooks && !hasHuskyPrecommit) {
    findings.push(
      createFinding(config, "cihooks", {
        id: "CI-007",
        severity: "info",
        title: "No pre-commit hook is configured",
        description:
          "A fast pre-commit security scan catches lockfile, secret, and SAST regressions before code leaves a developer machine. Consider adding a pre-commit hook to .git/hooks/pre-commit or using a tool like husky.",
        file: "package.json",
      }),
    );
  }

  return finishModule({ id: "cihooks", startTime, findings });
}
