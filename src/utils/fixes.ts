import path from "node:path";
import { spawn } from "node:child_process";

import type { FixAction } from "../types.js";
import { exists, readFile, writeFile } from "./fs.js";

export interface FileFixAction extends FixAction {
  files: string[];
}

export function noopRollback(): Promise<void> {
  return Promise.resolve();
}

export function asFileFixAction(
  fix: FixAction | undefined,
): FileFixAction | undefined {
  if (!fix || !("files" in fix)) {
    return undefined;
  }

  return fix as FileFixAction;
}

export function appendUniqueLines(content: string, lines: string[]): string {
  const existing = new Set(
    content
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean),
  );
  const additions = lines.filter((line) => !existing.has(line.trim()));
  if (additions.length === 0) {
    return content;
  }

  const prefix = content.length > 0 && !content.endsWith("\n") ? "\n" : "";
  return `${content}${prefix}${additions.join("\n")}\n`;
}

export function createTextFileFix(options: {
  root: string;
  file: string;
  safe: boolean;
  summary: string;
  createIfMissing?: boolean;
  transform: (content: string) => string;
}): FileFixAction {
  const absolutePath = path.resolve(options.root, options.file);
  return {
    safe: options.safe,
    summary: options.summary,
    files: [options.file],
    async apply() {
      const present = await exists(absolutePath);
      const before = present ? await readFile(absolutePath) : "";
      if (!present && !options.createIfMissing) {
        return;
      }

      const after = options.transform(before);
      if (after !== before) {
        await writeFile(absolutePath, after);
      }
    },
    rollback: noopRollback,
  };
}

export function createJsonFileFix<T extends Record<string, unknown>>(options: {
  root: string;
  file: string;
  safe: boolean;
  summary: string;
  createIfMissing?: boolean;
  transform: (content: T) => T;
}): FileFixAction {
  const absolutePath = path.resolve(options.root, options.file);
  return {
    safe: options.safe,
    summary: options.summary,
    files: [options.file],
    async apply() {
      const present = await exists(absolutePath);
      const before = present
        ? (JSON.parse(await readFile(absolutePath)) as T)
        : ({} as T);
      if (!present && !options.createIfMissing) {
        return;
      }

      const after = options.transform(before);
      await writeFile(absolutePath, `${JSON.stringify(after, null, 2)}\n`);
    },
    rollback: noopRollback,
  };
}

export interface CommandFixAction extends FixAction {
  command: string;
  args: string[];
}

export function createCommandFix(options: {
  root: string;
  command: string;
  args?: string[];
  safe: boolean;
  summary: string;
}): CommandFixAction {
  const args = options.args ?? [];
  return {
    safe: options.safe,
    summary: options.summary,
    command: options.command,
    args,
    async apply() {
      return new Promise((resolve, reject) => {
        const child = spawn(options.command, args, {
          cwd: options.root,
          stdio: "inherit",
        });

        child.on("error", (error) => {
          reject(
            new Error(`Failed to run ${options.command}: ${error.message}`),
          );
        });

        child.on("close", (code) => {
          if (code === 0) {
            resolve();
          } else {
            reject(new Error(`${options.command} exited with code ${code}`));
          }
        });
      });
    },
    rollback: noopRollback,
  };
}

export function simpleDiff(
  file: string,
  before: string,
  after: string,
): string {
  const beforeLines = before.split(/\r?\n/);
  const afterLines = after.split(/\r?\n/);
  const max = Math.max(beforeLines.length, afterLines.length);
  const body: string[] = [`--- ${file}`, `+++ ${file}`];

  for (let index = 0; index < max; index += 1) {
    const oldLine = beforeLines[index];
    const newLine = afterLines[index];
    if (oldLine === newLine) {
      continue;
    }
    if (oldLine !== undefined) {
      body.push(`-${oldLine}`);
    }
    if (newLine !== undefined) {
      body.push(`+${newLine}`);
    }
  }

  return body.join("\n");
}
