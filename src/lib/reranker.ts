import { lightStem, tokenize } from "./embeddings";
import { logWarn } from "./logger";
import type { RetrievedChunk } from "./types";
import type { VectorSearchHit } from "./vectordb";

export function getActiveRerankerProvider(): {
  name: string;
  model: string;
  mode: "api" | "local-fallback";
} {
  if (process.env.COHERE_API_KEY) {
    return {
      name: "Cohere Rerank",
      model: process.env.COHERE_RERANK_MODEL || "rerank-v3.5",
      mode: "api",
    };
  }
  if (process.env.JINA_API_KEY) {
    return {
      name: "Jina Reranker",
      model: process.env.JINA_RERANK_MODEL || "jina-reranker-v2-base-multilingual",
      mode: "api",
    };
  }
  return {
    name: "Hybrid BM25 + Vector Reranker (Fallback)",
    model: "hybrid-bm25-fallback",
    mode: "local-fallback",
  };
}

/**
 * Reranks MMR-selected candidate chunks using:
 *   1. Cohere Rerank API (rerank-v3.5)
 *   2. Jina Reranker API (jina-reranker-v2-base-multilingual)
 *   3. Built-in hybrid BM25 + phrase match + vector similarity reranker fallback
 */
export async function rerankChunks(
  query: string,
  candidates: VectorSearchHit[],
  topN: number
): Promise<{
  reranked: RetrievedChunk[];
  provider: ReturnType<typeof getActiveRerankerProvider>;
}> {
  if (candidates.length === 0) {
    return { reranked: [], provider: getActiveRerankerProvider() };
  }

  const limit = Math.min(candidates.length, Math.max(1, topN));

  // 1. Cohere Rerank
  if (process.env.COHERE_API_KEY) {
    const model = process.env.COHERE_RERANK_MODEL || "rerank-v3.5";
    try {
      const res = await fetch("https://api.cohere.com/v2/rerank", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${process.env.COHERE_API_KEY}`,
        },
        body: JSON.stringify({
          model,
          query,
          documents: candidates.map((c) => c.text),
          top_n: limit,
        }),
      });
      if (!res.ok) {
        throw new Error(`Cohere rerank HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`);
      }
      const data = (await res.json()) as {
        results: Array<{ index: number; relevance_score: number }>;
      };

      const reranked: RetrievedChunk[] = data.results.map((r, finalIdx) => {
        const hit = candidates[r.index];
        const mmrRank = r.index + 1;
        const finalRank = finalIdx + 1;
        return {
          id: hit.id,
          text: hit.text,
          metadata: hit.metadata,
          retrievalScore: Number(hit.score.toFixed(4)),
          mmrRank,
          rerankScore: Number(r.relevance_score.toFixed(4)),
          finalRank,
          rankDelta: mmrRank - finalRank,
        };
      });

      return {
        reranked,
        provider: { name: "Cohere Rerank", model, mode: "api" },
      };
    } catch (err) {
      logWarn("cohere_rerank_failed_fallback", {
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  // 2. Jina Reranker
  if (process.env.JINA_API_KEY) {
    const model = process.env.JINA_RERANK_MODEL || "jina-reranker-v2-base-multilingual";
    try {
      const res = await fetch("https://api.jina.ai/v1/rerank", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${process.env.JINA_API_KEY}`,
        },
        body: JSON.stringify({
          model,
          query,
          documents: candidates.map((c) => c.text),
          top_n: limit,
        }),
      });
      if (!res.ok) {
        throw new Error(`Jina rerank HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`);
      }
      const data = (await res.json()) as {
        results: Array<{ index: number; relevance_score: number }>;
      };

      const reranked: RetrievedChunk[] = data.results.map((r, finalIdx) => {
        const hit = candidates[r.index];
        const mmrRank = r.index + 1;
        const finalRank = finalIdx + 1;
        return {
          id: hit.id,
          text: hit.text,
          metadata: hit.metadata,
          retrievalScore: Number(hit.score.toFixed(4)),
          mmrRank,
          rerankScore: Number(r.relevance_score.toFixed(4)),
          finalRank,
          rankDelta: mmrRank - finalRank,
        };
      });

      return {
        reranked,
        provider: { name: "Jina Reranker", model, mode: "api" },
      };
    } catch (err) {
      logWarn("jina_rerank_failed_fallback", {
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  // 3. Built-in Hybrid BM25 + Phrase Overlap + Vector Similarity Reranker
  const queryTerms = Array.from(new Set(tokenize(query).map(lightStem))).filter(
    (t) => !RERANK_STOPWORDS.has(t)
  );
  const queryLower = query.toLowerCase();

  const docTermsList = candidates.map((c) => {
    const raw = tokenize(`${c.metadata.title} ${c.metadata.section} ${c.text}`);
    return raw.map(lightStem);
  });
  const avgDocLen =
    docTermsList.reduce((acc, arr) => acc + arr.length, 0) / Math.max(1, docTermsList.length);

  // Document frequency for IDF
  const df = new Map<string, number>();
  for (const term of queryTerms) {
    let count = 0;
    for (const dTerms of docTermsList) {
      if (dTerms.includes(term)) count += 1;
    }
    df.set(term, count);
  }

  const N = candidates.length;
  const k1 = 1.5;
  const b = 0.75;

  const scored = candidates.map((hit, idx) => {
    const dTerms = docTermsList[idx];
    const tfMap = new Map<string, number>();
    for (const t of dTerms) tfMap.set(t, (tfMap.get(t) ?? 0) + 1);

    let bm25 = 0;
    let matchedTerms = 0;
    for (const term of queryTerms) {
      const tf = tfMap.get(term) ?? 0;
      if (tf > 0) matchedTerms += 1;
      const docFreq = df.get(term) ?? 0;
      const idf = Math.log(1 + (N - docFreq + 0.5) / (docFreq + 0.5));
      bm25 += (idf * (tf * (k1 + 1))) / (tf + k1 * (1 - b + (b * dTerms.length) / Math.max(1, avgDocLen)));
    }

    const termCoverage = queryTerms.length > 0 ? matchedTerms / queryTerms.length : 0;
    const normBm25 = bm25 / (bm25 + 2.2); // smooth saturation to [0, 1)
    const exactPhraseBonus =
      queryLower.length >= 8 && hit.text.toLowerCase().includes(queryLower) ? 0.18 : 0;
    const vectorPart = Math.max(0, Math.min(1, hit.score));

    // Blend lexical BM25 + coverage + dense similarity
    const rerankScore = Math.min(
      0.99,
      Math.max(0, 0.42 * normBm25 + 0.30 * termCoverage + 0.28 * vectorPart + exactPhraseBonus)
    );

    return { hit, mmrRank: idx + 1, rerankScore };
  });

  scored.sort((a, b) => b.rerankScore - a.rerankScore);

  const reranked: RetrievedChunk[] = scored.slice(0, limit).map((item, finalIdx) => {
    const finalRank = finalIdx + 1;
    return {
      id: item.hit.id,
      text: item.hit.text,
      metadata: item.hit.metadata,
      retrievalScore: Number(item.hit.score.toFixed(4)),
      mmrRank: item.mmrRank,
      rerankScore: Number(item.rerankScore.toFixed(4)),
      finalRank,
      rankDelta: item.mmrRank - finalRank,
    };
  });

  return {
    reranked,
    provider: {
      name: "Hybrid BM25 + Vector Reranker (Fallback)",
      model: "hybrid-bm25-fallback",
      mode: "local-fallback",
    },
  };
}

const RERANK_STOPWORDS = new Set([
  "what", "when", "where", "which", "who", "whom", "whose", "why", "how",
  "the", "and", "for", "with", "that", "this", "from", "are", "was", "were",
  "will", "would", "can", "could", "should", "does", "did", "about", "into",
  "tell", "give", "list", "show", "explain", "is", "in", "on", "of", "to",
]);
