import { NextResponse } from "next/server";
import { logError } from "@/lib/logger";
import { ensureSampleDocsIfEmpty } from "@/lib/pipeline";
import { deleteDocument, listDocuments } from "@/lib/vectordb";

export async function GET(req: Request) {
  try {
    const { searchParams } = new URL(req.url);
    if (searchParams.get("seed") === "true") {
      await ensureSampleDocsIfEmpty();
    }
    const documents = await listDocuments();
    const totalChunks = documents.reduce((s, d) => s + d.chunkCount, 0);
    const totalTokens = documents.reduce((s, d) => s + d.totalTokens, 0);
    return NextResponse.json({ documents, totalChunks, totalTokens });
  } catch (err) {
    logError("api_documents_get_error", err);
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to list documents" },
      { status: 500 }
    );
  }
}

export async function DELETE(req: Request) {
  try {
    const { searchParams } = new URL(req.url);
    const docId = searchParams.get("docId");
    if (!docId) {
      return NextResponse.json({ error: "Missing docId parameter" }, { status: 400 });
    }
    const res = await deleteDocument(docId);
    return NextResponse.json(res);
  } catch (err) {
    logError("api_documents_delete_error", err);
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to delete document" },
      { status: 500 }
    );
  }
}
