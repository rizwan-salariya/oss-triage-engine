# Open-Source Triage Engine

A closed-loop triage tool for open-source repositories. It pulls live data from GitHub and deps.dev, detects meaningful events with explicit rules, drafts a response, and **waits for a human to approve it** before anything is sent.

- **Live app:** https://oss-triage-engine-rjnd-inky.vercel.app
- **Repository:** https://github.com/rizwan-salariya/oss-triage-engine
- **Architecture note:** [ARCHITECTURE.md](./ARCHITECTURE.md)

All signal detection, scoring, and message drafting is deterministic TypeScript. **There are no LLM or AI API calls at runtime.** The same input data and thresholds always produce the same signals, scores, and drafts.

## What it does

The app follows five stages:

| Stage | What happens |
|---|---|
| **Sense** | Fetches pull requests, bug issues, and releases from the GitHub REST API, plus stars, forks, and the OpenSSF Scorecard from deps.dev. Handles pagination, bots, missing timestamps, PR/issue separation, and rate limits. |
| **Detect** | Applies three rule-based detectors with configurable thresholds: contributor churn, maintainer bottleneck, and post-release regression. |
| **Decide** | Scores every signal from 0 to 100, routes it to High-Priority, Medium, or Low-Priority, and shows the exact math behind the score. |
| **Draft** | Generates a ready-to-send message for each signal with metrics, UTC timestamps, and direct GitHub links. |
| **Human control** | An operator inspects why each rule fired, tunes thresholds live, edits the draft, and chooses **Approve and send**, **Snooze**, or **Override**. Approve sends a real outbound webhook. |

## Using the app

1. Open the live app. Three repositories (`tiangolo/fastapi`, `ClickHouse/ClickHouse`, `langchain-ai/langchain`) load automatically.
2. Type any public `owner/repo` into the box at the top and click **Analyze repo** to add it.
3. The dashboard shows signal counts, a priority mix, signals by type and by repo, and PR activity. Click a repository card, or an entry under **Top open signals**, to open that repo's signal view.
4. In the repo view, pick a queue (High-Priority, Medium, Low-Priority, or Closed) and optionally filter by signal type. Select a signal to see **why it fired**, with the exact metric math.
5. Move the threshold sliders (in the left panel, or on the dashboard) to re-run detection instantly. No refetch is needed.
6. Edit the drafted message if you like. Paste a webhook URL (for example from [webhook.site](https://webhook.site)) and click **Approve and send**. The message is delivered and the signal moves to **Closed**.
7. **Snooze** and **Override (false positive)** also move a signal to Closed under their own headings. **Reopen** brings it back.

Statuses and the webhook URL are saved in your browser (localStorage), so they survive a refresh.

## Run locally

Requirements: Node.js 20 or newer.

```bash
git clone https://github.com/rizwan-salariya/oss-triage-engine.git
cd oss-triage-engine
npm install
cp .env.example .env.local        # then edit .env.local
npm run dev                       # http://localhost:3000
```

`.env.local` needs one line:

```
GITHUB_TOKEN=your_github_token_here
```

Create a token at GitHub, Settings, Developer settings, Personal access tokens, Tokens (classic). **No scopes are needed** because only public data is read. A token raises the GitHub API limit from 60 to 5,000 requests per hour. Never commit `.env.local`; it is git-ignored.

Production build check:

```bash
npm run build
npm start
```

## Deploy

The app is deployed on Vercel. To deploy your own copy:

1. Push the repo to GitHub and import it at vercel.com (framework: Next.js).
2. Add the environment variable `GITHUB_TOKEN`.
3. Deploy. Every push to `main` redeploys automatically.

## Project structure

```
app/
  page.tsx                  Dashboard, repo view, threshold sliders, approval workflow (client)
  layout.tsx, globals.css   Shell and styling (light and dark themes)
  api/analyze/route.ts      GET /api/analyze?repo=owner/name  (fetch + 5-minute cache)
  api/dispatch/route.ts     POST /api/dispatch                (outbound webhook)
lib/
  config.ts                 Default thresholds (single source of truth)
  github.ts                 Data ingestion and normalization
  detect.ts                 Signal detection, scoring, routing, message drafting (pure functions)
```

## Tech stack

Next.js 16 (App Router), React 19, TypeScript. No database and no UI library; charts are plain inline SVG. Built with AI coding assistance, which the brief allows; the application itself makes no AI calls.

## Known limitations

See "Trade-offs and next steps" in [ARCHITECTURE.md](./ARCHITECTURE.md). In short: statuses live in the browser rather than a database, history is sampled rather than complete, and bug detection relies on the `bug` label.
