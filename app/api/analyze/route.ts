import { NextRequest, NextResponse } from "next/server";
import { fetchRepo, GhError } from "@/lib/github";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET(req: NextRequest) {
  const repo = req.nextUrl.searchParams.get("repo") || "";
  if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) return NextResponse.json({ error: "Use the format owner/repo" }, { status: 400 });
  try {
    return NextResponse.json(await fetchRepo(repo, process.env.GITHUB_TOKEN));
  } catch (e: any) {
    const status = e instanceof GhError ? e.status : 500;
    return NextResponse.json({ error: e.message || "Unexpected error" }, { status });
  }
}
