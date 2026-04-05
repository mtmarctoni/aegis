import path from "node:path";

import type { AegisConfig, ModuleResult, ProjectEnv } from "../types.js";
import { beginModule, createFinding, finishModule } from "../utils/modules.js";
import { appendUniqueLines, createTextFileFix } from "../utils/fixes.js";
import { exists, glob, readFile } from "../utils/fs.js";
import {
  listTrackedFiles,
  matchesIgnorePattern,
  readGitignoreFiles,
  relativeToRoot,
} from "../utils/project.js";
import { SECRET_PATTERNS } from "../utils/patterns.js";

function getScanPaths(config: AegisConfig): string[] {
  const configured = config.modules?.secrets?.options?.scanPaths;
  if (
    Array.isArray(configured) &&
    configured.every((value) => typeof value === "string")
  ) {
    return configured;
  }
  return ["src", "lib", "app", "pages", "components"];
}

function getExcludePaths(config: AegisConfig): string[] {
  const defaults = [
    "**/node_modules/**",
    "**/dist/**",
    "**/build/**",
    "**/.git/**",
    "**/coverage/**",
    "**/fixtures/**",
    "**/*.test.*",
    "**/*.spec.*",
    "**/src/utils/patterns.ts",
    "**/src/modules/m08-cihooks.ts",
    "**/src/modules/m11-repohardening.ts",
  ];
  const configured = config.modules?.secrets?.options?.excludePaths;
  if (
    Array.isArray(configured) &&
    configured.every((value) => typeof value === "string")
  ) {
    return [...new Set([...defaults, ...configured])];
  }
  return defaults;
}

const ENV_GITIGNORE_PATTERNS = [
  ".env",
  ".env.local",
  ".env.*.local",
  ".env.production",
  ".env.development",
];

export async function runSecrets(
  env: ProjectEnv,
  config: AegisConfig,
): Promise<ModuleResult> {
  const startTime = beginModule();
  const findings: ModuleResult["findings"] = [];
  const scanPaths = getScanPaths(config);
  const excludePaths = getExcludePaths(config);

  const sourceFiles = await glob(
    scanPaths.map((scanPath) => `${scanPath.replace(/\/$/, "")}/**/*`),
    {
      cwd: env.root,
      ignore: excludePaths,
    },
  ).catch(() => []);

  for (const file of sourceFiles) {
    const absolutePath = path.resolve(env.root, file);
    const content = await readFile(absolutePath).catch(() => "");
    if (content.includes("\u0000")) {
      continue;
    }
    const lines = content.split(/\r?\n/);
    for (let index = 0; index < lines.length; index += 1) {
      const line = lines[index] ?? "";
      for (const pattern of SECRET_PATTERNS) {
        if (pattern.regex.test(line)) {
          findings.push(
            createFinding(config, "secrets", {
              id: "SS-001",
              severity: "error",
              title: `${pattern.name} detected in source`,
              description: `A value matching the ${pattern.name} pattern was found. Rotate the secret and remove it from the repository history if it is valid.`,
              file,
              line: index + 1,
              cwe: pattern.cwe,
            }),
          );
        }
      }

      const envAccess = line.match(/process\.env\.([A-Z0-9_]+)/g);
      if (
        envAccess &&
        !/(\?\?|\|\||if\s*\(|assertEnv|requiredEnv|zod|joi)/.test(line)
      ) {
        findings.push(
          createFinding(config, "secrets", {
            id: "SS-005",
            severity: "info",
            title: "process.env access lacks an obvious guard",
            description:
              "This environment variable access has no obvious fallback or validation on the same line. Missing env vars often become production-only crashes.",
            file,
            line: index + 1,
          }),
        );
      }
    }
  }

  const trackedEnvFiles = await listTrackedFiles(env.root, [
    ".env",
    ".env.local",
    ".env.*.local",
  ]);
  const firstTrackedEnvFile = trackedEnvFiles[0];
  if (firstTrackedEnvFile) {
    findings.push(
      createFinding(config, "secrets", {
        id: "SS-002",
        severity: "error",
        title: ".env files are tracked in git",
        description: `Tracked env files were found (${trackedEnvFiles.join(", ")}). Move these secrets out of git and remove them from the index with git rm --cached.`,
        file: firstTrackedEnvFile,
        fix: createTextFileFix({
          root: env.root,
          file: ".gitignore",
          safe: true,
          summary: "Added common .env patterns to .gitignore",
          createIfMissing: true,
          transform: (content) =>
            appendUniqueLines(content, ENV_GITIGNORE_PATTERNS),
        }),
      }),
    );
  }

  const gitignoreFiles = await readGitignoreFiles(env.root);
  const missingPatterns = ENV_GITIGNORE_PATTERNS.filter(
    (pattern) =>
      !gitignoreFiles.some(({ content }) =>
        content
          .split(/\r?\n/)
          .some((line) => matchesIgnorePattern(pattern, line)),
      ),
  );

  if (missingPatterns.length > 0) {
    findings.push(
      createFinding(config, "secrets", {
        id: "SS-003",
        severity: "warn",
        title: "Common .env patterns are not ignored",
        description: `The following env file patterns are not covered by .gitignore: ${missingPatterns.join(", ")}.`,
        file: ".gitignore",
        fix: createTextFileFix({
          root: env.root,
          file: ".gitignore",
          safe: true,
          summary: "Added missing .env patterns to .gitignore",
          createIfMissing: true,
          transform: (content) => appendUniqueLines(content, missingPatterns),
        }),
      }),
    );
  }

  const sourceMaps = await glob(
    ["dist/**/*.map", "build/**/*.map", "public/**/*.map"],
    {
      cwd: env.root,
      ignore: ["**/node_modules/**"],
    },
  ).catch(() => []);
  const firstSourceMap = sourceMaps[0];
  if (firstSourceMap) {
    findings.push(
      createFinding(config, "secrets", {
        id: "SS-004",
        severity: "warn",
        title: "Source map files are present in build output",
        description: `Found ${sourceMaps.length} source map file(s) in build output. Shipping source maps can expose proprietary source code to end users.`,
        file: firstSourceMap,
        fix: createTextFileFix({
          root: env.root,
          file: ".gitignore",
          safe: true,
          summary: "Added *.map to .gitignore",
          createIfMissing: true,
          transform: (content) => appendUniqueLines(content, ["*.map"]),
        }),
      }),
    );
  }

  for (const configFile of [".npmrc", ".yarnrc", ".yarnrc.yml"]) {
    const absolutePath = path.resolve(env.root, configFile);
    if (!(await exists(absolutePath))) {
      continue;
    }
    const content = await readFile(absolutePath);
    if (
      /_authToken=(?!\$\{?[A-Z0-9_]+\}?)/i.test(content) ||
      /npmAuthToken:\s*['"]?[A-Za-z0-9_-]{10,}/i.test(content)
    ) {
      findings.push(
        createFinding(config, "secrets", {
          id: "SS-006",
          severity: "error",
          title: `Raw package registry token found in ${configFile}`,
          description:
            "Registry auth tokens should come from environment variables or secret managers instead of checked-in config files.",
          file: configFile,
        }),
      );
    }
  }

  // If no hardcoded secrets found, report a pass
  const hardcodedSecrets = findings.filter(
    (f) => f.id === "SS-001" || f.id === "SS-006",
  );
  if (hardcodedSecrets.length === 0) {
    findings.push(
      createFinding(config, "secrets", {
        id: "SS-000",
        severity: "pass",
        title: "No hardcoded secrets detected",
        description:
          "No API keys, tokens, or credentials were found in source code.",
      }),
    );
  }

  return finishModule({ id: "secrets", startTime, findings });
}
