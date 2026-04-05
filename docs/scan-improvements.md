# AEGIS scan Command - Improvements Tracking

## Status: In Progress

## Bug Fixes

### Fixed: MaxListenersExceededWarning on Parallel Execution

**Location**: `src/reporter.ts`
**Problem**: When running 11 modules in parallel, the spinner created 11+ EventEmitter listeners, exceeding Node's default limit of 10.
**Status**: ✅ FIXED
**Fix**:

- Modified `createLiveReporter()` to detect parallel phase
- Use single progress spinner showing "X done, Y running..." instead of individual spinners
- Modules complete inline with status (✔ clean, ⚠ warnings, ✘ errors)
- Sequential modules still use individual spinners

---

## Issues to Fix

### 1. Sequential Module Execution

**Location**: `src/runner.ts`
**Problem**: All modules run sequentially with `await`. Could be parallelized for independent modules to reduce scan time.
**Priority**: High
**Status**: ✅ COMPLETED
**Implementation**:

- Split modules into PARALLEL_MODULES (11) and SEQUENTIAL_MODULES (3)
- Parallel modules: lockfile, npmrc, packagejson, secrets, cihooks, sast, repohardening, container, runtime, license, dephealth
- Sequential modules: supplychain (npm registry calls), vulnscan (OSV API calls), sbom
- Run all parallel modules with `Promise.all()` first
- Then run sequential modules one-by-one
- Results assembled in MODULE_ORDER for consistent output
  **Bug Fix**: Fixed `MaxListenersExceededWarning` caused by parallel spinners
- Modified `createLiveReporter()` to use single progress spinner for parallel phase
- Shows live progress: "X done, Y running..."
- Sequential modules still use individual spinners

---

### 2. No Caching of Module Results

**Location**: `src/runner.ts`
**Problem**: Each scan re-runs all modules even if nothing changed (except persisted last-scan).
**Priority**: Medium
**Status**: TODO
**Notes**: Could implement incremental scanning with file watching

---

### 3. Missing --watch Mode

**Location**: `src/cli.ts`
**Problem**: No file-watching for rapid feedback during development.
**Priority**: Medium
**Status**: TODO
**Notes**: Similar to `npm run watch` - rerun scan on file changes

---

### 4. Missing --diff Mode

**Location**: `src/cli.ts`, `src/reporter.ts`
**Problem**: Can't compare against a baseline or previous scan.
**Priority**: Medium
**Status**: TODO
**Notes**: Show what changed since last scan

---

### 5. Missing Module Filtering by Severity

**Location**: `src/cli.ts`, `src/runner.ts`
**Problem**: Can't run only modules that check for specific severity levels.
**Priority**: Low
**Status**: TODO
**Notes**: e.g., `--modules errors-only` or `--severity error`

---

### 6. No --quiet or --json-stream

**Location**: `src/cli.ts`, `src/reporter.ts`
**Problem**: Can't easily consume JSON output programmatically without full JSON payload.
**Priority**: Low
**Status**: TODO
**Notes**: Could add NDJSON stream for large outputs

---

### 7. Exit Code is Binary

**Location**: `src/cli.ts`
**Problem**: Only exits 1 or 2; can't distinguish "all errors" vs "some warnings" for CI.
**Priority**: Medium
**Status**: DONE
**Implementation**:

- Added `--exit-code-mode <mode>` flag with values: `simple` (default) | `detailed`
- **Simple mode** (default): Standard pass/fail exit codes
  - `0` = no findings at or above `--fail-on` severity (clean)
  - `1` = findings at or above `--fail-on` severity found
  - `100` = exception/unhandled error
- **Detailed mode**: Weighted exit codes for CI granularity (respects `--fail-on` threshold)
  - `0` = clean (no findings at/above `--fail-on` severity)
  - Exit code = `errors*1 + warnings*10 + infos*100` for findings at/above threshold (capped at 99)
  - `100` = exception/unhandled error
  - Example: `--fail-on warn` with 2 errors + 3 warnings = exit code 32
- Updated all exception handlers to use exit code 100 for consistency

---

### 8. SBOM Module Special-Cased

**Location**: `src/runner.ts:221-240`
**Problem**: SBOM runs last with separate logic; inconsistent handling.
**Priority**: Low
**Status**: TODO
**Notes**: Refactor to be part of normal module flow

---

### 9. No --ci Flag Optimization

**Location**: `src/cli.ts`
**Problem**: Could skip terminal TUI rendering entirely in CI environments.
**Priority**: Medium
**Status**: TODO
**Notes**: Auto-detect CI env or add explicit flag

---

### 10. Config File Discovery is Rigid

**Location**: `src/config.ts:203-204`, `src/cli.ts`
**Problem**: Only checks root for `aegis.config.{js,ts}`, no `--config` flag to specify custom path.
**Priority**: Medium
**Status**: TODO
**Notes**: Add `--config <path>` option

---

## Already Good (Keep)

- Clean CLI interface with commander.js
- Module selection (`-m/--modules`)
- Multiple output formats (terminal/json/html)
- `--fail-on` severity threshold
- `--verbose` flag
- Live progress reporter with spinners
- Configuration system with TS support
- Robust project detection
- Proper error handling and exit codes
