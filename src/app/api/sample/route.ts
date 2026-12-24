import { NextResponse } from "next/server";
import { logError } from "@/lib/logger";
import { loadSampleDocuments } from "@/lib/pipeline";

export async function POST() {
  try {
    const ingested = await loadSampleDocuments();
    return NextResponse.json({ ingested, count: ingested.length }, { status: 201 });
  } catch (err) {
    logError("api_sample_load_error", err);
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to load sample documents" },
      { status: 500 }
    );
  }
}
