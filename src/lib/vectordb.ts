import fs from "fs";
import path from "path";
import { cosineSimilarity, getDimensions } from "./embeddings";
import { logInfo, logWarn } from "./logger";
import type { ChunkMetadata, DocumentSummary, StoredChunk } from "./types";

export const DEFAULT_COLLECTION = process.env.QDRANT_COLLECTION || "predusk_mini_rag";

const LOCAL_STORE_PATH = path.join(process.cwd(), "data", "local-store.json");

// Persist local fallback store across hot reloads in dev mode
const globalForStore = globalThis as unknown as {
  __miniRagStore?: Map<string, StoredChunk>;
  __miniRagStoreLoaded?: boolean;
};

function getLocalStore(): Map<string, StoredChunk> {
  if (!globalForStore.__miniRagStore) {
    globalForStore.__miniRagStore = new Map<string, StoredChunk>();
  }
  if (!globalForStore.__miniRagStoreLoaded) {
    globalForStore.__miniRagStoreLoaded = true;
    try {
      if (fs.existsSync(LOCAL_STORE_PATH)) {
        const raw = JSON.parse(fs.readFileSync(LOCAL_STORE_PATH, "utf-8")) as StoredChunk[];
        for (const item of raw) {
          if (item?.id && Array.isArray(item.vector)) {
            globalForStore.__miniRagStore.set(item.id, item);
          }
        }
      }
    } catch {
      // Ignore read errors in read-only serverless environments (e.g. Vercel)
    }
  }
  return globalForStore.__miniRagStore;
}

function persistLocalStore(store: Map<string, StoredChunk>) {
  try {
    const dir = path.dirname(LOCAL_STORE_PATH);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    fs.writeFileSync(LOCAL_STORE_PATH, JSON.stringify(Array.from(store.values())), "utf-8");
  } catch {
    // Graceful no-op on read-only serverless filesystems
  }
}

function getQdrantConfig() {
  const url = process.env.QDRANT_URL?.replace(/\/+$/, "");
  const apiKey = process.env.QDRANT_API_KEY;
  const collection = process.env.QDRANT_COLLECTION || DEFAULT_COLLECTION;
  const dimensions = getDimensions();
  return { url, apiKey, collection, dimensions, enabled: Boolean(url) };
}

export function getActiveVectorDbProvider(): {
  name: string;
  mode: "cloud" | "local-fallback";
  collection: string;
  dimensions: number;
} {
  const cfg = getQdrantConfig();
  if (cfg.enabled) {
    return {
      name: "Qdrant Cloud",
      mode: "cloud",
      collection: cfg.collection,
      dimensions: cfg.dimensions,
    };
  }
  return {
    name: "In-Memory Vector Store (Fallback)",
    mode: "local-fallback",
    collection: cfg.collection,
    dimensions: cfg.dimensions,
  };
}

function qdrantHeaders(apiKey?: string): Record<string, string> {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (apiKey) headers["api-key"] = apiKey;
  return headers;
}

let ensuredCollectionName: string | null = null;

/**
 * Ensures the Qdrant collection exists with Cosine distance and exact dimensionality,
 * and creates keyword payload indexes on `docId` and `source` for fast filtering/deletion.
 */
async function ensureQdrantCollection(): Promise<void> {
  const { url, apiKey, collection, dimensions } = getQdrantConfig();
  if (!url) return;
  if (ensuredCollectionName === `${url}/${collection}`) return;

  const checkRes = await fetch(`${url}/collections/${encodeURIComponent(collection)}`, {
    method: "GET",
    headers: qdrantHeaders(apiKey),
  });

  if (checkRes.status === 404) {
    const createRes = await fetch(`${url}/collections/${encodeURIComponent(collection)}`, {
      method: "PUT",
      headers: qdrantHeaders(apiKey),
      body: JSON.stringify({
        vectors: {
          size: dimensions,
          distance: "Cosine",
        },
        optimizers_config: {
          default_segment_number: 2,
        },
      }),
    });
    if (!createRes.ok) {
      throw new Error(`Qdrant create collection failed: ${createRes.status} ${await createRes.text()}`);
    }

    // Create payload indexes for filtering by source and deleting by docId
    for (const fieldName of ["docId", "source"]) {
      await fetch(`${url}/collections/${encodeURIComponent(collection)}/index`, {
        method: "PUT",
        headers: qdrantHeaders(apiKey),
        body: JSON.stringify({ field_name: fieldName, field_schema: "keyword" }),
      });
    }
    logInfo("qdrant_collection_created", { collection, dimensions, distance: "Cosine" });
  } else if (!checkRes.ok) {
    throw new Error(`Qdrant health check failed: ${checkRes.status} ${await checkRes.text()}`);
  }

  ensuredCollectionName = `${url}/${collection}`;
}

export async function upsertChunks(chunks: StoredChunk[]): Promise<void> {
  if (chunks.length === 0) return;

  const cfg = getQdrantConfig();
  if (cfg.enabled && cfg.url) {
    try {
      await ensureQdrantCollection();
      // Batch upsert in groups of 64 points with wait=true for read-after-write consistency
      for (let i = 0; i < chunks.length; i += 64) {
        const batch = chunks.slice(i, i + 64);
        const res = await fetch(
          `${cfg.url}/collections/${encodeURIComponent(cfg.collection)}/points?wait=true`,
          {
            method: "PUT",
            headers: qdrantHeaders(cfg.apiKey),
            body: JSON.stringify({
              points: batch.map((c) => ({
                id: c.id,
                vector: c.vector,
                payload: {
                  text: c.text,
                  ...c.metadata,
                },
              })),
            }),
          }
        );
        if (!res.ok) {
          throw new Error(`Qdrant upsert HTTP ${res.status}: ${(await res.text()).slice(0, 240)}`);
        }
      }
      logInfo("qdrant_upsert_success", { collection: cfg.collection, count: chunks.length });
      return;
    } catch (err) {
      logWarn("qdrant_upsert_failed_fallback", {
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  const store = getLocalStore();
  for (const chunk of chunks) {
    store.set(chunk.id, chunk);
  }
  persistLocalStore(store);
}

export interface VectorSearchHit {
  id: string;
  text: string;
  vector: number[];
  metadata: ChunkMetadata;
  score: number;
}

export async function searchVectors(
  queryVector: number[],
  fetchK: number,
  sourceFilter?: string
): Promise<VectorSearchHit[]> {
  const cfg = getQdrantConfig();

  if (cfg.enabled && cfg.url) {
    try {
      await ensureQdrantCollection();
      const body: Record<string, unknown> = {
        vector: queryVector,
        limit: fetchK,
        with_payload: true,
        with_vector: true, // Needed for client-side MMR diversification
      };
      if (sourceFilter && sourceFilter.trim()) {
        body.filter = {
          must: [{ key: "source", match: { value: sourceFilter.trim() } }],
        };
      }

      const res = await fetch(
        `${cfg.url}/collections/${encodeURIComponent(cfg.collection)}/points/search`,
        {
          method: "POST",
          headers: qdrantHeaders(cfg.apiKey),
          body: JSON.stringify(body),
        }
      );

      if (!res.ok) {
        throw new Error(`Qdrant search HTTP ${res.status}: ${(await res.text()).slice(0, 240)}`);
      }

      const data = (await res.json()) as {
        result: Array<{
          id: string;
          score: number;
          vector: number[];
          payload: ChunkMetadata & { text: string };
        }>;
      };

      return (data.result || []).map((pt) => {
        const { text, ...metadata } = pt.payload;
        return {
          id: String(pt.id),
          text: text || "",
          vector: pt.vector || [],
          metadata,
          score: pt.score,
        };
      });
    } catch (err) {
      logWarn("qdrant_search_failed_fallback", {
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  // Fallback local cosine similarity search
  const store = getLocalStore();
  const hits: VectorSearchHit[] = [];

  for (const chunk of store.values()) {
    if (sourceFilter && sourceFilter.trim() && chunk.metadata.source !== sourceFilter.trim()) {
      continue;
    }
    const score = cosineSimilarity(queryVector, chunk.vector);
    hits.push({
      id: chunk.id,
      text: chunk.text,
      vector: chunk.vector,
      metadata: chunk.metadata,
      score,
    });
  }

  hits.sort((a, b) => b.score - a.score);
  return hits.slice(0, fetchK);
}

export async function listDocuments(): Promise<DocumentSummary[]> {
  const cfg = getQdrantConfig();
  const map = new Map<string, DocumentSummary>();

  const accumulate = (metadata: ChunkMetadata) => {
    const existing = map.get(metadata.docId);
    if (existing) {
      existing.chunkCount += 1;
      existing.totalTokens += metadata.tokenCount || 0;
    } else {
      map.set(metadata.docId, {
        docId: metadata.docId,
        title: metadata.title || "Untitled Document",
        source: metadata.source || "unknown",
        chunkCount: 1,
        totalTokens: metadata.tokenCount || 0,
        createdAt: metadata.createdAt || new Date().toISOString(),
      });
    }
  };

  if (cfg.enabled && cfg.url) {
    try {
      await ensureQdrantCollection();
      let offset: string | number | null = null;
      for (let page = 0; page < 10; page++) {
        const res = await fetch(
          `${cfg.url}/collections/${encodeURIComponent(cfg.collection)}/points/scroll`,
          {
            method: "POST",
            headers: qdrantHeaders(cfg.apiKey),
            body: JSON.stringify({
              limit: 256,
              offset,
              with_payload: true,
              with_vector: false,
            }),
          }
        );
        if (!res.ok) {
          throw new Error(`Qdrant scroll HTTP ${res.status}`);
        }
        const data = (await res.json()) as {
          result: {
            points: Array<{ payload: ChunkMetadata }>;
            next_page_offset: string | number | null;
          };
        };
        for (const pt of data.result.points || []) {
          accumulate(pt.payload);
        }
        offset = data.result.next_page_offset;
        if (!offset) break;
      }
      return Array.from(map.values()).sort((a, b) =>
        b.createdAt.localeCompare(a.createdAt)
      );
    } catch (err) {
      logWarn("qdrant_list_failed_fallback", {
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  const store = getLocalStore();
  for (const chunk of store.values()) {
    accumulate(chunk.metadata);
  }
  return Array.from(map.values()).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export async function deleteDocument(docId: string): Promise<{ deleted: boolean }> {
  const cfg = getQdrantConfig();
  if (cfg.enabled && cfg.url) {
    try {
      await ensureQdrantCollection();
      const res = await fetch(
        `${cfg.url}/collections/${encodeURIComponent(cfg.collection)}/points/delete?wait=true`,
        {
          method: "POST",
          headers: qdrantHeaders(cfg.apiKey),
          body: JSON.stringify({
            filter: {
              must: [{ key: "docId", match: { value: docId } }],
            },
          }),
        }
      );
      if (!res.ok) {
        throw new Error(`Qdrant delete HTTP ${res.status}`);
      }
      return { deleted: true };
    } catch (err) {
      logWarn("qdrant_delete_failed_fallback", {
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  const store = getLocalStore();
  let removed = 0;
  for (const [id, chunk] of store.entries()) {
    if (chunk.metadata.docId === docId) {
      store.delete(id);
      removed += 1;
    }
  }
  persistLocalStore(store);
  return { deleted: removed > 0 };
}

export async function getTotalChunkCount(): Promise<number> {
  const docs = await listDocuments();
  return docs.reduce((sum, d) => sum + d.chunkCount, 0);
}
