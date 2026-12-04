import { NextResponse } from "next/server";

import { isAiConfigured } from "@/lib/ai/config";
import { connectorSince } from "@/lib/connector/oauth";
import { keepResumeImportSource } from "@/lib/connector/resume-import";
import { profileNamed } from "@/lib/profiles";
import { discardProfileImports, importProfileJob } from "@/lib/jobs/import-profile";
import { startJob } from "@/lib/jobs/runner";
import { RESUME_MAX_BYTES, RESUME_MESSAGES, resumeText } from "@/lib/resume-text";
import { route } from "@/lib/route";

/**
 * Starts a profile import from a resume file, sent as the request body (E4-10):
 * its text is read here, then a job sorts it into a profile. Earlier readings
 * are deleted first, so only one resume's text is kept at a time. A route
 * handler, since Server Actions take at most 1 MB.
 */
export const POST = route(async (request) => {
  if (Number(request.headers.get("content-length") ?? 0) > RESUME_MAX_BYTES) {
    return NextResponse.json({ error: RESUME_MESSAGES.tooBig }, { status: 413 });
  }
  const query = new URL(request.url).searchParams;
  const external = query.get("external") === "1";
  if (external && !(await connectorSince())) {
    return NextResponse.json({ error: "Enable Settings → MCP connector before preparing a resume for an agent." }, { status: 409 });
  }
  if (!external && !(await isAiConfigured())) {
    return NextResponse.json({ error: "Choose an AI provider in Settings first: it's what reads the resume." }, { status: 409 });
  }
  const read = await resumeText(new Uint8Array(await request.arrayBuffer()));
  if (!read.ok) return NextResponse.json({ error: read.error }, { status: 400 });
  if (external) {
    const chosen = await profileNamed(query.get("profile") ?? undefined);
    if ("error" in chosen) return NextResponse.json({ error: chosen.error }, { status: 400 });
    await discardProfileImports();
    const sourceId = await keepResumeImportSource(read.text, chosen.id);
    return NextResponse.json({ sourceId });
  }
  await discardProfileImports();
  const jobId = await startJob(importProfileJob, { resume: read.text }, { key: "profile-import" });
  return NextResponse.json({ jobId });
});
