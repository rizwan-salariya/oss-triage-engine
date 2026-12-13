# Architecture and System Overview

This document covers the three things the assignment asks for: the **system and rule overview**, the **workflow and control design**, and the **trade-offs and next steps**.

## 1. System and rule overview

### 1.1 Pipeline

```mermaid
flowchart LR
  A[GitHub REST API] --> C[Sense: lib/github.ts]
  B[deps.dev API] --> C
  C --> D[/api/analyze<br/>5-minute cache/]
  D --> E[Browser state]
  E --> F[Detect + Decide + Draft<br/>lib/detect.ts]
  G[Threshold sliders] --> F
  F --> H[Operator queues<br/>High / Medium / Low / Closed]
  H -->|Approve| I[/api/dispatch/]
  I --> J[Webhook<br/>Slack or webhook.site]
  H -->|Snooze / Override| K[Closed]
```

- **Server side:** `/api/analyze` fetches and normalizes data. The GitHub token stays on the server as an environment variable and is never sent to the browser.
- **Client side:** the normalized data is held in React state. `detect()` is a pure function that runs in the browser, so moving a threshold slider re-computes every signal instantly without another network call.
- **Outbound action:** only `/api/dispatch` can send anything out, and it is only called from the **Approve and send** button.

### 1.2 Data sources and edge cases handled

| Source | Endpoints | Used for |
|---|---|---|
| GitHub REST API | `/repos/{r}/pulls?state=all`, `/repos/{r}/issues?state=all&labels=bug&since=<120 days>`, `/repos/{r}/releases`, plus `/issues/{n}/comments` and `/pulls/{n}/reviews` for candidate PRs | PR timing, bug issues, releases, maintainer replies |
| deps.dev v3alpha | `/v3alpha/projects/github.com%2F{owner}%2F{repo}` | Stars, forks, OpenSSF Scorecard |

| Edge case | How it is handled |
|---|---|
| **Pagination** | Requests 100 items per page until a short page arrives or a page cap is hit (5 pages of PRs, 3 pages of issues). |
| **Rate limits** | GitHub 403/429 responses become a readable error that includes the reset time from `x-ratelimit-reset`. A token is used when configured. |
| **Bot accounts** | Authors with `type === "Bot"` or a login ending in `[bot]` are dropped from PRs, issues, and reply checks. |
| **PRs inside `/issues`** | GitHub returns both from `/issues`. Anything with a `pull_request` field is removed from the issue list. |
| **Missing timestamps** | PRs, issues, and releases without `created_at` or `published_at` are skipped. Draft releases are skipped. |
| **Invalid or missing repos** | A 404 returns "Repository not found" and an invalid `owner/repo` format is rejected before any request. |
| **deps.dev failure** | Health data is optional. If the call fails, the repo still analyzes without stars or Scorecard. |
| **Failed reply lookup** | If the comment or review lookup for one PR fails, that PR is marked "unknown" and is not flagged, to avoid false alarms. |

**Who counts as an external contributor.** GitHub's `author_association` is used: authors marked `OWNER`, `MEMBER`, or `COLLABORATOR` are treated as maintainers. Everyone else is external. A **maintainer reply** is a comment or review on the PR by a non-bot user with one of those three associations who is not the PR author.

### 1.3 Signals and formulas

All thresholds live in `lib/config.ts` and are adjustable live in the UI.

| Setting | Default | Meaning |
|---|---|---|
| `slaDays` | 7 | Days a PR may wait for a maintainer reply |
| `minPriorMerged` | 2 | Prior merged PRs that make someone a repeat contributor |
| `maxPriorMerged` | 25 | Above this, the author is treated as a core maintainer |
| `recentDays` / `baselineDays` | 30 / 90 | Windows for the bottleneck comparison |
| `bottleneckRatio` / `minBottleneckDays` | 1.5 / 1 | Ratio and absolute-gap conditions |
| `regressionWindowDays` / `regressionRatio` | 7 / 2 | Window after a release and spike multiplier |
| `highScore` / `watchScore` | 70 / 40 | Queue cut-offs |

#### Signal 1: Silent contributor churn

A repeat external contributor has an open pull request that no maintainer has answered within the SLA.

**Fires when:** the PR is open and not a draft, the author is external, no maintainer reply exists, `minPriorMerged <= prior merged PRs <= maxPriorMerged`, and `wait days > slaDays`.

```
score = min(100, round( 35 x min(wait / SLA, 2)  +  6 x min(prior merged, 5) ))
```

*Worked example:* a contributor with 4 prior merged PRs opened a PR 10 days ago with no reply, SLA 7 days: `35 x min(1.43, 2) = 50.0`, `6 x 4 = 24`, score `74`, so **High-Priority**.

#### Signal 2: Maintainer bottleneck

Median time from PR opened to merged has risen well above the recent baseline.

**Fires when:** there are at least 5 merged PRs in each window, `median(recent 30d) / median(previous 90d) > bottleneckRatio`, **and** the recent median is at least `minBottleneckDays` slower in absolute terms.

```
score = min(100, round( 40 x ratio ))
```

*Worked example:* recent median 3.0 days, baseline 1.5 days: ratio 2.0, gap 1.5 days, score `80`, so **High-Priority**. Medians are used rather than means so a few very slow PRs do not distort the result.

#### Signal 3: Post-release regression

A spike in newly opened bug issues shortly after a release.

**Fires when:** for a release published in the last 60 days, the bug issues opened within `regressionWindowDays` after it number at least 3 and reach `regressionRatio` times the expected rate. The expected rate is `max(bug issues in the last 90 days / (90 / 7), 1)` per window. A bug issue is one carrying a label that contains "bug". Each bug issue counts toward only **one** release, the latest published before it, so back-to-back patch releases do not double-count. At most 5 regression signals are shown per repo.

```
score = min(100, round( 15 x ratio  +  2 x bug count ))
```

*Worked example:* 17 bug issues in 7 days after a release against an expected 4.6: ratio 3.70, score `min(100, 55.5 + 34) = 90` (rounded), so **High-Priority**.

### 1.4 Decide, route, and draft

- **Queues:** score at or above 70 is **High-Priority**, 40 to 69 is **Medium**, below 40 is **Low-Priority**. Signals sort by score within each queue.
- **Transparency:** every signal stores a plain-text `math` string with the exact numbers used, shown in the detail panel.
- **Drafts:** each signal type has a fixed template filled with real values: repo, author or release, counts, durations, **UTC timestamps**, and direct GitHub links. Drafts are plain strings the operator can edit before sending.

## 2. Workflow and control design

**Automation stops at the draft.** The system senses, detects, scores, routes, and drafts on its own. It cannot send anything.

```
automatic:   fetch -> clean -> detect -> score -> route -> draft
human:       inspect -> (tune thresholds) -> (edit draft) -> Approve | Snooze | Override
```

- **Approve and send:** the only action that causes an external effect. The browser calls `/api/dispatch`, which POSTs `{ text, id, link, approvedAt }` as JSON to the operator's webhook. The signal moves to **Closed** only after the webhook returns success. A failure shows an error and the signal stays open.
- **Snooze:** removes the signal from the working queues without sending anything.
- **Override (false positive):** records that the rule was wrong for this case.
- **Reopen:** returns any closed signal to its queue.
- **Queues vs Closed:** High-Priority, Medium, and Low-Priority show only **open** items. Closed items are grouped by outcome (approved, snoozed, overridden).
- **Operator visibility:** for each signal the operator can see the rule that fired, the inputs and arithmetic, and a link to the GitHub item before deciding.
- **Webhook safety:** `/api/dispatch` accepts only `https` URLs and rejects localhost and private-network hostnames. The webhook runs from the server, which avoids browser CORS limits.

## 3. Trade-offs and next steps

### Trade-offs made over the weekend

| Decision | Reason | Cost |
|---|---|---|
| **No database.** Statuses and the webhook URL live in browser localStorage. | Fastest path to a working human-in-the-loop flow. | Status is per browser, not shared across operators, and there is no audit log. |
| **Sampled history.** Latest 500 PRs, up to 300 bug issues from the last 120 days, 15 releases. | Keeps each request fast and within GitHub limits. | On very busy repos, baselines and weekly charts understate older weeks. Charts are labelled "sample". |
| **Bug detection by label.** | Simple and explainable. | Repos that do not use a `bug` label produce no regression signals. |
| **Maintainer detection is a heuristic.** `author_association` plus a merged-PR cutoff. | Cannot see private org membership. | A very active outside contributor may be skipped, and a private-membership maintainer below the cutoff may be flagged. The cutoff is adjustable in the UI. |
| **Hand-set score weights.** | Transparent and easy to explain. | Not calibrated against labelled historical outcomes. |
| **Detection runs in the browser.** | Instant slider feedback. | The ruleset ships to the client, and very large datasets would need server-side detection. |
| **In-memory 5-minute cache.** | Faster repeat loads, fewer API calls. | Per server instance, not shared, and cleared on redeploy. |
| **Snooze does not expire.** | Keeps the workflow simple. | Snoozed items need a manual Reopen. |

### Iteration notes

Three defects were found by testing against real repositories and fixed:

1. **Regression flood.** The first version produced 27 High signals because overlapping patch releases double-counted the same bug issues and the baseline had too little history. Fixed by attributing each issue to one release, fetching bug issues directly over 120 days, and capping signals per repo.
2. **Meaningless bottleneck.** On repos that merge within hours, "0.0 days vs 0.0 days" gave a ratio above threshold. Fixed with a minimum absolute gap and by showing hours for sub-day values.
3. **Maintainers flagged as churn.** A highly active author was reported as an unanswered outside contributor. Fixed with the adjustable maintainer cut-off.

### Next steps

- Persist signals and decisions in a database (for example Postgres) with an audit log of who approved what and when.
- Add automated unit tests for `lib/detect.ts`, using recorded GitHub fixtures.
- Fetch full history incrementally with `since` and conditional requests (ETags) to avoid sampling and save rate limit.
- Make bug detection configurable per repo (label names, title keywords, issue types).
- Calibrate score weights against labelled outcomes, using the Approve and Override decisions as feedback.
- Resolve maintainer status via team membership or the `CODEOWNERS` file instead of a heuristic.
- Auto-expire Snooze after a chosen duration, and add Slack-native delivery with a retry queue.
- Support user-supplied GitHub tokens and per-operator accounts.
