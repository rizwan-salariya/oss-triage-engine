"use client";
import { CSSProperties, useEffect, useMemo, useState } from "react";
import { DEFAULTS, Config } from "@/lib/config";
import { detect, Data, Signal } from "@/lib/detect";

const PRELOAD = ["tiangolo/fastapi", "ClickHouse/ClickHouse", "langchain-ai/langchain"];
type Item = { status: "open" | "approved" | "snoozed" | "overridden"; draft?: string };
type Queue = "High" | "Watchlist" | "Noise";
type Tab = Queue | "Resolved";
const QUEUES: Queue[] = ["High", "Watchlist", "Noise"];
const LABEL: Record<Tab, string> = { High: "High-Priority", Watchlist: "Medium", Noise: "Low-Priority", Resolved: "Closed" };
const COLOR: Record<Queue, string> = { High: "var(--high)", Watchlist: "var(--watch)", Noise: "var(--noise)" };
const TYPE: Record<string, string> = { churn: "Contributor churn", bottleneck: "Bottleneck", regression: "Regression" };
const GROUP: Record<string, string> = { approved: "Approved and sent", snoozed: "Snoozed", overridden: "Overridden (false positives)" };
const ORDER = ["approved", "snoozed", "overridden"];
const REPO_RE = /^[\w.-]+\/[\w.-]+$/;
const TCOLOR: Record<string, string> = { churn: "var(--c3)", bottleneck: "var(--c2)", regression: "var(--c4)" };
const RCOL = ["var(--c1)", "var(--c2)", "var(--c3)", "var(--c4)", "var(--c5)"];
const cv = (o: Record<string, string>) => o as CSSProperties;
const scoreColor = (x: number) => (x >= 7 ? "var(--c6)" : x >= 4 ? "var(--c5)" : "var(--high)");
const SLIDERS: [keyof Config, string, number, number, number][] = [
  ["slaDays", "Churn SLA (days)", 1, 30, 1], ["minPriorMerged", "Min prior merged PRs", 1, 10, 1], ["maxPriorMerged", "Maintainer cutoff (merged PRs)", 5, 100, 5],
  ["bottleneckRatio", "Bottleneck ratio", 1, 4, 0.1], ["regressionRatio", "Regression ratio", 1, 5, 0.5],
  ["highScore", "High-Priority cutoff", 50, 95, 5], ["watchScore", "Medium cutoff", 10, 60, 5],
];

function weekly(d: Data, weeks = 8) {
  const a: number[] = Array(weeks).fill(0), now = Date.now();
  d.prs.forEach((p) => { const w = Math.floor((now - Date.parse(p.created)) / (7 * 864e5)); if (w >= 0 && w < weeks) a[weeks - 1 - w]++; });
  return a;
}
const axisMax = (m: number) => {
  if (m <= 10) return Math.max(2, 2 * Math.ceil(m / 2));
  const p = 10 ** Math.floor(Math.log10(m)), f = m / p;
  return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 5 ? 5 : 10) * p;
};
const wkLabels = (n = 8) => Array.from({ length: n }, (_, i) => new Date(Date.now() - (n - 1 - i) * 7 * 864e5).toLocaleDateString("en-US", { month: "short", day: "numeric" }));
function BarChart({ v, labels, small, color }: { v: number[]; labels: string[]; small?: boolean; color?: string }) {
  const W = small ? 300 : 800, H = small ? 120 : 230, L = 34, R = 6, T = 16, B = 22;
  const top = axisMax(Math.max(...v, 1)), n = v.length, bw = (W - L - R) / n;
  const y = (x: number) => T + (H - T - B) * (1 - x / top);
  return (<svg className={`chart ${small ? "s" : ""}`} viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`PRs opened per week: ${v.join(", ")}`}>
    {[0, top / 2, top].map((t) => (<g key={t}><line className="gl" x1={L} x2={W - R} y1={y(t)} y2={y(t)} /><text className="ax" x={L - 4} y={y(t) + 3} textAnchor="end">{t}</text></g>))}
    {v.map((x, i) => { const cx = L + i * bw + bw / 2; return (<g key={i}>
      <rect className="col" style={color ? { fill: color } : undefined} x={cx - bw * 0.32} width={bw * 0.64} y={y(x)} height={Math.max(y(0) - y(x), 1)} rx={3} />
      <text className="val" x={cx} y={y(x) - 3} textAnchor="middle">{x}</text>
      {(!small || (n - 1 - i) % 2 === 0) && <text className="ax" x={cx} y={H - 6} textAnchor="middle">{labels[i]}</text>}</g>); })}
  </svg>);
}
function Donut({ parts, total }: { parts: { v: number; c: string }[]; total: number }) {
  const r = 40, C = 2 * Math.PI * r; let off = 0;
  return (<svg className="donut" viewBox="0 0 100 100" role="img" aria-label="Signals by priority">
    <circle cx="50" cy="50" r={r} fill="none" stroke="var(--soft)" strokeWidth="14" />
    {parts.map((p, i) => { const len = total ? (p.v / total) * C : 0; const el = <circle key={i} cx="50" cy="50" r={r} fill="none" stroke={p.c} strokeWidth="14" strokeDasharray={`${len} ${C - len}`} strokeDashoffset={-off} transform="rotate(-90 50 50)" />; off += len; return el; })}
    <text x="50" y="55" textAnchor="middle" className="donut-n">{total}</text></svg>);
}
function HBars({ rows }: { rows: { label: string; v: number; c: string }[] }) {
  const top = axisMax(Math.max(...rows.map((r) => r.v), 1));
  return (<div>{rows.map((r) => (<div className="hb" key={r.label}><span className="lab" title={r.label}>{r.label}</span>
    <span className="track"><i style={{ width: `${(r.v / top) * 100}%`, background: r.c }} /></span><b>{r.v}</b></div>))}
    <div className="hb hbax"><span /><div className="ticks"><span>0</span><span>{top / 2}</span><span>{top}</span></div><span /></div></div>);
}

export default function Home() {
  const [data, setData] = useState<Record<string, Data>>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState<string[]>([]);
  const [cfg, setCfg] = useState<Config>(DEFAULTS);
  const [items, setItems] = useState<Record<string, Item>>({});
  const [tab, setTab] = useState<Tab>("High");
  const [sel, setSel] = useState<string | null>(null);
  const [openRepo, setOpenRepo] = useState<string | null>(null);
  const [typeFilter, setTypeFilter] = useState<string | null>(null);
  const [repoInput, setRepoInput] = useState("");
  const [hook, setHook] = useState("");
  const [msg, setMsg] = useState("");
  const [note, setNote] = useState("");
  const [flash, setFlash] = useState("");
  const [saved, setSaved] = useState<string[]>([]);
  const [session, setSession] = useState<string[]>([]);
  const [pending, setPending] = useState<string | null>(null);
  const [dark, setDark] = useState(false);

  async function load(repo: string) {
    setLoading((l) => [...l, repo]);
    let ok = true;
    try {
      const r = await fetch(`/api/analyze?repo=${encodeURIComponent(repo)}`);
      const j = await r.json();
      if (!r.ok) throw new Error(j.error);
      setData((d) => ({ ...d, [repo]: j })); setErrors((e) => { const n = { ...e }; delete n[repo]; return n; });
      setNote(`Analyzed ${repo}: ${detect(j, cfg).length} signals found at the current thresholds.`);
    } catch (e: any) { setErrors((x) => ({ ...x, [repo]: e.message })); ok = false; }
    setLoading((l) => l.filter((x) => x !== repo));
    return ok;
  }
  useEffect(() => {
    try { setItems(JSON.parse(localStorage.getItem("items") || "{}")); setHook(localStorage.getItem("hook") || ""); } catch {}
    let sv: string[] = [];
    try { sv = (JSON.parse(localStorage.getItem("savedRepos") || "[]") as string[]).filter((r) => REPO_RE.test(r)); setSaved(sv); } catch {}
    [...PRELOAD, ...sv.filter((r) => !PRELOAD.includes(r))].forEach(load);
  }, []);
  useEffect(() => { try { localStorage.setItem("items", JSON.stringify(items)); } catch {} }, [items]);
  useEffect(() => { try { localStorage.setItem("hook", hook); } catch {} }, [hook]);
  useEffect(() => { try { const t = localStorage.getItem("theme"); setDark(t ? t === "dark" : window.matchMedia("(prefers-color-scheme: dark)").matches); } catch {} }, []);
  useEffect(() => { document.documentElement.dataset.theme = dark ? "dark" : "light"; }, [dark]);
  const toggleTheme = () => { const n = !dark; setDark(n); try { localStorage.setItem("theme", n ? "dark" : "light"); } catch {} };

  const openWs = (repo: string, q: Tab = "High", id: string | null = null) => { setOpenRepo(repo); setTab(q); setSel(id); setTypeFilter(null); setMsg(""); setFlash(""); };
  const closeWs = () => { setOpenRepo(null); setSel(null); setTypeFilter(null); setMsg(""); };
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === "Escape") { setPending(null); closeWs(); } };
    window.addEventListener("keydown", k); document.body.style.overflow = openRepo ? "hidden" : "";
    return () => window.removeEventListener("keydown", k);
  }, [openRepo]);

  const signals = useMemo(() => Object.values(data).flatMap((d) => detect(d, cfg)).sort((a, b) => b.score - a.score), [data, cfg]);
  const status = (id: string) => items[id]?.status || "open";
  const scoped = openRepo ? signals.filter((s) => s.repo === openRepo) : signals;
  const typed = typeFilter ? scoped.filter((s) => s.type === typeFilter) : scoped;
  const count = (q: Queue) => typed.filter((s) => s.queue === q && status(s.id) === "open").length;
  const resolved = typed.filter((s) => status(s.id) !== "open").sort((a, b) => ORDER.indexOf(status(a.id)) - ORDER.indexOf(status(b.id)));
  const shown = tab === "Resolved" ? resolved : typed.filter((s) => s.queue === tab && status(s.id) === "open");
  const cur = shown.find((s) => s.id === sel) || null;
  const st = cur ? items[cur.id] || { status: "open" as const } : null;
  const setItem = (id: string, p: Partial<Item>) => setItems((m) => ({ ...m, [id]: { ...(m[id] ?? { status: "open" as const }), ...p } }));
  const finish = (id: string, s: "snoozed" | "overridden", title: string) => { setItem(id, { status: s }); setFlash(`${s === "snoozed" ? "Snoozed" : "Overridden"}: ${title}. Moved to Closed.`); setSel(null); };
  const openSigs = signals.filter((s) => status(s.id) === "open");
  const closedCount = signals.length - openSigs.length;
  const wk = wkLabels();
  const repoList = [...PRELOAD, ...saved.filter((r) => !PRELOAD.includes(r)), ...session.filter((r) => !PRELOAD.includes(r) && !saved.includes(r))];
  const ordered = repoList.map((r) => data[r]).filter((x): x is Data => !!x);
  const kindOf = (r: string) => (PRELOAD.includes(r) ? "Default" : saved.includes(r) ? "Saved" : "Session");
  const week = Object.values(data).reduce<number[]>((a, d) => weekly(d).map((x, i) => x + a[i]), Array(8).fill(0));

  const persist = (list: string[]) => { setSaved(list); try { localStorage.setItem("savedRepos", JSON.stringify(list)); } catch {} };
  const submitRepo = () => {
    const r = repoInput.trim().replace(/^https?:\/\/github\.com\//i, "").replace(/\/+$/, "");
    if (!r) return;
    setRepoInput("");
    if (!REPO_RE.test(r) || repoList.some((x) => x.toLowerCase() === r.toLowerCase())) { load(r); return; }
    setPending(r);
  };
  const addRepo = (mode: "session" | "permanent") => {
    if (!pending) return;
    const r = pending; setPending(null);
    if (mode === "permanent") persist([...saved, r]); else setSession((l) => [...l, r]);
    load(r).then((ok) => { if (!ok) { if (mode === "permanent") persist(saved); else setSession((l) => l.filter((x) => x !== r)); } });
  };
  const pinRepo = (r: string) => { setSession((l) => l.filter((x) => x !== r)); persist([...saved, r]); setFlash(`Saved ${r} permanently in this browser.`); };
  const removeRepo = (r: string) => {
    persist(saved.filter((x) => x !== r)); setSession((l) => l.filter((x) => x !== r));
    setData((d) => { const n = { ...d }; delete n[r]; return n; }); if (openRepo === r) closeWs(); setFlash(`Removed ${r}.`);
  };

  async function approve() {
    if (!cur) return;
    setMsg("Sending...");
    const r = await fetch("/api/dispatch", { method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ webhookUrl: hook, text: st?.draft ?? cur.draft, id: cur.id, link: cur.link }) });
    const j = await r.json();
    if (r.ok) { setItem(cur.id, { status: "approved" }); setFlash(`Approved and sent: ${cur.title}. Moved to Closed.`); setSel(null); setMsg(""); } else setMsg(j.error || "Failed to send");
  }

  const themeBtn = <button className="theme" onClick={toggleTheme} aria-label="Switch between light and dark mode">{dark ? "Light mode" : "Dark mode"}</button>;
  const sliders = (<div className="sliders">{SLIDERS.map(([k, label, min, max, step]) => (
    <label key={k}>{label}: <b>{cfg[k]}</b><input type="range" min={min} max={max} step={step} value={cfg[k]} onChange={(e) => setCfg({ ...cfg, [k]: Number(e.target.value) })} /></label>))}</div>);
  const row = (s: Signal, i: number) => (
    <div key={s.id}>{tab === "Resolved" && (i === 0 || status(shown[i - 1].id) !== status(s.id)) && <h2 className="grp">{GROUP[status(s.id)]}</h2>}
      <button className={`item ${s.queue} ${sel === s.id ? "sel" : ""}`} onClick={() => { setSel(s.id); setMsg(""); }}>
        <span className={`score ${s.queue}`}>{s.score}</span><span className="t">{s.title}</span><br />
        <span className="tchip" style={cv({ "--tc": TCOLOR[s.type] })}>{TYPE[s.type]}</span><span className={`status ${status(s.id)}`}>{status(s.id)}</span>
        <div className="bar"><i style={{ width: `${s.score}%`, background: COLOR[s.queue] }} /></div>
      </button></div>);
  const detail = !cur || !st ? <p className="muted">Select a signal to see why it fired and review the drafted message.</p> : (<>
    <h2>{cur.title}</h2>
    <div className="bar" style={{ marginBottom: 10 }}><i style={{ width: `${cur.score}%`, background: COLOR[cur.queue] }} /></div>
    <p className="muted">Score {cur.score} of 100 | {LABEL[cur.queue]} queue. Why it fired (exact math):</p><pre>{cur.math}</pre>
    <p className="muted"><a href={cur.link} target="_blank" rel="noreferrer">Open on GitHub</a> | Status: {st.status}</p>
    <label className="muted">Drafted message (editable)</label>
    <textarea value={st.draft ?? cur.draft} onChange={(e) => setItem(cur.id, { draft: e.target.value })} />
    <label className="muted" style={{ display: "block", marginTop: 12 }}>Send to (webhook URL, https only)</label>
    <input type="text" aria-label="Webhook URL" placeholder="https://webhook.site/your-id or a Slack webhook" value={hook} onChange={(e) => setHook(e.target.value)} />
    {st.status === "open" ? (<div className="row">
      <button className="primary" disabled={!hook} onClick={approve}>Approve and send</button>
      <button onClick={() => finish(cur.id, "snoozed", cur.title)}>Snooze</button>
      <button onClick={() => finish(cur.id, "overridden", cur.title)}>Override (false positive)</button>
    </div>) : (<div className="row"><button onClick={() => { setItem(cur.id, { status: "open" }); setFlash(`Reopened: ${cur.title}.`); setSel(null); }}>Reopen</button></div>)}
    {!hook && st.status === "open" && <p className="muted">Add a webhook URL above to enable sending.</p>}
    {msg && <p className="muted">{msg}</p>}
  </>);
  const d = openRepo ? data[openRepo] : null;

  return (<>
    <svg width="0" height="0" style={{ position: "absolute" }} aria-hidden="true"><defs><linearGradient id="barg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" style={{ stopColor: "var(--c4)" }} /><stop offset="1" style={{ stopColor: "var(--c1)" }} /></linearGradient></defs></svg>
    <header className="top"><div className="wrap">
      <div className="titlebar"><div><h1>Open-source triage engine</h1>
        <p>Detects contributor churn, review bottlenecks, and post-release regressions. Nothing is sent until you approve it.</p></div>{themeBtn}</div>
      <div className="tools">
        <input type="text" aria-label="Repository" placeholder="Analyze a repo: owner/repo" value={repoInput} onChange={(e) => setRepoInput(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter") submitRepo(); }} />
        <button className="go" onClick={submitRepo}>Analyze repo</button>
      </div>
    </div></header>

    <main className="wrap">
      <div className="kpis">
        <div className="kpi" style={cv({ "--k": "var(--c1)" })}><b>{ordered.length}</b><span>Repos monitored</span></div>
        <div className="kpi" style={cv({ "--k": "var(--c4)" })}><b>{signals.length}</b><span>Signals detected</span></div>
        <div className="kpi" style={cv({ "--k": "var(--high)" })}><b>{openSigs.filter((s) => s.queue === "High").length}</b><span>High-Priority (open)</span></div>
        <div className="kpi" style={cv({ "--k": "var(--watch)" })}><b>{openSigs.filter((s) => s.queue !== "Noise").length}</b><span>Awaiting your review</span></div>
        <div className="kpi" style={cv({ "--k": "var(--c6)" })}><b>{closedCount}</b><span>Closed</span></div>
      </div>
      <p className="muted">{loading.length ? `Loading ${loading.join(", ")}... ` : ""}{flash || note}</p>
      {Object.entries(errors).map(([r, e]) => <p key={r} className="err">{r}: {e}</p>)}
      <div className="dash">
        <div className="dl">
          <div className="cards3">
            <div className="panel"><h2>Priority mix</h2><div className="donutrow">
              <Donut total={signals.length} parts={QUEUES.map((q) => ({ v: signals.filter((s) => s.queue === q).length, c: COLOR[q] }))} />
              <div className="legend">{QUEUES.map((q) => <span key={q}><span className="dot" style={{ background: COLOR[q] }} />{LABEL[q]}: {signals.filter((s) => s.queue === q).length}</span>)}</div></div></div>
            <div className="panel"><h2>Signals by type</h2><HBars rows={Object.keys(TYPE).map((t) => ({ label: TYPE[t], v: signals.filter((s) => s.type === t).length, c: TCOLOR[t] }))} /></div>
            <div className="panel"><h2>Signals by repo</h2><HBars rows={ordered.map((x, i) => ({ label: x.repo, v: signals.filter((s) => s.repo === x.repo).length, c: RCOL[i % RCOL.length] }))} /></div>
          </div>
          <div className="panel"><h2>PR activity across repos</h2>
            <p className="muted">Each bar is the number of PRs opened in the 7 days ending on the date shown (sample: latest 500 PRs per repo).</p>
            <div className="scrollx"><BarChart v={week} labels={wk} /></div></div>
        </div>
        <aside className="dr">
          <div className="panel"><h2>Tune thresholds</h2><p className="muted">Detection re-runs instantly when you move a slider.</p>{sliders}</div>
          <div className="panel"><h2>Top open signals</h2>
            {openSigs.length === 0 && <p className="muted">No open signals right now.</p>}
            {openSigs.slice(0, 4).map((s) => (<button key={s.id} className={`item ${s.queue}`} onClick={() => openWs(s.repo, s.queue, s.id)}>
              <span className={`score ${s.queue}`}>{s.score}</span><span className="t">{s.title}</span><br />
              <span className="tchip" style={cv({ "--tc": TCOLOR[s.type] })}>{TYPE[s.type]}</span><span className="muted">{s.repo}</span></button>))}</div>
          <div className="panel"><h2>How signals are scored</h2>
            <ul className="guide">
              <li><span className="tchip" style={cv({ "--tc": TCOLOR.churn })}>Contributor churn</span>Repeat contributor's PR unanswered for more than {cfg.slaDays} days.</li>
              <li><span className="tchip" style={cv({ "--tc": TCOLOR.bottleneck })}>Bottleneck</span>Median merge time at least {cfg.bottleneckRatio}x the previous baseline.</li>
              <li><span className="tchip" style={cv({ "--tc": TCOLOR.regression })}>Regression</span>Bug issues after a release reach {cfg.regressionRatio}x the normal rate.</li>
            </ul>
            <p className="muted">High-Priority: score {cfg.highScore}+. Medium: {cfg.watchScore}+. Otherwise Low-Priority.</p></div>
        </aside>
        <section className="dreps">
          <h2 className="sec">Repositories</h2>
          <div className="repos">{ordered.map((x, i) => {
            const mine = signals.filter((s) => s.repo === x.repo), rc = RCOL[i % RCOL.length], kind = kindOf(x.repo);
            return (<div key={x.repo} className="repo" style={cv({ "--rc": rc })}>
              <button className="repomain" onClick={() => openWs(x.repo)}>
                <h3>{x.repo}</h3>
                <div className="stats"><span><b>{mine.length}</b> signals</span><span><b>{x.prs.length}</b> PRs</span>{x.health && <span><b>{x.health.stars.toLocaleString()}</b> stars</span>}</div>
                {x.health?.scorecard != null && (<><span className="muted">OpenSSF Scorecard {x.health.scorecard}/10</span><div className="meter"><i style={{ width: `${x.health.scorecard * 10}%`, background: scoreColor(x.health.scorecard) }} /></div></>)}
                <span className="muted">PRs opened per week</span>
                <BarChart v={weekly(x)} labels={wk} small color={rc} />
                <div className="chips">{Object.keys(TYPE).map((t) => { const n = mine.filter((s) => s.type === t).length; return n ? <span key={t} className="tchip" style={cv({ "--tc": TCOLOR[t] })}>{TYPE[t]} {n}</span> : null; })}</div>
                <span className="cta">Open signals view</span></button>
              <div className="repoact"><span className={`badge ${kind}`}>{kind}</span>
                {kind === "Session" && <button onClick={() => pinRepo(x.repo)}>Save permanently</button>}
                {kind !== "Default" && <button onClick={() => removeRepo(x.repo)}>Remove</button>}</div>
            </div>);
          })}</div>
        </section>
      </div>
    </main>

    {d && (<div className="ws" role="dialog" aria-label={`${d.repo} signals`}>
      <div className="wsbar"><button className="back" onClick={closeWs}>Back to dashboard</button><b>{d.repo}</b><span className="wsflash">{flash}</span>{themeBtn}</div>
      <div className="wsbody">
        <aside className="side">
          <div className="name">{d.repo}</div>
          <div className="stats" style={{ marginTop: 6 }}><span><b>{d.prs.length}</b> PRs</span>{d.health && <span><b>{d.health.stars.toLocaleString()}</b> stars</span>}</div>
          {d.health?.scorecard != null && <><span className="muted">OpenSSF Scorecard {d.health.scorecard}/10</span><div className="meter"><i style={{ width: `${d.health.scorecard * 10}%`, background: scoreColor(d.health.scorecard) }} /></div></>}
          <h3>Queues</h3>
          <nav className="nav">{(["High", "Watchlist", "Noise", "Resolved"] as Tab[]).map((q) => (
            <button key={q} className={tab === q ? "on" : ""} onClick={() => { setTab(q); setSel(null); setMsg(""); }}>
              <span><i className="qdot" style={{ background: q === "Resolved" ? "var(--c6)" : COLOR[q as Queue] }} />{LABEL[q]}</span><b>{q === "Resolved" ? resolved.length : count(q)}</b></button>))}</nav>
          <h3>Signal type</h3>
          <div className="chips"><button className={!typeFilter ? "on" : ""} onClick={() => { setTypeFilter(null); setSel(null); }}>All</button>
            {Object.keys(TYPE).map((t) => <button key={t} className={typeFilter === t ? "on" : ""} onClick={() => { setTypeFilter(t); setSel(null); }}>{TYPE[t]} ({scoped.filter((s) => s.type === t).length})</button>)}</div>
          <h3>Thresholds (apply to all repos)</h3>{sliders}
        </aside>
        <section className="wsmain">
          <div>
            <h2>{LABEL[tab]} signals</h2>
            {shown.length === 0 && <p className="muted">{tab === "Resolved" ? "Nothing closed yet. Approved, snoozed, and overridden signals appear here." : "No open signals in this queue. Loosen a threshold in the left panel."}</p>}
            {tab === "Resolved" && resolved.length > 0 && <button onClick={() => { setItems({}); setSel(null); }}>Clear closed history</button>}
            {shown.map(row)}
          </div>
          <div className="panel">{detail}</div>
        </section>
      </div>
    </div>)}
    {pending && (<div className="modal-back" onClick={() => setPending(null)}><div className="modal" role="dialog" aria-modal="true" aria-label="Add repository" onClick={(e) => e.stopPropagation()}>
      <h2>Add {pending}?</h2>
      <p className="muted">Choose how long to keep this repository on your dashboard.</p>
      <div className="choices">
        <button className="choice" onClick={() => addRepo("session")}><b>Add temporarily</b><span>Only for this session. It disappears when you refresh or close the tab.</span></button>
        <button className="choice primary" onClick={() => addRepo("permanent")}><b>Add permanently</b><span>Saved in this browser, so it loads automatically every time you open the app.</span></button>
      </div>
      <div className="row"><button onClick={() => setPending(null)}>Cancel</button></div>
    </div></div>)}
  </>);
}
