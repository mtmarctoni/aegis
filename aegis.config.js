/** @type {import('./src/types.js').AegisConfig} */
export default {
  modules: {
    supplychain: {
      enabled: true,
      options: {
        minWeeklyDownloads: 500,
        maxPackageAgeDays: 1,
        checkMaintainerCount: true,
        trustedPackages: ["@clack/prompts", "ini", "typescript", "figures"],
      },
    },
    vulnscan: {
      options: {
        severity: "high",
        databases: ["npm", "osv", "sonatype"],
      },
    },
    secrets: {
      options: {
        scanPaths: ["src", "lib", "app"],
        excludePaths: ["**/*.test.ts", "**/*.spec.ts", "**/fixtures/**"],
      },
    },
    sast: {
      options: {
        scanPaths: ["src", "lib"],
        excludePaths: ["**/*.test.ts"],
      },
    },
    license: {
      options: {
        blocklist: ["GPL-2.0", "GPL-3.0", "AGPL-3.0"],
        allowlist: ["MIT", "Apache-2.0", "ISC", "BSD-2-Clause", "BSD-3-Clause"],
      },
    },
    dephealth: {
      options: {
        abandonedAfterDays: 730,
        sizeAnomalyMultiplier: 5,
      },
    },
    container: {
      enabled: true,
    },
    repohardening: {
      enabled: true,
    },
  },
  scoring: {
    weights: {
      error: 10,
      warn: 3,
      info: 1,
    },
  },
  ignore: [],
  ci: {
    failOnSeverity: "error",
    generateWorkflow: true,
    generateDependabot: true,
  },
};
