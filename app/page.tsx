"use client";
import { useEffect, useMemo, useState } from "react";
import { DEFAULTS, Config } from "@/lib/config";
import { detect, Data } from "@/lib/detect";

const PRELOAD = ["tiangolo/fastapi", "ClickHouse/ClickHouse", "langchain-ai/langchain"];
type Item = { status: "open" | "approved" | "snoozed" | "overridden"; draft?: string };
type Queue = "High" | "Watchlist" | "Noise";
type Tab = Queue | "Resolved";
const GROUP: Record<string, string> = { approved: "Approved and sent", snoozed: "Snoozed", overridden: "Overridden (false positives)" };
const ORDER = ["approved", "snoozed", "overridden"];
const COLOR: Record<Queue, string> = { High: "var(--high)", Watchlist: "var(--watch)", Noise: "var(--noise)" };
const TYPE: Record<string, string> = { churn: "Contributor churn", bottleneck: "Bottleneck", regression: "Regression" };
const SLIDERS: [keyof Config, string, number, number, number][] = [
  ["slaDays", "Churn SLA (days)", 1, 30, 1], ["minPriorMerged", "Min prior merged PRs", 1, 10, 1], ["maxPriorMerged", "Maintainer cutoff (merged PRs)", 5, 100, 5],
  ["bottleneckRatio", "Bottleneck ratio", 1, 4, 0.1], ["regressionRatio", "Regression ratio", 1, 5, 0.5],
  ["highScore", "High score cutoff", 50, 95, 5], ["watchScore", "Watchlist cutoff", 10, 60, 5],
];

function weekly(d: Data, weeks = 8) {
  const a: number[] = Array(weeks).fill(0), now = Date.now();
  d.prs.forEach((p) => { const w = Math.floor((now - Date.parse(p.created)) / (7 * 864e5)); if (w >= 0 && w < weeks) a[weeks - 1 - w]++; });
  return a;
}
function Spark({ v }: { v: number[] }) {
  const m = Math.max(...v, 1);
  return (<svg className="spark" viewBox={`0 0 ${v.length * 14} 40`} role="img" aria-label={`PRs opened per week: ${v.join(", ")}`}>
    {v.map((x, i) => <rect key={i} x={i * 14 + 2} width={10} y={40 - (x / m) * 38} height={Math.max((x / m) * 38, 1)} rx={2} />)}</svg>);
}

export default function Home() {
  const [data, setData] = useState<Record<string, Data>>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState<string[]>([]);
  const [cfg, setCfg] = useState<Config>(DEFAULTS);
  const [items, setItems] = useState<Record<string, Item>>({});
  const [tab, setTab] = useState<Tab>("High");
  const [sel, setSel] = useState<string | null>(null);
  const [repoFilter, setRepoFilter] = useState<string | null>(null);
  const [repoInput, setRepoInput] = useState("");
  const [hook, setHook] = useState("");
  const [msg, setMsg] = useState("");
  const [note, setNote] = useState("");
  const [dark, setDark] = useState(false);

  async function load(repo: string) {
    setLoading((l) => [...l, repo]);
    try {
      const r = await fetch(`/api/analyze?repo=${encodeURIComponent(repo)}`);
      const j = await r.json();
      if (!r.ok) throw new Error(j.error);
      setData((d) => ({ ...d, [repo]: j })); setErrors((e) => { const n = { ...e }; delete n[repo]; return n; });
      setNote(`Analyzed ${repo}: ${detect(j, cfg).length} signals found at the current thresholds.`);
    } catch (e: any) { setErrors((x) => ({ ...x, [repo]: e.message })); }
    setLoading((l) => l.filter((x) => x !== repo));
  }
  useEffect(() => {
    try { setItems(JSON.parse(localStorage.getItem("items") || "{}")); setHook(localStorage.getItem("hook") || ""); } catch {}
    PRELOAD.forEach(load);
  }, []);
  useEffect(() => { try { localStorage.setItem("items", JSON.stringify(items)); } catch {} }, [items]);
  useEffect(() => { try { localStorage.setItem("hook", hook); } catch {} }, [hook]);

  useEffect(() => { try { const t = localStorage.getItem("theme"); setDark(t ? t === "dark" : window.matchMedia("(prefers-color-scheme: dark)").matches); } catch {} }, []);
  useEffect(() => { document.documentElement.dataset.theme = dark ? "dark" : "light"; }, [dark]);
  const toggleTheme = () => { const n = !dark; setDark(n); try { localStorage.setItem("theme", n ? "dark" : "light"); } catch {} };

  const signals = useMemo(() => Object.values(data).flatMap((d) => detect(d, cfg)).sort((a, b) => b.score - a.score), [data, cfg]);
  const status = (id: string) => items[id]?.status || "open";
  const scoped = repoFilter ? signals.filter((s) => s.repo === repoFilter) : signals;
  const count = (q: Queue) => scoped.filter((s) => s.queue === q && status(s.id) === "open").length;
  const resolved = scoped.filter((s) => status(s.id) !== "open").sort((a, b) => ORDER.indexOf(status(a.id)) - ORDER.indexOf(status(b.id)));
  const shown = tab === "Resolved" ? resolved : scoped.filter((s) => s.queue === tab && status(s.id) === "open");
  const cur = shown.find((s) => s.id === sel) || null;
  const st = cur ? items[cur.id] || { status: "open" as const } : null;
  const setItem = (id: string, p: Partial<Item>) => setItems((m) => ({ ...m, [id]: { ...(m[id] ?? { status: "open" as const }), ...p } }));
  const finish = (id: string, s: "snoozed" | "overridden", title: string) => { setItem(id, { status: s }); setNote(`${s === "snoozed" ? "Snoozed" : "Overridden"}: ${title}. Moved to Resolved.`); setSel(null); };
  const awaiting = signals.filter((s) => s.queue !== "Noise" && status(s.id) === "open").length;
  const approved = signals.filter((s) => status(s.id) === "approved").length;
  const total = Math.max(signals.length, 1);

  async function approve() {
    if (!cur) return;
    setMsg("Sending...");
    const r = await fetch("/api/dispatch", { method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ webhookUrl: hook, text: st?.draft ?? cur.draft, id: cur.id, link: cur.link }) });
    const j = await r.json();
    if (r.ok) { setItem(cur.id, { status: "approved" }); setNote(`Approved and sent: ${cur.title}. Moved to Resolved.`); setSel(null); setMsg(""); } else setMsg(j.error || "Failed to send");
  }

  return (<>
    <header className="top"><div className="wrap">
      <div className="titlebar"><h1>Open-source triage engine</h1><button className="theme" onClick={toggleTheme} aria-label="Switch between light and dark mode">{dark ? "Light mode" : "Dark mode"}</button></div>
      <p>Detects contributor churn, review bottlenecks, and post-release regressions. Nothing is sent until you approve it.</p>
      <div className="tools">
        <input type="text" aria-label="Repository" placeholder="Analyze a repo: owner/repo" value={repoInput} onChange={(e) => setRepoInput(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter" && repoInput.trim()) { load(repoInput.trim()); setRepoInput(""); } }} />
        <button onClick={() => { if (repoInput.trim()) { load(repoInput.trim()); setRepoInput(""); } }}>Analyze repo</button>
      </div>
    </div></header>

    <main className="wrap">
      <div className="kpis">
        <div className="kpi"><b>{signals.length}</b><span>Signals detected</span></div>
        <div className="kpi k-high"><b>{signals.filter((s) => s.queue === "High" && status(s.id) === "open").length}</b><span>High priority (open)</span></div>
        <div className="kpi k-watch"><b>{awaiting}</b><span>Awaiting your review</span></div>
        <div className="kpi k-ok"><b>{approved}</b><span>Approved and sent</span></div>
      </div>

      <div className="panel">
        <h2>Queue mix</h2>
        <div className="stack" role="img" aria-label="Share of signals by queue">
          {(["High", "Watchlist", "Noise"] as Queue[]).map((q) => <i key={q} style={{ width: `${(signals.filter((s) => s.queue === q).length / total) * 100}%`, background: COLOR[q] }} />)}
        </div>
        <div className="legend">{(["High", "Watchlist", "Noise"] as Queue[]).map((q) => <span key={q}><span className="dot" style={{ background: COLOR[q] }} />{q}: {signals.filter((s) => s.queue === q).length}</span>)}</div>
        <p className="muted" style={{ margin: "8px 0 0" }}>
          {loading.length ? `Loading ${loading.join(", ")}... ` : ""}{note}
        </p>
        {Object.entries(errors).map(([r, e]) => <p key={r} className="err">{r}: {e}</p>)}
      </div>

      <div className="repos">
        {Object.values(data).map((d) => {
          const mine = signals.filter((s) => s.repo === d.repo);
          return (
            <button key={d.repo} className={`repo ${repoFilter === d.repo ? "on" : ""}`} onClick={() => { setRepoFilter(repoFilter === d.repo ? null : d.repo); setSel(null); setMsg(""); }}>
              <h3>{d.repo}</h3>
              <div className="stats"><span><b>{mine.length}</b> signals</span><span><b>{d.prs.length}</b> PRs</span>
                {d.health && <span><b>{d.health.stars.toLocaleString()}</b> stars</span>}</div>
              {d.health?.scorecard != null && (<><span className="muted">OpenSSF Scorecard {d.health.scorecard}/10</span>
                <div className="meter"><i style={{ width: `${d.health.scorecard * 10}%` }} /></div></>)}
              <span className="muted">PRs opened per week (last 8, from fetched sample)</span>
              <Spark v={weekly(d)} />
              <div className="chips">{Object.keys(TYPE).map((t) => { const n = mine.filter((s) => s.type === t).length; return n ? <span key={t} className="chip">{TYPE[t]} {n}</span> : null; })}</div>
            </button>);
        })}
      </div>
      {repoFilter && <p className="muted">Showing signals for {repoFilter}. Click the card again to show all repos.</p>}

      <details className="panel"><summary>Tune thresholds</summary>
        <div className="sliders">
          {SLIDERS.map(([k, label, min, max, step]) => (
            <label key={k}>{label}: <b>{cfg[k]}</b>
              <input type="range" min={min} max={max} step={step} value={cfg[k]} onChange={(e) => setCfg({ ...cfg, [k]: Number(e.target.value) })} /></label>))}
        </div>
      </details>

      <div className="grid">
        <div>
          <div className="tabs">{(["High", "Watchlist", "Noise", "Resolved"] as Tab[]).map((q) => (
            <button key={q} className={tab === q ? "on" : ""} onClick={() => { setTab(q); setSel(null); setMsg(""); }}>{q} ({q === "Resolved" ? resolved.length : count(q)})</button>))}</div>
          {shown.length === 0 && <p className="muted">{tab === "Resolved" ? "Nothing resolved yet. Approved, snoozed, and overridden signals appear here." : "No open signals in this queue. Loosen a threshold or analyze another repo."}</p>}
          {tab === "Resolved" && resolved.length > 0 && <button onClick={() => { setItems({}); setSel(null); }}>Clear resolved history</button>}
          {shown.map((s, i) => (
            <div key={s.id}>{tab === "Resolved" && (i === 0 || status(shown[i - 1].id) !== status(s.id)) && <h2 className="grp">{GROUP[status(s.id)]}</h2>}<button className={`item ${s.queue} ${sel === s.id ? "sel" : ""}`} onClick={() => { setSel(s.id); setMsg(""); }}>
              <span className={`score ${s.queue}`}>{s.score}</span><span className="t">{s.title}</span><br />
              <span className="muted">{s.repo} | {TYPE[s.type]} | </span><span className={`status ${status(s.id)}`}>{status(s.id)}</span>
              <div className="bar"><i style={{ width: `${s.score}%`, background: COLOR[s.queue] }} /></div>
            </button></div>))}
        </div>

        <div className="panel">
          {!cur || !st ? <p className="muted">Select a signal to see why it fired and review the drafted message.</p> : (<>
            <h2>{cur.title}</h2>
            <div className="bar" style={{ marginBottom: 10 }}><i style={{ width: `${cur.score}%`, background: COLOR[cur.queue] }} /></div>
            <p className="muted">Score {cur.score} of 100 | {cur.queue} queue. Why it fired (exact math):</p><pre>{cur.math}</pre>
            <p className="muted"><a href={cur.link} target="_blank" rel="noreferrer">Open on GitHub</a> | Status: {st.status}</p>
            <label className="muted">Drafted message (editable)</label>
            <textarea value={st.draft ?? cur.draft} onChange={(e) => setItem(cur.id, { draft: e.target.value })} />
            <label className="muted" style={{ display: "block", marginTop: 12 }}>Send to (webhook URL, https only)</label>
            <input type="text" className="hookin" aria-label="Webhook URL" placeholder="https://webhook.site/your-id or a Slack webhook" value={hook} onChange={(e) => setHook(e.target.value)} />
            {st.status === "open" ? (<div className="row">
              <button className="primary" disabled={!hook} onClick={approve}>Approve and send</button>
              <button onClick={() => finish(cur.id, "snoozed", cur.title)}>Snooze</button>
              <button onClick={() => finish(cur.id, "overridden", cur.title)}>Override (false positive)</button>
            </div>) : (<div className="row"><button onClick={() => { setItem(cur.id, { status: "open" }); setNote(`Reopened: ${cur.title}.`); setSel(null); }}>Reopen</button></div>)}
            {!hook && st.status === "open" && <p className="muted">Add a webhook URL above to enable sending.</p>}
            {msg && <p className="muted">{msg}</p>}
          </>)}
        </div>
      </div>
    </main>
  </>);
}
