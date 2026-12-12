import { NextRequest, NextResponse } from "next/server";
import { fetchRepo, GhError } from "@/lib/github";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

// Best-effort in-memory cache (5 min) so repeat loads are instant and save GitHub API calls.
const cache = new Map<string, { t: number; d: unknown }>();
const TTL = 5 * 60 * 1000;

export async function GET(req: NextRequest) {
  const repo = req.nextUrl.searchParams.get("repo") || "";
  if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) return NextResponse.json({ error: "Use the format owner/repo" }, { status: 400 });
  try {
    const hit = cache.get(repo);
    if (hit && Date.now() - hit.t < TTL) return NextResponse.json(hit.d);
    const d = await fetchRepo(repo, process.env.GITHUB_TOKEN);
    cache.set(repo, { t: Date.now(), d });
    return NextResponse.json(d);
  } catch (e: any) {
    const status = e instanceof GhError ? e.status : 500;
    return NextResponse.json({ error: e.message || "Unexpected error" }, { status });
  }
}
