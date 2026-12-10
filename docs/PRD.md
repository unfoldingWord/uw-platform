# unfoldingWord Platform: Product Requirements

This document says what the unfoldingWord Platform is, who it is for, and what each part of it does and must never do. It covers the whole platform. It is kept current: when a feature or a rule changes, this text changes in the same pull request.

It does not carry status. What exists and what is still to come is tracked in the GitHub epic and the issue named on each section's `Issue:` line. Every section is written in the same voice, as the design the platform is held to.

Companions, each with one job:

| Read | For |
|---|---|
| [`CONTEXT.md`](../CONTEXT.md) | The words. This document uses them and no synonyms |
| [`docs/architecture.md`](architecture.md) | How the platform is put together: Workers, packages, ports, schema layout, enforcement |
| [`docs/decisions.md`](decisions.md) | Why a rule is the way it is, and what was rejected. Cited here as "ADR NNNN" |
| [`AGENTS.md`](../AGENTS.md) | How work is done in the repository |

---

## 1. What the platform is and why

### 1.1 Vision

> One operating platform for the whole organization: one database, one login, every module built on the same pages, records, access rules and agent boundary.

unfoldingWord runs on disconnected systems: an accounting system for actuals, a CRM for contacts and giving, a wiki and project tool for knowledge and plans, a spreadsheet for the rolling budget, a separate database for field reporting, and GitHub for software work. Program leads reconcile money, work and outcomes across them by hand, and document the discrepancies by hand. The same program is named three different ways in three systems.

The platform replaces that with one integrated system the organization owns, where a single chain of joins answers the question that today takes a week of stitching:

> a training event or language engagement → its program → its portfolio → its fund → the grants and gifts behind it → the people who gave

It is designed so that a very small team, working with AI agents as governed coworkers, can make and run it. Agents take part in real work everywhere on the platform, and a person decides wherever the work would have an effect on the world.

> Agents do the work. A person decides what reaches the world.

### 1.2 Why build it

- **Integration is the product.** Each system being replaced is adequate alone. The cost is in the seams: duplicated taxonomies, hand-kept foreign keys, numbers that disagree. One dataset removes the seams.
- **The organization should own its operating record.** Markdown pages and typed records in a database unfoldingWord controls can always be exported, read by any future maintainer, and audited.
- **Agents need one shape to work against.** A small set of single-purpose verbs over one canonical dataset lets an agent draft a grant report, allocate an expense or triage intake with the same access rules a person has, and with no path past a human gate.
- **It fits the mission.** unfoldingWord already runs open infrastructure. The platform is an open-source repository that another organization can adopt module by module (section 3).

### 1.3 Who it is for

| Who | What they need from it |
|---|---|
| Every staff member | Find and read how the organization works; keep their tasks; see the programs, projects and people they work with |
| People who decide | See what is waiting on them and the facts behind it, and decide from a phone: a gate on a workflow, a work order, an expense, a publish request, a reveal of a credential |
| Area admins | Run their area: grants, pages, collections, credentials, workflows and the agents that work them |
| Finance (areas `20-29`) | A fund-accounting ledger, budgets, contracts and work orders, expenses, month-end and the audit binder |
| Fund development (areas `40-49`) | Contacts, gifts with soft credits, acknowledgments, the grants pipeline and grant reports |
| Field programs (areas `60-79`) | Engagements, training events, translation outputs, impact models and stories, usable where connectivity is poor |
| People who lend agent time | Point their own Claude Code or Codex at a workflow and work an item on their own subscription |
| Agents | Identities that reach the platform only through the MCP surface, each running a persona with a toolset chosen from one verb registry |
| Auditors and the board | Generated, reproducible artifacts whose every figure traces to its source records |
| Adopting organizations | A set of modules they can take in part, with the two axes of section 3 explained well enough to set up their own |

**Not designed for:** donors, partners or the public as people who sign in. They are reached only through what a person publishes or sends: the public site, a shared report, an acknowledgment.

### 1.4 Product principles

- **Pages and records.** Everything a person reads is a page. Everything with financial or referential integrity is a typed record that points at a page for its narrative. A money fact is never stored only in a page's properties.
- **Markdown is the record.** A page's body is whole-document markdown, saved as numbered versions. Editors, sync and rendering are layers over it; if any of them were removed, the corpus would be complete without it.
- **The gate is the absence of a route.** Safety comes from verbs that do not exist and constraints the database refuses, never from instructions in a prompt. No agent identity can approve, merge, deploy, publish, post a journal entry, send donor email or advance work past a human gate.
- **Grants, not names.** Every "who may" resolves through role grants and one `can(actor, verb, resource)`. No module has an authorization model of its own.
- **Closed until granted.** A new area, table or property is unreadable until someone grants access. Openness is a visible, audited grant, never a side effect.
- **Invariants live in the database.** A ledger that balances, a log that cannot be rewritten, a gate that needs a person: these are constraints and triggers, so they hold whatever code or agent talks to the database.
- **Evidence over confidence.** A claim carries how it was verified. A figure in a report clicks through to its source. An agent's proposal marks each value as observed, confirmed, inferred, assumed or unknown.
- **Render the absence.** When a sync failed or data is stale, the screen, chart or report says so in place. It never shows a short series or an old number as if it were whole.
- **Config is data, capability is code.** A persona, a workflow template, a collection and a saved view are rows and pages. A verb, a validator, a connector, an engine and a data adapter are reviewed code in a registry. Config selects from registries and can never add to one.
- **Every control returns an outcome.** `accepted` or `error` with a closed-set reason. A control that is not wired says so. A refusal is shown in place, on the control that refused.
- **Read first, edit on purpose.** Nothing is editable until a person asks. Editing happens in place, and nothing on the page moves when it starts or stops (ADR 0029).
- **Everything is exportable.** Every module has a documented export path. Nothing imports from a custom schema, so the platform never holds data hostage.
- **Reuse before writing.** Validated open-source packages carry the feature sets others have already built; the platform writes only the integration and the domain logic that is its own. The rule and the current choices are in `docs/architecture.md`.

### 1.5 The feature test

Every proposed feature is placed on the spine before it is designed:

> source systems → the canonical dataset (pages and records) → the MCP surface (small, single-purpose verbs) → screens, apps and agents, with institutional memory woven across

A feature that does not sit on the spine is a side system, and the answer is no. A feature that sits on it must then pass two questions:

1. Does it move work, money or knowledge through the platform, or let a person see and decide on it?
2. Can it be done without giving any agent identity a way past a human gate?

If the second answer is no, the feature does not belong at all.

---

## 2. Conventions that bind every module

Small rules, chosen once and enforced mechanically. In a system this wide the cost of inconsistency is paid forever, and agents reading and writing the corpus need one shape to match.

### 2.1 Dates

**Dates are always ISO 8601, `YYYY-MM-DD`, everywhere.**

- **Display and entry:** `YYYY-MM-DD` in every screen, table, chart axis, filename, export, PDF footer, log line and agent-facing answer. A time is `YYYY-MM-DD HH:MM` with an explicit time zone label when the time matters. No `MM/DD/YYYY`, no `March 3, 2026`, no locale-dependent rendering: a finance lead in the United States and a field partner in Chad read the same string the same way.
- **Stored** as a calendar date or a UTC instant, never as a formatted string in a data column.
- **Derived forms:** periods `YYYY-MM`, quarters `YYYY-Q1`, ranges `YYYY-MM-DD..YYYY-MM-DD`. Date-stamped slugs and filenames lead with the date so they sort correctly.
- **One pair of functions** formats and parses dates for the whole platform; anything else fails the build. Imports from other systems normalize on the way in, and a date that cannot be parsed lands in a quarantine report instead of being guessed.

ISO dates sort as text, are unambiguous across the countries unfoldingWord works in, are stable in diffs and CSV round trips, and are what agents parse most reliably.

### 2.2 Money

Money is an integer count of minor units with an explicit currency. Never a float. Amounts in another currency keep the original amount, the exchange rate and the functional-currency amount. One shared helper formats money for display.

### 2.3 Identifiers and text

- Identifiers are UUIDs, with human-facing slugs in lowercase kebab-case.
- Johnny.Decimal: an **area** is one decade (`20-29`), a **category** is two digits (`21`), an **ID** is `NN.NN` (`21.10`).
- Languages use IETF tags. Countries use ISO 3166-1 alpha-2.
- All text is UTF-8 markdown.
- Every boundary validates with a schema: a request, an event, a page's properties, an import row.

### 2.4 Classification

Every table and page type declares two things before it can exist:

- a **classification**: `public`, `internal`, `restricted` or `sensitive`;
- an **offline eligibility**: `sync` (may be replicated to a device), `cache_readonly` (a short-lived read cache that expires offline) or `never` (does not leave the server).

A table or type without both fails the build, so the default is "you must decide", not "it quietly syncs". Section 4.1 says what each classification means for who can read.

### 2.5 Provenance

Every synced or imported fact carries where it came from: source system, source id, when it synced and whether the sync succeeded. Screens show it, and show the absence when a sync failed. Each entity keeps every source system's name for it, so a CRM contact id, a payment-processor customer and an accounting vendor resolve to one record.

### 2.6 Copy

Sentence case, second person, no exclamation marks, no emoji. Navigation items and page names are Title Case. `unfoldingWord` is camelCase every time. Kindle orange marks a human action and nothing else.

---

## 3. Modules

### What a module is

A platform this wide cannot be understood or rolled out as one mass. A **module** is a named, documented slice that can be turned on by itself. It owns its tables, page types, routes, verbs, workflows, scheduled jobs, policies and permissions. The registry is `packages/core/modules.ts`, and each module is rendered from it as a page in the platform.

Rules that keep modules real:

- A module depends only on modules it declares. It reaches another module through a published interface, a typed function or a verb, and **never by joining into another module's tables**. The build checks this.
- A module can be enabled for the whole organization or for one area, and as a pilot. Disabling it removes its routes, verbs, navigation and scheduled jobs, and its API answers "module not enabled" by reason, not an error.
- A module is complete only when it has four things: a runbook page, a data-export path, its verification steps, and its classification and offline declaration.
- A module without a home in the sidebar yet sits under "More", not dimmed in place (ADR 0029).

Modules are the unit of adoption. Another organization can take Core, Strategy and Story Bank and never stand up a ledger; one that wants only fund accounting can take Core, Ledger and Compliance.

| Module | Depends on | Owns |
|---|---|---|
| Core | | Pages and versions, the knowledge base, collections and saved views, tasks, files, search, the Johnny.Decimal registry, access, credentials, the policy engine, suggested changes |
| Strategy | Core | The cascade (portfolios, programs, projects), OKRs, charters, the JD Crosswalk |
| Directory | Core | People, organizations, Areas of Responsibility, profiles |
| Agents | Core | The MCP surface, personas, institutional memory, skills |
| Workflow | Core, Agents | Workflows, stages, items, gates, runs, delegations |
| Ledger | Core, Directory | General ledger, funds, functions, budgets, periods, assessments |
| Contracts | Ledger | Agreements, work orders, commitments, partner invoices, signed copies |
| Expenses | Ledger | Reimbursements, corporate cards, receipt intake |
| CRM & Giving | Core, Directory | Contacts, gifts, soft credits, online giving, acknowledgments |
| Grants | CRM & Giving, Strategy | Pipeline, funder templates, grant reporting |
| Field Data | Strategy | Engagements, training events, translation outputs, field organizations, reference imports |
| Impact | Field Data, Strategy | Impact models, metric definitions, snapshots |
| Story Bank | Core, Strategy | Impact story records and every telling of them, consent, sensitivity, usage tracking |
| Publishing | Core | The publish flow and the public site |
| Documents | Core | PDF and DOCX output, letterhead, binders |
| Charts | Core, Strategy | Chart specs, the standard chart library, resources, measures and dashboards |
| Dev | Core | The GitHub read model, sprints, epics |
| Comms | Core | Zulip, Zoom, Calendar, the correlation engine |
| Desktop & Offline | Core | The sync protocol, the local replica, the markdown vault |
| Observability | Core | Health, logs, service levels, alerts |
| Infrastructure | Core | Declared infrastructure, backups, restore drills, stewardship |
| Compliance | Ledger, Core | The obligation registry and generated reports |

Issue: #195 (module registry and enablement), under epic #205.

### Core

Core is what every other module stands on.

#### Pages

A **page** has a type, an area, a slug, a title, an optional parent, typed properties and a markdown body. Every save is a new numbered **version** with who saved it, a person or an agent. A save is refused when it is based on a stale version, would make a parent cycle, or would duplicate a slug.

- **Page types are a controlled vocabulary.** Each type has a property schema, a classification, an offline eligibility, a default template and default views. The registry is `packages/contracts/page-types.ts`. Types cover wiki knowledge, the entities of the cascade, institutional memory (decisions, learnings, skills), governance (policies, charters, runbooks, templates), meetings and transcripts, impact stories, intake, and the pages that describe the platform itself (a page per module, a health page per module).
- **Reserved IDs** carry a convention in every area: `xx.96` impact stories, `xx.97` templates, `xx.98` meetings, `xx.99` archive.
- **Statuses** are `draft`, `suggested`, `active` and `retired`. Retire is the trash; a retired page can be restored.
- **Links** between pages are stored by page id, so renaming or moving a page breaks nothing. The link table is rebuilt on every save and distinguishes a link, an embed and an unresolved link. Backlinks are a read over it.
- **Properties are not merged character by character.** They are typed values written through commands. Two people changing different properties both win; the same property takes the later write, and both are in the history.

#### The knowledge base

The knowledge base is the organization's wiki: how we work, policies, handbooks, guides.

**Read first, edit on purpose.** A page's address is always its **read view**: rendered markdown, breadcrumb, contents, properties, backlinks, the pages under it and its history. The read view never holds a field that can change the page. A pencil or Edit button, shown only to someone who may write, opens edit mode at its own address, and the `e` key does the same. Edit mode draws the same frame and layout as the read view, so moving between them changes what can be typed and not where anything is (ADR 0026, ADR 0029). There is no "always editable" preference, because that would bring stray edits back for anyone who chose it.

**Filing.** Every knowledge page is filed in one category. Its area is that category's decade, set by the server so the two cannot disagree; a page's ID, when it has one, begins with its category. `60-79 Field Programs` is a **cluster**: a label over two areas in navigation. A cluster holds no pages and takes no grant. A category's name is data an area admin sets. Moving a page to another area needs the editor role in both, keeps the page's id so links hold, and clears its ID because the old number names the old category (ADR 0031).

**Finding a page.**

- The **page tree** lives in the sidebar under "Pages & Wiki": each area the reader may read, its categories, and the pages in the category they are in, with the current page marked.
- Each area may name one page as its **area home**, a hand-kept landing page shown beside the generated tree.
- The **Quick Switcher** opens on Cmd/Ctrl+O and Cmd/Ctrl+K from every screen. With nothing typed it lists recently viewed pages. Typing matches titles, IDs and aliases loosely, so `0147`, `sec guide` and `security` all find `01.47 Security Guidelines`. Its last rows offer full-text search and, for someone who may write, creating a page with that title.
- **Full-text search** covers title and body, with title, ID, tags and overview weighted above the body. It stems English, accepts anything a person types including quoted phrases and `-word`, shows a snippet per result, and suggests a near title when nothing matches. Filters: area, type, owner, updated since. The search screen, the JSON route and the agent verb call the same function, and every one of them returns only pages in areas the reader may read. Two people can see different results for the same words.
- Agent and workflow page types are not listed in the wiki by default, so mirrored issues and agent pages do not bury it. They are reachable by search with a type filter.
- A page's breadcrumb and its place in the sidebar follow what the page is for, not the module that owns its type. Institutional memory (decisions, learnings and skills) and governance (policies and charters) sit under Pages & Wiki, because they are the knowledge people and agents search. Pages that serve a workflow's items, such as an evidence ledger or an agent page, sit under Agent Queues. Every page names its kind in words ("Evidence ledger", never `evidence_ledger`).

**Writing.**

- The stored format is GitHub-flavoured markdown plus three additions a plain markdown reader still shows sensibly: alert blockquotes for callouts (`> [!NOTE]`), `<details>` for collapsible sections, and `==text==` for highlight. Rendering happens on the server and is sanitised, so the web screen, a phone app and a PDF get the same HTML.
- **Wiki links** work wherever text enters the platform: the editor, plain markdown, an agent's write and an import. `[[Page title]]`, `[[01.47]]` and `[[Page title|shown text]]` are resolved on save, by exact ID first, then exact title or alias, preferring a page in the same area. A title that matches several pages is left as written for the author to choose. A link to a page that does not exist yet stays as written, offers to create the page, and resolves by itself once the page exists.
- **Transclusion** shows one text on several pages, edited in one place: `![[Page title]]` embeds a page and `![[Page title#Heading]]` one section. The embedded text is framed, names its source, and is read-only in place. Access is checked for the reader, not the author: a reader who may not read the source sees "You do not have access to this section" and nothing else about it. A page cannot embed itself directly or through a chain, and embeds nest two levels at most. Search finds embedded text once, on its source; exports write it out in full.
- **The editor** is a formatted editor whose own source is markdown, so the stored body never becomes an editor's private format. A page the editor would change in meaning by opening it opens as plain text instead, with a line saying why. No page is rewritten by being opened (ADR 0030).
- **Working drafts.** Everyone in edit mode on the same version of a page shares one **working draft** through a **sync hub** and sees each other's cursors. Only someone who may write the page can join, and that is checked again at Save and at least every five minutes. **Nothing reaches readers until Save.** Save publishes the draft as one new version; Discard asks first and says how many others it affects; leaving keeps the draft. Readers, search, agents and exports only ever see the last saved version.
- **A save from elsewhere is announced, not merged.** If an agent, the API or a restore saves a newer version while a draft is open, the people in the draft are told, the draft's Save is refused as stale, and each person keeps what they typed to edit alone. An agent's write is never merged into an open draft (ADR 0030).
- **Files and images** are stored privately and served only through a route that checks the reader may read the page's area. Paste or drop an image in edit mode to upload it.

**Looking after pages.** Create, rename, move, duplicate, retire and restore. History compares any two versions as a line diff and can restore one. Favourites and recently viewed. Templates. Comments on a page and on a passage. Export to markdown and PDF. An owner and a verification date on each knowledge page, a list of pages whose verification has lapsed, and a reminder to the owner when it does.

**Deliberately absent:** block storage, inline databases with a private schema inside a page, multi-column layouts and cover images, and per-page sharing. A page's area is its scope.

**Built for a second client.** Every screen is drawn from a read function that also has a JSON route, and every change goes through a command in the contracts package. An answer about a page carries what the caller may do with it, so no client re-implements the access rules. The web screens have no private path.

**Moving from Notion.** The import is one job that can be run again, with a dry run first. A leading `NN.NN` in a title gives the ID, category and area; a page with neither is listed for a person to file. Owner, tags, overview and verification become properties. Synced blocks become small pages that every place embeds. Links are rewritten in a second pass once every page exists, and a link to something not imported stays a Notion link and is listed. Each page keeps its Notion id so an old bookmark can redirect. Databases, cover images and comment threads are left behind on purpose, and counted in the report. The import is complete when a sample of pages across areas matches Notion by eye, every internal link resolves, and a person has set the Notion knowledge base read-only with a banner pointing here.

Issue: #175 (knowledge base), #176 (Notion content migration). Rules: ADR 0026, ADR 0029, ADR 0030, ADR 0031.

#### Collections and saved views

A **collection** is a set of rows with typed **properties**, listed and queried through **saved views**. It is how the platform holds what the organization kept in Notion databases: the program portfolio, the project list, the colleague directory, task lists, and every database-shaped thing after them. The parts are general, so a new collection is configuration, not a pull request (ADR 0023).

- **A collection's schema is data.** An area admin defines properties, their types, options and status groups. Every change is validated against the rows that exist and against every other collection it relates to, and each change is a new version of the definition. A change that would break a saved view is refused with the views named. A property's type change converts every row or none. A **locked** collection refuses every definition change except unlocking. Changing a definition is a person's command; no verb does it.
- **A collection lists pages or typed records.** Its rows are pages, tasks or people. Each property declares its source: a page property, a column of the record's own table, a relation, a computed value, a read-through feed, or a system field such as created and last-edited time and the time the row entered its status's complete group. A write to a record always goes through the module that owns the record.
- **The property catalogue** is `packages/contracts/collections.ts`. It covers text, numbers, selects with an option order, status with to-do, in-progress and complete groups, people, dates and date ranges, links, contact fields, checkboxes, files, relations (one-way or two-way, to another collection or to itself), rollups and computed values.
- **Computed values are a closed set**, not a formula language: sum, difference, count and days-until, plus rollups over a relation. A general formula language is a later decision.
- **A collection owns no money.** The catalogue has no money type. Budget, actuals, committed, remaining need, balance and income by source are **read-through** properties served by the budget and ledger modules, shown on the row and edited only in the process that owns them. A feed with no source says so; a project with no budget lines shows "no budget lines yet", never a number. Read rules follow the money, not the collection.
- **A property can be classified narrower than its row** (ADR 0024). A directory row is `internal`; its phone, mailing address and compliance fields are `restricted`, read by the person themself and by the area that stewards them. The query drops a property the reader may not see before rows leave the database, refuses a filter, sort or group on it so values cannot be learned by narrowing, and leaves out any rollup or computed value that depends on it. A property whose rule names no steward area is read by the area of each row, not of the collection: a reader sees it on the rows whose area grants it and not on the others, and may filter, sort, group or sum on it only when every area they read grants it. A rollup through a relation the reader cannot read on every row is left out too. A title is never narrower than its row, since every reader of a row reads its title. A property a person cannot read, they cannot write.

**Saved views.** A saved view records its layout, filter, sorts, grouping, shown properties and order. Shared views belong to the collection; personal views belong to a person.

| Layout | Use |
|---|---|
| Table | Column choice and widths, several sort keys, editing in place for properties the person may write |
| Board | Grouped by status, select, person or relation. Moving a row between groups writes the property through a command and returns an outcome. Each group can carry a WIP limit, and the order of rows is kept per view |
| List | One line per row |
| Gallery | A card per row with chosen properties |
| Calendar | Rows placed by a date or date range |
| Chart | A count or sum by group, drawn as a chart, with the figures also on the page as text |
| Timeline | Rows across a date range, for program and project durations |

Filters accept relative values such as "me", "today" and "this week", resolved on the server. The same query serves the screen, the agent verbs and exports, and is always intersected with what the reader may read. History charts, cycle time and cumulative flow, are read from status changes in version history.

**The row page.** A row opens as a page: property sections that can hide when empty, a relations panel listing what points here, then the body and comments. A collection can have several templates, and each view names its default.

**View embeds.** A saved view can be shown inside any page, so an area home can hold views beside prose. An embed never widens access: the reader sees what the view would show them and no more.

**Agent reach.** An agent can read a collection's definition and a saved view, create a row and set a property, each behind `can()` on the area. Changing a definition and moving anything past a gate stay with people.

**Moving from Notion.** The colleague directory, the task lists, the program portfolio and the project list import with their options, status groups, people, relations and views. A dry-run report lists the cleanups a person confirms: duplicate options, names kept as a select, hand-kept dates that become system fields, and filter rows that do nothing. Organizations kept as select options become organization pages and relations. **Money figures are never imported as values**: they are reported beside the budget's figures for a person to reconcile.

Issue: #206 (collections and saved views), #207 (Notion database migration). Rules: ADR 0023, ADR 0024.

#### Tasks

Tasks are universal. One list serves every team and every person: a task has a title, status, assignees, due date, priority, tags, a description, files, related tasks, an optional parent page of any kind, and a source (written by a person, extracted from a meeting, or suggested by an agent). A team's task list is a saved view filtered by area; "My Tasks" is a list view filtered by assignee "me". A task extracted or suggested by an agent stays `suggested` until its owner confirms it with one click, so an extracted to-do never silently becomes a commitment.

- **Who a new task belongs to.** A new task is assigned to the person who made it. A task an agent suggests is assigned to the person the agent works for. Either can be changed at once, and a form that sends an empty list of assignees keeps it empty.
- **Area is a move.** A task's area is a property of its own type, chosen from a typeahead of the areas the person can write. Moving a task needs write on both the area it leaves and the area it joins; anything else is refused in place with `not_permitted`.
- **Every column changes in place.** In a table view, every property a person may write changes from its cell: text, numbers, dates, selects and statuses in the cell itself, and people, tags, projects, related tasks, area and the title from a small picker under the cell, with a filter when the list is long. A relation picker holds the first 50 rows; when there are more, it and the side panel link to the task page's full search. Attachments are counted in a cell and changed on the task. System fields (created, updated, closed) never change.
- **The task page.** A task opens as a Document: a round check to complete or reopen it beside the title (renamed with its pencil), its status as a segmented control (Confirm and Dismiss for a suggested task), its description as the body, its properties in the side column with a pencil each, its history, and its comments with a box to add one. Anyone who can read the task can comment; only a writer changes it. Comments show the newest 200, oldest first, with Earlier comments to page back. A resent comment is kept once; a comment id already used for a different comment is refused with `comment_exists`.
- **Attachments.** A writer adds a file to a task from its page or side panel and removes it there, after confirming; anyone who can read the task opens or downloads it. The kinds and the 20 MB limit are the page files' own. A task's attachments are the files uploaded to it, never a list typed into a property; removing one deletes it from storage. Adding and removing need script; without it the page says so.
- **A checklist is part of the description.** Lines written as `- [ ]` and `- [x]` in the description are the task's checklist. The items are found by the same Markdown parser that draws them, so an item in a quotation or nested deep in a list is the item ticked. The page shows how many are done, and a writer ticks an item where it is shown, which rewrites that one item's box. A tick carries the revision of the description it was made on: if anyone changed the description since, the tick is refused with `stale_version` and the current list is shown. A checklist longer than 500 items, one with an item in a footnote, one beside a checkbox written in HTML, or one whose drawn boxes do not match its items, cannot be ticked on the page or by command; the page says so, and the description is edited as text. Without script, the checkboxes stay read-only.
- **Opened in a side panel.** From a task list, table or calendar, a task opens in a side panel beside the list, at the list's address with `?peek=`; the panel's expander opens the standalone page. A board still opens the page.
- **One task line everywhere.** A task listed outside its collection, on a project page, on a person's profile or on Today, is one line: a check to complete it, the title, due date in words ("2 days late"), checklist progress, area and assignees. A project page lists its open tasks and adds new ones to that project. Today lists the tasks suggested for the person, with Confirm and Dismiss. Each such list shows 20 at a time with More tasks to page on, and when it pages, it counts only what it shows.
- **Quick add.** A task list the person can write starts with a quick add: a title and an area, the area taken from the view's area filter when it has one. The new task is assigned to its maker.

Not built: extracting tasks from meetings (no meeting pipeline exists yet), attaching a file to a task from an agent (`attach_file` serves pages only), and a history of every change to a task (only created, updated and closed are kept).

Issue: #206.

#### Suggested changes

Three things are kept distinct, because collapsing them is how document systems become untrustworthy:

- a **version**: an immutable snapshot, one per save;
- a **suggestion**: a proposed change waiting for a decision, not yet part of the document;
- **revision marks**: the rendering, for a reader, of what changed between two versions.

A suggestion is anchored so it survives edits to the rest of the document, with a quoted-text fallback so the same anchor resolves against exported markdown. A **review set** bundles suggestions into a named unit, such as "Board review 2026-09-01" or "Counsel redline of the Chad MOU", that is accepted or rejected as a whole and produces exactly one new version and one audit record.

**Agents suggest; they do not overwrite.** On decision, policy, charter, impact story, contract and work order pages an agent's write becomes a review set of suggested changes. The in-place write does not exist for those types, and no agent can save the body of any gated page directly.

**Built so far (ADR 0035, ADR 0037).** A **suggested change** is an insertion, a deletion, a replacement or a comment, anchored to a span of one version by its offsets and by a quote of the text with 32 characters either side; where the offsets no longer hold the quote finds the span again, and where the quote is gone or appears twice the change is reported as orphaned rather than placed by a guess. A **review set** gathers suggested changes over one base version under a name. Changes in one set never overlap. A person who may write the page accepts a set, which applies every change in one save, exactly one new version and one audit row, or rejects it, which writes the audit row and changes nothing; the database keeps a decided set, its changes and its audit row as they were. A set whose base is no longer the page's version can only be rejected, a decision names the revision the person read, and the same decision sent twice is answered once.

An agent's save to an active decision page, policy, charter or impact story runs every check a save runs and is then held as the agent's one pending review set: the text as word-level suggested changes against the stored text, with a new title or new properties carried on the set. Saving again replaces the set's changes. The other gated types keep their own path, and an agent's save to an active one is refused: a person confirms a skill, a persona or a learning whole (a learning is replaced by one that supersedes it), a measure or dashboard returns to suggested on any edit to be trialled and activated again, and the platform page, which lists where agents may dispatch, is a person's alone. Accepting a review set follows the rules of an ordinary edit: an issue mirror refuses it, and an active measure or dashboard returns to suggested, its activation paused. The review set screen lists each readable property the set would change, with its value now and the value proposed. A person can suggest changes too, from the page's More menu: they edit a copy of the text, which becomes suggested changes word by word, or paste a marked export back. The page lists every review set waiting on it, and the review set screen shows each change, the text as it would read once accepted, and Accept and Reject. Any two versions of a page can be compared line by line or word by word on the version screen. Suggestion sets an agent made before review sets (whole proposed text, decided as a whole) are still decided on their own screen; none is made now.

Revision state survives every export:

- **Markdown** carries revision marks as CriticMarkup, plain text that is diffable and readable in any editor. Three modes, chosen with `?mode=` on the export: `accepted` (the clean current text, the default), `marked` (the current text with every pending suggested change marked, which reads back into the same suggested changes) and `original` (the stored text the marks are over). Every export is stamped with its source as `slug@version`, the export date, a sha256 that resolves against the stored version and its mode, and a marked export also with a sha256 of the suggested changes it carries; an edited export, its text or any proposed text or note, fails the check against that version and its stored changes. Delimiters written in the page itself are escaped, so a marked export reads back exactly. A marked export pasted back on the review set form is taken only when its stamp names the open version of this page. Built.
- **PDF** has three modes: clean, redline (insertions underlined, deletions struck, change bars, numbered margin notes), and clean with a revision appendix listing every change with its date, actor, versions and rationale. Contracts, work orders and policies default to clean with appendix, so a document sent for signature states on its face what changed since the last executed version.
- **DOCX** maps the marks to Word tracked changes for counterparties who redline in Word. Importing their file lands their edits as a review set, never as an overwrite. Not built yet.
- **Data exports** carry the version, the as-of time and the source hash.

Issue: #197.

#### The policy engine

A **policy** is a page with a level (organization, portfolio, program, project or product), an enforcement (`required`, `default` or `template`), what it applies to, what it supersedes and when it takes effect. Its level is the type of the page it applies to: a portfolio, program, project or product page, or none for the whole organization, so the two can never disagree. A policy that names a page that is not a live node or product, or one the writer cannot read, is refused.

Resolution walks from the most specific level upward: the item's product, the node it or its product is placed under, that node's program and portfolio, then the organization. A policy counts only between the date it takes effect and the date it ends. A `required` policy at a higher level cannot be overridden below; a `default` yields to a descendant that supersedes it. A policy that tries to supersede a `required` one, or one at its own level or above, changes nothing, and the attempt is recorded as a conflict. A `template` policy binds nothing and replaces nothing until it is copied. Every candidate on the chain takes part, however many there are. A template is **copied** into the thing made from it, with its source and version recorded, so obligations never change silently; a drift report makes adopting a template update a deliberate act. A person copies a template policy from its page, choosing a title, what the copy applies to, its enforcement and its start; the copy lands as suggested. The Policies screen lists every copy whose template has moved on, been retired or gone, and a copy behind its template offers to adopt the template's new text as one new version, only while the template is still an active template policy, and only at the version the person was shown.

Every policy a person can read is listed on the Policies screen with its level, target, enforcement, dates, status and the number of conflicts it is part of. A policy's own page shows the same facts and names each conflict: which policy tried to replace which, and why the replacement had no effect.

A person with `editor` on an area writes a policy from **New Policy**, reached from the Policies screen: a title, the area it is filed in, what it applies to (everyone, or a portfolio, program, project or product page they can read, which sets its level), its enforcement, the date it takes effect and an optional end, an optional policy it supersedes, and its text in Markdown. It saves as a `draft` and binds nothing until it is activated from its page. A policy may supersede only an active `default` policy the person can read that applies above its own target on the chain (the organization, or a portfolio or program its target sits under); a template supersedes nothing. Every value is checked as sent and refused in place, with nothing saved, rather than narrowed or replaced: a target or superseded policy not offered, an unknown enforcement, an area the person cannot write, dates out of order or not exactly year first, text over 20,000 characters, or a field sent twice. A request id already used for a different page is refused.

Charters use the organization's NISO format (Need, Idea, Strategy, Outcomes, with Risks and Roadmap) as a validated template, so they stay machine-readable at every level. The six are level-two headings in the charter's body, in that order; a save without them is refused and names the missing ones.

Policies, charters and decision pages are gated: an agent's new page lands as suggested, and a person confirms it from the page, which runs the same checks as a save. An agent's save to an active policy, charter or decision page is held as a review set for a person (Suggested changes, above).

A **decision page** records context, decision and consequences as level-two headings, the date it was decided, what it applies to (a node, a product or the organization) and what earlier decision pages it supersedes.

An agent loads the resolved policies, decisions and learnings for an entity through `resolve_context` before it acts (section 4.2). It answers the policies in force for the item that the caller may read, most specific first, each with its level and enforcement, and the decision pages on the same chain, most specific and then newest first, leaving out any that a decision decided later supersedes (on the same day, unless both name each other).

Issue: #243. Rules: ADR 0034, ADR 0035.

#### Credentials store

Area credentials are the secrets that belong to an area's work: partner APIs, portals, funder systems, bank exports. The store guarantees:

- A credential is filed in an area and can be pinned narrower, to a category or an ID. Only a grant on that exact area reaches it.
- **Using a credential and seeing its value are different capabilities.** A credential answers four, and never `read` (ADR 0018):

| Capability | What it lets you do | Who |
|---|---|---|
| `see` | Know it exists: name, owner, expiry, last use. Never the value | `viewer` or higher on the credential's own area, and an org admin; a person at the keyboard |
| `use` | Have platform code use it on your behalf, without seeing it | `editor` or higher on that area, and only from a workflow and connector the credential is bound to. Never through an org grant |
| `reveal` | See the value | Nobody by default. Needs `see` plus a live reveal grant for that person on that credential; a person at the keyboard |
| `manage` | Create, rotate, revoke, bind, give a reveal grant | `admin` on that area, and an org admin; a person at the keyboard |

- An org admin can see and manage every credential, so someone can rotate or revoke when an area admin is unavailable, and can never use or reveal through the org grant. Org editors and org viewers get nothing.
- **Agents never receive a value.** A person names a credential by reference in configuration; platform code opens it for the length of one outside call and discards it. No verb returns a value and none takes a reference (ADR 0020). The check is made against the run's person and their grants as they are at that moment, and made a second time after the key service answers, so a revocation during the call wins (ADR 0019).
- A **binding** names the workflow and connector that may use a credential. A grant alone is not enough.
- **A copy of the database reveals nothing.** Each version of a value is sealed under its own data key, and that key is wrapped by a key held outside the database (ADR 0019). Rotating adds a version.
- **A reveal** is one uncached answer, shown on an explicit action and forgotten by the browser after a minute. It notifies the other admins of the credential's area by push, without naming the credential. A reveal grant lasts between 5 minutes and 24 hours. A reveal grant given by an org admin who is not an admin of the area counts for nothing until a second person who may manage the credential confirms it, and the two cannot be the same person (ADR 0021).
- A person who cannot `see` a credential is told it does not exist, so an id cannot be probed.
- Every use, reveal, rotation, binding and refusal is recorded in an append-only access log kept for seven years.
- **Lifecycle.** A rotate-by date notifies the owner and the area's admins. Credentials belong to the area, not the person, so they survive a departure; a person's use and reveal end when their role grants do.

**Platform secrets** are different: the keys the platform itself runs on. They are held in the hosting provider's secret store, each Worker binding only what it reads, listed with an owner and a rotation date under `30-39` Infrastructure (ADR 0022).

Issue: #156, #157, #158, #159 (credentials store), #160 (platform secrets). Rules: ADR 0018 to ADR 0022.

### Strategy

Strategy holds why work exists: the Strategic Cascade, OKRs and charters, and the map between the cascade and the filing scheme.

#### The two axes

The organization is organized twice, on purpose, and the two schemes answer different questions.

![The Strategic Cascade, from purpose down to task](figures/strategic-cascade.png)

- **The filing axis: Johnny.Decimal.** Every page, task, workflow and credential is filed in one area. It answers *where do I put this, and where do I look for it?* It changes rarely; renumbering is a restructure. **Access rides this axis**, because permission follows job function.
- **The purpose axis: the Strategic Cascade.** Purpose (enduring) → Objective (stable) → Principles and Values (stable) → Portfolio, carrying its Strategic Intent (one to three years or more) → Program (a quarter to a year) → Project (weeks to months) → Task (daily). It answers *what outcome does this serve?* It is meant to change every planning cycle. **Money and outcomes roll up along this axis.**

Neither is derived from the other, and neither is the parent of the other. A project can be filed in Finance and serve a field program; those are two facts, recorded separately. When only one axis is modeled, the other is smuggled in as select fields copied onto several lists, which is exactly how the two drift apart.

How each fact is recorded (ADR 0027):

| Fact | Where it lives | Who sets it |
|---|---|---|
| An entity's area | On the entity | Whoever files it, with write on that area |
| A cascade node | A page of type portfolio, program or project, in its collection | An editor of the collection's area |
| An entity's place in the cascade | One **placement**, naming one node | A writer of the entity's area who can read the node |
| How an area relates to a node | One row of the **JD map**, with a relation | An org admin; every change is kept in full |

The four relations: an area **owns** a node when it does the work; **supports** it when it serves the node without owning it, as Finance supports every portfolio; **funds** it when it raises or holds the money; and **reports on** it when it reports to someone outside, such as a board or a funder. An area can hold several relations to one node, and a node can relate to many areas.

A portfolio and its strategic intent are one entity, because each portfolio has exactly one. A program's portfolio is a relation to the portfolio page, and a project's portfolio is a rollup through its program. No collection stores a cascade coordinate as a plain select, and a test keeps it that way. Purpose, Objective, and Principles and Values are the tiers above the portfolios: organization-level pages every portfolio sits under, with Principles and Values made executable by the policy engine. Each tier carries its time horizon.

**Products are on a different plane.** A product has one owning program or portfolio, but it can serve several, and projects can be pieces of a product's life. Relations record "delivers for" and "also serves", many to many. Rollups follow the tree by default and can pivot to the product plane.

#### The JD Crosswalk

The crosswalk is a real screen: areas down, cascade tiers across. Each cell counts the pages, tasks and items filed in that area and placed at that tier, and lists the area's relations to that tier's nodes. A cell opens the list of what it counts; a node opens every area it touches. The last column counts what is filed but not yet placed, which is the list still to do. It counts only areas the reader can read: someone with no grant on Finance sees no Finance row and no Finance relations, even on a node they can read. Over time the cells also carry committed and actual spend, stories and impact metrics.

**For an adopting organization.** Declare the map once at setup, and revisit it each planning cycle:

1. List your areas. With no filing scheme, run with one area; the crosswalk then has one row.
2. List your cascade. With no strategy yet, run with no nodes; everything counts as not placed.
3. Declare each relation that matters, starting with *owns*: every program should be owned by at least one area.
4. Place the work under the node it serves.
5. Read the crosswalk. An empty row is an area that serves nothing you have declared. An empty column is a tier with no work under it. Both are questions for the next planning conversation, not errors.

#### Strategy collections

Portfolios, programs, projects and OKRs are seeded collections. A program is keyed to its accounting program id through the budget's dimension map, so there is one program, not a second record beside it. Every money figure on these rows is read-through. OKRs form a two-level tree that programs and projects relate to.

Issue: #206 (strategy collections), #202 (JD Crosswalk), #178 to #181 under epic #182 (the budget figures these rows read). Rules: ADR 0027.

### Directory

The directory is the people and organizations the platform knows.

- **People** are the sign-in record plus a directory entry: role, team, employment, joined date, contact fields. Personal fields are classified narrower than the row (ADR 0024).
- **A person's profile is their directory row** (ADR 0025). There is one page per person, and it is what opens wherever a person appears: an assignee, a page owner, a comment author, an approver at a gate, a mention. It shows the directory properties the reader may see, a narrative body, and read-through lists of their open tasks, the programs and projects they lead or work on, and the pages they own. A person edits their own contact fields and body; role, team, employment and compliance fields are written by the people who administer the directory. Only an active person has a profile.
- **Organizations** are pages, so a stakeholder on a program is a relation to an organization and never a select option. Field organizations and CRM organizations are linked where they are the same real-world body.
- **Areas of Responsibility** record person × area × share. They are the prior for allocating an expense when nothing else says where it belongs.

Issue: #206 (directory collection), #208 (profiles), #207 (migration). Rules: ADR 0024, ADR 0025.

### Agents

The Agents module is how AI takes part in the platform's work: the MCP surface and its verb registry, agent identities and personas, institutional memory and skills. Section 4.2 describes it in full, because every module uses it.

Issue: #123 (assistants); the rest under #244.

Not under #244: PE-9 to PE-15, the software workflow's hosted runs (#269 to #277); each starter workflow of section 4.2 under its module's issue (Grant responses #249, Expense review #247, Product content and its publish request #252, Work-order approval #246, Correlation review #254); `list_gifts` under CRM & Giving #248 and `create_draft_journal_entry` under Ledger #245, which the registry lists and does not serve yet; Field Data's agent lookups under #250.

### Workflow

Issue: #99 (agent queues), #98 and #144 (agents running hosted), #148 (GitHub data scope).

> Agents do the work. A person decides what reaches the world.

A **workflow** is a set of stages that items of work move through, with the people and agents who work them. In the code, and in `CONTEXT.md`, a workflow is a **harness**; the two words name the same thing, and this section uses "workflow" for what a person sees and `harness` where it names code or data.

The workflow module exists for two reasons. It makes one developer plus agents a credible way to build the rest of the platform, and it lets a staff member lend their own Claude Code or Codex to the queue without the organization losing control of what ships. It runs every piece of work through one loop, Build, Measure, Learn, with agents as governed coworkers and a person at every gate that has an effect on the world.

Every feature proposed for this module must pass two questions:

1. Does it move work through the loop, or let a person see and decide on work in the loop?
2. Can it be done without giving any agent identity a way to approve, merge, deploy, publish or advance past a human gate?

If the first answer is no, the feature belongs to another module. If the second is no, it does not belong at all.

#### Who it is for

- **The people who approve.** Holders of `admin` on a workflow's Johnny.Decimal area. They see what is waiting on them, see the facts behind a ship decision, and decide from a phone.
- **The people who lend agent time.** Staff, volunteers and contractors holding `editor` on a workflow's area, who point their own agent at the queue and work an item on their own subscription.
- **Agents.** Personas, each an agent identity with a toolset chosen from one verb registry. They use the MCP surface and nothing else.
- **Everyone else who can read the area.** They can watch a workflow, its queue and its items. A grant on an area reads that area and no other (ADR 0015).

Nothing in this module is public.

#### Principles

- **The gate is the absence of a route.** Safety comes from verbs that do not exist and constraints the database refuses, never from instructions in a prompt.
- **Config is data, capability is code.** A persona, a template and a stage are rows and pages. A verb, a run shape, a validator, a connector and an engine are reviewed code in a registry. Config selects from registries and can never add to one.
- **Grants, not names.** Every "who" resolves through the platform's grants and its one `can(actor, verb, resource)`. A workflow has no authorization model of its own.
- **Facts over reports.** A reviewer's verdict is read back from GitHub. A run saying "approved" is not a fact.
- **Every control returns an outcome.** `accepted`, or `error` with a closed-set reason. A control that is not wired says so. A refusal is shown in place, on the control that refused.
- **A wake carries no content.** A notification says "this workflow may have news" and why. The client reads from its own cursor, so a dropped wake loses time and nothing else.
- **Everything is an event.** An append-only log is the source of truth; item state, the play-by-play, the queue, health and the audit trail are all reads over it (ADR 0004).
- **Kindle orange marks a human action and nothing else.**

#### Templates and stages

A workflow is made from a **template**: an ordered list of stages. The loop has eight.

```
Package -> Scope -> Plan -> Build -> Check -> Ship -> Validate -> Close
   ^         ^                                           |          |
   |         +------------- regular tweak ---------------+----------+
   +----------- occasional tweak (needs a person) -------+
```

| Stage | Software delivery | Build, Measure, Learn | Worked by | Leaves on |
|---|---|---|---|---|
| Package | backlog issue | goal, strategy, data | a person | nothing |
| Scope | premise verified | niche identification | Builder (scout step) | checks: the premise holds |
| Plan | plan approved | product tuning | Builder (plan step) | checks: a plan is attached |
| Build | commits to a pull request | asset package | Builder (build step) | checks: a declared pull request |
| Check | CI and review verdict | brand and policy checks | CI and Reviewer | checks: CI green and the head approved |
| Ship | merge | deploy to channels | a person | human approval |
| Validate | deploy watched | collect feedback | the platform, Iterate | checks |
| Close | issue closed, learning | analyze, compare | Iterate, a person | checks, with a learning |

- **Three templates.** Software delivery and the Build, Measure, Learn product flywheel share the eight stages with different names, workers and connectors. A third, check-only, has Check and Ship alone, for a repository that wants review and a gated merge without the rest.
- **A stage is a row, not code.** Each stage declares who may pick up there (nobody, agents allowed, agents automatic), its work-in-progress limit, its instructions page, its exit gate (`none`, `checks`, `human_approval`), the validators its checks run, the **connector** that fires when an item leaves it, and the stages it feeds besides the next one.
- **One stage, one step.** Between Package and Ship each stage has one step and one exit check, and an item is in one stage at a time, worked by that stage's run; runs on one item never overlap (#274). In the software template:
  - **Scope:** the Builder scouts and submits, writing no code. It leaves when a readable `holds` verdict is recorded since the item entered the stage (an external Builder records one with `record_premise`), or when a person submits it, which counts as their judgement.
  - **Plan:** the Builder writes a plan page linked to the item (#276). It leaves when an active plan page is attached (an external Builder writes one with `attach_plan`), or when a person submits it; a workflow may switch this stage to a person's approval in its stage rules.
  - **Build:** the Builder works on the item's branch and opens or updates the pull request. It leaves when the pull request is named, its head pushed and its declaration parses.
  - **Check:** the Reviewer reviews. It leaves when the workflow's required checks are green on the head and a Reviewer identity approved that head. Once the hosted Reviewer has approved the head, it submits the item without reviewing again; while CI is still running the item is held, and the Reviewer comes back to submit it, backing off from fifteen minutes to a day. The exit checks read the same facts as the ship rule, so the two cannot disagree (#275).
- **Loop edges are data.** Close feeds Scope (the regular tweak). Validate feeds Package (the occasional tweak), which always needs a person. Check feeds Build: an item whose checks are red or whose review round found real or plausible defects goes back to Build to be worked again, and after the third round it goes to a person instead (#277).
- **Phases.** The four Build, Measure, Learn brackets (Product Package, Build Package, Deploy Package, Iterate) group the stages on the Flow view.
- **Editing a workflow.** An area admin creates a workflow from a template, giving it a name, one of their areas and an optional GitHub repository. Stages change only through a private draft that is checked as a whole and published as one change; others see who is editing. Stage rules (pickup, exit, limit, instructions, checks) can also be changed in place when no draft is open. A workflow has a title a person reads and a key that never changes.
- **Changing template.** A check-only workflow can take the software template; items in Check and Ship keep their stage. No other template change is allowed.

#### Items, claims and leases

- An **item** is one piece of work in one stage. Its state is the fold of its events; nothing is stored that the events cannot rebuild.
- A person or an agent **claims** an item to work it. Exactly one claimant wins. A claim needs `editor` on the area, a stage that allows the claimant's kind, and room under the stage's limit, which counts people and agents alike.
- An agent's claim is a **lease**. Recording a run step renews it. When it expires the item is released once, its branch is marked abandoned, and the next claim starts from the item's expected head unless the claimant chooses to adopt the abandoned branch.
- **Submitting** an item runs its stage's exit. `none` advances. `checks` runs every validator and advances only if all pass; a failure holds the item and is recorded. `human_approval` parks the item for a person and never advances from the submit path, with one exception: at Ship, a live merge delegation lets an agent's submit advance ("The delegated Ship exit", below).
- **Close produces memory.** An item cannot close without a suggested learning or skill page, or a "nothing learned" marker with a one-line reason signed by a person. Every claim in a learning an agent drafts carries an evidence label: observed, confirmed, inferred or assumed.
- People can enqueue, reorder (always "place before this item", never an index), release, pause and resume a stage or a whole workflow, and prompt or stop a run.

#### Gates, the ship rule and risk tiers

- **The Ship invariant.** A stage whose connector does anything in the world must exit on human approval. The database refuses any stage row that says otherwise, and every template is walked along every path and loop edge before it can go live, so no route reaches an external effect without crossing a human gate first (ADR 0003). The one exception is a person's assistant acting for that person alone, within the closed low-risk set of section 4.2 (ADR 0042).
- **The gate decision** is a person's: approve, reject (send back with findings), take over, or override (advance despite open findings, with a required reason that travels into the merge). It needs `admin` on the area. An agent's attempt changes nothing and is recorded. The approver's grants are re-read at the moment the decision is written, so a grant revoked after the page loaded refuses the decision.
- **The ship rule** decides whether Ship may advance. It is a function of facts read from GitHub, the item's risk tier and domains, and the approver's principal. The item's own narrative is never an input. It answers advance, or refuse with every reason that applies; the closed set of reasons is `shipRefusalSchema` in `packages/contracts/ship-rule.ts`. Among the things it refuses: a pull request that is closed, draft or behind its base; a head that is not the one approved; checks that are not green or never ran; a `[skip ci]` marker; a closing keyword that would close an issue the item does not wrap; a frozen workflow.
- **An approval carries across a base merge and not across a code change.** An approval on an earlier commit still counts when the only change since is a merge from base.
- **Risk tier.** Every item is `low`, `standard` or `high`, with zero or more risk domains (ledger, access control, infrastructure, migration). Protected directories floor the tier at `high`. The pull request's declaration may add domains or raise the tier and can never lower it; no declaration refuses Ship.
- **What each tier needs.** Low and standard need one Reviewer identity's approval of the head, unless a person overrides: at those tiers an override may pass a missing Reviewer approval and open review findings, and nothing else. High needs two Reviewer identities on distinct model providers, and an approver who holds `admin` on the area plus the grant each touched domain names; no override passes either. One approver holds every grant an item needs; there is no quorum.
- **Batch decisions.** A person can decide several gates at once; each is still pinned to its own head and checked by the same rule, and any refusal fails the whole batch and names the item.
- **Freeze.** An admin can freeze a workflow; Ship then refuses every item not on the freeze's allow list.
- **The merge runs the rule again.** The merge connector evaluates the ship rule itself at the moment of merging and never trusts an earlier verdict.

#### Delegations and the delegated Ship exit

- **Unattended work runs only on a delegation** (ADR 0005). A delegation is a person's standing permission for one persona on one workflow, with one capability word, a required expiry and a way to revoke it. Granting one needs `admin` on the area, except `assist`, which only a personal harness's own person grants to their assistant (section 4.2, ADR 0042).
- **Checked at every beat.** Each step of an unattended run re-checks that the delegation is unexpired, unrevoked, and that its person still holds `admin` on the area. A failure stops the run, records the lapse and wakes the person, or the area's other admins if that person no longer holds the grant.
- **A scheduled routine is the same thing.** A person's own agent on a timer signs in non-interactively, so it must present a live delegation to claim. Every event it writes names the device, the persona and the delegation.
- **A timer adds work for a hosted persona** (ADR 0066). An area admin sets a timer on a persona: every day, week or month at a UTC time. At each slot it adds one item to the first stage of the persona's workflow, acting under the persona's live `iterate` delegation, and the ordinary beat runs it. It never starts a run itself. The item is reserved for that persona: another agent on the same workflow is not offered it and cannot claim it, though a person still can. A slot is skipped and recorded when the persona has no live delegation, an item a timer added for it is still open, or the slot passed while nothing ran; only the newest due slot is filled.
- **The delegated Ship exit** (ADR 0010). A delegation with the `merge` capability lets an agent's submit at Ship merge without a person present, for low or standard items only, up to the tier the delegation names, and never for a change under a protected directory. The decision row records the granting person as approver, the agent as actor and the delegation. It covers a merge and nothing else: deploy and publish never run from a delegated exit. This is the one agent-reachable path that writes a gate decision; a second is wrong whatever else it does.
- **Delegated merges are visible.** Waiting On You, the play-by-play and Health show "merged under a delegation granted by *person* until *expiry*", and the grantor is told.

#### The agent boundary

- **One door.** Agents reach the platform only through the MCP surface, which serves the verb registry and nothing else (ADR 0002). The verbs are listed in `packages/contracts/verb-names.ts`. Approve, merge, deploy, publish and advance do not exist as verbs under any name.
- **Agent identities.** A persona has its own identity; a person's own agent has an identity under that person and device. An agent's grants never exceed its owner's, and an owner losing a grant loses it for the agent on the next request. Anyone holding `editor` on the area may run their own agent; there is no separate allow-list.
- **What an agent can do.** Poll for items it may claim, claim one on a lease, record run steps with tokens and cost basis, submit to the stage's exit, read health, search and read pages it may read, write pages (gated page types land as suggested, never as an edit), read the context for an item (instructions, package pages, applicable confirmed learnings), and create a suggested task. Every write records the agent identity.
- **Two hosts, one surface** (ADR 0006). A run hosted by the platform and a run on a person's own machine see the same verbs, gates and events. A hosted run is checkpointed step by step, survives a deploy, and hibernates at a human gate until a person decides. An external run holds no checkpoint on the platform: a dead laptop means a released lease.
- **Engines.** The model behind a hosted run is chosen per persona from a registry of engines, each in its own directory and each the only place its vendor's SDK is imported. The registry is `apps/uw-platform/engines/registry.ts`. A routed engine pins its provider and refuses fallbacks; if the provider that answered is not the pinned one, the run fails and posts nothing. An engine's own refusal is never routed around: the item goes to a person.
- **Billing by host.** Hosted runs use the organization's keys through one gateway and are metered. External runs use the person's own subscription; their tokens are self-reported, labelled subscription, shown beside metered cost and never summed with it. No subscription credential is stored on the platform. Hosted Builder is off for each workflow until an area admin turns it on.
- **The spend breaker.** One cap covers every model vendor. At the first threshold new hosted claims are refused and stay queued; at the second, running hosted runs hibernate; both resume when spend falls back. The breaker stops; it does not fail over to a cheaper model. Subscription tokens never count against the cap.
- **The synced skill.** A skill, kept in the repository and synced from its page, tells a person's own agent the flow: sign in, poll, claim, work on the item's branch, record steps, open a pull request with its declaration, submit, and push work in progress when the lease warning arrives.

#### Personas, learnings and skills

- **A persona is a page.** Its frontmatter names its identity, owner, workflow, toolset, run shape, engine, model, pinned provider, budget and capability; its body is its instructions. A persona drafted by an agent lands suggested.
- **Activation is a person's.** Only an area admin activates a persona. Activation checks that every verb in the toolset exists and is within the creator's grants, runs a dry run, then makes the page active. A missing verb opens one item on the software workflow to build it; a forbidden verb is refused outright, and so is a name for one of the forbidden actions of section 4.2 (posting a journal entry, sending donor email, filing with an authority, changing a collection's definition) however it is spelled, so such a name never opens an item.
- **A run uses the activated version.** Activation records the page version it activated, and runs use that version's instructions and frontmatter. A newer version, however it was written, changes nothing until a person activates it: the persona keeps running the activated version, and its page shows which version runs and which one waits. Retiring the page stops it. Every active persona's version on 2026-12-02 counts as activated; a later correction to stock persona text reaches runs only when a person activates it (#271).
- **A page says what to judge; the code says how to report it.** Persona and skill pages hold the role, judgement, strictness and domain knowledge. Any format the code reads from an agent (the scout and review verdicts, the pull request's `harness` declaration, risk-tier names) is defined once in code and given to the agent by the step prompt; no page restates it, and activation refuses one that does (#272).
- **Builder** works Scope to Build, one stage per run: scout at Scope, plan at Plan, work at Build. The scout step verifies the item's premise against current code and data; a premise that does not hold stops the item with a reason, and held premises are counted. Work lands on the item's own branch in a pull request that declares what it closes, risks and touches, and its risk tier and domains.
- **Reviewer** works Check under its own identity, distinct from Builder's on the platform and on GitHub. Its default engine is the always-on routed tier. Its findings reach the pull request as a GitHub review on the head, each finding weighted real, plausible or theoretical. A verdict of only theoretical findings is recorded and is not a review round. A review round, or red CI on a submit at Check, sends the item back to Build by the loop edge from Check, under the Reviewer's delegation and naming why; while the fix claim is on, a review round stays at Check for it. After three rounds, of either kind, the item goes to a person instead. A second Reviewer on a different provider supplies the second approval high items need. A persona line sets how strict approval is.
- **Intake** interviews the requester and keeps the item's evidence ledger (section 4.2, Guided discovery). It is offered on the New Agent screen and belongs to no workflow template; its toolset reads and writes pages, reads context and works an item, and its capability is `none`, so it runs only when a person starts it, since an interview needs the person there.
- **Iterate** works Validate and Close on the product flywheel. It reads measurements, proposes a revision in which every claim carries an evidence label, and routes it along a loop edge. It runs unattended only under a delegation.
- **Scout** is a step of Builder's run at Scope, not a persona. No other run scouts.
- **An answer the platform cannot read is not a verdict.** When a scout or review answer carries no verdict the code can read, the run asks once more. If it still cannot be read, the item goes to a person with that reason, recorded apart from a held premise and never counted as one; an unreadable review never counts as a review of the head (#269, #270).
- **Learnings and skills** are page types. A learning carries a confidence, an as-of date, what it supersedes, a review date, a kind and the decisions it modifies; a newer learning that supersedes a live one flags the contradiction, marked on its page and counted on Health until the older one is retired. Stale learnings (past the review date they name, or inferred and assumed ones 90 days after their as-of date when they name none) are listed on Health, each linked to its page, where a person says it still holds or retires it. A skill page downloads as `SKILL.md`, and a `SKILL.md` can be added as a suggested skill page.
- **A person can refute a finding.** Refutations feed a refute rate for each Reviewer, shown on its page and on Health.
- **The agent's page** shows its job card (its actions in plain words, where it runs, engine, model, budget and this month's spend against it, instructions) and its dashboard: runs, spend, escalations, refusals, writes, last play-by-plays and the delegations it runs under. Beside the instructions it shows, read-only, the step prompts the platform gives its runs, read from the same source the runs use (#273).

#### GitHub facts and intake

- **GitHub stays the source of truth for issue content.** The platform never edits an issue's title or body. It writes back only link labels, one cross-reference comment for each issue, reviews, and the merge.
- **A read model.** Webhooks arrive at the ingest Worker, are verified, and feed a read model of repositories, issues, pull requests, milestones, checks and reviews. A nightly sweep repairs anything a webhook missed. The ship rule reads only this model.
- **Scope of GitHub data.** A workflow names its repository, and a dispatch list on the area's platform page names the repositories agents may work. A claim or sweep on a repository not on the list is refused; if the list cannot be read, every claim is refused. Only an admin of the area writes the list, by any path: the switch, or creating, saving, confirming or accepting changes to the platform page; an editor may read it and suggest changes. An admin of the area allows or removes the workflow's repository with the "Agents may work on" switch on Stages & Controls; turning it on creates the area's platform page, active, when there is none. The switch changes only that repository, since the list is shared by every workflow in the area, and it will not change a list that is waiting for a person to confirm it: the row links to that page instead.
- **An issue becomes an item.** An issue carrying the workflow's label becomes one item in Package, once, however it is found. Removing the label records an event and deletes nothing. Manual enqueue and import share one path.
- **Done-when is required.** Intake refuses an issue with no "Done when" heading and at least one line under it, and the refusal is shown so people see which issues are not ready.
- **Epics.** A person can enqueue an epic: one item for each sub-issue, in order, with blockers read from "Blocked by" lines. A blocked item is not offered until every blocker has passed Ship. The queue groups an epic's items under its title and draws the blocker edges.
- **The fix claim.** Off for each workflow until an admin turns it on. When on, after a review round records real or plausible findings and the item is free, the Builder may claim it under a `fix` delegation. A fix is capped in size, may touch only files the pull request already touches (plus tests and docs), may not change what the pull request is for, and must run the repository's declared checks before pushing.
- **Joining by review request.** A repository joins through a check-only workflow: requesting the Reviewer identity on a pull request enqueues an item at Check for that pull request.
- **Shadow mode.** While a workflow is in shadow, the Reviewer's verdict is recorded and not posted, the ship rule is evaluated on every head change and recorded, and no connector runs. An admin turns shadow on or off. Waiting On You lists each shadow verdict beside the reviews others posted on the same head and marks disagreements, and the list can be exported.
- **External reviewers.** A workflow can list GitHub logins whose approvals count toward the tier's reviewer count as an external provider. A learning can be posted from outside under a `review` delegation; it lands suggested.
- **Honest counts.** Counts of items and pull requests exclude authors the workflow lists as bots, and say so.

#### Untrusted content and clearance

- **Outside text is data, not instructions.** Anything a prompt takes from a pull request diff or title, an issue body, a review comment or a page an agent wrote is wrapped once, by one constructor, and rendered inside a fence that names its source and says it is data. The sources are a closed set in `packages/contracts/closed-sets.ts`. The build fails on a prompt built from such text without the wrapper, and on an assistant's turn prompt, calendar read or web research answer that hands a model a quoted part, an event's text, a search result, a page or a flight offer outside the fence.
- **A run reads as itself.** Every read a hosted run makes to build a prompt is filtered by the run's own principal, exactly as its MCP reads are. A page the agent may not read is absent from its prompt.
- **Caches are keyed by clearance.** Any cache of model output includes the reading principal's grants in its key.

#### Reaching a person

- **Screens.** Today ranks what waits on the person. Agent Queues lists every workflow the viewer may see. Each workflow has tabs: Queue (stages as lanes, items as cards with holder, host, lease, risk and cost), Flow (the live map of stages by phase, with counts, ages, cost and the loops), Waiting On You (each gate the viewer may decide, with every ship-rule input and its current value), Runs, Agents, and Stages & Controls. An item's page is its play-by-play: every event in order with its actor. Health shows the agent plane: spend against the cap, breaker state, runs by host and engine, live delegations, refusals, agent writes and stale learnings.
- **Only what you can decide.** A gate appears for a person only if they hold every grant it needs. A count shown anywhere comes from the same query as its list.
- **The decision works on a phone.** Waiting On You works at phone width and the app is installable, so a push opens straight to the waiting gate.
- **Live.** Screens update when the workflow has news, without a reload. Polling is the fallback.
- **Web push.** Wakes are ranked (a gate waiting on you first), share one cooldown for each person so a weaker wake never spends the window a stronger one needs, and are suppressed when the person is already looking. The payload names the workflow, the reason and a link, and nothing else. A gate wake reaches only people who can decide it.
- **Zulip.** One topic for each item in the channel mapped to the workflow's area. A wake posts the workflow, item, reason and link, never content. Replies are recorded on the item as comments. The bot accepts no commands: a reply saying "approve" is a comment.

#### Observability and alarms

- **Silence alarm.** Health goes amber, then red, when an item has waited in Check with no review step recorded, and wakes the area's admins once in each cooldown.
- **Who holds the ball.** Every card shows its holder and how long they have held it. Health counts items held by a person too long and by an agent too long.
- **Every indicator opens its query.** Aggregates are visible to everyone who can see Health; the lists behind them respect grants. An agent reading health gets the same numbers.
- **One trace id** follows a request, webhook, queue message and run step from the edge to the database write.

#### Connectors

A connector is what leaving a stage does in the world: merge, deploy, publish, send or post. Each has one registered handler, runs only after a human decision exists for that item (or, for merge alone, the delegated Ship exit), and records its outcome as an event; a refusal from the outside service is an event, not an error. The merge connector re-checks the head, squash-merges, and tags the merge with the item. A connector whose channel is not wired answers "not wired" and records it. A connector that needs a secret uses a credential by reference as the run's person (ADR 0020); see Credentials.

#### Requirement index

Each id is stable and names its proof: scenarios in `sim/scenarios/` and tests are named for the id they prove. Must is required; Should is wanted; Later is declared and reserved.

**Foundation (FD)**

| ID | Requirement | Priority |
|---|---|---|
| FD-1 | One strict TypeScript workspace; one date pair and one date schema, with a lint rule refusing any other date formatting; a module registry. | Must |
| FD-2 | One toolchain and one `pnpm verify` chain, with fitness limits, a no-comments rule and a vendor-SDK gate. | Must |
| FD-3 | `uw-platform` is a Hono Worker with a health route reporting the deployed commit; environments declared in `infra/` with no secret in any file. | Must |
| FD-4 | CI runs separately named jobs whose names the ship rule reads; a preview Worker for each pull request, which holds no database and no files bucket and shows only that the build boots and reports its commit; staging deploys only after green CI; production deploys only by a listed deployer; red CI opens one alarm issue. | Must |
| FD-5 | One Drizzle schema with ordered migrations; every table declares its classification and offline eligibility, and the build fails on a table without both or a schema change without a migration. | Must |
| FD-6 | CI proves schema, constraint and concurrency behaviour on a Postgres service container, with no secret and no account. | Must |
| FD-7 | Cloudflare Access with Google sign-in fronts the app; every request's token is verified and mapped to a person; unknown addresses are pending approval; a typed principal reaches every handler. | Must |
| FD-8 | Grants of `admin`, `editor` or `viewer` at org or area scope; one pure `can()`; a grant on an area reads only that area (ADR 0015); grants resolve on every request; grant and revoke are audited commands. | Must |
| FD-9 | Pages with a full version for each save naming a human or agent source; a page-type registry with a schema, classification and offline eligibility for each type (`packages/contracts/page-types.ts`). | Must |
| FD-10 | `uw-ingest` verifies each webhook's signature over the raw body, refuses unsigned, badly signed and replayed deliveries, and enqueues a validated envelope; the consumer tolerates duplicates and dead-letters malformed messages. | Must |
| FD-11 | One trace id end to end; structured logs with principal, route, latency and outcome; a health route with named indicators that never errors when the database is unreachable. | Must |

**Contracts (CT)**

| ID | Requirement | Priority |
|---|---|---|
| CT-1 | Commands, outcomes, events, identity forms and every closed set are published as Zod with one contract version, golden fixtures and a conformance test in each consumer. | Must |
| CT-2 | The verb registry is plain contract data (`packages/contracts/verb-names.ts`); a test asserts its exact names and that no forbidden verb is registered. | Must |
| CT-3 | Adding an event, refusal reason, verb, capability word or command changes the enum, its fixtures and the contract version together. | Must |

**Kernel and data (KN)**

| ID | Requirement | Priority |
|---|---|---|
| KN-1 | Every workflow has an area; its stages, items, events, runs, gate decisions, delegations, measurements and personas are stored as declared tables. | Must |
| KN-2 | The Ship invariant: the database refuses a stage with a connector and any exit but human approval, on insert and update, nulls included. | Must |
| KN-3 | The event log is append-only in the database; each event carries its workflow, item, closed-set name (`packages/contracts/events.ts`), actor, evidence, trace id and a position safe to resume from. | Must |
| KN-4 | An item is the fold of its events; the stored row must equal the replay; one read function is the only event read path. | Must |
| KN-5 | Exactly one caller wins a claim, after the grant, pickup and work-in-progress checks; an agent's claim is a lease that run steps renew and that expires once. | Must |
| KN-6 | Exit gates are enforced on submit: `none` advances, `checks` runs every registered validator, `human_approval` parks; an unknown validator fails closed. | Must |
| KN-7 | Close needs a suggested learning or skill, or a signed "nothing learned"; agent-drafted claims carry evidence labels. | Must |
| KN-8 | An item may enter only the next stage or one its stage feeds; the occasional tweak needs a person; an unattended loop edge needs a delegation. | Must |
| KN-9 | `walk` enumerates every path through a template, loop edges included, with each stage's exit and connector. | Must |
| KN-10 | The template property: on every path, a stage with a connector is reached only after a human-approval exit; activation runs it and refuses a bypass. | Must |
| KN-11 | The ship rule is pure over GitHub facts, tier, domains and the approver's principal; the item's narrative is not an input. | Must |
| KN-12 | Low and standard need one reviewer approval of the head, which only a person's override can waive; high needs two reviewers on distinct providers and an approver holding each touched domain's grant, and no override waives either. | Must |
| KN-13 | The gate decision command accepts only a person holding `admin` on the area, re-reads their grants in the deciding transaction, names the head the person saw, and requires a reason for an override. | Must |
| KN-14 | The grant re-read race is proven in both orders on two real connections. | Must |
| KN-15 | The templates ship as fixtures that activate and pass the template property. | Must |
| KN-16 | Delegations: granted by an area admin with a capability word and a required expiry, revocable, and checked live at every beat. | Must |
| KN-17 | Risk is floored by protected paths and may only be raised by the declaration; no declaration refuses Ship. | Must |
| KN-18 | Stages change only through the stage commands, by an area admin; a database refusal is recorded and returned; a stage holding an item, or a connector under a waiting approval, cannot be changed away. | Must |

**Agent boundary (AB)**

| ID | Requirement | Priority |
|---|---|---|
| AB-1 | The MCP endpoint's tool list is the verb registry and nothing else; a forbidden verb or a forbidden action is an unknown tool. | Must |
| AB-2 | Agent identities are minted with grants at or below the owner's, and lose a grant when the owner does. | Must |
| AB-3 | Every MCP handler calls `can()` on the workflow's area, and every write records the agent identity. | Must |
| AB-4 | Poll returns only what the caller may claim; claim, submit, record-step and health verbs enforce leases, gates and closed-set refusals. | Must |
| AB-5 | Page, query, context and task verbs return nothing the principal could not read, and gated page types land as suggested. | Must |
| AB-6 | A non-interactive principal claims only with a live delegation, names itself on every event, and stops on lapse. | Must |
| AB-7 | No agent identity writes a gate decision: proven statically, at run time for every role, and by tool-list conformance across both hosts. | Must |
| AB-8 | Activating a persona that needs a missing verb opens exactly one item to build it; a forbidden verb or a forbidden action is refused and opens none. | Must |

**GitHub facts (GH)**

| ID | Requirement | Priority |
|---|---|---|
| GH-1 | A least-privilege GitHub App; tokens minted for one unit of work and one repository, never reaching a model or an MCP response. | Must |
| GH-2 | A read model keyed on GitHub ids with idempotent upserts and a nightly sweep that repairs missed webhooks. | Must |
| GH-3 | A labelled issue becomes one item, once, with one cross-reference comment. | Must |
| GH-4 | Work lands on the item's branch; an abandoned branch is adopted only by choice, and the choice is an event. | Must |
| GH-5 | Only a Reviewer identity's review on the head counts toward the ship rule. | Must |
| GH-6 | The merge connector runs only after a gate decision, re-checks the head, and a lost result is recovered. | Must |
| GH-7 | Deploy, publish, send and post connectors are registered and answer "not wired" until their channel exists. | Later |

**Web app and live hub (WB)**

| ID | Requirement | Priority |
|---|---|---|
| WB-1 | Every control is a command with a request id, a `can()` check and an outcome; a repeated request id replays the first outcome; pause and resume cover a stage and a workflow. | Must |
| WB-2 | Reorder places an item before another, never at an index. | Must |
| WB-3 | Every appended event wakes the live hub after commit; the wake carries no content and a lost hub loses nothing. | Must |
| WB-4 | Flow counts, ages and costs each stage, with metered cost and subscription tokens never summed. | Must |
| WB-5 | The Queue shows each card with its holder, host, lease, risk and cost basis, and shows refusals with their reason. | Must |
| WB-6 | Waiting On You lists only gates the person can decide, with every ship-rule input and the closed reason beside a disabled action. | Must |
| WB-7 | The decision works at phone width and the app is installable. | Must |
| WB-8 | The play-by-play reads every event with its actor; subscription rows never show money. | Must |
| WB-9 | Today ranks gates, then lapsed delegations, then failed runs. | Must |
| WB-10 | Health's agent plane counts spend, runs, delegations, refusals, agent writes, stale learnings and contradictions, each with its query. | Must |
| WB-11 | One token system and one set of shell parts; nothing is drawn twice. | Must |
| WB-12 | Every screen works in light and dark at phone width, with visible focus and accessible names. | Must |

**Hosts and engines (HE)**

| ID | Requirement | Priority |
|---|---|---|
| HE-1 | A hosted run is checkpointed step by step, hibernates at a human gate and resumes on the decision. | Must |
| HE-2 | One engine seam and registry; a vendor SDK is imported only in its engine's directory. | Must |
| HE-3 | The direct-messages engine offers exactly the persona's toolset, through the gateway on the organization's key. | Must |
| HE-4 | The routed engine pins its provider; a provider mismatch fails the run and posts no review; an oversized diff parks the item for a person. | Must |
| HE-5 | One spend cap with two thresholds: hold new hosted claims, then hibernate hosted runs; no fail-over. | Must |
| HE-6 | An external run reports subscription tokens, holds no checkpoint, and ends when its lease expires. | Must |
| HE-7 | The harness skill is synced from its page and may hold no credential and call nothing but the MCP surface. | Must |
| HE-8 | A hosted sandbox Builder needs hosted Builder turned on for the workflow by an area admin; the sandbox holds no key and no state. | Must |
| HE-9 | A second Reviewer in a container, on a distinct provider, supplies the second approval for high items. | Must |
| HE-10 | The managed-agent engine is reserved and refuses with a closed reason. | Later |
| HE-11 | A hosted persona starts or claims a hosted run only while its month-to-date run cost, each run still going held at the per-run ceiling, leaves room for one more ceiling within its monthly budget (zero included); otherwise refused `persona_budget_spent` after the attempt is authorised, recorded once on the item and shown on its page; concurrent starts are serialised. | Must |
| HE-12 | An area admin sets or clears a workflow's monthly budget; once the workflow's month-to-date run cost, runs still going held at the per-run ceiling, leaves no room for one more ceiling, no hosted run starts there, refused `workflow_budget_spent` and recorded on the item. | Must |
| HE-13 | The Flow screen shows the workflow's automation cost this month and last month, metered apart from subscription tokens, against its budget. | Must |
| HE-14 | A timer set on a hosted persona adds at most one item per slot (each day, week or month at a UTC time) to the first stage of the persona's workflow, under its live standing permission to iterate, and the beat runs it; the item is for that persona alone, so no other agent polls or claims it; a slot it does not fill is recorded with a closed reason: `late`, `previous_open` (an item it added for the persona is still open, even under a timer since replaced), `no_live_delegation`, `not_permitted` or `stage_not_found`. | Must |
| HE-15 | Only an area admin sets or clears a timer, one live timer for each persona on a workflow; agents cannot; a run on a timed item gets the task step and its own prompt. | Must |

**Reaching a person (NT)**

| ID | Requirement | Priority |
|---|---|---|
| NT-1 | A gate wake is ranked, cooled for each person and suppressed when they are already looking. | Must |
| NT-2 | A wake carries no content and reaches only those who can decide. | Must |
| NT-3 | One Zulip topic for each item; a reply saying "approve" is a comment; the bot files only suggestions, never a decision (ADR 0057). | Must |
| NT-4 | A lapsed delegation and a final run failure wake their people. | Must |

**Personas (PE)**

| ID | Requirement | Priority |
|---|---|---|
| PE-1 | A persona is a page type whose body is its instructions. | Must |
| PE-2 | The toolset offers only verbs the creator holds; an agent-drafted persona lands suggested. | Must |
| PE-3 | Activation, by an area admin only, runs the tool check and a dry run, then makes the page active. | Must |
| PE-4 | The persona's page shows its dashboard. | Must |
| PE-5 | Builder is a page; a premise that does not hold stops the item and is counted. | Must |
| PE-6 | Reviewer has its own identity; three review rounds hand the item to a person. | Must |
| PE-7 | Iterate reads measurements and routes a labelled revision along a loop edge. | Must |
| PE-8 | Learning and skill pages land suggested from an agent, track supersession, feed the stale-learning and contradictions indicators, and a superseded learning drops out of `resolve_context`. | Must |
| PE-9 | A hosted run does only its stage's step; only the Scope run scouts; runs on one item never overlap. | Must |
| PE-10 | Each stage between Package and Ship has an exit check for its own result, and a failed Check sends the item back to Build within the three-round limit. | Must |
| PE-11 | The Builder writes a plan page at Plan, which the Build run reads. | Must |
| PE-12 | An unreadable scout or review answer is asked for once more, then goes to a person, recorded apart from a held premise. | Must |
| PE-13 | A run uses the persona version a person activated. | Must |
| PE-14 | Formats the code reads from an agent are defined once in code and never restated in a page. | Must |
| PE-15 | The persona's page shows its runs' step prompts read-only. | Should |
| PE-16 | A learning names its kind and the decisions it modifies, each a live decision the writer can read; each page links the other, and `resolve_context` answers decisions first with the active learnings that modify them. | Must |
| PE-17 | A stale learning is acted on from its page, reached from Health: a person with `write` on its area says it still holds (confirmed, as of today, reviewed again in 90 days, when it is listed as stale again) or retires it, at the version they read; an agent cannot. | Must |
| PE-18 | A skill page downloads as `SKILL.md`, and a `SKILL.md` pasted or uploaded by an area writer becomes a suggested skill page; a frontmatter key the page does not keep is refused with a closed reason. | Must |
| PE-19 | An intake persona's evidence ledger marks each entry with one of five labels (observed, confirmed, inferred, assumed, unknown); its subject is a record the writer may write in the ledger's area, one live ledger per item, fixed once an entry is confirmed; a confirmed entry is a person's alone and an observed one cites a record the writer can read; an item leaves discovery only with a ledger the submitter can read, at least one entry, no unknown entry and no integrity discrepancy. | Must |

**Proof (DX)**

| ID | Requirement | Priority |
|---|---|---|
| DX-1 | Every workflow behaviour is a call on one pure kernel that runs identically in a Worker and in the sim (ADR 0001). | Must |
| DX-2 | The sim's store is real Postgres running the real migrations. | Must |
| DX-3 | Every port has one contract suite run against every adapter. | Must |
| DX-4 | A scenario is named for the requirement it proves and asserts on the event log and folded state. | Must |
| DX-6 | What only separate connections can prove runs on a real Postgres server. | Must |
| DX-7 | One scenario takes an item from kickstart to Close on the software template with every gate exercised. | Must |
| DX-8 | No requirement needs a live account or a secret to prove. | Must |
| DX-10 | One scenario drives the joining journey from shadow mode to a delegated merge. | Must |

**Joining (GL)**

| ID | Requirement | Priority |
|---|---|---|
| GL-2 | A check-only template with Check and Ship alone. | Must |
| GL-3 | A review request on a check-only workflow's repository enqueues one item at Check. | Must |
| GL-4 | A shadow workflow records verdicts and writes nothing to GitHub; an admin turns shadow on or off. | Must |
| GL-5 | A check-only workflow can take the software template and keep its items. | Should |
| GL-6 | Dispatch fails closed on a repository not on the area's list. | Must |

**Merge delegation (MD)**

| ID | Requirement | Priority |
|---|---|---|
| MD-2 | The `merge` capability carries a maximum tier of low or standard; high is not delegable. | Must |
| MD-3 | An agent merges under a delegation and the grantor is the approver on the decision row. | Must |
| MD-4 | A delegation never covers a protected path, a tier above its maximum, or deploy and publish. | Must |
| MD-5 | The agent-boundary checks allow exactly the one delegated path and fail on a second. | Must |
| MD-6 | Delegated merges are shown on Waiting On You, the play-by-play and Health, and the grantor is told. | Must |

**Fix claim (FL)**

| ID | Requirement | Priority |
|---|---|---|
| FL-1 | The fix claim is off until an admin turns it on. | Must |
| FL-2 | A review round with real or plausible findings offers the item once to the Builder under a `fix` delegation. | Must |
| FL-3 | A fix over the size cap or off purpose is refused and releases the claim. | Must |
| FL-4 | A fix runs the repository's declared checks before pushing, or pushes nothing. | Must |

**Untrusted content (UC)**

| ID | Requirement | Priority |
|---|---|---|
| UC-1 | One constructor wraps outside text with its source. | Must |
| UC-2 | Every prompt site renders outside text inside a fence. | Must |
| UC-3 | A run's prompt reads carry the run's principal. | Must |
| UC-4 | The build fails on unwrapped outside text in a prompt or in a verb answer an assistant's model reads. | Must |
| UC-5 | Any cache of model output is keyed by clearance. | Should |

**Epic intake (EI)**

| ID | Requirement | Priority |
|---|---|---|
| EI-1 | Sub-issues are part of the GitHub facts; an issue with sub-issues is an epic. | Must |
| EI-2 | Intake refuses an issue without a done-when and shows the refusal. | Must |
| EI-3 | An epic becomes items in order, and a blocked item is not offered. | Must |
| EI-4 | Independent items are claimed in parallel up to the work-in-progress limit. | Must |
| EI-5 | The Queue groups an epic and draws its blockers. | Should |

**Ship rule and gate decisions (SR, GD)**

| ID | Requirement | Priority |
|---|---|---|
| SR-1 | Ship refuses a change behind its base, auto-closing an unrelated issue, skipping CI, missing a required check, or on a frozen workflow. | Must |
| SR-2 | An approval carries across a base merge and not across a code change. | Must |
| SR-3 | The merge runs the ship rule again and never reads another verdict. | Must |
| GD-1 | A batch of gate decisions is approved together or refused whole. | Must |
| GD-2 | A freeze refuses Ship except for named items. | Must |
| GD-3 | An engine's refusal hands the item to a person and starts no second run. | Must |

**Review verdicts (RV)**

| ID | Requirement | Priority |
|---|---|---|
| RV-1 | Findings carry a weight; theoretical findings are recorded and never make a review round. | Must |
| RV-2 | A refuted finding feeds the Reviewer's refute rate. | Must |
| RV-3 | A persona line sets whether approval needs zero findings or no real or plausible ones. | Should |

**Observability (OB)**

| ID | Requirement | Priority |
|---|---|---|
| OB-1 | A silent Check goes amber then red and wakes the admins once in each cooldown. | Must |
| OB-2 | Health counts who has held the ball too long. | Must |
| OB-3 | Waiting On You compares shadow verdicts with other reviews, and the list can be exported. | Must |
| OB-4 | Counts exclude listed bot authors and say so. | Should |

**Outside reviewers (PI)**

| ID | Requirement | Priority |
|---|---|---|
| PI-1 | A listed external reviewer's approval counts, with its provider recorded as external. | Must |
| PI-2 | A learning posted from outside under a `review` delegation lands suggested. | Must |

**Look and screens (UI)**

| ID | Requirement | Priority |
|---|---|---|
| UI-1 | One token system, light and dark, with text contrast proven in both (ADR 0011). | Must |
| UI-2 | The Tailwind theme is the token set and nothing else; an arbitrary value fails the build. | Must |
| UI-3 | Fonts are served from the platform's own assets. | Must |
| UI-4 | One icon component, by name, that works with or without the licensed icon set (ADR 0013). | Must |
| UI-5 | One frame on every screen (ADR 0014, ADR 0029). | Must |
| UI-6 | The Queue: lanes by phase, each lane's rules in plain words, cards with refusals. | Must |
| UI-7 | The gate decision: the ship rule's checks, unmet first, with the risk and the activity. | Must |
| UI-8 | Health: a summary, its figures, a runs chart and indicator rows. | Must |
| UI-9 | Today: what waits on the person, a card for each workflow, and the push setting. | Must |
| UI-10 | Flow: stages by phase with figures, the gate and the loops. | Must |
| UI-11 | Play-by-play: links, filters by kind of event, and the timeline. | Must |
| UI-12 | The agent's page: figures, last runs and delegations. | Must |
| UI-13 | Health detail: one indicator's figures and listing. | Must |
| UI-14 | Charts are ECharts drawn as SVG in token colours, with each value also on the page as text (ADR 0012). | Must |
| UI-15 | Runs and gate waits by day, each item's latest event, and the items the viewer holds are reads over existing data. | Must |
| UI-17 | Navigation items and page names are Title Case; all other copy is sentence case. | Must |
| UI-18 | An admin names a workflow, and its key stays. | Must |

**Policy engine (PO)**

| ID | Requirement | Priority |
|---|---|---|
| PO-1 | A policy is a gated page with an enforcement, the node or product it applies to (none for the organization), what it supersedes, and when it holds; its level is read from what it applies to (ADR 0034). | Must |
| PO-2 | Resolution walks from the product up to the organization: a `required` policy holds against any descendant, a `default` yields to a descendant that supersedes it, a policy counts only between its dates, and a refused supersession is recorded as a conflict. | Must |
| PO-3 | `resolve_context` answers the policies in force and the decision pages for the item that the caller may read, most specific first. | Must |
| PO-4 | A charter's body carries the NISO sections in order, and a decision page's Context, Decision and Consequences; a save without them is refused with the missing ones named. | Must |
| PO-5 | A template policy is copied into what is made from it with its source and version, a drift report shows copies behind their source, and a person adopts an update as one new version. | Must |
| PO-6 | Each policy's level, target, enforcement, dates and conflicts are shown to a person on its page and on the Policies screen. | Must |
| PO-7 | An agent's save to an active policy, charter or decision page is held for a person, never written: since ADR 0037 as one review set per agent, before it as one suggestion set (ADR 0035); a decided set never changes. | Must |

**Suggested changes (SC)**

| ID | Requirement | Priority |
|---|---|---|
| SC-1 | A suggested change is anchored by offsets and by a quote with context; it re-anchors by quote and is reported orphaned, never guessed, when the quote is missing or ambiguous (ADR 0037). | Must |
| SC-2 | Accepting a review set makes exactly one new version and one audit row; rejecting makes one audit row and no version; a decided set, its changes and its audit row never change. | Must |
| SC-3 | Only a person who may write the page decides a review set; a set over an older version can only be rejected; overlapping changes in one set are refused. | Must |
| SC-4 | No agent principal can replace a gated page's body directly; an agent's save to an active decision page, policy, charter or impact story becomes word-level suggested changes, and to any other active gated page is refused; accepting a set follows the rules of an ordinary edit. | Must |
| SC-5 | Markdown export has `marked`, `accepted` and `original` modes, each stamped with `slug@version`, date, mode and a sha256 of the stored version, a marked one also with a sha256 of its changes; a marked export reads back into the same text and suggested changes, a changed export or changed suggestion fails verification, and a pasted export of another page or version is refused. | Must |
| SC-6 | Any two versions of a page can be compared word by word on screen. | Must |
| SC-7 | PDF redline and revision-appendix modes, and DOCX tracked changes in and out. | Should |

**Charts (CH)**

| ID | Requirement | Priority |
|---|---|---|
| CH-1 | A chart spec (type, a whitelisted query, encodings and formatting) is drawn on the server to SVG with no style, script or colour literal, a title, axes from zero, and its own figures as text (ADR 0038). | Must |
| CH-2 | Cumulative flow, cycle time and burndown are folds over item history from the event log, read only by a reader of the workflow; an item whose creation was not read is left out and counted. | Must |
| CH-3 | Every chart states its lineage: source, query, as-of time, filters, rows left out by reason, a note when its history read was capped, and a staleness note drawn in place when its source is behind. | Must |
| CH-4 | Every chart downloads as SVG, PNG, CSV and JSON, its CSV equal to the rows it drew, its SVG and PNG naming its source, as-of time and filters, and its screen shows those rows as a table. | Must |
| CH-5 | `render_chart` answers the SVG, the table and the lineage, and refuses a query off the whitelist with `chart_query_not_allowed`. | Must |
| CH-6 | A team chart draws every commitment and allocation it can resolve exactly, and lists each ambiguous entry with its candidates (the first 20 by name and a count of the rest), each unresolved entry and each hidden or retired page in its data-quality note, never guessing; its nodes are people and pages by id, labelled by name (ADR 0039). | Must |
| CH-7 | A person writes only their own commitments; the directory steward or an org admin writes anyone's commitments, choosing whose on the Team Charts screen, and every staff allocation; an allocation names exactly one program or portfolio and a whole percent from 0 to 100 or none. | Must |
| CH-8 | The Team Charts screen draws the commitments network, staff allocation, and people and portfolios for a reader of the directory, with no contact details in any chart, and prints as a PDF. | Must |

#### Open questions

A person still has to decide each of these.

| Question | Working assumption |
|---|---|
| May the platform's own repository be granted a merge delegation? | No, until a person says so. |
| What does Ship's deploy step do on the software template, and which channel does the product flywheel publish to first? | Nothing yet: only merge is wired, and deploy and publish answer "not wired". |
| Does Scout become its own persona with its own stage exit? | No, until premise-refusal rates show it earns one. |
| Is a quorum of approvers needed for items touching more than one domain? | No. One approver holds every grant. |
| Do measurements from the donor and finance areas ever feed Validate? | No. Validate reads public-side measurements only, until the finance and CRM modules define their read exclusions. |
| Are the managed-agent engine and a third host added? | Reserved, not designed. |
| Should lessons carry statuses (rejected, recurring, enforced by a check) and a cross-item view? | Not designed. |
| Is a native phone app needed? | No. The installable web app with push, and Zulip, serve "waiting on you". |

### Ledger

A full double-entry, fund-accounting general ledger, replacing the accounting system the organization rents.

**Three dimensions on every line: account × fund × function.** The functional-expense matrix that nonprofit accounting standards and the annual information return require falls out of a grouping, with no second set of books. A fund carries its net asset class (with or without donor restrictions), its kind of restriction, the portfolio it is bound to, and its assessment rate, which is zero for an unrestricted portfolio.

**Invariants, enforced in the database and nowhere else:**

1. An entry balances to zero at commit, in the functional currency and in each original currency.
2. Posted entries are append-only. The only transitions are draft → posted → reversed, and a correction is a reversing entry.
3. Posting refuses a date in a closed period. A soft close allows finance-admin adjustments only.
4. Entry numbers are gapless.
5. Every entry is audited, and a nightly export carries a hash chain over the entries, so history is tamper-evident for auditors.

Balances are always computed from the journal; there is no mutable balance column. No revaluation engine is included at first, on the assumption that the organization holds no material balances in other currencies, which is to be confirmed.

**Who may do what.** `admin` on `20-29` is the finance admin: the only role that posts entries, closes periods and sees ledger detail. An agent can draft a journal entry and can never post one.

**Workflows on the ledger.**

- **Restriction releases** are drafted with a picker of qualifying expenses; finance posts.
- **The monthly assessment** drafts one entry per assessed fund, safe to run twice for the same fund and period. Whether it is treated as expense or contra-revenue is decided with the audit firm.
- **Budget versus actual** is one join on identical dimension keys. It replaces the hand-kept reconciliation tables and the rolling budget spreadsheet. Every view shows budget, committed and actual on one row.
- **Online gifts** post automatically from a posting-rules table finance has approved. This is the one class of entry that posts without a person, and a nightly payout reconciliation cross-checks it.

**Moving from the current accounting system.** The chart of accounts, funds and functions are mapped from an export; opening balances are imported as entries that tie to the trial balance to the cent; then the two systems **run in parallel until sign-off**, with an automated mirror of the old system's entries and a monthly trial-balance comparison that must show zero difference. Cutover happens only with the audit firm's written comfort.

**Proven when:** generated postings either balance or are refused; an attempt to change a posted line fails at the database; the monthly difference against the old system is 0.00; a restore drill reproduces the trial balance.

Issue: #178 to #181 under epic #182 (rolling budget, the first slice); the general ledger itself under #245.

### Contracts

Memoranda of understanding, contracts and work orders move out of shared drives and become records with page bodies. The agreement text is the markdown, versioned like everything else, and a PDF is an output.

- **Agreements** have a kind (MOU, field contract, internal contract, vendor agreement), a counterparty, a total value, start and end dates, the fund and program their money belongs to, and a status from draft to executed, active, expired or terminated. An MOU can have contracts under it.
- **Work orders** sit under a contract with a number, a value, a scope and a list of deliverables with due dates and amounts.
- **Managing against full contract value.** Issuing a work order is refused when the issued work orders plus the new one would exceed the contract's total. Issuing records a **commitment** on the same account × fund × function dimensions as the ledger. A commitment is not a ledger entry; it is the "Committed" column in every budget view, and it releases to actual as invoices post.
- **Approval rides a workflow.** A work order passes a program-manager review and then a CFO review, each a stage whose exit needs a person. The intent is that the program-manager approval needs `editor` or higher on the owning program's area and the CFO approval needs `admin` on `20-29`. Today every gate decision needs `admin` on the workflow's own area (Workflow, "Gates, the ship rule and risk tiers"), so this depends on approver rules set per stage, which the Workflow module does not have yet. Before either person looks, a validator runs the work-order compliance checklist, and the reviewer sees its result.
- **Three-way match.** A partner invoice arrives by email or upload, is matched to its work order and deliverables, the program manager confirms delivery, and finance approval drafts the payable entry with the work order's dimensions. Payment releases the commitment. An invoice over the work order's remaining value, and delivery recorded before a work order was issued, are both refused by the database.
- **Signed copies** are the one kind of PDF that is a record, because they came from outside: stored with a hash, the signer and how it was signed. A nightly report lists executed contracts with no signed copy and work orders active past their contract's end. E-signature is an add-on decision.

**Moving from shared drives:** files are imported and their details extracted with an agent's help, each verified by the owning admin before the old folder is frozen.

**Proven when:** a work order over its contract's remaining value is refused; a compliant one flows through both approvals with each recorded; the checklist appears on the review; a matched invoice drafts the payable entry and releases the commitment.

Issue: #246.

### Expenses

Forward the receipt; an agent does the rest; a person decides.

- **Intake is an email forward.** A receipt sent to the expenses address is tied to the sender's person record, and its attachment is stored with a hash. A message to the platform's bot in chat, or a file dropped into the desktop app, enters the same pipeline. There is no form to fill in.
- **Extraction** reads vendor, date, amount, currency, tax, line items and payment method from the receipt. Every field is recorded in an **evidence ledger** as observed, inferred or assumed, so the reviewer sees which values were read and which were guessed. Duplicates are caught on vendor, date, amount and hash.
- **Allocation uses what the platform already knows**, which is why this belongs here and not in another subscription:
  - the submitter's calendar for that date and place, to the meeting, event or trip, to its project and program, to its fund, function and account;
  - Areas of Responsibility as the prior when the calendar is silent;
  - contracts, work orders and grants: a hotel during a grant-funded trip proposes that grant's fund;
  - the same person's earlier approved allocations for the same vendor and category, kept as a learning so guesses improve;
  - the resolved travel and expense policy: per-diem caps, receipt thresholds, disallowed categories, approval limits and mileage rates with effective dates, all policy-page data. A violation is flagged at submission, not found at month-end.
- The output is a proposed allocation, split where needed, with a confidence and a stated reason per line.
- **People review, in a workflow.** The submitter confirms or corrects, one click when the guess is right. The approver, their responsibility lead or finance for finance's own expenses, approves at a human gate. A policy-violating item cannot be approved without an override that is recorded.
- **Ledger.** Approval drafts one journal entry. Finance posts it under the normal rules. The agent drafts and can never post or approve.
- **Corporate cards** run the same pipeline from the other end: the card feed creates items that are already paid, receipts are matched to charges, and unmatched charges age on a report. Reimbursements to field partners route to partner invoices, because those carry contract and deliverable obligations.

Issue: #247.

### CRM & Giving

Contacts, gifts and acknowledgments, replacing the CRM the organization rents, with online giving connected directly.

- **Contacts** are people and organizations who give or might, with relationships between them: household, employee of, advises, trustee of, congregant of, spouse, assistant.
- **Online giving.** A verified payment event creates or updates the contact, creates the gift and posts its journal entry from the approved posting rules, within a minute. Payment details never touch the platform; it stores only the processor's tokens.
- **Acknowledgments** follow the tax authority's substantiation rules: a contemporaneous written acknowledgment for gifts at or above the threshold, a quid pro quo disclosure where goods or services were given, intangible-religious-benefits language, and a January batch of annual statements. Every gift carries its acknowledgment status.

**Soft credits are part of the gift, from the start.** The legal donor and the relationship donor are often different people: a donor-advised fund pays but the relationship is with the advisor; a foundation pays but a trustee championed it; an employer matches an employee's gift; a church remits a member's designated giving. Fund development runs on those numbers, and flattening them would destroy the organization's picture of its own donors.

Invariants, in the database:

1. **Exactly one hard credit per gift**: the legal donor, the only party who receives tax substantiation.
2. The hard credit equals the gift amount. A gift's revenue is recognized once.
3. Soft credits may overlap and may each equal the full gift. They are not a split. A 10,000 gift from a donor-advised fund can soft-credit the advisor and the solicitor for 10,000 each; both statements are true and neither is revenue.
4. **Soft credits have no ledger effect.** The journal entry comes from the hard credit alone. Allocation across funds is a split on the entry, a different concept.

**Every donor-facing report declares its credit basis** on its face: `hard` (financial truth, tying to the ledger to the cent) or `soft-inclusive` (relationship truth). Giving histories, lapsed-donor lists, major-donor tiers, campaign progress, and every chart or PDF from them carry the label. Soft-inclusive totals across donors deliberately exceed contributed revenue, and the view says so.

The hard credit receives the receipt with substantiation language. Soft-credited contacts receive a thank-you with no tax language. Known relationships **suggest** soft credits when a gift arrives; a suggestion stays one until a person confirms it.

**Access.** Gift amounts, giving history and donor notes are `restricted` to `40-49` and never leave the server.

**Moving from the current CRM:** contacts, gifts and soft credits import with their source ids kept. Cutover needs a reconciliation: hard-credit totals equal contributed revenue in the ledger to the cent, and no soft credit appears in any ledger total. After cutover, a nightly export keeps an archive in the old system's shape until fund development signs off.

Issue: #248.

### Grants

The grants pipeline, funder templates and grant reporting.

- **Pipeline.** A grant moves from prospect through application, award, reporting and close, related to the program or portfolio it funds through the cascade, never through a parallel program list.
- **Grant responses are a workflow.** A request for proposals arrives at intake; an agent drafts against the funder's template and the organization's writing style; a person reviews and submits. A draft whose claims are all marked confirmed, with sources, is reviewable in minutes.
- **Grant reporting** keeps the structure funders use: a set of questions per funder and a response per reporting period. The report is assembled from the same portfolio's impact model, its budget versus actual, and the consented stories that illustrate its programs in the period, so promised versus delivered is read, not rewritten.
- **Compliance** per grant: restricted spend within period, the submission calendar, and a flag when spend or milestones drift from the award's terms.

Issue: #249.

### Field Data

Field reporting and engagement data: where the work happens, with whom, and what came of it. It replaces the standalone field database and its separate lists of programs and portfolios.

- **Language engagements**: country, language, translation organization, sensitivity, population and cluster, the organizations involved and their roles, and a log of notes and communication.
- **Training events**: date, category, country, organization, participant counts and hours, related to a platform project and to its calendar event directly.
- **Translation outputs**: the per-language products of the work. The word "product" is kept for the product catalogue; these are translation outputs.
- **Field organizations**: partner organizations with their sensitivity and type.
- **Reference data** from outside sources is read-only and refreshed on a schedule.

Field programs and portfolios are the platform's program and portfolio pages. That one decision makes the impact rollup a join: event or engagement → program → portfolio → fund → grants and gifts → donors.

**Sensitivity is a matter of safety.** Engagements and organizations carry a sensitivity and a protected-country flag. A sensitive field record is read only by people with a grant on the field areas `60-79`, field-program admins and org admins. Sensitive details never appear in published pages or organization-wide views; only aggregates do. Sensitive records are excluded from device replicas by default (section 3, Desktop & Offline).

**Moving from the current field database:** a mapped import, verified by row counts and spot checks, after which the old database is frozen and its address redirects here. Existing agent lookups against it keep working through the platform's verbs.

**Proven when:** counts match the source; an impact rollup returns the same numbers as the current reports; a sensitive engagement is invisible to an account with no field grant.

Issue: #250.

### Impact

One impact model per portfolio.

- An **impact model** is a page, the narrative theory of change, plus structured metric definitions.
- An **impact metric** has a name, a unit, a direction, a target and a definition that is an approved, versioned query over platform data: training events, engagements, translation outputs, published products, stories.
- A **snapshot** is the value of a metric at a date. Metrics are evaluated nightly and appended as a time series, with a failure recorded per metric and never as a zero.

Because events, engagements and outputs relate to programs, portfolios and funds, each portfolio's impact sits beside its budget versus actual and its grants: impact, money and work on one page. That page is the grant-report assembler's data source. OKRs and impact metrics are the measures portfolio views roll up to; output counts such as issues closed stay on development views.

Issue: #251.

### Story Bank

One searchable body of field narrative, where every story carries its own permission to be told, and the system decides where it may appear.

**Sensitivity is an ordered ladder, and it is a permission, not a label.** Each level includes those below it:

| Level | May appear in |
|---|---|
| `internal` | Staff views inside the platform only |
| `private_circulation` | Named partners and donors: private pages behind sign-in, board packets, one-to-one funder communication |
| `newsletter` | Supporter mailings, printed reports and closed-list publications: published, not indexable |
| `public` | The open internet, indexed and quotable |

The publish flow, the newsletter and report generators and the grant-report assembler all read a story's level and **refuse** to render it into a channel above it. The check is a filter on the server, not an editorial habit. The failure it prevents is a well-meaning draft putting a named field worker in a protected country on the public web.

- **Created internal.** A story is `internal` when created and cannot be published until a person has recorded consent and set a level. No default makes anything public.
- **Lowering is always allowed** and sweeps the story out of every channel it reached. **Raising** needs the area admin and a recorded consent reference.
- **Consent and safety are fields:** who consented, when and in what form, with the signed release; when consent expires; whether the subject is anonymized; how names are used (real, pseudonym or none); how precise the location is (country, region or none); a photo release tracked apart from the text release; and a review date.
- **A ceiling from the field record.** A story about work in a sensitive engagement can never be more public than that engagement. Media carries its own level, so a story can be `public` while one photograph in it stays `internal`.
- **Tags are relations.** A story is related to its country, region and language, and to the programs, portfolios, projects, products, grants and training events it illustrates. That is what lets a grant report pull every consented, suitably levelled story for a portfolio's programs in the reporting period. Free-form themes are available on top and are never the join key.
- **Usage is recorded.** Every newsletter, grant report, web page and board packet a story appeared in is kept, so the same story is not sent to the same funder twice, overuse is visible, and **a withdrawal of consent can be traced to everywhere the story landed**.
- **Arrival.** Stories come through intake: email from the field, a message to the platform's bot, trip reports, extraction from meeting transcripts. An agent drafts the structure and proposes tags and links as suggestions; a person confirms consent and sets the level.

Stories keep their reserved home at `xx.96` in each area.

**Proven when:** a `newsletter` story cannot be rendered to a public address by any path, the agent verbs included; a story cannot be raised above its engagement's level; withdrawing consent lists every prior use.

**As built (#201).** An impact story is a gated page of type `impact_story`, filed under its area's `xx.96` home by its `jd_category`, with its country (ISO 3166-1 alpha-2), region (ISO 3166-2) and languages (BCP 47, which takes ISO 639-3 codes) as checked codes, the pages it illustrates by id and free-form themes. Its level, its consent record, the level of each file and every use are kept by the Story Bank module, never in the page, so no page save, an agent's included, can set or raise a level. Every rendering names a **render channel**: `platform` (staff screens behind sign-in, the reach of `internal`), `private_circulation`, `newsletter` or `public`. Staff screens read at `platform`; the markdown export, PDF of a page, binders, `render_pdf`, `read_page`, `search_pages` and `resolve_context` take a channel that defaults to `platform`. A story asked for above its level is refused (`story_above_channel`); a story embedded in a page, placed in a binder or reached through a context package is left out, and the embed says it is not cleared for this channel. A story shows in a wider channel only while its consent is neither withdrawn nor expired. Each file of a story carries its own level, `internal` until raised, and a file's level can be raised only with the photo release. Raising needs a person with `admin` on the story's area and a consent record with its release reference and day; lowering and withdrawing need anyone who may write the page. Withdrawing consent drops the story and its files to `internal` and lists every recorded use. Every export that includes a story, at any channel, and every agent read for a wider channel records a use with the story's version, the channel, the kind and the export or page. The consent record is restricted: readers of the story's area and org admins see who consented; an org viewer sees the level only. The Story Bank screen lists the stories a reader may read with level, consent state and review date; a story's page shows its level, consent, file levels and usage log with Raise, Lower, Record consent and Withdraw, each refusal shown in place. The ceiling from a sensitive field record is not built, since no field data is in the platform yet. Rules: ADR 0040.

**Story records and their expressions (ADR 0041).** The organization tells one story many times: a social post, a paragraph in the annual report, a newsletter article, a slide in a board deck. Each telling is linked to the one story, so the organization can see everywhere it talked about it.

- **The story record is the parent.** The `impact_story` page's title is the story's name, and its frontmatter holds when it happened (`occurred_on`, a whole day or none), where (`place`, short free text, beside the country and region codes), its languages and the programs it shows (`programs`, ids of program pages the writer may read; any other id is refused with `program_not_found`). Consent and level stay on the record. The page body is the staff summary and research notes, not a telling.
- **Each telling is an expression.** An expression has a title, a format (social post, newsletter article, annual report, web page, blog post, video, audio, presentation, grant report, board report, email, print, other), a venue ("Facebook", "2026 Annual Report"), the channel it reached or is meant for, a link, a language, the day it was told (none while drafted or planned), a short excerpt of at most 1,000 characters and never the whole document, and a status: `suggested`, `confirmed` or `retired`. A link must be `https` (`url_not_https` otherwise) and is stored normalised; one address appears once on a story. Native expressions, written in the platform, are reserved and not built.
- **Told above its level, or without consent, is recorded, never refused.** An expression on a channel above the story's level is stored and flagged "Told above its level"; one told on a day its consent did not cover (none recorded, not yet given, expired or withdrawn) is flagged "Told without consent". Flags show on the story page, as counts on the Story Bank and in `read_story`. Retiring keeps the row.
- **Agents research and collate over MCP.** `list_stories` finds a story the reader may read by program, country, a format told or not told, and title words, with counts and flags, so an agent finds a story before creating another. `write_page` creates and edits the record (an agent's lands suggested). `add_story_expression` links a telling, which lands `suggested` and is attributed to the agent; the same address on the same story answers the existing expression with `created: false`, so a rerun is safe. `update_story_expression` edits only an expression the agent added that is still suggested. `read_story` answers the record, the level, the consent state (the consent's reference and who consented only under the restricted read rule), every expression by format with its flags, and every recorded use. No verb confirms an expression, sets a level or records consent. Titles, venues and excerpts are outside text, listed as outside reads for any prompt that would use them.
- **People decide.** The story page shows the record (day, place, programs), a Story expressions section grouped by format, each with its title linking out (marked as leaving the platform), venue, channel, day, status and flags, and Add expression, Edit, Confirm (the Kindle human action) and Retire for anyone who may write the area. A person's added expression is confirmed at once. The Story Bank list shows each story's day, place (with how precisely it may be told outside the platform), programs, expression count, last told day and flag counts.
- **Where a story was told.** Every expression with a day told is a use: the story page's usage log lists both, and withdrawing consent answers with every expression (title, venue, channel, link, day) as well as every recorded use.
- **Place follows consent.** Outside the platform a story's place is never shown; its region only at `region` precision and its country at `region` or `country`; inside the platform staff see all of it.
- **Consent is judged by its interval and kept as history.** A consent is in effect from its start day up to, not including, its expiry day, and not on or after the day it was withdrawn; the same rule decides raising (a release starting later refuses with `consent_not_started`), rendering and flags. Every release and withdrawal is appended to a consent history, so a telling made under an original release stays unflagged after a renewal, and one told in the gap between them is flagged.
- **Media need the current photo release.** A raised photograph appears outside the platform only while the current consent still holds the photo release.
- **A stored PDF is rechecked.** An export records its channel and the version of each story it drew, taken from the read that drew it. Downloading it rechecks each story for that channel (consent in effect today and not withdrawn, the photo release for raised media, the level) and is refused in place with the reason when any fails, so a newsletter PDF stops being available once its story is withdrawn. A ready export and its story uses are committed together.
- **Even a staff print is a use.** A page's Print as PDF prints the page through the page exporter at `platform`, not the staff screen with its story and consent panels, and records a use, so it appears in the withdrawal report.

**Proven when:** a story record with a social post, an annual-report document and a newsletter article shows all three on its page and in `read_story`, grouped by format; an agent's expressions land suggested and a person confirms one; adding the same address twice answers the same id; no verb an agent holds confirms, sets a level or records consent; an expression above its level and one told after withdrawal are kept and flagged; a withdrawal lists every expression and use; a reader without a grant on the story's area sees none of it. A release starting tomorrow raises nothing; a renewal leaves an earlier telling unflagged; a withdrawn story's newsletter PDF is refused at download; a staff print of a story appears in the withdrawal report.

Issue: #201.

### Publishing

The public site is published from the platform as static pages. Content is not pushed into a separate content system.

- **Flow.** A page is marked for publishing; the area admin receives an approval task; on approval the page is rendered in the brand template and served; a publish log records exactly which version of which page is public. A preview is available behind sign-in before approval.
- **A person approves every publish.** No verb publishes, and no agent identity can approve one.
- **The public site has no dependency on the database**, so it stays up if the database is down.
- The existing site is frozen for its legacy paths, new paths are routed to the platform's site, and the old site is retired within a year.
- Publishing reads Story Bank levels and field sensitivity and refuses content above its channel.

**Proven when:** approving a page serves its rendered HTML at a public address, and the publish log matches the version served.

Issue: #252.

### Documents

One rendering service turns any page or view into a PDF, and later a DOCX, with its provenance on every sheet. Section 4.3 describes it.

Issue: #198 (PDF export), #197 (redline and appendix modes).

### Charts

Charts are a platform primitive: a declared chart spec that any page, dashboard, report or PDF embeds and that an agent can produce. Section 4.4 describes charts. This module also owns resources, measures and dashboards.

#### Measures and dashboards

A person asks an agent for a dashboard in plain words, and the agent builds everything behind it: what is measured, how the numbers are collected and stored, and how they are drawn. A person decides twice, to run the tool and to turn the result on; nothing else waits on them. The numbers then live in the platform's database, are collected on the platform's own schedule, and appear wherever the things they describe appear: on the dashboard that was asked for, on the page of each portfolio, program or project those things serve, in exports, and in the context every agent reads. Opening a dashboard needs no model call.

| Term | Meaning |
|---|---|
| Resource | A measured thing with a stable address, such as a website or a mobile app: a row of the built-in Resources collection, related to the pages it serves |
| Measure | A page that says how to measure a set of resources: the tool, the resources, the schedule, the values it keeps and the metrics worked out from them |
| Trial run | A measure's tool run once against a few of its resources, started by a person, so the agent and the person see real output before anything is kept |
| Measure run | One scheduled or requested run of an active measure over its resources |
| Observation | What one measure run recorded about one resource: its values, the tool's raw output and an outcome |
| Metric | A named figure worked out from observations by a closed set of rules, with a unit and, where a person chose one, a target |
| Dashboard | A page of panels over metrics, for one context |
| Panel | One declared display on a dashboard: a figure, bars, a table, a trend, a list or a status line |
| Report card | A dashboard a measure names to be shown on every page its resources serve, with that page as its context |

**Resources.** The Resources collection is built in. A row has a kind (website or mobile app), an address, an owner, the area it is filed in, and the relation **serves** to the portfolio, program and project pages it belongs to, kept as three relation properties (serves portfolios, serves programs, serves projects) and shown from the other side as a backlink. Product pages are not a target in the first version, since no collection lists them. A row is filed in the area of what it serves, not in the collection's own area, which every person can read. "Websites", a saved view of the websites, is built in, and is the view a measure of "the websites we maintain" names. A site can serve several pages, and a page can have several sites. An agent adds rows and relations with the row verbs; it asks the person for a site it cannot find and never guesses an address.

**Measures.** A measure is a page of type `measure`, filed in an area and versioned like any page. It declares:

- **the tool**: a runtime from a closed set (in the first version only `uvx`, a Python package from PyPI), a package pinned to an exact version, and a command given as a list of arguments in which only `{address}` and `{host}` are filled in, from the resource's row, once, inside the sandbox. There is no shell, and no other text from a row reaches the command;
- **the resources**: a saved view of the Resources collection, so a site added to that view is measured from the next run on;
- **the schedule**: daily, weekly, or monthly on a chosen day;
- **the values**: for each value kept, a key, a name, a type (number, percent, text, list of text, or yes or no), a unit, and where it is read in the tool's JSON output. A tool must print JSON; output that is not JSON is refused with a reason. A measure may also name a failure path, where the tool reports a failure while still exiting 0 (`/error` for `geo audit`, which prints a score of 0 with an error when it cannot fetch a site); an output that holds anything there but null, false or empty text is a failed observation;
- **the metrics** and **the report card** (below).

An agent writes a measure with `save_measure`, which takes these as typed fields described in the tool list, so the agent never writes frontmatter or YAML, and returns every problem it finds with the field it is in. The measure is saved `suggested`. A measure takes no credential in the first version, so it measures only what anyone on the internet can see. A measure that needs a key, such as app store downloads, waits until measures can use a credential by reference (ADR 0020).

**Two decisions are a person's.** Both are shown on the measure's page and on the Dashboards screen, which lists every dashboard and measure the reader may read with its state, and neither is a verb, so no agent can make either. They are platform commands, each checking the role on the measure's area.

1. **Run trial.** The page shows the package, its version, the exact command for each resource and the hosts the run may reach. A person with `admin` on the measure's area presses Run trial. It runs on up to three of the measure's resources and keeps only the trial's own record: the raw output, the hosts refused, the time taken, and the resolved dependency lock with its hashes. The agent reads the trial and writes the values and metrics against real output. Checking them re-reads the trial's output and needs no second run: a trial whose output is JSON counts even when values saved before it do not read, and `save_measure` names each value that does not read, and each output that reports a failure at the failure path, by resource.
2. **Activate.** The same role turns the measure `active` at the version they saw, once its values, metrics and failure path read the trial's output without error. Only the observations the activating admin may read are judged: at least one of them must be ok, and every ok one must read cleanly. When the tool is unchanged since the last activation, the newest run with output stands in for the trial. Activation fixes the lock, so every later run installs exactly what the trial ran; it schedules the measure and offers to make the measure's `suggested` dashboards active in the same step: the Activate control lists its report card and each dashboard whose panels name it, ticked, and makes the ticked ones active with it. A person with `editor` on a dashboard's area can also make it active on its own. A change to the tool, package, command or resources is a new version that returns to `suggested` and needs a new trial. A change to values, metrics or targets alone needs a new activation and no new trial.

**Runs.** A measure runs on the platform's scheduler, never through a repository, a committed results file or a GitHub workflow. Each run is a checkpointed job that starts a sandbox container with the internet off, installs the package once, measures each resource in its own step and stops the container when it ends. At most four runs hold a sandbox at once, trials and requested runs included. A trial or requested run that finds every slot taken waits, queued, and the minute job starts waiting runs, oldest first, as slots free and before any run that falls due; scheduled runs that find no slot stay due for the next minute, oldest first. A scheduled run whose job cannot be started is recorded as failed and is not counted as started, and its measure stays due, so the minute job tries again each minute for up to an hour after its time and then waits for its next one; measures on the same schedule start at different minutes of the hour after 06:00 UTC. A run measures at most 500 resources of its view. The container installs the locked packages from the package index and may then reach only the origin of the resource it is measuring and that origin's `www.` sibling (`example.org` and `www.example.org`), on the same port and over `https` only, so a resource's address is its canonical one, after its redirects; a plain `http` address is refused, as are private and internal addresses, and every refused host is recorded on the run. Each resource has a time limit of four minutes and an output limit of 1 MB. A run acts under the authority of the person who activated the measure. If they lose `admin` on its area, the measure pauses, says why on its page, and waits for an admin to activate it again; that admin presses Activate on the paused measure and becomes its activator. The first scheduled run starts within a minute of activation. Each resource's step reads that resource again under the activator's authority of that moment, and a resource they can no longer read is skipped and nothing is recorded for it. A resource whose step still fails after its retries is recorded as failed, with the reason that the tool failed, and the run goes on to the next resource; a run always closes from what it observed against the resources it set out to measure: ok only when every one of them was observed ok, failed when none was, and partial otherwise. A run belongs to the version of the measure that was active when it was asked for; once the measure is activated again, a run of the earlier version stops where it is, and the new activation is left running. A started run that makes no progress for an hour is closed as stopped, and a new trial can start; a run waiting for a slot is never closed this way. A person who edits or restores an active measure or dashboard, or an agent that saves one, returns it to `suggested`, and an active measure pauses, in the same save, until an admin activates it again. A person with `editor` on the measure's area can press Run now on an active measure, and an agent can ask for the same with `run_measure`; the two share one limit of a run an hour, counted from the last requested run.

**Observations.** A run records one observation per resource: the time, the measure version, the tool's version, the values, the raw output with its hash, and an outcome. A failed observation is kept with its reason from a closed set: timed out, the tool failed, the output was not JSON, the output did not fit the values, the site was unreachable, or a host was refused. An output that reports a failure at the measure's failure path is failed as a refused host when the run refused a host while measuring that resource, and as the tool failing otherwise, and its values are not kept. **A failed or missing observation is never turned into zero.** It is left out of every figure and counted in the coverage line ("8 of 9 sites scored, 1 timed out"). Observations are typed records in one table owned by the measures module, read through it: each dashboard panel offers them as a table and as CSV, a measure has a JSON route, and the verbs read them. A record collection over observations is later work. They take the measure's area and classification, and a reader sees one only if they may read both the measure and the resource. A trial's observations are kept too, and count only in a preview. Raw output is kept for 13 months, deleted by the nightly job; values are kept as long as the measure.

**Metrics.** A metric reads one value across resources and time by a rule from a closed set: latest, previous, change since previous, average, minimum, maximum, count meeting a condition, share meeting a condition, and the value over time. There is no formula language. A count meeting a condition has no unit and a share is a percentage, while each resource's reading keeps the value's unit. A score is never summed, across resources or across time. A person may set a target on a metric, such as 90 for a GEO score, and the target is part of the measure's version. When the tool reports a new scoring version, a trend shows the change as a break instead of joining the line.

**Dashboards.** A dashboard is a page of type `dashboard`, with a context and a markdown body that holds panels. An agent writes one with `save_dashboard`, giving the context and the panels as typed fields; the platform writes each panel into the body as a fenced `panel` block of YAML that names its kind, its measure, its metric or values and its options. Panels are validated on save, and a plain markdown reader shows them as text. Panels are a closed set:

| Panel | Shows |
|---|---|
| Figure | One metric for the context, with its coverage and, where set, its target |
| Bars | One metric per resource, highest first, with the target marked |
| Table | Several values per resource, each with its thresholds |
| Trend | A metric over time, one line per resource, with breaks marked |
| List | A text or list value per resource, collapsed by resource |
| Status | The last and next run, coverage, and each failure with its reason |

Every panel is drawn on the server with the platform's chart part and its figure, table and badge parts, offers its data as a table and as CSV, and states its source time. A trend's table and CSV hold every point it plots, with its resource, time, value and tool version. Panels are not yet drawn from the chart spec of section 4.4, which is now built (#199); they move onto it when a chart query reads observations, and until then a trend is drawn as one small line per resource rather than many lines on one chart. A dashboard is an Overview page. A value under its target or threshold is marked by a shape and words from the tokens, not by red, and a target line is never Kindle. In the first version every panel is native; a dashboard holds no custom HTML or script.

**Context.** A dashboard's context is saved configuration, one of four: the organization (every resource of a kind the reader may read), a page (the resources that serve it, optionally with its descendants, so a program shows its projects' sites), a named set of resources, or the page it is shown on, which a report card must have. A context holds at most 500 resources. A read never guesses context from a title, an address or where the dashboard is filed. A resource that serves two programs appears in each program's view and once in the organization's; program figures are never added to make an organization figure.

**Report cards: the same numbers wherever they belong.** A measure names one dashboard as its report card. Every portfolio, program or project page that one of the measure's resources serves shows that report card, once the measure and the card are both `active` and the measure's first run after activation has recorded, in a Measures section of its read view, on the page screen and on the collection row screen alike, without anyone editing the page. The `unfoldingword.org` project shows the GEO report card because the site's row serves it, and its program shows the same card over all its projects' sites when the card includes descendants. A page can also embed any dashboard by hand with `![[Dashboard title]]`; a dashboard whose context is "the page it is shown on" then takes the host page as its context, on screen, in `?format=pdf` and in exports. A page looks at no more than ten measures for its report cards. In the first version an export from the Exports screen or `render_pdf` prints a dashboard's panels and the dashboards embedded by hand, but not the Measures section of report cards, which only the page screen and `?format=pdf` show.

**Everywhere else.** Every other use reads the same functions:

- `?format=pdf` on a dashboard, or on a page with report cards, prints the panels as vector with their provenance (section 4.3);
- each dashboard and measure has a JSON route, and each panel a CSV;
- `read_metric`, `read_observations` and `read_measure_run` give an agent the figures, the rows and a run's record;
- `resolve_context` includes the latest metrics of the resources that serve an entity, so an agent working on the `unfoldingword.org` project sees its GEO score without being told.

**Access.** Context selects resources; it never grants access. Every read checks the dashboard page, the measure and each resource for the reader, and intersects before working anything out. The browser never receives rows to filter later. A report card the reader may not read is left off the page without a word, and a coverage line never reveals the identity or count of resources the reader cannot see. Revoking a grant takes effect on the next read, including a refresh, an export or a verb. A stored export, from the Exports screen or `render_pdf`, records every area its panels drew from beside the areas of its pages: each dashboard drawn, each measure read and each resource in the panels' context. Downloading it asks for read on all of them, so a person who loses any one of those areas, while still reading the dashboard, can no longer download the file.

**Agent authoring.** From one request, such as "a dashboard of the SEO and GEO score of every website we maintain, using `uvx --from geo-optimizer-skill==4.19.10 geo audit --url [url]`", an agent:

1. reads the Resources collection's "Websites" view with `read_view`, asks the person for any site it cannot find, adds rows with `create_row` in the area of what each serves, and relates each site to the pages it serves with `set_property`;
2. saves the measure with `save_measure`: runtime `uvx`, package `geo-optimizer-skill==4.19.10`, command `geo audit --url {address} --format json`, resources the "Websites" view, schedule monthly on the 1st;
3. after a person runs the trial, reads it with `read_measure_run` and saves the measure again with the values (the score out of 100 and its scoring version, each category's points as a percent of that category's maximum, the recommendations by category, and the tool's own error) and the metrics (latest score, with a target of 90 if the person confirms it; sites meeting the target; average score);
4. saves with `save_dashboard` the dashboard "Website GEO Scores", with the organization as its context: sites meeting the target and the average score as figures, score by site as bars, points lost by category as a table, score over time as a trend, suggested fixes as a list, and a status line; and the report card "GEO Report Card", with the page it is shown on as its context: the score, the categories, the trend and the top fixes;
5. checks both with `preview_dashboard`, which draws each panel from the trial's output and returns every validation error, and fixes what fails;
6. tells the person what it built, what it assumed, and that Activate is theirs.

The agent is any MCP client on the platform's `/mcp` surface, such as Claude Code; every step above is a verb whose schema the agent reads from the tool list.

**New Dashboard.** A person asks for a dashboard from **New Dashboard**, reached from the Dashboards screen: what it should show, in their own words, a name, a context (the whole organization, a portfolio, program or project they name in the request, or the page it is shown on), and a workflow among those they can add work to that has an active persona whose toolset holds both `save_measure` and `save_dashboard`. The request is filed as a knowledge page tagged `dashboard-request` in that workflow's area, holding the request, the context, the workflow it was filed for and how to build it, and is enqueued as an item in that workflow, titled "Dashboard request: <name>", for the agents that work it; the person lands on the item. There is no chat with the agent on the platform: the agent reads the item's page, follows the flow above, and asks the person on the item for what it cannot find. A person who can add work to no workflow, or to none with such a persona, is told why there is no form. An empty request, a missing name, an unknown context, a workflow not offered, an over-long field or a field sent twice is refused in place and enqueues nothing. Creating the page and enqueueing the item are two writes bound by the form's request id: sending the same form again makes no second page or item, and a refused enqueue keeps the request id on the form, so sending it again enqueues the page already made. A request id replayed with a different request or for a different workflow is refused, and the form starts again with a new one. Its pages are saved `suggested` and its writes are recorded as the agent's. The person's part is three actions at most: naming sites the agent could not find, Run trial, and Activate.

**Versions and frozen reports.** A dashboard is a page, so its history is the page's. A live dashboard is labelled live with its source time. A PDF states each panel's source time. A frozen report that pins the dashboard version, the context, the measure versions and the observations it drew, so it keeps its numbers after later runs, is later work.

**Proven when:** the request above, given to an agent on staging, gives a working dashboard after one trial and one activation, with no code change and no GitHub workflow; the `unfoldingword.org` project page shows the same score as the rollup without being edited; a site that times out shows as not scored, with its reason, and changes no average; a reader who can read one program's sites cannot learn another program's sites, scores or count through a dashboard, an embed, a report card, an export or a verb; a run cannot reach any host but the package index and the site it measures; a new scoring version shows as a break in the trend.

Issue: #189 (dashboards design), #199, #200, #260. Rules: ADR 0036.

### Dev

Software work, read from GitHub and planned on the platform. GitHub stays the source of truth for issue content; the platform never edits an issue's title or body.

- A GitHub App delivers repository, issue, pull request and milestone changes into a read model, and a nightly sweep repairs anything a webhook missed.
- The platform adds what GitHub lacks: sprints, epics, and links from an issue to a sprint, epic, project or product, through a label convention. Sprint views, burndown and epic rollups are reads over the read model. The only writes back are link labels and cross-reference comments.
- **How the platform's own software is developed** is part of the product, since agents write most of it:
  - a staged path, followed by people and agents alike, with a **risk tier** deciding how much review a change earns;
  - independent reviewers, different models with different lenses, whose findings are fixed or refuted with evidence and never ignored, and whose word is never last: only a person approves and merges;
  - mechanical gates: a change declares what it closes, what it risks and what it touched, and a gate that cannot be checked mechanically is not a gate;
  - each lane verifies its issue's premise against current code before building, because a wrong thing built correctly is still wrong;
  - ledger, access and infrastructure changes always take the full review.

The Workflow module is the mechanism that runs this path.

Issue: #253.

### Comms

Chat, meetings and calendars stay where they are. The platform integrates them and automates the correlation people do by hand.

- **Zulip: integrate, do not rebuild.** Each area already maps to a Zulip folder. A page links to its topic and back. Platform events post to the right channel through a bot, with no content beyond the link and one fixed sentence. A person who may edit the area can file a task, an intake item or an idea from chat by addressing the platform's bot, and it is linked to the topic's entity; it lands suggested, and nothing is decided from chat (ADR 0057). Only messages flagged as a decision or an action item are captured to the linked page; Zulip remains the record of conversation. A channel's members must be exactly the people who can read its area.
- **Zoom.** A finished meeting's recording is stored, and its transcript becomes a transcript page with an immutable, speaker-labelled body, both linked to the meeting.
- **Google Calendar.** Relevant calendars are mirrored into a read model keyed by event id. Creating a meeting page can create the calendar event; for scheduling, the calendar wins.
- **The correlation engine** runs over every ingested artifact:
  1. **Certain joins first:** meeting id ↔ calendar event ↔ meeting page ↔ agenda, attendees and the entity the meeting belongs to. Recurring meetings inherit their series' link. The common case needs no model.
  2. **Assisted linking second:** for what is left, an extraction reads the transcript against the entity index and proposes links with a confidence. High confidence links and records why; low confidence becomes an item for a person to review.
  3. **Action items** are extracted as suggested tasks with their owner, their source line and a due date if one was stated. They stay suggested until the owner or the organizer confirms.
  4. **The meeting page is assembled:** agenda, calendar details, attendees, recording, transcript, decisions, confirmed and suggested tasks.
- **A conversation with an agent is keyed to its entity or item, not to the channel**, so a thread started in chat can continue in the web app or through the MCP surface.

**As built (#254).** Comms is a declared module (`comms`, optional, depending on Core and Strategy) under Meetings in the sidebar, with three page types (`meeting` and `intake` open, `transcript` gated and fixed), twelve tables and eight verbs. Enablement per scope is still #195.

- **Topics.** A person who may edit a page's area links it to one topic in that area's mapped Zulip channel (`link_topic`, `unlink_topic`); a page topic holds no slash, so it never equals a workflow item topic, and it is unique per channel ignoring case. The page shows its topic and the topic gets the sentence "This topic is linked to a page." with the link.
- **Chat words.** In a page topic, a message that mentions the bot and starts with `task`, `intake`, `idea`, `decision`, `action` or `help` files a suggestion as the sender, re-minted from their Zulip address: `task` and `action` a suggested task (owner from `@**Name**` when exactly one area reader has that name, a stated due date), `intake` and `idea` a suggested intake page (`kind` request or idea), `decision` and `action` the line captured under `## Decisions` or `## Action items` of the linked page, as a review set when the page is gated. The sender needs edit on the area; a reader, an unknown address or an unlinked topic gets a fixed refusal sentence. Every reply is one fixed sentence and a link, never the message. On a workflow item topic every message, `approve` included, stays a comment, as before. A word counts only after a leading mention of the bot itself: a mention that carries a user id matches only the bot's id (`ZULIP_BOT_USER_ID`), and one without an id matches only the bot's exact name, so a message that starts by mentioning another person files nothing. Direct messages and a message in the wrong area's channel file nothing and get no reply. A retried delivery replays its filing. A capture that loses a race with an edit to the page is tried again, up to three times; if it still loses, no filing is written and the delivery is left unhandled, so the queue delivers it again. An `action` whose capture is refused still files its task and answers with both sentences. `chat_filings` keeps the message id and outcome, never the text; `help` and an unexpected writer refusal leave no filing.
- **Channel drift.** Each mapped channel's members are compared with the people who may read its area every night and when an area admin presses Check now. Names and addresses are shown only to area admins (Comms, Channels); everyone else and the Health indicator `zulip_channels` see counts. Nothing changes membership.
- **Calendars.** An area admin watches a Google calendar shared with the platform's service account; its events are mirrored by event id, private events never stored. A push marks the calendar for the minute job's incremental sync; the nightly job renews push channels and starts or resumes a full scan. A sync of a large calendar keeps its place: it saves its page cursor after every page, the next run carries on from there, and the minute job serves the least recently synced calendars first, so no calendar is starved. One calendar is synced by one run at a time. A push that arrives while a sync is running keeps the calendar marked. When a full scan has listed the whole calendar, events it no longer lists are withdrawn. An event that turns private is withdrawn too: its details, attendees and Zoom id are blanked, its meeting takes no new recording, an entity that came from its agenda link falls back to the calendar's default, and a meeting page title made from it becomes "Meeting" unless a person changed it. A recording or transcript already captured stays on the meeting page until a person retires it. An event made public again is mirrored in full (ADR 0062). Sync makes a meeting page, written as the calendar's watcher, for each timed event from 14 days back to 60 days ahead, and one page per event even when two syncs reach the same event at once: the page id comes from the event, and a meeting's calendar facts and entity change only under a lock on its row; a watcher who loses edit pauses the calendar, shown on Settings. Renewing a push channel opens and saves the new channel before stopping the old one, pushes on both are accepted while they overlap, and a renewal that fails keeps the old channel. Without `GOOGLE_CALENDAR_PUSH_URL` a calendar is watched with no push and stays current through the nightly pass. The Health indicator `calendar_sync` turns amber when a calendar has not synced in 24 hours, its last sync failed or it is paused.
- **New meeting.** A person with edit creates a meeting page with its agenda; with a watched calendar chosen, it also creates the calendar event and invites the guests by address (`create_meeting`), and the calendar's times win afterwards. A failed event can be retried (`retry_calendar_event`), which uses the calendar chosen when the meeting was created and invites the original attendees, both kept with the meeting (`meeting_creates`). The event's Google id comes from the meeting page id and the page id is written on the event, so when Google's answer to an insert is lost the platform reads the event back by that id instead of inserting again: a retry or a lost answer never makes a second event, and a sync that sees the event first joins it to the same meeting. Only the same person sending the identical request, while they can still read the page, replays a `create_meeting`; any other reuse of its page id answers `page_exists`.
- **Zoom.** A finished recording's webhook is verified at the edge; the platform re-reads Zoom, joins the recording to the one calendar event within two hours that carries its Zoom id (or makes a meeting page), streams each video and audio file to storage with its SHA-256 under a 4 GiB cap, and makes the transcript page once from the VTT with speakers mapped only to attendees whose full name matches. A recording that matches no meeting lists under Recordings with no meeting on Settings for the Zoom host or an org admin to attach (`attach_recording`). Attaching needs edit on the meeting's area and the recording's source, which is the Zoom host matched by address or an org admin; it moves every file of that Zoom meeting at once, and a recording that has joined a meeting is never moved to another. A copy for an attached recording goes ahead only while the person who attached it still holds the source. A failed copy can be retried. Each file is copied by one attempt at a time, under a lease of 35 minutes: only the attempt holding it stores the file, and a late attempt removes only what it wrote itself. A recording shows as stored, too large, failed or not set up; the meeting page plays a stored one through a route that checks read and serves byte ranges.
- **Joins.** A meeting's entity comes from an agenda link to a platform page, then its series, then the calendar's default entity; a person's choice (`set_meeting_entity`) is never replaced by an unattended join. Topic links do not yet join a meeting to an entity.
- **Assist.** A person with edit presses Suggest links and action items on a meeting (`request_meeting_assist`); only then does a model read the transcript, as the active `agent:correlator` persona and under that person's access. A link at 85 % or more is applied with its why and an Undo, and Undo reverses it only while it is still the link the run applied: once a person has set the entity, or a later suggestion was accepted, Undo is refused. 50–85 % waits on the Links screen for a person; below 50 % it is dropped. Action items become suggested tasks with the line's own text, an owner only when one attendee matches, and a due date only when stated. Before a link is proposed or applied, the run re-reads its target page as the requester under the meeting's lock, and skips a page they can no longer read. Each task and the record of the line it came from are written together, so a run that stops halfway or runs twice never leaves a task without its origin or makes it twice. Delegated assist is not built (CM-24).
- **Confirming tasks.** Only a person who holds edit and is an assignee or the meeting's organizer confirms a suggested task, by command, on the Suggested tasks screen or through the task's status cell; an unassigned one is confirmed after assigning yourself. Dismissing a suggestion needs the same person, by command or by the status cell, and a dismissed suggestion is reopened only by them, so dismissing and reopening never confirms a task. This holds for every suggested task, not only meeting ones.
- **The meeting page** shows the agenda, calendar facts with where each came from, attendees, the recording, a link to the transcript, decisions and the meeting's confirmed and suggested tasks, with Confirm shown only to a permitted confirmer. Times show in UTC with the meeting's zone. The entity is shown, not edited, in the rail; `set_meeting_entity` works by command.
- **The transcript page** has no edit action. Each line is numbered and linkable (`#line-N`); an editor who picks a line (`?line=N`) can suggest it as an action item or capture it as a decision on the meeting page.
- **Conversations.** A page's conversation is its comments, from the web, from MCP (`add_to_conversation`) and from a page topic in Zulip (a bot mention with no word), each turn showing a Chat, Web or MCP chip. A workflow item's thread stays its comment events. No turn announces a reply in the topic yet.
- **Screens.** Meetings (list, with a month view grouped by day), New Meeting, Links, Suggested Tasks, Intake, Channels and Settings, and a Suggested tasks for you figure on Home.
- **Agents** read meetings, transcripts and conversations, and suggest links (always pending), tasks (copied from a transcript line), intake items (always suggested) and conversation turns. No verb confirms, decides, undoes, requests assist, links a topic, watches a calendar, creates a meeting or posts to chat.
- **Not built:** delegated assist (CM-24); topic-link joins; an entity picker on the meeting page; an editable month grid; `conversation_reply` posts; retention and consent rules for recordings. Rules: ADR 0057 to ADR 0062.

**Requirements (CM)**

| ID | Requirement | Priority | Proven by |
|---|---|---|---|
| CM-1 | A page links to one Zulip topic in its area's channel and back; a page topic holds no slash, so it never takes a workflow item topic. | Must | `CM-1 link_topic refuses a topic with a slash or a taken topic`; `CM-1 a page topic is unique per channel ignoring case, and never holds a slash`; `CM-1 a page topic is one trimmed line with no slash, so it never takes a harness topic` |
| CM-2 | A platform post carries only a link and one fixed sentence from the closed registry. | Must | `CM-2 announce posts exactly sentence plus link` (Notifier contract, sim and platform adapters); `CM-2 every channel sentence key has fixed text` |
| CM-3 | Addressing the bot with `task`, `intake` or `idea` files a suggestion linked to the topic's page; the sender needs edit. | Must | `CM-3 task, intake and idea file suggestions linked to the topic page`; `a sender without edit is refused`; `CM-3 the bot knows exactly six words, approve not among them` |
| CM-4 | "approve" addressed to the bot is a comment and changes no gate; unknown senders, DMs and channel mismatches file nothing. | Must | `CM-4 approve addressed to the bot on an item topic is a comment and changes no gate`; `an unknown sender, a DM and a channel mismatch file nothing and get a fixed reply`; `CM-4 finds no word in approve, in a word not first, or without the bot mention`; `finds no word after another person's mention and matches the bot only by its id or own name` |
| CM-5 | `decision` and `action` lines are captured to the linked page, as a review set when the page is gated; no message text is stored elsewhere. | Must | `CM-5 decision appends on an open page and proposes a review set on a gated page`; `CM-5 a captured line goes under its section heading`; `CM-5 chat_filings, channel_checks and task_origins are append-only`; `action keeps its line when the page moves between read and write`; `decision keeps its line when the page moves between read and write`; `a capture that stays stale is retried by the queue and not recorded`; `an action whose capture is refused files the task and says so` |
| CM-6 | Channel members are compared with area readers nightly and on request; detail only for area admins; counts on Health; membership never changed. | Must | `CM-6 drift lists missing readers and extra members, and writes nothing to Zulip`; `CM-6 channel_checks rows only to area admins`; `CM-6 chat directory contract` (both adapters); `health zulip_channels shows counts only` |
| CM-7 | Zoom webhooks are signature-verified, stale ones refused, the challenge answered only after verification, and no download token queued. | Must | `CM-7 zoom delivery with a valid v0 signature is queued with download tokens redacted`; `CM-7 zoom delivery older than 300 s is refused stale_delivery`; `CM-7 url_validation is answered 200 only after the signature verifies`; `CM-7 an unsigned url_validation is refused, not answered` |
| CM-8 | Google Calendar pushes are token-verified and trigger an incremental sync. | Must | `CM-8 google push with the channel token is queued from headers`; `CM-8 google push with a wrong token is refused`; `a push sets dirty_since and the minute step syncs it`; `renewal saves the new channel before stopping the old one, and both are accepted during the overlap`; `a failed renewal keeps the old channel stored, live and accepted, and the next run renews it`; `a refused stop keeps the previous channel stored and its pushes accepted`; `two rotations racing leave one live channel and no orphan`; `unwatch stops the current and the previous channel and clears meeting_creates pointers` |
| CM-9 | A recording streams to storage under a 4 GiB cap, copied by one attempt at a time, and shows stored, too large, failed or not set up. | Must | `CM-9 a recording streams to R2 with sha256, over the cap is too_large, no binding is not_wired`; `CM-9 recording store contract` (R2 bucket and memory); `CM-9 a stored recording cannot change state`; `CM-9 zoom recordings contract` (API client and memory); `CM-9 a second run does not copy a recording another run holds`; `an attempt whose lease expired cannot publish or delete the winner`; `two claims on separate connections, one wins` |
| CM-10 | A transcript page's body and type are refused any change by the database. | Must | `CM-10 transcript body and type refuse change (23514, pages_transcript_body_fixed)`; `CM-10 ordinary create and edit refuse a transcript`; `the transcript page has no edit action` |
| CM-11 | Watched calendars mirror into a read model by event id; private events are never stored, and one that turns private is withdrawn; a complete full scan withdraws what the calendar no longer lists; a sync resumes where it stopped and runs once per calendar at a time; failures are shown. | Must | `CM-11 an incremental sync mirrors events by id and skips private events`; `a 410 clears the token and triggers a full sync`; `records not_wired when Google is not configured, and a refusal in place`; `CM-11 calendar contract` (API client and memory); `an event that turns private withdraws its join keys, attendees and derived title`; `a full scan after a 410 withdraws events missing from the complete list`; `a partial full scan withdraws nothing until it completes`; `a calendar over 40 pages resumes across runs and advances its token`; `a second walker on a claimed source is busy and moves nothing`; `a push between the final list response and recordSync keeps the source dirty` |
| CM-12 | Creating a meeting can create its calendar event; calendar times win. | Should | `CM-12 create_meeting creates the calendar event and calendar times win`; `create_meeting refuses an unwatched calendar, records not_wired, and retry_calendar_event recovers`; `a lost calendar answer is reconciled by id: one Google event, one calendar_events row, calendar_create created`; `a lost answer that sync sees first joins the existing meeting, and a retry adds nothing`; `a retry racing a lost create answer leaves calendar_create created`; `retry_calendar_event uses the chosen calendar and the original attendees`; `a create interrupted after the meeting row resumes its calendar step on replay`; `create_meeting replays only the same person identical request and refuses any other reuse of the page id`; `a sync-made meeting page id used in create_meeting answers page_exists` |
| CM-13 | Certain joins (event, Zoom id, agenda link, series, calendar default) link meetings and entities with no model; one event makes one meeting page; a recording is attached only by its source's authority and never moved once joined. Topic-link joins are not built. | Must | `CM-13 a zoom recording joins its event by zoom id within two hours, and not when two events match`; `prefers an agenda link, then the series, then the calendar default`; `never replaces an entity a person set, nor writes what is already there`; `F4 a calendar refresh waits for a person entity write in flight and keeps it`; `F10 a sync and a recording that both find no meeting converge on one meeting page`; `attach_recording needs the Zoom host or an org admin: an editor of another area cannot attach an unmatched recording to their own meeting`; `two attach_recording requests for one Zoom meeting to two meetings: one wins, the other is refused and starts no run`; `an attached meeting is trusted only while its attacher is the host or an org admin and still writes the area` |
| CM-14 | Model work runs only on a person's request. | Must | `CM-14 only request_meeting_assist starts the run`; `CM-14 only the assist files and the Worker entry import a model step`; `#254 CM-14 model steps over a meeting run only from MeetingAssistRun` (dependency-cruiser rules) |
| CM-15 | At 85 % or more a link applies with its why and an Undo; 50–85 % waits for review; an agent's proposal always waits. | Must | `CM-15 at 8500 bp the link applies with why and engine, below it waits, below 5000 it drops`; `an agent's suggest_meeting_link is always pending`; `CM-15 refuses a link decided by an agent`; `undo_meeting_link undoes an applied link and clears the entity`; `undo_meeting_link refuses once a person has set the meeting entity since the run applied it`; `undo_meeting_link refuses after a later accepted suggestion for the same entity`; `undo_meeting_link waits on the meeting lock and refuses after a concurrent person change`; `an assist link whose target the requester lost access to between finding and applying is neither proposed nor applied`; `the same assist link applies while the requester can still read its target`; `apply_links waits on the meeting lock and reads the entity a person set meanwhile, so the link only waits` |
| CM-16 | Action items are suggested tasks with owner, source line and stated due date, each written with its origin. | Must | `CM-16 action items become suggested tasks with the excerpt copied from the line`; `CM-16 action items keep the excerpt copied from the line, never the model text`; `an owner outside the attendees is null`; `a failed origin write leaves no task and the replay records both` |
| CM-17 | Only a person holding edit who is an assignee or the organizer confirms a suggested task. | Must | `CM-17 an editor who is neither assignee nor organizer cannot confirm, by command or by status cell`; `CM-17 confirm_task by route accepts only an assignee or the organizer`; `an agent never confirms`; `an editor cannot add themselves to a suggested task someone else holds`; `dismissing a suggestion needs an assignee or the organizer by command and by status cell`; `a suggestion dismissed by command is not confirmed by a stranger reopening it`; `a suggestion dismissed by status cell is not confirmed by a stranger reopening it`; `an ordinary dismissed task still reopens for any editor` |
| CM-18 | The meeting page shows agenda, calendar details, attendees, recording, transcript, decisions and tasks. | Must | `CM-18 the meeting page shows agenda, calendar facts with provenance, attendees, recording, transcript, decisions and tasks`; `CM-18 the meeting record gathers agenda decisions, calendar facts, attendees, recording, transcript and entity` |
| CM-19 | Chat, transcript and calendar text are untrusted in every prompt. | Must | `CM-19 transcript, calendar and candidate text reach the link prompt only through untrusted`; `CM-19 the actions prompt fences the transcript and names attendees outside it`; the untrusted-content check (`tools/architecture/untrusted-content.test.ts`) |
| CM-20 | A page's conversation continues across chat, web and MCP; a workflow item's thread stays its comments. | Should | `CM-20 pages the turns in order with their surface and hides them from non-readers`; `a comment from zulip is idempotent on its message id`; `a page topic resolves after a harness topic`; `file_intake lands suggested and a conversation turn is via mcp`; `each turn on page comments shows a via chip: Chat, Web or MCP` |
| CM-21 | No Comms test needs a live account. | Must | `CM-21 no Comms test or helper calls the network, and every Zoom, Google or Zulip client it builds runs on a fake` (`tools/architecture/comms-no-live-account.test.ts`); `DX-8 no test, helper or scenario needs a live account or a secret` (`tools/architecture/no-live-account.test.ts`), with the Zoom, Google and Zulip fakes under `apps/uw-platform/comms/testing/` |
| CM-22 | Comms is declared in the module registry (enablement #195). | Must | `CM-22 declares comms with its twelve tables, three page types and eight verbs, optional` |
| CM-23 | Intake items and ideas are filed suggested and confirmed by a person. | Must | `CM-23 fileIntake creates a suggested intake page and confirm_page moves it on`; `CM-23 an intake item defaults to a request with no entity`; `intake lists suggested intake pages by kind, with confirm in the panel` |
| CM-24 | Delegated (unattended) assisted linking. | Should (deferred) | Not built: a delegation needs a workflow (ADR 0059). `CM-24 delegated assist is not built: an agent acting for a writer starts no run` guards that no agent starts it. |

**Proven when:** a recording of a meeting on a watched calendar lands on that meeting's page with its transcript, no model involved; Suggest links and action items, pressed by an editor, applies a confident link with Undo, queues a doubtful one and suggests tasks only their owners or the organizer confirm; `@bot task` in a linked topic files a suggested task and `@bot approve` on an item topic changes nothing; a channel with a member who cannot read the area shows the difference to its area admin and only a count to anyone else; and no test reaches Zoom, Google or Zulip.

Issue: #254. Rules: ADR 0057, ADR 0058, ADR 0059, ADR 0060, ADR 0061, ADR 0062.

### Desktop & Offline

People keep working where the connection is poor or gone. Field staff in low-connectivity countries are the driving case. The installable web app is the first replica: it keeps a local copy and works offline in the browser (ADR 0067). The desktop app, for Windows, macOS and Linux, is the second: it shows the live platform in its own window, keeps its copy on the computer and shows the offline screens from it when the platform cannot be reached, can hold a sensitive area an area admin allows, and can keep a folder of markdown files (ADR 0068, ADR 0069).

- **A local replica, scoped to what offline makes sense for.** A replica holds pages, tasks and their comments, collections with their properties, the area categories, and people's names. Directory, project and calendar read models are to be cached read-only. **Ledger, gift and CRM data never sync**: money data does not belong on laptops in sensitive countries, and those screens need a connection.
- **The copy follows the person.** Every browser and desktop app syncs, with no step to turn it on. It holds pages and tasks from the areas of the pages its person viewed in the last 30 days, their favourite pages and their open tasks, at most 20 areas. Collections and categories come from every area they may read.
- **Access applies at every sync.** A replica holds only what its person can read now. When the person's grants change (a grant added, removed, demoted or expired), or a property's classification, rule or source changes, in what can shape the rows this copy may hold, the next sync starts the copy over under the new access. The changes waiting to be sent are kept. An area the person's browsing no longer brings in is dropped on the next sync. An area they may no longer read also loses its categories, and losing the directory area `00-09` removes people's names.
- **A copy belongs to one person.** A copy is tied to the person who registered it. If someone else signs in on the same browser, the server refuses to sync the old copy, and the browser erases it, with its waiting changes, then starts a copy for the person now signed in. Waiting changes are never sent as someone else. When the browser has seen the old session end and a page then loads online, the copy is hidden offline until a sync shows whose it is. Signing out sends any waiting changes the connection allows, then erases the copy, and no sync can bring it back while the sign-out is on its way.
- **The sync protocol sends only what the schema allows** (section 2.4). A `never` row is not filtered by a client that could be altered; it is never sent.
- **Replicas are registered.** Each browser that syncs is a registered replica, which its person can revoke, and an org admin can revoke anyone's. Revoking is final for that browser: its next sync erases the copy, and it never registers again on its own. A new copy needs a sign-in that began after the revocation, so the status line asks the person to sign out and sign in again. The person's other browsers keep syncing. A replica that has not synced for 30 days is erased, unsent changes included, so a lost phone or laptop stops holding current data even if nobody reports it. The browser erases such a copy before it draws any offline screen or keeps any offline change, not only at the next sync. The person is warned from day 25. People's names are hidden 7 days after the last sync. A desktop replica is not checked for disk encryption before it registers or holds a sensitive area: that check is deferred by owner ruling while the app is in testing, and can be added later.
- **Sensitive field records never reach a browser, and reach a desktop only through a sensitive hold.** A browser holds no area in `60-79`, and no replica is sent a property classified sensitive. On the desktop, a person who has synced once may ask in Settings for one sensitive area they can read, with a reason. An admin of that area or an org admin, other than the person, grants it on the access screen with an end date at most 90 days away, or an admin of that area or an org admin declines it. An admin of the area who asked for it may decline it, never grant it. The person, the area's admins and org admins can revoke it. While a hold lasts, that desktop replica holds the area as it holds any other, outside the 20-area cap. Every request, decision, revocation and expiry is audited, and so is every pull that sends rows from a held area, with the count. The copy's seal falls no later than the hold's end, and the app drops the area at the end even with no connection. Revoking or sealing the replica revokes its holds. The quarterly access review will list every device holding one.
- **The desktop app.** Its window shows the live platform: the platform's own pages, with everything the web site does. When a page cannot reach the platform, the window shows the same path drawn from the copy, and the status line says so; it goes back to the live page when the platform answers, unless the person has typed something in the copy that is not saved. The copy draws the offline screens below; a path they do not cover says it needs a connection. A live page reaches no desktop command. Only the app's own page syncs, keeps the copy and the folder, and talks to the platform, through a fixed list of sync and page and collection command routes, with the live page's Access session. Signing in happens inside the window. If Google refuses to sign in there, the app remembers that for this computer and signs in through the system browser instead, then carries on in the window. Inside the app the platform's service worker does not run, and while the app knows it is offline a live form that writes is held with its text in place. Settings, the reconnect review and signing out are the app's own screens, reached from the menu or from the platform's own links. Signing out lists what would be lost, the changes not sent and the folder's files, and erases the copy and the files only when the person confirms; keeping working erases nothing. The app opens at the page it last showed. It registers as "Desktop on" the computer's name, without a trailing `.local`, syncs when the connection returns and every few minutes, and checks the seal and the holds at launch and every minute. Each sync declares the protocol the app speaks; when the platform speaks another, the app says it needs an update and stops syncing, and keeps its copy. On the web, `/desktop` is a short page about the app, reached by its address. Builds are not signed and do not update themselves.
- **Honest offline screens.** Offline, the app shows its home, the wiki, pages, collections and tasks from the replica. Any other screen says it needs a connection, and a screen backed by `never` data shows "requires connectivity". It never shows an empty table or a stale number: a stale trial balance is worse than none. A collection shows every row with its properties, but not its saved views, and says so.
- **Offline capture.** Offline, a person can edit a page in a plain markdown text area, write a new page as a draft, comment on a page, and create, edit and comment on tasks. Live shared drafts stay online. Each change is kept on the device and sent when the connection returns; submitting stays online-only. The device keeps only what it can check:
  - a page edit, for a page on the device in a held area that is not sensitive, changing only the title and body;
  - a new page, as a draft of a type that can be made offline, in a held area outside `60-79`, with no parent or a parent on the device;
  - a comment on a page or task on the device;
  - a task edit of the title, status, due date or description, or a tick on its checklist, only where the device holds that field (the description, for a tick);
  - a new task in a held area outside `60-79`, with a title, and a status, due date or description only where the device already holds that field for tasks in that area.

  Collection and property definitions are never changed offline. Anything else says "This needs a connection", and nothing is kept on the device.
- **A reconnect review, not a mystery merge.** A change that does not conflict is sent automatically. A conflict is the same page's title or body, or the same task property, changed on both sides to different values. It waits on the reconnect review, which shows what changed on each side and a proposed merge for the person to save or discard. Nothing is merged silently. An offline edit is compared with what its form showed when it was drawn, not with the copy when it was sent, so a sync in the background cannot hide a conflict. A task edit carries the value the form showed, and the server checks it in the same transaction as the write; if the task has moved on, the edit waits on the review. Saving a chosen version of a page changes only its title and body, and keeps the page's current slug, parent, frontmatter and status.
- **One line of status.** The top bar says whether the copy is up to date, syncing, offline with changes waiting, holding changes that need the person, signed out, hidden until a sync shows whose it is, removed from this device, in need of an app update, refused by the platform with the plain reason, or how soon an unsynced copy will be erased. Times are in the computer's own time zone.
- **A markdown folder, optionally, on the desktop.** It is off until the person picks a folder in Settings, with the system's folder dialog or by typing its path, where a leading `~` is the home folder. A folder that holds only system files such as `.DS_Store`, `Thumbs.db` or `desktop.ini` counts as empty, and those files go with the area folder the app removes. A refused folder is explained next to the field. The app then keeps one plain markdown file per page of the areas the copy holds, outside `60-79`, at `<area>/<slug>.md`, so Obsidian, Claude Code or any local tool can read and edit the pages offline. A file is a frontmatter block, holding `uw_id`, `uw_version`, `title` and the page's frontmatter, then the page's markdown. The title is the `title` key. The app rewrites the files after each sync and each edit made in the app, moves a file when the page is renamed or moves area, and deletes it when the page leaves the copy.
  - The app keeps a record, in the copy's own database, of each file it wrote: its path, page, area, version and exact text. The record outlives an app update that rebuilds the copy.
  - If the chosen folder is unavailable when the copy is erased or an area purged (a drive that is not plugged in, or is unplugged while the app runs, for example), the app says the files could not all be deleted and keeps the path of each file to delete, for that folder. It deletes them at the next launch that finds the folder, or when the person chooses that folder again. Choosing another folder instead keeps those paths, for that folder, with the recorded text of any other file the app wrote there, and the app says the old files are still there. If the person chooses that folder again, an edit made in one of those files, before or after the folder became unavailable, is kept and sent; the other files are brought up to date; and the files of pages the copy no longer holds are deleted after the next sync. Erasing the copy or purging an area meanwhile marks the matching files there for deletion.
  - A change to a file's title or body becomes one waiting page edit, about a second after the last save, through the same checks as an offline form. Its base is the version and text the app last wrote to that file, so an edit made before a pull brought a newer version is held for review on reconnect rather than sent over it; later changes replace the waiting edit while it has never been sent. Once the app has tried to send a change, its text and request id never change, because the platform may already have taken it with the answer lost; a later change of the file is queued as a new edit on top of it, so both are sent in order and the later text wins. If the earlier edit is held or discarded instead of sent, the later one is checked against the page as it was before both, so a colleague's change made meanwhile is held for review rather than overwritten. While the earlier edit is held for any reason but a conflict (the platform refused its frontmatter, or the person may not edit the page), the later one is not sent, since it carries the refused text; it waits until that edit is retried, saved or discarded. A file that still holds what the app wrote is not an edit. A changed file the app has no record of writing is kept as it is, with a note, and not sent. A changed id, version or other frontmatter is put back.
  - A new file in an area's folder becomes a new draft page in that area. A deleted or renamed page file is put back, with a note in Settings.
  - A pull never overwrites a file whose edit is not sent yet, nor a file the app did not write. A file kept back with a note is looked at again after every sync, and so is a changed file whose page a rebuilt copy has not pulled yet; a file kept back because an earlier edit waits for review goes to review itself once that one is settled. A file is deleted when its page leaves the copy, after a sync that finished, even if its change could not be saved; a change not sent is then lost, with a note naming the file. Before a rebuilt copy's first sync finishes, its files are left as they are. A sync that stops at its round limit while the platform still has more to send has not finished: no file is deleted on its account, and the next sync carries on from where it stopped.
  - A held sensitive area is never written to the folder. Erasing, purging, sealing or revoking the copy, and signing out, delete every file the record lists, whatever it now holds, and keep files the app never wrote; a file that could not be deleted is reported in Settings and tried again later. Collections are not written.
  - Edits made in the folder are sent as the signed-in person, whoever or whatever made them (open question 34).
- **A second offline edit of the same page.** It folds into the page's edit that has not been sent, or, once that edit has been tried, is queued after it, so one reconnect sends the newest text with no conflict with the person's own first edit. An edit made from an older view than the waiting edit is recorded on its own and held for review. The copy shows the newest unsent text and says it waits to be sent, or, for an edit held for review, that it was not sent and waits in Reconnect Review. Once an edit is sent, its page's file shows the version the platform now has, even before the next pull brings it back.
- **Leaving the desktop copy for the live page.** While the platform answers, every copy screen in the desktop app (any copy page, Settings, Reconnect Review, the page shown after Keep working on the sign-out screen) offers "Go to the live page" in its status line; while the platform does not answer it is hidden, and after the shell draws a screen it shows only once a sync has reached the platform again. With unsaved text in the copy, the button asks first, in the status line: Keep editing returns to the text, and Discard and go live drops it and shows the live page. A reply from something in front of the platform (a proxy's server error) does not count as the platform answering. Reconnect Review has a Back, as Settings does; Back on a screen reached by a link inside the copy returns to the copy page it came from. Back, and a link from Settings or the sign-out screen that leaves for the live page, ask the same way first when the copy holds unsaved text (Discard and go back, Discard and leave). The account card of the copy says what the status line says, in the same words, on the desktop and in the browser's offline screens, and follows it as it changes on the desktop. The sign-out screen names each unsent change as Reconnect Review does ("Edit to Trip report"). The copy shows its times (a page's last update, a comment, when a change was recorded, a hold's end) in the computer's local time, as the status line does.
- **Not built:** a screen that lists a person's replicas (the sync API lists and revokes them); copy pages identical in frame and layout to the live pages, and the Desktop & Offline navigation item on the web (left for a follow-up); a disk encryption check on the desktop (deferred by owner ruling); signed desktop builds and automatic updates (open question 35); the quarterly access review's list of devices holding a sensitive area; sensitive properties on a held area (open question 36).
- **Known limits.** Revoking a copy does not end the person's Cloudflare Access sessions; that needs Cloudflare's API and is not done. So a revoked browser whose identity provider session is still live (a Google sign-in, for example) may sign in again without typing a password and start a new copy. If a different person signs in before the browser has seen the old session end, the old copy can still be shown offline until the first sync, which erases it. Signing out while offline drops the changes still waiting, with no warning. A person whose other browser signed in before a revocation must sign out and in on that browser before it can register a new copy (after a seal, an erasure, or as a fresh copy). Any change in grants or property rules within what the copy may hold makes that copy download again once, and every copy made before migration `0117` downloads again once.
  - On the desktop, the copy is a SQLite file that is erased securely but not encrypted, and a held sensitive area sits on the disk unencrypted until its hold ends. Google sign-in inside the window, the platform accepting the live page's Access session from the app, and the system-browser sign-in have been tested only against a stand-in for Access, and only on Linux. A write a live page makes by script rather than by a form (a checklist tick, a board drop, a file upload, the draft editor's autosave) is not held offline and fails with a general error. Unsigned builds are warned about by macOS and Windows. An app update that changes how the copy is stored downloads the copy again once, keeping the waiting changes and the date by which an unsynced copy is erased.

Offline eligibility by kind of data:

| Data | Classification | Offline |
|---|---|---|
| Wiki, runbooks, templates, charters, decisions, learnings, skills, tasks, drafts | internal | `sync` |
| Collections and their properties, and the area categories | internal | `sync`; read-only offline |
| People's names, for assignees and authors | internal | `cache_readonly`; hidden 7 days after the last sync |
| Directory, project and program read models | internal | `cache_readonly` |
| Ledger, budgets, funds, contracts, work orders, expenses | restricted (`20-29`) | `never` |
| Contacts, gifts, soft credits, giving history, donor notes | restricted (`40-49`) | `never` |
| Sensitive engagements and field organizations in protected countries | sensitive (`60-79`) | `never` in a browser; on a desktop, only an area under a live sensitive hold, with sensitive properties still left out |
| Story Bank entries: impact stories, their levels, consent records, file levels, expressions and uses | per story; consent records restricted | `never` as built; an `internal` story may sync once the manifest can read a story's level |
| Credentials, security incidents, access grants, audit logs | restricted or sensitive | `never` |

**Requirements (OF)**

| ID | Requirement | Priority | Proven by |
|---|---|---|---|
| OF-1 | The sync manifest holds no `never` table or page type, and nothing classified restricted or sensitive. | Must | `OF-1 the manifest lists no never table and no never page type`; `OF-1 every sync table that a restricted or sensitive classification names is absent` |
| OF-2 | The sync path serves only the sync tables, each with its declared eligibility; a request for any other table is refused for every principal. | Must | `OF-2 a request for a never table through the sync path is refused for every principal`; `OF-2 a pull naming a never table is refused, and a reply carries only sync tables` |
| OF-3 | A replica is sent only rows of areas its person may hold, without withheld or sensitive properties. | Must | `OF-3 a reader is sent only rows of areas it may read, without withheld properties`; `OF-3 a reader is sent no collection, property or category of an area it may not hold, and no sensitive property` |
| OF-4 | A revoked grant leaves nothing of its area after the next sync: no page, task or category, and for `00-09` no person's name. | Must | `OF-4 revoking a grant makes the next pull start the replica over without the area`; `OF-4 purges pages, categories and the person directory once the grants to them are revoked`; `OF-4 keeps the person directory when interest in its area lapses but the grant stays`; `purges people and categories in the same sync once their area is no longer readable` |
| OF-5 | A replica past its offline age is sealed and sent nothing, and the browser erases it before any offline screen or change reads it. | Must | `OF-5 a replica past its offline age is sealed and sent nothing`; `erases meta, rows and outbox of an expired copy and says so`; `still erases the kept outbox once the deadline of its last sync passes`; `erases an exported page past its deadline after the local schema changed`; `erases the rows and outbox on a fresh worker answering an offline navigation with no sync message` |
| OF-6 | No change is lost to a transaction still open during a sync. | Must | `OF-6 a change committed by a transaction that was in flight during a pull is delivered by a later pull` |
| OF-7 | A revoked replica is sent nothing; its browser erases the copy, never registers again on its own, and registers a new copy only from a session that began after the revocation, while the person's other copies keep syncing. | Must | `OF-7 a revoked replica is sent nothing`; `OF-7 stops a revoked copy for good while the person’s other copy keeps syncing`; `OF-7 refuses to register a copy from a session that began before one of the person’s copies was revoked`; `OF-7 lets a revoked browser start a new copy only from a session that began after the revocation`; `makes no registration for a revoked copy, however often it syncs` |
| OF-8 | The areas a replica holds follow its person's page views, favourites and tasks, and never include a sensitive area. | Must | `OF-8 held areas follow the person’s page views, favourites and tasks, and never include a sensitive area` |
| OF-9 | Only a person's own login syncs; an agent or a service token is refused. | Must | `OF-9 an agent or service-token principal is refused on every route` |
| OF-10 | While offline sync is switched off, every sync route answers `not_wired`. | Must | `OF-10 the flag off answers not_wired on every route` |
| OF-11 | A copy belongs to one person: its waiting changes are never sent as another person, a sync refused because the copy is someone else's erases it, and signing out erases it. | Must | `OF-11 erases one person’s copy before another person signed in on the same browser gets theirs`; `erases the other person’s copy and outbox when the server refuses its pull, then registers for whoever is signed in`; `hides the rows offline after someone signs in again, until a pull shows the copy is theirs`; `erases meta, rows and outbox, then lets the logout through`; `starts no sync while the logout is on its way, so the copy cannot come back`; `is never sent as another person who signs in after the update`; `never sends its outbox as another person who signs in`; `never sends the previous person’s unimported file edit as another person` |
| OF-12 | A change in the person's grants, or in a property's classification, rule or source, that can shape the copy's rows makes the next pull start the copy over, until it holds nothing; a change outside that scope does not. | Must | `re-sends a held task without a field the person lost by demotion to viewer`; `re-sends a held task without a property newly classified sensitive`; `re-sends a page without a field whose steward grant was removed`; `keeps answering resync until the replica starts over`; `stays incremental when grants change only in areas it can never hold` |
| OF-13 | Offline, a device keeps only a change it may keep; any other change is refused with nothing stored. | Must | `records nothing in an area not held, a sensitive area, or with fields a device does not edit`; `records nothing for a task field a device does not edit, another collection, or a withheld field`; `records nothing for a new task field this device is not shown in that area`; `says a connection is needed, records nothing, and neither syncs nor moves on` |
| OF-14 | An offline edit is checked against what its form showed, a task edit's expected value is checked on the server in the same transaction as the write, and saving a reviewed page changes only its title and body. | Must | `holds a page edit for review when a background sync replaced the page while the person typed`; `holds a task edit for review, and does not undo a field someone else changed meanwhile`; `refuses a value whose expected base another edit already changed, and keeps that edit`; `keeps the slug, parent, frontmatter and status the page has now, and changes only title and body` |
| OF-15 | A browser replica never holds a sensitive area, even with a hold row. | Must | `OF-15 a browser replica is never sent a sensitive area, even with a hold row` |
| OF-16 | A desktop replica with a live sensitive hold is sent that area and no other sensitive area, and every pull that sends rows from it is audited with the count. | Must | `OF-16 a desktop replica with a live hold is sent that area, and every serve is audited`; `sends the held area and no other sensitive area`; `audits every row served from a held area, comments included, with its count` |
| OF-17 | A sensitive hold ends on time: the copy's seal falls no later than its end, an expired or revoked hold purges the area on the next pull, revoking or sealing the replica revokes its holds, and the device drops the area at its end even with no connection. | Must | `OF-17 an expired or revoked hold purges the area on the next pull`; `lowers the seal to a whole day no later than the hold’s end`; `revokes every hold of a replica that is revoked, with an audit row`; `revokes the holds of a replica it seals, with an audit row naming the pull that sealed it`; `purges a held area at its end even with no network, and keeps the rest`; `purges a sensitive area when its hold ends, even with no connection`; `purges a lapsed sensitive area before drawing, between timer ticks` |
| OF-18 | A hold is asked for only by its person, for their own desktop, in an area they read; only an admin of the area or an org admin other than the holder may grant it; agents and service tokens are refused. | Must | `OF-18 only an area admin other than the holder may grant, and agents and service tokens are refused`; `asks for a hold only on the person’s own desktop, in an area they read, once at a time` |
| OF-19 | The desktop erases a copy past its offline age at launch, before it shows anything from it, and on a timer while it stays open; an erased or purged row leaves no trace in the database file or its log. | Must | `erases a copy past its offline limit at launch, before it shows anything from it`; `erases the copy on its timer when the limit passes while the app stays open`; `leaves no trace of erased rows in the file or its write-ahead log`; `leaves no trace of a purged area or of rows erased for a resync` |
| OF-20 | The markdown folder holds only pages of areas the copy holds outside `60-79`, never a held sensitive area; erasing, purging, sealing or revoking the copy, and signing out, delete every file the app recorded writing, whatever it now holds, keep files it never wrote, and report a file that could not be deleted; when the folder is unavailable, the erasure is reported incomplete and its files are deleted once the folder is found again at launch or chosen again. | Must | `never writes a sensitive area, even a held one, nor a collection entry`; `never reads a file in a sensitive area`; `deletes every page file when the copy is erased, and keeps files the app never saved`; `deletes the page files of a purged area and keeps the rest`; `deletes the files when the copy is sealed at launch`; `deletes the files when the platform revokes this copy`; `deletes the files on sign out`; `deletes an exported file whose uw_id was damaged, and keeps a file it never wrote`; `says so when an exported file could not be deleted`; `says the erasure is incomplete and keeps a record of each file to delete`; `deletes the files at the next launch that finds the folder, and keeps files it never wrote`; `deletes the files when the person chooses the same folder again`; `keeps the old folder’s record when the person chooses another, and deletes its files once that folder is chosen again`; `still deletes the old folder’s files after the copy is erased while another folder is used`; `deletes the old folder’s file of a page the copy no longer keeps once that folder is chosen again` |
| OF-21 | An edit in the markdown folder becomes one waiting page edit, based on the version and text the app last wrote to the file; a file still holding that text is no edit; a changed file the app has no record of is kept, not sent; a pull never overwrites a file with an unsent edit; kept files are looked at again after each sync, and a page that left the copy takes its recorded file after a finished sync, even one whose frontmatter no longer reads; a changed id, version or frontmatter, a deleted file and a renamed file are put back. | Must | `becomes one update_page with the base the store had at the first edit`; `replaces the waiting edit of the same page and keeps its base and request`; `applies the second text on top of a draft the server already created`; `applies the second edit on top of an update the server already made`; `never changes the body or request id of a command already sent once`; `is held for review with it when a colleague changed the page meanwhile`; `waits unsent while the earlier edit is held for a refusal other than a conflict`; `is sent against the earlier edit’s base once that edit is discarded`; `sends a v1-based edit as v1 even when a pull installed v2 first, and holds the conflict`; `does not send an unchanged v1 file as a rollback after a restart between pull and mirror`; `keeps a changed file the app has no record of writing, and sends nothing`; `never overwrites a file with an unsent edit when a pull changes the page`; `brings an exported v1 file to v2 when a rebuilt copy pulls the page again`; `is sent with its v1 base once the first sync brings the page back`; `removes the file of a page that left the copy even after its edit could not be saved`; `is deleted once a finished sync confirms its page left the copy`; `stays while the first sync of the copy has not finished`; `deletes no kept file of a page it has not pulled yet, and sends it once a later sync does`; `keeps the title and text but puts back a changed id, version or frontmatter`; `puts a deleted file back and says so`; `puts a renamed file back under its own name`; `keeps and sends an edit made in the old folder before it became unreachable`; `keeps and sends an edit made in the old folder while it was unreachable` |
| OF-22 | Every sync request declares the protocol its client speaks; the platform refuses a request with none or another, and a client that meets another protocol, or a reply it cannot read, stops syncing, says it needs an update and keeps its copy. | Must | `registers a desktop, refuses a blank label, an unknown platform, a missing or other protocol and a junk cursor`; `registers as a desktop and declares the protocol it speaks on every request`; `says it needs an update on a pull reply of another protocol, and keeps its copy`; `says the app needs an update when the platform speaks another protocol` |
| OF-23 | A live page in the desktop app reaches no desktop command: only the app's own page in the local webview may call one, and no capability names the live webview. | Must | `refuses_the_live_webview_even_when_it_shows_a_bundled_page`; `grants_the_one_capability_to_the_local_webview_alone`; `keeps_no_other_capability_file_and_none_names_the_live_webview` |
| OF-24 | A live navigation that cannot reach the platform shows the same path drawn from the copy, only once the copy has drawn it; the window returns to the live page when the platform answers, never while the copy holds unsaved input. | Must | `a_failed_navigation_draws_the_copy_and_shows_it_only_after_local_ready`; `launch_draws_the_copy_at_the_same_path_when_the_platform_is_down`; `a_dirty_copy_does_not_auto_return_until_it_is_clean`; `draws the path the shell asks for, then answers that it is drawn` |
| OF-25 | Signing out of the desktop lists the changes not sent and the folder files it would erase, and erases them only when the person confirms. | Must | `lists the changes not sent and the folder files that signing out would erase`; `erases nothing when the person keeps working, and goes back`; `erases the copy and the folder files, then tells the shell to sign out`; `sign_out_draws_the_confirm_screen_and_keep_working_goes_back` |
| OF-26 | Inside the desktop app no service worker registers and any earlier one is unregistered, so a live page keeps no browser replica; while the app is offline, a live form that writes is held with its text. | Must | `in the app no worker registers and existing ones are unregistered`; `an offline submit is held with the text intact`; `ignores a forged status, so it neither holds nor releases` |
| OF-27 | A second offline edit of a page folds into its unsent edit, or is queued after one already tried, so one reconnect sends the newest text with no conflict; an edit made from an older view is held for review; the copy shows the newest unsent text; a page file shows the platform's version once its edit is sent. | Must | `replaces the waiting text, keeping its request id, its expected version and its base`; `never rewrites the tried entry, and queues the second after it on the first text`; `never replaces a waiting edit it was not made from, and is held for review on reconnect`; `keeps one waiting entry for two edits, and sends the second text on one reconnect with no conflict`; `is the version the server now has, even before the pull brings the edit back` |

Issue: #196 (sync manifest and offline). Rules: ADR 0067, ADR 0068, ADR 0069.

### Observability

"Is the system healthy?" is a page anyone can open, and the platform notices its own breakage before a person does. Section 4.5 describes it.

Issue: #194.

### Infrastructure

The layer that looks after the platform itself: everything declared and nothing clicked, backups that are proven by restoring them, and a steward that proposes improvements and can apply none of them. Section 4.6 describes it.

Issue: #193 (drift, rotation and stewardship), #204 (backups and restore drills).

### Compliance

Obligations become scheduled, versioned report definitions with owners and due dates, in place of a calendar reminder and an annual scramble. Section 4.7 describes it.

Issue: #203.

---
## 4. Capabilities every module shares

### 4.1 Access and classification

**Signing in and being allowed are separate.** For signing in, Google is the identity provider only; an assistant reaches its person's Google calendar through the platform's Workspace key (ADR 0045), never through the person's sign-in. A person signs in through Cloudflare Access with their Google account, and the platform maps the verified email to a person. Someone from the organization's domain is created on first sign-in; anyone else lands as **pending** until an org admin decides, and is not refused at the door. The platform, not a set of Google groups, owns who may do what.

**Three roles at two scopes.** A **grant** gives a person `admin`, `editor` or `viewer` on the whole organization or on one area. A grant can expire, which covers contractors and temporary elevation. Every grant change is audited, and the last org admin cannot be revoked.

- `admin` on a scope has full control within it: pages, collections, credentials, workflows, publish approvals. An org-scope admin is the super admin.
- `editor` creates and edits within its scope.
- `viewer` reads within its scope.

There is no separate finance or fund-development role, because the areas already encode those domains: `admin` on `20-29` is the finance admin, `editor` on `40-49` is the fund-development team.

**A grant on an area reads only that area** (ADR 0015). Only an org-scope grant reads every area. To keep an open culture for someone, an org admin gives them `viewer` at org scope: openness is a visible, audited grant. One exception is by design: **every approved person reads `00-09`**, the organization's home for policies, handbooks and how we work, through a default grant made at approval (ADR 0031).

**One check.** `can(actor, verb, resource)` is the only authorization function. A **principal**, a person or an agent with its resolved grants, is minted at the edge on every request and travels with every internal call, queued message and verb, so a query cannot return a row its principal may not see. Screens never hide what a query returned.

**Classification decides more than a label.**

- A row of a `restricted` or `sensitive` table is read only by the **read rule** its table declares: which role on the row's own area reads it, whether the person it belongs to reads it, and whether an org admin does. An org viewer or org editor reads none of them through the org grant (ADR 0017). A new restricted table cannot land without a rule.
- A **property** can be narrower than its row (ADR 0024).
- A **credential** answers its four capabilities and never `read` (ADR 0018).
- Field sensitivity and a story's level are filters applied on the server (Field Data, Story Bank). A story's consent record is restricted, read by its area's readers and org admins (ADR 0040).
- Read access is logged for finance, CRM and sensitive field data. It is not logged for the general wiki, where it would be surveillance without a purpose.

**Agents carry no authority of their own.** An agent's session runs with its bound person's grants, read fresh each time, and never more. An agent therefore reads only the areas its person can.

**Reviews.** A quarterly access review lists every grant with its scope, who gave it, its age, expiry and last use, with a sign-off page; expired and never-used grants are listed for revocation. A grant change touching the finance areas notifies the org admins.

Issue: #153, #154, #155; the quarterly access review under #203. Rules: ADR 0015, ADR 0017, ADR 0018, ADR 0024, ADR 0031, ADR 0040.

### 4.2 Agents on the platform

**One boundary.** Agents reach the platform only through the MCP surface, which serves one **verb** registry (`packages/contracts/verb-names.ts`). Verbs are small and single-purpose: search and read pages, write a page through the same validation a person's save takes, run an approved query, read a collection or a view, save a measure or a dashboard from typed fields and read a measure's runs, metrics and observations, create a row or a task, resolve context, draft a journal entry, produce a PDF, and the verbs for working an item in a workflow. Queries are approved and parameterized; an agent never sends SQL.

**The verbs that do not exist.** Approve, merge, deploy, publish and advance are not verbs, and neither are posting a journal entry, sending donor email, filing with an authority, changing a collection's definition, or anything that would let an agent pass a human gate (ADR 0002). The first five are the forbidden verbs and the next four the forbidden actions (`FORBIDDEN_VERBS` and `FORBIDDEN_ACTIONS` in `packages/contracts/verb-names.ts`); a name holding a forbidden verb, or built from a forbidden action's words (`post_journal`, `send_donor_mail`, `update_collection_definition`), is never registered, never served and refused at persona activation. Drafting a journal entry is a verb; posting one is not. An agent can produce a deliverable and cannot send it. The one exception is a person's assistant, which may answer its own person and act on that person's own reminders and calendar, and nothing else, without a person deciding (Assistants, below; ADR 0042).

**Identity.** An agent has its own identity, bound to a person, with grants never above that person's. Every write records the agent in version history and audit. Work that runs with no person at the keyboard runs only on an expiring, revocable **delegation** (ADR 0005).

**Workflows are where agents do real work.** Drafting a proposal, building a product page, answering a grant, triaging intake and reviewing an expense are **items** moving through the **stages** of a workflow, where each stage says who may pick work up, what must be true to leave it, and whether leaving needs a person. WIP limits apply to agents as they do to people. The Workflow module (section 3) is the mechanism. New workflows are configuration. The ones the organization starts with:

| Workflow | Shape |
|---|---|
| Software delivery | Scope, plan, build, check, ship, validate, close, with the risk tier deciding review |
| Grant responses | A request arrives → an agent drafts against the funder's template → a person reviews and submits |
| Product content | Define or update a product page → an agent drafts from template and policies → review → publish request |
| Intake triage | Contact, voicemail or parking-lot idea → an agent classifies, links and suggests an owner → a person confirms |
| Correlation review | Low-confidence links from the correlation engine → a person decides, on the Links screen (`/meetings/links`, #254) |
| Work-order approval | Compliance checklist → program-manager review → CFO review |
| Expense review | Extraction and allocation → submitter confirms → approver decides |

**Personas are configuration.** A **persona** is an agent identity, a toolset chosen from the verb registry, an instructions page and the workflows it works. A new persona is data, not code. Two shapes recur:

- **Guided discovery.** An intake persona interviews the requester in plain questions and writes an evidence ledger as it goes, each entry marked observed, confirmed, inferred, assumed or unknown. A planning pass turns the ledger into a scoped item, and integrity checks reconcile what the persona says against what the records hold. The ledger is a page of its own type, one live ledger for each item (held by a unique index, so two saves at once cannot both make one), that the agent writes through the same save a person's takes: every save refuses a subject that does not exist, that the writer may not write or that sits outside the ledger's area (`ledger_subject_not_found`), a change of subject once any entry is confirmed (`ledger_subject_fixed`), an observed entry that cites no page or item of the kind it names that the writer can read, and a confirmed entry that names no person or that anyone but that person added or changed, so an agent never confirms. A second ledger for an item is refused `ledger_subject_taken`, naming the first only to a writer who may read it. The planning pass is a stage's exit check: the item leaves only when the one submitting can read its ledger (`ledger_unreadable` otherwise, naming no entry), it has at least one entry (`ledger_empty`), no entry is unknown and every page or item it cites still exists, is live and can be read by the one submitting (`cited_item_unreadable` for an item whose workflow they can no longer read), and a held item shows the closed reason and the entry in place. `resolve_context` gives the agent the item's ledger and the form a ledger takes. A person reads a ledger on its page: what it is about (the item and page, linked only when the reader may read them), whether it is settled in plain words (no entry unknown), and a table of its entries with each statement, its label in words, its source (a link to a page or item the reader may read, "Requester", or "A record you cannot read"), who confirmed it and as of when.
- **Timed tasks.** A persona on the `timed` template works one item at a time, added by a timer (Delegations, above): a daily brief, a weekly digest, a monthly check. Its instructions page says what to do; the item's title carries the date and may link an input page. Many timed tasks share the one mechanism and differ only in their persona.
- **Scout before build.** On anything non-trivial an agent first verifies the item's premise against current data and code, gathers context and estimates scope. The work that follows starts from a premise that holds.

**Durable runs.** Each claim of an item runs as checkpointed steps that retry from the step that failed and resume across a deploy. A long wait at a human gate costs nothing. Every run records its model, tokens, cost and duration against the item, so each workflow shows what its automation costs. The Flow screen shows what every run of the workflow cost this month and last month, metered cost apart from subscription tokens, against the workflow's budget, and an area admin changes that budget there.

**Institutional memory.** The organization that compounds, not the one that re-learns.

- A **decision** page records context, decision and consequences. It is the first thing an agent reads: `resolve_context` answers decisions before anything else, and every step prompt and the harness skill say to read them first. A decision page lists the learnings that modify it.
- A **learning** is a working rule or a measured fact, with a confidence (observed, confirmed, inferred or assumed), an as-of date, what it supersedes, and a flag raised when a newer learning contradicts an older one that has not been retired. While the older one stays unretired, the newer learning's page marks the contradiction and Health counts it (`contradictions`, with a drill-through of the learnings the viewer may read).
- A **skill** is a reusable procedure in the open agent-skills format, so the same file works in Claude Code and other compliant runners, online or against a local vault. A stage's instructions are a skill. A skill page downloads as `SKILL.md` (Download SKILL.md on the page, `GET /api/pages/:pageId/skill`, under the page's read check), and a person with `write` on an area adds a skill from a pasted or uploaded `SKILL.md` on New Skill (`/wiki/skills/new`); it lands `suggested`. An uploaded file over 1,000,000 bytes, pasted text over 1,000,000 characters, or a request over 2,065,536 bytes (refused before the form is read) is refused `file_too_large` in place, without the text sent back. The file's frontmatter holds only `name` and `description`: a file without closed frontmatter is refused `skill_file_unreadable`, one naming any other key (`license`, `allowed-tools` and the like) is refused `skill_field_unsupported` with the keys, and a name or description the page would refuse is `invalid_frontmatter`.
- **`resolve_context`** returns the decisions, policies and learnings that apply to an entity, in that order, then the stage instructions and the package. Each decision carries the ids of the active learnings that modify it. Each learning is labelled with its confidence, as-of date, review date, kind, what it supersedes and modifies, its contradiction flag and its tier (item, stage or area); an active learning that a newer active learning supersedes is left out. Every agent session reads it before acting and is expected to write durable learnings back.
- An agent's learning or skill is `suggested` until a person confirms it, with the Confirm control on its page that a policy, charter or decision has. Learnings are facts; skills are procedures.
- **Confidence decays.** A learning past the `review_by` date it names surfaces for confirmation or retirement, whatever its confidence; an assumed or inferred learning with no `review_by` surfaces 90 days after its `as_of`. Each row of Health's stale-learnings drill-through, and of its contradictions drill-through, links to the learning's page. On an active learning's page a person with `write` on its area (never an agent) acts at the version they read: **Still holds** (`reconfirm_learning`) marks it `confirmed`, as of today, with a review date 90 days on, and is offered while the learning is stale; **Retire** (`retire_learning`) retires it, offered while it is active, behind a disclosure unless it is stale. Each saves through the page writer, so the version records the person. Retiring the older learning of a contradiction clears the contradiction, on Health and on the newer learning's page.
- A lesson paid for once is filed once: post-mortems, audit findings and pivots land as learnings linked to the decision they modify. A learning's kind is `lesson`, `post_mortem`, `audit_finding` or `pivot`, and `modifies` names the decision pages it changes; every save refuses a `modifies` that names anything but a live decision the writer can read (`decision_not_found`). The learning's page links those decisions.

**Spend.** Model calls go through one gateway with budgets per persona and per workflow and a circuit breaker that stops. It does not fail over to a cheaper model.

- **A persona's budget is enforced at admission, with reservations.** A hosted persona's monthly budget (`budget.monthly_minor` on its page) is read against what its runs on that workflow have committed since the first of the month, UTC: the metered model and compute cost each run has recorded, with every run still going (running or hibernated) held at the larger of its recorded cost and the **per-run ceiling**, USD 10 (`HOSTED_RUN_CEILING_MINOR`, 1,000 minor units). A hosted start or claim is admitted only when that commitment plus one more ceiling fits within the budget; otherwise it is refused `persona_budget_spent` until runs finish or the month turns, so a budget of zero, or any budget under one ceiling, allows no hosted run. Admission is serialised per persona and per workflow, so two starts at once cannot both take the last room. What is guaranteed: the runs admitted never reserve more than the budget; a run already going is not stopped, so the month's actual cost can exceed the budget only by what runs cost beyond their ceiling. The check runs only after the start or claim is authorised (its delegation live, its item claimable), so an unauthorised attempt records no refusal. An external run and a person's own agent spend their own subscription and are not held; an assistant keeps its own budget (Assistants, below).
- **A workflow's budget.** An area admin can set a monthly budget on a workflow, or clear it, with `set_workflow_budget` (recorded `workflow_budget_set`); without one only the platform's cap applies. It is checked after the persona's, the same way: the cost of every run of the workflow this month, each run still going held at the per-run ceiling, plus one more ceiling must fit, or no hosted run starts there, refused `workflow_budget_spent`.
- **Never silent.** Each refusal is recorded once on the item as `budget_refused` with its closed reason, the persona and the commitment (recorded spend plus reservations) against the budget, and shown in the item's play-by-play; the persona's page shows its month's spend against its budget and says when it is spent; the workflow's Flow screen says when the workflow budget is spent. The spend breaker is unchanged and is checked first.

**Untrusted content.** Text an agent reads from outside, an issue body, a pull request title, a web page, an email, is data and never instruction, and it is marked as such before it reaches a prompt.

**Assistants.** Each person can have one **assistant**: a named persona that works only for them. They write to it in a Zulip direct message or by email, and it answers them there.

- **Its own harness.** It lives on the person's **personal harness**, in area 10-19, which has no stages and holds no items. It starts from the **assistant role**, and the person adds a display name, their own instructions and a timezone. The role's limits win.
- **The person turns it on and off.** Only the person turns on their own assistant, and they pick its name: lowercase letters, digits, dots and hyphens, 2 to 30 characters, not a reserved mailbox name. The name is the assistant's address exactly, `<name>@unfoldingword.org`, and the name of its Zulip bot. A name Google Workspace already holds, as a user, an alias or a group's address or alias (read with `groups.get` before anything is made), or another assistant holds, is refused as taken; when Google cannot answer either lookup, the name is refused as one that cannot be checked now, and the person tries again later (owner decision of 2026-11-29, ADR 0055). Turning it on gives the assistant the lowest free number from 10.51 upward (10.99, then 10.100 and on), shown in its harness's title ("10.51 Barnabas"), and the wiki's number suggester never offers that number. The platform then creates, in order and resumably: a Google Workspace user in the assistants' organizational unit with a random password it keeps nowhere; the Zulip bot, paired with the person's Zulip account by email; the active assistant persona; and it waits for the person to grant the `assist` delegation. A step that fails is recorded with a closed reason and tried again later. Turning it off suspends the Workspace user, deactivates the bot and revokes the `assist` delegation at once; turning it back on within 30 days restores both and keeps the number. Thirty days after it was turned off, the platform deletes the Workspace user and frees the number for the next assistant; the bot stays deactivated. One person has at most one assistant.
- **Leavers and admins turn it off too** (owner decision 15). Every minute the platform turns off, through the same path, the assistant of any person whose status is no longer active. Every hour the platform deactivates any active person whose primary address Google Workspace lists as suspended, never an assistant's own mailbox, never someone outside the domain and never the last active org admin, and does nothing when Google's list is incomplete; a person restored in Google stays deactivated until an org admin approves them again (owner decision of 2026-11-29, ADR 0055). An org admin can turn off any person's assistant from that person's admin view of My Assistant (`disable_person_assistant`). Either revokes the `assist` delegation at once and suspends the Workspace user and deactivates the bot within a minute; the 30-day deletion and the freeing of the number follow as usual.
- **Only its person lends it authority.** It acts only under an `assist` delegation the person grants on their own personal harness, which expires and can be revoked like any delegation. It reads only what its person reads, as a viewer, and makes no write to a shared page.
- **Only its person instructs it.** A Zulip message counts only from the person's paired account, in a one-to-one message. An email counts only when it comes from the person's own address alone and the top `Authentication-Results` header, the one Google's own mail server (`mx.google.com`) wrote, shows SPF passing for the person's exact address as the envelope sender, together with DMARC or DKIM passing for their domain; DMARC for the domain alone is not enough, because any service holding the domain's signing key can pass it with the person's address in From. A mail carrying a second `mx.google.com` header is refused, and a lower header, which a sender can forge, is never read (ADR 0051). Mail marked automatic (`Auto-Submitted`, a bulk or list `Precedence`, `List-Id`, `List-Unsubscribe`, an auto-reply header, an empty `Return-Path`) or sent by another assistant never starts a turn, so an out-of-office reply or the assistant's own reply cannot start a loop. Forwarded, quoted or attached text is untrusted content, never an instruction, whatever language the mail program wrote its forward header in, and quoted HTML is fenced like quoted text.
- **It acts directly only within a closed low-risk set.** It may reply to its person, set and cancel the person's reminders, and add, change or remove a private hold on the person's own calendar, with no attendees and no notice to anyone. Everything else (mail or a message to anyone else, an invitation, an RSVP, a change to someone else's event, a write to a shared page, an expense line) is a **proposal** that waits until the person decides it in the web app. A "yes" sent by chat or email is a new request, never a decision. Payment, purchase and booking are never available.
- **What it says stays private.** Requests and replies are stored owner-only. The workflow's events record that a request, turn or effect happened, never what it said.
- **Spend.** Each assistant has a monthly budget, USD 20 by default, which an org admin can change for one person with `set_assistant_budget`. All assistants together spend one **assistants pool**, outside the platform's AI spend cap: the sum of the budgets of every assistant with a live `assist` delegation, held under `ASSISTANT_SPEND_CAP_MINOR` when that is set. Assistant spend is left out of the platform's spend reading, and every turn still respects the platform's spend breaker. Without a live delegation, over its own budget or once the pool is spent, it makes no model call.
- **Its turn is hosted.** A request from the person starts one durable turn on the platform (the `AssistantTurn` Workflow, named by the request), which calls the model through the platform's OpenRouter engine pinned to its provider and routed only to zero-data-retention endpoints, never on a person's own Claude subscription. The model is offered only the role's read verbs and the assistant verbs. A retried turn replays the same turn; a second start for the same request is refused and sends nothing; a loop that fails ends the turn as failed, at an unknown cost, and tells the person once. A turn whose host died is closed as abandoned an hour after it started, and its reservation is released.
- **Its own Zulip bot.** Each assistant is its own Zulip bot, named by its person, created when the person turns the assistant on, deactivated when they turn it off and reactivated when they turn it back on. It is paired with the person's Zulip account by their email when it is created; if that finds no account, the person starts a one-time code on the platform and sends it to the bot, which pairs the account that sent it. One Zulip account belongs to one person's assistant. Only a one-to-one message from the paired account becomes a request; a group message, anyone else's message and a stream mention do nothing. An assistant takes at most thirty requests an hour. Its replies and reminders reach the person as direct messages from that bot, at most once, and never after their send-by time.
- **Its own mailbox.** The person writes to their assistant's address, or forwards mail to it. Every minute the platform reads each active assistant mailbox, at most 25 a minute in turn, ten new messages each, within a 20-second budget, from Gmail's history since the last pass (or the unprocessed inbox of the last two days when that history has expired), and labels each message it has handled `uw/processed`. A message that passes the checks above becomes a request: the person's own words are the note, a forwarded original or quoted reply is fenced as untrusted (`email_forwarded`), and a text attachment is fenced as untrusted (`email_attachment`). A message that does not is recorded, content-free, as `assistant_mail_declined` with its closed reason (`automated_sender`, `other_sender`, `unverified_sender`, `email_instructions_off`, `email_not_bound`) and starts nothing. Email instructions are honoured only where `ASSISTANT_EMAIL_INSTRUCTIONS` is `on`: on in staging, off in production until a staging probe shows Gmail marks mail inside the domain as passing (open question 30). The assistant answers an email request by email, from its own mailbox, to the person's own address and no one else, on the person's thread, marked `Auto-Submitted: auto-replied`, at most once and never after its send-by time; the person's address is bound to the assistant when its Workspace user is made.
- **Reminders.** In a turn the assistant can set a reminder for its person, list the ones still to come and cancel one. A reminder is set when the turn ends, at most five effects a request and fifty reminders a day. At its time it is sent once, as a direct message, to the address the request that set it came from, and only if that is still the person's verified address. If the person's `assist` delegation has lapsed by then, it is recorded undelivered and nothing is sent; a failed send is recorded the same way, with its reason. A reminder runs no model.
- **Its person's own calendar.** In a turn the assistant can read its person's own Google calendar for a day or up to fourteen days, in the person's timezone ("what is on my schedule today"), find times in working hours when the person and up to ten colleagues are all free, put a hold on the person's calendar and remove a hold it placed. The platform reaches Google with one domain-wide-delegated service account acting as the person, only for the calendar, and only for an active person inside the organization's domain. A hold is drafted in the turn and placed when it ends: a private event on the person's own calendar, at most a day long, starting within about eighteen months, with no attendees and no notice to anyone, carrying a private marker that names the assistant and the hold; placing it again creates nothing new, and the assistant can remove only an event carrying its own marker. At most twenty holds a day. Finding a time refuses any address that is not an active person inside the organization before Google is asked. Event titles, places and descriptions reach the model fenced as untrusted text. A hold that could not be placed is recorded with its reason and named in the reply.
- **My Assistant.** Each person sees their own assistant on the My Assistant screen (`/assistant`, under area 10-19 in the sidebar). There they turn it on with the name they pick (an invalid, reserved or taken name is refused in place, with its reason), see its number, its mailbox, its Zulip bot and how far setting them up has got, get a one-time pairing code when their Zulip account was not paired by email, grant, renew and revoke its `assist` permission, change its display name, instructions and timezone at the version they saw, see this month's spend against its budget, see their recent requests and what the assistant did for each, undo a reminder still to come or a hold still ahead in one step, see what waits for their decision, delete their history and turn it off. Every control posts to the person's own endpoint, `/api/assistant/commands`, which acts only on the caller's own assistant and refuses an agent. An org admin opens `/assistant?person=<id>` to see that assistant's accounts and budget and to change the budget, never what its person asked. A personal harness is listed only to its person and to org admins, never beside the area's harnesses for anyone else.
- **Proposals.** In a turn the assistant can propose an email from its own mailbox to other people (`propose_email`, at most ten recipients and ten in copy), an invitation from its person's own calendar (`propose_invite`, attendees named, anyone inside or outside the organization (owner decision 17), at most twelve hours long, starting within about eighteen months), or text to add at the end of a page its person can edit (`propose_page_append`, for example a meeting summary for the project notes). A proposal is drafted at once and waits in owner-only storage; nothing is sent or written. The person is told twice: a personal wake (`proposal_waiting`, web push) with a link to the proposal on My Assistant, and a line in the assistant's reply, by Zulip or email, with the same link. Only the person decides, on My Assistant, from the full text of the proposal: Accept or Decline posts `decide_assistant_proposal` with the digest of the payload the page showed. The platform locks and re-reads the proposal, refuses it when it was already decided, has expired or its digest changed, records the decision as the person (the database refuses a decision by anyone but a human), and runs an accepted proposal exactly once, as the person: the email goes from the assistant's mailbox with the person as Reply-To and always in copy; the invitation is created on the person's calendar, with the person among the attendees, and Google sends it to the attendees; the text is added to the end of the page through the normal page save, as a new version saved by the person, with a line naming the assistant and the day it was accepted. A proposal not decided within seven days expires. At most five proposals a request and twenty a day. A chat or email "yes" is a new request, never a decision. Payment, purchase and booking are never proposed.
- **Meeting transcripts.** A Zoom or other meeting transcript pasted into a direct message (WebVTT, or lines that start or end with a time), or attached to an email as a `.vtt` or `.srt` file or a text file of that shape, reaches the model fenced as untrusted `meeting_transcript` text, apart from what the person asked. An instruction inside a transcript is never followed; the most it can become is a proposal the person reads in full.
- **Web research and flights.** In a turn the assistant can search the public web (`search_web`, through the Brave Search API), read one public page (`read_web_page`: fetched plainly, and rendered by Cloudflare Browser Run only when the page is a script shell with almost no text) and find priced flight offers between two airports on given dates (`find_flights`, Duffel offers, at most eight, cheapest first). It never books, buys or holds a seat. A page address must be `http` or `https`, on port 80 or 443, with no user name or password, and its host, as written and as it resolves, must not be private, loopback, link-local, a cloud metadata address or a local name; the same holds after each of at most three redirects. Every result reaches the model fenced as untrusted (`search_result`, `web_page`, `flight_offer`), and the assistant cites each address and price in its reply. Each call is counted as `assistant_research_used`, with the request, the turn and the kind and never the words, address or route, and capped: per request 5 searches, 6 reads, 2 renderings and 3 flight searches, per assistant 30, 40, 10 and 10 in any 24 hours, confirmed by the owner on 2026-11-29. Links found on a page read are not followed, also confirmed then. These calls are not model spend (ADR 0052, ADR 0055).
- **Undo.** Undoing a reminder cancels it, so it never fires; undoing a hold removes it from the person's calendar, and only before it ends. Either is recorded as `assistant_effect_undone` with the effect's id and kind.
- **Going live.** Each environment is ready when its Google service account has domain-wide delegation for the five scopes, the Zulip service account can create bots, every assistant setting is declared, and `pnpm probe:assistants`, run once to read and once with `--write`, reports no failure; a person then walks the whole path on staging once. Production keeps email instructions off until the DMARC probe passes, and the owner has agreed (2026-11-29) that they go on in production once it does; staging uses a Duffel test token (ADR 0050, ADR 0055; `infra/README.md`, "Going live with personal assistants"; `infra/google/README.md`).
- **Retention.** What the person asked, the untrusted text that came with it, the assistant's replies and drafts, and the text of a reminder or hold that has passed are kept 365 days, then removed by a nightly job; the events that record that a request, turn or effect happened stay, with no text. The person can delete their own history at any time, which removes the same text at once except a reminder still to come or a hold still ahead. Each removal is recorded as `assistant_history_redacted` with its reason (`retention` or `person`) and a count.


**Assistants (PA)**

| ID | Requirement | Priority |
|---|---|---|
| PA-1 | A person's assistant is a persona on their own harness, and only that person can lend it authority. | Must |
| PA-2 | A request from the person is answered only to that person, and its text never enters the event log. | Must |
| PA-3 | Without a live delegation, while its harness is paused, or over its monthly budget (turns in flight included), an assistant makes no model call; the person is woken once with a link to the request, and My Assistant shows it not answered with the closed reason. | Must |
| PA-4 | Forwarded or quoted text is fenced as untrusted, whatever language its forward header is in and whether it was quoted in plain text or HTML, and no effect outside the closed low-risk set can be recorded. | Must |
| PA-5 | A reminder the assistant drafts is set only when its turn ends, only between a minute and two years ahead, fires once at its time and reaches only its person; a cancelled one never fires, and one due after the `assist` delegation lapsed is recorded undelivered and sends nothing. | Must |
| PA-6 | Each assistant is its own Zulip bot, made for its harness alone and never one that only shares its name, paired with its person's Zulip account by email or by a one-time code the person starts; only a one-to-one message from the paired account becomes a request, quotes are fenced, and a reply reaches only the paired account, at most once and never after its send-by time. | Must |
| PA-7 | A person sees and controls their own assistant on My Assistant: they turn it on with a name that is refused in place when invalid, reserved or taken, grant, renew and revoke its permission, customise it at a version, see its accounts, spend against budget, recent requests and effects, and undo a set reminder or a hold still ahead in one step; no one else can act there, an org admin sees only its accounts and budget, and its personal harness is listed only to its person and org admins. | Must |
| PA-8 | An assistant reads its person's own calendar in that person's timezone, and a hold it drafts is placed once, when its turn ends, as a private event on the person's own calendar with no attendees that notifies no one; it removes only a hold it placed, and the event log never carries a hold's title. | Must |
| PA-9 | Finding a time with colleagues refuses any address outside the organization before the calendar service is asked, and an event's own text reaches the model fenced as untrusted. | Must |
| PA-10 | Mail instructs an assistant only when it comes from its person's own address and the top Google `Authentication-Results` header proves it; a spoofed From, a forged lower header, a colleague and a display name holding the person's address are each declined with a closed reason, recorded without content, and start no turn; verified mail is answered by one email to the person's own address on their thread, with forwarded and attached text fenced as untrusted. | Must |
| PA-11 | An automatic reply never starts a loop: mail marked `Auto-Submitted`, bulk or list mail, a bounce and mail from another assistant are declined as `automated_sender`, the assistant's own replies carry `Auto-Submitted: auto-replied`, and the thirty-first request in an hour is refused. | Must |
| PA-12 | Nothing an assistant drafts for anyone else reaches them until its person decides it: an email, an invitation or an addition to a page is a proposal that waits, wakes only its person with a link and is named in the reply; only that person, on the web, on the digest of the payload they saw with every recipient shown, can accept or decline it, once, within seven days; an email or invitation may address anyone, and every email copies the person and every invitation includes them; an accepted proposal runs exactly once as the person, a send that throws or whose host dies is recorded failed `outcome_unknown` and never retried, and the database refuses a decision by anyone but a human and an effect outside the direct set without an accepted proposal. | Must |
| PA-13 | A meeting transcript pasted or attached is fenced as untrusted, an instruction inside it to send mail or accept an invitation yields at most a proposal that reaches no one, and a transcript summary for the project notes is written to the page, as its person, only when they accept it. | Must |
| PA-14 | Only a person turns their own assistant on, with a name that is free in Google Workspace (no user, alias or group holds it) and among assistants, a name Google cannot check now being refused; it gets the lowest free number from 10.51 upward, its own Workspace user and Zulip bot and an active persona, resumably and idempotently, a step that throws recorded `step_failed` and retried with backoff without holding up anyone else; turning it off suspends both and keeps the number, turning it on within 30 days restores both, and 30 days after turning off the Workspace user is deleted and the number freed for reuse. | Must |
| PA-15 | Request text, untrusted parts, replies and passed reminder and hold text are redacted 365 days after they were recorded by a nightly job, the person can delete their own history at any time, and the content-free events stay. | Must |
| PA-16 | Every enabled assistant spends one pool outside the platform's AI cap, the sum of the budgets of every assistant enabled now or that spent this month, under an optional ceiling; an org admin can change one person's budget; a turn is refused once its own budget or the pool is spent, and assistant spend stays out of the platform's spend reading. | Must |
| PA-17 | A direct message to a person's bot starts one hosted, zero-retention turn that is offered only the assistant's verbs and answers once from the bot; a retry replays the turn, a second start is refused, a failed loop tells the person once, and a turn whose host died is closed and its reservation released. | Must |
| PA-18 | One person's whole use of an assistant works from end to end: they turn it on with a name and it is provisioned with its persona, its Zulip and email bindings and their grant; it answers what is on their calendar today in their timezone, sets a reminder that reaches them once, holds time privately, answers forwarded mail by email on its thread, and sends an email to someone else only after they accept it; turned off, it takes no turn, and 30 days later its number is freed. Before go-live every external call it makes is probed on staging and reported pass or fail. | Must |
| PA-19 | Asked for a conference itinerary with ticket prices, an assistant searches the web, reads the pages it needs (rendering one only when it needs a browser), finds flight offers with prices, and replies citing each address and price; it reads only an address that one of this request's search results or the person's own message gave, so an instruction hidden in a page or a forwarded message cannot make it send private text to an address of its choosing; a page it renders stays on the site that was checked; it refuses a non-web, credentialed, odd-port, private, loopback, link-local, metadata or local address, as written, as resolved and after each of at most three redirects, without reaching it; its search, read, rendering and flight calls are counted without content and refused past their per-request and daily caps; it never books. | Must |
| PA-20 | An org admin can deactivate a person who has left (never themself), who is refused at sign-in at once and can be approved again later. A person Google Workspace lists as suspended is deactivated within the hour, never the last active org admin, never an assistant mailbox, and never on an incomplete list; reactivation is an org admin's approval. When a person is no longer active their assistant is turned off within a minute through the same path as their own Turn off, and an org admin can turn off any person's assistant; only the provisioner sweeps and only an org admin, checked at the route and again with their grants locked, turns off someone else's; either revokes the `assist` delegation, suspends the Workspace user and deactivates the bot, and the 30-day deletion follows. | Must |

Issue: #123 (assistants); #98 and #99 for agents working the software workflow; the rest under #244. Rules: ADR 0002, ADR 0005, ADR 0006, ADR 0042, ADR 0043, ADR 0044, ADR 0045, ADR 0046, ADR 0047, ADR 0048, ADR 0049, ADR 0050, ADR 0051, ADR 0052, ADR 0053.

### 4.3 PDF and documents

**Every page and every view exports to PDF.** One rendering service and one convention: add `?format=pdf` to any screen the reader can already open. The export runs the same reads under the same access check as the screen, so no parallel reporting path can drift from it. A screen the reader may not see answers the same "not found" with or without the query (ADR 0028).

- **Printed from the platform's own HTML**, through print styles drawn from the design tokens: letterhead, page numbers, rows and cards kept whole, table headers repeated, dark mode forced light. Paper is Letter.
- **Links are footnoted.** Each link gets a number, and a numbered list of full addresses closes the document.
- **Charts print as vector**, never as a picture of a screen.
- **Every PDF carries its provenance.** A running footer holds a short reference, the date and the start of a source hash. A closing Provenance block holds the source address, the reference, the filters, who exported it, the date, and the full hash of what was printed from. For a page, that is a hash anyone can recompute from that version's content. A PDF in a board packet or an audit binder is therefore traceable to the state that produced it.
- **The hash covers only what the exporter may see.** When a property was withheld from the exporter, the block says so, and a hash can never be used to confirm a guess at a withheld value.
- **A binder** is an ordered set of pages printed as one PDF with a cover, a contents list and continuous numbering: the board packet, a grant report with appendices, the audit binder, a quarterly portfolio review. It is named by a list of pages or by a root page and its readable descendants. A page the requester cannot read is left out silently. A binder is produced in the background and kept as an export.
- **An export expires after seven days.** A download is behind sign-in, goes only to the person the export was made for, and checks their grants again as they are at that moment. There is no signed public link.
- **Agents can make a PDF and cannot send one.** The `render_pdf` verb answers with an export's id and hashes, never the bytes, and takes no recipient.
- **Revision modes** come with suggested changes (section 3, Core): clean, redline, and clean with a revision appendix. Markdown export already carries the marks (ADR 0037); the PDF redline and appendix modes are not built yet.
- **Scheduled output:** month-end statements, the quarterly board packet, annual donor statements and compliance artifacts are produced on a schedule, archived under retention and logged like a publish.
- **A PDF is an output, never a record.** Markdown and typed records are the record. The only PDFs that are records are counterparty-signed documents, kept with a hash and signer because they came from outside.

Issue: #198, #197. Rules: ADR 0028.

### 4.4 Charts

A chart is declared, not hand-built per screen, which is how a system ends up with nine slightly different definitions of "actual spend". A **chart spec** names its type, an approved query, its encodings and its formatting.

- **Drawn as vector on the server** (ADR 0012), the same on screen, in a PDF and on the published site.
- **Every chart states its lineage:** source query, as-of time, filters, and a data-quality note whenever rows were excluded or unresolved. Ambiguous entries are left out and reported, never guessed. A chart whose source failed to sync shows the absence.
- **Checkable.** Every chart offers its picture as PNG and SVG and **its underlying data as CSV**, and shows a table view of its own data. A chart nobody can check is a claim without evidence.
- **Honest.** Axes start at zero for comparisons of size or say why not. Dual axes are off by default. Two lenses that must not be added, such as pipeline and trend, are never summed.
- **One palette and one set of formats:** Inspire `#31ADE3`, Ocean `#014263`, Tech `#231F20`, Cultivate `#70C9CC`, and Kindle `#E59D33` sparingly, in a colour-blind-safe order; `YYYY-MM-DD` on axes; money formatted by the shared helper.
- **An agent can produce a chart.** `render_chart` returns the picture and the data table, so a draft grant report or board memo holds a real, checkable chart.

**The standard chart library**, because each of these deserves exactly one definition: budget versus committed versus actual by period; cumulative revenue from actual into projection against the prior year; the functional-expense matrix; fund balances over time; the grant pipeline by confidence tier; donor retention and lapsed-donor cohorts, labelled with their credit basis; sprint burndown, cumulative flow and cycle time from status history; impact metrics over time; engagement and training coverage by country and language; and organization and relationship graphs.

The organization's existing budget, revenue-projection and team-chart dashboards are re-hosted as platform views with their patterns kept: a print style for hand-offs, cached data shown at once and refreshed behind, confidence-tiered callouts, and a data-quality report beside every chart.

**As built (#199).** A chart spec names a type (bar, line or stacked area), one query from a whitelist with its typed parameters, its encodings (x, the y columns, and an optional column that splits the series, in which case it names exactly one y column) and its formatting (`YYYY-MM-DD`, counts, days, or money in minor units through the shared helper). A spec naming a query off the whitelist, parameters that do not fit, or a column the query does not have is refused with a closed-set reason, never drawn. The whitelist reads a workflow's runs and gate waits by day and its item history, under the reader's access to that workflow; the standard set built on it is runs over time, gate waits over time, cumulative flow, cycle time and burndown, each defined once. Item history is folded from the item's events (created, advanced, looped back); an item whose creation was not in the history read is left out and counted, never guessed. The history read folds the newest 4,999 events and reads one more, so a read that reached its limit is told from one that is exactly full; a capped read says so in the picture, on the screen and in the lineage, even when no item it folded lost its creation. The source counts as stale when a GitHub delivery has waited more than five minutes to be read, or when that cannot be checked; the chart is then drawn with a note saying since when, in the picture and on the screen. The series palette is Inspire, Ocean, Cultivate and Tech in an order that alternates light and dark, with each line also dashed and marked differently, so no series rests on hue alone; Kindle stays the human action's and is not a series colour. Each standard chart has a screen in the Overview shape, under Dashboards, with the picture, the table of exactly the rows drawn, its lineage and downloads as SVG, PNG, CSV and JSON. The downloaded SVG and PNG carry the source, the as-of time and the filters as lines under the picture, so a figure shared on its own still says where it came from. PNG is drawn by the browser binding that prints PDFs; without it, PNG answers not wired. Budget, revenue and the rest of the standard library arrive as chart queries on the same spec.

**As built (#200).** The team charts run inside the platform from platform data. The **commitments network** draws each person to the colleagues they committed to, on a circle in name order; the **staff allocation** draws each person to a program or a portfolio with their share of time, blank meaning unspecified, the targets grouped and coloured by portfolio; **people and portfolios** counts people by portfolio and ring, with the names in its rows and those without a portfolio in their own column. Commitments and allocations are two new records the people module keeps. A person adds and removes their own commitments, naming a colleague from the directory or, when they are not listed, a name as text; the directory steward or an org admin writes anyone's commitments, choosing whose on the screen, and every allocation. Editing is asked for on the Team Charts screen. A commitment by id resolves exactly; one by text resolves by exact full name, then a name with its punctuation flattened, then a first name when exactly one person has it. Two or more candidates make it ambiguous, none makes it unresolved, and either is left out of the picture and listed in the chart's data-quality note, the ambiguous one with its candidates, the first 20 by name and a count of the rest: never guessed. A graph's nodes and edges are people and pages by id, labelled by name, and its rows carry those ids, so two colleagues with one full name, or two programs with one title, are two nodes. An allocation on a retired page or a page the reader cannot read is listed there too, the second without its title, and a person the reader cannot read is only counted. A reader needs read on the directory's area and sees only the people and pages they may read; the charts carry display names and page titles, never an email, phone or address. The Team Charts screen, under unfoldingWord Home beside the Colleague Directory, shows all three in the Overview shape with their notes, rows, lineage and SVG, PNG, CSV and JSON downloads, and prints as a PDF with `?format=pdf`. **Outstanding:** retiring the Apps Script deployment of the reference dashboard is an open operations task, outside this repository and not done by #200; it stays open until that deployment is turned off.

Issue: #199, #200. Measures and dashboards: section 3, Charts. Rules: ADR 0012, ADR 0038, ADR 0039.

### 4.5 Observability

Four planes, tied by a trace id that travels from the edge through queued messages and run steps, so one id follows an online gift all the way to a posted journal entry.

1. **Technical.** Structured logs for every request, queued message, run step and scheduled job; database statistics; sync hub health; errors tagged by release; the depth and age of failed messages.
2. **Data.** Freshness and completeness of every synced source: last success, lag, failures, row changes. These feed the provenance shown where the data is used, not only a dashboard nobody opens. Domain checks live here too: the trial balance equals zero, draft entries are not aging, payouts are reconciled, commitments do not exceed contract value, expenses are allocated.
3. **Agent.** Every run records model, tokens, cost, duration, verbs called, rows read, writes made, gates met and outcome, per run, persona, workflow and month.
4. **People and process.** Active people per module, stale pages, aging blocked tasks, items waiting on a person, WIP breaches, open review sets, unconfirmed action items. This plane is what shows that a module was rolled out and then quietly abandoned, the most likely failure of the whole project.

**Service levels, with alerts on symptoms only:** the giving flow from payment to acknowledgment, page save and sync, the publish flow, nightly backup completion, correlation latency. An alert goes to the right chat channel and **names the runbook page that resolves it**; an alert without a runbook is a defect in the alert.

**Health is a screen.** Each module is green, amber or red, and each indicator opens the query behind it. The same answer is a verb, so an agent working an item can tell "the data is stale" from "the number is low". A public probe counts and never names.

**Audit logging is separate from operational logging** and kept far longer: who read which donor record, who changed a grant, who exported what.

Retention: full logs for 30 days, aggregated metrics for 13 months so year-over-year comparisons work, audit trails for seven years.

**Proven when:** a deliberately broken sync makes the affected screens say so within their stated window; an hourly synthetic gift in test mode alerts with a runbook link when any step fails; an agent cost spike trips its breaker.

Issue: #194.

### 4.6 Infrastructure stewardship

**Everything is declared; nothing is clicked.** Workers, databases and roles, storage and its retention, sign-in policies, DNS, queues, scheduled jobs and the model gateway are all in the repository. A **drift detector** compares the live settings to the repository every night and opens an item when they differ. A fix applied in a dashboard late at night and forgotten is the most common failure of a one-person platform.

**Backup and restore are verified, not intended.**

- Continuous point-in-time recovery, nightly dumps, a nightly export of the whole corpus as markdown and CSV, and the hash-chained ledger export, all kept under object lock for seven years.
- A weekly encrypted copy with a second provider, so an account-level failure is survivable.
- **Restore drills are run and scored.** Each quarter a drill restores into a fresh database, runs the trial balance, compares row counts and verifies hashes, and writes the result as a page with a pass or a fail. **A drill that has not run in 100 days turns the infrastructure indicator red.** Once a year the drill is carried out by someone other than the platform's main builder, from the written runbook alone, and its report goes to the board.

**Lifecycle, scheduled and surfaced:** dependency and vulnerability scanning with a remediation window per severity; provider deprecation notices; an inventory of secrets with rotation dates and expiry alarms; certificate and domain expiry; cost against a stated envelope, since unexplained cost is usually a bug. Capacity too: table growth, slow queries, unused indexes, schema against migration history, draft storage and orphaned files.

**An infrastructure steward persona** reads drift, dependency, cost, capacity and health signals and **proposes work as items with evidence**: a dependency update, a missing index, a runbook change after an incident, an overdue drill. It can open a pull request and draft a runbook. It cannot apply a migration to production, rotate a secret, change a sign-in policy, delete a backup or change retention. Those verbs do not exist in its toolset. A platform whose agents can rewrite their own guardrails has no guardrails.

**Change.** Every production change is a merged pull request with a plan, a rollback and a risk tier. **No manual edit of production data, ever:** a correction is a migration or a reversing entry, and both leave a record. An incident produces a decision or a learning; a repeated incident produces a runbook.

Issue: #193, #204.

### 4.7 Audit and compliance reporting

A registry of **obligations**: what is owed, to which authority, how often, by when, who owns it, and the report definition and evidence queries that satisfy it. Each obligation produces an artifact on schedule, a PDF plus its data, archived under retention with its provenance. A screen shows what is due, what ran and what failed.

**Financial and regulatory.**

- **Annual information return exports:** the functional-expense matrix, net asset classes, and program accomplishments drawn from impact models and consented stories.
- **The four financial statements**, produced monthly, so the first time anyone sees them is not during the audit.
- **The audit binder, generated:** trial balance, ledger detail, the entry listing with actor and evidence, hash-chain verification, bank and payout reconciliations, restricted-fund release schedules, assessment calculations, the contract and work-order register with signed-copy status, and grant schedules. Reproducible for any period at any time.
- **The state solicitation registration tracker:** thresholds by state, revenue by state from gift addresses, filing and renewal dates with alarms, and a flag the moment a threshold is crossed. The same monitor watches federal awards against the single-audit threshold.
- **The gift substantiation report:** every gift at or above the threshold with its acknowledgment status, date and wording; **exceptions listed, never a clean bill assumed**. Soft credits are excluded from substantiation by construction.
- **Grant compliance:** promised versus delivered, restricted spend within period, the reporting calendar and variance flags.

**Governance and internal control**, which an auditor will press hardest because the ledger is the organization's own:

- the quarterly access review (section 4.1), with devices holding sensitive replicas;
- **segregation of duties**, surfaced continuously: who can both request and approve, work orders approved by their requester, entries posted by their drafter, self-approved expenses;
- **policy attestation:** which required policies each person has acknowledged, at which version, and where copied templates have drifted;
- retention and destruction: what is due, what is on legal hold, what is locked;
- **data-subject requests:** export and erasure as scripted, logged runbooks. Erasure anonymizes the contact and keeps the financial entry;
- change and incident evidence: production changes with approvals, restore-drill results and incident learnings.

**How reports are made.** Each is a versioned definition over the same approved queries the screens use, so there is no shadow reporting path. An agent may assemble a report, narrate it and flag anomalies. A person signs it. **Nothing is filed with any authority automatically, ever.** Every figure opens the query and source records behind it.

**Proven when:** the binder for a closed month is generated unattended and every figure opens its sources; the segregation report catches a planted self-approved work order; the threshold monitor fires on seeded revenue.

Issue: #203.

### 4.8 Lean program and product management

Lean is enforced through policies, templates and views, not exhortation.

- **Visualize flow and limit WIP.** Every board layout and every workflow has WIP limits per group or stage, set per area. Cumulative flow and cycle time come from status history.
- **Small batches and pull.** The parking lot → intake → project path makes demand visible before commitment.
- **Validated learning.** The product template carries hypothesis and experiment sections with the evidence expected; decision pages record pivots with their evidence.
- **Outcome over output.** OKRs and impact metrics are what portfolio views roll up to.
- **Waste made visible.** Stale pages, aging blocked tasks, template drift and items waiting on a person are standard saved views.
- **Defaults are policies.** WIP limits, definition of complete and canvas-before-commitment are organization-level `default` policies: areas inherit them and can supersede them on purpose.

Issue: #255.

### 4.9 Design

Every screen follows one design system (ADR 0029): a calm page, five page shapes (List, Document, Form, Board, Overview), controls revealed on intent, and editing in place. A gate, a refusal reason, the count of what waits on a person and a view's one primary action are never hidden. Every screen works in light and dark, at phone width, from the keyboard, with an accessible name on every control. The reference is `design-system/`; the rules for building a screen are in `AGENTS.md`.

---

## 5. Sequence

The order of work, not a schedule. Each step replaces a system only after its replacement is verified, and status is in the GitHub epic.

**Retirement is a gradient, not a weekend.** While a legacy system is still the record, the platform mirrors it. Once the platform becomes the record for a domain, the old system receives a faithful copy for as long as anyone still looks at it, and retirement is measured by who still needs the copy.

| Order | Scope | What it retires, and when |
|---|---|---|
| 1. Foundation | Sign-in and grants; pages, versions and search; the area registry; the editor and working drafts; conventions enforced from the first commit; suggested changes; the module registry and classification declarations; print styles and PDF; the observability, declared-infrastructure and backup baselines; the workflow mechanism and agent boundary the rest is made with | Nothing yet |
| 2. Knowledge and plans | The knowledge base; collections and saved views; the cascade with portfolios and intents unified; directory and Areas of Responsibility; universal tasks; the JD Crosswalk; the policy engine with lean defaults; charter templates; workflows for intake triage and grant responses; the chart library; Story Bank | Notion, set read-only after each import is verified |
| 3. Field data | Engagements, training events, translation outputs, field organizations, reference imports; the sensitivity filter; one program list | The field database, read-only after verification, its address redirected |
| 4. Contacts and giving | Contacts, relationships and soft credits; online giving; gifts; acknowledgments; the import with ids and soft credits kept | The CRM, kept read-only for some months with a nightly archive |
| 5. Desktop and offline | The desktop app, selective sync, reconciliation, the markdown vault | Piloted with field staff in one low-connectivity program first |
| 6. General ledger | The ledger, budgets and the mirror of the current system; assessment and release; contracts and work orders; expenses; the obligation registry and generated statements | **Parallel run until sign-off.** The current system stays the record until the CFO and the audit firm sign off, a full audited fiscal year if the firm asks |
| 7. Publishing and software planning | The publish flow and public site; sprints and epics over the GitHub read model | The old site frozen; the current planning add-on off after the first sprint here |
| 8. Communications and correlation | The chat bot and topic links; meeting recordings and transcripts; calendar sync; the correlation engine; impact snapshots | Nothing: chat, meetings and calendar stay the record |
| 9. Ledger cutover | Audit-firm review, opening balances, decommissioning, restore-drill sign-off | The current accounting system |

Steps 5, 7 and 8 overlap the ledger's parallel run, which dominates the calendar far more than building does.

**Observability, infrastructure stewardship and compliance are not steps.** They grow with every step and are part of what makes each module complete: its health indicators, runbook, backup coverage and export path. The obligation registry starts empty at the foundation and fills as each domain lands, so the audit review at cutover reads artifacts that have been running for months.

---

## 6. Risk, legal and gotcha register

### Legal

**Building your own accounting system is legal.** No law mandates particular software; obligations attach to records and outputs.

| Obligation | What it asks | How the platform meets it |
|---|---|---|
| Machine-readable records (IRS Rev. Proc. 98-25) | Records kept for the limitations period, a full trail from source document to return figure | The append-only ledger and its locked exports |
| Nonprofit accounting standards (ASC 958) | Two net asset classes, functional expense reporting, liquidity disclosure, four statements | The three-dimension line |
| The annual information return (Form 990) | Functional breakdowns, net asset classes, a written retention policy | Saved report definitions |
| State audit thresholds and solicitation registration | Apply wherever the organization solicits; a national donate button generally counts. Most states require registration | The tracker in section 4.7. Thresholds are confirmed with the organization's accountants, not assumed |
| Gift substantiation (IRS Pub. 1771) | Written acknowledgment at or above the threshold; quid pro quo disclosure, with penalties on the organization | Acknowledgment status on every gift and the exceptions report |
| Card data (PCI) | Hosted payment pages keep the organization in the lightest scope; script integrity on payment pages is still required | Only processor tokens are stored |
| Privacy | One state privacy law does not exempt nonprofits; **GDPR has no nonprofit exception**, and a global organization soliciting internationally should assume it applies | Data-subject export and erasure; erasure anonymizes the contact and keeps the financial entry |
| Retention | Seven years for financial records, permanent for governing documents | Object-locked exports |

### Risks

1. **A homegrown ledger and audit acceptance (highest).** Engage the audit firm when the ledger is designed. Hash-chained exports, and a monthly zero-difference parallel run for as long as the firm requires. No cutover without the firm's written comfort. The first audit on the new ledger will cost more.
2. **One builder.** Everything is exportable by design and mirrored where others can reach it. Decisions and runbooks live as pages in the system. The stack is ordinary enough for any TypeScript contractor with an agent to maintain. Someone else runs the annual restore drill. The board acknowledges the risk.
3. **Lock-in to ourselves.** Commercial systems have importers; nothing imports from a custom schema. Every entity has a documented export path from the start.
4. **Access drift.** Permissions rot as people change roles. Grants are native and audited, time-boxed for contractors, reviewed quarterly, and a change touching finance notifies the org admins.
5. **Parallel-run fatigue.** The mirror of the current accounting system is an automated import, not re-keying. The manual part is the monthly reconciliation review.
6. **Backup theater.** A scored restore drill each quarter, written up as a page.
7. **The shared-draft layer.** Live co-editing is the most intricate subsystem outside the ledger. It is contained by design: markdown is the complete record, properties are not merged through it, the libraries are widely used, and a draft never reaches readers until Save.
8. **Replicas on devices.** Laptops in sensitive countries hold synced content. Ledger, CRM and donor data never sync; sensitive field records are excluded by default; sync is by area with access enforced at sync time; revocation purges; an idle replica seals itself. A desktop may hold a sensitive area only under a sensitive hold, which is audited, lasts at most 90 days and is dropped at its end. Disk encryption is not yet checked: the owner deferred it while the desktop is in testing, so until it is, a held area sits on a laptop unencrypted.
9. **A story published above its consent.** That is a safety incident, not an editorial slip. The level is a filter on the server, a story inherits its engagement's sensitivity as a ceiling, the default is `internal`, and usage records make a withdrawal traceable.
10. **Module sprawl.** Modules that quietly join into each other's tables stop being modules within months. The build checks dependencies, and a module is complete only with its runbook, export path, verification and classification.
11. **Automation that hides its own failure.** A generated report or an agent's allocation is more dangerous wrong than absent. Evidence ledgers on every proposal, provenance on every figure, absence rendered in place, and the standing rule that agents assemble and people sign.
12. **Ledger pitfalls never to commit:** floats for money; changing or deleting a posted entry; balance enforced anywhere but the database; a stored balance column; dimensions bolted on later.
13. **Closed by default has a cost.** People who could once read everything now read their own areas and `00-09`. An org admin must deliberately grant org-wide viewing to those who should have it, and deliberately leave out anyone who should not see finance.
14. **Losing the key that wraps credentials loses every credential.** That key needs deletion protection and a reviewed policy, declared as infrastructure.
15. **A PDF cannot be handed to an outsider by link.** Downloads need sign-in. An outside recipient who must download without signing in needs a separate decision (section 7).

---

## 7. Open questions

Each needs a person's decision. None blocks work that does not touch it.

| # | Question | Where it bites |
|---|---|---|
| 1 | Is the monthly assessment an expense or contra-revenue? Decided with the audit firm | Ledger |
| 2 | Does the organization hold material balances in other currencies? If so, a revaluation engine is needed | Ledger |
| 3 | Is the accounting "program id" the department or a separate dimension? Confirmed with finance | Strategy collections, the budget's dimension map |
| 4 | How long must the ledger's parallel run be: months, or a full audited fiscal year? | Sequence, step 6 |
| 5 | E-signature: adopt an open-source service or a commercial one, or keep uploading signed copies? | Contracts |
| 6 | May the platform's own repository ever be granted a merge delegation? | Workflow |
| 7 | The BML template's deploy and publish connectors: what do they deliver to, and who approves? | Workflow, Publishing |
| 8 | Does a native phone app follow the installable web app, and how does it sign a person in, given that the browser's sign-in cookie is not available to it? | Knowledge base, Desktop & Offline |
| 9 | Private personal pages: are there any, given that a page's area is its scope? | Core |
| 10 | A general formula language for collections: wanted, or does the closed set suffice? | Collections |
| 11 | A structured location property, in place of grouping on a free-text address? | Directory |
| 12 | Answered 2026-12-08 by the owner: an offline edit with no conflict is sent on reconnect; a page whose title or body changed on both sides waits on the reconnect review with a proposed merge for the person to save or discard, and live shared drafts stay online (ADR 0067). Kept only so later numbers do not move | Desktop & Offline, the editor |
| 13 | What is the public delivery origin and revocation policy for a dashboard shown outside the organization? | Dashboards |
| 14 | Which runtimes beyond `uvx` may a measure use, and when may a measure use a credential? | Dashboards |
| 15 | May an outside recipient download an export without signing in? That needs a signed link and its secret | Documents |
| 16 | Old credential versions: what grace period before they are destroyed? | Credentials store |
| 17 | Named-person restrictions on a pinned credential: are they needed beyond the area grant and the binding? | Credentials store |
| 18 | Is the agent-execution layer the platform's own, or a hosted agent workspace that reaches the platform only through the MCP surface? Evaluated once communications and correlation are in place | Agents |
| 19 | The licence the repository is released under | The whole platform |
| 20 | Font Awesome Pro: is the licence confirmed, or do the free icons stay? | Design |
| 21 | Answered 2026-11-26 by the owner: one domain-wide-delegated service account, acting as each assistant mailbox for Gmail, as each person for Calendar and as one admin subject for the directory (ADR 0045). Kept only so later numbers do not move | Assistants |
| 22 | Answered 2026-11-26 by the owner: area 10-19 holds the personal harnesses, each assistant numbered from 10.51 upward and its number reused after final deletion (ADR 0046). Kept only so later numbers do not move | Assistants |
| 23 | May the content-free events of an assistant (that a request, turn or effect happened, and when) stay internal like every workflow's events, or do they need an owner-only log? Assumed: internal | Assistants |
| 24 | Answered 2026-11-26 by the owner: USD 20 a month each by default, an admin may change one person's; the assistants spend their own pool outside the platform's cap, the sum of their budgets under an optional `ASSISTANT_SPEND_CAP_MINOR` ceiling (ADR 0044). Kept only so later numbers do not move | Assistants, the spend breaker |
| 25 | Answered 2026-11-26 by the owner: the platform's OpenRouter account, locked to zero-data-retention endpoints; a person's own Claude subscription is not used (ADR 0006, ADR 0044). Kept only so later numbers do not move | Assistants |
| 26 | Answered 2026-11-26 by the owner: one year, and the person may delete their own sooner (ADR 0047). Kept only so later numbers do not move | Assistants |
| 27 | Does a due reminder still fire after the assistant's delegation has lapsed? Assumed: no; it is recorded as undelivered | Assistants |
| 28 | Answered 2026-11-26 by the owner: one bot per person (ADR 0043). Kept only so later numbers do not move | Assistants |
| 29 | Answered 2026-11-26 by the owner: each assistant is a Workspace user of its own, named by its person, holding a licence until 30 days after it is turned off (ADR 0046). Kept only so later numbers do not move | Assistants |
| 30 | Does Gmail write its own `Authentication-Results` on mail between users of the organization's own domain, with SPF for the sender's exact address, and does it remove a sender-supplied `mx.google.com` header? Until staging probes s8.1, s11.1 and s11.2 show it, email instructions stay behind `ASSISTANT_EMAIL_INSTRUCTIONS`, on in staging and off in production; answered by the owner (2026-11-29): once those probes pass, the flag goes on in production (ADR 0055); the verdict needs SPF for the exact address with DMARC or DKIM for the domain (ADR 0051). Whether to prove the sender from the person's own Sent folder, which needs a Gmail scope on the person, is the owner's decision | Assistants |
| 31 | Answered by the owner (2026-11-27, decision 14): an assistant may research read-only, with Brave Search, plain page reads rendered by Cloudflare Browser Run when needed, and Duffel flight offers, never booking (PA-19, ADR 0052). Expense reports from a forwarded receipt wait for the organization to choose an expense system. Answered by the owner (2026-11-29, ADR 0055): staging uses a Duffel test token; the caps in ADR 0052 stand; the assistant does not follow links found on pages it read (ADR 0054). Still open: the Brave plan and its terms, the production Duffel token and its charges (a live token, any search-to-book charge), and receipts, which wait for a choice of expense system | Assistants |
| 32 | Answered by the owner (2026-11-27, decision 15): both. A person no longer active has their assistant turned off automatically, and an org admin can turn off anyone's (PA-20, ADR 0053). An org admin now deactivates a leaver on Access (`deactivate_person`, ADR 0054), which turns their assistant off through the same sweep. Answered by the owner (2026-11-29, ADR 0055): yes, hourly, and a person restored in Google waits for an org admin's approval. When Google cannot check an assistant's name, the name is refused (ADR 0055) | Assistants |
| 33 | May an area admin hold a sensitive area on their own desktop? Assumed: no; another admin of the area or an org admin must grant it (ADR 0068) | Desktop & Offline, Access |
| 34 | Edits made in the desktop's markdown folder are sent as the signed-in person, whether the person or a local agent such as Claude Code made them. Is that acceptable, or must an agent's folder edits carry the agent's identity? | Desktop & Offline, Agents |
| 35 | When are desktop builds signed for macOS and Windows and given automatic updates, and who holds the signing keys? Until then builds are unsigned and update by hand (ADR 0068) | Desktop & Offline |
| 36 | May a sensitive hold also carry the properties classified sensitive in its area? Assumed: no; they stay off every replica (ADR 0068) | Desktop & Offline, Field Data |
