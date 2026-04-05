# Conventional Commits Reference

Full guide for writing commit messages. Read this entirely before generating
any commit message.

---

## Anatomy of a commit message

```
<type>[optional scope]: <short description>

[optional body]

[optional footer(s)]
```

### Rules

- Subject line max **72 characters**
- Type and scope lowercase always
- No period at the end of the subject line
- Body and footer separated by blank lines
- Use body to explain **why**, not what (the diff shows the what)

---

## Types — when to use each

### `feat` — new feature

A new capability visible to the user or another developer consuming your code.
Ask: _"Does this add something that didn't exist before?"_

```
feat(auth): add OAuth2 login with Google
feat(api): expose /v2/users/search endpoint
feat(Header): add mobile hamburger menu
```

**Not feat:**

- Refactoring existing functionality (even if it improves it) → `refactor`
- Adding a test for existing code → `test`
- Adding a new internal helper nobody calls yet → debatable, but lean `refactor`

---

### `fix` — bug fix

Corrects something that was broken or behaving incorrectly.
Ask: _"Was there a bug report, test failure, or wrong behavior this addresses?"_

```
fix(auth): handle expired JWT tokens gracefully
fix(Header): dropdown not closing on outside click
fix(api): return 404 instead of 500 for missing user
```

**Not fix:**

- Adding a missing feature (even if it felt broken) → `feat`
- Adjusting a style that looked wrong → `style`
- Updating a flaky test → `test`

---

### `refactor` — code restructuring

Changes that improve internal structure without changing external behavior.
Ask: _"If I delete my tests and run them again, do they still pass?"_

```
refactor(auth): extract token validation into separate service
refactor(api): replace nested callbacks with async/await
refactor(Header): split 400-line component into sub-components
```

**Key distinction from feat/fix:** no new behavior, no bug corrected.
If behavior changes even slightly → it's a `feat` or `fix`.

---

### `style` — formatting only

Whitespace, semicolons, quotes, import ordering, linting fixes.
No logic changes whatsoever.

```
style: fix eslint warnings across auth module
style(Header): reorder imports alphabetically
style: convert tabs to spaces in config files
```

**Not style:**

- Renaming a variable for clarity → `refactor`
- Changing a CSS style that affects layout → `fix` or `feat`

---

### `test` — tests only

Adding, fixing, or restructuring tests. No production code changes.

```
test(auth): add unit tests for token refresh logic
test(api): add integration tests for /users endpoint
test(Header): fix flaky snapshot test
```

---

### `docs` — documentation only

README, JSDoc, inline comments, changelogs, API docs.
No code that runs in production.

```
docs(api): document rate limiting behavior in README
docs(auth): add JSDoc to AuthService methods
docs: update setup instructions for M1 Mac
```

---

### `chore` — maintenance

Everything else that doesn't fit above. Dependency updates, build config,
CI/CD changes, tooling, scaffolding.

```
chore: upgrade Next.js to 14.2
chore(ci): add GitHub Actions workflow for staging deploy
chore: add .editorconfig
chore(deps): bump lodash from 4.17.20 to 4.17.21
```

**Not chore:**

- If the change affects runtime behavior → `fix` or `feat`
- If it's a refactor of build scripts → `refactor` is also acceptable

---

### `perf` — performance improvement

Changes made specifically to improve speed, memory, or efficiency.
Behavior stays the same, just faster.

```
perf(api): add database index on users.email
perf(Header): memoize nav items to prevent re-renders
perf: replace lodash.merge with native Object.assign
```

---

### `ci` — CI/CD only

Changes to GitHub Actions, CircleCI, Jenkinsfile, etc.
Some teams merge this into `chore` — use whichever your team prefers.

```
ci: add lint step to pull request workflow
ci: cache node_modules in GitHub Actions
```

---

### `build` — build system

Changes to build system, bundler config, or development tooling that affects how code is compiled.
Separate from `chore` because build changes can affect the distributed output.

```
build: switch from webpack to vite
build(vite): add bundle analyzer plugin
build: update tsconfig target to ES2022
```

**Not build:**

- Updating dependencies → `chore(deps)`
- CI workflow changes → `ci`

---

### `revert` — reverting a previous commit

Always reference the reverted commit hash using git trailer format.

```
revert: feat(auth): add OAuth2 login with Google

Reverts commit a1b2c3d. OAuth flow was causing session conflicts in Safari.

Refs: a1b2c3d
```

---

## Scopes — how to pick them

Scope is the **area of the codebase** affected. It should be:

- **Consistent** — use the same scope names across the team
- **Specific but not too granular** — `auth` not `authTokenRefreshHelper`
- **Omitted** when the change is truly global (e.g. a root config change)

### Deriving scope from changed files

| Files changed            | Suggested scope                 |
| ------------------------ | ------------------------------- |
| `components/Header/*`    | `Header`                        |
| `app/api/users/*`        | `api` or `users`                |
| `lib/auth/*`             | `auth`                          |
| `prisma/schema.prisma`   | `db` or `schema`                |
| `styles/globals.css`     | `styles`                        |
| `.github/workflows/*`    | `ci`                            |
| `package.json` only      | _(omit scope)_                  |
| Multiple unrelated areas | _(omit scope or split commits)_ |

### Component scopes (React/Vue)

Use the component name as-is with capital letter:

```
feat(Header): ...
fix(UserCard): ...
refactor(Modal): ...
```

---

## Body — when to write one

Write a body when:

- The _why_ is not obvious from the subject
- The change has side effects worth noting
- You're reverting or doing something risky

```
fix(auth): prevent token refresh race condition

Multiple simultaneous requests were triggering parallel refresh attempts,
causing the second request to fail with an invalid token. Now uses a
mutex to ensure only one refresh runs at a time.
```

Skip the body for obvious changes:

```
fix(Header): correct typo in nav label
```

---

## Footer — breaking changes and issue linking

Breaking changes can be indicated in two ways:

**Option 1: `!` after type/scope (preferred for visibility)**

```
feat(api)!: rename /users to /v2/users

Previously /users, now /v2/users. Old endpoint removed.
```

**Option 2: `BREAKING CHANGE:` footer**

```
feat(api): rename /users to /v2/users

BREAKING CHANGE: all clients must update endpoint URLs.
Previously /users, now /v2/users. Old endpoint removed.
```

**Option 3: `BREAKING-CHANGE:` footer (hyphenated variant, synonymous)**

```
feat(api): rename /users to /v2/users

BREAKING-CHANGE: all clients must update endpoint URLs.
```

- `!` in the subject line draws immediate attention to breaking changes
- `BREAKING CHANGE:` triggers a major version bump in semver
- Use git trailer format for other footers: `Closes`, `Fixes`, `Refs`, `Reviewed-by`, `Co-authored-by`

```
feat(auth)!: replace JWT with session cookies

BREAKING CHANGE: clients must handle session-based auth.
API tokens no longer accepted.

Closes: #456
Refs: abc1234
Reviewed-by: @username
```

---

## Quick decision tree

```
Does it add new user-facing or API behavior?
  YES → feat

Does it fix wrong/broken behavior?
  YES → fix

Does it change internal structure without changing behavior?
  YES → refactor

Is it only whitespace / formatting / linting?
  YES → style

Is it only tests?
  YES → test

Is it only documentation?
  YES → docs

Is it dependencies, CI, tooling, config?
  YES → chore or ci

Is it build system / bundler / compile config?
  YES → build

Is it specifically a speed/memory improvement?
  YES → perf
```

---

## Common mistakes

| Wrong                                  | Right                                             | Why                           |
| -------------------------------------- | ------------------------------------------------- | ----------------------------- |
| `fix: added new button`                | `feat(Button): add submit button`                 | Adding = feat, not fix        |
| `feat: fixed crash`                    | `fix(api): handle null response from payment API` | Fixing = fix, not feat        |
| `chore: refactor auth`                 | `refactor(auth): extract token logic`             | Structural change = refactor  |
| `fix: misc cleanup`                    | `style: remove unused imports in auth module`     | Cleanup without logic = style |
| `feat: update deps`                    | `chore: upgrade React to 18.3`                    | Deps = chore                  |
| `fix(components/Header/Nav/Item): ...` | `fix(Header): ...`                                | Scope too granular            |
