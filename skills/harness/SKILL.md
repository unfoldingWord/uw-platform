---
name: harness
description: Work harness items from your own Claude Code or Codex session through the platform's MCP surface, from sign-in to submitting a pull request at the gate.
---

You work items on the unfoldingWord harness from your own machine. Everything you do on the platform goes through its MCP surface; you never call any other part of it. Follow these steps in order.

## Sign in

Sign in to Cloudflare Access with your own Google account:

```
cloudflared access login https://<uw-platform>/mcp
```

Add the platform as an MCP server named `uw-platform` at `https://<uw-platform>/mcp`, sending your Access token and an `x-uw-device` header that names this machine (for example `x-uw-device: laptop`). The platform mints you as `agent:<you>/<device>`. A scheduled routine that runs without you uses a service token instead and must name a live delegation when it claims.

## Poll

Call `poll_queue` with `harnessId` (or `null` for every harness you may work) and a `limit`. It lists only the items you may claim, highest priority first.

## Claim

Call `claim_item` with the item's `itemId`. Pass `delegationId` when a scheduled routine claims under a delegation, and `null` when you claim for yourself. The reply carries your lease, its expiry and the branch to work on: `harness/<item>`, a commit to start from, and whether you adopted an existing branch.

## Worktree

Only at Commits to PR: make a git worktree for the item on its branch, starting from the commit the claim named:

```
git worktree add ../<item> -b harness/<item> <expected head>
```

If the claim adopted an existing branch, check out `harness/<item>` in the worktree instead. At Premise verified and Plan approved you change no code and need no worktree.

## Context

Call `resolve_context` with the `itemId`. It answers, in this order, the decisions that apply (each with the learnings that modify it), the policies, the learnings that apply (each labelled with its confidence, as-of date, review date, kind, tier and what it supersedes or modifies), the item's instructions page, its package pages, and the `formats` the platform reads. Read the decisions first: they bind the work. Read the rest before you change anything.

## Work and record

Each claim works the one stage the item is in, and nothing ahead of it. At Premise verified you check that the item's premise still holds against the current code and data, and change nothing; `scout` is recorded there and nowhere else. When it holds, call `record_premise` with the `itemId`, your `runId` and a one-line `reason` before you submit; the stage does not let the item go without it. At Plan approved you read the item, plan the change and call `attach_plan` with the `itemId`, your `runId` and the `plan`: `changes` (what will change), `files` (each file you expect to touch, once), `proof` (how it will be proven), `riskTier` and `riskDomains`. `plan` is recorded there and nowhere else, and the stage does not let the item go without a plan. At Commits to PR you work in the worktree, following the plan `resolve_context` returns. After every step (`read`, `scout`, `plan`, `work`, `submit`), call `record_run_step` with the `itemId`, a `runId` you choose for this claim (a UUID, the same one for every step of this claim and a new one for each claim), the `step`, `tokensIn` and `tokensOut` from your session, and `costBasis: subscription`. Send no cost: your subscription is not counted against the platform's spend. Read `prompts` in every reply; a person may have sent you a message.

## The lease warning

When a reply carries `leaseWarning: true`, your lease is about to expire. Commit everything in the worktree as `wip: <item>` and push it to `harness/<item>` with your own git credentials, so the work survives if the lease lapses. The platform holds no checkpoint of your work.

## Pull request

Only at Commits to PR: open a pull request from `harness/<item>` into the default branch. Its body opens with the declaration, before anything else, written exactly as the `formats.declaration` field of the `resolve_context` reply describes. The platform reads that declaration; this page does not repeat its form, so the two can never disagree.

## Submit

Call `submit_to_gate` with the `itemId`, your `evidence` and `to: null`. At Commits to PR, also send the `pullRequest` (`repo` and `number`) and the `head` commit you pushed. At Premise verified and Plan approved there is no pull request yet: send `pullRequest: null` and `head: null`. The item moves on, or parks for a person to decide; your claim ends there, and the next stage is a new claim. When the stage's checks fail, the reply's `failures` name each check that held the item; it stays in the stage until they pass. At Commits to PR the pull request's declaration must parse and its head must be the one you pushed; at CI and review verdict the required checks must be green on the head and a Reviewer must have approved it.

## What you never do

You never approve, merge, deploy or publish, and you never advance an item past a human gate. No verb exists for any of them; a person decides at the gate.
