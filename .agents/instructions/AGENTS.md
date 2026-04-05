# Aegis Project Instructions

## Project Overview

**Aegis** is an opinionated Node.js security scanner and project hardener CLI tool. It runs a suite of security checks across Node.js projects and provides actionable findings with auto-fix capabilities.

- **Repository**: https://github.com/mtmarctoni/aegis
- **Package Name**: `@mtmarctoni/aegis`
- **License**: MIT

---

## Tech Stack

| Component       | Technology                               |
| --------------- | ---------------------------------------- |
| Language        | TypeScript 5.9.3                         |
| Runtime         | Node.js >= 20.0.0                        |
| Build Tool      | esbuild (bundled to single CJS file)     |
| Test Runner     | Vitest                                   |
| Package Manager | pnpm (with npm/pnpm lockfiles committed) |

---

## Project Structure

```
aegis/
├── src/
│   ├── cli.ts              # CLI entry point using Commander.js
│   ├── config.ts           # Configuration loading and validation
│   ├── constants.ts        # Project constants
│   ├── detector.ts         # Project environment detection
│   ├── fixer.ts            # Auto-fix logic with rollback support
│   ├── reporter.ts         # Report generation (JSON, HTML, etc.)
│   ├── runner.ts           # Scan orchestration
│   ├── scorer.ts           # Security scoring algorithm
│   ├── types.ts            # TypeScript type definitions
│   ├── semver.d.ts         # Semver module declaration
│   ├── commands/           # CLI command implementations
│   ├── modules/            # 14 security scan modules
│   │   ├── m01-lockfile.ts
│   │   ├── m02-npmrc.ts
│   │   ├── m03-packagejson.ts
│   │   ├── m04-supplychain.ts
│   │   ├── m05-secrets.ts
│   │   ├── m06-runtime.ts
│   │   ├── m07-vulnscan.ts
│   │   ├── m08-cihooks.ts
│   │   ├── m09-sbom.ts
│   │   ├── m10-sast.ts
│   │   ├── m11-repohardening.ts
│   │   ├── m12-container.ts
│   │   ├── m13-license.ts
│   │   └── m14-dephealth.ts
│   └── utils/              # Utility functions
├── templates/              # CI workflow templates
├── tests/                  # Test files
├── dist/                   # Compiled output (bundled CLI)
├── aegis.config.js         # Project's own Aegis config
└── package.json
```

---

## Key Concepts

### Security Modules

14 independently-configurable modules, each with stable finding IDs:

| Module        | Prefix | Description                                  |
| ------------- | ------ | -------------------------------------------- |
| lockfile      | `LF-`  | Lockfile hygiene (exists, integrity, format) |
| npmrc         | `NR-`  | `.npmrc` configuration checks                |
| packagejson   | `PJ-`  | `package.json` security settings             |
| supplychain   | `SC-`  | Supply chain security (lockfile vs manifest) |
| secrets       | `SS-`  | Secrets detection in code                    |
| runtime       | `RT-`  | Node.js runtime configuration                |
| vulnscan      | `VS-`  | Vulnerability scanning (npm audit, OSV)      |
| cihooks       | `CI-`  | CI/CD configuration checks                   |
| sbom          | `SB-`  | SBOM generation validation                   |
| sast          | `SA-`  | Static analysis (regex-based patterns)       |
| repohardening | `RH-`  | Repository security hardening                |
| container     | `CO-`  | Dockerfile security checks                   |
| license       | `LC-`  | License compliance                           |
| dephealth     | `DH-`  | Dependency health metrics                    |

### Finding System

Each finding has:

- **Stable ID** (e.g., `SS-001`, `LF-003`)
- **Severity**: `error` | `warn` | `info` | `pass`
- **Optional FixAction** with `safe` flag, `apply()`, and `rollback()`
- **CWE** and **CVSS** where applicable

### Scoring System

- **Weights**: error=10, warn=3, info=1 (configurable)
- **Grades**: A (90-100), B (80-89), C (70-79), D (60-69), F (<60)

---

## Coding Standards

### TypeScript Configuration

- **Strict mode enabled** with additional checks:
  - `noUncheckedIndexedAccess: true`
  - `exactOptionalPropertyTypes: true`
- **Target**: ES2022
- **Module**: ESNext with bundler resolution

### Code Style

- Use **ES modules** (`"type": "module"` in package.json)
- Prefer `const` and `let` over `var`
- Use explicit return types for public functions
- Prefer `async/await` over raw promises
- Use early returns to reduce nesting
- String literals: use single quotes `'string'`

### Naming Conventions

| Type             | Convention       | Example                   |
| ---------------- | ---------------- | ------------------------- |
| Files            | kebab-case       | `m01-lockfile.ts`         |
| Functions        | camelCase        | `runScan()`               |
| Constants        | UPPER_SNAKE_CASE | `DEFAULT_TIMEOUT`         |
| Types/Interfaces | PascalCase       | `Finding`, `ModuleResult` |
| Enums            | PascalCase       | `Severity`                |

### Module Pattern

Each module follows this pattern:

```typescript
import type { Finding, ModuleResult, ProjectEnv } from "../types.js";

export const id = "moduleid" as const;
export const displayName = "Human Readable Name";

export async function run(
  env: ProjectEnv,
  config?: ModuleConfig,
): Promise<ModuleResult> {
  const findings: Finding[] = [];
  const start = Date.now();

  // ... scanning logic ...

  return {
    id,
    displayName,
    enabled: true,
    findings,
    durationMs: Date.now() - start,
  };
}
```

---

## Build & Development

### Scripts

```bash
# Development (uses tsx for fast reloading)
npm run dev -- scan

# Build (bundles to single CJS file with banner)
npm run build

# Type checking
npm run typecheck

# Tests
npm run test          # Run once
npm run test:watch    # Watch mode

# Self-scanning
npm run scan
npm run fix
npm run ci-init
npm run report
npm run sbom
```

### Build Process

1. **esbuild** bundles `src/cli.ts` to `dist/cli.cjs`
2. **Format**: CommonJS (for single-file distribution)
3. **Target**: Node.js 20
4. **Banner**: `#!/usr/bin/env node` shebang added
5. **postbuild.mjs** creates wrapper `dist/cli.js` for ESM compatibility

### Output Files

- `dist/cli.cjs` - Bundled CJS executable
- `dist/cli.js` - ESM wrapper (entry point)

---

## Configuration

### User Configuration (aegis.config.js/ts)

```typescript
export default {
  modules: {
    secrets: { enabled: true },
    sast: {
      enabled: true,
      options: {
        scanPaths: ["src"],
        excludePaths: ["**/*.test.ts"],
      },
    },
  },
  scoring: {
    weights: { error: 10, warn: 3, info: 1 },
    passBonuses: false,
  },
  ignore: [{ id: "SS-001", reason: "false positive", expires: "2025-06-01" }],
  ci: {
    failOnSeverity: "error",
    generateWorkflow: true,
    generateDependabot: true,
  },
};
```

### Finding Ignore Format

```typescript
interface IgnoreEntry {
  id: string; // Finding ID (e.g., 'SS-001')
  reason: string; // Required explanation
  expires?: string; // ISO date (YYYY-MM-DD)
}
```

---

## Testing

- **Framework**: Vitest
- **Location**: `tests/` directory
- **Globals**: Enabled (`vitest/globals` types)
- **Pattern**: Co-located tests preferred

### Test Patterns

- Test file naming: `*.test.ts` or `*.spec.ts`
- Use descriptive test names: `describe('module', () => { it('should...', ...) })`
- Mock external dependencies (file system, network)

---

## Dependencies

### Production Dependencies

| Package   | Purpose            |
| --------- | ------------------ |
| chalk     | Terminal colors    |
| commander | CLI framework      |
| fast-glob | File globbing      |
| ini       | INI file parsing   |
| js-yaml   | YAML parsing       |
| semver    | Version comparison |
| toml      | TOML parsing       |

### Development Dependencies

| Package    | Purpose              |
| ---------- | -------------------- |
| esbuild    | Bundling             |
| tsx        | TypeScript execution |
| typescript | Type checking        |
| vitest     | Testing              |
| prettier   | Code formatting      |
| @types/\*  | Type definitions     |

---

## Important Implementation Notes

### Security Scanner Architecture

1. **Detection Phase** (`detector.ts`): Analyzes project structure, package manager, monorepo status
2. **Runner Phase** (`runner.ts`): Executes enabled modules in parallel
3. **Each Module**: Returns `ModuleResult` with findings array
4. **Scoring Phase** (`scorer.ts`): Calculates security score and grade
5. **Reporting Phase** (`reporter.ts`): Formats output (console, JSON, HTML)

### Fix System

- Fixes are categorized as `safe` (auto-apply) or unsafe (prompt)
- Each fix includes `apply()` and `rollback()` functions
- Rollback is used when safe fixes fail

### Caching

- Scan results cached in `.aegis-cache.json`
- TTL-based expiration for external data (npm registry, OSV)
- Cache directory configurable via `cacheDir` option

### Finding IDs

Finding IDs are **stable** and **never change**:

- Format: `{PREFIX}-{NNN}` (e.g., `SS-001`, `LF-003`)
- Used for ignoring specific findings in config
- Documented in README's Finding IDs table

---

## Contributing Guidelines

### Adding a New Module

1. Create `src/modules/m{NN}-{name}.ts`
2. Export `id`, `displayName`, and `run()` function
3. Use existing modules as templates
4. Add finding ID prefix to README
5. Add tests in `tests/`
6. Update this file if needed

### Adding New Finding IDs

1. Use the module's prefix (e.g., `SS-` for secrets)
2. Increment sequentially from highest existing ID
3. Document in README Finding IDs table
4. Add to `src/types.ts` if new pattern types needed

### Modifying Existing Modules

- Maintain backward compatibility with finding IDs
- If changing detection logic, ensure finding IDs remain stable
- Update tests to reflect changes

---

## Common Tasks

### Running Aegis Locally

```bash
# After build
node dist/cli.js scan

# During development
npm run dev -- scan

# With specific modules
npm run dev -- scan --modules secrets,sast

# With specific format
npm run dev -- scan --format json
```

### Debugging

- Use `console.error()` for debug output (goes to stderr)
- Scan results go to stdout
- Add `--verbose` flag support where applicable

### Adding New Dependencies

1. `pnpm add <package>` for production
2. `pnpm add -D <package>` for development
3. Update types if needed
4. Run `npm run typecheck`
5. Run `npm run build`
6. Run `npm run test`

---

## Files to Read for Context

When working on specific areas:

| Task            | Key Files                                                      |
| --------------- | -------------------------------------------------------------- |
| New module      | `src/types.ts`, `src/modules/m01-lockfile.ts`, `src/runner.ts` |
| CLI changes     | `src/cli.ts`, `src/commands/`                                  |
| Config system   | `src/config.ts`, `src/types.ts`                                |
| Report formats  | `src/reporter.ts`                                              |
| Fix system      | `src/fixer.ts`                                                 |
| Detection logic | `src/detector.ts`                                              |
| Scoring         | `src/scorer.ts`                                                |

---

## Contact & Resources

- **Repository**: https://github.com/mtmarctoni/aegis
- **Issues**: Use GitHub Issues
- **Documentation**: README.md in project root
