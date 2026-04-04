import { writeFile } from 'node:fs/promises'

await writeFile(
  new URL('./dist/cli.js', import.meta.url),
  '#!/usr/bin/env node\nimport "./cli.cjs"\n',
  'utf8',
)
