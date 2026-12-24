import { NextResponse } from "next/server";
import { logError } from "@/lib/logger";
import { runGoldEvaluation } from "@/lib/pipeline";
import { GOLD_EVAL_SET } from "@/lib/sample-docs";

export async function GET() {
  return NextResponse.json({ goldSet: GOLD_EVAL_SET });
}

export async function POST() {
  try {
    const summary = await runGoldEvaluation();
    return NextResponse.json(summary);
  } catch (err) {
    logError("api_eval_error", err);
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Evaluation failed" },
      { status: 500 }
    );
  }
}
