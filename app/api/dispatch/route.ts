import { NextRequest, NextResponse } from "next/server";

export const dynamic = "force-dynamic";

// Sends the approved message to a webhook (webhook.site, Slack, etc.). Server-side to avoid CORS.
export async function POST(req: NextRequest) {
  const { webhookUrl, text, id, link } = await req.json();
  let u: URL;
  try { u = new URL(webhookUrl); } catch { return NextResponse.json({ error: "Invalid webhook URL" }, { status: 400 }); }
  if (u.protocol !== "https:" || /^(localhost|127\.|10\.|192\.168\.|169\.254\.)/.test(u.hostname))
    return NextResponse.json({ error: "Webhook must be a public https URL" }, { status: 400 });
  try {
    const r = await fetch(u.toString(), { method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text, id, link, approvedAt: new Date().toISOString() }) });
    if (!r.ok) return NextResponse.json({ error: `Webhook responded ${r.status}` }, { status: 502 });
    return NextResponse.json({ ok: true });
  } catch { return NextResponse.json({ error: "Could not reach webhook" }, { status: 502 }); }
}
