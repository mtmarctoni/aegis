import path from "node:path";

import type { AegisConfig, ModuleResult, ProjectEnv } from "../types.js";
import { beginModule, createFinding, finishModule } from "../utils/modules.js";
import { createTextFileFix } from "../utils/fixes.js";
import {
  getBranchProtection,
  getCodeScanningAnalyses,
  getRepoMetadata,
} from "../utils/github.js";
import { exists } from "../utils/fs.js";
import { parseGitHubRepo } from "../utils/project.js";
import { analyzeWorkflowFile } from "../utils/workflows.js";

const CODEOWNERS_TEMPLATE = `# CODEOWNERS defines who must review changes to specific files/paths.
# GitHub will automatically request reviews from these owners on PRs.
# Replace @your-username with your GitHub username or team.

# Default owner for all code
* @your-username

# Examples (uncomment and customize as needed):
# /src/auth/ @security-team
# /src/payments/ @payments-team
# *.config.js @devops-team
# /docs/ @docs-team
`;
const SECURITY_MD_TEMPLATE = `# Security Policy\n\n## Reporting a vulnerability\n\nPlease report suspected vulnerabilities privately to the maintainers before opening a public issue. Include reproduction steps, impact, and any proposed mitigations if available.\n`;

const DEPENDABOT_TEMPLATE = `version: 2
updates:
  - package-ecosystem: "npm"
    directory: "/"
    schedule:
      interval: "weekly"
      day: "monday"
    open-pull-requests-limit: 10
`;

export async function runRepohardening(
  env: ProjectEnv,
  config: AegisConfig,
): Promise<ModuleResult> {
  const startTime = beginModule();
  const findings = [];

  const codeownersExists =
    (await exists(path.resolve(env.root, ".github/CODEOWNERS"))) ||
    (await exists(path.resolve(env.root, "CODEOWNERS")));
  if (!codeownersExists) {
    findings.push(
      createFinding(config, "repohardening", {
        id: "RH-001",
        severity: "warn",
        title: "No CODEOWNERS file was found",
        description:
          "CODEOWNERS ensures sensitive paths always receive review from the right maintainers.",
        file: ".github/CODEOWNERS",
        fix: createTextFileFix({
          root: env.root,
          file: ".github/CODEOWNERS",
          safe: true,
          summary: "Created a CODEOWNERS template",
          createIfMissing: true,
          transform: () => CODEOWNERS_TEMPLATE,
        }),
      }),
    );
  }

  const securityExists =
    (await exists(path.resolve(env.root, "SECURITY.md"))) ||
    (await exists(path.resolve(env.root, ".github/SECURITY.md")));
  if (!securityExists) {
    findings.push(
      createFinding(config, "repohardening", {
        id: "RH-002",
        severity: "warn",
        title: "No SECURITY.md file was found",
        description:
          "A published security policy tells researchers how to disclose vulnerabilities privately and responsibly.",
        file: "SECURITY.md",
        fix: createTextFileFix({
          root: env.root,
          file: "SECURITY.md",
          safe: true,
          summary: "Created a SECURITY.md template",
          createIfMissing: true,
          transform: () => SECURITY_MD_TEMPLATE,
        }),
      }),
    );
  }

  for (const workflowPath of env.workflowPaths) {
    const analysis = await analyzeWorkflowFile(env.root, workflowPath);
    if (analysis.hasPullRequestTarget && analysis.checksOutHeadRef) {
      findings.push(
        createFinding(config, "repohardening", {
          id: "RH-003",
          severity: "error",
          title: "pull_request_target workflow checks out untrusted PR code",
          description:
            "This GitHub Actions pattern grants repository permissions and secrets to code from a forked pull request.",
          file: analysis.path,
        }),
      );
    }

    for (const action of analysis.uses.filter((use) => !use.pinned)) {
      findings.push(
        createFinding(config, "repohardening", {
          id: "RH-004",
          severity: "error",
          title: `Workflow action ${action.action}@${action.ref} is not pinned`,
          description:
            "Pin workflow actions to immutable SHAs so upstream tag moves cannot alter CI behavior silently.",
          file: analysis.path,
          line: action.line,
        }),
      );
    }

    if (analysis.missingPermissionsBlock) {
      findings.push(
        createFinding(config, "repohardening", {
          id: "RH-008",
          severity: "error",
          title: "Workflow is missing an explicit permissions block",
          description:
            "Set permissions: read-all by default and grant narrow writes only where needed.",
          file: analysis.path,
        }),
      );
    }
  }

  const hasDependabot =
    (await exists(path.resolve(env.root, ".github/dependabot.yml"))) ||
    (await exists(path.resolve(env.root, "renovate.json")));
  if (!hasDependabot) {
    findings.push(
      createFinding(config, "repohardening", {
        id: "RH-007",
        severity: "warn",
        title: "No automated dependency update config was found",
        description:
          "Dependabot or Renovate should be enabled so security updates do not stall indefinitely.",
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

  const repo =
    parseGitHubRepo(env.remoteOrigin) ??
    parseGitHubRepo(env.packageJson.repository);
  const token = process.env.GITHUB_TOKEN;
  if (!repo || !token) {
    findings.push(
      createFinding(config, "repohardening", {
        id: "RH-005",
        severity: "info",
        title: "Branch protection check was skipped",
        description:
          "Set GITHUB_TOKEN and ensure the repository has a GitHub remote so branch protection can be verified automatically.",
      }),
    );
    findings.push(
      createFinding(config, "repohardening", {
        id: "RH-006",
        severity: "info",
        title: "Code scanning check was skipped",
        description:
          "Set GITHUB_TOKEN and a GitHub repository remote so Aegis can verify whether CodeQL or another code scanning setup is enabled.",
      }),
    );
    return finishModule({ id: "repohardening", startTime, findings });
  }

  const repoMeta = await getRepoMetadata(
    env.root,
    repo.owner,
    repo.repo,
    token,
    config.cacheDir,
  );
  const defaultBranch = repoMeta?.default_branch ?? "main";
  const branchProtection = await getBranchProtection(
    repo.owner,
    repo.repo,
    defaultBranch,
    token,
  );
  if (!branchProtection) {
    findings.push(
      createFinding(config, "repohardening", {
        id: "RH-005",
        severity: "info",
        title: "Default branch protection is not configured",
        description: `No branch protection settings were found for ${defaultBranch}. Require pull request reviews and status checks on your default branch.`,
      }),
    );
  }

  const codeScanning = await getCodeScanningAnalyses(
    repo.owner,
    repo.repo,
    token,
  );
  if (!codeScanning || codeScanning.length === 0) {
    findings.push(
      createFinding(config, "repohardening", {
        id: "RH-006",
        severity: "info",
        title: "Code scanning is not enabled",
        description:
          "Enable GitHub code scanning or CodeQL so static security analysis runs continuously in the repository.",
      }),
    );
  }

  return finishModule({ id: "repohardening", startTime, findings });
}
