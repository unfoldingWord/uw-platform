# AGENTS.md

Rules for anyone, human or agent, changing this repository. Read this whole file before your first edit. Work lands on `develop`, pushed straight there or through a pull request; an issue is optional. Every rule here exists because an agent without it will take the shortcut it describes. What each document is for, and the rules for keeping them, are in [`README.md`](README.md).

## 1. Fixed decisions

These are settled. Work inside them; changing one is an architecture change (section 9).

| Concern | Decision |
|---|---|
| Language | TypeScript, `strict: true`, no `any`, no `// @ts-ignore`; Rust only in the desktop shell, `apps/uw-desktop/src-tauri`, under a strict clippy (ADR 0068) |
| Platform | Cloudflare Workers: `uw-platform` (Hono SSR and islands, command API, MCP surface, live hub, Cloudflare Workflows, crons) and `uw-ingest` (webhooks). Postgres (AWS Aurora) through Hyperdrive, reached over a Cloudflare Tunnel and a Workers VPC service. Declared in `infra/`, never clicked |
| Shape | Ports and adapters. The harness kernel is pure TypeScript in `packages/harness`, reached only through ports, the database included. Every port has a platform adapter and a test adapter; the sim drives the kernel in Node (ADR 0001) |
| Words | "Kernel" is the pure core. "Engine" means only the code behind the model-vendor seam |
| Agent boundary | Agents reach the platform only through the MCP surface serving the verb registry; approve, merge, deploy, publish and advance do not exist as verbs (ADR 0002) |
| The gate | Ship exits only on human approval, enforced by a Postgres check constraint; the ship rule is a pure function over GitHub facts, risk tier and the approver's principal (ADR 0003) |
| Truth | `harness_events` is append-only and the source of truth; state is a fold; replay equals record (ADR 0004) |
| Unattended work | Runs only on a delegation, on every host (ADR 0005) |
| Hosts, engines, billing | Two hosts, one verb registry, six engines each in its own directory, billing by host (ADR 0006) |
| Schema | Drizzle in `packages/db/schema.ts` is the only schema; it re-exports one `packages/db/schema-<domain>.ts` file per domain so no file passes 500 lines; migrations in `packages/db/migrations/`; every table declares `classification` and `offline_eligibility` |
| Authorization | `role_grants` with `admin | editor | viewer` at `org` or `jd_area` scope, one `can(actor, verb, resource)`, a principal minted at the edge on every request. A grant on an area reads only that area (ADR 0015); a restricted row or property is read by its declared rule (ADR 0017, ADR 0024); a credential answers its four capabilities and never `read` (ADR 0018). The harness derives from this and adds nothing beside it |
| Conventions | PRD section 2: dates `YYYY-MM-DD` through one `formatDate`/`parseDate` pair, money in integer minor units, UUID ids with slugs, Zod at every boundary |
| Contracts | `packages/contracts` publishes commands, events, outcomes and the verb registry as Zod, one live version, golden fixtures, a conformance test |
| Design | Tailwind 4 over one token system in `packages/ui/tokens/*.css`, generated from the brand colours and locked: the token scales are the whole Tailwind theme, spacing included, and an arbitrary value fails the build; light and dark follow the system setting with a persisted override; Kindle orange marks a human action and nothing else (ADR 0007, ADR 0011). Screens follow the design system in `design-system/` (ADR 0029): the prototype's frame (ADR 0014) around a calm page, five page shapes, controls revealed on intent and editing in place, its values snapped to the token scales |
| Package manager | pnpm workspaces, Node 22 |
| Toolchain | ESLint flat config with fitness functions, Prettier, Vitest on the Workers pool, dependency-cruiser, knip, Husky, `pnpm audit` |
| Tests | Vitest. Scenarios in `sim/scenarios/` and tests at each module's interface, named for what they prove, one contract test per port run against every adapter, and the tests only separate connections can prove on a Postgres service container in CI (PRD DX-6). No test needs a live account or a secret (PRD DX-8) |
| Typecheck, lint and format | `pnpm check` (typecheck), `pnpm lint`, `pnpm format:check`; the full chain is `pnpm verify`; CI runs the same checks as separate jobs, and also the dependency audit (`pnpm audit:prod`, `pnpm audit:all`) |
| Code comments | None. Meaning lives in names, types, tests and `docs/`, never in a comment |
| File length | Under 500 lines; functions under 50 |
| Commits | Conventional Commits; the agent as author, per `unfoldingWord/uw-dev-skills`, and an attribution footer is allowed; hooks always pass; `--no-verify` unused |

## 2. The cockpit

The commands a worker drives the system with. `pnpm verify` runs the whole chain, including `pnpm walk:all` and `pnpm sim:all`.

```
pnpm sim -- <scenario>     run one scenario; print the event log and the folded state
pnpm sim -- all            every scenario
pnpm walk -- <template>    every path from Package to an external effect, and the gate each crosses
pnpm check                 typecheck
pnpm lint                  lint
pnpm format:check          format
pnpm verify                the whole chain CI runs, except the dependency audit
pnpm desktop:check         the desktop app's Rust shell: cargo fmt, a strict clippy, cargo test (not in verify; the Desktop workflow runs it)
pnpm db:generate           generate a migration from the schema
pnpm db:migrate            apply migrations to the target in DATABASE_URL
```

Start from the sim. A deployed Worker is for three things: platform adapters, rendering, and the tests only real infrastructure can prove. If a question can be answered by a scenario or an event log, it is answered there first.

## 3. The contract

A coding agent optimizes for what fits in its context. Left alone it will:

- copy the nearest working pattern;
- edit the file already open;
- choose the shortest path that compiles;
- avoid deleting code whose callers are not visible;
- follow the requested implementation even when it conflicts with a system invariant;
- claim a verification it did not perform;
- reach for staging when the sim would have answered;
- add a route, a tool or a column that quietly widens what an agent identity can do.

These behaviors are predictable inputs. The repository is shaped so that the conventional path is also the shortest one. Five rules carry that shape.

## 4. The five rules

### Rule 1. The conventional path requires fewer decisions than a shortcut

Every kind of work has one template. Copy the template, fill the blanks, stop.

- New kernel module: a function on the module's interface in `packages/harness`, a test at that interface, a scenario for the behaviour.
- New port: `packages/harness/ports.ts`, then the platform adapter in `apps/uw-platform/ports/`, the test adapter in `sim/adapters/` and the port's contract suite in `packages/harness/port-contracts/` with a contract test beside each adapter, together, never one without the others. A port whose service is built in a later step gets a platform adapter that is not wired, and its contract test proves that.
- New event: the enum in `packages/contracts`, its fixtures, and the folds that should count it.
- New verb: the registry in `packages/contracts`, the MCP handler, the persona toolsets that may hold it.
- New engine: a directory under `apps/uw-platform/engines/<key>/`; the vendor SDK imported there and nowhere else.
- New validator or connector: a registry entry and a handler; a stage row picks it by key.
- New table or column: the `packages/db/schema-<domain>.ts` file for its domain (`schema.ts` itself holds the harness tables) with its classification, and a migration.
- New command: `packages/contracts`, the Hono route with `can()`, a scenario.
- New screen: a route, an entry in `apps/uw-platform/views/registry.ts`, a test that renders it, tokens only. An island only for behaviour the server cannot render.
- New word: `CONTEXT.md` first.
- New feature or changed behaviour: its section of `docs/PRD.md`, and `docs/architecture.md` where the shape changes, in the same pull request as the code.

If the work does not fit a template, choose the nearest one, say which and why in the pull request description, and continue. Do not improvise silently.

### Rule 2. Forbidden dependencies fail mechanically

The build enforces these. A violation is a red build, not a judgment call.

- `packages/harness/*` imports nothing from Workers, Drizzle, a vendor SDK or the network. It is pure TypeScript and runs in plain Node. This is what lets the sim exist.
- `packages/contracts/*` and `packages/db/*` import nothing from `apps/*`.
- A vendor SDK (`@anthropic-ai/*`, `openai`, OpenRouter) is imported only inside `apps/uw-platform/engines/<key>/`.
- The kernel reaches Postgres only through a port. `packages/db/store` holds the one Drizzle implementation of the Store and Grants ports, which the platform adapter and the sim's test adapter both bind, because both must run the same queries (PRD DX-2).
- A platform module under `apps/` queries Postgres with Drizzle directly, and only in its own data files: a file imports Drizzle or the schema only inside a module that declares the tables it owns (`export const owns`), and never in a route or handler file, a component, a view, an island or any file that imports Hono. Other code calls the module's functions. A module writes only the tables it owns (Rule 3) and may read another module's tables in a join. `apps/uw-platform/database.ts` opens the connection, and test support under a `testing/` directory is exempt (`tools/architecture/data-files.test.ts`).
- Application code reaches GitHub, a model, the hub or a notifier only through a port; nothing outside `apps/uw-platform`, `sim/adapters` and `packages/db/store` implements a port.
- No route, tool handler or Cloudflare Workflow step reachable by an agent identity writes `gate_decisions` or `harness_stages`. The one exception is `gate_decisions` written by the delegated Ship exit section 10 names; `harness_stages` has none.
- Islands never call the kernel directly; they call the command API.
- `sim/*` imports `packages/harness`, `packages/contracts`, `packages/db` and the Node built-ins `node:fs`, `node:fs/promises`, `node:path`, `node:url`, `node:process`, `node:assert` and `node:assert/strict`, its tests also Vitest, and nothing else. `node:os` and `node:child_process` appear only in sim tests, `sim/cli` and `sim/runner`. It imports `packages/db` because the Store test adapter runs the real migrations on an embedded Postgres (PRD DX-2), and never imports Drizzle or PGlite itself.
- A port's contract suite lives in `packages/harness/port-contracts/`; those files are the only non-test harness code that imports Vitest, and no non-test file in `apps/`, `sim/` or `packages/` imports them.

Enforced by dependency-cruiser, ESLint `no-restricted-imports` and `no-restricted-globals`, a tsconfig for `packages/harness` with no Workers types, the data-file test and the static route test. When you hit the wall, the fix is to move the code, not to relax the rule.

### Rule 3. Every durable value has one obvious writer

A durable value is anything in Postgres.

- Each table is written by exactly one module; `harness_events` is append-only and the database refuses UPDATE and DELETE on it.
- Every other module reads through the owner's exported functions.
- The writer exports an `owns` constant listing every table it owns; a check fails on any table claimed twice or written elsewhere.
- A kernel table is written through its Store gateway's `write` half (`tx.<table>.write.*`), named after the table's Drizzle export; only the table's owner module calls it, and `tools/architecture/owners.test.ts` treats that call as a write.
- `gate_decisions` is written only by the gate command, only for a human principal, inside a transaction that locks and re-reads the approver's grants, and by the delegated Ship exit section 10 names.

### Rule 4. New work adds isolated files rather than branches in shared roots

Adding a persona, an engine, a validator, a connector or a screen means adding a folder or a registry row, and touching shared roots only at reserved discovery points.

- Discovery is by registry, never by editing a switch. An `if (engineName)` or `if (personaName)` branch in shared code is the smell this rule forbids.
- The shared roots are `packages/db/schema.ts`, `packages/db/schema-*.ts`, `packages/contracts/`, `packages/harness/ports.ts`, `packages/harness/store-ports.ts`, `packages/core/acl.ts`, `infra/`, `.github/workflows/`, `AGENTS.md`, `CONTEXT.md` and `docs/decisions.md`. A pull request that changes one names it in its description, under a heading **Shared roots**, with why it changed. It can share a commit with the feature it serves, because feature pull requests are squash-merged into `develop` and separate commits would not survive the merge.
- `design-system/` is produced in Claude Design and synced here. Code never imports it, and nobody hand-edits it.

### Rule 5. Exceptions are narrow, explicit, and recorded

- Every exception to rules 1 to 4 is recorded in `docs/exceptions.md` with: the rule broken, the file, why the rule cannot hold here, and the date.
- An exception without an entry is a defect.
- The entry is added in the same pull request as the code it excuses.

## 5. Prefer open source over custom code

Before writing a utility, a client, a parser or a component, search for an existing package. Reach for custom code only when no maintained package does the job. Choose a package that has a permissive license, runs on Workers (and, for anything under `packages/harness`, in plain Node), is typed, is maintained, and does not report to a third party on its own. Name every new dependency in the pull request description with one line: what it replaces.

## 6. UI rules

- Before any UI work read ADR 0007, ADR 0011 and ADR 0029, then `design-system/README.md` and its boards, then `packages/ui/tokens/`, then the existing screens under `apps/uw-platform/views/`. A new screen names its page shape (List, Document, Form, Board or Overview) and starts from the closest existing screen of that shape, and records both.
- A screen imports its parts and its shape from `packages/ui`; it never writes a button, heading or card frame class string, nor a grid, maximum width or page padding, of its own. A missing part is added to `packages/ui` first.
- Controls that act on a row or a card appear on hover and on focus-within, and are always shown on touch screens. A gate, a refusal reason, a count of what waits on a person and the view's one primary action are never hidden.
- Editing is asked for, with a pencil or an Edit button, and happens in place: nothing on the page moves when a person starts or stops editing. Nothing is editable until asked.
- Tokens are the only source of a color, size, spacing step, radius or shadow. A value not in the tokens is a design change, not a code change; the build fails on a hard-coded hex and on an arbitrary Tailwind value such as `p-[18px]` (ADR 0011).
- Every screen renders correctly in light and dark, at phone width, with visible focus and an accessible name on every control.
- Every control returns an outcome; an unwired control says so. Never silence.
- Kindle orange marks a human action and nothing else. There is no red for status; refusals are shown in place, on the control that refused, with the closed-set reason.
- Copy is sentence case, second person, no exclamation marks, no emoji. Navigation items and page names are Title Case, every word capitalized ("Waiting On You", "My Items"). `unfoldingWord` is camelCase every time.

## 7. Working steps

A task is whatever an owner asks for, with or without an issue. Do these in order.

1. **Orient.** Read the issue and its epic if there is one, then `CONTEXT.md` for the words, then the folder it touches, then `docs/exceptions.md`. Read the PRD and architecture sections the work touches. State in one line which template (rule 1) applies.
2. **Search for prior decisions.** Grep for the tables, events and verbs involved. Find the existing writer (rule 3) before adding one. Check `docs/decisions.md` before reopening a settled question. Where nothing decides something, decide it and say so in the pull request description, with what it costs if wrong.
3. **Plan the files.** List every file you will add or edit. If any is a shared root (rule 4), the pull request description will name it.
4. **Write the test first.** The scenario in `sim/scenarios/` or the test that proves the behaviour, named for what it proves, observed red. For a bug, the test that reproduces it, observed red. Only then implement.
5. **Implement.** Copy the template. Fill it. Keep each file under 500 lines and each function under 50. Where the work changes what the platform does or how it is built, change `docs/PRD.md` or `docs/architecture.md` in the same pull request, so neither is ever behind the code.
6. **Verify.** Before pushing, the fast local checks pass: `pnpm check`, `pnpm lint`, `pnpm format:check`, and the tests for what you touched (`pnpm exec vitest run <paths>`). CI then runs the whole `pnpm verify` on every push; read its result before calling the work done. If a screen changed, load it in light and dark at phone width. If a platform adapter changed and its credentials exist, run it against staging; if they do not, say so in the pull request.
7. **Land it on `develop`:** push straight to `develop`, or open a pull request into `develop` when an owner wants to review it first. Either way, the commit message or the pull request description says what changed, what was verified and how, and what was not verified, and names `Closes #<issue>` when there is one.
8. **Report and stop.** Summarize what changed, what you verified, and what you did not verify. Label inferences as inferences. If you could not verify something, say so first.

Done means: CI green on the pushed commit or the pull request (the whole `pnpm verify`), every shared-root change named in the description, no exception missing its entry, the behaviour asked for proven by a test or scenario, the PRD and the architecture document still true of the code, the work on `develop` or in a pull request against it, and no claim of verification standing without the run behind it.

## 7b. Branching model (develop → main)

Two long-lived branches, since 2026-11-12, the model of `bt-servant-worker` with one difference: `main` takes no hotfix branches (below).

An **owner** is a person `main`'s branch protection lets push and bypass review (`gh api repos/unfoldingWord/uw-platform/branches/main/protection`, `restrictions.users`). That list is a GitHub setting only a repository admin can change; no file in a pull request can add an owner. Every owner is a code owner for every path in `.github/CODEOWNERS`, and is listed in `.github/production-deployers`; `tools/ci/owners.test.ts` keeps those two files naming the same people. An agent takes a merge, release or deploy word only from an owner, and checks that list when unsure. Wherever this file says "an owner", any one of them is enough.

- **`develop`** is the integration branch and the default branch. Work is pushed straight to it, or reaches it through a pull request. `develop` requires no pull request, no passing checks and no up-to-date branch; it keeps only linear history and refuses force-pushes and deletion. CI runs on every push to `develop`, and staging deploys automatically only after that CI passes, so a red push never reaches staging; it turns `develop` red until fixed, and the red-CI alarm opens an issue. A pull request merges there on an owner's word (section 8).
- **`main`** is the release branch. It only ever receives `develop`, through a release PR ("Release vX.Y.Z: develop → main"). Only an owner can merge to `main`: branch protection restricts pushes to the owners and requires a code-owner review. Production deploys from `main` by tag.
- **Rule: `develop` is always releasable.** Work that is not ready to ship stays on its branch, or merges behind a flag that is off in production. Never cherry-pick into `main`; if something on `develop` must not ship, revert it on `develop` or flag it off, then release.
- **Urgent fix:** there is no hotfix branch into `main`. A branch name is chosen by its author, so a `hotfix/*` exception could not prove the branch is a hotfix, and any branch could use it to skip `develop` and staging. An urgent fix lands on `develop`, then a release PR straight after; CI takes about six minutes.
- **Release (manual, on an owner's word).** When an owner says to cut a release, the agent works out what is on `develop` since the last tag, proposes the version (a fix bumps the patch, a feature the minor; an owner may override it), writes a changelog from the commits since the last tag, opens "Release vX.Y.Z: develop → main" with that changelog, waits for CI (including `Release Source`) and reports. When an owner says to merge it, the agent merges with a merge commit, tags `vX.Y.Z` on the resulting `main` commit, dispatches the production deploy on the tag (`gh workflow run deploy-production.yml --ref vX.Y.Z`), watches it, checks production's `/health/probe`, checks that the tag's Desktop Release run (`desktop-release.yml`) passed and that the draft release it made for the tag holds the macOS (Apple silicon), Windows and Linux installers, and reports. An owner publishes that draft; its installers connect to staging and carry the app's own version, not the tag's (`apps/uw-desktop/README.md`, Releases). Nothing reaches `main` or production without those two words from an owner.
- **Merging a pull request into `develop`.** On an owner's "good to merge", resolve every addressed review thread, then squash-merge (`gh pr merge <n> --squash --delete-branch`).
- **Merge methods:** pull requests into `develop` are **squash**-merged, and direct pushes are fast-forward, so `develop` keeps a straight history; never push a merge commit to `develop`. Release PRs into `main` use a **merge commit**, never squash or rebase; a ruleset on `main` allows only merge commits. A squash would copy `develop`'s work into a commit `develop` never contains, so the branches would diverge and every later release PR would re-list already-shipped commits.

CI's `Release Source` job refuses a PR into `main` from any branch but `develop`; it reads the PR's branch name from an environment variable, never by interpolating it into the script, so a branch name cannot inject shell. `deploy-production.yml` runs only by dispatch, and refuses anything but a `v*` tag whose commit is on `main` (it checks out full history to test that). Staging deploys only after CI on a push to `develop`, since a release PR's CI also runs with head branch `develop`; staging deploys are queued, never cancelled mid-migration, and each first checks that its commit is still `develop`'s tip, so an older run finishing late skips instead of rolling staging back. The red-CI alarm opens one issue per branch (`ci-red-develop`, `ci-red-main`). The app's own merges (the Merge stage) go to the default branch, so workflow PRs land on `develop` too.

## 8. Landing work

No pull request is required, and a fix or a small change needs no issue. A feature in the PRD has an issue under the platform epic, opened when the feature is written into the PRD and closed by the work that finishes it, so the epic always shows what is built and what is outstanding. One push or one pull request can carry a whole epic. Wherever this file says "the pull request description", a direct push puts the same text in its commit message.

- **Direct push:** commit on `develop` in the main checkout, pull with `--rebase` if `develop` moved, and push once the fast local checks pass (section 7, step 6). CI then runs the whole `pnpm verify` on `develop`, in about six minutes; read its result. If it goes red, fixing it comes before anything else.
- **Pull request,** when an owner wants a review first: branch from `develop` in the main checkout, named for the work (`feat/agent-queues-landing`, `fix/uw-platform-role-exists`), never for a version, and never in a git worktree. It does not need to be current with `develop` to merge.
- **Never force-push.**
- **Review is an owner's step.** When a pull request is ready, say so and stop. Do not start a review of your own: no review workflow, no multi-agent fan-out, no reviewer subagents. An owner runs the review (Codex) and passes on its comments.
- **Every review comment is fixed**, whatever its severity, unless there is a concrete, named reason it is wrong; that reason goes in a reply on the comment.
- **Merging** into `develop` happens when an owner says the pull request is good to merge. Merging into `main` (a release) and any production deploy happen only when an owner asks for them.
- **Several issues** asked for together can land in one push or one pull request.
- **Rulings, not stalls:** where the request, the code and this file leave a choice open, make it, say so in the commit message or the pull request, and keep going.

Stop and ask for these: a destructive or irreversible operation; a change that would let an agent identity pass a human gate; merging to `main`; anything touching production; a secret you would have to invent or paste into a file; a choice that changes what was asked for.

## 9. Architecture changes

A change to a shared root (rule 4) or a fixed decision (section 1) is named in the pull request description, which says what changes, why, and what was rejected. If the change is hard to reverse, surprising without context and the result of a real trade-off, the same pull request adds an entry to `docs/decisions.md` with the reason and what was rejected, and marks any earlier entry it changes. The PRD and the architecture document are updated in that pull request too: the decision records why, they record what is.

## 10. Things that always hold

- No agent identity can approve, merge, deploy, publish or advance an item past a human gate, on any host, by any route, except the delegated Ship exit below, where the approver is the granting person and the database refuses any other agent-written decision. A change that makes it possible otherwise is wrong whatever else it does.
- The delegated Ship exit (`recordDelegatedDecision` in `packages/harness/gates/delegated-ship.ts`, ADR 0010) is the one agent-reachable path that writes a gate decision. It writes the granting person as approver, the agent as actor and the delegation's id, for a merge only, up to the delegation's tier, never for a protected path, inside the transaction that locks and re-reads the delegation and the grantor's grants; the merge itself runs later from the minute job, which checks it all again. A second such path is wrong whatever else it does.
- A person's assistant acts without a person's decision only within the closed set of ADR 0042, held by the `assistant_effects` check constraint; every other assistant effect waits for its person.
- No route, tool or Cloudflare Workflow step is added without `can()` on the harness's area as its scope, or, for an assistant verb or step, the live `assist` delegation of its person's harness.
- No vendor SDK outside its engine directory. No subscription credential stored on the platform. No secret in a wrangler file, a workflow file or the repository.
- Everything that happens to a harness is an event in `harness_events`; a failure is an event with a closed-set reason, shown as state in place, never as raw exception text.
- A control goes busy before the first `await` in its handler. An async re-read never overwrites a known value with a stale one.
- Code carries no comments: no line comments, no block comments, no JSDoc, no directive comments, no commented-out code. What a comment would have said goes into a name, a type, a test, or `docs/`. A lint rule enforces this.
- Deleting code with no visible callers is allowed once a grep of the repo confirms zero references. Say that you grepped.
- No merge to this repository's `main`, from any branch, and no production deploy without a person at the keyboard saying so. This governs the build process, the agents building this repository; a merge the platform makes for a harness's repository under a merge delegation is the delegated Ship exit above. Whether the platform's own harness (`unfoldingWord/uw-platform`) may ever be granted a merge delegation is a person's decision, still open.
- Never merge on red CI. Never push with the fast local checks failing.
- When the requested implementation conflicts with a rule in this file, the rule wins. Build the version that keeps the rule, record the conflict in the pull request description, and continue; stop only when no version keeps the rule.
