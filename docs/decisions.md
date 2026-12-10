# Decisions

Why the unfoldingWord Platform is shaped the way it is, and what was rejected on the way. [`PRD.md`](PRD.md) says what the platform does and [`architecture.md`](architecture.md) says how it is built; this file says why, so that nobody reopens a settled question without knowing what was already weighed.

**How to read it.** Part 1 holds the numbered decisions. Other documents, tests and commit messages cite them as "ADR NNNN", and that number is the entry's heading here. Part 2 holds the shorter design decisions of the workflow module, which keep their original ids (D, P, V2, V3). Part 3 holds product rulings that no numbered entry covers. Each entry states the ruling as it stands today, not as it stood on the day it was made.

**Numbers are never reused.** 0016 was withdrawn and stays empty. Two pairs of entries once shared a number; the page editor entry is now 0030 and the knowledge category entry is now 0031. An older commit or pull request that says "ADR 0017" for the editor or "ADR 0018" for knowledge categories means 0030 or 0031.

**When to add an entry.** In the same pull request as the change, when the change is hard to reverse, surprising without context, and the result of a real trade-off. A change that is none of those needs no entry. Take the next free number.

**When a later entry changes an earlier one, both say so.** The later entry names what it changes; the earlier entry's "Changes / changed by" line names the later one, and its Decision text is rewritten to the ruling now in force.

**What does not belong here.** Whether something is built (that is the GitHub epic), lists and counts the code already holds (name the file), and how to do the work (`AGENTS.md`).

---

# Part 1. Decisions

## 0001 The kernel is pure TypeScript over ports, driven headlessly in a sim

*2026-09-29, amended 2026-10-01.*

**Decision.** The stage machine, the ship rule, the walker, the fold and every workflow module live in `packages/harness`, the kernel: pure TypeScript with no Worker, vendor or database import, reached only through a fixed set of ports, the database included. Each port has a platform adapter in `apps/uw-platform` and a test adapter in `sim/`, and one contract test that runs against every adapter. The sim wires workflows over test adapters, a fixture GitHub and scripted personas, so an item's whole journey runs in Node without a deployed Worker. The Store port's test adapter is the same Drizzle implementation as production (`packages/db/store`) over an embedded Postgres running the real migrations. "Kernel" names the pure core; "engine" means only the code behind the model-vendor seam. Validators are a registry inside the kernel, not a port.

**Why.** The design names its guarantees as tests (replay equals record, every path to an external effect crosses a human gate, the ship rule is deterministic, both hosts see the same verbs) and names seams that vary (engines, connectors, validators, hosts). Both point to a core that can be driven without infrastructure. A hand-written in-memory Store would have to imitate transactions, the Ship check constraint, the conditional lease claim and the append-only rule, and a green sim would then prove the kernel against the imitation.

**Rejected.**
- Kernel logic written directly against Drizzle, Cloudflare Workflows and vendor SDKs inside the Worker. Staging would be the only place the workflow could be observed, and the property tests would become integration tests nobody runs.
- Dropping the Store port and letting command handlers talk to Postgres, keeping ports only for external services. The kernel reaching everything outside itself through a port is the shape, and the embedded Postgres removed the cost that argued against it.
- "A port with a single adapter is a defect." Replaced by: every port has a platform adapter and a test adapter, and may have more platform adapters.

**Consequences.** The Worker is thin: adapters, rendering and wiring. dependency-cruiser and ESLint enforce the layering, so a violation is a red build. `sim/` may import `packages/db` and Node built-ins. The guarantees only separate Postgres connections can prove run on a Postgres server in CI; `architecture.md` lists which.

**Changes / changed by.** Amended by 0033: only the kernel reaches Postgres through a port. 0019 and 0028 each decline to add a port for code the kernel never calls.

## 0002 Agents reach the platform only through the MCP surface, and gate verbs do not exist

*2026-09-29.*

**Decision.** A persona touches the platform through one remote MCP server that serves exactly the verb registry published by `packages/contracts`. There is no verb for approving, merging, deploying, publishing or advancing past a human gate, for any agent identity, on any host. The one effect an agent causes with no person deciding is an assistant's direct effect, inside the closed set of 0042, run at the end of a turn and never by a verb. A persona is configuration over the verb registry and the run-shape registry; it selects from both and adds to neither. A new verb, run shape or engine is reviewed code.

**Why.** The gate is enforced by the absence of a route, not by a prompt or a permission check a prompt could talk around. A verb that does not exist cannot be granted.

**Rejected.** A broad internal API that agents call with a role that denies the dangerous verbs. The boundary would then sit in an authorization check every new route has to remember, and a persona would have somewhere to ask for an exception.

**Consequences.** The served tool list is tested equal to the registry and free of the forbidden names (`FORBIDDEN_VERBS` in `packages/contracts/verb-names.ts`). Activating a persona whose `requires_tools` names an absent verb fails visibly and opens a card on the software workflow. Both hosts see the same tools, asserted in CI.

**Changes / changed by.** 0010 adds no verb but changes what the kernel does with `submit_to_gate` at a merge Ship stage when the claim carries a live merge delegation. 0020 and 0028 each confirm the rule for a new capability (no verb takes a credential reference; `render_pdf` makes a file and cannot send it). 0042 lets the registry hold assistant verbs that draft effects which take effect without a person, only within its closed low-risk set; no gate verb is added.

## 0003 The Ship gate is a Postgres invariant, and the ship rule is a pure function over facts

*2026-09-29, amended 2026-10-15.*

**Decision.** Two rulings that only work together. First, a stage with an external effect cannot exit without a human: `harness_stages.connector` and `exit_gate` are `NOT NULL`, and a check constraint requires `connector = 'none' OR exit_gate = 'human_approval'` on insert and update. Templates stay data; the invariant does not. Second, whether Ship may exit is decided by a pure function whose inputs are GitHub facts about the head commit, the item's risk tier and domains, the workflow's required checks and freeze, and the approver's principal with its resolved grants. The item's own narrative record is never an input. Its output is advance, or refusals from a closed set. When a decision is recorded, the command locks and re-reads the approver's grant rows in the same transaction as the `gate_decisions` insert. The rule runs a second time immediately before the merge connector, and the connector merges only the head that second run evaluated.

**Why.** An earlier draft held both "a stage is a row, not code" and "the gate is the absence of a route", which conflict: a template author, an admin or an agent with page-writing rights could lower Ship's gate. Review also found that a bare implication passes on null and that a co-transactional read is not atomic under read committed; both are answered by the constraint text and the lock.

**Rejected.**
- The exit gate as template data only.
- A stored verdict the merge reads. A verdict written for one item or one head can be read for another.
- A quorum of approvers. The rule takes exactly one approver principal; an item touching two risk domains needs one approver holding both grants.

**Consequences.** Stage rows are edited only by an admin command, never through a page. A property test walks every template's paths, loop edges included, and fails if any reaches an external effect without a human gate. Two tests stay on real Postgres: the migration test that tries to insert an effect stage with a `checks` exit, and the race test in both orders.

**Changes / changed by.** 0010 adds the delegated Ship exit: the "approver is a human" check is unchanged, new checks bind an agent actor to a merge delegation, and the rule's input gains the delegation's tier and the protected paths. 0042 leaves the Ship constraint untouched and adds a twin: a check constraint on `assistant_effects` holds an assistant's effects done with no person deciding to its closed low-risk set.

## 0004 Events are the source of truth; item state is a fold, and replay equals record

*2026-09-29.*

**Decision.** Everything that happens to a workflow is a row in `harness_events`: append-only, from a closed vocabulary in `packages/contracts`, carrying the actor's full identity string, the host and the cost basis. An item's state is a fold over its events. The play-by-play, the queue, the dashboard feed, the live hub's wakes and the audit trail are all reads over the same rows; none keeps its own bookkeeping. Failures are events too.

**Why.** One source means the dashboard, the audit trail and the play-by-play cannot disagree. Recording a refused gate attempt, a refused stage edit and a lapsed delegation as rows is what makes the gaps visible on screen instead of hidden in a prompt.

**Rejected.** A `history jsonb` column on the item. The item row would be the truth and the history a copy that drifts.

**Consequences.** The database refuses UPDATE, DELETE and TRUNCATE on `harness_events`. A property test asserts that folding an item's events reproduces its stored record. Clients hold a cursor into the log and read forward from it, so a dropped wake loses time and nothing else. Adding an event is a contract change to a shared root and is named in the pull request; it may share a commit with the feature it serves (`AGENTS.md` rule 4), which replaces this entry's first wording that it must be its own pull request.

**Changes / changed by.** 0020 rules that a credential use is not a workflow event.

## 0005 Unattended work runs on a delegation, on every host

*2026-09-29.*

**Decision.** An unattended beat (a scheduled Cloudflare Workflow, or a person's routine on their own machine) carries no one's authority. It carries a delegation: a row in which a person holding `admin` on the workflow's area grants a persona one capability word for a bounded time, revocable, with a required expiry that defaults to ninety days. The one other grantor is a personal harness's own person, who alone grants `assist` there (0042). Every unattended claim, on either host, presents a live delegation or is refused `delegation_required`. At every beat the kernel checks that the delegation is unexpired, unrevoked and that the grantor still holds `admin` (for `assist`, that the grantor is still the harness's person and still holds a live grant); any failing stops the loop and writes `delegation_lapsed`. The identity on every event names the host and the delegation. A routine is bound to one delegation: its machine login presents that delegation or is refused, a paused routine is refused, and revoking the routine deletes its Cloudflare service token.

**Why.** The platform requires a principal on every request, and an unattended beat has no live human session to mint one from. The authority must be the approver's, must end when the person leaves or loses their grant, and needs an explicit record.

**Rejected.**
- "Beats carry their creator's authority." It never ends and names the wrong person.
- Treating a person's scheduled routine as an ordinary external runner. That quietly exempted it from the delegation check.

**Consequences.** A non-interactive principal cannot claim without a delegation id. Delegations appear on the person's page, the persona's dashboard and the access review, as time-boxed grants do.

**Changes / changed by.** 0010 gives the capability word `merge` a maximum tier and makes it alone able to lend the Ship exit. 0042 adds the capability word `assist`, granted on a personal harness by that harness's person rather than an area admin, and live while that person still holds a live grant. 0066 lets a timer add items under a live delegation, which the beat then runs.

## 0006 Two first-class hosts, one verb registry, an engine seam, and billing by host

*2026-09-29, confirmed 2026-11-17. Changed by 0044.*

**Decision.** A persona runs on either of two hosts with the same verbs and the same gates: a Cloudflare Workflow inside the platform, or a staff member's own Claude Code or Codex on their own machine over remote MCP. Neither is a special mode. The model vendor sits behind one seam, with each engine in its own directory under `apps/uw-platform/engines/` (the registry there is the list); a vendor SDK is imported in exactly one directory. Billing is a property of the host, not the persona. A platform-hosted run is metered on the organization's API keys through AI Gateway under one spend cap. An external run is the person's own subscription, with tokens self-reported, labelled as contributed time and never counted against the API budget. Hosted Builder is off by default; the always-on tier (scout passes, Iterate, intake, validators, and Reviewer by default) runs on `openrouter-messages` on a cheap open model, which makes that engine the platform's baseline model service. `high`-tier items add a second reviewer identity on another model provider.

**Why.** The vendors' own line: a person's subscription covers that person's use of the vendor's tool, and a product serving other people must use API keys. The hosted personas are the organization's product; a staff member's own tool on their own seat is not.

**Rejected.**
- Storing a subscription credential or SDK login on the platform. Considered again when the hosted agents were first configured and declined on 2026-11-18 (issue 98): organization API keys through AI Gateway stay the only hosted billing.
- A branch per engine in shared code. A new engine is a directory, never a branch in another.
- Failing over to a cheaper model when the cap is reached. The breaker stops (P27).

**Consequences.** Cloudflare Sandbox and Containers are Builder and Reviewer hosts only, holding no state, with the laptop host as the fallback. A Grok or other subscription fits the external host only; an API key for any vendor is one more engine directory. The cap and the always-on model are settings in the wrangler configuration, set by an owner.

**Changes / changed by.** None.

## 0007 Tailwind 4 over the brand tokens

*2026-09-29.*

**Decision.** Screens are styled with Tailwind 4, whose theme is defined in CSS from the unfoldingWord brand tokens, not from Tailwind's defaults. The tokens live in `packages/ui/tokens/*.css` and are the only source of a colour, size, spacing step, radius or shadow. Light and dark follow the system setting with a persisted user override. Kindle orange marks a human action and nothing else. Nothing hard-codes a hex value.

**Why.** Tailwind's value here is not dark mode, which the tokens already provide, but one vocabulary for consuming them.

**Rejected.** Hand-written CSS per island against the same variables. It would work and would drift: every island would carry its own spacing scale and its own dark-mode branches.

**Consequences.** A value that is not in the tokens is a design change, not a code change, and a check fails the build on one.

**Changes / changed by.** 0011 changed the tokens' source (generated scales, not a prototype's CSS) and widened the lock from hex literals to every value a screen can choose. 0029 withdrew this entry's original intent that a `design-system/` folder would replace the token files: the tokens stay in `packages/ui/tokens/`, and `design-system/` holds reference boards that code never imports.

## 0008 Issues are the work, Codex reviews every pull request, a human squash-merges

*2026-09-29. Superseded.*

**Decision.** No longer in force. It set: work only as GitHub issues under milestones, pickup by a `ready` label, one open pull request per worker, `harness/<issue>-<slug>` branches off `main`, a Codex review round on every pull request, and a human squash-merge to `main` enforced by hand because branch protection was unavailable.

**Why it went.** It was superseded on 2026-10-01 when the work list moved out of issues, and again on 2026-11-12 by the branching model in 0032. What survives from it: Conventional Commits, hooks always pass, `--no-verify` is never used, and a person decides every merge to `main`.

**Rejected at the time.** Markdown lists of work, which drift, and one pull request per review item, which was too slow.

**Changes / changed by.** Superseded by 0032 and by `AGENTS.md` sections 7, 7b and 8.

## 0009 The person surface decides gates

*2026-10-03.*

**Decision.** People approve, reject, take over and override gates, and recover lost connector results, through the command API. The person surface is one directory, `apps/uw-platform/commands/person/`. It is the only place in `uw-platform` that calls `kernel.gates`, `kernel.stages` and `kernel.delegations.grant` or `revoke`, with one exception named below. Nothing reached from `apps/uw-platform/mcp/` may reach any file under `apps/uw-platform/commands/`. Only `commands/person/gates.ts` builds a kernel wired with GitHub writes, and only for a principal whose identity is a person's.

**Why.** The kernel's own refusals are the enforcement: `kernel.gates.decide` refuses every agent identity, records the refusal, re-reads the approver's grants under lock and requires `admin`. The static check is the backstop that keeps a gate call out of anything an agent's import closure reaches, and a directory makes the rule visible from the layout.

**Rejected.**
- A second Worker for people. It would keep gate calls out of the agent Worker's bundle, but doubles the deploy surface, the Access applications, the bindings and the health checks, for a guarantee the kernel already gives at runtime.
- An allow-list of individual handlers in the static check. It drifts each time a handler is added or split, and a reviewer cannot see the rule from the layout.

**Consequences.** A new handler that touches gates, stages or delegation grants lives in `commands/person/`. dependency-cruiser refuses an import from `mcp/`, `engines/`, `queue/` or `cron/` into `commands/`.

**Changes / changed by.** 0010 adds the one file outside the person surface that calls a gate command: `apps/uw-platform/cron/delegated-exits.ts`, which calls only `kernel.gates.exitDelegated` as the system principal.

## 0010 A person may lend an agent the Ship exit for a merge, under a delegation

*2026-10-15.*

**Decision.** A workflow can opt into one unattended Ship exit. A person holding `admin` on the workflow's area grants a persona a delegation whose capability word is `merge`, with a maximum risk tier of `low` or `standard`, an expiry and revocation. An agent holding it may claim an item at a stage whose exit is `human_approval` with the `merge` connector, and submit it. Inside the `submit_to_gate` transaction the kernel locks and re-reads the delegation and the grantor's grants, runs the ship rule with the delegation as an input, and either records one gate decision or records `ship_refused` and leaves the item parked for a person. The decision's approver is the granting person, its actor is the agent, and it names the delegation. The merge itself runs from the minute job, which refreshes the GitHub facts, re-checks the delegation and the grantor's `admin`, and runs the ship rule again before the connector. A delegation never covers deploy or publish, a changed file under a protected path, a change above its tier, `high` at all, a shadow workflow, or a loop target.

**Why.** At a small team's volume, low-risk merges waiting on a click were the bottleneck. Lending the exit keeps a named person as approver of record, bounded by tier, protected paths, expiry and the rule run twice.

**Rejected.**
- An agent `merge` verb. It would put the merge on the MCP surface, where 0002 says a gate verb cannot exist, and every host would serve it.
- A per-repository auto-merge flag with no grantor. Nobody would be the approver of record, expiry and revocation would not apply, and the Postgres rule would need an exception for a row with no person.
- Running the merge on the agent's own request. It would put a GitHub write client in a kernel an agent's request builds.
- Letting a delegation cover `high`, deploy, publish or protected paths. Those stay a person's at the keyboard.

**Consequences.** A workflow that opts in merges a change nobody read. Delegated merges are shown on the gates screen, in the play-by-play and on health, and wake the grantor. Exactly two functions write `gate_decisions`: the gate command's `recordDecision` and `recordDelegatedDecision` in `packages/harness/gates/delegated-ship.ts`; `tools/architecture/gate-writers.ts` holds that. Whether the platform's own repository may ever be given a merge delegation is a person's decision and is open.

**Changes / changed by.** Changes 0002 (no verb added; `submit_to_gate` behaves differently under a merge delegation), 0003 (new database checks bind an agent actor to a merge delegation and its grantor; the rule gains `tier_above_delegation` and `protected_path_needs_person`), 0005 (`merge` alone carries a maximum tier and lends the exit; `high` is refused `tier_not_delegable`) and 0009 (one more GitHub-wired kernel, in the minute job).

## 0011 One token system, generated from the brand colours and locked in Tailwind

*2026-11-04.*

**Decision.** Screens use one set of tokens and nothing else: colour scales computed in OKLCH from the brand colours with each brand hex exact on its step and a grey tinted toward Ocean; roles that name a job, mapped per theme to one step of a scale; fixed scales for type, spacing, radius and shadow; and named layout widths. The values are the files in `packages/ui/tokens/`. Every text role on every surface role passes WCAG AA in both themes, and a test says so. The fonts are bundled with the Worker because the content security policy is `font-src 'self'`. The token scales are the whole Tailwind theme: Tailwind's default spacing is cleared as its colours are, and a check fails the build on any arbitrary value in a class and on a raw colour, size or shadow outside the token files.

**Why.** With one colour and one tint per brand colour, three greys, one spacing unit and no shadows, every screen chose for itself: the mockup rounds accumulated 25 font sizes, 24 spacing values, 58 hex colours and 42 shadows before they were measured. Define the system first, then use only it; the lock is what makes the rule hold after its authors move on.

**Rejected.**
- Hand-picked shades per screen, which is the state measured above.
- Tailwind's default palette and spacing, which are not the brand.
- A published palette such as Radix Colors, which would need retoning to the brand and so be generated anyway.
- Leaving arbitrary values allowed and reviewing for them. That review did not happen in the first two versions.

**Consequences.** A new value is a design change: it is added to the token files or it does not compile. No automated screenshot check holds the look; it was removed on 2026-11-23 and a person checks by eye.

**Changes / changed by.** Changes 0007 (the tokens' source and the reach of the lock). 0014 retuned the scales to the prototype's look without replacing them. 0029 adds motion tokens and leaves the colour, spacing, type and radius scales unchanged, and withdraws the intent that `design-system/` would replace the token files.

## 0012 Charts are Apache ECharts, drawn as SVG on the server

*2026-11-04.*

**Decision.** Charts are drawn with Apache ECharts using its SVG renderer, by the one chart component in `packages/ui/components/chart.tsx`, rendered on the server into the page's HTML. No animation, hairline grid lines, small axis labels, bars for counts and lines for rates. Colours come from the token roles as classes, never from literals, and the output carries no inline style, so it passes the content security policy. The figure a chart shows is also in the page as text.

**Why.** unfoldingWord's other dashboard, `bt-servant-telemetry`, already uses ECharts with these settings; the same library keeps the organization's charts alike and lets one person's knowledge carry. SVG suits both themes and print, and server rendering suits server-rendered pages.

**Rejected.**
- Hand-written SVG, which grows a private charting library.
- Chart.js and uPlot, which draw on a canvas in the browser only.
- Recharts, which needs React.
- ECharts' Svelte wrapper, because the islands are plain TypeScript.
- A browser island as the default. It was the fallback if server rendering failed under the security policy; it did not.

**Consequences.** One runtime dependency, imported only by the chart component and tree-shaken to the series and parts it uses.

**Changes / changed by.** 0028 prints the same server-drawn SVG. 0038 draws charts from a spec over a whitelisted query, with series tokens beside the four roles.

## 0013 Icons are Font Awesome Pro, installed with a token and never committed

*2026-11-04.*

**Decision.** Every icon comes through one icon component in `packages/ui`, by name. When the Font Awesome Pro packages are installed, the component draws them. When they are not, it draws the nearest Font Awesome Free icon for the same name, and a name with no free equivalent draws a neutral placeholder of the same size. The Pro packages are installed from Font Awesome's registry with a token held as a secret; the token and the Pro artwork are never in this repository. The build and every test pass without the token.

**Why.** The approved look uses Font Awesome Pro Regular. This repository is public, and Pro artwork may not be published in it.

**Rejected.**
- Committing the SVG paths of the icons used, which would publish Pro artwork.
- Font Awesome Free only, which lacks the Regular style for most icons the look uses.
- A different open icon set, which would change the approved look.

**Consequences.** Two looks exist: Pro where the token is, Free where it is not. A Pro icon that renders wrongly is seen by a person, not by CI.

**Open.** This assumes the Pro licence permits installing with the token in CI and in Cloudflare's build, and that the licence is unfoldingWord's and covers this repository. An owner confirms it with whoever holds the licence; until then every environment draws the fallback.

**Changes / changed by.** None.

## 0014 The prototype sets the frame; its values snap to the token scales

*2026-11-12, amended 2026-11-24.*

**Decision.** The frame of every screen is the original Claude Design prototype's: an Ocean sidebar grouped by area code with the white unfoldingWord logo, a white top bar with the area code and breadcrumb, figure cards with an accent top rule, and pale lanes of compact cards. Where the prototype used a value off a token scale, the screen uses the nearest token; the scales were retuned so the prototype's canvas, lines and muted text are exact steps, not replaced. The prototype had no dark theme and no phone layout: dark keeps the same structure a step deeper, and on a phone the sidebar becomes a header whose menu opens the same list, lanes keep their width and scroll, and figure cards go two across. On desktop only the content scrolls. Icons stay Font Awesome, each prototype icon mapped to the nearest name.

**Why.** An earlier redesign drifted from the prototype and was not what the sponsor wanted. The owner chose the prototype's look but not its values: "we need to conform to our design rules." Giving up the lock to match the prototype pixel for pixel would undo the reason for 0011.

**Rejected.**
- Replacing the scales with the prototype's own values, which would bring back the unmanaged values 0011 measured.
- Dropping the lock and writing values by hand.
- Drawing the prototype's own line icons in place of Font Awesome, which the owner declined.
- Leaving dark and phone as they were, which would make the two themes look like two products.

**Consequences.** A screen that differs from the prototype's frame by less than a token step is correct. The prototype itself is not in the repository (it held internal material); this entry and `design-system/` are the record of its look.

**Changes / changed by.** Amended by 0029, which keeps the frame above and withdraws the rest of the prototype's look: the canvas of bordered cards as every screen's container, small uppercase labels, heavy badges, unbuilt modules shown dimmed in the sidebar, and the status bar. 0026 departs from the prototype for knowledge pages, which it never drew.

## 0015 A grant on an area reads only that area

*2026-11-19.*

**Decision.** A grant on a Johnny.Decimal area, of any role, reads that area and no other. Only an `org`-scope grant, of any role, reads every area. Write and admin are unchanged: they need a grant on the area itself or at `org` scope. Everything that filters by `can(read)` or `readableAreas` (`packages/core/acl.ts`) narrows with it: page search and reads, agent context, the untrusted-content clearance key and the notification holders of an area. An agent's MCP session runs with its bound person's grants, so an agent reads only the areas its person holds grants in. A person's assistant holds its person's grants clamped to `viewer` (0042). To keep the open culture for someone, an org admin grants them `viewer` at `org` scope.

**Why.** The first design let an `editor` or `admin` on one area read every other, to stay as open as the Notion workspace the platform replaces. That meant an editor on 80-89 could read Finance (20-29), and the credentials store, gifts and the ledger would have been readable the same way. Narrowing the default means a new table is closed until someone grants access, and openness becomes a visible, audited grant, not a side effect of being an editor somewhere.

**Rejected.**
- Keep the open read and carve out restricted data by classification. Every new sensitive table would have to remember to opt out, and one that forgot would leak.
- Narrow reads only for `restricted` and `sensitive` tables. Every page type is `internal`, so a page in Finance stayed readable from any area, which was the exposure the owner asked to close.
- A new `reader` role with org-wide read. That is `viewer` at `org` scope, which already exists.

**Consequences.** Workflow lists, search and agent context are scoped to a person's grants. A hosted run reads its persona's instructions only if the run's principal may read the persona page's area, and is otherwise answered `page_not_found`, so a persona page in another area cannot run and its existence is not confirmed. Any runbook that lists who belongs in an area's private channel follows this rule: people with a grant on that area or at `org` scope.

**Changes / changed by.** Overturns the first design's "an `editor` anywhere reads org-wide". 0017 closes the gap this left for `org` grants on restricted rows. 0031 gives every approved person `viewer` on 00-09. 0042 gives the principal under an `assist` delegation its person's grants clamped to `viewer`, in every area the person reads, not only the personal harness's area.

## 0016 Withdrawn

This number was used and withdrawn. It is not reused.

## 0017 A restricted row is read by its declared rule

*2026-11-20.*

**Decision.** A row of a `restricted` or `sensitive` table is read only by the read rule its table declares. A rule has three parts: `area`, the least role on the row's own area that reads it, or none (an `org` grant never counts here); `owner`, whether the person the row belongs to reads it (a person principal only, never an agent bound to that person); and `orgAdmin`, whether an `admin` grant at `org` scope reads it. An org viewer or org editor has no such capability. The rules live in `rowReadRules` in `packages/core/acl.ts`, keyed by table name, and `can(actor, 'read', { kind: 'row', … })` is the one function that applies them. A row resource answers `read` only. A rule is a ceiling, not a grant: a path may show less than the rule allows.

**Why.** Every table declares a classification, but no read checked it. After 0015 one gap was left: a grant at `org` scope still read every row, so an org viewer read every restricted row.

**Rejected.**
- Declare the rule on the table, in `declareTable`. The kernel reads some of these tables and may not import Drizzle, so it would need a second copy of the rule. One registry in `packages/core` with a test against the schema keeps one copy.
- Enforce in the Store gateways. The gateways serve the kernel's own enforcement reads (is this delegation live, has this stage a decision), which have no reader to judge; filtering there would break the gate.
- Postgres row-level security. The Worker reaches Postgres as one role; the principal is not a database role, and it would put authorization beside `can()`.
- Let any `org` grant read restricted rows whose table has no area. That was the gap.

**Consequences.** Two checks keep it true. `tools/properties/restricted-rows.test.ts`: every restricted or sensitive table has a rule and no rule is left for a table that is not one, so a new table cannot land without a rule. `tools/architecture/restricted-reads.test.ts`: every source file that reads such a table is in the ledger `tools/architecture/restricted-reads.ts` as `rule` (rows reach a caller and the file applies the rule), `derived` (only a count or a yes/no leaves the file) or `platform` (the platform reads the row to enforce or operate). An org viewer with no grant on a workflow's area still sees the workflow and its events, which are `internal`, but not its delegations or routines.

**Changes / changed by.** Builds on 0015. 0018 adds the credential resource kind this entry left room for. 0024 extends the same rule shape to single properties.

## 0018 A credential answers four capabilities and never read

*2026-11-20.*

**Decision.** `can()` on a credential resource answers four capabilities, `see`, `use`, `reveal` and `manage`, each by the rule `credentialRules` declares in `packages/core/acl.ts`. A credential answers nothing else: `read`, `write` and `admin` on it are always refused, and a capability asked of an area, the org or a row is always refused. On the credential's own area, `see` and `reveal` need `viewer` or higher, `use` needs `editor` or higher, and `manage` needs `admin`. An org admin gets `see` and `manage` on every credential and never `use` or `reveal` by that grant; an org editor or viewer gets nothing. `use` also needs the use to name a workflow and connector the credential is bound to; `reveal` also needs a live reveal grant for that person on that credential. `see`, `reveal` and `manage` are answered only for an interactive person at the keyboard. An agent may `use`, on its person's grants, and never receives the value. The facts a rule needs (bindings, this use, reveal grants) travel on the resource, so `can()` stays pure.

**Why.** `read`, `write` and `admin` are each satisfied by an `org` grant on every area. A credential that answered them would be used by every org editor and revealed to every org admin.

**Rejected.**
- Map the capabilities onto `read`, `write` and `admin`. `see` as `read` gives every org viewer the list; `use` as `write` gives every org editor every credential.
- Put reveal grants on the principal. The principal travels on every request and queue message; that widens a contract for a fact one screen needs.
- Pass `bound: true` and `revealGranted: true`. Each caller would write its own matching of person, credential, expiry and binding, and one that forgot the expiry would reveal.
- Let an agent `see`. An agent takes a reference from configuration and does not need the list. Opening it later changes one field of one rule; closing it later would break whatever came to depend on it.
- Let a delegation's lent person principal reveal or rotate. It is a person and not interactive; without the interactive rule a delegation would act in its grantor's name.

**Consequences.** A reveal grant adds to an area grant: `reveal` needs the reveal grant and `see`, so a person's reveal grants stop working when their role grants are revoked without anyone deleting them. A reveal grant always expires. A principal that carries no person (the system, an unbound service token) is refused `use`. A restriction of one credential to named people is not part of this rule.

**Changes / changed by.** Builds on 0017. 0019 seals the value, 0020 defines use, 0021 defines reveal and the second-person rule.

## 0019 A credential is sealed under its own data key, wrapped by AWS KMS

*2026-11-20.*

**Decision.** Sealing a value asks AWS KMS for a fresh 256-bit data key. The value is encrypted with it once, with AES-256-GCM through Web Crypto, and the key is kept only wrapped, beside the ciphertext. Rotating adds a version with a new data key; no key seals two values. The encryption context is the credential, the version and the JD area, bound twice: KMS refuses to unwrap under any other, and the cipher takes it as additional authenticated data. The key service is an app-level seam (`DataKeys` in `apps/uw-platform/credentials/data-keys.ts`) with an AWS adapter and an in-memory test adapter running one contract suite; KMS is called with a signed `fetch`, not the AWS SDK. The store's tables have one writer, `apps/uw-platform/credentials/`; the version table and the access log are append-only in the database. One function, `openCredential`, opens a value: it asks `can()`, refuses a revoked or expired credential, and writes the access log, done or refused, before it returns. Access is checked twice and the second check decides: after the unwrap, one transaction locks the credential row, re-reads its bindings, reveal grants and the person's live status and grants, and asks `can()` again before the `done` row is written and the value released. Sealing follows the same rule. Every failure is a closed-set reason; no exception text reaches a caller or the log.

**Why.** The store's first guarantee is that a copy of the database alone reveals nothing, and the storage format is hard to change once a credential is stored under it. The key service can take seconds to answer, so what was true when the request arrived may not be true when the bytes exist. Binding the area into the context means a credential row rewritten to an area an attacker administers does not open.

**Rejected.**
- A Worker secret as the key-encryption key. Simpler and free, but anyone holding that secret and a database dump opens everything, and no unwrap is logged outside the platform.
- One data key per credential reused across versions, or one per area. A nonce would have to be unique per key across rotations, and one leaked data key would open every past value.
- KMS `Encrypt` on the value directly. It fails for values over 4 KB such as a certificate chain or an SSH key.
- `@aws-sdk/client-kms`. A large dependency tree in the Worker bundle for two HTTP calls. If the signer stops being maintained, another replaces it inside `credentials/kms/aws.ts` and nothing else changes.
- A kernel port with a sim adapter. The kernel never seals or opens a credential; a port it never calls would hand kernel code the ability to unwrap data keys. Moving the seam into the kernel's ports later is a file move, and the contract suite already exists.
- `bytea` columns. Base64 text reads the same on Postgres and on the embedded database the tests use, and is what the KMS API speaks.

**Consequences.** Opening a value costs one KMS call. Losing the KMS key loses every credential, so the key needs deletion protection and its policy reviewed as infrastructure. KMS's own key rotation needs no change here; moving to a different key means re-sealing each credential as a new version. Old versions are kept: destroying them after a grace period would need a relaxation of the append-only rule and is not decided. What remains uncovered is the time between the final check's commit and the caller using the bytes; no lock can cover it.

**Changes / changed by.** Builds on 0017 and 0018. 0020 rules out a cache of opened values. 0022 moves the KMS key pair into the Secrets Store.

## 0020 A connector uses a credential by reference, as the run's person

*2026-11-20. Changed by 0043.*

**Decision.** One function, `useCredential` in `apps/uw-platform/credentials/use.ts`, is the only way a value leaves the store for use. The caller names a credential by reference with the workflow, connector, run and acting principal, and passes a function to call; it never receives bytes or text. The store does not trust the grants on the principal: it looks up the run's person, refuses one who is not active, and reads that person's live grants at the moment of use, and again at the final check of 0019. The value exists as a `Secret` for the length of one call; only `exposeSecret` gives the text back, and afterwards the bytes are zeroed. Everywhere else (a string, JSON, a log line, an event, a page) a `Secret` renders `[secret]` and does not throw. What the caller's function returns is searched for the value before it is handed back, and an outcome that carries it or cannot be walked is refused `value_in_outcome`; a function that throws is answered `connector_failed` with no text. Binding and unbinding need `manage` and are logged. Nothing is cached. No verb is added and no verb takes a reference: a reference is named in configuration a person writes, never in a tool call. A use is a row in the credential access log, not a workflow event.

**Why.** A value has to get from the store to the outside service a connector calls without passing through anything an agent can read. Connectors run on a stage's exit after its gate, never from a verb, so a verb that ran one would let an agent pass a human gate. An event naming a credential would tell everyone who reads the workflow's area that it exists, which is `see`.

**Rejected.**
- Trust the grants on the principal. A grant revoked during a long run would keep working until the run ended.
- A person principal built for the check, as a delegation's lender is. The log would then name the person as the actor of a call an agent made.
- Return the value and trust the caller to drop it. One caller that put it on a result would leak it into an event.
- A `Secret` that throws when serialised. It finds the mistake sooner, and fails a production request for a mistake that leaked nothing.
- A short cache of opened values. It keeps plaintext in an isolate between requests and lets a use succeed after a revoke with no matching log row.

**Consequences.** Build rules hold the boundary: only the store imports the files that open a sealed value; only the store and `apps/uw-platform/ports/connectors.ts` import `use.ts` and `secret.ts`; nothing under `mcp/`, `engines/`, `runs/` or `agents/` imports the store. A JavaScript string cannot be zeroed, so the exposed text lives until garbage collection. The outcome search is a net, not a proof: the build rules are the proof. `manage` on the credential is enough to bind; a use still needs `editor` on the credential's own area. The binding, which names the workflow, is what keeps a delegated run to the credentials meant for it.

**Changes / changed by.** Builds on 0002, 0017, 0018 and 0019. 0021 adds the one file that opens a value for a person. 0042 rules that an assistant's effect is not a connector: it runs at the end of an assistant turn through its own port, never from a stage exit.

## 0021 A value is revealed in one uncached answer, and a break-glass reveal needs a second person

*2026-11-20.*

**Decision.** One route returns a value, uncached, to an interactive person: `revealCredential` (`apps/uw-platform/credentials/reveal.ts`) calls `openCredential`, and a build rule lets only `credentials/routes.ts` import it. The value is in no page, URL, event or log line; the browser shows it on an explicit action and forgets it after one minute, on Hide and when the page is left. A person who cannot `see` a credential is told it does not exist, while the log records the refusal. A reveal tells every other admin of the credential's own area by web push; the notice names the area and never the credential, has no cooldown, and a failed push does not hold the value back. A break-glass reveal is a reveal grant that waits for a second person: a grant given by an org admin who is not an admin of the credential's area counts for nothing until a second person who may `manage` the credential confirms it, and the database refuses a confirmation by the giver. A reveal grant lasts between 5 minutes and 24 hours.

**Why.** Rendering a value into a page leaves it where a proxy, a cache, the service worker or the back button could keep it. Saying "not permitted" confirms an id exists.

**Rejected.**
- Render the value into the page.
- `not_permitted` for a credential the asker cannot see.
- A separate break-glass table or command. The grant row already says who, for whom and until when; two columns say who confirmed it.
- Block the reveal until every admin's push is delivered. A person with no device, or a push service that is down, would lock every value.
- Requiring two org admins. An area admin could give the same grant alone, so their confirmation is at least as strong, and an area with an admin on hand should not have to find a second org admin.
- A Zulip post. It goes to the area's channel, whose members include people with no `see`.
- Sending the notice through the kernel's Notifier port. A wake names a workflow; a credential has none (recorded in `docs/exceptions.md`).

**Consequences.** An area admin may give themselves a reveal grant; the other admins are told at the reveal, not at the grant. An area with one admin has nobody to tell, and the access log is then the only record. A value shown in the browser can be copied by the person who sees it.

**Changes / changed by.** Builds on 0018, 0019 and 0020. 0058 adds `announce` to the Notifier port for channel notices; a reveal is still not posted.

## 0022 Platform secrets are read at the Worker's entry, from the Secrets Store first

*2026-11-20.*

**Decision.** `withSecrets(env)` (`apps/uw-platform/secrets.ts` and `apps/uw-ingest/secrets.ts`, over `packages/core/platform-secrets.ts`) runs before a request, queue batch, cron or run is handled, and returns the same bindings with every listed secret as a plain string under its old name. A secret `X` is read from the Secrets Store binding `STORE_X` when one is declared, and from the Worker secret `X` when none is, so both can exist at once and removing the binding puts the Worker secret back in use. A fallback is never silent: an unreadable binding turns the `secrets` health indicator red and logs the secret's name, while health itself only counts sources and never names a secret, because the probe is public. A value is read once per Worker instance and re-read every five minutes. Each binding is declared in the go-live wrangler file and copied into the live one secret by secret, each with an owner and rotation date in `infra/secrets-store.json`. Store names carry the environment. The AWS key pair for KMS is among them, bound to `uw-platform` only, with its IAM policy in `infra/aws/credentials-kms.json`; it is an IAM user, because a Worker has no identity AWS can trust to assume a role.

**Why.** Every secret was a Worker secret readable by the whole Worker. A stored value cannot be read back, so the move re-enters or re-issues every value by hand; how the code reads a secret and how the move is made reversible are both hard to change once production depends on them.

**Rejected.**
- Switching in one step with the binding under the secret's own name. What a deploy does when a binding and a Worker secret share a name could not be confirmed; with two names the rollback is a revert.
- Making every reader async. About twenty modules and their tests would change for no gain: least privilege here is per Worker, set by its bindings.
- Reading on every request with no memory.
- Names in the health indicator. Easier to act on, but the probe is public; the names are in the log.
- Amber while any Worker secret is still in use. Every environment would show Watch until its move is done and people would stop reading it.
- Moving the GitHub App ids and installation ids. They are not secrets.

**Consequences.** Until a person moves an environment, nothing changes there and health says so. The deploy token needs Secrets Store edit rights, and can then create, replace and delete stored secrets, though not read them. A rotated or revoked value takes up to five minutes to arrive. The runbook is in `infra/README.md`.

**Changes / changed by.** Builds on 0019.

## 0023 A collection is a stored definition over pages or records

*2026-11-21.*

**Decision.** Five rulings.
- **A collection's schema is data.** A collection is a row with one row per property; each property's settings are validated by the property catalogue in `packages/contracts/collections.ts`. On every write the whole definition is checked against every other collection, and a row is parsed by the schema compiled from the definition at runtime. A definition change that would break a saved view is refused with the views named. Each change advances the collection's version and keeps the full definition. The built-in collections (`apps/uw-platform/collections/builtins/`) go through the same create path. Changing a definition is a person's command needing `admin` on the collection's area; no verb does it. A property's type change is all or nothing across every row.
- **Values live in `pages.frontmatter`; relations in `page_links`.** No entity-attribute-value table and no runtime DDL; Drizzle stays the only schema. A collection page's frontmatter is written only through a collection command, so `pages` keeps one writer.
- **A collection owns no money.** The catalogue has no money type. Money is a read-through property from a closed set of feeds served by the budget module; no collection command writes one.
- **Computed properties are a closed set**, with rollups over a relation. No formula language.
- **A collection lists pages or typed records.** Each property declares its source (a frontmatter key, a typed column, a relation, a computed value, a read-through feed or a system field); the query engine compiles each to SQL and views do not know the difference. A write to a record goes through its owner module's command.

**Why.** The Notion databases the platform replaces are database-shaped pages with typed properties, relations and saved views. Building each as its own screen would make every new one a pull request.

**Rejected.**
- Zod in code only. Every new collection would need a deploy.
- A real column per property, as Twenty, NocoDB and Baserow do. Runtime DDL from a Worker breaks "Drizzle is the only schema", and data queried hard already lives in typed records.
- One JSON blob per view or per definition. A deleted property would leave dead filters behind; properties in their own rows let a saved view hold a foreign key to one.
- A stored money type behind a permission. It would be a second writer of figures the budget module owns.
- A general formula language. A parser, SQL compilation, a dependency graph and injection hardening; if one is ever wanted, an existing sandboxed expression library is used.
- Inline databases with a private schema inside a page. Every collection is a page type.

**Consequences.** Page types that hold collection rows have a permissive registry schema; their real schema is the collection's compiled one, and `create_page` refuses those types so a row is always created through its collection. A collection with very many rows may outgrow JSONB extraction; the answer then is a typed table under the last ruling, not runtime DDL.

**Changes / changed by.** 0024 classifies single properties. 0025 makes the directory row a person's profile. 0027 refuses a tier-named select on any built-in collection.

## 0024 A property can be classified narrower than its row

*2026-11-21.*

**Decision.** A collection property may declare a classification narrower than its row (`restricted` or `sensitive`) with a property rule: `steward`, the JD area whose grant reads it (or the row's own area); `role`, the least role on that area; and `owner`, whether the person the row belongs to reads it. An `admin` at `org` scope always reads it. `canReadProperty` and `propertyAccess` in `packages/core/acl.ts` apply it. The query engine enforces it in SQL before rows leave the database: a property the reader may not read is dropped from the select list, or projected only on the reader's own row. Filtering, sorting and grouping on it are refused unless the reader may read it on every row. Rollups and computed values over it are withheld. A property the reader may not read is not writable by them. Page reads drop the same keys (`apps/uw-platform/pages/property-rules.ts`). A property on a typed record narrows its record's row rule and never widens it.

**Why.** A directory row is `internal`: every colleague reads who works here. Its mailing address, phone and compliance fields are not. Classification per table cannot say that.

**Rejected.**
- Hide it in the screen. The JSON route, the agent verb and the export would still carry it.
- Split restricted fields into a restricted table. It works for the directory but not for an admin-made collection, and turns every narrower property into a migration.
- Refuse the whole row to a reader without the property's grant. The rest of a directory row is meant for everyone.
- Allow filtering on a property a reader may read only on their own row. It would still tell other rows apart.

**Consequences.** Every restricted property needs a steward; the definition schema refuses a narrower classification without a rule.

**Changes / changed by.** Extends 0017 to properties. 0028 hashes only the fields the exporter may see.

## 0025 A person's profile is their directory row

*2026-11-21.*

**Decision.** There is one page per person: the row of the directory collection for their `people` record. It is what the app opens wherever a person appears, so every person chip links to it, and nothing about a person is kept on a second profile screen. It shows the directory properties the reader may read (0024), a narrative body, and read-through lists of their open tasks, the programs and projects they lead or work on, and the pages they own, all through the collections query engine. A person edits their own contact fields and body; role, team, employment and compliance fields are written by the people who administer the directory. The directory fields are typed columns owned by the people module; the body is a page of type `profile`, written only by the people module's own command. A profile is readable exactly when the directory would list the person to the reader, so a chip never links to a Not Found; a pending or declined person has no profile.

**Why.** Two places to keep a person's details drift.

**Rejected.**
- A profile screen separate from the directory.
- Profile fields in `people`. It is the sign-in record, read at the edge on every request.
- Letting the page editor write a profile body. An editor of the directory's area could then rewrite someone else's body.

**Changes / changed by.** Builds on 0023 and 0024.

## 0026 A page is read under a band beside its page tree

*2026-11-21, amended 2026-11-24.*

**Decision.** Four rulings stand.
1. **The page tree lives in the sidebar.** On every wiki and knowledge page screen, the "Pages & Wiki" row opens into a branch: each area group the reader may read, the categories of the group they are in, and the pages at the top of their category, with the current page marked. It is built per request from the reads the wiki screens already use, so it shows only what the reader may read.
2. **A page is read under a band.** A full-width band holds the breadcrumb, Jump to a page, the actions, and in the reading column the JD ID, the title, a line of facts and the contents. The text sits directly on the page below it, followed by the neighbouring pages, the pages under this one, the pages linking here and the history.
3. **Edit mode has its own address** (`/pages/:pageId/edit`), its own form post and the editor's hooks, and draws the read view's frame and layout, so nothing moves when a person starts or stops editing. Esc returns to reading, asking first when unsaved text is not in a working draft.
4. **Kindle stays a human action**: Edit, Save and New page are the only orange controls. One theme role, `band`, was added for the read view's band.

**Why.** A reader reached a page through three screens and, once there, had only the breadcrumb to move on; edit mode was a different-looking screen.

**Rejected.**
- A second panel for the tree beside the sidebar. It takes 280 px from every page, and the sidebar already lists modules by area the same way.
- Read, Edit, History and Comments as tabs with a side rail. Cheapest to build, but keeps edit mode a different-looking card and adds a rail to every page.
- Edit on the read view's own address. The read view promises no field that can change the page; a separate address keeps that promise and keeps the editor's large script off the read view (0030).
- The read view's header inside a bordered card under the ordinary top bar. Built first; the owner found it did not separate the page's header from its text.
- Focus mode: dropping the sidebar, top bar and status bar and raising a sheet from the bottom of the window. This was this entry's original third point; 0029 overturned it because it repaints the whole page to change one word and loses the reader's place.

**Consequences.** Every knowledge page and wiki screen pays two or three extra indexed reads for the branch.

**Changes / changed by.** Departs from 0014 for knowledge pages. Point 3 was rewritten by 0029. Depends on 0030 for the editor and its working draft.

## 0027 An entity's place in the cascade is a placement row, and the JD map is a table an org admin writes

*2026-11-23.*

**Decision.** The platform organizes everything twice: by Johnny.Decimal area (where a thing is filed) and by the Strategic Cascade (why it exists). Neither is derived from the other. A cascade node is a page of a cascade type, at the tier its type names (`packages/contracts/crosswalk.ts` holds the tiers). An entity's place in the cascade is one row of `cascade_placements`, keyed by the entity's kind and id and naming one node; the entity's area stays on the entity. Placing needs write on the entity's area and read on the node's. The JD map is `jd_cascade_map`: one row per area, node and relation, many to many, declared only by an org admin, with every change audited. The crosswalk module owns these tables and writes no entity's own table; the crosswalk screen counts only areas the reader can read.

**Why.** They are different facts: a project filed in Finance can serve a field program.

**Rejected.**
- A cascade column on `pages`, `tasks` and `harness_items`. Each table has one owner, so the column would be written by three modules, and one of them is a kernel table. One placement table gives one writer and adds nothing to the kernel. The cost: no foreign key from a placement to three tables, so a placement can outlive a deleted entity; every count joins from the entity, so such a row is never counted or shown.
- Deriving the cascade from the area, or the area from the cascade.
- A portfolio or program select on each collection. That is duplicated-select debt; a test refuses it on any built-in collection.
- Letting an area admin declare the map. It relates an area to the whole organization's strategy, so it is an org decision.
- Auditing placements. A placement is filing, as a page's category is; it keeps only its last writer and time. A map row is a strategy decision and is kept in full.

**Consequences.** Placing work is a separate step from filing it, and the crosswalk's "Not placed" column is the list still to do. A node is retired, never deleted, so a retired node stops counting its placements without losing them.

**Changes / changed by.** Builds on 0015 and 0023. The cascade tiers above a portfolio (purpose, objective, principles) are not nodes under this entry; adding them is a new decision.

## 0028 A PDF is printed from the platform's own HTML, by Browser Run, with nothing fetched

*2026-11-24.*

**Decision.**
1. **The renderer is a platform seam, not a kernel port** (`apps/uw-platform/pdf/renderer.ts`), with one adapter over the binding and one that records jobs for tests. A failed render reaches the person as a closed-set reason; the log never holds the printed HTML.
2. **The engine is Cloudflare Browser Run** through the binding's quick action. No npm dependency is added.
3. **The browser is handed one self-contained HTML document and fetches nothing.** The Worker inlines the stylesheet and fonts, inlines each picture only after checking the reader may read it, and removes scripts and forms. Pictures are inlined within a byte budget (`IMAGE_BUDGET_BYTES` in `apps/uw-platform/pdf/print-html.ts`); past it they print as their alt text and the provenance says how many were left out.
4. **Any screen prints with `?format=pdf`**, running the same handler, reads and `can()` as the screen.
5. **Every PDF carries its provenance**: the source address, a reference, the filters, who exported it, the date, and a source hash of what was printed from, never of the PDF file. A page's hash is over its stored version, so anyone can recompute it; every page path hashes through one function (`apps/uw-platform/pdf/page-source.ts`). A stored export also records the hash of the file's bytes. The source hash covers only the fields the exporter may see, and says so when something was withheld.
6. **Print styles come from tokens.** Paper is Letter. Charts print as the server-drawn SVG.
7. **Links are footnoted on the server.**
8. **A binder is an ordered set of pages printed as one PDF**, with a cover, a contents list and continuous page numbers. A page the requester cannot read is left out silently.
9. **A binder always runs in the background** as a Cloudflare Workflow and is stored with a row in `pdf_exports`, which `apps/uw-platform/pdf/exports.ts` alone writes. A single screen renders in the request.
10. **A download checks `can(read)` again** on every area the export covers. An export expires after seven days.
11. **The agent verb `render_pdf` makes a PDF and never hands it over.** Its reply carries no bytes and its input has no recipient. Only a signed-in person can fetch the file.

**Why.** Cloudflare Access covers the whole host, so a browser could not load the app anyway, and inlining keeps the reader's own `can()` as the only gate. Hashing withheld fields would let a reader confirm a guess at a low-entropy withheld value by hashing candidates.

**Rejected.**
- Puppeteer or another npm package. The quick action does what is needed with no dependency and no session to manage.
- An HMAC-signed download link. A signing key is a new secret in every environment; Access plus the random id plus the `can()` check gives the assurance file downloads already rely on.
- A kernel port for the renderer. The kernel never prints.
- Page numbers in the contents list through `target-counter()`. Chromium does not implement it, and two passes would double the cost of every binder.
- Letting the browser fetch the app with an Access service token. A failure there would print a login page or let the browser read as someone it is not.
- Storing an export as a page file. A PDF is an output, never a record; an export expires.

**Consequences and what it costs if wrong.** A new screen prints with no extra code. The browser's handling of the print stylesheet, `data:` fonts and a large inlined document is proven only against a fake until an environment prints; fixes belong in the print files, not the shape. The image budget is a guess at Browser Run's limit. A page or view rendered by `render_pdf` runs inside the request; a very large one would move to the Workflow. The Workflow renders as the requester's live principal, so a grant revoked between queueing and rendering leaves that area out. Without a signed link nobody outside Access can download an export; an outside recipient needs a new decision. Redline and appendix modes and scheduled output wait for suggested changes.

**Changes / changed by.** Confirms 0002 for a new verb. Uses 0012's charts and 0024's withheld fields.

## 0029 The design system is a calm page of five shapes, revealed on intent and edited in place

*2026-11-24.*

**Decision.**
1. **A page, not a pile of cards.** Content sits on one surface; groups are separated by space and a hairline. A frame is kept for an object a person can open, move or act on.
2. **Quiet until asked.** Row actions, menus and handles appear on hover and focus-within, and are always shown on touch. Never hidden: a gate, a refusal reason, the count of what waits on a person, and the view's one primary action.
3. **One loud thing per view.** At most one filled primary button. Kindle marks a human action and nothing else; Save is that action.
4. **Reveal in four steps.** A hint on hover or focus; an anchored menu or popover on click; a side panel that keeps the list in view and puts the item in the address, so it works without JavaScript; a full page only for long work. Reading never needs a modal.
5. **Five page shapes.** Every screen is a List, Document, Form, Board or Overview, each a component in `packages/ui/shapes/`. A screen sets no grid, maximum width or page padding of its own. A sixth shape is a design change.
6. **Edit in place.** Editing is asked for, with a pencil or an Edit button. Once asked, the text becomes fields where it is, and nothing on the page moves.
7. **Six text styles.** Uppercase stays only in table heads.
8. **Three motion tokens**, in `packages/ui/tokens/effects.css`, with an instant swap under reduced motion.
9. **One way to do each thing.** A screen imports its parts from `packages/ui` and never writes a button, heading or card frame class string itself; a missing part is added there first. `tools/ui/one-way.test.ts` holds it.

`design-system/` is the reference a person and an agent read before UI work. It is produced in Claude Design and synced; code never imports it and nobody hand-edits it. The values stay in `packages/ui/tokens/`.

**Why.** The tokens were locked and the frame was the prototype's, but nothing sat between them: no rule for how parts combine, when controls appear, or what a new screen starts from. On 2026-11-24 the repository showed 13 different class strings on one heading level, 19 screens drawing the card frame by hand, and buttons as class strings used more than fifty times with no button part at all.

**Rejected.**
- Always editable, as Notion is. Every click becomes a cursor and a tap meant to select text can change it; the owner named stray edits as the reason to keep an explicit Edit.
- Keep the focus-mode sheet of 0026.
- Edit on the read view's own address. It would break the read view's promise and ship the editor script to every reader.
- The uW Generative Glass design system. A different look, which would mean new tokens and a redesign, not a cleanup.
- Leaving the look alone and adding only a lint rule. A rule against hand-written class strings needs the parts it points to.

**Consequences.** No screenshot check holds this look; a person checks it by eye in light, dark and phone width. Unbuilt modules sit behind a "More" row in the sidebar, and the status bar is one dot in the top bar that opens the same facts.

**Changes / changed by.** Amends 0014 (keeps the frame, withdraws the card canvas, uppercase labels, heavy badges, dimmed modules and status bar). Overturns 0026's original third point. Withdraws the intent in 0007 and 0011 that `design-system/` replaces the token files. Depends on 0030 for the editor.

## 0030 Pages are edited in Milkdown Crepe, shared through a sync hub, and saved as markdown

*2026-11-20, amended 2026-11-23. Formerly a second 0017.*

**Decision.**
1. **Markdown stays the record and is the editor's own source.** The edit screen uses Milkdown with its Crepe interface. Milkdown parses markdown and writes it back, so the editor loads the page's markdown directly and Save sends the markdown it writes. A small plugin keeps the wiki's own syntax (`[[links]]`, `![[embeds]]`, callout markers) as typed.
2. **A page the editor would change opens as text.** The browser compares the meaning of what the editor would write with what was saved; if they differ, the page opens in a plain text field with a line saying why. No page is rewritten by being opened.
3. **The editor is its own script and stylesheet**, loaded only on the edit address. The content security policy still allows no inline style.
4. **A working draft is shared, per page version.** `PageDraft` is a Durable Object named for the page and version. Everyone editing that version joins it over a WebSocket that admits only a person who may write the page. Undo takes back only the person's own edits. If the draft cannot be reached, the person edits alone.
5. **Nothing reaches readers until Save.** Save is one command with the draft's markdown and a snapshot. The old version's hub closes only if its document equals that snapshot; otherwise it keeps the draft and tells the people in it.
6. **The first content is the same for everyone.** The fill is built with a fixed client id, so two people arriving together produce the same bytes.
7. **A save from elsewhere is caught at Save and announced before it.** The browser checks the page's version periodically; a stale draft's Save is refused and the screen keeps what was typed, edited alone, so two people's refused text is never merged.
8. **A draft socket is admitted for a bounded time**, so a revoked grant stops a person's edits within minutes.
9. **Links to pages and files are added from the editor.**

**Why.** People coming from Notion expect a formatted editor and to see each other typing. The platform's record of a page is its markdown, saved as numbered versions, and agents read and write that markdown directly.

**Rejected.**
- An editor with its own document shape, converted to and from markdown. The first build used one; every conversion was a place to lose formatting, and pasted markdown arrived as plain text.
- Save the Yjs document or the editor's JSON as the record. Agents, search, links, embeds and history all read markdown.
- Autosave straight to the page. The owner asked that a page not change by being opened or typed in, and readers and agents would see half-written procedures.
- Merge an agent's write into the open draft. It needs the editor's parser and schema to run in the Workers runtime; the draft is told instead.
- One sync hub per page, reset on Save. A browser that still held the old draft would merge it into the new one on reconnect. A hub per version cannot be rejoined with stale text.
- Fill the first content on the server. The Worker would have to run the editor's parser.
- Hocuspocus or a hosted collaboration service. Either adds a server or a vendor outside Cloudflare.
- Restyle Crepe in the platform's tokens in the first change.
- Block storage, and an "always editable" preference. See Part 3.

**Consequences.** A working draft lives in its hub's storage, not in Postgres, until it is saved, discarded or idle for 30 days. Crepe's image block stores a picture's display size in its alt text, which the owner accepted. A hub holds its sockets open without hibernation, so it is billed while people edit. Rendering is not cached; a very long page is slow to read, and caching the rendered HTML per version is the next step if real pages are that long. A draft is stored as one value under Durable Object storage's size limit; a very long page with a long editing history might not fit, and this has not been measured. Where the hub's binding is absent, people edit alone.

**Changes / changed by.** 0026 and 0029 set the screens around it.

## 0031 Knowledge pages are filed in a category, and everyone reads 00-09

*2026-11-20. Formerly a second 0018.*

**Decision.**
1. **A knowledge page is filed in a category.** A page of type `knowledge` carries a required two-digit `jd_category`; its area is that category's decade. A create or save whose category and area disagree is refused. A page may carry a JD ID, which must begin with its category.
2. **An area is always one decade.** `60-79 Field Programs` is a cluster: a label over two areas in navigation. A cluster holds no pages and takes no grant.
3. **Everyone approved reads 00-09.** Approving a person gives them `viewer` on 00-09, audited with the action `default`. Other areas need their own grant.
4. **Moving a page to another area needs the editor role in both.** The page keeps its id, so links keep working; its JD ID is cleared.
5. **A category's name is data**, set by an area admin.

**Why.** The wiki being replaced is organized by Johnny.Decimal numbers, people already cite pages by number, and the platform scopes grants by area. Filing has to decide who can read a page.

**Rejected.**
- Folders or free nesting in place of categories. A tree with no numbers would lose the address every existing page has.
- A grant on the cluster. It would read two areas with one grant, which 0015 removed for a reason.
- Everyone reads everything. Open reading is a visible `org` grant, not the default.
- Category as a tag. A tag does not decide who can read a page.
- Per-page sharing and private personal pages. A page's area is its scope; private pages are an open question.

**Consequences.** A page cannot be created without a category, so an import of existing content must derive one for every page or list the page for a person to file. Search, the Quick Switcher, backlinks and embeds show a person only pages in areas they can read, so two people can see different results for the same words.

**Changes / changed by.** Builds on 0015.

## 0032 Two long-lived branches: work lands on develop, releases reach main by merge commit, and there is no hotfix branch

*2026-11-12. Supersedes 0008.*

**Decision.** `develop` is the integration and default branch. Work is pushed straight to it or reaches it through a pull request; it requires no pull request, no passing check and no up-to-date branch, and keeps only linear history with force-push and deletion refused. An issue is optional. CI runs on every push to `develop`, and staging deploys only after that CI passes. `main` is the release branch: it only ever receives `develop`, through a release pull request merged with a merge commit by an owner, and production deploys by dispatch on a version tag whose commit is on `main`. Pull requests into `develop` are squash-merged. There is no hotfix branch into `main`: an urgent fix lands on `develop` and a release follows. Review is an owner's step; an agent says a pull request is ready and stops. Work happens on normal branches in the main checkout, never in a git worktree. Nothing reaches `main` or production without an owner's word. `AGENTS.md` sections 7b and 8 are the procedure.

**Why.**
- **Direct pushes to `develop`.** With a small team and CI in about six minutes, a required pull request per change was slower than the risk it removed; a red push never reaches staging and opens an alarm issue.
- **No hotfix branch.** A branch name is chosen by its author, so a `hotfix/*` exception could not prove the branch is a hotfix, and any branch could use it to skip `develop` and staging.
- **Squash into `develop`.** One commit per change keeps a straight history that is easy to read and revert.
- **Merge commit into `main`.** A squash would copy `develop`'s work into a commit `develop` never contains; the branches would diverge and every later release pull request would re-list already-shipped commits.
- **`develop` is always releasable.** Work not ready to ship stays on its branch or merges behind a flag that is off in production; nothing is cherry-picked into `main`.

**Rejected.**
- The protocol of 0008: issues as the only work list, pickup by label, a Codex round started by the author on every pull request.
- A hotfix path into `main`.
- Squash or rebase for release pull requests.
- Agents starting their own review, with reviewer subagents or a review workflow.
- Git worktrees for builds. Work in progress shares one checkout and a second task waits or stashes; the owner chose that cost.

**Consequences.** CI refuses a pull request into `main` from any branch but `develop`. Staging deploys are queued, never cancelled mid-migration, and each checks that its commit is still `develop`'s tip. The platform's own merges (the Merge stage) go to the default branch, so workflow pull requests land on `develop` too.

**Changes / changed by.** Supersedes 0008.

---

## 0033 A platform module queries Postgres directly, in its own data files

*2026-11-25. Amends 0001. Changed by 0067.*

**Decision.** Only the workflow kernel reaches Postgres through a port. A platform module under `apps/` uses Drizzle directly, and only in its own data files: a file imports Drizzle or the schema only inside a module that declares the tables it owns, and never in a route or handler file, a component, a view, an island or any file that imports Hono. Other code calls the module's functions. A module writes only the tables it owns and may read another module's tables in a join. `tools/architecture/data-files.test.ts` holds this.

**Why.**
- **A port needs a second implementation to earn its cost.** There is one database by decision, and the kernel's own Store port has one Drizzle implementation that the sim binds to an embedded Postgres.
- **Queries are proven on a real database.** Constraints, transactions, locks and access rules fail only there, so a port that let a module fake its tables would hide the bugs that matter.
- **The old rule was not held.** "Application code reaches Postgres only through a port" had no check, and most files that broke it had no recorded exception.
- **What protects the data is ownership and place.** One writer per table and `can()` on every route were already checked; this adds the missing one, that a query lives in a known place.

**Rejected.**
- A port, a second adapter and a contract suite for every platform module. Each port would have one real implementation, and every new module would pay for the layer before its first query.
- Leaving the rule and recording each file as an exception. Nothing stopped the next file.
- Refusing reads of another module's tables. Collections, the crosswalk and pages join across modules today, and splitting those joins would move work from the database into the Worker.

**Consequences.** The per-file exceptions for Rule 2 and Postgres are removed from `docs/exceptions.md`. The offline replica does not reopen this decision (ADR 0067): no platform module runs in the browser. What a replica may hold is read on the server by sync sources in `apps/uw-platform/sync/`, which query Postgres like any other module, and the browser holds the result in its own store behind `ReplicaStore` in `packages/sync-client`, which is the client's data and not a module's. A port is needed only if a platform module itself has to run against a store other than Postgres.

**Changes / changed by.** 0067 answers the question this entry left open for offline: the offline reads live in sync sources on the server, so no port is added.

---

## 0034 Policies, charters and decision pages are gated page types; policies resolve by a pure function over a policy chain

*2026-11-25. Builds on 0027. Changed by 0035.*

**Decision.** A policy is a page of type `policy` (Core), a charter a page of type `charter` (Strategy) and a decision page a page of type `decision` (Agents). All three are gated: an agent's new page lands `suggested` and only a person confirms it; an agent's save to an active policy or charter is held as a suggestion set (0035). A policy's frontmatter holds its enforcement (`required`, `default` or `template`), `applies_to` (a cascade node or product page, or none for the whole organization), `supersedes` (policy ids), `effective_from`, `effective_until`, and `copied_from` (the template page and version a copy was made from). Its level is the type of the page it applies to, or `organization` when it applies to none; it is never stored on its own. A save is refused with `applies_to_not_found` when that page is not a live node or product the writer can read. Charters and decision pages name what they apply to the same way.

The policies for an item are worked out by `resolvePolicies` in `packages/harness/policies/`, a pure function over a **policy chain**: the item's product (its page or the nearest product above it), the item's own placement or else the product's, that node's parents through the program and portfolio relations, then the organization. Most specific first; an uncopied `template` takes no part; a `default` drops when a policy further down supersedes it; a `required` one stays and the attempt is recorded as a conflict; a supersession from the same level or above has no effect and is recorded too. Resolution runs over every active policy on the chain, read in full, then the answer keeps only the policies the reader may read. A conflict shown to a person is judged on the chain that holds both policies. A decision page replaces only one decided before it. `resolve_context` returns them beside the learnings, with the decision pages on the same chain.

A copy of a template policy keeps its own text. `templateDrift` (kernel) reports a copy whose template has a newer version, or is retired or gone; adopting the update is a person's save of the template's current text and version.

A charter's NISO sections are level-two headings in its body, Need, Idea, Strategy, Outcomes, Risks and Roadmap, in that order; a decision page's are Context, Decision and Consequences. A save without them is refused with `sections_missing`, naming the missing ones.

A policy's page and the Policies screen show its level, target, enforcement, dates, template and every conflict it is part of.

**Why.**
- **One fact, one place.** Storing a level beside `applies_to` would let the two disagree; reading it from the page's type cannot.
- **Supersession is judged when it is read.** Whether one policy is below another, and whether the replaced one is `required`, can change after a save: a node is moved, a policy is confirmed or retired. Refusing on save would let a later change make a saved page wrong without anyone touching it. Showing the conflicts where people read policies makes that judgment visible instead of silent.
- **The kernel can prove precedence and drift.** Pure functions run in the sim and in unit tests without a database, the way the ship rule does (0001, 0003).
- **The organization needs no node.** 0027 keeps the tiers above a portfolio off the cascade; an empty `applies_to` says "everywhere" without reopening it.
- **People edit bodies, not frontmatter.** The page editor shows the body; sections as headings keep a charter or decision page editable in place and still readable by a machine.
- **Obligations never change silently.** A copy records the version it took; a newer template is a report and a deliberate save, not a live link.
- **Agents suggest; people decide.** 0002 keeps agents short of decisions.

**Rejected.**
- A `level` field beside `applies_to`. Two facts that can disagree.
- Refusing on save a policy that supersedes a `required` one. It can become true later without a save; recording the conflict at resolution is always current.
- A `policies` table. A policy is a document with versions, links, search and suggestions, which pages already are.
- NISO sections as frontmatter fields. The editor does not edit frontmatter, so charters would be writable only through the API.
- A separate `resolve_policies` verb. `resolve_context` is what every agent session reads first, and the verb registry stays small (0002).
- Leaving out policies the reader cannot read before resolving. A readable default would then look in force when an unreadable descendant has replaced it.
- A copy that follows its template live. A template edit would change every obligation made from it without anyone deciding.

**Consequences.** An agent reads policies and decision pages through `resolve_context`; a person reads them on their pages and on the Policies screen. A policy in an area the reader cannot read still takes part in resolution, so a readable default may be absent from the answer; its page names the conflict only when the reader can read both policies. Working out a policy's conflicts reads each policy that names it, so the Policies screen does work in proportion to the policies it lists. Not built here, each its own piece of work: attestation (#203) and the lean default policies (#255).

**Changes / changed by.** 0035 replaces the refusal of an agent's save to an active policy or charter with a suggestion set. 0037, amended 2026-11-27, holds an agent's save to an active decision page as a review set too.

---

## 0035 An agent's save to an active policy or charter is a whole-document suggestion set a person decides

*2026-11-25. Builds on 0002 and 0034. Part of #197.*

**Decision.** `page_suggestion_sets`, owned by the pages module, holds a proposed title, frontmatter and body for one page over a base version. An agent's `write_page` to an active page whose type declares `agentSuggests` (policy and charter) runs every check a save runs and is then held as a set instead of written; `write_page` answers the set's id. Each agent holds at most one pending set per page, and a later save replaces it. `accept_suggestion` saves the set through the ordinary save path as exactly one new version and records who accepted it and the version made; `reject_suggestion` records the decision and changes nothing. Both are person-only, only the page routes and the review screen import them (a dependency rule holds this), and a database trigger keeps a decided set as it was decided. A set whose base version is no longer the page's version is refused as stale and can only be rejected. A set carries a revision that each save by its agent bumps; a decision names the revision shown and is refused with `suggestion_changed` if it moved. A decision locks the page before the set, as a save does, and records its request id so the same request is answered once.

**Why.**
- **The PRD says the in-place write does not exist** for these types (PRD, Suggested changes); before this, the only alternative was to refuse the agent outright.
- **A whole document is enough to decide on.** The review screen shows text and properties as a line diff against the base version, which is all a person needs to accept or reject the set as a whole.
- **Accepting is a save.** Going through the save path keeps every check (frontmatter, sections, `applies_to`, links) and the one-version-per-save history, so a suggestion can never write something a person's save could not.
- **One writer per table.** The pages module owns the set, as it owns versions.

**Rejected.**
- Anchored suggestions per passage now. They need anchors that survive edits and an export format; the PRD's whole-set accept does not need them. They stay in #197.
- A pending row in `page_versions`. Versions are immutable history; a pending change is not part of it.
- Rebasing a stale set automatically. A person would accept text written against a page that has since changed.
- Holding agents' saves to every gated type. Learnings, skills and personas keep their own confirmation and activation rules; the PRD names policies, charters, contracts and work orders.

**Consequences.** Contract and work order pages, when they exist, declare `agentSuggests` and get the same path. Anchored suggestions, named review sets and revision marks in markdown, PDF and DOCX remain #197's.

**Changes / changed by.** Changed by 0037: an agent's save to an active policy or charter is now a review set of suggested changes, and anchored suggestions, review sets and markdown marks are built there; amended 2026-11-27, decision pages and impact stories are held the same way, and each other gated type's own path is named there. Suggestion sets already pending are still decided as here.

---

## 0036 A measure runs a pinned package in a sandbox, after a trial and an activation by a person

*2026-11-25, amended 2026-12-07.*

**Decision.** Six rulings.
- **Measuring is data, not a pull request.** A measure is a page that names a runtime from a closed set, an exactly pinned package, a command as an argument list with only `{address}` and `{host}` filled in, its resources, its schedule, and how its values are read from JSON output. An agent can write one. A new runtime is reviewed code; a new tool within a runtime is not.
- **An agent authors through typed verbs.** The agent is any MCP client on `/mcp`; there is no chat box. It saves a measure with `save_measure` and a dashboard with `save_dashboard`, whose fields are typed in the tool list and whose replies name every problem with its field. It never writes frontmatter or panel YAML; the platform writes the page.
- **A person runs the trial and a person activates.** Run trial and Activate are platform commands needing `admin` on the measure's area, not harness commands, since a measure belongs to an area and not to a harness. No verb starts either, and no verb makes a dashboard active. A change to the tool, package, command or resources returns the measure to `suggested` and needs a new trial.
- **What runs is exactly what the trial ran.** The trial records the dependency lock with hashes; activation fixes it; every run installs with hashes required.
- **The sandbox reaches only what it measures.** The measure container has the internet off; the egress proxy allows the package index while installing, then only the origin of the resource being measured and that origin's `www.` sibling (apex and `www.`, same port), over `https` only, never a private address, and records every refusal. A plain `http` address is refused. A site's address is recorded as its canonical one, after its redirects. A measure holds no credential.
- **Observations are typed records, and a failure is never zero.** One owner table holds every measure's observations, with values validated against the measure's version, read through the measures module and its verbs; the database refuses values on a failed observation. A failed observation is kept with a closed-set reason and left out of every figure. A tool that exits 0 but reports a failure is caught by the measure's optional failure path, a JSON pointer such as `/error`: anything there but null, false or empty text makes the observation failed, with no values. Dashboards are pages of a closed set of native panels, drawn with the existing chart part; no custom HTML or script runs in them.

**Why.** The first dashboard asked for (GEO scores of the organization's websites) was built outside the platform as a scheduled GitHub workflow that committed a JSON file, read by an artifact page that ran a query as each reader. That made a repository the database and a chat artifact the screen, and kept the numbers out of every other page. A person asking for a dashboard should get it without a code change, and its numbers should be platform records that any page, export or agent can read under the same access rules.

**Rejected.**
- A reviewed adapter in code for every new measurement. Each dashboard would wait for a pull request and a deploy, which is the reason the first one was built elsewhere.
- Running the tool in GitHub Actions and reading the results from the repository. It makes a repository the record, puts the schedule outside the platform, and gives the numbers no area, classification or access check.
- An agent starting the trial itself. It would run third-party code chosen by an agent with no person having seen the package, version or hosts.
- Letting the tool reach any host. A measure could be used to fetch arbitrary addresses from the platform's network.
- Pinning the connection to the address the egress checked. The egress checks a name's addresses once for each job and the Worker's `fetch` resolves the name again for every request, and nothing on Workers joins the two: `fetch` takes no IP address and no `Host` override, `resolveOverride` works only inside our own zone, and a raw socket cannot reach sites behind Cloudflare. HTTPS binds the connection instead: `fetch` verifies the certificate of a host outside our zone, so a name is answered only by a server holding a publicly trusted certificate for it.
- Following a redirect to any host, or allowing every subdomain of the resource's domain. The `www.` sibling covers the commonest redirect (apex to `www.` and back) and nothing broader; a site that redirects elsewhere is recorded at its canonical address.
- Treating a tool's exit code as the only sign of failure. `geo audit` exits 0 with a score of 0 when it cannot fetch a site, and that 0 would count as a score.
- A table per measure. Runtime DDL breaks "Drizzle is the only schema" (ADR 0023).
- Custom HTML dashboards in the first version. They need an isolated origin and a sandboxed renderer, and every panel the first dashboards need is native.
- The agent writing measure frontmatter and panel YAML with `write_page`. A save refused as `invalid_frontmatter` tells the agent nothing it can fix by, and YAML written by a model is the commonest failure.
- A record collection over observations in the first version. It needs a new row source, a property source for JSON values and a collection created inside activation; the panels, the JSON route, CSV and the verbs cover the first dashboards.
- Waiting On You entries for measures. Waiting On You is a view over harnesses and a measure has none; the measure's page and a Measures screen show what waits.
- Waiting for the chart spec of section 26 (#199) before drawing panels.

**Consequences.** A measure that needs a key waits until a measure can use a credential by reference (ADR 0020), which is an open question. A resource whose canonical address is plain `http` cannot be measured: its run records the refused host, and the measure's form and the job's schema still accept the address. Tools that print only text cannot be measures until a text runtime is reviewed. A run is done under the activating person's authority, a trial under that of the person who pressed Run trial, re-read at each step since no request outlives the press (recorded in `docs/exceptions.md`), each resource read again under that authority in its own step and skipped when it is no longer readable, and a measure pauses when its activator loses `admin` on the area. A paused measure, unless retired, is activated again by an admin pressing Activate, who becomes its activator. A person's edit or restore of an active measure or dashboard, or an agent's save of one, returns it to `suggested` and pauses the measure in the same transaction. A run belongs to the activated version it was asked under and stops, without pausing the measure, once a later version is activated. At most four runs hold a sandbox at once, trials and requested runs included; a run that finds no free slot waits queued and the minute job starts it when one frees, and a scheduled run whose job cannot be created is retried each minute for up to an hour after its slot. A resource step that fails past its retries is recorded failed and the run goes on, and every run closes from what it observed against what it planned, so a run that leaves a resource unmeasured is never ok. A started run with no progress for an hour is closed as stalled. A stored export records the areas of every dashboard, measure and resource its panels drew from, so downloading it later needs read on each of them. Activation judges only the trial observations the activating admin may read, and needs at least one ok among them. A resource serves portfolios, programs and projects only; serving a product page waits for a collection that lists products. Raw output is deleted after 13 months by the nightly job, not by a bucket lifecycle rule. Panels move onto the chart spec when #199 is built.

**Changes / changed by.** Changed by 0038: the chart spec is built, and panels stay on their own chart parts until a chart query reads observations. Amended 2026-12-07: the sandbox reaches a resource over `https` only, where the entry first said "same scheme and port"; pinning the connection to the checked address was rejected, and a resource whose canonical address is `http` can no longer be measured.

---

## 0037 Suggested changes are anchored spans grouped in review sets, accepted as one save, and carried through markdown export as CriticMarkup

*2026-11-26. Builds on 0035 and 0028. Changes 0035. Part of #197.*

**Decision.** Six rulings.
- **Words.** A **suggested change** is an insertion, deletion, replacement or comment anchored to a span of one page version; a **review set** is a named group of them decided together. "Revision" stays the Iterate run's draft page.
- **Anchors.** Each change records W3C-style text position (start and end offsets into the base version's body, in UTF-16 code units, as JavaScript counts them) and a text-quote selector (the exact text and up to 32 characters before and after). `resolveAnchor` keeps the position while the text there still matches its quote, otherwise finds the quote with its context, otherwise the exact text alone, and reports the anchor as orphaned when what it looks for is missing or appears more than once. A proposal with an orphaned anchor is refused with `anchor_orphaned`; one whose changes overlap is refused with `changes_overlap`. Two insertions at one point overlap; an insertion at either end of a span does not.
- **Tables.** The pages module owns `page_review_sets` (page, name, base version, an optional proposed title and properties, status, author, request id, revision, who decided, when, the version made), `page_suggested_changes` (the set, its position, kind, anchor, proposed text, note, author) and `page_review_decisions`, an append-only audit row per decision. Migration 0076 refuses changing or deleting a decided set; adding, changing or removing the changes of a decided set; and any UPDATE or DELETE of a decision, as 0072 does for suggestion sets.
- **Deciding.** `accept_review_set` locks the page, then the set, applies every change but comments to the base text and saves the result through `updateWithin` with the base as the expected version: exactly one `page_versions` row and one decision row, in one transaction. `reject_review_set` writes the decision row and no version. Both are for a person who may write the area, name the revision they read, and answer a replayed request once; a set over an older version can only be rejected. Only the page routes and the review set screen import them (`review-decisions-only-from-page-routes`).
- **Agents.** An agent's `write_page` to an active policy or charter becomes the agent's one pending review set: the body as word-level suggested changes against the stored body (jsdiff's `diffWordsWithSpace`), and a changed title or properties carried on the set and applied with it. A later save replaces the set's changes and bumps its revision. No agent principal can save a gated page's body directly: the agent writer diverts or refuses, and the person save path now refuses any principal that is not a person on a gated type. `write_page` answers `reviewSetId` instead of `suggestionId` (contract 15.0.0). People propose review sets with `propose_review_set`, or from the page: an edited copy of the text, diffed word by word, or a pasted marked export.
- **Export.** `GET /api/pages/:pageId/export?mode=marked|accepted|original`, default `accepted`. `accepted` is the clean current text with embeds written out; `original` is the stored text verbatim, the text a marked export's marks are over; `marked` is the stored text with the changes of every pending review set over the current version in CriticMarkup, a comment as `{==span==}{>>note<<}` and a note on any other change as a following `{>>note<<}`, leaving out a change that overlaps one already marked and counting it in `left_out`. Every export's front matter is stamped with `source: slug@version`, `exported` (`formatDate`), `sha256` (`pageVersionHash` of the version as shown to the exporter, as the PDF footer does) and `mode`. `parseMarked` reads CriticMarkup back into the text under the marks and the same suggested changes; `verifyExport` recomputes the hash from the stored version and checks the source, the title and the text under the marks, so an edited file or a later version fails.

**Why.**
- **A version is history, a suggestion is not (PRD, Suggested changes).** Keeping changes in their own rows, applied only by a save, keeps `page_versions` at one row per save and makes a decided set and its audit row permanent.
- **Position first, quote second.** Offsets are exact while nothing moves; the quote is what survives an edit elsewhere or a trip through a plain-text file. Refusing on a missing or doubled quote is cheaper than accepting text into the wrong place.
- **Accepting is a save.** Going through `updateWithin` keeps every save check and the one-version-per-save history, so a review set can never write something a person's save could not (0035).
- **Word-level changes are what a person reads.** A whole-document set showed a line diff and could only be taken whole; word changes show exactly what an agent altered and still decide as one unit.
- **CriticMarkup is plain text.** It diffs, survives any editor and reads back without a binary format; the hash ties the file to the version it came from.
- **jsdiff** (`diff`, BSD-3-Clause, pure JavaScript, typed) runs on Workers and in Node and replaces hand-writing a word LCS beside `pages/diff.ts`.

**Rejected.**
- Suggested changes as rows of `page_versions`, or a pending version. Versions are immutable history.
- Keeping the agent's whole-document suggestion set for the body. It cannot be anchored, exported as marks or reviewed change by change.
- Rebasing a stale set onto the new version automatically. A person would accept changes placed by a guess.
- Guessing among several matches for a quote. An orphaned anchor is reported.
- Expanding embeds in `marked` and `original` exports. Embedded text is not the page's own and would shift every offset; only `accepted` writes them out.
- A hash over the exported file. The source hash must resolve against the stored version in every mode, as the PDF footer's does; the file is checked by recomputing.
- A separate import command. `propose_review_set` takes anchors, and the page's form reads a marked export into them.

**Consequences.** Offsets count UTF-16 code units, so a client counting code points must convert. A page whose own text contains CriticMarkup delimiters reads back exactly, because a marked export escapes them (amended below). A review set leaves slug and parent alone, and its status follows the rules of an ordinary edit (amended below). Suggestion sets pending before this change stay decidable on their screen, and nothing makes new ones. PDF redline and appendix modes, DOCX tracked changes and their import, and marks shown inline in the read view remain #197's.

**Changes / changed by.** Changes 0035: an agent's save to an active policy or charter is now a review set.

**Amended 2026-11-27 (review of PR #262).**
- **An anchor covers exactly its quote.** `textAnchorSchema` refuses an anchor whose `end - start` differs from the length of `exact` (contract 15.4.1), and `resolveAnchor` orphans one rather than trusting either offset, then keeps the position only when the whole quote fits inside the text there. An accepted deletion or replacement can never reach past the text it quoted.
- **Accepting is an ordinary edit.** `acceptReviewSet` takes its status from `ordinaryEditStatus`, the rule `updatePageWith` uses, with the page's own status requested: an issue mirror refuses with `issue_mirror`, and an edited active measure or dashboard returns to `suggested`. It passes the same `measurePauses` effects, so an accepted change to an active measure pauses its activation in the same transaction.
- **Which gated types an agent suggests to.** `agentSuggests` is declared by `decision`, `policy`, `charter` and `impact_story`, so an agent's save to an active one becomes a review set. The other gated types keep their own path and an agent's save to an active one is refused with `gated_page`: a `skill` is instructions agents run and a `persona` is an agent's identity, toolset and budget, so a person confirms each whole, never as word changes taken in passing; a `learning` is replaced by a new learning that supersedes it, confirmed whole; a `measure` and a `dashboard` run a pinned tool and return to `suggested` on any edit, to be trialled and activated again (0036); the `platform` page lists the repositories agents may dispatch to, so no agent proposes changes to it. `agentEditOfActive` names the path per type and a test walks every gated type.
- **The marked format round-trips.** In a marked export every CriticMarkup delimiter (`{++`, `{--`, `{~~`, `{==`, `{>>`, their closers and `~>`) in the page's own text, a proposed text or a note is written with a backslash before it, and a run of backslashes just before a delimiter is doubled, so `parseMarked` reads back the same text. A point comment just after a change with no note is written `{====}{>>note<<}`, so it stays its own change instead of becoming the note of the change before it. Hand-written CriticMarkup with no backslashes reads as before.
- **The stamp covers the changes.** A marked export's stamp adds `changes_sha256`, the sha256 of the canonical JSON of the exported suggested changes in text order (kind, anchor, text, note). `verifyExport` takes the stored changes, recomputes the hash from them, and refuses with `changes_mismatch` when the stamp or the changes read from the file differ, so an edited replacement or note fails while the version `sha256` stays the provenance of the base text.
- **A stamped import is checked first.** The review set form reads a pasted file with front matter only after `importedMarks` checks its stamp against the open version: its mode is `marked`, its `source` is this page at this version, its `sha256` is the open version's as this reader sees it, and the text under its marks is the stored text. Another page, an earlier version, another mode, a changed text or a lost stamp is refused in place, naming which. Text with no front matter is taken as hand-written CriticMarkup, checked only by the anchors.
- **Property changes are shown.** The review set screen lists each readable property the set would change, with its value now and the value proposed, under the same withheld-property rules as the page (`shownFields`); when a property the reader cannot read is part of the proposal, it says so.

---

## 0038 A chart is a spec over a whitelisted query, drawn with its lineage and the rows it drew

*2026-11-26, amended 2026-11-27. Builds on 0012. Changes 0036. Part of #199.*

**Decision.** Six rulings.
- **A spec, not code per screen.** A chart is a Zod-validated spec in `packages/contracts`: a type from a closed set, one query by key with typed parameters, encodings and formatting. Screens, exports and the `render_chart` verb all draw through one function, and the standard charts are specs defined once by key.
- **A whitelist, refused by name.** A spec may name only a query on the platform's whitelist. The key stays a free word in the schema so that one off the whitelist is refused with `chart_query_not_allowed`, parameters that do not fit with `malformed_command` naming the fields, and a column the query lacks with `chart_encoding_unknown`. A query runs under the reader's access; `render_chart` is gated `viewer` on the workflow's area.
- **One set of rows.** The picture, the table on the screen, the CSV and the JSON are drawn from the same rows the query answered, unchanged, and every figure drawn is in the SVG as text. Amended 2026-11-27: a spec that splits its series names exactly one y column; a series over several measures is refused by the spec schema (`malformed_command` at `encodings.y`) rather than drawn, since the drawing pivots one measure per series and would drop the rest while the CSV kept them. Drawing every series-and-measure pair was rejected for now: naming and colouring each pair is not simple to draw and test, and no standard chart needs it.
- **Lineage and staleness in the picture.** Every chart carries its source, query, as-of time, filters, rows left out by closed-set reason, and staleness. A harness chart's source is stale when a GitHub delivery has waited more than five minutes to be consumed, or when that cannot be read; the note is drawn into the SVG and shown on the screen, and the series is not cut. Amended 2026-11-27: the downloaded SVG and PNG also carry the source, as-of time and filters as lines under the picture, so a figure shared alone keeps its lineage; the screen and JSON already show them beside the picture and do not repeat them in it.
- **History is a kernel fold.** Cumulative flow, cycle time and burndown are pure folds over `item_created`, `stage_advanced` and `loop_edge_taken`, read through the Store port as a kernel view, capped at the newest 5,000 events; an item whose creation was not read is left out and counted. Amended 2026-11-27: the view folds the newest 4,999 and reads one more, so a capped read is told from an exactly full one, and the lineage carries `capped` (with the number of newest events folded) on its own, drawn as a note even when no item it folded lost its creation.
- **A colour-blind-safe palette without Kindle; PNG through Browser Run.** Six series tokens from Inspire, Ocean, Cultivate and Tech alternate light and dark, each at least 3:1 on its ground, with a dash and a marker per series. Kindle is not a series colour, since it marks a human action and nothing else (ADR 0007, ADR 0011), although PRD 4.4 allowed it "sparingly". PNG is a screenshot of the SVG in one self-contained document through the existing `BROWSER` binding, behind a `ChartRasteriser` seam with a recording adapter.

**Why.**
- **Nine definitions of "actual spend" (PRD 4.4).** One spec and one whitelist make each chart's definition a reviewed key, and a key an agent invents is refused rather than run.
- **A chart nobody can check is a claim.** Drawing the CSV and the table from the very rows drawn makes the export the evidence, and a staleness note in the picture survives being copied into a memo.
- **The kernel already owns item history.** Folding events where replay and record are proven keeps the charts module free of tables and of Drizzle.
- **Browser Run is already bound and draws the app's own CSS.** The SVG's colours are token classes; a rasteriser that does not run the stylesheet would draw them black.

**Rejected.**
- A free query or a query language in the spec. It would make every chart a new definition and every agent a query author.
- A closed enum for the query key in the spec schema. A key off the whitelist would fail as a malformed call, not with a reason that says why.
- `@resvg/resvg-wasm` for PNG. It does not apply a stylesheet, so token classes would have to be resolved to literal colours, which the content security policy and the token rules forbid in the page's SVG; it would also add a megabyte-scale wasm module to the Worker.
- Inline `style` or `<style>` in the exported SVG. The SVG served from the platform's origin is under the same policy as the page; the export names the app stylesheet with an `xml-stylesheet` instruction instead.
- Cutting the series at the stale point. The rows before and after are what was recorded; the note says which days may be short, and the CSV still equals what was drawn.
- Kindle as a fifth series colour, and a red or amber for a stale chart.
- Moving the measures panels onto the spec now. No chart query reads observations yet, and the panels already show their source time and rows; they move when one does.

**Consequences.** A chart query is code, reviewed like a validator: budget and revenue charts arrive as queries. Every whitelisted query today is scoped to one workflow, so `render_chart` resolves its grant from that workflow; a query over another area will need its own resource. Staleness for harness charts reads the GitHub ingest queue only. The PNG path is proven against a fake binding; the `screenshot` quick action's option names follow the Browser Run REST API and are not yet run on staging. A downloaded SVG opened away from the platform's origin has no stylesheet and draws its classes in the viewer's defaults. Workflows with more than 4,999 item events show their older items as missing, with a note saying the read was capped.

**Changes / changed by.** Builds on 0012. Changes 0036: the measures panels do not move onto the spec yet. Extended by 0039.

## 0039 The team charts resolve names at read time, never guess, and report what they leave out in the lineage

*2026-11-26, amended 2026-11-27. Extends 0038. Part of #200.*

**Decision.** Seven rulings.
- **Platform data, two new tables.** The commitments network, staff allocation and people and portfolios charts read `people`, `directory_entries`, the portfolio and program pages and their `program.portfolio` relation, and two tables the people module owns: `staff_allocations` (a person to exactly one of a program page or a portfolio page, a whole percent from 0 to 100 or none) and `person_commitments` (a person to exactly one of a person or a text). Both are `internal` and `cache_readonly`; the database refuses a row with both targets or neither, a percent out of range, a blank text and a commitment to oneself.
- **A commitment keeps its words.** A commitment entered as text stays text and is resolved each time a chart is drawn: by id exactly; otherwise by exact full name, then by a loose name with punctuation flattened, then by a first name when the text is one word. At each step one candidate resolves; two or more make the entry ambiguous; none at every step leaves it unresolved. An ambiguous or unresolved entry is never drawn and never guessed.
- **The data-quality note is the lineage.** `lineage.excluded` gains `entries` (reason, who, what they named, and the candidates) and five closed-set reasons: `ambiguous_name`, `unresolved_name`, `person_not_readable`, `page_not_readable`, `page_retired`. An entry the reader may see is listed by name; a person the reader cannot read is only counted, and a page the reader cannot read is listed without its title. The notes in the picture and on the screen are drawn from these entries.
- **Two graph types with fixed layouts.** `graph` places its nodes on a circle in name order and `bipartite` places people in one column and programs and portfolios in another, grouped and coloured by portfolio, each edge labelled with its percent or "unspecified". Both are ECharts graph series with positions computed on the server, so the same rows always draw the same picture. The spec names the edge's other end in a new `target` encoding, and a two-column graph its `group`; other types refuse both. People and portfolios is a bar chart of counts by portfolio and ring with the names in its rows.
- **Reads under the reader's access.** A team chart needs a read of the directory's area (`00-09`); a person is listed only when `can()` reads their record, a page only when it reads the page's area. The rows carry display names and page titles, never an email, phone or address. Team charts read live tables, so they are never stale.
- **Writers.** A person adds and removes their own commitments; an `admin` on `10-19`, or an org admin, writes anyone's commitments and every allocation, through `add_commitment`, `remove_commitment`, `set_staff_allocation` and `remove_staff_allocation` at `/api/team/commands/:name`. Editing is asked for on the Team Charts screen.
- **`render_chart` reaches the team charts on the directory's area.** A spec over a team query is gated `viewer` on `00-09`; an agent reads no person record, so its team chart has no people in it.

**Why.**
- **A prose list is how commitments were written.** Keeping the words lets an import from prose arrive whole, and a later directory change (a second "Sam" joining) turns a once-clear name ambiguous in the note instead of silently pointing at the wrong colleague.
- **One lineage, one note.** A chart that leaves rows out already says so in its lineage (ADR 0038); a second report beside it would drift from the first.
- **A random layout is not checkable.** Two exports of the same rows must be the same picture.

**Rejected.**
- Resolving a text when it is saved and storing the person. It freezes a guess and loses what was written.
- The reference dashboard's prefix and initials matching ("Ada" for "Adaline", "ada e."), and a table of manual overrides. Prefixes and initials are guesses; an entry by id is the override.
- A force-directed layout. It is random unless seeded, and hand-tuned relaxation belongs in a browser, which ADR 0012 keeps out of the chart.
- A sankey for allocations. A flow needs a width, and a blank percent has none.
- The reference dashboard's ellipse of people by portfolio sector and ring. Its overlap relaxation measures text in a browser; counts by portfolio and ring with the names in the table carry the same facts and print.
- A separate data-quality report field beside the lineage.

**Consequences.** A directory edit can change which entries resolve, so a chart's lineage, not the stored row, says what was drawn. Two people with one display name make every text naming them ambiguous until one is renamed (amended 2026-11-27: they are no longer one node). A table cell may now hold up to 4,000 characters, for the names in a people row. Retiring the Apps Script deployment is an operations step outside this repository and remains an open task: #200 does not retire it. Cost if wrong: the resolution tiers are one pure function (`people/name-resolution.ts`) and the layouts one renderer (`packages/ui/components/graph-chart.ts`); either changes without a migration.

**Amended 2026-11-27 (review of PR #262).**
- **Graph nodes are ids, labelled by name.** A column a query draws as a graph end names the column that holds its identity (`ChartColumn.identity`): `from` by `fromId` and `to` by `toId` for commitments, `person` by `personId` and `target` by `targetId` for allocations. Nodes and edges are keyed by that id and labelled by the name, and the ids are columns of the rows, so the CSV and JSON tell two same-named colleagues or programs apart as the picture does. Rejected: a new `encodings` field naming the identity column, since the identity belongs to the query's rows, not to a spec an agent writes. Two portfolios with one title still share a legend group.
- **Candidates are capped and counted.** A lineage entry lists at most `CHART_CANDIDATES_MOST` (20) candidates, the first by name, and `moreCandidates` counts the rest; the schema refuses a count beyond a list that is not full, and the note reads "…, or 3 more people". Contract 15.6.0. Rejected: raising the cap, which moves the limit without making the cut visible.
- **The steward chooses whose commitments to edit.** The Team Charts screen gives the directory steward a person chooser (`?person=<id>`); the add form's `fromPersonId` and the removal list follow it. A colleague's editor stays on their own list whatever the address names.

**Changes / changed by.** Extends 0038 (two chart types, a value format, five exclusion reasons and listed entries in the lineage).

## 0040 A story's level is a server filter over a render channel, raised only by an area admin on a recorded consent

*2026-11-26. Builds on 0015 and 0017. Part of #201.*

**Decision.** Eight rulings.
- **Level and consent beside the page, not in it.** An `impact_story` page (gated; an agent's edit to an active story is held as a review set) carries its tags as validated frontmatter: `jd_category` (its area's `xx.96` home), an ISO 3166-1 alpha-2 `country` (a user-assigned code such as `XA` is accepted for invented test places), an ISO 3166-2 `region` that starts with that country, BCP 47 `languages` (an ISO 639-3 code is a valid tag), `illustrates` page ids and free-form `themes` that are never a join key. The level is a row of `story_levels`, the consent a row of `story_consents`, each file's level a row of `story_media_levels` and every use a row of the append-only `story_uses`, all owned by `apps/uw-platform/stories/`. No page save can set or raise a level.
- **The ladder and the channels are closed sets.** Levels are `internal` < `private_circulation` < `newsletter` < `public`; render channels are `platform` (staff screens behind sign-in, the reach of `internal`), `private_circulation`, `newsletter` and `public`. One pure function, `storyMayAppear(level, channel)`, decides, and one SQL predicate, `storyChannelFilter(channel, at)`, applies it in the read path: a story shows in a channel wider than `platform` only when its level reaches the channel and its consent is neither withdrawn nor past its expiry day (amended by 0041 on 2026-11-27: in effect from its start day up to, not including, its expiry day). A story with no level row is `internal`.
- **Every render path declares its channel.** Staff screens, listings, backlinks and the tree are `platform`. `read_page`, `search_pages`, `resolve_context` and `render_pdf` take a `channel` argument, the markdown export a `channel` query parameter and a binder request a `channel` field, each defaulting to `platform`. A page asked for above its level is refused with `story_above_channel`; a story reached through an embed, a binder or a context package is left out, the embed drawn as "not cleared for this channel". Embeds, binder sections and images inherit the request's channel and nothing nested can reset it, so a verb cannot widen what its caller asked for.
- **Raising needs an area admin and a valid consent; lowering needs a writer.** Raising needs a person holding `admin` on the story's area, with grants re-read inside the transaction, and a consent record with a release reference and a day that is neither expired nor withdrawn; a file's level also needs the photo release. Lowering is open to anyone who may write the page. An agent identity never raises. Recording consent needs a person who may write the page.
- **Withdrawal is a report.** Withdrawing consent stamps the record, drops the story and each of its files to `internal`, and answers with every recorded use.
- **Every export records its stories.** A markdown export, a PDF of a page and a PDF binder record one use per story drawn into it, embedded ones included, at every channel; `read_page` records an agent read when asked for a wider channel. The database refuses an update, delete or truncate of `story_uses`.
- **Consent is restricted.** `story_consents` is `restricted` with the read rule `viewer` on the story's own area or org admin; an org viewer reads the story and its level but not who consented. The level, media and uses tables are `internal`. All four are `never` offline.
- **A seam for the field-record ceiling.** The ceiling a sensitive engagement would set is not built, because no field data is in the platform yet; it belongs in `storyChannelFilter` as one more condition.

**Why.**
- **A label is not a permission.** The failure the PRD names is a well-meaning draft putting a named field worker on the public web; only a filter in the read path, not an editorial habit, prevents it on every path at once.
- **Frontmatter is writable by every save.** An agent's page save could otherwise set `level: public`; a table only the stories module writes, behind a person and a consent, cannot be reached by a page write.
- **Uses traced at render time are complete.** Recording a use where a rendering includes a story catches embeds and binders that a caller never named.

**Rejected.**
- The level as a frontmatter select. Any page writer could raise it.
- One table for level and consent. The level is read by every filter and every listing; the consent names a person and links a signed release, and deserves the restricted rule.
- Refusing the whole host page when it embeds a story above the channel. Leaving the section out keeps a newsletter buildable from a page that also serves staff.
- A package for country and language codes. `Intl.DisplayNames` and `Intl.getCanonicalLocales` validate them on Workers and in Node with no dependency; the cost is that a few CLDR region codes that are not countries (`EU`, `UN`) are also accepted.
- Recording uses only for channels wider than `platform`. A board packet printed for staff is still a place the story landed.

**Consequences.** Every page read with a wider channel joins `story_levels` and `story_consents`; a platform read adds nothing. Screen PDFs (`?format=pdf`) are platform renderings and do not record uses (changed by 0041 on 2026-11-27: a page's Print as PDF prints through the page exporter and records a use). A wiki link to a story still shows its title in a wider export. The public publishing path (#252) must render through these channels. Cost if wrong: the ladder and the channels are contract sets, the decision one pure function and the read rule one predicate, so a change to either touches two files and the contract lock.

**Changes / changed by.** Builds on 0015 and 0017 (a new restricted table and its rule). Extended by 0041 (story records and their expressions).

## 0041 A story record is the parent and every telling is an expression, linked, flagged and never refused

*2026-11-26, amended 2026-11-27. Extends 0040. Part of #201.*

**Decision.** Seven rulings, each with what it costs if wrong.
- **The record is the page; the tellings are rows.** The `impact_story` page stays the story record: its title is the story's name, and its frontmatter gains `occurred_on` (a whole day or none), `place` (free text up to 120 characters) and `programs` (ids of live program pages the writer may read, checked on every save and confirm with `program_not_found`). Country, region, languages, illustrates, themes, consent and level are unchanged. The body becomes the staff summary and research notes. *If wrong* (a story needs a partial date, or a place as a code): the fields are three keys of one Zod schema and one check function; a partial date is a new key, and old rows parse with defaults.
- **One table of expressions, owned by the stories module.** `story_expressions` holds one telling in one format and venue: title, a format from a closed set of thirteen, a venue, a render channel (the audience it reached or is meant for), `kind` `link` with an `https` address stored normalised (scheme and host lower case, default port and fragment dropped, credentials refused) or `native` with `page_id_native`, exactly one by a check, a BCP 47 language, the day it was told (none while drafted or planned), an excerpt of at most 1,000 characters, a status (`suggested`, `confirmed`, `retired`), who added it and who decided it. One address once per story. `internal`, `never` offline, like the other story tables but consent. *If wrong* (a telling needs two links, or one link serves two stories): the unique index and the one-location check change in one migration.
- **Told above its level, or without consent, is recorded and flagged, never refused.** A telling happened outside the platform; refusing to record it would hide the evidence the flag exists to show. `told_above_level` is computed at read time against the story's current level, so a withdrawal (which drops the level to `internal`) flags every telling above the platform; `told_without_consent` marks a telling outside the platform whose day the consent did not cover (none recorded, given later, expired before, or withdrawn on or before that day). Flags show on the story page, as counts on the Story Bank, and in `read_story`; retired tellings keep their row and leave the counts. *If wrong* (flags should freeze at the level when told): store the level beside each row; today a later raise clears an earlier flag.
- **Agents do the research and collation over MCP, and decide nothing.** `list_stories` (row-filtered) finds a story before a duplicate is made; `write_page` makes and edits the record (an agent's lands suggested); `add_story_expression` (editor) lands `suggested` with the agent as adder and answers a repeated address on the same story with the existing id and `created: false`; `update_story_expression` (editor) edits only an expression the agent added that is still suggested; `read_story` (viewer) answers the record, level, consent state, expressions by format with flags and every use, and the consent's reference and person only under the `story_consents` row rule. Every story verb input is a strict object, so a status, level or consent field is refused. No verb confirms or retires an expression, sets a level or records consent; those are person commands at `/api/stories/commands/:name`, and a person's own addition is confirmed at once. `read_story` and `list_stories` are outside reads for the untrusted-content check. *If wrong* (an agent should retire its own mistaken suggestion): one more allowed transition for the adder.
- **Every told expression is a use.** The usage log on the story page lists recorded uses and expressions with a day told; the withdrawal report gains every expression (title, format, venue, channel, link, day, status) beside every recorded use. *If wrong*: the report is one Zod schema.
- **Place follows the consent's precision outside the platform.** Above `platform`, `readPageIn` cuts the record to the precision of a consent that is not withdrawn: `region` keeps country and region, `country` the country, `none` or no consent nothing, and `place` is never shown, since free text cannot be shown to be no finer than a region. The Story Bank, a staff screen, shows the place with the precision it may be told at. This also stops the region leaking at `country` precision, which ADR 0040 left open. *If wrong* (a place that is only a region name is hidden needlessly): add a precision finer than `region` to the consent set.
- **Native expressions are reserved, not built.** Building one needs a page type for the telling whose every read path (screens, exports, verbs, search, embeds) takes its story's level and consent through `storyChannelFilter`, as a story's own files do, and a writer that sets `page_id_native` only for a page of that type. *If wrong*: the column and check are there, so it is additive.

**Why.**
- **One story, many tellings, one consent.** The organization reuses a story across social media, reports and newsletters; tracking where it was told is what makes a withdrawal of consent traceable to every post and document, and what stops the same story going to the same funder twice.
- **Agents collect; people decide.** Initially an agent researches and links the tellings; idempotent verbs make a rerun safe, and leaving every decision to a person keeps ADR 0002's boundary.
- **A record is evidence.** A flag on a stored row says what happened; a refusal would leave a post on the web with no trace in the platform.

**Rejected.**
- Each telling as a page under the story. Every telling would be a page to gate, level and filter on every read path, the work native expressions are deferred for, and links outside would still need a home.
- Refusing a telling above the level or without consent. It hides the evidence.
- Telling text stored whole. An excerpt is enough to recognise it, and a whole document copied in is a second copy to keep consented.
- A `confirm_story_expression` verb, or agent retirement. Both are decisions.
- Matching duplicates by title. Addresses are what an agent can find again; titles change between tellings.

**Consequences.** The story bank adds four verbs (contract 15.4.0) and six refusal reasons (`url_not_https`, `story_retired`, `expression_not_found`, `expression_exists`, `expression_decided`, `program_not_found`). Flags cost a level and consent read per story listed. A person adding a link that is already on the story is refused with `expression_exists`, not answered with the old id, so the form says so. The Story Bank list reads each story's precision one by one. Links out are shown as written by people and agents; they are `https` and opened with `rel="noopener noreferrer"`, never fetched by the platform.

**Amended 2026-11-27 (review of PR #262).**
- **One effective interval.** A release is in effect on a day when its start day is on or before it, its expiry day is after it (the expiry day itself is not covered) and it was not withdrawn on or before it. `standingOn` in `stories/consent-interval.ts` decides it for raising (`consentRefusal`, with the new reason `consent_not_started` and consent state `not_started`, contract 15.7.0) and for flagging; `storyChannelFilter` applies the same bounds in SQL for rendering, and tests hold both at the start and expiry days. A release recorded with a future start raises nothing and renders nothing above `platform` until that day. Rejected: keeping the expiry day covered, which left raising, rendering and flagging each with its own bound.
- **Consent keeps its history.** `story_consents` stays the current record. Every recorded release appends a `granted` interval and every withdrawal a `withdrawn` row to `story_consent_history` (restricted, read under the `story_consents` rule, `never` offline; the database refuses an update, delete or truncate). `told_without_consent` is judged against the history: a telling is covered when a release granted before it covers its day and no withdrawal recorded after that release falls on or before the day. A renewal no longer flags a telling made under the original release; a gap between them is still flagged. The migration seeds one interval, and a withdrawal where there was one, from each current record. Rejected: versioning `story_consents` in place, which would make every read of the current record pick a row.
- **Media follow the current photo release.** A story's file appears in a channel above `platform` only when its own level reaches the channel and the current consent still holds the photo release, read at render time; a release recorded again without the photo release withholds every raised file at once without rewriting their levels.
- **An export records what it drew and is rechecked at download.** `pdf_exports` gains `channel` and `stories`, the (story id, version) pairs drawn into it. A version is taken from the same read that supplied the text (the page read, and each embed's source read in `renderPageDrawn`), so a story edited while the PDF prints is logged at the version printed. Downloading a stored export, and its screen, recheck every story's current clearance for the export's channel: consent in effect today and not withdrawn, the photo release when a file of the story is raised into the channel, and the level. A failure refuses the download with its closed-set reason (`consent_withdrawn`, `consent_expired`, `consent_not_started`, `consent_required`, `photo_release_required` or `story_above_channel`), shown in place of the download link on the export screen; a `platform` export is never withheld. The migration fills both columns from recorded uses where it can. Rejected: deleting the file on withdrawal, which loses the evidence of what was sent and still needs the check for an export already downloaded.
- **Ready and used commit together.** A binder is finished `ready` and its uses recorded in one transaction after its file is written; a binder already finished is left alone, so a retry after a failure re-renders and finishes once. A single-page export inserts its ready row and its uses in one transaction, and a screen render likewise. A failure between them leaves no downloadable PDF missing from the withdrawal report; an orphaned file in the bucket may remain until the expiry sweep.
- **A page's Print as PDF is a use.** `/pages/:id?format=pdf` prints through the page exporter (`printPageIn`) at `platform`, not the staff screen, so the story section, its free-text place and the consent panel are never printed, and it records a `pdf_page` use against its render row; even a staff print appears in the withdrawal report. The saved version screen's PDF (`/pages/:id/versions/:n?format=pdf`) still prints the screen and records no use.

**Changes / changed by.** Extends 0040 (the record's fields, the expressions table, the flags, the withdrawal report and the place precision on wider channels). Amended 2026-11-27: the effective interval, the consent history, the photo release at render time, an export's channel and stories rechecked at download, and the page's Print as PDF through the exporter.

## 0042 A person's assistant is a persona on their own harness, lent authority by that person, acting directly only within a closed low-risk set

*2026-11-26. Changes 0002, 0003, 0005, 0015 and 0020. Changed by 0043, 0044, 0045, 0046, 0047, 0048 and 0049.*

**Decision.**

1. **A personal harness.** Each assistant has its own harness: template `assistant`, no stages, key `assistant-<personId>`, in the assistants area. `harnesses.person_id` names its one person; a check constraint holds `(template = 'assistant') = (person_id IS NOT NULL)`, and a unique index allows one assistant per person. Only `kernel.assistants.provision` creates one, for an org admin or an admin of the assistants area (amended by 0046: the person turns their own assistant on with `kernel.assistants.enable`, and `provision` is reached by no route). The template is not in the templates registry and not in `templateKeySchema`, so no generic command creates or switches to it. Stage edits on a personal harness are refused, so no item can enter one.
2. **A real persona per person.** The identity is `agent:assistant-<personId>`, stable across renames and email changes. Its persona page is seeded from the **assistant role**, a fixture in code (`packages/harness/assistants/role.ts`): instructions, a fixed toolset with no write verb, an engine, a capability word and a monthly budget. It is activated through the existing tool check and dry run. Activation refuses an `agent:assistant-*` identity on any harness but that person's personal harness, and any other identity on a personal harness. The person's **customisation** (display name, an instructions addendum and a timezone) lives in an owner-only row and is appended after the role under "the role's limits win". It never replaces the role.
3. **Authority is a delegation the person grants.** The capability word `assist` is grantable only on a personal harness and only by that harness's person; every other word is refused there. Expiry (default ninety days), revoke, supersede and lapse are unchanged. An `assist` delegation stays live while its grantor is still the harness's person and still holds a live grant. The rules sit in one policy registry per capability word (`packages/harness/delegations/capability.ts`), not in a branch. The assistant's principal holds its person's live grants clamped to `viewer`, each ending at the earlier of the grant's and the delegation's expiry, so it reads only what its person reads, never an owner-only row, and makes no platform write through a write verb. The workflow run beat skips `assist` delegations, and no device host can act under one.
4. **Requests and turns are kernel commands on the personal harness, and events carry no content.** A request is recorded by the ingest principal, once per channel and external id. The person's text and any untrusted parts live only in owner-only restricted tables (`packages/db/schema-assistants.ts`) that are never offline. Every change records a `harness_events` row on the personal harness in the same transaction, whose evidence holds only ids, closed sets and numbers, so `harness_events` stays the one source of truth (0004 unchanged). Wakes on a personal harness go only to its person and are never posted to a Zulip stream.
5. **The closed low-risk set.** An effect is done with no person deciding only if all six hold: it lands on the requester's own resource or the assistant's own; no third party receives, sees or is told of anything; it moves no money and shares nothing beyond the requester; the requester can undo it in one step; its parameters, target included, are fixed in code and not chosen by the model; and its volume is capped. The set is `assistantDirectEffectSchema` in `packages/contracts/assistants.ts`:
   - **Reply to the requester.** The turn's final text, sent to the address the verified request came from. The recipient is copied by code from the request record and sent only when it is the person's verified binding for that channel; the model has no recipient parameter, and the text was produced under the person's own viewer grants.
   - **Reminder set or cancelled.** A row in the person's own reminders, between a minute and two years ahead, delivered only to the person.
   - **Calendar hold added, changed or removed.** An event on the person's own primary calendar, reached through their share to the assistant mailbox, with no attendees, no notice sent, private visibility and a private marker naming the effect; at most 24 hours long and starting within 18 months. Only an event carrying this assistant's marker may be changed or removed.

   Reads are not effects. Caps: five direct effects per request, twenty holds and fifty reminders a day.
6. **Everything else is a proposal its person decides.** An email or direct message to anyone else, an invitation with attendees, an RSVP, a change to an event the assistant did not make, any write to a shared page and an expense line are proposals. A proposal waits in an owner-only table, and only its person decides it, on the web app, through a person-surface command with an interactive human principal. A chat or email reply saying "yes" is a new request, never a decision. The decision binds a digest of the proposal's payload, and the proposal runs only if the digest is unchanged. Payment, purchase and booking are never available, even as a proposal.
7. **Effects run at the turn's exit, never inside a verb.** Assistant verbs only draft effects. `finishTurn` re-reads the turn's drafts, classifies each again, runs direct effects through their own ports (`DirectMessages`, and later a Workspace port) and turns any other kind into a proposal. A reminder is a draft until its turn ends; it fires later from the minute cron with no model, at most once (its row is claimed before the send), to the address of the request that set it, and only while the `assist` delegation is live; otherwise it is recorded undelivered and nothing is sent.
8. **Enforcement is mechanical.** The closed sets are contracts, so the set cannot grow without a contract change and a new entry here. A check constraint on `assistant_effects` admits only the closed set; once proposals exist it also admits an effect whose proposal a person decided, a check constraint requires a proposal's decider to be a person, and a trigger refuses an effect whose proposal is undecided. An architecture test then fails if any agent-, MCP-, Cloudflare Workflow- or cron-reachable file writes a proposal's decision, in the manner of `tools/architecture/gate-writers.ts`. The port methods behind direct effects cannot name a third party.
9. **Who may instruct an assistant.** On Zulip, only its person, in a one-to-one direct message, bound by Zulip's sender id through a one-time pairing code; the sender's email alone is not trusted. By email, only mail whose first `Authentication-Results` header from `mx.google.com` shows `dmarc=pass` and whose From is the person's address. Automated mail never starts a turn. Forwarded, quoted or attached text, and others' calendar text, is wrapped as untrusted content.
10. **Spend.** Each turn checks the global breaker, then the persona's monthly budget (the first persona budget the platform enforces), then, once real traffic starts, a cap on all assistants together. The month's spend is summed from `assistant_turn_finished` evidence; a turn whose cost is unknown, and a turn admitted but not yet finished, counts at the role's per-turn ceiling, and admission is serialised per assistant, with a turn's settlement taking the same lock. A turn is admitted once per request and attempt: a retry of the same attempt replays it, any other attempt is refused, and a replay refused for pause, delegation, persona or breaker closes the turn with no usage. A reply's send is bound by a send-by time inside the delivery lease, so the port never delivers after a retry may have recorded `outcome_unknown`.

**Why.** Issue #123 asks for one named assistant per person that takes requests by Zulip and email and acts for them. The owner ruled that both channels are supported with a Google Workspace mailbox per assistant, that each person's assistant is its own persona seeded from a predefined role and customised by its person, and that it acts with no gate for low-risk effects on the requester's own resources while everything else is drafted and approved by a person. Until now every persona, delegation and event belonged to a workflow's area, and every effect outside the platform waited at a human gate (0003, 0020). A personal harness keeps the persona, the delegation and the event log as they are and changes only who lends the authority. A set closed in contracts and in the database, rather than a judgment in a prompt, is what lets an assistant act with no one deciding without letting an injected instruction reach anyone else.

**Rejected.**
- A separate assistant module with its own event log. It would be a second source of truth beside `harness_events`, against 0004.
- A standing permission in place of a delegation. It drops the mechanism of 0005, on which the owner did not rule.
- Items, stages and runs per request with a low-risk exit gate. It adds up to two minutes of latency, widens the exit and the agent boundary, carries request content into run steps, and would let any area admin decide the person's gate.
- Bending the area rule in `allowed()` for personal harnesses. Every caller that does not pass the person would stay on the area rule and fail open.
- Giving the assistant the person's editor grants. An injected email could edit shared pages live.
- Approval by a chat or email reply.
- Sending email as the person.
- Cloudflare Email Routing. It has no precedent in `infra/`, and its mailbox cannot send.

**Consequences.** PRD section 4.2 gains "Assistants" with requirements PA-1 onward. "An agent can produce a deliverable and cannot send it" and "no route reaches an external effect without crossing a human gate" each gain one named exception: the closed set above. A reply direct-messaged to its own person carries content; nothing posted to a stream does. Content-free assistant events are internal like every harness's events: readers of the assistants area and org-scope readers (0015) can see that a request, turn or effect kind happened and when, and never what it said. The request text goes to the model vendor; which provider, how long text is kept, which area holds the personal harnesses and how Google is reached are open questions in the PRD.

**Changes / changed by.** Changes 0002 (the registry may gain verbs that draft effects which take effect without a person, only within this set), 0003 (the Ship constraint is untouched; a twin constraint holds the assistant's set), 0005 (the grantor of `assist` is the harness's person, not an area admin), 0015 (the principal under an `assist` delegation holds its person's grants clamped to `viewer`, in every area the person reads) and 0020 (an assistant effect is not a connector; it runs at the turn's exit through its own port). Changed by 0052 (the read-only research verbs) and 0054 (a turn reads the role from code, not the stored persona body).

## 0043 One Zulip bot per person, paired by email or a one-time code, its key sealed by KMS

*2026-11-26. Changes 0020 and 0042. Changed by 0046.*

**Decision.**

1. **Each assistant is its own Zulip bot.** The owner ruled one bot per person (issue #123, decision 3), replacing the single shared bot 0042's design assumed. The platform creates each bot through Zulip's admin API, signed in as one org-admin service account (`ZULIP_ADMIN_EMAIL`, `ZULIP_ADMIN_API_KEY`), as an outgoing-webhook bot whose endpoint is `uw-ingest`'s `/webhooks/zulip-assistant`. It deactivates the bot when its person turns the assistant off and reactivates it when they turn it back on (`apps/uw-platform/assistants/zulip/provision.ts`). The person picks the bot's name.
2. **A bot's secrets never enter the Secrets Store.** Its API key is sealed with the credentials KMS key under its own encryption context (`purpose: assistant_bot_key`, the harness id and the bot's user id), so a key sealed for one bot opens for no other bot and no credential (0020's envelope, `apps/uw-platform/credentials/envelope.ts`). Its webhook token is kept only as a SHA-256 digest. Both live in `assistant_zulip_bots`, owned by `apps/uw-platform/assistants/zulip/`.
3. **`uw-ingest` verifies each delivery against its own bot.** The new source `zulip-assistant` reads the delivery's `bot_email`, looks up that active bot's token digest over Hyperdrive and compares digests in constant time; the delivery id is `zulip-assistant:<bot user id>:<message id>`, so one group message reaching two bots is not a replay. The stream bot's source, path and `ZULIP_WEBHOOK_TOKEN` are unchanged.
4. **A binding is the person's verified address, held by the kernel.** `assistant_bindings` holds one address per assistant and channel, and one assistant per address (a unique index). It is written only by `kernel.assistants`: `bindAddress`, for the system principal, when provisioning finds the person's Zulip account by their email and nothing is bound yet; and `completePairing`, for the ingest principal, when the account sends back the one-time code its person started on the platform (`startPairing`, for the person only, interactive and holding a live grant). A code lives ten minutes, is stored only as a digest, and is spent by five wrong tries. Each pairing records `assistant_paired`, `assistant_pairing_started` or `assistant_pairing_refused`, with only the channel and a closed-set reason.
5. **Only a one-to-one message from the bound account is a request.** The queue consumer's `assistantDmHandler` records a request only for a private message whose recipients are exactly the sender and the bot and whose sender id is the bound address; a group message, a stranger and a stream message record nothing, and a message that is only a pairing code is offered to `completePairing`. Zulip quote blocks (`> ` lines and `quote` fences) are fenced as `chat_quote` untrusted parts. An assistant takes at most thirty requests an hour.
6. **Replies go out as that person's bot, at most once.** The platform `DirectMessages` adapter (`apps/uw-platform/ports/direct-messages.ts`) answers `deadline_passed` at or after `sendBy`, `not_paired` unless the request's address is the person's binding and the bot is active, claims the effect id in `assistant_zulip_sends` before sending, and never sends an effect again once its outcome is unknown (Zulip takes no idempotency key). It passes the DirectMessages port contract against a recorded-shape fake of Zulip.

**Why.** The owner chose one bot per person so each assistant has its own name and identity in Zulip. Per-bot keys need a store that grows with people, and the Secrets Store is capped per account. Binding by Zulip user id, not email, keeps a masked or changed email from redirecting replies, and the one-time code covers a person whose Zulip email differs from their platform email.

**Rejected.**
- One shared platform bot (0042's design default). Overruled by the owner.
- A path per bot (`/webhooks/zulip-assistant/<id>`). A bot's id is not known until it is created, and the webhook URL is set at creation.
- Polling each bot's event queue. Workers have no long-lived process, and Zulip drops idle queues.
- Storing bot keys in the Secrets Store or the credentials vault rows. The store is capped, and the vault's rows are area-scoped credentials a person reveals, not platform keys.

**Changes / changed by.** Changes 0020 (its envelope also seals assistant bot keys, under their own context) and 0042 (item 9: the pairing is by email at provisioning or by a one-time code, and each assistant has its own bot). 0050 runs its staging probes as `pnpm probe:assistants` and the walk in `infra/README.md`.

## 0044 An assistant's turn is a Cloudflare Workflow named by its request, on zero-retention OpenRouter, inside its own spend pool

*2026-11-26. Changes 0006 and 0042.*

**Decision.**

1. **One Workflow per request.** A recorded request starts the `AssistantTurn` Workflow (`apps/uw-platform/assistants/turn/`) with the request id as its instance id, so a redelivered message cannot start a second one. A request whose start was lost (the queue gave up) is started by the minute cron two minutes after it was recorded, for up to a day. Its steps are `attempt` (one `attemptId` per instance, kept by the Workflow), `begin`, `loop` and `finish`. Every retry and restart of an instance replays the same turn (0042 item 10); a second instance for the same request is refused `turn_taken` and sends nothing. The `loop` step has no retries, so a model loop is never paid twice by a retry; a loop that fails is finished as outcome `failed`, its cost unknown and counted at the per-turn ceiling, and the person is told once. Delivery runs inside `finish`, through `finishTurn`, which claims, sends and settles the reply under its delivery lease; the step retries while another attempt's send holds the lease.
2. **A host that serves only the assistant.** The loop reaches the platform through an in-process MCP server under the turn's clamped assistant principal (host `assistant`), offered only the role's read verbs and the `assistant` verb group. The `assistant` group is served on no other host. Its verbs take the turn's request and turn id from the host, never from the model.
3. **Zero-retention OpenRouter only.** Assistant turns run on the platform's OpenRouter engine, pinned to the role's provider with no fallback, and every assistant request asks OpenRouter to route only to zero-data-retention endpoints (`provider.zdr`, `data_collection: deny`) on top of the account's ZDR lock. An engine that cannot honour that refuses the turn. Running on a person's own Claude subscription stays rejected (0006): the owner offered it only if the platform already supported it, and it does not.
4. **A separate assistants pool.** Assistants do not spend the platform's AI cap. Their pool for the month is the sum of the budgets of every assistant with a live `assist` delegation, each USD 20 unless an org admin set that person's (`set_assistant_budget`, the `assistant_budgets` table, `assistant_budget_set`), held under `ASSISTANT_SPEND_CAP_MINOR` when that is set. A turn is refused `assistants_capped` once the pool's month, counted like one assistant's, reaches it. The breaker subtracts the assistants' known spend from the gateway's reading. Every turn still respects the breaker's level and freshness, as 0042 says.
5. **Stale turns are closed.** A turn left open by a dead host is closed by the minute cron an hour after it started: as `abandoned` with no usage when no reply was claimed, releasing its reservation, or with the reply settled `outcome_unknown` once its lease has passed. A late finish for an abandoned turn is refused and sends nothing.

**Why.** The owner asked that a direct message to a person's bot produce a model-written reply end to end, on the platform's ZDR-locked OpenRouter account, with assistants in their own monthly pool of USD 20 each outside the platform cap (issue #123, decisions 7, 12 and 13), and that a crash never leave a turn reserved (review R11). A Workflow gives checkpointed steps that survive a Worker restart, and the request id as instance id makes the start idempotent without a table.

**Rejected.**
- Running the turn inside the queue consumer. A turn can take minutes, longer than a queue batch should hold, and a crash would redeliver the whole batch.
- Retrying the loop step. A retry calls the model again for the same turn and pays twice; failing closed and telling the person is cheaper.
- A fifth of the platform cap as the assistants' share (the build plan). Replaced by the owner's separate pool.
- Leaving assistant spend inside the breaker's reading. Assistants would then pause the platform's own agents.
- Releasing an abandoned turn's reservation at its ceiling cost. The owner asked that the reservation be released; the turn's real cost, if any, still reaches the gateway.

**Consequences.** `ASSISTANT_TURN` is bound in staging and production, in `wrangler.toml` and `wrangler.go-live.toml`. Preview has no Workflows, so a direct message there is recorded and its turn is not started (`not_wired` in the log). An abandoned turn counts no cost in the pool, so a dead host's model calls are spent but uncounted for that month. Whether assistants should keep running while the platform breaker pauses the platform's agents is open for the owner.

**Changes / changed by.** Changes 0006 (a third hosted shape, the assistant turn, billed to the platform's OpenRouter account) and 0042 (item 10: the cap on all assistants together is the pool above, outside the platform cap). Changed by 0051 (review fixes).

## 0045 The platform reaches Google with one domain-wide-delegated service account, allowlisted in code before it signs

*2026-11-26. Changes 0042. Changed by 0046, 0047, 0048, 0049 and 0053.*

**Decision.**

1. **One service account with domain-wide delegation.** The owner ruled it (issue #123, decision 1): one Google Cloud service account, its JSON key held as the platform secret `GOOGLE_WORKSPACE_KEY` in the Secrets Store (0022), uw-platform only, approved once by a Workspace super-admin for the scopes `gmail.modify`, `calendar.events`, `calendar.freebusy` and `admin.directory.user`. No person grants the platform their own Google consent, and no refresh token is stored.
2. **An allowlist in code, checked before signing.** `apps/uw-platform/assistants/google/token.ts` refuses, before it signs an assertion, any subject or scope outside one table: an active assistant mailbox (`assistant_mailboxes`) may be the subject for Gmail; an active person whose address is in `GOOGLE_WORKSPACE_DOMAIN` may be the subject for the calendar; only the one `GOOGLE_WORKSPACE_ADMIN_SUBJECT` may be the subject for the directory. Every other combination answers `not_allowed` and nothing reaches Google.
3. **The calendar is reached as the person, not through a share.** The owner ruled that the account impersonates each person for Calendar, replacing 0042's design in which people shared their calendar with their assistant's mailbox. Calendar calls are keyed by the person's id; the adapter resolves the address from `people` and refuses anyone who is not active in the domain.
4. **A hold is the assistant's own, provably.** A hold is a private event on the person's primary calendar, inserted with `sendUpdates=none`, no attendees and a private extended property naming the harness and the hold; its Google event id is the hold id's hex, so a retried insert meets Google's conflict and places nothing new. Removal reads the event first and deletes only one carrying this assistant's marker. Free/busy is asked only for addresses that are active people in the domain.
5. **A plain `fetch` client.** No Google SDK is added (AGENTS.md section 5): `googleapis` and `google-auth-library` depend on Node's HTTP stack and do not run on Workers, so the client is `fetch` plus `jose` (already a dependency) for RS256, with a five-second timeout per call. Access tokens are cached in the isolate's memory per service account, subject and scope set until five minutes before they expire; an access token is minted from a platform secret, not a vault credential, so 0020's rule against caching opened credential values does not reach it. A 401 forgets the cached token and mints once more.

**Why.** The owner chose domain-wide delegation so that assistants work for everyone without each person granting consent, and asked that calendar access act as the person. The allowlist keeps the key from acting as anyone the platform has not named, and a hold's marker keeps an assistant from editing events it did not make.

**Rejected.**
- A share from each person's calendar to their assistant's mailbox (0042's design). Overruled by the owner; it also needed a probe per person.
- An OAuth token per person or per assistant. It needs a consent flow and stored refresh tokens, and the owner chose delegation.
- The Google Node client libraries. They do not run on Workers.
- Caching tokens across isolates (KV or the cache API). An extra token request per cold isolate is cheap, and a shared cache would hold live tokens outside memory.

**Consequences.** A leaked key can act as any user in the domain for the delegated scopes; Google cannot limit delegation to some users. The mitigations are the allowlist, the four scopes, key rotation and Workspace audit alerts on unexpected subjects. Scope names, the token exchange, the conflict on a reused event id and the free/busy shape come from Google's published API, not a live call; staging confirms them before go-live.

**Changes / changed by.** Changes 0042 (calendar holds are placed acting as the person through domain-wide delegation, not through the person's share to the assistant mailbox). 0050 runs its staging probes as `pnpm probe:assistants` and the walk in `infra/README.md`.

## 0046 A person turns their own assistant on and off; a narrow provisioner principal makes its accounts, numbered from 10.51

*2026-11-27. Changes 0042, 0043 and 0045.*

**Decision.**

1. **Only the person turns it on or off.** `kernel.assistants.enable` and `disable` take only an interactive person, acting for themself, who holds a live grant. No admin, agent or system principal turns someone's assistant on (owner decision 5 says the platform creates the accounts when someone turns their assistant on). The person-surface routes `/api/assistant/commands/<name>` call them with the request's principal; they ask no `can()` on an area, because the only resource is the caller's own personal harness and the kernel holds the caller to it (`docs/exceptions.md`).
2. **The person picks the name, which is the address.** The name is the mailbox's local part exactly, `<name>@<GOOGLE_WORKSPACE_DOMAIN>`, with no suffix, and the Zulip bot's name (owner decision 9): lowercase letters, digits, dots and hyphens, 2 to 30 characters, no `..`, not a reserved mailbox name (`assistantNameRefusal`). It is refused when another live assistant holds it (a unique partial index) or when Google Workspace holds it as a user or an alias (Admin SDK `users.get`, which resolves aliases, asked before the kernel and again when the user is inserted: a conflict there is recorded `name_taken`).
3. **Numbers in area 10-19, lowest free from 10.51, reused after final deletion.** The platform kernel passes `assistantsArea = '10-19'` from trusted code (`apps/uw-platform/assistants/area.ts`), closing review R5. `enable` takes the lowest number from 10.51 upward that no assistant holds (10.99, then 10.100 and on; owner decision 10), under the advisory lock `jd-allocation:10`, keeps it while the assistant is turned off, and frees it only at final deletion. The wiki's suggester counts assistant numbers as taken in category 10, and the personal harness's title carries the number ("10.51 Barnabas").
4. **A narrow provisioner principal.** The platform's steps run as `agent:assistant-provisioner`: kind agent, no person, no grants, not interactive, a platform identity no persona can take (`assistantProvisionerPrincipal`, `isProvisionerPrincipal`). Only it may bind a Zulip address at provisioning (`bindAddress`, which was the system principal's), activate the suggested assistant persona on that person's personal harness (`activatePersona`, through the same tool check and dry run as any activation, and only an `assistant` persona for that harness's person), record provisioning outcomes and retire an assistant. It cannot grant `assist`; only the person can.
5. **Resumable, idempotent steps.** `apps/uw-platform/assistants/provisioning/` keeps one progress row per assistant, keyed to the account's version, and runs the steps for its goal. Turned on: the Workspace user (`users.insert` in `GOOGLE_ASSISTANT_OU`, a random password generated and sent once and stored nowhere, an external id naming the harness so a retry adopts its own user and a stranger's address is refused), the Zulip bot (0043), the persona, then waiting for the person's `assist` delegation. Turned off: suspend the user and deactivate the bot at once (owner decision 11). A failure is kept with a closed reason (`assistantProvisioningFailureSchema`), recorded once per account version and step as `assistant_provisioning_failed`, and retried with backoff by a guarded minute-cron step; the person's command drives the steps at once as well.
6. **Final deletion after 30 days.** A nightly cron step deletes the Workspace user of an assistant turned off 30 days ago (which frees the licence), leaves the bot deactivated, and calls `retire`, which clears the number and records `assistant_deleted`. Turning on again afterwards takes the lowest free number and makes a new Workspace user; the bot is reactivated and renamed.

**Why.** The owner ruled that a person turns their own assistant on, picks its name, gets a Workspace user and a Zulip bot made automatically, numbered from 10.51 with numbers reused after deletion, and that turning off suspends both, deleting the user after 30 days (issue #123, decisions 4, 5, 9, 10 and 11). The build plan had an area admin provisioning each assistant (0042 item 1), which would make every person wait for an admin and let an admin choose someone's assistant. A narrow principal, rather than the system principal, keeps the steps that touch Google and Zulip from carrying the system's other powers, and the steps' idempotency lets a crashed Worker or a refused API call be retried without a second user, bot or number.

**Rejected.**
- Running the steps as the person. A person holds no `admin.directory.user` right, and the steps must run unattended after the request ends.
- Running them as `agent:system`. It would let every system path bind addresses and activate personas.
- A `.assistant` suffix on the address (the build plan). Overruled by the owner.
- Keeping a number forever (the build plan). Overruled by the owner: numbers are reused after final deletion.
- A `jd_id` column on `harnesses`. The number belongs to the assistant account, which outlives a turned-off state and is cleared at deletion, so it lives on `assistant_accounts` beside the name and status.
- A Cloudflare Workflow per provisioning. The steps are short, idempotent and recorded; the minute cron re-drives them with no new binding.

**Consequences.** `GOOGLE_ASSISTANT_OU` is a new variable; `GOOGLE_WORKSPACE_ADMIN_SUBJECT`, `ZULIP_ADMIN_EMAIL` and their secrets must be set before any assistant can be turned on in an environment; until then every step is recorded failed `workspace_not_wired` or `zulip_not_wired` and the person sees that. A name held by a Google group, not a user or alias, is found only when the user is inserted, and is recorded `name_taken`; the person turns the assistant off and back on with another name. The Admin SDK request shapes come from Google's published API, not a live call; staging confirms them before go-live.

**Changes / changed by.** Changes 0042 (item 1: the person turns their own assistant on with `enable`, in area 10-19), 0043 (item 4: `bindAddress` is the provisioner's, not the system principal's) and 0045 (the directory is reached as the admin subject only by the provisioner, to insert, suspend, restore and delete assistant users). Changed by 0051 (review fixes); 0053 (a leaver's assistant is turned off by the provisioner, and an org admin can turn off any).

## 0047 My Assistant is the person's own screen; an assistant's text is kept one year and the person may delete it sooner

*2026-11-27. Changes 0042 and 0045.*

**Decision.**

1. **One screen for the person, reached by everyone.** `/assistant` (My Assistant, Form shape, started from `new-agent.tsx`) is a module under area 10-19 in every sidebar. It reads `kernel.views.myAssistant`, which answers the person's own assistant in full, an org admin a named person's assistant without its content (accounts, number, budget and spend only; no settings, requests, effects, reminders or holds), and refuses anyone else. An admin's view is `/assistant?person=<id>` and carries the `set_assistant_budget` control (0044).
2. **Every control posts to the person's own endpoint.** `/api/assistant/commands/<name>` (0046) gains `customise_assistant`, `renew_assist`, `revoke_assist`, `undo_assistant_effect` and `delete_my_assistant_history`. Each acts on the caller's own assistant, found from the caller, never from the body; an agent principal is refused before any work. Pairing is a server form (`POST /assistant/pairing`) because its answer is a code shown once.
3. **Undo by the person.** `kernel.assistants.undoEffect` lets only the effect's person undo a `reminder_set` whose reminder is still set (it is cancelled and never fires) or a `calendar_hold_added` whose hold is held and not yet ended (the Workspace port removes it, then the hold is released with no releasing effect, which migration 0088 allows). Both record `assistant_effect_undone {effectId, kind}`. The person's undo is the person's own action, not an assistant effect, so it is outside ADR 0042's closed set and its caps.
4. **Retention one year (owner decision 8).** `kernel.assistants.redactHistory` as the system principal, run by a nightly cron step, empties the note and untrusted parts of every request recorded more than 365 days ago, the payloads of that request's effects (reply text, reminder and hold drafts), the text of reminders closed and the titles of holds ended or released more than 365 days ago. As the person it does the same for their own assistant up to now, except a reminder still set or a hold still ahead. Each row keeps `redacted_at`, and check constraints hold that a redacted row carries no text and that a set reminder is never redacted. Each batch records `assistant_history_redacted {why, requests}` per harness. Events are never touched: they carry no text (0004, 0042).
5. **A personal harness is listed only to its person and org admins.** `admittedHarnesses` (and so every harness list, the sidebar's Agent Queues and `readableHarness`) leaves out a personal harness for anyone but its person, an org admin and the system principal, even when they read area 10-19.

**Why.** The owner asked for the whole feature to work for a real person, with request text and replies kept one year and the person able to delete their own sooner. Without a screen the person could turn the assistant on only by hand-made requests; without retention the owner-only tables would keep every request forever.

**Rejected.**
- Deleting old request rows. The rows anchor the content-free events, the effects and the reminders through foreign keys, and the effect keys keep a retried turn from acting twice.
- Redacting a reminder still to come on delete-my-history. It would leave a reminder that fires with no text; the person cancels it with Undo instead.
- Showing an admin the content. The tables are owner-only (0042); an admin needs only the budget.
- A separate harness list filter in each view. One rule in `admittedHarnesses` covers every list and the single read.

**Consequences.** The nightly retention redacts at most 20 batches of 500 requests a night, so a backlog drains over several nights. A hold the person removed in Google themselves cannot be undone from the screen (the port answers `not_own_hold`); it stays listed until it ends.

**Changes / changed by.** Changes 0042 (item 4: assistant text is redacted after 365 days or on the person's request; a personal harness is hidden from area readers) and 0045 (a hold can be released by its person, with no releasing effect).

## 0048 Mail instructs an assistant only from its person's own address, proven by Google's top authentication header, and is answered by email to that address alone

*2026-11-27. Changes 0042 and 0045.*

**Decision.**

1. **Mail in is swept, not pushed.** A guarded minute-cron step reads every active assistant mailbox through the Gmail API as that mailbox (the `gmail.modify` scope 0045 already allows it): at most 25 mailboxes a minute, the least recently swept first, ten messages each, within a 20-second budget. It reads Gmail's history since the mailbox's stored history id, or the unprocessed inbox of the last two days when the history id has expired or was never read, and labels each message it has handled `uw/processed`. The cursor advances only when the whole page was handled, so a pass cut short repeats safely; a request is recorded once per Gmail message id.
2. **The sender verdict is pure and closed.** `emailSenderVerdict` returns `automated_sender` for mail marked automatic (`Auto-Submitted` other than `no`, `Precedence` bulk, junk, list or auto_reply, `List-Id`, `List-Unsubscribe`, `X-Autoreply`, `X-Autorespond`, an empty `Return-Path`) or sent from another assistant mailbox; then `other_sender` unless exactly one From header names exactly one address, the person's bound address; then `unverified_sender` unless the topmost `Authentication-Results` header was written by `mx.google.com` and shows `dmarc=pass` with `header.from` the person's domain, or `spf=pass` with `smtp.mailfrom` the person's exact address together with `dkim=pass` for the person's domain. A lower header is never read: any sender can write one, and Google adds its own on top.
3. **Instructions behind a flag.** `kernel.assistants.admitMail` (system only) records the request, or records `assistant_mail_declined {why}` with no content and starts nothing. A passing mail is honoured only when `ASSISTANT_EMAIL_INSTRUCTIONS` is `on`; it is on in staging and off in production until a staging probe shows Gmail marks mail inside the domain as passing (PRD open question 30).
4. **The person's words and the rest.** `splitForward` keeps the person's own words as the note and fences a forwarded original, an Outlook original, a quoted reply and quoted lines as `email_forwarded`; text attachments (plain, markdown, CSV, VTT, calendar) are fenced as `email_attachment`; other attachments are not read. The note is held to 20,000 characters and the fenced parts to the request's limits.
5. **One reply, to the person, on their thread.** The `DirectMessages` port's email adapter sends only to the person's email binding (bound to their own address when the assistant's Workspace user is made), only while the mailbox is active and before `sendBy`, at most once per effect (`assistant_mail_sends`; an unknown outcome keeps the claim). The reply is plain text from the assistant mailbox, `Re:` the original subject, `In-Reply-To` and `References` the original, on the original's Gmail thread, with `Auto-Submitted: auto-replied` and no other recipient; the recipient comes from the binding, never from the model or the mail.
6. **`postal-mime`** parses the raw message (MIT-0, Workers-compatible, typed, no telemetry); it replaces a hand-written MIME parser.

**Why.** The owner wants email in and out working for a real person, with instructions honoured only when authentication passes for the person's own address. The top header is the only one the receiving server vouches for. Polling needs no public push endpoint and no Pub/Sub topic, and Gmail's history gives a cheap cursor.

**Rejected.**
- Gmail push through Pub/Sub into `uw-ingest`: a second verifier, a topic and a subscription to run, for a latency the minute cron already meets.
- Trusting any `Authentication-Results` header that says pass: a sender can add one below Google's.
- SPF alone: Google's shared sending servers would pass for any Google customer naming the person's address as envelope sender.
- Replying to a forwarded sender or anyone in Cc: that is a message to someone else, a proposal under 0042.
- Sending as the person: the assistant sends only as its own mailbox.

**Consequences.** Gmail's exact shapes (history 404 on an expired id, the label search spelling, the `Authentication-Results` Gmail writes on mail inside the domain) come from Google's published API, not a live call; the staging probes confirm them before the flag is turned on in production. A person whose own address changes keeps the old binding until their assistant is turned off and on. A declined mail retried after a failed label is recorded declined again.

**Changes / changed by.** Changes 0042 (item 9: the email rule is the verdict above, SPF with DKIM accepted beside DMARC, and a declined mail is recorded without content) and 0045 (the assistant mailbox subject reads, labels and sends its own mail). 0050 runs its staging probes as `pnpm probe:assistants` and the walk in `infra/README.md`. Changed by 0051 (review fixes).

## 0049 An assistant proposes; only its person decides, on the digest they saw, and the decision runs once as that person

*2026-11-27. Changes 0042 and 0045.*

**Decision.**

1. **Three proposal kinds, drafted at once.** `propose_email` (from the assistant's own mailbox to up to ten people and ten in copy), `propose_invite` (an event on the person's own calendar with attendees) and `propose_page_append` (text added at the end of a page the person can write) are assistant verbs served only in an assistant turn. Each writes a pending row in the owner-only `assistant_proposals` table and records `assistant_proposal_drafted` with ids and the kind only. Five a request, twenty a day; an invitation at most twelve hours long, not in the past, starting within about eighteen months; a page addition only to a page the person can write now. A proposal expires seven days after it was drafted.
2. **The digest is the database's.** A trigger sets `digest` to the SHA-256 of the payload as Postgres stores it on every write, so it cannot be forged or left stale, and another trigger keeps the payload as drafted (redaction aside) and a decided row as decided. The person's page carries that digest; the decision names it; the kernel compares it under the harness lock and the store's update binds it again in its `WHERE`.
3. **Only the person decides.** `decide_assistant_proposal` exists only on the person endpoint. `decideProposal` accepts only the interactive person whose personal harness holds the proposal, after locking and re-reading their grants; `decided_by` must match `human:%` in a check constraint; an architecture test fails when any other function writes the decision, any file outside `commands/person/` asks the kernel for it, or anything an assistant turn reaches imports the decider. A chat or email "yes" is a new request.
4. **An accepted proposal runs once, as the person.** One `assistant_effects` row per proposal (`proposal_id`, unique; a trigger refuses it unless the proposal is accepted, on the same harness and of the matching kind), run through a port after the decision commits and settled done or failed; it is never retried. The email goes through `Workspace.sendMail` from the assistant's mailbox with the person as Reply-To, at most once per effect; the invitation through `Workspace.sendInvite` on the person's calendar with `sendUpdates=all` and an event id derived from the proposal; the page addition through a new `PageAppends` port whose platform adapter saves the page with the person's own principal through the normal page update path, the effect id as the save's request id, appending to the page's current version (an addition does not overwrite, so a moved page is not refused).
5. **The person is told twice.** The drafted event wakes the person (`proposal_waiting`, personal, web push) with the deep link `/assistant#proposal-<id>`, and the turn's reply names each pending proposal with the same link on the app origin. My Assistant shows each pending proposal in full with Accept (the human-action colour) and Decline; a proposal's statuses are `pending`, `accepted`, `declined` and `expired`, never a gate's "reject".
6. **Meeting transcripts are their own untrusted source.** `meeting_transcript` fences a transcript pasted in a direct message (WebVTT, or three or more cue or time-stamped speaker lines) or attached to an email (`.vtt`, `.srt` or a text file of that shape). The PRD's "add a Zoom transcript to the project notes" is a page-addition proposal of the assistant's summary or the transcript.

**Why.** The owner wants the whole feature working, and 0042 made everything outside the closed set wait for its person. A digest the database computes is the only one nobody can make disagree with its payload. Running the page addition through the normal save, as the person, keeps page history, links and checks exactly as for a person's own edit.

**Rejected.**
- Reusing page suggestion sets or item gates: any area editor or admin could decide them, not only the person.
- A kernel-side hash: the kernel has no crypto library and none could be added; a hash in the application could disagree with what is stored.
- A whole-body snapshot for a page addition (refused on any later edit): an addition is meant to survive other edits.
- Sending the email as the person: 0045 gives the platform Gmail only as the assistant mailbox.
- A separate screen per proposal: the proposals live on My Assistant, which the deep link opens at the proposal.

**Consequences.** Gmail's send as the assistant mailbox with a Reply-To, and the calendar insert with attendees and `sendUpdates=all`, are staging probes. A send whose outcome is unknown is recorded failed `outcome_unknown` and never retried. Expiry runs nightly; a proposal past its week is refused and shown expired before the job marks it.

**Changes / changed by.** Changes 0042 (item 6: the proposal kinds, the decision path and the effect check are built as above) and 0045 (the Workspace port also sends a proposed mail as the assistant mailbox and an invitation as the person). Changed by 0051 (review fixes); 0053 (a proposal may address anyone, inside the organization or outside it, and every email copies its person and every invitation includes them; the person still sees every recipient before accepting).

## 0050 Assistants go live through declared settings, staging probes run from a terminal, and one scenario walks a person's whole day

*2026-11-27. Changes 0043, 0045 and 0048 (only how their staging probes are run).*

**Decision.**

1. **Every setting is declared, checked and documented in one place.** The two assistant secrets (`GOOGLE_WORKSPACE_KEY`, `ZULIP_ADMIN_API_KEY`) are in `infra/secrets-store.json`, `platformSecretNames`, the Worker's `Bindings` and both environments' Secrets Store blocks of `wrangler.go-live.toml`; the variables (`GOOGLE_WORKSPACE_DOMAIN`, `GOOGLE_WORKSPACE_ADMIN_SUBJECT`, `GOOGLE_ASSISTANT_OU`, `ZULIP_ADMIN_EMAIL`, `ASSISTANT_WEBHOOK_BASE`, `ASSISTANT_EMAIL_INSTRUCTIONS`, `ASSISTANT_SPEND_CAP_MINOR`) are declared under staging and production in both wrangler files. `ASSISTANT_SPEND_CAP_MINOR` is declared empty, which means no ceiling (owner decision 12). `tools/infra/assistants-config.test.ts` fails on a missing or malformed one, and on production email instructions that are not `off`.
2. **The assistants' area is not a setting.** It is `10-19` in `apps/uw-platform/assistants/area.ts`, because the numbering from 10.51 is fixed in the contracts (`ASSISTANT_JD_CATEGORY`, owner decisions 4 and 10). The test keeps the two in step and refuses an `ASSISTANTS_AREA` variable.
3. **Staging probes are a command.** `pnpm probe:assistants` (`apps/uw-platform/bin/probe-assistants.ts`) runs `apps/uw-platform/assistants/probes/`, which calls the same functions the platform calls (the Zulip admin client and direct send, the Google token minter, calendar, directory and Gmail clients, the mail verdict, and the OpenRouter engine through the engine registry), one probe per numbered entry of the staging-probes list, and prints `PASS`, `FAIL`, `SKIP` or `MANUAL` per line, exiting 1 on any failure. Without `--write` it only reads; with it, it creates and removes a probe Workspace user, a probe hold and a probe Zulip bot, and sends the test person one direct message and one email. What only a deployed Worker or a person can show (Workflow instance reuse and step replay, the outgoing webhook, latency, the web push link) is listed `MANUAL` with how to check it, never reported passed. The probes run against the recorded-shape fakes in `probes.test.ts`, so a probe that would pass on a wrong answer fails there first.
4. **One scenario walks a person's whole day.** PA-18 turns an assistant on with a name, provisions its persona and bindings, takes the person's grant, answers a calendar question in their timezone, fires a reminder once, places a private hold, answers forwarded mail by email on its thread, sends an email only after the person accepts it, and once turned off takes no turn and frees its number 30 days later.

**Why.** The owner requires the whole feature to work for a real person, and every external shape so far was assumed from documentation. A command that calls the real code paths turns each assumption into a line that passes or fails on staging, before anyone relies on it.

**Rejected.**
- A probe route on the deployed Worker, using its own secrets: it would add an admin route that creates users and bots, reachable over HTTP, for a one-time check; and the admin who runs the setup holds the key file at that moment anyway.
- An `ASSISTANTS_AREA` variable: it could only disagree with the numbering the contracts fix.
- Leaving `ASSISTANT_SPEND_CAP_MINOR` undeclared: an admin reading the wrangler file would not know the ceiling exists.

**Consequences.** Running the probes needs the service account key and the Zulip admin key on the admin's machine for the length of the run; the runbook says to delete the env file after. The probes cannot prove Workflow semantics, the webhook delivery or the DMARC result for forged mail from outside; those stay manual. A probe bot is left deactivated in the realm.

**Changes / changed by.** Changes 0043, 0045 and 0048 only in how their staging probes are run: by `pnpm probe:assistants` and the walk in `infra/README.md`, "Going live with personal assistants". Changed by 0055: probes s15.1 to s15.3, and production's email instructions go on once the sender probes pass.

## 0051 Review fixes: mail proven by its envelope, forwards fenced in any language, bots never adopted by name, and every failure settled

*2026-11-27. Changes 0044 (the pool), 0046 (the Zulip bot and provisioning failures), 0048 (the sender verdict and the forward split) and 0049 (settling an accepted proposal).*

**Decision.**

1. **The sender verdict needs the envelope.** `emailSenderVerdict` passes only when the one `mx.google.com` `Authentication-Results` header on top shows `spf=pass` with `smtp.mailfrom` the person's exact address, together with `dmarc=pass` for the person's domain or `dkim=pass` for it. DMARC for the domain alone is refused: a CRM, a marketing sender or a scanner holding the domain's DKIM key passes it with the person's address in From. A mail with more than one header claiming `mx.google.com` is refused, because one of them was written by the sender.
2. **A forward is found by its shape, not its words.** `splitForward` treats as the start of a forwarded original a dashed banner with any text (`---------- Message transféré ---------`), an Outlook underscore rule, a line naming an address in angle brackets and ending in a colon (`Le ... a écrit :`, `Am ... schrieb ...:`), two header-like lines one of which holds an address, or four header-like lines in a row, besides the English markers. HTML-only mail keeps its quotations: `htmlAsText` prefixes each line inside a `<blockquote>` with `> ` per level, so the quoted text is fenced.
3. **A bot is the harness's own.** The Zulip short name is `<name>-<last 12 hex digits of the harness id>`, so a name a deleted assistant held, or a realm bot that only shares it, never clashes. A bot under that short name is adopted only when its outgoing webhook points at the platform and no assistant row holds it. A bot is turned off through `DELETE /api/v1/bots/{id}`; when Zulip refuses, the provisioner reads the bot back and counts the switch done only when it is inactive, else it records `zulip_refused`.
4. **A thrown step is a failure, not an outage.** A provisioning step that throws is recorded `step_failed` with backoff, and the batch carries on with the next person.
5. **The pool counts who spent.** The pool is the budgets of every assistant whose `assist` delegation is live or that started a turn this month, so spend and budgets measure the same assistants.
6. **Every accepted effect settles.** A proposal port that throws settles the effect `outcome_unknown`; the stale sweep settles `outcome_unknown` every accepted proposal's effect started more than an hour ago and never settled. Neither is retried (owner rule for unknown sends).
7. **A refused turn is never silent.** `assistant_turn_refused` maps to the wake reason `assistant_refused`, linked to `/assistant#request-<id>`, and My Assistant shows the request not answered with its reason. The assistant itself sends nothing: in most of these cases it holds no live delegation, and a refusal must not become an assistant effect.

**Why.** Review of the whole feature found each of these: domain-level DMARC does not prove the person; forwarded vendor text in a French mail program reached the model as the person's own words; a reused or shared name took over another bot; a wrong Zulip endpoint looked like success; one throwing account stopped provisioning for everyone; a turned-off assistant's spend used up others' share; an accepted send could stay started forever; and a refused turn told the person nothing.

**Rejected.**
- DKIM `header.i` equal to the person's exact address: Google signs Workspace mail with `header.i=@domain`, so every genuine mail would be refused.
- Proving the sender from the person's own Sent folder: it needs a Gmail scope on every person, beyond owner decision 1; it is left to the owner.
- Replying to a refused turn from the assistant's own bot or mailbox: it would be an assistant effect without a live delegation.
- Retrying an accepted effect whose outcome is unknown: it could send twice.

**Consequences.** Whether Gmail writes its own header with SPF for the exact address on mail inside the domain, and removes a sender's `mx.google.com` header, is still a staging probe (s8.1, s11.1, s11.2); until then production keeps email instructions off. An SMTP relay allowed to send as any address in the domain with the person's address as envelope sender still passes; only the owner's choice above closes that. Existing bots keep their short names; only new bots take the suffix.

**Changes / changed by.** Changes 0044, 0046, 0048 and 0049 as above.

## 0052 An assistant researches the web and flights read-only, through one port, behind an address guard, with counted calls and cited sources

*2026-11-27. Builds on 0042 (what an assistant may do alone) and 0045 (plain-fetch clients for outside services).*

**Decision.**

1. **One `Research` port, three methods.** `search(query)`, `read(request)` and `flights(query)` (`packages/harness/ports.ts`). The platform adapter (`apps/uw-platform/ports/research.ts`) composes plain-`fetch` clients in `apps/uw-platform/assistants/research/`; the sim adapter (`sim/adapters/research.ts`) is scripted; both pass `packages/harness/port-contracts/research.ts`, the platform one against recorded-shape fakes of Brave, DNS over HTTPS, web pages, Browser Run and Duffel. One port rather than two: the three share the turn, the caps and the fencing, and every caller takes all three.
2. **Search is the Brave Search API** (owner decision 14): `GET https://api.search.brave.com/res/v1/web/search` with `X-Subscription-Token` from the secret `BRAVE_SEARCH_API_KEY`; only `http` and `https` results are kept.
3. **A page is fetched plainly first, and rendered only when it needs a browser.** The reader fetches with `redirect: manual`, eight seconds and 1.5 MB at most, keeps HTML and plain text, and turns HTML into text. Only when the text is under 200 characters and the page carries scripts does it ask Cloudflare Browser Run's `markdown` quick action through the `BROWSER` binding the PDFs already use (0028). The binding, not the REST API with an account token, because the Worker already holds it in every environment, it needs no new secret and no package, and its use is capped by the kernel.
4. **The address guard.** Before every request, the first and each of at most three redirects, the address must be `http` or `https`, without a user name or password, on port 80 or 443, at most 2,048 characters, and its host must be neither a private, loopback, link-local, carrier-grade NAT, documentation, multicast or reserved IPv4 or non-global IPv6 address, nor a local name (`localhost`, `*.local`, `*.internal`, `*.lan`, `*.home.arpa`, a name without a dot). The check on the address as written is a pure function in the kernel package (`webAddressRefusal`, fed the parts of the WHATWG URL both runtimes parse) so the sim and the platform refuse the same addresses; the platform also resolves the name over DNS over HTTPS (`cloudflare-dns.com`, A and AAAA) and refuses it when any answer is private. A refusal is `blocked` with a closed-set reason (`webAddressRefusal`).
5. **Flights are Duffel offers, read only** (owner decision 14; Google Flights has no API). The client creates an offer request without offers (`POST /air/offer_requests?return_offers=false`, `Duffel-Version: v2`, the secret `DUFFEL_ACCESS_TOKEN`) and lists its eight cheapest offers (`GET /air/offers?sort=total_amount&limit=8`), so a reply never parses hundreds of offers. It never calls orders, payments or seat maps. Prices become integer minor units through `parseMoney` in `packages/core/money.ts`; an amount it cannot read exactly drops the offer.
6. **Everything returned is untrusted and fenced** as `search_result`, `web_page` or `flight_offer`; at most 20,000 characters of a page reach the model.
7. **Counted, capped and content-free.** Each call is reserved before it is made, inside the turn's transaction, as one `assistant_research_used` event with the request, the turn and the kind (`web_search`, `page_read`, `page_rendered`, `flight_search`) and nothing else. A request may make 5 searches, 6 reads, 2 renderings and 3 flight searches; an assistant 30, 40, 10 and 10 in any 24 hours. A read past the rendering cap is not rendered. These calls are not model spend and are not charged to the assistant's budget.
8. **Sources are cited.** The role tells the model to put the address of each page or result it uses next to what it says, and every price with its currency and that offers expire; it never books, buys or holds.

**Why.** The issue's example, an itinerary with ticket prices from a forwarded conference invitation, needs search, a page and fares; owner decision 14 named the three services. A model given a fetch tool is the classic route to a platform's internal addresses, so the guard sits below the model, on every hop, on the resolved addresses too. Counting before the call keeps a looping model from spending the plan.

**Rejected.**
- The verb name `read_page`: it is already the platform's page verb. The verb is `read_web_page`.
- Browser Run's REST API with an account id and an API token: a new secret for a capability the Worker's binding already has.
- Rendering every page: slower, costlier and not needed for most pages.
- Following redirects inside `fetch`: the guard could not see the hops.
- Booking, holding or pricing a specific seat: owner decision 14 is read-only.
- Recording the query, address or route: the events stay content-free like every assistant event.

**Consequences.** DNS over HTTPS is checked before the Worker's own fetch resolves the name, so a name that changes its answer between the two (rebinding) is still refused only if Cloudflare's egress refuses private addresses; that, Brave's and Duffel's response shapes, the Browser Run `markdown` quick action on the binding and its answer shape are staging probes (s12.1 to s12.6). A test Duffel token answers only Duffel's test airline. Brave's plan terms (rate, storage of results) and Duffel's search-to-book terms are the owner's to accept.

**Changes / changed by.** Adds to 0042 the research verbs, which reach no person and change nothing. Changed by 0054: a read needs an address this request offered, and a rendered page stays on its checked site. Changed by 0055: the caps are confirmed and staging uses a Duffel test token.

## 0053 A leaver's assistant is turned off by the platform, an org admin can turn off any, names are checked against groups, and every proposal copies its person

*2026-11-27. Changes 0045, 0046 and 0049.*

**Decision.**

1. **A person no longer active loses their assistant, through the same path** (owner decision 15). `kernel.assistants.disableLeavers` (`packages/harness/assistants/leavers.ts`), callable only by `agent:assistant-provisioner`, reads at most 50 enabled accounts whose person's status is not `active` (`assistantAccounts.read.leavers`, a join on `people` in the one Store implementation) and turns each off with the same `turnOffIn` the person's own Turn off uses: the account disabled at a new version, the live `assist` delegation revoked with `delegation_revoked`, and `assistant_disabled` recorded. The provisioner revokes directly, because it holds no grant; the decision to revoke is the person's status, which only an org admin changes. The minute cron runs it as step `assistant-leavers` before `assistant-provisioning`, which then suspends the Workspace user and deactivates the bot; the nightly deletion and the freeing of the number follow 30 days later as for any assistant turned off.
2. **An org admin can turn off any person's assistant.** `disable_person_assistant` (`POST /api/acl/commands/disable_person_assistant`, a platform command) is refused at the route unless the actor is an org admin, and again in the kernel (`disableFor`) after their grants are locked and re-read, the check `setBudget` already used, now shared as `orgAdminRefusal`. It is offered on the admin view of My Assistant (`/assistant?person=<id>`, linked from the person's profile), which already showed an org admin the accounts and budget and never what the person asked. The person can turn it on again within 30 days.
3. **A name is checked against groups before anything is made** (owner decision 16). The token minter's allowlist lets the admin subject, and only it, also ask for `admin.directory.group.readonly`; the directory client reads `groups.get` by the would-be address, where 404 means free and a group's address or alias means `assistant_name_taken`, before the kernel is called. A directory that cannot answer refuses the name `assistant_name_check_unavailable` (0055).
4. **A proposal may address anyone, and copies its person** (owner decision 17). Recipients and attendees are not limited to the organization's domain, as before; the person still sees every recipient before they accept. Both Workspace adapters add the person: an email gets the person in copy unless they are already a recipient, and an invitation lists them among the attendees unless already listed (`copiedToPerson`, `attendingPerson` in `packages/harness/assistants/recipients.ts`, held by the shared Workspace contract suite). My Assistant shows "and you" on the copy and attendee lines.

**Why.** An assistant whose person has left keeps a licence, a mailbox that still receives mail and a bot that still answers to its pairing; owner decision 15 asks that leaving end it the same way turning it off does. A sweep keyed on the person's status catches every path that changes it, including ones built later, and one minute is soon enough because the `assist` delegation of a person who is no longer active already admits no turn. A group's address takes a name as surely as a user's does, and finding out at `users.insert` leaves the person with a refusal after they were told the assistant was turned on. Copying the person on every send keeps them aware of everything said in their name.

**Rejected.**
- Calling the kernel from the person-status command inside its transaction: the people module and the kernel's Store are separate writers, and the sweep also covers a status changed any other way.
- Letting the provisioner revoke through the person-or-admin rule: it is no person; the narrow sweep is its authority.
- Reading Google's own suspension of a person every minute: one directory call per assistant per minute, and the platform's status is the record.
- A group write scope, or reading members: the check needs only whether an address is taken.
- Recording the copy in the proposal's payload: the digest the person decides stays the one the assistant drafted; the copy is a rule of sending, shown on the screen.

**Consequences.** The platform has no command that turns an active person's status to `disabled`; declining applies only to a pending person. Until one exists, a leaver offboarded by revoking grants and suspending them in Google keeps status `active`, so an org admin turns their assistant off from its admin view (PRD open question 32). The group scope must be added to domain-wide delegation and the admin subject given Groups: Read before staging probe s13.1 passes.

**Changes / changed by.** Changes 0045's scope list (a fifth scope, for the admin subject only), 0046 (turning off is no longer only the person's own command) and 0049 (every proposed send includes its person). Changed by 0054: an org admin can now deactivate an active person. Changed by 0055: a name the directory cannot check is refused, and a person suspended in Google is deactivated hourly.

## 0054 A research read takes only an offered address, a rendered page stays on its site, an org admin deactivates a leaver, and a turn follows the role in code

*2026-11-27. Changes 0042, 0052 and 0053. Review fixes.*

**Decision.**

1. **`read_web_page` reads only an address this request offered.** The kernel (`offeredOnly`, `packages/harness/assistants/research-sources.ts`) admits a read only when the address, normalised (scheme and host lower case, a bare host given `/`), is one of this request's search results or is written in the person's own note. Search results are kept in `assistant_requests.research_sources` (at most 50, written by `searchWeb` after Brave answers, cleared with the note when the request is redacted, held by `assistant_requests_redacted_empty`). Any other address is refused `not_permitted` with `address_not_offered`, before it is counted and before any port call, so neither the page fetch nor the DNS over HTTPS lookup of its host carries text the model composed. Addresses inside forwarded or quoted parts, inside pages read, and from another request are not offered.
2. **A rendered page stays on the site that was checked.** The Browser Run markdown quick action carries `allowRequestPattern: ["^<checked origin>/"]` (`browser-rendering.ts`), so every request the headless browser makes, a redirect or a script's navigation included, must stay on the scheme, host and port the guard passed; anything else is aborted. The cited address is that checked one.
3. **An org admin deactivates a person.** `deactivate_person` (`POST /api/acl/commands/deactivate_person`, platform command, contract 15.20.0) moves an `active` person to `disabled`, refuses the actor's own record, and is checked for org admin at the route and again inside the transaction with grants locked, like approve and decline; it writes `person_audit` with action `deactivate`. The person is refused at the edge on the next request, and the minute job's `assistant-leavers` step turns their assistant off (0053). Approving them again restores them. Access shows it to org admins as "Deactivate a person".
4. **A turn's instructions come from the role in code.** `loopOf` builds the instructions from `assistantRoleBody(persona.identity)`, the same text a new persona page is seeded with, plus the person's addendum and the context. The stored persona page body is no longer read for an assistant's turn, so a change to the role reaches every assistant at once, including those provisioned before it.

**Why.** Review found four gaps. A model that reads private pages and untrusted text in one turn could be told by an injected page to call `read_web_page` with private text in the address; the fence is only an instruction, so the kernel must decide which addresses exist. An address that came from Brave, or that the person typed, existed before the turn read anything private, so it cannot carry what the turn read. The headless browser loads the page again by itself and would follow a redirect or a script anywhere, unchecked. No command moved an active person out of `active`, so the leaver sweep could not fire for a real leaver. And an assistant provisioned before the research verbs had the verbs but not the rules for them.

**Rejected.**
- Stripping the query and refusing long path segments: the host name alone carries text, through the DNS lookup.
- Refusing `read_web_page` after a private read in the same turn: it needs taint tracking across every read verb, and it would refuse the itinerary the issue asks for.
- Following links found on pages read: a page's links are chosen by its author and widen what an injected page can steer; asked of the owner.
- Recording offered addresses in `harness_events`: events stay content-free and outlive the request's redaction.
- Checking the browser's final address: the markdown quick action does not report it.
- Rewriting stored persona bodies by migration: every later change to the role would need another, and a migration cannot know which persona page is current.
- Syncing Google Workspace suspension into the person's status: a directory call per person per minute; the platform's status is the record, and an org admin's command is the decision.

**Consequences.** The model must search before it reads a page the person did not name, which costs a search from the cap. A rendered page whose scripts load from another site renders without them and may come back thin or `unreadable`. Whether Browser Run accepts `allowRequestPattern` on the markdown quick action and aborts a cross-site navigation is staging probe s14.1; s14.2 and s14.3 walk the other two fixes. The stored persona page body is now a record of the seed, not the instructions.

**Changes / changed by.** Changes 0042 (item 2: the role is read from code at every turn), 0052 (items 3 and 4: a read needs an offered address, and rendering is pinned to the checked site) and 0053 (its consequence: an active person can now be deactivated). Changed by 0055: a person suspended in Google Workspace is deactivated hourly, and not following links is final.

## 0055 A person suspended in Google Workspace is deactivated hourly, a name Google cannot check is refused, and the round-5 answers

*2026-11-29. Changes 0050, 0052, 0053 and 0054. Owner decisions, round 5 (the open questions of PR #259).*

**Decision.**

1. **A person suspended in Google Workspace is deactivated here automatically** (owner decision 5). A cron job at `41 * * * *` (`apps/uw-platform/cron/workspace-suspensions.ts`, step `workspace-suspensions`) asks the Admin SDK Directory API for every suspended user of the domain (`users.list` with `domain`, `query=isSuspended=true`, 500 a page, at most 40 pages, `fields` limited to address, suspension and unit), as the admin subject with the `admin.directory.user` scope it already holds. The kernel's pure `suspendedInWorkspace` (`packages/harness/people/workspace-suspensions.ts`) chooses the `active` people whose primary address Google lists as suspended, skipping any address outside the domain and any user in the assistants' unit (`GOOGLE_ASSISTANT_OU`) or below it, so an assistant mailbox the platform suspended is never mistaken for its person; people store only their primary address, so aliases are not matched. Each chosen person, at most 25 an hour, is deactivated by the people module (`deactivateSuspended`, `apps/uw-platform/people/workspace-suspension.ts`) in its own transaction, under the advisory lock the ACL commands share, with the person locked and re-read: `active` to `disabled`, audited in `person_audit` with action `workspace_suspended` and actor `agent:system`, which the database admits for that action only (`person_audit_actor_known`, migration 0096). It never deactivates the last active org admin (`last_org_admin`, counted and logged). The minute job's `assistant-leavers` step then turns their assistant off (0053).
2. **It fails safe.** If Google does not answer every page, answers a page that does not parse, or refuses the token, the job deactivates nobody and logs `directory_unavailable` with the failure; with no Workspace settings it logs `workspace_not_configured`. A user Google lists without `suspended: true` is never chosen.
3. **Reactivation is not automatic.** A person restored in Google stays `disabled` here until an org admin approves them again on Access, as after `deactivate_person`.
4. **A name Google cannot check is refused** (owner decision 6). When `users.get` or `groups.get` for the would-be address does not answer (unavailable, refused, or a body that does not parse), `enable_assistant` is refused `assistant_name_check_unavailable` (contract 15.21.0) and nothing is made; My Assistant's name hint says to try again later. The owner answered for the group check; the user check asks the same question of the same directory, so it fails closed too. With no Workspace settings at all there is no directory to ask, and the name is checked only among assistants, as before.
5. **Research caps are final** (owner decision 3): 5 searches, 6 page reads, 2 renderings and 3 flight searches a request; 30, 40, 10 and 10 an assistant in 24 hours (0052).
6. **Links found on read pages are not followed** (owner decision 4). A read takes only an address this request offered (0054, item 1); that rule is now final, not a question.
7. **Staging uses a Duffel test token** (owner decision 2). `DUFFEL_ACCESS_TOKEN` on staging is a `duffel_test_…` token, which answers with Duffel's test airline only. Probe s15.2 passes a test token and reports any other as `SKIP` with a warning, reading only the prefix and never printing the token. The production token is not decided, and neither is the Brave plan (owner decision 1), so the go-live runbook has production skip both `DUFFEL_ACCESS_TOKEN` and `BRAVE_SEARCH_API_KEY` until the owner decides; `search_web` and `find_flights` stay refused `research_not_wired` there.
8. **Email instructions go on in production once the DMARC probe passes** (owner decision 7). Production's `ASSISTANT_EMAIL_INSTRUCTIONS` stays `"off"` in the wrangler files; the go-live runbook sets it to `"on"` for production after the sender probes (s8.1, s11.1, s11.2) pass when run against production with production's own settings, in one pull request with an owner's word; a staging pass is not enough, since production has its own service account, mailbox and secrets.

Still open: the Brave Search plan and its terms (owner decision 1), the production Duffel token, and receipts, which wait for an expense system (owner decision 8).

**Why.** A leaver is usually suspended in Google first; until now the platform waited for an org admin to repeat that on Access, and their assistant kept its licence and mailbox meanwhile. One `users.list` an hour costs a page or a few for the whole domain, against a quota Google counts per minute, where the per-person `users.get` rejected in 0053 and 0054 would cost one query per person per run; an hour bounds how long a suspended person keeps platform access through a session or a credential, and the minute job turns the assistant off right after. The sweep writes the person's status, which is the people module's table, so the selection is a pure kernel function and the write stays with the table's one writer. Refusing an incomplete answer, rather than acting on the part read, keeps a Google outage or a quota error from looking like everyone being active or suspended. A name let through unchecked could take an address a person or group already holds and fail only at `users.insert`, after the person was told their assistant was turned on.

**Rejected.**
- Checking suspensions every minute: 1,440 listings a day for a status that changes a few times a month. Nightly: a suspended leaver would keep access for up to a day.
- Running the sweep as a step of the minute job gated on the minute: it would hide a schedule inside another job; a registered cron says what runs when.
- Adding `admin.directory.user.readonly` for the listing: it would be a sixth scope to delegate in the admin console for a read the delegated `admin.directory.user` already allows; the minter's allowlist stays as it is.
- Matching aliases: the platform stores only the primary address a person signs in with.
- Reactivating a person Google restores: a restore in Google is not a decision to give platform access back.
- Deactivating the rest of a list when one page failed: a partial list is not evidence that the others are active.
- Letting a name through when Google cannot answer and relying on `users.insert` answering 409: the person would learn of it only after being told their assistant was turned on.

**Consequences.** `person_audit` holds a platform actor for the first time, only for `workspace_suspended`; Access shows it as "Deactivated: suspended in Google Workspace" by "The platform". A third cron trigger runs in staging and production. Staging probe s15.1 checks the listing, and s15.3 walks a suspension end to end. A person suspended in Google who is the last active org admin stays active and is logged each hour until another org admin exists.

**Changes / changed by.** Changes 0050 (two more staging probes and one manual walk), 0052 (its caps are confirmed), 0053 (item 3: a directory that cannot answer now refuses the name; and its rejected "Reading Google's own suspension of a person every minute" is answered by an hourly listing instead) and 0054 (its rejected syncing of Google Workspace suspension is reversed, hourly and one way; its rejected following of links is now final).

## 0056 A page says what to judge; the code says how to report it

*2026-12-01. #272.*

**Decision.** Every format the platform reads from an agent is defined once, in `packages/harness/github/formats.ts`: the scout block, the review block and its weighted findings, and the pull request's `harness` declaration with its risk tiers and domains. The allowed words come from the contract enums. The parsers read their labels, keys and words from that file, and the agent is told the format only by code built from it: the scout, review and work step prompts for a hosted run, and the `formats` field of the `resolve_context` reply for a session on a person's own machine. Persona and skill pages keep the role, the judgement, the strictness and the domain knowledge, and restate no format. A test checks every stock persona and every `SKILL.md`, the persona page shows the check "It leaves answer formats to the platform", and activation refuses a page that restates one with `page_restates_answer_format`, naming what it found.

**Why.**
- **Copies in pages drift.** A page changes by a different path from the code that reads it. #241 found two drifts at once: the stock persona text described the scout and review blocks wrongly, and the harness skill named a risk tier `medium` where the code says `standard`. Nothing compared either with the parser.
- **One definition cannot disagree with itself.** A prompt built from the same data as the parser cannot ask for a block the parser refuses.
- **A person writing a persona should not need to know the syntax.** What they own is how the agent judges, not the shape of the answer.

**Rejected.**
- Keeping a checked copy of the declaration in the skill. It would still be a second statement of the format, only one a test caught later.
- A test over stored pages alone. It would find drift after the fact and say nothing about the prompt.

**Consequences.** Persona pages already stored on staging and production keep their format sentences until #271 decides how the platform corrects stored pages; their wording has matched the parser since 0070. Activating one of them again is refused until the sentences are removed. When verdicts move to tool calls (#269, #270), the tool schema becomes the definition and this file builds it. The contract takes 15.23.0 for the new refusal and the `formats` field.

## 0057 The bot files suggestions; nothing is decided from chat

*2026-11-29. Builds on 0002 and 0017. Changes P25 and PRD NT-3. Part of #254.*

**Decision.** Seven rulings, each with what it costs if wrong.
- **The bot knows six words, and they are a registry.** `task`, `intake`, `idea`, `decision`, `action` and `help` (`chatCommandWords` in `packages/contracts/comms.ts`; one row each in `chatCommands`, `apps/uw-platform/comms/chat/commands.ts`). A word counts only as the first word after a mention of the bot, because Zulip's outgoing webhook fires only on a mention, and the mention is matched by the bot's Zulip user id, or by its exact name when no id is given. `task` and `action` file a `suggested` task; `intake` and `idea` file a `suggested` intake page (`kind` `request` or `idea`); `decision` and `action` capture the line to the linked page. `help`, and a word with nothing after it, answer with the word list and file nothing. *If wrong:* a new word is one contract value and one registry row.
- **Words act only on a topic linked to a page.** A topic resolves first as a workflow item topic, then as a page topic (`comms/chat/targets.ts`). On an item topic every message, a word included, stays a comment event exactly as before, so `approve` addressed to the bot is a comment and moves no gate. A message with no word on a page topic is a turn of that page's conversation (0059). Direct messages are ignored. *If wrong:* a word on an item topic that should file something is one more resolver row; it must never reach a gate.
- **The sender is re-minted from the Zulip address.** The edge principal of a chat delivery is `agent:ingest`. `senderActing` (`comms/chat/sender.ts`) looks the sender's `sender_email` up in the directory and mints that person's principal from their live grants (`personActing`, never interactive); the Zulip realm is the trust boundary. An address with no person gets no principal and files nothing. Recorded in `docs/exceptions.md`. *If wrong:* a compromised Zulip account can file suggestions and captures in its owner's areas, never a decision.
- **Filing needs write on the area.** The PRD's "anyone can file" is narrowed to a person who may edit the area, because the task and page writers already require `write`. A reader is answered `refused_not_editor`. *If wrong:* relaxing it is one check in `tasks/suggest.ts` and a line here.
- **Replies are fixed sentences.** Every answer goes through `Notifier.announce` (0058) to the message's own channel and topic: filed, captured, suggested capture, help or a refusal sentence; it never echoes the message. A DM and a message whose channel does not match its area get no reply, since there is nowhere right to answer.
- **A filing stores no text.** `chat_filings` records the message id, channel, topic, sender, word, outcome (`filed`, `captured`, `review_set`, `refused`), the refusal reason from the narrow `chatRefusalReasons` set and what was made; never the message. The database refuses an update, delete or truncate. Ids made from a message are derived from its id (`comms/chat/ids.ts`), so a retried delivery replays its filing and writes nothing twice. `help`, and a writer refusal outside the narrow set (logged `chat_filing_failed`), write no row. Zulip stays the record of conversation.
- **A capture follows the page's gate.** On an open page the line is appended under `## Decisions` or `## Action items` (`updatePage`); on a gated page it is proposed as a one-insertion review set (0037) as the sender. A page with no anchor answers `refused_no_anchor`.

**Why.**
- **A chat path that moves state is a governance hole.** Zulip accounts are many and chat is fast; a suggestion is cheap to dismiss, a decision is not.
- **Write is already the rule.** Every writer the bot calls requires it; letting readers file would mean a second, weaker path to the same tables.
- **A second copy of conversation is a second thing to keep consented and current.**

**Rejected.**
- A slash-command or DM bot. Outgoing webhooks fire on mentions, and a DM has no channel or topic to link.
- `approve` or `confirm` as bot words. Confirming is 0060's, and only on the platform.
- Storing the message text in `chat_filings` for audit. The message id points back to Zulip, which holds it.
- An interactive principal for the sender. A chat message is not a signed-in session.

**Consequences.** The NT-3 scenario (`NT-3.a-reply-saying-approve-is-a-comment`) and `CM-4 approve addressed to the bot on an item topic is a comment and changes no gate` guard the boundary. Two deliveries of one message at once can both post a reply, though only one filing lands. A page topic equal to a workflow key would be answered as a workflow topic, since that resolver runs first; `link_topic` refuses a slash but does not read the workflows table.

**Changes / changed by.** Changes P25 (replies on item topics stay comments; bot words on page topics file suggestions) and PRD NT-3. Narrows the PRD Comms bullet "anyone can file".

## 0058 Channels are compared, not managed; a platform post is a sentence and a link

*2026-11-29. Builds on 0017 and 0021. Part of #254.*

**Decision.**
- **The Notifier port gains `announce`.** `Notifier.announce(notice: ChannelNotice)` (`packages/harness/ports.ts`) posts to an area's channel and a topic. `ChannelNotice` is `{jdArea, topic, sentence, path, traceId}`, where `sentence` is a closed key (`channelSentenceKeys`, `packages/contracts/comms-posts.ts`) whose text is fixed in `channelSentences`, and `path` is a platform-relative path (`platformPathSchema`). `channelNoticeText` renders the sentence, a space and the link on `APP_ORIGIN`. No title, body, name or credential can reach a channel through the type. The platform adapter is `apps/uw-platform/notify/zulip/announce.ts`; the sim adapter records announcements; one contract suite (`describeAnnounce`) runs on both. An unconfigured or failed post answers `not_configured` or `dropped` and never fails the caller.
- **Membership is detected, never changed.** The Zulip directory client (`comms/chat/directory.ts`) has three reads, `streamId`, `members` and `users`, and no write; its contract suite asserts the method set. `checkChannel` (`comms/chat/drift.ts`) compares a mapped channel's members with the people who may read its area and writes one `channel_checks` row: `in_step`, `drift`, `not_mapped`, `channel_unreadable`, `zulip_unreachable` or `not_wired`, with the readers missing and the members without read. It runs for every mapped area nightly and for one area on an area admin's `check_channel_now`.
- **Drift detail is restricted.** `channel_checks` is `restricted` with the rule `admin` on its area or org admin (ADR 0017); `channelChecksFor` applies it. The Channels screen shows names only to that reader; everyone else, and the `zulip_channels` health indicator, gets counts (`comms/lists/channel-status.ts`, listed as a platform read). The table is append-only.

**Why.**
- **AGENTS Rule 2 names a notifier.** Application code reaches a notifier only through a port, and a post is a notification. ADR 0019 and 0033 decline ports the kernel never calls, but here the rule names the thing; the rule wins, and the port carries a method the kernel itself does not call yet.
- **Changing membership is an access decision.** Adding or removing someone from a channel decides who reads an area's conversation; detecting the difference and letting an admin act keeps that decision with a person and needs no Zulip admin key.
- **Member emails are personal data.** A drift row names people who should not be in a channel; it is shown only to whoever administers the area.

**Rejected.**
- An app-side poster with a recorded exception. It would be the second notifier path beside the port, which Rule 2 forbids.
- Free text in a notice. A title can carry a name or a credential's existence into a channel whose members include people without read.
- Fixing drift automatically. It needs an admin key and decides access without a person.

**Consequences.** The exceptions row of 2026-11-20 is revisited: a credential reveal is still never posted, because a channel's members include people with no `see`. A Zulip turn, a web turn and an MCP turn do not yet announce `conversation_reply`; the assist run announces `links_to_review` and `tasks_waiting`, the artifacts run `meeting_page_ready` and `transcript_ready`, and `link_topic` `topic_linked`. Reading members of a private channel needs the bot subscribed to it; if Zulip requires an admin key instead, that is a new secret and a line here.

**Changes / changed by.** Builds on 0017 (a new restricted table and its rule) and leaves 0021 in force (a reveal is not posted).

## 0059 Meetings and correlation: certain joins run unattended, model steps only on a person's request

*2026-11-29. Builds on 0002, 0005, 0033 and 0037. Part of #254.*

**Decision.** Nine rulings, each with what it costs if wrong.
- **Zoom, Google Calendar and the Zulip directory are app seams, not ports.** The kernel never calls them. Each is a client under `apps/uw-platform/comms/` (`zoom/client.ts`, `calendar/client.ts`, `chat/directory.ts`) with a memory adapter and a fake HTTP API under `comms/testing/`, one contract suite run on both, and a 10 s bound on every call (`comms/outbound/bounded.ts`). Results are closed unions; nothing throws. Credentials are org-level platform secrets read by `zoomConfigOf` and `calendarConfigOf`, which answer null, shown as `not_wired`, when unset. *If wrong:* lifting a seam to a port is a file move; the contract suites exist.
- **Ingest is verified at the edge.** `uw-ingest` checks Zoom's `v0` HMAC over the timestamp and raw body, refuses a delivery more than 300 s from now (`stale_delivery`), answers the URL-validation challenge only after the signature verifies, and removes every `download_token` and `download_url` before the queue. A Google push is checked against the channel token in constant time and queued from its headers. The handler re-reads Zoom for the files.
- **Calendars are a read model.** A watched calendar (`watch_calendar`, an area admin) is mirrored by event id into `calendar_events` and `calendar_event_attendees` by incremental sync (`syncToken`; a 410 starts a full scan). A push bumps the calendar's dirty generation and sets `dirty_since`; the minute cron walks dirty calendars and calendars with an unfinished walk, at most 5 pages a pass, and the nightly job renews channels and starts or resumes a full scan of at most 40 pages a night. A walk is claimed, saves its page cursor after every page and resumes where it stopped, and a complete full scan withdraws the rows the list no longer holds (ADR 0062). A private event is never stored, and one that turns private is withdrawn (ADR 0062). *If wrong:* the walk lease and the cursor are four columns of `calendar_sources`.
- **Ingest-made pages are written under the watcher.** A meeting page made by sync is written by the calendar's watcher, re-read at that instant (`watcherActing`, `comms/meetings/authority.ts`); a watcher who lost write pauses the source (`watch_paused`), shown on Settings. Sync makes a page only for a timed, non-cancelled event starting between 14 days before and 60 days after now; every event is still mirrored. A Zoom recording makes its meeting page whatever the date. *If wrong:* a departed watcher stops ingest until someone re-watches.
- **Certain joins need no model.** `comms/meetings/joins.ts` is pure: a Zoom recording joins the one event within two hours that carries its meeting id (none when two match); a meeting's entity comes from an agenda link to a platform page, then its series, then the calendar's default entity, and an entity a person set is never replaced. The `topic_link` slot exists in the precedence but nothing fills it yet, because what a meeting's topic link points at is not decided.
- **Model steps run only on a person's request.** Assisted linking and action-item extraction run only in `MeetingAssistRun` (`comms/assist/workflow.ts`), which only `request_meeting_assist` starts, a person with write on the meeting's area. Each step re-mints the requester and re-checks read on the meeting and write on its area. The engine is `platformModelEngine` and the persona the active `agent:correlator` persona page. Dependency-cruiser holds it: no cron, queue, ingest, Zoom, calendar, chat or recordings file imports `comms/assist`.
- **Assisted links apply at 85 %, wait from 50 %, and drop below.** At `ASSISTED_LINK_APPLY_BP` (8500) or more a link is applied with its why, engine and model and an Undo, and Undo reverses only a link that is still the one the run applied (`meetings.entity_suggestion_id`); otherwise it is refused; from `ASSISTED_LINK_FLOOR_BP` (5000) it waits as `pending` for a person on the Links screen; below, it is dropped. Only candidates the run offered can be linked. An agent's own `suggest_meeting_link` is always `pending`, whatever it claims: the verb takes no confidence. The states are terminal once settled, and the database refuses a decision by an agent. *If wrong:* the thresholds are two constants.
- **Action items are copied, not written by the model.** An extracted item keeps the transcript line's text as its excerpt, its owner only when the name matches one attendee, and its due date only when one was stated; it lands as a `suggested` task with a `task_origins` row naming the meeting and line.
- **The meeting page is assembled at read time.** Its body is the person's agenda; calendar facts, attendees, recording, transcript, decisions and tasks are joined when the page is read (`comms/meetings/reads.ts`). *If wrong:* the Markdown export and offline sync see only the agenda.

**Why.**
- **The common case is certain.** Most meetings carry their event, Zoom id and series; a model is needed only for what is left.
- **A model call costs money and reads outside text.** ADR 0005 runs unattended work only on a delegation, and a delegation needs a workflow (`delegations.harness_id` is NOT NULL); Comms has none. So delegated assist is deferred (PRD CM-24) rather than given a parallel mechanism.
- **Org secrets match the Zulip bot.** The same path as `ZULIP_BOT_API_KEY`; moving to the credentials store is local to the two config files.

**Rejected.**
- Running assist on every recording. It is unattended model work without a delegation.
- An "area assist" setting as a delegation substitute. It would be a second delegation mechanism outside ADR 0005.
- Trusting an agent's stated confidence. An agent could apply its own links.
- Writing the meeting page body from calendar data. Every sync would rewrite a person's agenda.
- Domain-wide delegation for the service account. It reads every calendar in the domain; sharing a calendar with the account is explicit.

**Consequences.** Assist spend goes through the AI Gateway and counts toward the gateway-wide total; it is not attributed to the correlator, and the run does not check the spend breaker first. `create_meeting` writes the meeting page id as the private extended property `uwMeetingPageId` and inserts the event under an id derived from the page id, so a create whose answer was lost is reconciled by reading that id rather than inserting a second event; the inserted event is mirrored at once. A retry uses the calendar and attendees persisted with the request (`meeting_creates`), never the first watched calendar in the area. A synced meeting takes the calendar's area. Verbs do not announce. A write to a meeting's entity locks its `meetings` row first, and a synced meeting's page id is derived from its calendar event row.

**Changes / changed by.** Builds on 0005 (assist under a delegation is deferred, not built) and 0037 (a capture to a gated page is a review set). Amended by 0062: an event that turns private, or leaves the calendar, is withdrawn, and a walk is claimed, resumable and reconciled.

## 0060 Only a person who holds edit and is an assignee or the organizer confirms a suggested task

*2026-11-29. Part of #254.*

**Decision.**
- **A grant plus a name.** Confirming a suggested task needs a person (never an agent) holding `write` on the task's area who is also one of its assignees or the organizer of the meeting it came from. The organizer is `meetings.organizer_person_id`, set from the calendar organizer's address or from the person who ran `create_meeting`, never from frontmatter, and is found by joining the task's `task_origins` row to its meeting.
- **One choke point.** `mayConfirm` in `apps/uw-platform/tasks/confirm.ts` decides, for the `confirm_task` and `dismiss_task` commands and for `setOnTask` in `collections/rows.ts` whenever the status cell changes the status of a task awaiting confirmation (`taskChangeRefusal`). A task awaits confirmation while it is `suggested`, or while it is a dismissed suggestion (`tasks.suggestion_dismissed`). A refusal is `not_task_confirmer`.
- **Assign yourself first.** A suggested task with no assignee is confirmed by an area editor assigning themselves and then confirming. On a suggested task that already has assignees, changing the assignees also needs `mayConfirm`, so an editor cannot add themselves to someone else's suggestion and then confirm it.
- **Dismissing.** Dismissing a suggestion needs an assignee or the organizer by every path, the `dismiss_task` command and the status cell alike. A dismissed suggestion keeps `suggestion_dismissed`, set in the same update by `writeTaskColumn` (`tasks/columns.ts`), and moving it out of `dismissed` to any status also needs `mayConfirm`, so dismissing and then reopening is never a way round confirming. The assignee rule holds on it too. A move out of `dismissed` by someone `mayConfirm` accepts clears the flag, and the check `tasks_suggestion_dismissed_only_dismissed` refuses the flag on any other status.

**Why.** An action item extracted from a meeting names someone; that person, or whoever ran the meeting, is who can say it is theirs. A grant alone would let any editor confirm work for a colleague; a name alone would let someone without edit confirm.

**Rejected.**
- Scoping the rule to tasks with a `task_origins` row. Two rules for one status would confuse people, and a person-made suggestion is still someone's.
- The organizer from the meeting page's frontmatter. Anyone who can edit the page could write themselves into authority.
- A `confirm_task` verb. Confirming is a decision (0002).

**Consequences.** Every suggested task, including those made by people, now needs an assignee or the organizer to confirm; an unassigned one needs "assign yourself" first, which changes existing behaviour (the collections authorization test changed with it). An ordinary task that was never a suggestion still moves in and out of `dismissed` for any editor. Tasks dismissed before migration `0101_comms_review_2` cannot be told apart from ordinary dismissed tasks and keep `suggestion_dismissed` false, so any editor can still reopen those. *If wrong:* scoping to `task_origins` rows is one line in `mayConfirm`, and the flag is one column.

**Changes / changed by.** None.

## 0061 A transcript is fixed and referenced by line; a recording is streamed under a cap

*2026-11-29. Builds on 0028. Part of #254.*

**Decision.**
- **Three locks on a transcript.** The `transcript` page type is gated; the ordinary create path (`reservedType`) and the ordinary edit path refuse it with `transcript_fixed`; and a trigger (`pages_transcript_body_fixed`, migration `0100`) refuses any change to a transcript row's `body_md` or `type`. Only `createTranscriptPage` (`pages/transcript-pages.ts`) writes one, once per meeting and Zoom source, from the parsed VTT (`comms/zoom/vtt.ts`). The speaker mapping lives in frontmatter and may change; a label is mapped only to an attendee whose full name matches, never guessed.
- **A line number is the reference.** Line N of the body is a stable source reference, so there is no lines table: `read_transcript` slices the body, a suggested task and a captured decision cite the line, and the transcript page links each line as `#line-N`.
- **Recordings stream to R2.** A recording is copied by the `MeetingArtifactsRun` Workflow (`comms/meetings/artifacts-workflow.ts`) from Zoom to `env.FILES` under `recordings/<meeting>/<recording>/<attempt>`, piped through a SHA-256 digest stream into a `FixedLengthStream`, never buffered. The cap is `MAX_RECORDING_BYTES`, 4 GiB, under R2's single-put ceiling. A file over it is `too_large`; a short or long stream is `failed` and nothing is kept; no `FILES` binding or no Zoom configuration is `not_wired`. A stored row cannot change (`meeting_recordings_stored`). The recording route serves it with `can()` for read and byte ranges.
- **A copy is claimed by a lease.** A copy takes `copy_attempt` and `copy_lease_until` on its row before it streams; only the holder of the current attempt publishes, in the one update that sets `stored` and clears the lease (`meeting_recordings_lease_paired`, `meeting_recordings_stored_unleased`). A losing attempt deletes only its own object, which its attempt id names, never the published one.
- **Only the recording's source attaches it.** `attach_recording` needs write on the meeting's area and the recording's source authority (`holdsRecordingSource`, `comms/meetings/authority.ts`): the Zoom host, matched by address, or an org admin. The attacher is kept in `attached_by`, a person identity. Attach works on the whole Zoom meeting uuid under the `comms-zoom-recording:<uuid>` advisory lock, so every file of one Zoom meeting joins one meeting page, and the trigger `meeting_recordings_attached` (migration `0102`) refuses to move a recording that already joined a meeting. A copy for an attached recording runs only while every attacher still holds that authority. *If wrong:* a host whose Zoom address differs from their platform address needs an org admin to attach, and an attachment whose attacher loses authority stops copying until an org admin acts.

**Why.**
- **A transcript is evidence.** Tasks and decisions cite its lines; an edited line would make every citation wrong.
- **Recordings are large.** A Worker cannot hold one in memory, and a digest computed while streaming costs no second read.

**Rejected.**
- A transcript lines table. The body already is one, and a second copy could drift.
- Recordings as `page_files`. Those are uploads a person manages; a recording belongs to the meeting and its states.
- Multipart upload past 4 GiB. More moving parts for files that are rare; a larger file shows as kept in Zoom.

**Consequences.** A very long transcript makes `read_transcript` slice a large text, bounded by the 10 MiB VTT cap. Workflow step limits for multi-GB copies are not measured; `retry_recording_copy` re-runs a failed copy. Retention and consent for recordings have no rule yet.

**Changes / changed by.** None.

## 0062 A calendar event that leaves the mirror is withdrawn, and a calendar walk is claimed, resumable and reconciled

*2026-11-29. Amends 0059. Part of #254.*

**Decision.**
- **Withdrawal is one transaction.** An event that turns private or confidential, one Google returns without a valid span, and a stored row a complete full scan no longer lists are withdrawn by `withdrawEvent` (`comms/calendar/withdraw.ts`): its attendees are deleted; its summary, agenda links, calendar link, organizer and Zoom id are blanked; it is marked `withheld` and stamped `synced_at`; and a missing or cancelled one is marked `cancelled`. In the same transaction its meeting loses the Zoom id no recording has claimed yet (`clearPendingZoomJoin`), so no new recording joins it, and an entity that came from the agenda link falls back to the calendar's default entity, or none. The database holds the blanking: `calendar_events_withheld_blank` refuses a withheld row with any detail left. `eventsWithZoomId` skips withheld rows.
- **A derived title is withdrawn; a person's is kept.** When the event turned private and its meeting page was made by sync (`calendar_create = 'not_asked'`), `withdrawDerivedTitle` (`pages/meeting-pages.ts`) sets the title to "Meeting" where it still equals the title the page was made with, and the slug to `meeting-<date>-<id8>` (the full id on a clash) where it is still the slug the page was made with, in the page and in every history row that carries them. No version is added, so no new history row carries the old title. A title a person changed is left alone; a page a person made with `create_meeting` keeps its title, because that title came from the person, not from the calendar.
- **What was captured stays.** Recordings already stored (fixed by `meeting_recordings_stored`, ADR 0061) and transcript pages already made stay with the meeting under its area's read rule, because they were captured while the event was public. A person retires the meeting page to remove them. Nothing new is derived after the event turns private: no join, no title, no attendee. An event made public again is mirrored in full, and its meeting takes its Zoom id back.
- **A walk is claimed.** `claimWalk` (`comms/calendar/walks.ts`) sets `walk_claim` and a 15-minute `walk_claimed_until` on the calendar's row, only when no live claim holds it; a second walker answers `busy`, which is never recorded as a sync outcome. Every cursor write is fenced by the claim id, and the claim is released on every exit. A lease, not an advisory lock, because the claim must outlive one transaction across the calls to Google, and pooled connections rule out session locks.
- **A walk resumes.** After each page the walk saves `page_token` and renews its lease. The next run, minute or nightly, starts from that page. The minute cron picks calendars that are dirty or have an unfinished walk, least recently walked first, so a large calendar advances a few pages a minute without starving the others.
- **A push during a walk is kept.** A push bumps `dirty_generation`. A walk captures it in `walk_generation` when it starts and keeps it across runs. `finishWalk` clears `dirty_since` only when the generation is unchanged, under the row lock a push also takes.
- **A full scan reconciles once it is complete.** A 410 on a sync token, or the nightly job with no scan under way, starts a full scan: `full_scan_started_at` is set and the token and cursor are cleared. Every mirrored or withdrawn row is stamped `synced_at`. When the scan reaches its last page, `reconcileFullScan` withdraws every row of the calendar stamped before the scan began and not yet cancelled, in the transaction that stores the new token. A partial scan withdraws nothing.

**Why.**
- **A private event is private now.** Its description, attendees and Zoom link were shared when it was public; carrying on deriving from them would publish what its owner withdrew.
- **Tombstones do not cover everything.** `showDeleted` returns recent deletions, but not those Google dropped while the token was invalid, nor events lost when sharing changed.
- **A restart from page one never finishes** a calendar larger than the page budget, and the oldest dirty calendars were chosen again every minute.

**Rejected.**
- Deleting the meeting page or its recordings when the event turns private. They were captured legitimately, and a stored recording cannot change (ADR 0061).
- Writing a new page version with the neutral title. The old title would stay in the history under it.
- Withdrawing rows missing after a partial scan. A partial list cannot prove absence.
- `pg_advisory_xact_lock` as the single-flight guard. It ends with its transaction, before the walk's calls to Google.

**Consequences.** Copies already cached on offline devices cannot be recalled. A title the sync derived from an earlier summary of the event, renamed while public, is withdrawn too, because the check is against the page's first title, not the current summary. A full scan of a calendar over 40 pages finishes over several nights, or sooner when the minute cron resumes it. *If wrong:* the withdrawal policy is one file, `comms/calendar/withdraw.ts`, and the walk is one file, `comms/calendar/walks.ts`.

**Changes / changed by.** Amends 0059 (calendars are a read model).

---

## 0063 The scout reports its verdict through a tool, and an answer that cannot be read is not a held premise

*2026-12-01. #269.*

**Decision.** The hosted scout reports its verdict by calling a step tool, `report_premise`, with `premise` (`holds` or `held`) and a one-line `reason`. The tool's input is the contract's `premiseReportSchema`, and `formats.ts` builds the tool and the scout's instructions from it. A step tool is not an MCP verb: the run offers it next to the persona's read-only verbs and answers it itself, it never reaches the platform, and a call that does not fit the schema is answered with its problems so the model can correct it in the same conversation. A report sent in the same turn as other tool calls is turned back until the model has read their results, so the verdict always follows the evidence it asked for. Until #271 corrects stored persona pages, a `harness-scout` block in the answer is still read when no tool call came. If neither is readable, the run asks once more in the same conversation, with at most two turns. If the answer still cannot be read, the run fails `scout_unreadable` at the scout step and releases the item for a person. It records no `premise_held`, so held-premise counts and backoff see only real verdicts. Both tries count as one scout step, with their tokens and cost summed.

**Why.**
- **A schema the platform checks beats prose it parses.** The shape is checked when the tool is called, and the model is told what was wrong while it can still fix it.
- **A formatting slip is not evidence that an item is stale.** PE-5 counts held premises to judge whether the scout earns its keep, and #241 showed that a wrong persona page could fill that count with unread answers.
- **One retry is cheap.** It continues the same conversation, so the model does not read the item again.

**Rejected.**
- A public `report_premise` verb. It would need permission rules and contract fixtures, and only the hosted run has a scout step.
- Stopping on the first unreadable answer, as before. One slip would still stop the item.

**Consequences.** `TurnRequest` can carry one `stepTool` and `TurnResult` its `stepCalls`; the two message engines offer and read it, and #270 uses the same path for the review verdict. The contract takes 15.25.0 for `scout_unreadable`, `premiseSchema` and `premiseReportSchema`, and migration 0104 widens the run failure check.

## 0064 The Reviewer reports its verdict through the same tool path, and an answer that cannot be read goes to a person

*2026-12-01. #270.*

**Decision.** The Reviewer reports its review by calling a step tool, `report_review`, with `verdict` (`approve` or `request_changes`) and `findings`, each finding a weight and a one-line text. The input is the contract's `reviewReportSchema`. On a message engine the step tool works as in 0063. The Codex Reviewer runs in a sandbox that sees only the public verbs over MCP, so the same schema is handed to `codex exec --output-schema`, and its last message is read as JSON against the same check. Until #271 corrects stored persona pages, a `harness-verdict` block is still read when no report came. If neither is readable, the run asks once more: a message engine continues the same conversation, and Codex runs again with the reminder after the original prompt. If the answer still cannot be read, the run fails `review_unreadable` and hands the item to the person who delegated it, with that reason. The Reviewer then waits until a person acts. It no longer completes the run as `review_withheld`, so the head is not marked as reviewed and the Reviewer can review it once a person lets it go on.

**Why.**
- **`review_withheld` stalled the item quietly.** It counted as reviewed at the head, so the Reviewer never tried again, and nobody was told.
- **One definition for both engines.** The tool and the Codex schema come from one contract schema, so they cannot drift apart.
- **A person decides after two failed tries.** Retrying on a timer would spend model calls on an answer that has failed twice.

**Rejected.**
- Serving `report_review` over the platform's MCP endpoint for the Codex run. It would put a non-verb tool on the public surface.
- Keeping the text block for Codex only. Two formats would stay in use for one verdict.

**Consequences.** The contract takes 15.28.0 for `review_unreadable` (as a run failure and a hand-off reason) and `reviewReportSchema`, and migration 0107 widens the run failure check. `refusedByEngine` becomes `waitingOnPerson`, which holds after either hand-off failure until a person acts. Home names the hand-off reason. `review_withheld` remains for the kernel's own cases, such as a run with no pull request to review.

## 0065 A preview holds no data binding, and each environment has its own Access applications and audiences

*2026-12-07.*

**Changes / changed by.** Supersedes the earlier P33 note, until now in `infra/README.md` and `tools/infra/go-live.test.ts`, that a per-pull-request Worker binds staging's Hyperdrive; the P33 row itself was already dropped in Part 2.

**Decision.** A per-pull-request Worker (`preview`) binds no Hyperdrive and no R2 bucket, in both wrangler files. It keeps the hub, page drafts and the browser binding. Its job is to show that the bundle boots and that `/health/probe` reports its commit; with no database, a request carrying a valid sign-in is answered `database_not_configured`. Cloudflare Access is declared as one pair of applications per environment, the app and `/mcp`: production keeps its existing pair and audiences, staging has its own pair, and the per-pull-request hosts have their own pair. Each environment's Worker is given only its own pair's audience tags.

**Why.**
- **A preview runs code nobody has reviewed yet.** Staging's database and files are staging's; they are bound only to a Worker deployed from `develop` after CI.
- **A sign-in is for one environment.** The Worker checks a token's audience and nothing else about where it was issued. With one audience per environment, a session or a service token issued for staging or a preview is refused by production, and the reverse.
- **The preview's check never needed data.** The deploy reads `/health/probe`, which answers without a database.

**Rejected.**
- A seeded preview database and bucket. It needs new live resources and a way to seed and clear them; it can follow as its own change.
- An authenticated probe that reads through the database. It needs a new service token and secrets in the workflow that deploys pull requests.
- A check in code that a token was issued for the request's host. An Access token names no host; the audience is the only thing that binds it to an application.

**Consequences.** Screens can no longer be looked at on a preview; they are checked locally or on staging. `tools/infra/go-live.test.ts` and `tools/infra/hyperdrive.test.ts` keep every Hyperdrive id and bucket name out of `preview`, and `tools/infra/access.test.ts` keeps each audience-bearing application on one environment's host. A person creates the staging and preview applications and narrows production's to its own host (`infra/README.md`, Access); the change that puts the new audience tags in the wrangler files also adds the test that the environments' audiences differ.

## 0066 A timed persona is a timer that adds items; the beat runs them

*2026-12-09.*

**Changes / changed by.** Changes 0005 (a timer acts as a delegation's seed principal to add an item; it starts nothing and adds no authority).

**Decision.** Work that should happen on a schedule (a daily brief, a weekly digest) is a hosted persona plus a **timer**. A timer is a row bound to one (workflow, persona): every day, every week on a weekday, or every month on a day from 1 to 28, at a UTC time, with an item title and an optional input page. One live timer for each persona on a workflow; setting another replaces it. Only an area admin sets or clears one, through the `set_timer` and `clear_timer` commands; agents cannot. The minute job fires due timers before the beat. A firing adds one item to the first stage of the persona's workflow, acting as the seed principal of the persona's live delegation, reserves the item for that persona, and records `timer_fired`. Polling never offers a reserved item to an agent of another persona, and claiming refuses one; a person may still claim it. The beat then claims and runs that item under the same delegation, exactly as it runs any other. The delegation word is the existing `iterate`, and a new `timed` template has one stage, `task`, where an agent may pick up and submitting closes the item; a run there gets a `task` step with its own prompt. A slot that is not filled is recorded as `timer_missed` with a closed reason: `late` (the slot passed while nothing fired; only the newest due slot fires and up to 31 older ones are recorded), `previous_open` (an item a timer added for the persona on that workflow is not done, whichever timer added it), `no_live_delegation`, `not_permitted` or `stage_not_found`.

**Why.**
- **One authority path.** 0005 already says unattended work runs on a delegation, checked at every beat. Adding an item and letting the beat run it keeps that check, the budgets, the breaker and the run record exactly as they are.
- **Several timed tasks, one mechanism.** The tasks differ only in their persona's instructions and toolset. A new one is a persona and a timer, not code.
- **A missed run should be visible, not repeated.** A brief for a day that has passed is rarely wanted; recording each skip keeps the history honest without a burst of catch-up runs.

**Rejected.**
- A run with no item. It would need its own lease, budget and record paths beside the item's.
- A new capability word for timed work. `iterate` already reaches only the iterate stages; a narrower word can follow if a timed persona ever needs less.
- A cron string on each task. Day, week and month at a UTC time cover the tasks in view and are checked by the contract; sub-daily cadence can follow.
- A timer that starts a run directly. It would skip the claim, the budget guard and the delegation re-check the beat already does.
- An unreserved item. Any persona with a live `iterate` delegation on the workflow could take it, so a second timed persona there would run the first one's task under its own instructions.
- An assignee column on every item. Only timed items need one, and a reservation the timers module owns keeps the item's contract unchanged.

**Consequences.** The `timed` template has no learning loop, which KN-7 otherwise expects of a workflow: each firing stands alone. A timed persona can use only the verbs it holds; research on the open web needs verbs the hosted runs do not have yet. Every firing and every skip is a harness event, and the Agents screen lists the timers with their next run and last item.

## 0067 Offline: the browser is the first replica

*2026-12-08. #196. Changes 0033 and P32.*

**Changes / changed by.** Changed by 0068: the desktop host is a Tauri app, and a desktop replica may hold a sensitive area under a sensitive hold. Changed by 0069: inside the desktop app the service worker does not register.

**Decision.** The installable web app is the first replica. Its service worker keeps a copy of what its person may hold offline in IndexedDB, draws offline screens from it, records commands made offline and sends them on reconnect. The sync logic is a host-agnostic package, `packages/sync-client`, which the desktop app (0068) reuses. Everything sits behind `OFFLINE_SYNC`, which is on in staging and off in production.

- **Server.** `apps/uw-platform/sync/` owns `replicas` and `sync_changes`. Triggers on the eight sync tables write one change row per changed row (table, key, area) in commit order. A pull delivers only change rows from transactions older than the snapshot's xmin, so a transaction in flight during a pull is delivered by a later one. It never ships a change's payload: it re-reads each changed key through the table's sync source, which applies the owner module's read rules for that reader at that instant, and a key that does not come back is a delete.
- **What a browser holds.** What may leave the server is the sync manifest, generated from the declarations; anything `never`, `restricted` or `sensitive` is out. Within it, pages, tasks and their comments are held for the areas the person's browsing shows (page views in the last 30 days, favourite pages, open tasks they made or are assigned to), within what they may read, at most 20 areas, and never a sensitive area (`60-69`, `70-79`). Collections, their properties and the area categories are held in every area the person may read but the sensitive ones, and people's names are held by anyone who may read the directory. Every browser syncs, with no opt-in step.
- **Sensitive data never goes to a browser.** No sensitive area is held, and a property classified `sensitive` is dropped from frontmatter, task fields and collection properties. A desktop replica may hold a sensitive area only under a sensitive hold (0068).
- **Ageing.** People's names (`cache_readonly`) are hidden 7 days after the last sync. A replica that has not synced for 30 days is sealed, and a sealed browser replica is erased, unsent changes included; from day 25 the person is warned. A replica that last pulled more than 35 days ago, when the change log no longer reaches back, is told to start again.
- **Conflicts.** A change made offline is sent on reconnect when it does not conflict. A conflict is both sides changing the same thing since the copy was taken: a page's title or body changed on both sides to different values, or a task property set on both sides to different values. A page conflict is held on the reconnect review with a word diff and a merge proposal (a three-way patch), which the person saves or discards; nothing is saved silently.
- **Offline screens.** Pages are edited in a plain markdown text area, not the collaborative editor; live drafts stay online. A collection shows every row with its properties offline, not its saved views, and says that saved views need a connection.
- **A copy belongs to one person, and revoking it is final.** A pull of another person's replica is refused, and the browser erases that copy, outbox included, before the outbox could be replayed; signing out erases the copy. A revoked replica's browser erases its copy and never registers again on its own. The server registers a new replica for a person only from a session whose Access token was issued after the person's latest revocation (`iat` from the verified token); with no issue time, it refuses whenever any revocation exists.
- **An access change starts the copy over.** Each replica stores a digest of what can shape its rows: the person's relevant grants and the relevant collections and their property classifications, rules and sources. When the digest changes, the next pull answers `resync`, and keeps answering it until the replica starts from nothing.

**Why.**
- **The browser is the replica people already have.** Field staff open the installed web app today. A service worker and IndexedDB give them offline reading and capture without a second app to install, sign or update.
- **The server decides what leaves it.** Re-reading through the owner's rules means a replica gets exactly what that person may read now, so a revoked grant or a newly withheld property takes effect on the next pull, and no read rule is copied into a client that could be altered.
- **An xid watermark loses nothing.** Ordering by sequence alone would skip a row whose transaction committed after a later one was read.
- **Interest bounds the copy.** Holding every readable area would put most of the wiki on every phone. Browsing is the best signal of what a person needs in the field, and it needs no settings screen.
- **Erasing is the only seal a browser can keep.** A browser cannot lock its own storage, so a replica past its limit deletes itself rather than keep current data on a lost device.
- **A reviewed merge, not a silent one.** Page versions refuse a stale save, so a page edited on both sides must be resolved by a person; edits that touch different things need no one.

**Rejected.**
- Caching HTML in the service worker. A cached page shows what a person could read when it was cached, not now, and cannot be purged by area.
- PGlite in the browser. It would ship the server's schema and a database engine to every phone to answer reads the sync sources already answer.
- Sending every row and filtering in the client. A client that can be altered would then hold what it may not show.
- Shipping change payloads in the log. The log would hold copies of content, and a payload written under one reader's rules would be wrong for another.
- A desktop app (Tauri) first. It needs packaging, signing and an update channel before anyone works offline; the browser needs none.
- Collaborative drafts offline (a CRDT on the replica). The draft hub is per page version and online; merging a CRDT history into versions refused as stale needs its own design.
- An opt-in per browser. The owner ruled that every browser syncs.
- A client `restart` flag to allow a new copy after a revocation. Whoever holds the lost browser can set it, so it proves nothing about who is asking.
- Invalidating only the affected areas when access changes. A property rule's steward lets a grant in one area govern fields in another, and the directory and categories also follow grants, so a comparison by area is easy to get wrong. A full resync costs one re-download per change, and grant changes are rare.

**Consequences.** 0033 needs no port: the offline reads live in sync sources on the server. P32 changes: the service worker keeps the replica and still never caches HTML. The contract takes 15.33.0 for the sync schemas, and migration 0116 adds the tables and triggers; migration 0117 adds `replicas.access_digest`, so every replica made before it starts over once. Revoking does not end the person's Access sessions, which needs Cloudflare's API: a revoked browser with a live identity-provider session may sign in again without typing credentials and register a new copy. A person whose other browser signed in before a revocation must sign out and in there before that browser can register again. A desktop host reuses `packages/sync-client` with its own store. Open question 8 (a native phone app) stays open. Since 0069, the service worker does not register inside the desktop app, and any worker an earlier visit registered there is unregistered, so a page the app shows keeps no browser replica.

## 0068 Desktop: a Tauri app that shows the local screens, with one sign-in through the system browser

*2026-12-09. #196. Changes 0067.*

**Changes / changed by.** Changed by 0069: the window shows the live platform and the local screens are its fallback, the one credential is the live webview's Access session rather than a keychain token, and signing in starts inside the window.

**Decision.** The desktop app, `apps/uw-desktop`, is a Tauri 2 app for Windows, macOS and Linux, and the second replica host. It reuses `packages/sync-client` and the offline screens, which move into `packages/offline-ui` so the service worker and the desktop share them.

- **The live platform, with the copy as its fallback (0069).** The window shows the platform's own pages, and draws the offline screens from the local copy only when a page cannot reach the platform.
- **One sign-in, the live webview's Access session (0069).** Signing in happens inside the window, and goes to the system browser by the flow `cloudflared` uses only when the identity provider refuses the embedded engine. Every request the sync host makes to the platform goes through one Rust command with a fixed list of routes (registering and listing replicas, pulling, asking for and giving up a hold, page and collection commands), sends the live webview's Access cookie, follows no redirect and, with no session or one about to expire, answers 401 without the network so the status line asks for a sign-in. Signing out, once the person confirms what would be lost, erases the copy and the folder's files and ends the Access session. The origin is fixed when the app is built (`UW_DESKTOP_ORIGIN`, staging by default); a loopback origin is the development server and needs no token.
- **A thin Rust shell.** Rust holds the window and its two webviews, the SQLite file (rusqlite, bundled), HTTP, the hand-off sign-in, the folder and its watcher, and opening links. The store itself, `ReplicaStore` over SQL, is TypeScript, tested on Node's own SQLite with the same contract suite as the browser's stores. Erasing is one transaction, with `secure_delete` on and the write-ahead log truncated after. The commands are granted only to the app's own local webview, under a strict content security policy.
- **Protocol versioning.** Every register and pull, and every reply, carries `protocol`. A client that meets another protocol, or a reply it cannot read, stops syncing and says it needs an update, keeping its copy. A `refused` status names why the platform will not sync, so no client says it is up to date when it is not.
- **Sensitive holds.** A person asks, from the desktop, to hold one sensitive area on that computer, with a reason. An admin of that area or an org admin, never the holder, grants it on the access screen with an end date at most 90 days away, or an admin of that area or an org admin declines it. An admin of the area who asked for it may decline it, never grant it. The holder, the area's admins and org admins can revoke it. Holds live in `replica_holds`, and every request, decision, revocation, expiry and pull that sends a held area's rows is a row in the append-only `replica_hold_audit`. Only a desktop replica's live holds count. A held area is pinned outside the 20-area cap, properties classified sensitive are still dropped, the replica's seal falls no later than the earliest hold end, and the client purges the area at its end even offline. Revoking or sealing the replica revokes its holds; the nightly cron expires lapsed ones.
- **A markdown folder,** off until the person picks one: one file per page of a held area outside `60-79`, at `<area>/<slug>.md`, with `uw_id`, `uw_version` and `title` in its frontmatter. The app records, in its database, the path, page, version and exact text of every file it wrote. A changed title or body becomes one waiting page edit through the offline checks, based on the recorded version and text, so a pull that lands first makes it a conflict held for review, never a silent overwrite; a file still holding the recorded text is no edit, and a changed file with no record is kept, not sent. A new file becomes a draft; a deleted or renamed page file is put back. A held sensitive area is never written, and every erase, purge, seal, revocation and sign-out deletes every recorded file by path, whatever it now holds, and keeps files the app never wrote. A folder that is unavailable at that moment keeps the paths to delete, the erasure is reported incomplete, and the files go when the folder is found again at launch or chosen again.
- **No disk encryption check for now.** The owner ruled that it is not a requirement while the app is in testing and can be added later. Builds are unsigned (an ad-hoc signature on macOS), with no updater and no signing keys.

**Why.**
- **Google refuses sign-in inside an embedded web view.** Access signs people in with Google, so a sign-in must happen in the system browser; loading the platform's site in the window would also need a second credential, a service worker kept out of the way and its own status surface. 0069 replaced this.
- **One credential, held by the operating system.** The keychain protects the token better than a file, and one Rust command with fixed routes is the only way the window can reach the platform. 0069 replaced this.
- **Tauri is small and uses the system's web view.** The shell stays thin, and the screens are the ones the browser already draws.
- **Versioning before anything is released.** Adding `protocol` now costs one contract bump; adding it after desktop builds are in people's hands would strand them silently.
- **A hold is a narrow, audited, expiring exception.** Field staff need sensitive pages where the connection fails, but only one device, one area and a bounded time, with every serve on record. A second admin keeps a person from granting themselves.
- **Files let any local tool work offline.** Obsidian, an editor or a local agent can read and edit pages, and the same checks as offline forms decide what is kept.

**Rejected.**
- Electron. It ships its own browser engine in every build, for no gain over the system web view here.
- The platform's site inside the web view. Google sign-in is refused there, and it needs a second credential and service worker suppression. Reversed by 0069, which signs in inside the window first, hands off to the system browser when refused, and keeps one credential.
- Reading the Access cookie from the web view. It needs an embedded sign-in that Google refuses, and cookie access differs by system. Reversed by 0069: the cookie is the one credential.
- `tauri-plugin-sql`. It would link a second SQLite and expose raw SQL to the window by its own permissions; three narrow commands do the job.
- An opt-in per browser. A browser cannot keep a sensitive area safely, and the owner ruled that every browser syncs the same way (0067).
- A disk encryption check before registering. Deferred by the owner; until it lands, a held area sits unencrypted on disk for at most the hold's length.

**Consequences.** Rust joins TypeScript, for the desktop shell only (`AGENTS.md` section 1, Language). The contract takes 15.34.0 for `protocol`, the `desktop` platform and the hold commands, and migration 0118 adds `replica_holds` and `replica_hold_audit` and widens the platform check. The desktop has its own CI workflow, separate from the required checks, and `pnpm desktop:check` for its Rust; the runner guard allows macOS and Windows in that workflow only. The sign-in follows `cloudflared` and is tested against a stand-in for Access, not real Access. Who may self-grant, how an agent's folder edits are attributed, and when builds are signed and updated are open questions 33 to 35 in the PRD.

## 0069 Desktop: the window shows the live platform; the copy is a quiet fallback; fully offline is opt-in

*2026-12-10. #196. Changes 0068 and 0067.*

**Decision.** The desktop app's window shows the platform's own pages from its origin, with everything the web site does. When a page cannot reach the platform, the window shows the same path drawn from this computer's copy instead, and returns to the live page when the platform answers again. Sensitive holds and the markdown folder are unchanged, and are reached from Settings: the person opts in to working fully offline.

- **One window, two webviews.** The window (`main`) holds two child webviews, which needs Tauri's `unstable` feature (`docs/exceptions.md`). `local` is added first and never hidden: it is the app's own bundled page, holding the sync host (the sync loop, the seal, the hold purge, the folder and SQLite) and the copy screens. `live` sits on top and shows the platform. A swap shows or hides `live` only, and the window stays hidden until the first page is drawn. A second shape with two windows is built behind the Cargo feature `e2e-windows`, in case the one-window shape fails on macOS or Windows; it has never been run.
- **A live page reaches no desktop command.** The one capability names the `local` webview alone, and every command first checks that its caller is `local` on a bundled page (`ensure_sync_host`). Tauri still tells a remote page it runs in the app (`window.isTauri`), and every call it makes is refused.
- **A closed navigation policy** (`nav.rs`). A platform path stays in `live`, except the reserved paths, a closed set drawn in `local`: Settings (`/desktop`, `/desktop/settings`), sign-out (`/cdn-cgi/access/logout`, `/desktop/sign-out`), the reconnect review (`/offline/reconnect`) and sync now (`/desktop/sync`). Any other `/desktop/` path is blocked, and any other `/offline/` path is drawn by the copy. The Access team host stays in the window, and the identity provider stays only during a sign-in. Any other `https` link opens in the system browser; a link to this computer or that is not `https` is blocked. New windows are refused, and a download is allowed only from the platform, into the Downloads folder.
- **The copy is a fallback, never a mode.** The shell probes `/health/probe`. A navigation that fails, or a launch with the platform down, draws the same path in the copy, and the copy is shown only after it drew; the live page is shown only once it finished loading and the probe answered. While the copy is shown the probe backs off from 2 to 30 seconds, and it runs every 60 seconds otherwise. When the platform answers, the window goes back to the live page unless the copy holds text the person has not saved. Settings, the sign-out screen and the signing-in screen never leave by themselves. The app opens at the last path it showed (`desktop-state.json`).
- **The status reaches the live page as data.** The copy publishes a status view, a closed set of kinds, actions and reasons with no free text (`statusViewSchema`). The shell runs one fixed script in a platform page, which dispatches it as the `uw-desktop-status` event, and the page's own script reads it with the same schema, so a forged event changes only that page's own text.
- **Platform pages behave in the app.** Inside the app the service worker does not register, and any worker an earlier visit left is unregistered. Leaving a copy screen (Settings, Reconnect Review, sign-out) for the live page reloads the live page, since the screen may have changed what it shows or left a refused navigation half-started; a live page that WebKit restores from its back/forward cache reloads too. While the status says offline, a form that writes is held with its text in place and a note, rather than sent to fail.
- **One credential: the live webview's Access session.** The sync host's requests carry the live webview's `CF_Authorization` cookie, and `CF_Binding` when present, read for each request. No command returns a cookie, and a 401 or a redirect erases nothing. The keychain and the `keyring` crate are gone.
- **Sign-in starts in the window.** "Sign in" shows the live page, which goes through Access to Google inside the window. If the identity provider refuses the embedded browser (`disallowed_useragent` in its address or its page), the app remembers that for this install and hands the sign-in to the system browser by `cloudflared`'s flow (`handoff.rs`), then sets the app token as the `CF_Authorization` cookie for the platform's host in the live webview and shows the page asked for. The older commands `sign_in`, `sign_out`, `sign_in_state` and `open_in_browser`, which the front end no longer called, are removed (2026-12-10).
- **Nothing is erased without a click on what would be lost.** The Access logout link opens a sign-out screen in the copy that lists the changes not sent and the folder files that signing out would erase. Keep working erases nothing; confirming erases the copy and the files, then forgets the Access cookies and lets the logout through once.
- **Native menus** (`menu.rs`), set after the two webviews are added, because on Linux a menu bar added first shrinks the room and cuts off the bottom of the live page.
- **`freezePrototype` is off.** Tauri freezes `Object.prototype` in every webview, the remote one included, and the live page editor (Milkdown) then fails to mount. The content security policy and the command wall stay.
- **The copy screens stay as they are; identical copy pages are deferred** to a follow-up pull request. The copy draws today's offline screens. The shared `packages/views` scaffolding and the live goldens already in the repository are that work's base.

**Why.**
- **People want the platform, not a second app.** A window that always showed the offline screens sent every screen the copy lacks to the browser. The live page gives them everything, and the copy covers only the moments the platform cannot be reached.
- **The wall is the webview, not the page.** A remote page could be altered or could carry injected content, so it gets no command at all; the local page, which the app ships, does the syncing.
- **One credential the person can see.** Signing in inside the window gives the live page and the sync host the same session, so they cannot disagree about who is signed in, and signing out in either place ends both.
- **Google may refuse an embedded browser.** Building both paths means the app still signs in where it does, with no release waiting on a test only the owner's machines can run.
- **A swap between two drawn pages.** A white page, a browser error page or a half-loaded page is never shown, and nothing typed is lost to an automatic swap.

**Rejected.**
- An iframe of the platform. The platform sends `frame-ancestors 'none'`.
- Pointing the app's own page at the platform, or a custom-scheme proxy. Either makes the platform a local origin and hands it every command.
- Any remote capability, even a narrow one. Every command a remote page can call is a command an altered page can call.
- Caching live pages per path. They would sit outside the seal, the purge, the holds and the erase, and replay stale forms; 0067 already rejects caching HTML.
- The platform's service worker inside the app. It would keep a second, browser replica beside the desktop's, outside the holds and the seal.
- Keeping the keychain token. A second credential next to the webview's session could disagree with it.
- Two windows as the main shape. It flashes on a swap, and fullscreen on macOS needs care; it stays only as a fallback.
- A sync asked for by the live page on reconnect or on a timer. The probe owns connectivity, the sync host syncs on its own, and a navigation from the live page could trigger its leave-the-edit prompt.

**Consequences.** 0068's local screens always, its one sign-in through the system browser and its keychain are replaced; its holds, seal, folder, SQLite store and protocol stand. The Linux spike passed the one-window shape, the timers of the local page, the status script under the platform's policy, the folder dialog and the downloads. Google sign-in inside the embedded browser of each system, Access accepting the cookie from the sync host, and the app token accepted as the cookie are untested here and wait for the owner's Mac; if Google refuses the embedded browser and the app token is also refused, how people sign in goes back to the owner. A live write made through a script rather than a form (a checklist tick, a board drop, a file upload, the draft editor's autosave) is not held offline and fails with a general error. The service worker no longer registers in the app (0067).

# Part 2. Workflow design decisions

The shorter decisions of the workflow module (the "harness" in code), under their original ids. An id that a Part 1 entry now states in full points there. Entries that only narrated the order of the first builds were dropped.

## The first design (D)

| Id | Decision |
|---|---|
| D1 | Software delivery first, Build-Measure-Learn second, both shipped as templates on one stage machine. The GitHub App came into the first version because its deploy and measure facts are already machine-readable. |
| D2 | No native phone app. "Waiting on you" is served by web push from the installable web app and by the Zulip bot; the contract package stays mobile-ready. Rejected for now: iOS and Android apps, which an earlier brief asked for. |
| D3 | One Durable Object per active workflow as a wakeup hub with per-session cursors; polling stays as the fallback. |
| D4 | A published contract package: one live version, golden fixtures and a conformance test, so the web client, a later client and personas cannot drift. |
| D5 | Two first-class hosts. See 0006. |
| D6 | Each stage names the stages it `feeds`, so Iterate can route back to Build or Package. An unattended traversal of a loop edge runs only under a delegation, and the Ship property test walks these edges. |
| D7 | The event log is the source of truth. See 0004. |
| D8 | The ship rule and the Ship invariant. See 0003 and 0010. |
| D9 | **Open.** Which Deploy channel is wired first (the web host, the mailing list or a social connector), and whether the publishing site joins the workflow's Ship stage. Until decided, every effect connector but `merge` answers `not_wired`. |
| D10 | The Product Package is three typed pages (`system_goal`, `product_strategy`, `data_sources`) under a product page, so agents read the package as markdown. |
| D11 | External runs self-report tokens, labelled subscription; the breaker never counts them. Hosted runs read AI Gateway's cost data. There is no token ledger of our own. |
| D12 | On a person's own machine their git credentials are present. Accepted, guarded by branch protection on `main`, a `harness/<item>` branch convention, and the ship rule checking that the pull request's head is the commit the item expected. |
| D13 | Anyone holding `editor` on the workflow's area may mint an agent identity under themselves and claim from it. There is no separate allow-list. Reads follow 0015. |
| D14 | Personas select verbs; a new verb is reviewed code; `requires_tools` makes a missing verb a visible card. See 0002. |
| D15 | A persona is a page type: typed frontmatter, a markdown body as its instructions, moved from `suggested` to `active` by a person after a tool check and a dry run. Its toolset is limited to its creator's grants. |
| D16 | One engine seam, an engine per directory. See 0006. |
| D17 | Billing follows the host; one cap across vendors; hosted Builder off by default. See 0006. The first wording allowed "hard stop or fail-over to a cheaper model"; the fail-over was withdrawn by P27. |
| D18 | Delegations. See 0005 and 0010. |
| D19 | `risk_tier` and `risk_domains` on every item, floored from the diff's paths and declared in the pull request. `high` needs two reviewer identities whose resolved model providers are distinct, and an approver holding the grant each touched domain names. |
| D20 | Close is a validator, `learning_attached`: a suggested learning or skill page, or a signed "nothing learned". Evidence labels are required on every Iterate revision. |
| D21 | `openrouter-messages` is the always-on tier and the baseline model service. See 0006. |
| D22 | A scheduled routine on a person's machine is an external runner on a delegation. See 0005. |

Also settled in the first design's review: the scout pass is the first step inside Builder, not its own persona, until premise-refusal rates show it earns a stage; whoever holds `admin` on the workflow's area approves at Ship, by grant and never by name; when a person's machine dies mid-claim, the lease expiry marks the branch abandoned, the harness skill pushes a `wip:` commit at the expiry warning, and the next claim starts from the expected head unless it adopts the branch.

## Decisions made while writing the requirements (P)

| Id | Decision |
|---|---|
| P1, P35 | Kernel naming, the Store test adapter and port contract tests. See 0001. |
| P2 | Reviewer diversity is judged by resolved model provider, not by vendor or engine. `reviewer_providers_not_distinct` is in the refusal set. |
| P3 | Reviewer's default engine is `openrouter-messages`; `codex-sandbox` is the second identity. |
| P4 | Closed sets are CHECK-constrained text columns, not Postgres enums, so a contract change is a migration of a constraint. |
| P5 | Area scopes share one text form, `NN-NN`, everywhere an area is stored. |
| P6 | The Postgres driver is `postgres` with Drizzle's `postgres-js` adapter. Every table is declared through `declareTable` (`packages/db/declarations.ts`), which records it in a registry a test walks. |
| P7 | The event position is a per-workflow sequence. Events are never archived. A repair routine rebuilds the item projection from the log. |
| P8 | The lease length and its warning are constants in `packages/harness/items/leases.ts`. An expired lease is detected lazily by the claim predicate and by the minute cron; `lease_expired` is written once. A failed `wip:` push is logged and the lease still expires. |
| P9 | An item traversing a loop edge is the same item re-entering the earlier stage, with `loop_edge_taken` recorded. |
| P10 | The walker cuts a cycle at the first revisited stage on a path. An effect stage's own `human_approval` exit satisfies the property; exits belong to the stage, so no edge can bypass one. |
| P11 | The ship rule reports every failing reason, in a fixed order. |
| P12 | Override may bypass a missing reviewer approval and open review findings only. It never bypasses a head mismatch, red checks, an undeclared tier, the `high` reviewer rules, or the grant check. |
| P13 | The locked re-read refuses with `approver_lacks_domain_grant`. Take over releases any lease and sets the person as holder. |
| P14 | A delegation carries one capability word from the closed set in `packages/contracts/closed-sets.ts`; `none` opens nothing. Renewal writes a new row that names the one it supersedes. The beat check takes no row lock. |
| P15 | Protected directories map paths to risk domains: migrations; the ACL and everything that decides what Ship sees and what merges; infrastructure, CI and the architecture checks; and a future ledger. The map is `packages/harness/risk/protected-directories.ts`, and derivation runs at every `submit_to_gate`. |
| P16 | The pull request declaration is a fenced block in the body headed `harness`, with `closes`, `risks`, `touches`, `risk_tier` and `risk_domains` lines. Its parsed shape is a contract schema. |
| P17 | Default agent pickup: none at Package and Ship, allowed elsewhere. A default WIP limit per stage. Stage positions are gapped. A stage holding an item cannot be removed. |
| P18 | Trace ids are UUIDs carried in an `x-trace-id` header and on every event row. Request and response bodies are never logged. |
| P19 | Webhook replay detection stores only the delivery id. The ingest system identity is `agent:ingest`. |
| P20 | Page status is a closed set. Slugs are unique per area. Page writes use a version check and refuse a stale version. Search is Postgres full-text. |
| P21 | Local development uses a dev-only principal enabled by a variable the staging and production environments cannot set. A pending person is approved by an org admin. |
| P22 | The workflow's merge method is squash and the tag is `harness/<item>`. A redelivered `requestId` replays the first outcome. Commands are `POST /api/harness/:harness/commands/:name`. |
| P23 | The live hub uses WebSockets with backoff, with polling as the fallback. A wake carries no position, and wakes in one tick coalesce to one. |
| P24 | Web push has a per-person cooldown. Stage-advanced wakes go to the item's holder only. Presence comes from the live hub. A failed send is not retried. The payload carries no delegation id. |
| P25 | Zulip topics are named `<workflow>/<item ref>`. Only waiting-on-you and run-failed reasons post. A post uses no cooldown and mentions no one. Replies on an item topic become comment events, a bot word included; a reply from an unmapped author is recorded with the email and no person. A topic linked to a page is a page topic, where a bot word files a suggestion and nothing else (changed by 0057). |
| P26 | A failed run is a Cloudflare Workflow that has exhausted its retries or been aborted. A failed hosted run under a delegation wakes the delegating person. |
| P27 | The spend breaker stops; it does not fail over to a cheaper model. This withdrew the fail-over in D17's first wording. |
| P28 | The persona dry run is one turn against a fixture item on test adapters that writes nothing durable. A persona whose missing verb later ships needs the person to press Activate again. |
| P29 | Builder's hosted model is the persona page's `model` field. For `high` items the first reviewer reads for correctness and the second for security. |
| P30 | `assumed` and `inferred` learnings get a default review date after their `as_of`. A contradiction is detected by `supersedes` alone. |
| P31 | Each stage's bracket is a column on the stage row. Reorder is a menu action with drag-and-drop as an addition, and the keyboard way always exists. The play-by-play is paged. A gate the person cannot decide for lack of a domain grant is not shown to them. |
| P32 | The service worker caches the shell and never caches HTML. It holds no workflow data. With offline sync on, it also keeps the browser replica of pages, tasks and collections in IndexedDB and draws offline screens from it (changed by 0067). The tested phone width is fixed. |
| P34 | The engine seam's loop has a turn cap. A tool error is returned to the model as the tool result. |

Dropped: P33 (per-pull-request databases on a database vendor no longer used), the part of P35 about a requirement-trace gate that was removed on 2026-11-12, and the open-question rows about a phone app and seat prices that D2 and 0006 now answer.

## Decisions for merge delegation, fix claims and intake (V2)

*2026-10-15.*

| Id | Decision | Cost if wrong |
|---|---|---|
| V2-1, V2-7 | Merge delegation is in, off by default, with no agent verb added. See 0010. | See 0010. |
| V2-2 | The fix claim is in, off by default on every workflow: after a review round records real or plausible findings and the item's claim is free, a Builder holding a `fix` delegation may claim the fix on another author's pull request, within a size cap, without changing its declared purpose, and only after running the repository's checks. Rejected: a second writer pushing while the author holds the claim. | A fix lands that the author did not want; bounded by the cap and a revert. |
| V2-3 | Untrusted content is a rule plus a check, not a defence system. Outside text that reaches a prompt is wrapped and labelled with its source; prompt reads use the run's own principal; a static check fails the build on an unwrapped outside read. A connector that brings in new outside content inherits the rule. | A later connector finds the rule the wrong shape and it is reworked once. |
| V2-4, V3-1 | Epic intake is in: intake refuses an issue without a done-when. **Lessons with statuses are deferred and not scheduled.** The intended design: `rejected` and `recurring` join the page statuses; an active learning may point at the test or check that enforces it; health counts adopted learnings with no enforcing check; a cross-item view groups learnings by area. | Lessons from real use wait to be filed. |
| V2-5 | The platform is the record's home. An outside review bench is offered it as a plug-in through two hooks: its approvals read as Reviewer verdicts, and its rulings land as `suggested` learnings. | The bench declines and two stores grow; the hooks still serve a later reconciliation. |
| V2-6 | An approval survives a base-only update. The ship rule accepts a Reviewer approval on an earlier head when the pull request's patch identity is unchanged between that head and the current one; the record names both heads. | An approval is honoured on a head the reviewer never saw whose diff is identical; CI re-runs on it and must be green. |
| V2-8 | Built for unfoldingWord's volume. Not built: a ruling ledger as a GitHub comment protocol, re-approval churn machinery, anything sized for a hundred pull requests a day. Batch gate decisions answer the click bottleneck. Also not built, each waiting for evidence: Linear or Jira as an intake source, quiet hours, a phone-call rank, a planner persona, memory across items. | A click bottleneck appears at a few pull requests a day, which batch decisions already answer. |

Related rulings from the same round: a shadow workflow is turned on or off by the admin command `set_shadow`, replacing an earlier one-way "lift" command; and the closed set of untrusted sources is the one in `packages/contracts/closed-sets.ts`.

## Decisions for the look (V3)

*2026-10-21 to 2026-11-04.*

| Id | Decision |
|---|---|
| V3-2, V3-3 | One generated token system, locked in Tailwind. See 0011. |
| V3-4 | Both themes are complete. Dark was judged first; light uses the same roles and passes the same contrast test. |
| V3-5 | Every text colour pair passes WCAG AA, as a test. A design that needs lower-contrast text fails the build until it is rethought. |
| V3-6 | Fonts are bundled with the Worker. See 0011. |
| V3-7 | Font Awesome Pro by token. See 0013. |
| V3-8 | Charts are ECharts as SVG. See 0012. |
| V3-9 | Navigation items and page names are Title Case; everything else is sentence case. |
| V3-10 | A workflow has a display name, `harnesses.title`, separate from its key and changed only by the admin command `set_title`. |
| V3-11 | Nothing on a screen is invented. Every figure has a source in the database; what is not recorded is not drawn. Live agent readouts, per-indicator history and a lease progress bar were removed for that reason. |
| V3-13 | Normal branches, no worktrees. See 0032. |

Dropped: V3-12 (the mockup is not committed) and V3-14 (go-live ran on its own track), which describe how that build was run.

---

# Part 3. Other product rulings

Rulings made by an owner when accepting a design, where no numbered entry covers them.

**Knowledge base (2026-11-20).**
- The knowledge base was the first slice of the Notion replacement, ahead of the databases.
- Live co-editing was part of the first build, not deferred, and transclusion is required. See 0030.
- Wiki links work for input everywhere text is entered. Links are stored by page id, so a rename does not break them.
- Search stems in English.
- Not built on purpose: block storage (markdown is the record); inline databases inside pages (typed records and collections replace them); multi-column layouts and cover images; per-page sharing; an "always editable" preference, which would bring back stray edits for anyone who chose it.

**Access and sign-in (2026-11-19).**
- Sign-in is Google through Cloudflare Access. An outsider who signs in lands as pending and is decided by an org admin, not refused at the door.
- A page a reader may not read is answered as not found, never as not permitted, so the platform does not confirm that it exists. See 0015 and 0021 for the same rule on personas and credentials.
- Tables with no area follow the record's owner. See 0017.

**Collections (2026-11-21).**
- The words are in `CONTEXT.md`: collection, property, saved view and the rest.
- Not built on purpose, each a person's call if wanted later: real recurring tasks (a "recurring" status option imports as a status), and grouping on free text beyond an exact match (a structured property is the better fix).

**Credentials (2026-11-19).**
- The order of work was: narrow reads first (0015), then classification-aware reads (0017), then the store.
- Platform secrets and area credentials are different things. Platform secrets are what the platform itself runs on (0022); area credentials belong to an area's work and live in the store (0018 to 0021).

**Open, for a person to decide.**
- D9: which effect connector is wired first after `merge`.
- Whether the platform's own repository may be granted a merge delegation (0010).
- Whether the Font Awesome Pro licence covers this repository (0013).
- Whether old credential versions are destroyed after a grace period (0019).
- Private personal pages (0031).
- The licence for this repository.
