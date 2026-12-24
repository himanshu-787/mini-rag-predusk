import { NextResponse } from "next/server";
import { getActiveProviders } from "@/lib/pipeline";
import { listDocuments } from "@/lib/vectordb";

export async function GET() {
  const providers = getActiveProviders();
  let documentCount = 0;
  let chunkCount = 0;

  try {
    const docs = await listDocuments();
    documentCount = docs.length;
    chunkCount = docs.reduce((s, d) => s + d.chunkCount, 0);
  } catch {
    // Keep health endpoint resilient
  }

  return NextResponse.json({
    status: "ok",
    timestamp: new Date().toISOString(),
    providers,
    index: {
      collection: providers.vectorDb.collection,
      dimensions: providers.vectorDb.dimensions,
      distance: "Cosine",
      upsertStrategy: "Idempotent deterministic UUIDv5 (SHA-256 of docId:position:contentHash), batched (64 pts/req, wait=true)",
      payloadIndexes: ["docId", "source"],
      documentCount,
      chunkCount,
    },
    defaults: {
      chunkSizeTokens: Number(process.env.DEFAULT_CHUNK_SIZE_TOKENS || 900),
      chunkOverlapTokens: Number(process.env.DEFAULT_CHUNK_OVERLAP_TOKENS || 120),
      fetchK: Number(process.env.DEFAULT_FETCH_K || 20),
      topK: Number(process.env.DEFAULT_TOP_K || 10),
      mmrLambda: Number(process.env.DEFAULT_MMR_LAMBDA || 0.7),
      rerankTopN: Number(process.env.DEFAULT_RERANK_TOP_N || 5),
      minRelevanceScore: Number(process.env.DEFAULT_MIN_RELEVANCE_SCORE || 0.22),
    },
    envConfigured: {
      PINECONE_API_KEY: Boolean(process.env.PINECONE_API_KEY),
      QDRANT_URL: Boolean(process.env.QDRANT_URL),
      QDRANT_API_KEY: Boolean(process.env.QDRANT_API_KEY),
      GEMINI_API_KEY: Boolean(process.env.GEMINI_API_KEY),
      OPENAI_API_KEY: Boolean(process.env.OPENAI_API_KEY),
      COHERE_API_KEY: Boolean(process.env.COHERE_API_KEY),
      JINA_API_KEY: Boolean(process.env.JINA_API_KEY),
      GROQ_API_KEY: Boolean(process.env.GROQ_API_KEY),
    },
  });
}
