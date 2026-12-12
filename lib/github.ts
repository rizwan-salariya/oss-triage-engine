import { Data, PR, Issue } from "./detect";

const API = "https://api.github.com";
const INTERNAL = ["OWNER", "MEMBER", "COLLABORATOR"];
export class GhError extends Error { constructor(public status: number, m: string) { super(m); } }
const isBot = (u: any) => !u || u.type === "Bot" || /\[bot\]$/i.test(u.login || "");

async function gh(path: string, token?: string): Promise<any> {
  const res = await fetch(API + path, { cache: "no-store", headers: { Accept: "application/vnd.github+json",
    "User-Agent": "oss-triage-engine", ...(token ? { Authorization: `Bearer ${token}` } : {}) } });
  if (res.status === 403 || res.status === 429) {
    const reset = res.headers.get("x-ratelimit-reset");
    throw new GhError(429, `GitHub rate limit hit${reset ? `; resets ${new Date(+reset * 1000).toISOString()}` : ""}. Add a GITHUB_TOKEN.`);
  }
  if (res.status === 404) throw new GhError(404, "Repository not found");
  if (!res.ok) throw new GhError(res.status, `GitHub error ${res.status}`);
  return res.json();
}

// Pagination: request 100 per page until a short page comes back (or maxPages is reached).
async function paged(path: string, token: string | undefined, maxPages: number): Promise<any[]> {
  const out: any[] = [];
  for (let p = 1; p <= maxPages; p++) {
    const page = await gh(`${path}${path.includes("?") ? "&" : "?"}per_page=100&page=${p}`, token);
    out.push(...page);
    if (page.length < 100) break;
  }
  return out;
}

async function deps(repo: string) {
  try {
    const r = await fetch(`https://api.deps.dev/v3alpha/projects/github.com%2F${repo.replace("/", "%2F")}`, { cache: "no-store" });
    if (!r.ok) return null;
    const j = await r.json();
    return { stars: j.starsCount ?? 0, forks: j.forksCount ?? 0, scorecard: j.scorecard?.overallScore ?? null };
  } catch { return null; }
}

export async function fetchRepo(repo: string, token?: string): Promise<Data> {
  const [rawPrs, rawIssues, rawRel, health] = await Promise.all([
    paged(`/repos/${repo}/pulls?state=all&sort=created&direction=desc`, token, 5),
    paged(`/repos/${repo}/issues?state=all&labels=bug&since=${new Date(Date.now() - 120 * 864e5).toISOString()}&sort=created&direction=desc`, token, 3),
    gh(`/repos/${repo}/releases?per_page=15`, token),
    deps(repo),
  ]);

  const human = rawPrs.filter((p) => p.created_at && !isBot(p.user));            // drop bots + missing timestamps
  const mergedBy: Record<string, number> = {};
  human.forEach((p) => { if (p.merged_at) mergedBy[p.user.login] = (mergedBy[p.user.login] || 0) + 1; });

  const prs: PR[] = human.map((p) => ({
    number: p.number, title: p.title, url: p.html_url, author: p.user.login, draft: !!p.draft, state: p.state,
    external: !INTERNAL.includes(p.author_association), created: p.created_at, merged: p.merged_at || null,
    priorMerged: (mergedBy[p.user.login] || 0) - (p.merged_at ? 1 : 0),
  }));

  // Has a maintainer replied? Only checked for open PRs by repeat external contributors (saves API calls).
  const cand = prs.filter((p) => p.state === "open" && !p.draft && p.external && p.priorMerged >= 1).slice(0, 30);
  await Promise.all(cand.map(async (p) => {
    try {
      const [c, r] = await Promise.all([
        gh(`/repos/${repo}/issues/${p.number}/comments?per_page=100`, token),
        gh(`/repos/${repo}/pulls/${p.number}/reviews?per_page=100`, token),
      ]);
      p.responded = [...c, ...r].some((x: any) => x.user && x.user.login !== p.author && !isBot(x.user) && INTERNAL.includes(x.author_association));
    } catch { p.responded = null; }
  }));

  // /issues also returns PRs: drop anything with a pull_request field.
  const issues: Issue[] = rawIssues.filter((i) => !i.pull_request && i.created_at && !isBot(i.user))
    .map((i) => ({ number: i.number, title: i.title, url: i.html_url, created: i.created_at, labels: i.labels.map((l: any) => l.name || "") }));
  const releases = (rawRel as any[]).filter((r) => r.published_at && !r.draft)
    .map((r) => ({ tag: r.tag_name, url: r.html_url, published: r.published_at }));

  return { repo, prs, issues, releases, health, fetchedAt: new Date().toISOString() };
}
