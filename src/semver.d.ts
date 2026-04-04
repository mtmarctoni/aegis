declare module 'semver' {
  export function valid(version: string): string | null
  export function maxSatisfying(versions: string[], range: string): string | null
  export function compare(left: string, right: string): number

  const semver: {
    valid: typeof valid
    maxSatisfying: typeof maxSatisfying
    compare: typeof compare
  }

  export default semver
}
