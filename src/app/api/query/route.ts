import { NextResponse } from "next/server";
import { z } from "zod";
import { logError } from "@/lib/logger";
import { runQuery } from "@/lib/pipeline";

const querySchema = z.object({
  query: z.string().min(2, "Query must be at least 2 characters").max(1200),
  fetchK: z.number().int().min(2).max(50).optional(),
  topK: z.number().int().min(1).max(30).optional(),
  mmrLambda: z.number().min(0).max(1).optional(),
  rerankTopN: z.number().int().min(1).max(15).optional(),
  minRelevanceScore: z.number().min(0).max(1).optional(),
  sourceFilter: z.string().max(160).optional(),
});

export async function POST(req: Request) {
  try {
    const body = await req.json();
    const parsed = querySchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Invalid query payload", details: parsed.error.flatten() },
        { status: 400 }
      );
    }

    const { query, ...options } = parsed.data;
    const result = await runQuery(query, options);
    return NextResponse.json(result);
  } catch (err) {
    logError("api_query_error", err);
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Query pipeline failed" },
      { status: 500 }
    );
  }
}
