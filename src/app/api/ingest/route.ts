import { NextResponse } from "next/server";
import { z } from "zod";
import { logError } from "@/lib/logger";
import { runIngest } from "@/lib/pipeline";

const ingestSchema = z.object({
  title: z.string().min(1, "Title is required").max(160),
  source: z.string().min(1, "Source identifier is required").max(160),
  content: z.string().min(20, "Content must be at least 20 characters").max(250_000),
  chunkSizeTokens: z.number().int().min(150).max(2000).optional(),
  chunkOverlapTokens: z.number().int().min(0).max(500).optional(),
});

export async function POST(req: Request) {
  try {
    const body = await req.json();
    const parsed = ingestSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Invalid request payload", details: parsed.error.flatten() },
        { status: 400 }
      );
    }

    const result = await runIngest(parsed.data);
    return NextResponse.json(result, { status: 201 });
  } catch (err) {
    logError("api_ingest_error", err);
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to ingest document" },
      { status: 500 }
    );
  }
}
