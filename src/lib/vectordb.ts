import fs from "fs";
import path from "path";
import { cosineSimilarity, getDimensions } from "./embeddings";
import { logInfo, logWarn } from "./logger";
import type { ChunkMetadata, DocumentSummary, StoredChunk } from "./types";

export const DEFAULT_COLLECTION = process.env.QDRANT_COLLECTION || "predusk_mini_rag";
export const DEFAULT_PINECONE_INDEX = process.env.PINECONE_INDEX || "predusk-mini-rag";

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

function getPineconeConfig() {
  const apiKey = process.env.PINECONE_API_KEY?.trim();
  const index = process.env.PINECONE_INDEX?.trim() || DEFAULT_PINECONE_INDEX;
  const host = process.env.PINECONE_HOST?.trim()?.replace(/\/+$/, "");
  const dimensions = getDimensions();
  return { apiKey, index, host, dimensions, enabled: Boolean(apiKey) };
}

function getQdrantConfig() {
  const url = process.env.QDRANT_URL?.trim()?.replace(/\/+$/, "");
  const apiKey = process.env.QDRANT_API_KEY?.trim();
  const collection = process.env.QDRANT_COLLECTION?.trim() || DEFAULT_COLLECTION;
  const dimensions = getDimensions();
  return { url, apiKey, collection, dimensions, enabled: Boolean(url) };
}

export function getActiveVectorDbProvider(): {
  name: string;
  mode: "cloud" | "local-fallback";
  collection: string;
  dimensions: number;
} {
  const pc = getPineconeConfig();
  if (pc.enabled) {
    return {
      name: "Pinecone Serverless",
      mode: "cloud",
      collection: pc.index,
      dimensions: pc.dimensions,
    };
  }
  const qd = getQdrantConfig();
  if (qd.enabled) {
    return {
      name: "Qdrant Cloud",
      mode: "cloud",
      collection: qd.collection,
      dimensions: qd.dimensions,
    };
  }
  return {
    name: "In-Memory Vector Store (Fallback)",
    mode: "local-fallback",
    collection: qd.collection,
    dimensions: qd.dimensions,
  };
}

// ============================================================================
// Pinecone Serverless REST Client (zero external SDK required)
// ============================================================================

let resolvedPineconeHost: string | null = null;

function pineconeHeaders(apiKey: string): Record<string, string> {
  return {
    "Content-Type": "application/json",
    "Api-Key": apiKey,
    "X-Pinecone-Api-Version": "2025-04",
  };
}

/**
 * Resolves the Pinecone index host URL, automatically creating the serverless
 * index (`768` dims, `cosine`, AWS `us-east-1`) if it doesn't exist yet.
 */
async function ensurePineconeHost(): Promise<string> {
  const cfg = getPineconeConfig();
  if (!cfg.apiKey) throw new Error("PINECONE_API_KEY is not configured");
  if (cfg.host) return cfg.host.startsWith("http") ? cfg.host : `https://${cfg.host}`;
  if (resolvedPineconeHost) return resolvedPineconeHost;

  const headers = pineconeHeaders(cfg.apiKey);
  const describeRes = await fetch(
    `https://api.pinecone.io/indexes/${encodeURIComponent(cfg.index)}`,
    { method: "GET", headers }
  );

  if (describeRes.status === 404) {
    const createRes = await fetch("https://api.pinecone.io/indexes", {
      method: "POST",
      headers,
      body: JSON.stringify({
        name: cfg.index,
        dimension: cfg.dimensions,
        metric: "cosine",
        spec: {
          serverless: {
            cloud: "aws",
            region: "us-east-1",
          },
        },
        deletion_protection: "disabled",
      }),
    });
    if (!createRes.ok) {
      throw new Error(
        `Pinecone create index failed: ${createRes.status} ${(await createRes.text()).slice(0, 240)}`
      );
    }

    // Poll until ready (usually 5–20 seconds for serverless indexes)
    for (let attempt = 0; attempt < 25; attempt++) {
      const pollRes = await fetch(
        `https://api.pinecone.io/indexes/${encodeURIComponent(cfg.index)}`,
        { method: "GET", headers }
      );
      if (pollRes.ok) {
        const info = (await pollRes.json()) as { host?: string; status?: { ready?: boolean } };
        if (info.host && info.status?.ready) {
          resolvedPineconeHost = `https://${info.host.replace(/^https?:\/\//, "")}`;
          logInfo("pinecone_index_created", {
            index: cfg.index,
            dimensions: cfg.dimensions,
            metric: "cosine",
          });
          return resolvedPineconeHost;
        }
      }
      await new Promise((r) => setTimeout(r, 1500));
    }
    throw new Error(`Pinecone index '${cfg.index}' did not become ready in time`);
  }

  if (!describeRes.ok) {
    throw new Error(
      `Pinecone describe index failed: ${describeRes.status} ${(await describeRes.text()).slice(0, 240)}`
    );
  }

  const info = (await describeRes.json()) as { host?: string };
  if (!info.host) {
    throw new Error(`Pinecone index '${cfg.index}' returned no host URL`);
  }
  resolvedPineconeHost = `https://${info.host.replace(/^https?:\/\//, "")}`;
  return resolvedPineconeHost;
}

// ============================================================================
// Qdrant Cloud REST Client
// ============================================================================

function qdrantHeaders(apiKey?: string): Record<string, string> {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (apiKey) headers["api-key"] = apiKey;
  return headers;
}

let ensuredCollectionName: string | null = null;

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

// ============================================================================
// Unified Vector DB Operations (Pinecone -> Qdrant -> Local Fallback)
// ============================================================================

export async function upsertChunks(chunks: StoredChunk[]): Promise<void> {
  if (chunks.length === 0) return;

  // 1. Pinecone Serverless
  const pc = getPineconeConfig();
  if (pc.enabled && pc.apiKey) {
    try {
      const host = await ensurePineconeHost();
      const headers = pineconeHeaders(pc.apiKey);
      // Batch upsert in groups of 50 vectors
      for (let i = 0; i < chunks.length; i += 50) {
        const batch = chunks.slice(i, i + 50);
        const res = await fetch(`${host}/vectors/upsert`, {
          method: "POST",
          headers,
          body: JSON.stringify({
            vectors: batch.map((c) => ({
              id: c.id,
              values: c.vector,
              metadata: {
                text: c.text,
                docId: c.metadata.docId,
                source: c.metadata.source,
                title: c.metadata.title,
                section: c.metadata.section,
                position: c.metadata.position,
                totalChunks: c.metadata.totalChunks,
                charStart: c.metadata.charStart,
                charEnd: c.metadata.charEnd,
                tokenCount: c.metadata.tokenCount,
                contentHash: c.metadata.contentHash,
                createdAt: c.metadata.createdAt,
              },
            })),
          }),
        });
        if (!res.ok) {
          throw new Error(`Pinecone upsert HTTP ${res.status}: ${(await res.text()).slice(0, 240)}`);
        }
      }
      logInfo("pinecone_upsert_success", { index: pc.index, count: chunks.length });
      return;
    } catch (err) {
      logWarn("pinecone_upsert_failed_fallback", {
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  // 2. Qdrant Cloud
  const cfg = getQdrantConfig();
  if (cfg.enabled && cfg.url) {
    try {
      await ensureQdrantCollection();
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

  // 3. Local Fallback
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
  // 1. Pinecone Serverless
  const pc = getPineconeConfig();
  if (pc.enabled && pc.apiKey) {
    try {
      const host = await ensurePineconeHost();
      const body: Record<string, unknown> = {
        vector: queryVector,
        topK: fetchK,
        includeMetadata: true,
        includeValues: true, // Required for MMR diversification
      };
      if (sourceFilter && sourceFilter.trim()) {
        body.filter = { source: { $eq: sourceFilter.trim() } };
      }

      const res = await fetch(`${host}/query`, {
        method: "POST",
        headers: pineconeHeaders(pc.apiKey),
        body: JSON.stringify(body),
      });
      if (!res.ok) {
        throw new Error(`Pinecone query HTTP ${res.status}: ${(await res.text()).slice(0, 240)}`);
      }
      const data = (await res.json()) as {
        matches?: Array<{
          id: string;
          score: number;
          values?: number[];
          metadata?: ChunkMetadata & { text?: string };
        }>;
      };

      return (data.matches || []).map((m) => {
        const meta = m.metadata || ({} as ChunkMetadata & { text?: string });
        const { text, ...rest } = meta;
        return {
          id: m.id,
          text: text || "",
          vector: m.values || [],
          metadata: rest as ChunkMetadata,
          score: m.score,
        };
      });
    } catch (err) {
      logWarn("pinecone_query_failed_fallback", {
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  // 2. Qdrant Cloud
  const cfg = getQdrantConfig();
  if (cfg.enabled && cfg.url) {
    try {
      await ensureQdrantCollection();
      const body: Record<string, unknown> = {
        vector: queryVector,
        limit: fetchK,
        with_payload: true,
        with_vector: true,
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

  // 3. Fallback local cosine similarity search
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
  const map = new Map<string, DocumentSummary>();

  const accumulate = (metadata: ChunkMetadata) => {
    if (!metadata?.docId) return;
    const existing = map.get(metadata.docId);
    if (existing) {
      existing.chunkCount += 1;
      existing.totalTokens += Number(metadata.tokenCount || 0);
    } else {
      map.set(metadata.docId, {
        docId: metadata.docId,
        title: metadata.title || "Untitled Document",
        source: metadata.source || "unknown",
        chunkCount: 1,
        totalTokens: Number(metadata.tokenCount || 0),
        createdAt: metadata.createdAt || new Date().toISOString(),
      });
    }
  };

  // 1. Pinecone Serverless (list IDs + fetch metadata)
  const pc = getPineconeConfig();
  if (pc.enabled && pc.apiKey) {
    try {
      const host = await ensurePineconeHost();
      const headers = pineconeHeaders(pc.apiKey);
      const ids: string[] = [];
      let paginationToken: string | undefined;

      for (let page = 0; page < 5; page++) {
        const qs = new URLSearchParams({ limit: "100" });
        if (paginationToken) qs.set("paginationToken", paginationToken);
        const listRes = await fetch(`${host}/vectors/list?${qs.toString()}`, {
          method: "GET",
          headers,
        });
        if (!listRes.ok) {
          throw new Error(`Pinecone list HTTP ${listRes.status}`);
        }
        const listData = (await listRes.json()) as {
          vectors?: Array<{ id: string }>;
          pagination?: { next?: string };
        };
        for (const v of listData.vectors || []) ids.push(v.id);
        paginationToken = listData.pagination?.next;
        if (!paginationToken) break;
      }

      // Fetch metadata in batches of 100
      for (let i = 0; i < ids.length; i += 100) {
        const batch = ids.slice(i, i + 100);
        const qs = new URLSearchParams();
        for (const id of batch) qs.append("ids", id);
        const fetchRes = await fetch(`${host}/vectors/fetch?${qs.toString()}`, {
          method: "GET",
          headers,
        });
        if (!fetchRes.ok) {
          throw new Error(`Pinecone fetch HTTP ${fetchRes.status}`);
        }
        const fetchData = (await fetchRes.json()) as {
          vectors?: Record<string, { metadata?: ChunkMetadata }>;
        };
        for (const entry of Object.values(fetchData.vectors || {})) {
          if (entry?.metadata) accumulate(entry.metadata);
        }
      }

      return Array.from(map.values()).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    } catch (err) {
      logWarn("pinecone_list_failed_fallback", {
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  // 2. Qdrant Cloud
  const cfg = getQdrantConfig();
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
      return Array.from(map.values()).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    } catch (err) {
      logWarn("qdrant_list_failed_fallback", {
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  // 3. Local Fallback
  const store = getLocalStore();
  for (const chunk of store.values()) {
    accumulate(chunk.metadata);
  }
  return Array.from(map.values()).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export async function deleteDocument(docId: string): Promise<{ deleted: boolean }> {
  // 1. Pinecone Serverless
  const pc = getPineconeConfig();
  if (pc.enabled && pc.apiKey) {
    try {
      const host = await ensurePineconeHost();
      const res = await fetch(`${host}/vectors/delete`, {
        method: "POST",
        headers: pineconeHeaders(pc.apiKey),
        body: JSON.stringify({
          filter: { docId: { $eq: docId } },
        }),
      });
      if (!res.ok) {
        throw new Error(`Pinecone delete HTTP ${res.status}`);
      }
      return { deleted: true };
    } catch (err) {
      logWarn("pinecone_delete_failed_fallback", {
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  // 2. Qdrant Cloud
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

  // 3. Local Fallback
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
