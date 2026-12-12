# Open-source triage engine

Sense -> Detect -> Decide -> Draft -> Human approval. All logic is deterministic TypeScript (no runtime LLM calls).

## Run locally
```
npm install
cp .env.example .env.local   # add GITHUB_TOKEN
npm run dev
```
Deploy: import the repo in Vercel and set `GITHUB_TOKEN`.

## Architecture
- `lib/github.ts` (Sense): fetches pulls, issues, releases from GitHub plus stars/Scorecard from deps.dev. Handles pagination (100/page, capped), bots (`type=Bot` or `[bot]` login), PRs inside `/issues` (`pull_request` field), missing timestamps, and rate limits (403/429 returns a readable error with reset time). Maintainer replies are only fetched for open PRs by repeat external contributors to save API calls.
- `lib/detect.ts` (Detect, Decide, Draft): pure function `detect(data, config)`.
  - Churn: open external non-draft PR, no maintainer comment/review, wait > SLA, prior merged PRs >= N. Score = 35 x min(wait/SLA, 2) + 6 x min(prior, 5).
  - Bottleneck: median open-to-merge time over the last 30d vs the prior 90d, flagged if ratio > threshold (needs >= 5 PRs each). Score = min(100, 40 x ratio).
  - Regression: bug-labelled issues in 7d after a release vs expected weekly rate, flagged if >= 3 and ratio >= threshold. Score = min(100, 30 x ratio + 2 x count).
  - Queues: High >= 70, Watchlist >= 40, else Noise. Every signal stores its math string.
- `app/page.tsx` (control plane): sliders re-run `detect` on cached data; messages are editable; Approve posts to `/api/dispatch`, which forwards to the webhook server-side (https only, private hosts blocked).
- Human control: automation only filters and drafts. Nothing is dispatched without a click on Approve.

## Trade-offs and next steps
- No database: statuses and the webhook URL live in localStorage (per browser). Next: Postgres/KV and an audit log.
- Capped history (500 PRs, 300 issues) keeps requests fast but can truncate baselines on very busy repos.
- Bug detection relies on a "bug" label. Next: title keywords and per-repo label mapping.
- Scoring weights are hand-set. Next: calibrate against labelled historical cases.
