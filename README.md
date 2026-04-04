# Aegis

> Opinionated Node.js security scanner and project hardener.

Aegis runs a suite of security checks across your Node.js project — supply chain hygiene, secrets detection, SAST lite, dependency health, CI configuration, and more — then scores the overall posture so you know exactly where you stand before shipping.

## Features

- **14 independently-configurable security modules** covering lockfiles, `.npmrc`, `package.json`, supply chain, secrets, runtime, vulnerability scanning, CI hooks, SBOM, SAST, repo hardening, container, licenses, and dependency health
- **Auto-fix with rollback** — safe fixes apply automatically; risky ones prompt for confirmation
- **Stable finding IDs** — every check has a stable prefix so you can ignore specific findings in config with expiry dates
- **Offline-first SBOM export** — generates SPDX/cyclonedx from lockfile without hitting the network
- **CI scaffolding** — generates GitHub Actions workflows, Dependabot config, and pre-commit hooks in one command
- **Minimal runtime** — no native binaries, no large dependencies; everything is bundled into a single CLI

## Quick start

```bash
# Install
npm install -g @mtmarctoni/aegis

# Scan the current project
aegis scan

# Fix safe issues automatically
aegis fix --safe-only

# Generate CI workflow and Dependabot config
aegis ci-init

# Export SBOM from last scan
aegis sbom

# Re-render last scan as HTML
aegis report --format html
```

## Configuration

Drop an `aegis.config.js` (or `.ts`) in your project root:

```js
export default {
  modules: {
    secrets: { enabled: true },
    sast: {
      enabled: true,
      options: {
        scanPaths: ['src'],
        excludePaths: ['**/*.test.ts'],
      },
    },
    vulnscan: {
      enabled: true,
      options: {
        severity: 'high',
        databases: ['npm', 'osv'],
      },
    },
  },
  scoring: {
    weights: { error: 10, warn: 3, info: 1 },
    passBonuses: false,
  },
  ignore: [
    { id: 'SS-001', reason: 'false positive in test fixture', expires: '2025-06-01' },
  ],
  ci: {
    failOnSeverity: 'error',
    generateWorkflow: true,
    generateDependabot: true,
  },
}
```

### Module enable/disable

Every module can be toggled individually:

```js
export default {
  modules: {
    container: { enabled: false },
    license: { enabled: false },
  },
}
```

## CLI reference

| Command | Description |
|---|---|
| `aegis scan [options]` | Run all enabled modules |
| `aegis scan --modules secrets,sast` | Run specific modules |
| `aegis scan --format json --output report.json` | JSON output |
| `aegis fix [--safe-only]` | Apply safe fixes automatically |
| `aegis ci-init [--dir .]` | Generate CI scaffolding |
| `aegis report --format html` | Re-render last scan |
| `aegis sbom [--format spdx]` | Export SBOM |

## Finding IDs

All findings have stable IDs so you can ignore false positives in config:

| Module | Prefix | Example |
|---|---|---|
| Lockfile | `LF-` | `LF-003` |
| npmrc | `NR-` | `NR-001` |
| package.json | `PJ-` | `PJ-001` |
| Supply chain | `SC-` | `SC-004` |
| Secrets | `SS-` | `SS-001` |
| Runtime | `RT-` | `RT-005` |
| Vuln scan | `VS-` | `VS-001` |
| CI hooks | `CI-` | `CI-001` |
| SBOM | `SB-` | `SB-001` |
| SAST | `SA-` | `SA-001` |
| Repo hardening | `RH-` | `RH-001` |
| Container | `CO-` | `CO-001` |
| License | `LC-` | `LC-001` |
| Dep health | `DH-` | `DH-001` |

## Development

```bash
git clone https://github.com/mtmarctoni/aegis
cd aegis
npm install
npm run build
npm test
```

Run locally without installing:

```bash
node dist/cli.js scan
# or
npm run dev -- scan
```

## License

MIT
