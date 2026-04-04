import path from 'node:path'

import { readFile } from './fs.js'

export interface WorkflowUse {
  action: string
  ref: string
  line: number
  pinned: boolean
}

export interface WorkflowSecretLeak {
  secret: string
  line: number
}

export interface WorkflowAnalysis {
  path: string
  uses: WorkflowUse[]
  hasPullRequestTarget: boolean
  checksOutHeadRef: boolean
  secretsInRun: WorkflowSecretLeak[]
  hasWriteAllPermissions: boolean
  missingPermissionsBlock: boolean
  raw: string
}

export async function analyzeWorkflowFile(root: string, workflowPath: string): Promise<WorkflowAnalysis> {
  const absolutePath = path.isAbsolute(workflowPath) ? workflowPath : path.resolve(root, workflowPath)
  const raw = await readFile(absolutePath)
  const lines = raw.split(/\r?\n/)
  const uses: WorkflowUse[] = []
  const secretsInRun: WorkflowSecretLeak[] = []
  let hasPullRequestTarget = false
  let checksOutHeadRef = false
  let hasWriteAllPermissions = false
  let missingPermissionsBlock = !/^\s*permissions\s*:/m.test(raw)

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index] ?? ''
    const previousLine = lines[index - 1] ?? ''
    if (/pull_request_target\s*:/.test(line) || /-\s*pull_request_target\b/.test(line)) {
      hasPullRequestTarget = true
    }

    if (/head\.ref/.test(line)) {
      checksOutHeadRef = true
    }

    const usesMatch = line.match(/uses:\s*([^@\s]+)@([^\s#]+)/)
    const action = usesMatch?.[1]
    const ref = usesMatch?.[2]
    if (action && ref) {
      uses.push({
        action,
        ref,
        line: index + 1,
        pinned: /^[0-9a-f]{40}$/i.test(ref),
      })
    }

    if (/permissions:\s*write-all/.test(line)) {
      hasWriteAllPermissions = true
      missingPermissionsBlock = false
    }

    const secretMatch = line.match(/\$\{\{\s*secrets\.([A-Z0-9_]+)\s*\}\}/i)
    const secret = secretMatch?.[1]
    if (secret && (/run\s*:/.test(previousLine) || /run\s*:/.test(line))) {
      secretsInRun.push({ secret, line: index + 1 })
    }
  }

  return {
    path: path.relative(root, absolutePath),
    uses,
    hasPullRequestTarget,
    checksOutHeadRef,
    secretsInRun,
    hasWriteAllPermissions,
    missingPermissionsBlock,
    raw,
  }
}
