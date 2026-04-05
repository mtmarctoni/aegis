import path from "node:path";
import { pathToFileURL } from "node:url";
import { transform } from "esbuild";
import { randomUUID } from "node:crypto";
import { writeFile, unlink } from "node:fs/promises";
import { tmpdir } from "node:os";

import type { AegisConfig, IgnoreEntry, ModuleId, Severity } from "./types.js";
import { exists, readFile } from "./utils/fs.js";

const DEFAULT_CONFIG: AegisConfig = {
  modules: {},
  scoring: {
    weights: {
      error: 10,
      warn: 3,
      info: 1,
    },
    passBonuses: false,
  },
  ignore: [],
  registry: "https://registry.npmjs.org",
  privateRegistry: false,
  cacheDir: ".aegis-cache.json",
  ci: {
    failOnSeverity: "error",
    generateWorkflow: true,
    generateDependabot: true,
  },
};

const ROOT_KEYS = new Set([
  "modules",
  "scoring",
  "ignore",
  "registry",
  "privateRegistry",
  "cacheDir",
  "ci",
]);
const MODULE_IDS: ModuleId[] = [
  "lockfile",
  "npmrc",
  "packagejson",
  "supplychain",
  "secrets",
  "runtime",
  "vulnscan",
  "cihooks",
  "sbom",
  "sast",
  "repohardening",
  "container",
  "license",
  "dephealth",
];
const SEVERITIES: Severity[] = ["error", "warn", "info", "pass"];

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function deepMerge<T>(base: T, override: unknown): T {
  if (!isPlainObject(base) || !isPlainObject(override)) {
    return (override ?? base) as T;
  }

  const output: Record<string, unknown> = { ...base };
  for (const [key, value] of Object.entries(override)) {
    // Guard against prototype pollution
    if (key === "__proto__" || key === "constructor" || key === "prototype") {
      continue;
    }
    const current = output[key];
    if (isPlainObject(current) && isPlainObject(value)) {
      output[key] = deepMerge(current, value);
    } else {
      output[key] = value;
    }
  }

  return output as T;
}

async function loadTypeScriptConfig(filePath: string): Promise<unknown> {
  const source = await readFile(filePath);

  // Use esbuild to safely transpile TypeScript to JavaScript
  // instead of using the Function constructor which executes arbitrary code
  const result = await transform(source, {
    loader: "ts",
    format: "esm",
    platform: "node",
    target: "node20",
  });

  // Write transpiled code to a temp file and import it
  const tempFile = path.join(tmpdir(), `aegis-config-${randomUUID()}.mjs`);
  await writeFile(tempFile, result.code, "utf8");

  try {
    const imported = await import(pathToFileURL(tempFile).href);
    return imported.default ?? imported;
  } finally {
    // Clean up temp file
    await unlink(tempFile).catch(() => {});
  }
}

async function importConfigFile(filePath: string): Promise<unknown> {
  if (filePath.endsWith(".ts")) {
    return loadTypeScriptConfig(filePath);
  }

  const imported = await import(pathToFileURL(filePath).href);
  return "default" in imported ? imported.default : imported;
}

function validateIgnoreEntries(ignore: unknown): IgnoreEntry[] {
  if (ignore === undefined) {
    return [];
  }
  if (!Array.isArray(ignore)) {
    throw new Error('Config field "ignore" must be an array');
  }

  return ignore.map((entry, index) => {
    if (!isPlainObject(entry)) {
      throw new Error(`Config ignore[${index}] must be an object`);
    }

    const id = entry.id;
    const reason = entry.reason;
    const expires = entry.expires;
    if (typeof id !== "string" || !/^(?:M\d{2}|[A-Z]{2})-\d{3}$/.test(id)) {
      throw new Error(`Config ignore[${index}] has invalid id: ${String(id)}`);
    }
    if (typeof reason !== "string" || reason.trim().length === 0) {
      throw new Error(
        `Config ignore[${index}] must include a non-empty reason`,
      );
    }
    if (expires !== undefined && typeof expires !== "string") {
      throw new Error(
        `Config ignore[${index}] expires must be an ISO date string`,
      );
    }

    return {
      id,
      reason,
      ...(typeof expires === "string" ? { expires } : {}),
    };
  });
}

function validateConfigShape(config: unknown): asserts config is AegisConfig {
  if (!isPlainObject(config)) {
    throw new Error("Aegis config must export an object");
  }

  for (const key of Object.keys(config)) {
    if (!ROOT_KEYS.has(key)) {
      console.warn(`Unknown config key: ${key}`);
    }
  }

  if (config.modules !== undefined) {
    if (!isPlainObject(config.modules)) {
      throw new Error('Config field "modules" must be an object');
    }

    for (const key of Object.keys(config.modules)) {
      if (!MODULE_IDS.includes(key as ModuleId)) {
        console.warn(`Unknown module config key: ${key}`);
      }
    }
  }

  if (config.scoring !== undefined) {
    if (!isPlainObject(config.scoring)) {
      throw new Error('Config field "scoring" must be an object');
    }
    const weights = config.scoring.weights;
    if (weights !== undefined) {
      if (!isPlainObject(weights)) {
        throw new Error("Config scoring.weights must be an object");
      }
      for (const key of Object.keys(weights)) {
        if (!SEVERITIES.includes(key as Severity)) {
          console.warn(`Unknown scoring weight key: ${key}`);
        }
      }
    }
  }

  if (config.ci !== undefined && !isPlainObject(config.ci)) {
    throw new Error('Config field "ci" must be an object');
  }
}

export async function loadConfig(root = process.cwd()): Promise<AegisConfig> {
  const jsPath = path.resolve(root, "aegis.config.js");
  const tsPath = path.resolve(root, "aegis.config.ts");

  let userConfig: unknown = {};
  if (await exists(jsPath)) {
    userConfig = await importConfigFile(jsPath);
  } else if (await exists(tsPath)) {
    userConfig = await importConfigFile(tsPath);
  }

  validateConfigShape(userConfig);

  const merged = deepMerge(DEFAULT_CONFIG, userConfig);
  merged.ignore = validateIgnoreEntries(merged.ignore);

  return merged;
}

export { DEFAULT_CONFIG };
