import { cosineSimilarity } from "./embeddings";

export interface MmrCandidate {
  id: string;
  vector: number[];
  score: number; // cosine similarity to query
}

/**
 * Maximal Marginal Relevance (MMR) selection:
 *   MMR(d_i) = λ * sim(d_i, q) - (1 - λ) * max_{d_j ∈ S} sim(d_i, d_j)
 *
 * Balances relevance to the query (λ → 1.0) with diversity across selected chunks (λ → 0.0).
 */
export function selectWithMmr<T extends MmrCandidate>(
  queryVector: number[],
  candidates: T[],
  topK: number,
  lambdaMult = 0.7
): T[] {
  if (candidates.length === 0 || topK <= 0) return [];
  if (candidates.length <= topK) {
    return [...candidates].sort((a, b) => b.score - a.score);
  }

  const lambda = Math.min(1, Math.max(0, lambdaMult));

  // Precompute query similarity for each candidate.
  const simToQuery = candidates.map((c) =>
    Number.isFinite(c.score) ? c.score : cosineSimilarity(queryVector, c.vector)
  );

  const selectedIndices: number[] = [];
  const remaining = new Set<number>(candidates.map((_, i) => i));

  // Start with the single most relevant candidate.
  let bestIdx = 0;
  for (let i = 1; i < candidates.length; i++) {
    if (simToQuery[i] > simToQuery[bestIdx]) {
      bestIdx = i;
    }
  }
  selectedIndices.push(bestIdx);
  remaining.delete(bestIdx);

  while (selectedIndices.length < topK && remaining.size > 0) {
    let nextIdx = -1;
    let bestMmr = -Infinity;

    for (const idx of remaining) {
      let maxSimToSelected = 0;
      for (const sIdx of selectedIndices) {
        const sim = cosineSimilarity(candidates[idx].vector, candidates[sIdx].vector);
        if (sim > maxSimToSelected) maxSimToSelected = sim;
      }

      const mmrScore = lambda * simToQuery[idx] - (1 - lambda) * maxSimToSelected;
      if (mmrScore > bestMmr) {
        bestMmr = mmrScore;
        nextIdx = idx;
      }
    }

    if (nextIdx === -1) break;
    selectedIndices.push(nextIdx);
    remaining.delete(nextIdx);
  }

  return selectedIndices.map((i) => candidates[i]);
}
