import { Config } from "./config";

export type PR = { number: number; title: string; url: string; author: string; external: boolean; draft: boolean;
  state: string; created: string; merged: string | null; priorMerged: number; responded?: boolean | null };
export type Issue = { number: number; title: string; url: string; created: string; labels: string[] };
export type Release = { tag: string; url: string; published: string };
export type Data = { repo: string; prs: PR[]; issues: Issue[]; releases: Release[]; fetchedAt: string;
  health: { stars: number; forks: number; scorecard: number | null } | null };
export type Signal = { id: string; type: "churn" | "bottleneck" | "regression"; repo: string; title: string;
  score: number; queue: "High" | "Watchlist" | "Noise"; math: string; link: string; draft: string };

const median = (a: number[]) => { const s = [...a].sort((x, y) => x - y); const m = s.length >> 1;
  return s.length ? (s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2) : 0; };

const fmt = (x: number) => (x < 1 ? `${(x * 24).toFixed(1)}h` : `${x.toFixed(1)}d`);

const fmtDate = (t: string | number) => new Date(t).toISOString().slice(0, 16).replace("T", " ") + " UTC";

// Pure + deterministic: same data and config always give the same signals. No LLM calls.
export function detect(d: Data, c: Config, now = Date.now()): Signal[] {
  const out: Signal[] = [];
  const queue = (s: number) => (s >= c.highScore ? "High" : s >= c.watchScore ? "Watchlist" : "Noise");
  const age = (t: string) => (now - Date.parse(t)) / 864e5;

  // 1. Silent contributor churn
  for (const p of d.prs) {
    if (p.state !== "open" || p.draft || !p.external || p.responded !== false || p.priorMerged < c.minPriorMerged || p.priorMerged > c.maxPriorMerged) continue;
    const w = age(p.created);
    if (w <= c.slaDays) continue;
    const a = 35 * Math.min(w / c.slaDays, 2), b = 6 * Math.min(p.priorMerged, 5);
    const s = Math.min(100, Math.round(a + b));
    out.push({ id: `${d.repo}#pr${p.number}`, type: "churn", repo: d.repo, score: s, queue: queue(s), link: p.url,
      title: `Contributor churn risk: ${p.author} on #${p.number}`,
      math: `35 x min(${w.toFixed(1)}d / ${c.slaDays}d SLA, 2) = ${a.toFixed(1)}  +  6 x min(${p.priorMerged} prior merged, 5) = ${b}  ->  ${s}`,
      draft: `:wave: Contributor at risk on ${d.repo}: @${p.author} (${p.priorMerged} prior merged PRs) opened "${p.title}" on ${fmtDate(p.created)} (${w.toFixed(1)} days ago) with no maintainer reply (SLA ${c.slaDays}d). Can someone take a look? ${p.url}` });
  }

  // 2. Maintainer bottleneck: median open->merge time, recent window vs baseline window
  const merged = d.prs.filter((p) => p.merged).map((p) => ({ m: age(p.merged!), days: (Date.parse(p.merged!) - Date.parse(p.created)) / 864e5 }));
  const rec = merged.filter((x) => x.m <= c.recentDays).map((x) => x.days);
  const base = merged.filter((x) => x.m > c.recentDays && x.m <= c.recentDays + c.baselineDays).map((x) => x.days);
  if (rec.length >= 5 && base.length >= 5) {
    const mr = median(rec), mb = median(base), ratio = mr / Math.max(mb, 0.01);
    if (ratio > c.bottleneckRatio && mr - mb >= c.minBottleneckDays) {
      const s = Math.min(100, Math.round(40 * ratio));
      out.push({ id: `${d.repo}:bottleneck`, type: "bottleneck", repo: d.repo, score: s, queue: queue(s),
        link: `https://github.com/${d.repo}/pulls?q=is%3Apr+is%3Amerged`, title: `Maintainer bottleneck: merge time ${ratio.toFixed(1)}x baseline`,
        math: `median recent = ${fmt(mr)} (n=${rec.length}), baseline = ${fmt(mb)} (n=${base.length}), needs gap >= ${c.minBottleneckDays}d, ratio = ${ratio.toFixed(2)}  ->  min(100, 40 x ratio) = ${s}`,
        draft: `:warning: Review turnaround is slowing on ${d.repo}: median time-to-merge is ${fmt(mr)} over the last ${c.recentDays}d vs ${fmt(mb)} in the prior ${c.baselineDays}d (${ratio.toFixed(1)}x). Measured ${fmtDate(now)}. Worth a maintainer sync.` });
    }
  }

  // 3. Post-release regression: bug issues in the window after a release vs expected rate
  const bugs = d.issues.filter((i) => i.labels.some((l) => /bug/i.test(l)));
  const perWindow = bugs.filter((i) => age(i.created) <= c.baselineDays).length / (c.baselineDays / c.regressionWindowDays);
  const expected = Math.max(perWindow, 1);
  // Each bug issue is attributed to ONE release: the latest release published before it (within the window).
  const rels = [...d.releases].sort((x, y) => Date.parse(y.published) - Date.parse(x.published));
  const counts = new Map<string, number>();
  for (const i of bugs) {
    const t = Date.parse(i.created);
    const r = rels.find((x) => Date.parse(x.published) <= t);
    if (r && t <= Date.parse(r.published) + c.regressionWindowDays * 864e5) counts.set(r.tag, (counts.get(r.tag) || 0) + 1);
  }
  const reg: Signal[] = [];
  for (const r of rels) {
    if (age(r.published) > 60) continue;
    const cnt = counts.get(r.tag) || 0;
    const ratio = cnt / expected;
    if (cnt >= 3 && ratio >= c.regressionRatio) {
      const s = Math.min(100, Math.round(15 * ratio + 2 * cnt));
      reg.push({ id: `${d.repo}@${r.tag}`, type: "regression", repo: d.repo, score: s, queue: queue(s), link: r.url,
        title: `Post-release regression after ${r.tag}`,
        math: `${cnt} bug issues in ${c.regressionWindowDays}d after release vs expected ${expected.toFixed(1)}, ratio = ${ratio.toFixed(2)}  ->  min(100, 15 x ratio + 2 x ${cnt}) = ${s}`,
        draft: `:rotating_light: Possible regression in ${d.repo} ${r.tag}: ${cnt} bug issues opened within ${c.regressionWindowDays} days of its release on ${fmtDate(r.published)} (normal is about ${expected.toFixed(1)}). Release: ${r.url}` });
    }
  }
  out.push(...reg.sort((x, y) => y.score - x.score).slice(0, 5)); // at most 5 regression signals per repo
  return out.sort((a, b) => b.score - a.score);
}
