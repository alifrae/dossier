import "server-only";

import { z } from "zod";

import type { Prisma } from "@/generated/prisma/client";
import { JobStatus } from "@/generated/prisma/enums";
import { answerSchema, checkedProfile } from "@/lib/ai/tasks/extract-profile";
import { importProfileJob, MCP_RESUME_SOURCE_TYPE } from "@/lib/jobs/import-profile";
import { prisma } from "@/lib/prisma";
import { MAX_RESUME_CHARACTERS } from "@/lib/resume-text";
import { withoutNul } from "@/lib/without-nul";

const sourceSchema = z.object({ resume: z.string().trim().min(1).max(MAX_RESUME_CHARACTERS), profileId: z.string() });

/** The user explicitly uploaded this file for an external MCP agent to read. It expires through normal job retention. */
export async function keepResumeImportSource(resume: string, profileId: string): Promise<string> {
  const source = await prisma.job.create({
    data: {
      type: MCP_RESUME_SOURCE_TYPE,
      status: JobStatus.DONE,
      input: sourceSchema.parse({ resume: withoutNul(resume), profileId }),
      finishedAt: new Date(),
    },
    select: { id: true },
  });
  return source.id;
}

export async function readResumeImportSource(id: string) {
  const source = await prisma.job.findFirst({
    where: { id, type: MCP_RESUME_SOURCE_TYPE, status: JobStatus.DONE },
    select: { input: true },
  });
  const parsed = sourceSchema.safeParse(source?.input);
  return parsed.success ? parsed.data : null;
}

/** One-time consumption of an uploaded source and creation of a normal review job.
 * No profile writes occur; approval is the existing signed-in UI action.
 */
export async function stageResumeImport({
  resume, extracted, sourceId,
}: {
  resume: string;
  extracted: z.infer<typeof answerSchema>;
  sourceId?: string;
}): Promise<string | null> {
  const cleanResume = withoutNul(resume);
  const result = importProfileJob.result.parse({
    profile: checkedProfile(withoutNul(extracted), cleanResume, new Date()),
    readWith: "mcp-profile-import@1",
  });
  return prisma.$transaction(async (tx) => {
    if (sourceId) {
      const removed = await tx.job.deleteMany({ where: { id: sourceId, type: MCP_RESUME_SOURCE_TYPE, status: JobStatus.DONE } });
      if (!removed.count) return null;
    }
    const job = await tx.job.create({
      data: {
        type: importProfileJob.type,
        key: "profile-import",
        status: JobStatus.DONE,
        input: { resume: cleanResume },
        result: result as Prisma.InputJsonValue,
        finishedAt: new Date(),
      },
      select: { id: true },
    });
    return job.id;
  });
}
