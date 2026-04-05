import type { SecretPattern, SastPattern } from "../types.js";

export const SECRET_PATTERNS: SecretPattern[] = [
  {
    id: "secret-aws-key",
    name: "AWS access key",
    regex: /AKIA[0-9A-Z]{16}/,
    cwe: "CWE-798",
  },
  {
    id: "secret-aws-secret",
    name: "AWS secret key",
    regex: /(?<![A-Za-z0-9])[A-Za-z0-9/+]{40}(?![A-Za-z0-9/+])/,
    cwe: "CWE-798",
  },
  {
    id: "secret-github-pat",
    name: "GitHub personal token",
    regex: /ghp_[A-Za-z0-9]{36}/,
    cwe: "CWE-798",
  },
  {
    id: "secret-github-app",
    name: "GitHub App token",
    regex: /ghs_[A-Za-z0-9]{36}/,
    cwe: "CWE-798",
  },
  {
    id: "secret-npm-token",
    name: "npm auth token",
    regex: /\/\/registry\.npmjs\.org\/:_authToken=\S+/,
    cwe: "CWE-798",
  },
  {
    id: "secret-jwt",
    name: "JWT token",
    regex: /eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/,
    cwe: "CWE-798",
  },
  {
    id: "secret-pem",
    name: "Private key (PEM)",
    regex: /-----BEGIN (?:RSA |EC |DSA )?PRIVATE KEY-----/,
    cwe: "CWE-321",
  },
  {
    id: "secret-ssh-key",
    name: "SSH private key",
    regex: /-----BEGIN OPENSSH PRIVATE KEY-----/,
    cwe: "CWE-321",
  },
  {
    id: "secret-slack-token",
    name: "Slack token",
    regex: /xox[baprs]-[A-Za-z0-9-]{10,}/,
    cwe: "CWE-798",
  },
  {
    id: "secret-stripe-key",
    name: "Stripe API key",
    regex: /(?:sk|pk)_(?:live|test)_[A-Za-z0-9]{24,}/,
    cwe: "CWE-798",
  },
  {
    id: "secret-sendgrid",
    name: "SendGrid API key",
    regex: /SG\.[A-Za-z0-9_-]{22}\.[A-Za-z0-9_-]{43}/,
    cwe: "CWE-798",
  },
  {
    id: "secret-hardcoded-ip",
    name: "Hardcoded public IP",
    regex:
      /(?<![.\d])(?:25[0-5]|2[0-4]\d|[01]?\d\d?)\.(?:25[0-5]|2[0-4]\d|[01]?\d\d?)\.(?:25[0-5]|2[0-4]\d|[01]?\d\d?)\.(?:25[0-5]|2[0-4]\d|[01]?\d\d?)(?![.\d])/,
    cwe: "CWE-312",
  },
  {
    id: "secret-http-url",
    name: "Cleartext HTTP URL",
    regex: /http:\/\/(?!localhost|127\.0\.0\.1|0\.0\.0\.0|::1)[a-zA-Z0-9.-]+/,
    cwe: "CWE-319",
  },
];

export const SAST_PATTERNS: SastPattern[] = [
  {
    id: "sast-eval",
    name: "eval() usage",
    regex: /\beval\s*\(/,
    severity: "error",
    cwe: "CWE-95",
    description:
      "eval() can execute arbitrary code. Replace with JSON.parse() or safer alternatives.",
  },
  {
    id: "sast-new-function",
    name: "new Function() constructor",
    regex: /new\s+Function\s*\(/,
    severity: "error",
    cwe: "CWE-95",
    description:
      "new Function() executes arbitrary strings as code. Refactor to use explicit functions.",
  },
  {
    id: "sast-settimeout-string",
    name: "setTimeout/setInterval with string arg",
    regex: /(?:setTimeout|setInterval)\s*\(\s*["'`]/,
    severity: "warn",
    cwe: "CWE-95",
    description:
      "Passing a string to setTimeout/setInterval is equivalent to eval().",
  },
  {
    id: "sast-shell-injection",
    name: "Possible shell injection",
    regex:
      /(?:exec|execSync|spawn|spawnSync)\s*\(\s*(?:[`'"].*\$\{|.*\+\s*(?:req\.|res\.|body\.|params\.|query\.))/,
    severity: "error",
    cwe: "CWE-78",
    description:
      "String concatenation in shell command execution can allow shell injection.",
  },
  {
    id: "sast-proto-pollution",
    name: "Prototype pollution risk",
    regex:
      /\[(?:req\.|res\.|body\.|params\.|query\.|input\.|data\.)[\w.]+\]\s*=/,
    severity: "warn",
    cwe: "CWE-1321",
    description:
      "Setting a property via user-controlled computed key may allow prototype pollution. Validate or sanitize the key.",
  },
  {
    id: "sast-path-traversal",
    name: "Path traversal risk",
    regex:
      /path\.(?:join|resolve|normalize)\s*\([^)]*(?:req\.|body\.|params\.|query\.)/,
    severity: "error",
    cwe: "CWE-22",
    description:
      "Using user input in path.join/resolve without sanitization can allow directory traversal.",
  },
  {
    id: "sast-redos",
    name: "Potential ReDoS pattern",
    regex: /new RegExp\(.*(?:req\.|body\.|params\.|query\.)/,
    severity: "warn",
    cwe: "CWE-1333",
    description:
      "Building a RegExp from user input can cause catastrophic backtracking (ReDoS).",
  },
  {
    id: "sast-weak-crypto-md5",
    name: "MD5 usage (weak)",
    regex: /createHash\s*\(\s*['"]md5['"]\s*\)/,
    severity: "warn",
    cwe: "CWE-327",
    description:
      "MD5 is cryptographically broken. Use SHA-256 or a password hashing algorithm instead.",
  },
  {
    id: "sast-weak-crypto-sha1",
    name: "SHA-1 usage (weak)",
    regex: /createHash\s*\(\s*['"]sha1['"]\s*\)/,
    severity: "warn",
    cwe: "CWE-327",
    description:
      "SHA-1 is deprecated for security use. Use SHA-256 or stronger.",
  },
  {
    id: "sast-require-dynamic",
    name: "Dynamic require() call",
    regex: /require\s*\(\s*(?!['"`])[^)]+\)/,
    severity: "warn",
    cwe: "CWE-73",
    description:
      "Dynamic require() with a variable can load arbitrary modules. Prefer static imports.",
  },
  {
    id: "sast-node-options-injection",
    name: "NODE_OPTIONS usage",
    regex: /process\.env\.NODE_OPTIONS/,
    severity: "warn",
    cwe: "CWE-94",
    description:
      "NODE_OPTIONS can inject --require flags. Validate or unset this variable at startup.",
  },
];

export const DANGEROUS_SCRIPT_PATTERNS: RegExp[] = [
  /curl\s+.*\s*\|\s*(?:bash|sh|node)/,
  /wget\s+.*\s*-O\s*-\s*\|\s*(?:bash|sh|node)/,
  /\beval\b/,
  /node\s+-e\b/,
];

export const TYPOSQUATTING_TARGETS: string[] = [
  "lodash",
  "express",
  "react",
  "react-dom",
  "axios",
  "moment",
  "chalk",
  "commander",
  "debug",
  "dotenv",
  "mongoose",
  "next",
  "typescript",
  "webpack",
  "babel",
  "eslint",
  "prettier",
  "jest",
  "vitest",
  "vite",
  "rollup",
  "esbuild",
  "tailwindcss",
  "prisma",
  "socket.io",
  "fastify",
  "koa",
  "hapi",
  "sequelize",
  "typeorm",
  "passport",
  "jsonwebtoken",
  "bcrypt",
  "uuid",
  "dayjs",
  "date-fns",
  "zod",
  "yup",
  "joi",
  "async",
  "bluebird",
  "rxjs",
  "ramda",
];

export const SUSPICIOUS_URL_PATTERNS: RegExp[] = [
  /git\+https?:\/\//,
  /git\+ssh:\/\//,
  /resolved:\s*github:/,
  /resolved:\s*gitlab:/,
  /resolved:\s*bitbucket:/,
  /resolved:\s*file:/,
  /resolved:\s*link:/,
];
