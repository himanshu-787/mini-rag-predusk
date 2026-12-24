import { logWarn } from "./logger";

const STOPWORDS = new Set([
  "the", "a", "an", "and", "or", "but", "if", "in", "on", "at", "to", "for",
  "of", "with", "by", "from", "as", "is", "was", "are", "were", "be", "been",
  "being", "have", "has", "had", "do", "does", "did", "will", "would", "could",
  "should", "may", "might", "can", "this", "that", "these", "those", "it", "its",
  "we", "our", "you", "your", "they", "their", "them", "he", "she", "his", "her",
]);

export function getDimensions(): number {
  const parsed = Number(process.env.EMBEDDING_DIMENSIONS || 768);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 768;
}

export function getActiveEmbeddingProvider(): {
  name: string;
  model: string;
  mode: "api" | "local-fallback";
  dimensions: number;
} {
  const dimensions = getDimensions();
  if (process.env.GEMINI_API_KEY) {
    return {
      name: "Google Gemini",
      model: process.env.GEMINI_EMBEDDING_MODEL || "gemini-embedding-001",
      mode: "api",
      dimensions,
    };
  }
  if (process.env.OPENAI_API_KEY) {
    return {
      name: "OpenAI",
      model: process.env.OPENAI_EMBEDDING_MODEL || "text-embedding-3-small",
      mode: "api",
      dimensions,
    };
  }
  return {
    name: "Local Hash Embedding (Fallback)",
    model: `local-hash-${dimensions}`,
    mode: "local-fallback",
    dimensions,
  };
}

/**
 * Generates normalized embedding vectors for a batch of texts.
 * Priority: Google Gemini -> OpenAI -> Local deterministic feature-hashing fallback.
 */
export async function embedTexts(
  texts: string[],
  taskType: "RETRIEVAL_DOCUMENT" | "RETRIEVAL_QUERY" = "RETRIEVAL_DOCUMENT"
): Promise<{ vectors: number[][]; provider: ReturnType<typeof getActiveEmbeddingProvider> }> {
  if (texts.length === 0) {
    return { vectors: [], provider: getActiveEmbeddingProvider() };
  }

  const dimensions = getDimensions();

  // 1. Google Gemini Embeddings (REST API — no heavy SDK required)
  if (process.env.GEMINI_API_KEY) {
    const model = process.env.GEMINI_EMBEDDING_MODEL || "gemini-embedding-001";
    try {
      const vectors: number[][] = [];
      // Batch in groups of 50 to stay well within API limits
      for (let i = 0; i < texts.length; i += 50) {
        const batch = texts.slice(i, i + 50);
        const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${model}:batchEmbedContents?key=${encodeURIComponent(
          process.env.GEMINI_API_KEY
        )}`;
        const res = await fetch(endpoint, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            requests: batch.map((text) => ({
              model: `models/${model}`,
              content: { parts: [{ text }] },
              taskType,
              outputDimensionality: dimensions,
            })),
          }),
        });

        if (!res.ok) {
          const errText = await res.text();
          throw new Error(`Gemini embedding HTTP ${res.status}: ${errText.slice(0, 240)}`);
        }

        const data = (await res.json()) as {
          embeddings?: Array<{ values: number[] }>;
        };
        if (!data.embeddings || data.embeddings.length !== batch.length) {
          throw new Error("Gemini embedding response count mismatch");
        }
        for (const emb of data.embeddings) {
          vectors.push(l2Normalize(emb.values));
        }
      }

      return {
        vectors,
        provider: { name: "Google Gemini", model, mode: "api", dimensions },
      };
    } catch (err) {
      logWarn("gemini_embedding_failed_fallback", {
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  // 2. OpenAI Embeddings
  if (process.env.OPENAI_API_KEY) {
    const model = process.env.OPENAI_EMBEDDING_MODEL || "text-embedding-3-small";
    try {
      const res = await fetch("https://api.openai.com/v1/embeddings", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${process.env.OPENAI_API_KEY}`,
        },
        body: JSON.stringify({
          model,
          input: texts,
          dimensions,
        }),
      });

      if (!res.ok) {
        const errText = await res.text();
        throw new Error(`OpenAI embedding HTTP ${res.status}: ${errText.slice(0, 240)}`);
      }

      const data = (await res.json()) as {
        data: Array<{ embedding: number[]; index: number }>;
      };
      const sorted = data.data.sort((a, b) => a.index - b.index);
      return {
        vectors: sorted.map((d) => l2Normalize(d.embedding)),
        provider: { name: "OpenAI", model, mode: "api", dimensions },
      };
    } catch (err) {
      logWarn("openai_embedding_failed_fallback", {
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  // 3. Local deterministic signed feature-hashing fallback (768 dims)
  return {
    vectors: texts.map((t) => localHashEmbedding(t, dimensions)),
    provider: {
      name: "Local Hash Embedding (Fallback)",
      model: `local-hash-${dimensions}`,
      mode: "local-fallback",
      dimensions,
    },
  };
}

/**
 * Deterministic signed feature-hashing embedding combining:
 * - Unigrams (with light suffix stemming & stopword down-weighting)
 * - Bigrams for phrase matching
 * - Character 4-grams for typo/morphology resilience
 */
export function localHashEmbedding(text: string, dimensions: number): number[] {
  const vec = new Float64Array(dimensions);
  const tokens = tokenize(text);
  const contentTokens = tokens.filter((t) => !STOPWORDS.has(t));
  const working = contentTokens.length > 0 ? contentTokens : tokens;

  const addFeature = (feature: string, weight: number) => {
    let h = 2166136261;
    let s = 16777619;
    for (let i = 0; i < feature.length; i++) {
      const c = feature.charCodeAt(i);
      h ^= c;
      h = Math.imul(h, 16777619);
      s ^= c + i;
      s = Math.imul(s, 2246822507);
    }
    const idx = Math.abs(h) % dimensions;
    const sign = (s & 1) === 0 ? 1 : -1;
    vec[idx] += sign * weight;
  };

  for (let i = 0; i < working.length; i++) {
    const raw = working[i];
    const stemmed = lightStem(raw);
    addFeature(`u:${raw}`, 1.0);
    addFeature(`s:${stemmed}`, 1.25);

    if (i < working.length - 1) {
      const next = lightStem(working[i + 1]);
      addFeature(`b:${stemmed}_${next}`, 0.9);
    }

    if (raw.length >= 4) {
      for (let j = 0; j <= Math.min(raw.length - 4, 8); j++) {
        addFeature(`c:${raw.slice(j, j + 4)}`, 0.25);
      }
    }
  }

  return l2Normalize(Array.from(vec));
}

export function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, " ")
    .split(/\s+/)
    .map((t) => t.replace(/^-+|-+$/g, ""))
    .filter((t) => t.length >= 2);
}

export function lightStem(word: string): string {
  if (word.length <= 4) return word;
  return word
    .replace(/(ization|ational|fulness|ousness|iveness)$/, "")
    .replace(/(ement|ment|ness|ance|ence|able|ible|tion|sion|ing|ers|ies|ied|ed|es|s)$/, (m) =>
      m === "ies" ? "y" : ""
    );
}

export function cosineSimilarity(a: number[], b: number[]): number {
  const len = Math.min(a.length, b.length);
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < len; i++) {
    dot += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
  }
  const denom = Math.sqrt(normA) * Math.sqrt(normB);
  return denom === 0 ? 0 : dot / denom;
}

export function l2Normalize(values: number[]): number[] {
  let sumSq = 0;
  for (const v of values) sumSq += v * v;
  const norm = Math.sqrt(sumSq);
  if (norm === 0) return values;
  return values.map((v) => v / norm);
}
