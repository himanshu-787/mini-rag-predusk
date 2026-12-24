import { estimateTokens } from "./cost";
import { lightStem, tokenize } from "./embeddings";
import { logWarn } from "./logger";
import type { RetrievedChunk } from "./types";

const NO_ANSWER_PHRASE =
  "I could not find enough relevant information in the uploaded knowledge base to answer this question.";

export function getActiveLlmProvider(): {
  name: string;
  model: string;
  mode: "api" | "local-fallback";
} {
  if (process.env.GROQ_API_KEY) {
    return {
      name: "Groq Cloud",
      model: process.env.GROQ_MODEL || "openai/gpt-oss-120b",
      mode: "api",
    };
  }
  if (process.env.GEMINI_API_KEY) {
    return {
      name: "Google Gemini",
      model: process.env.GEMINI_LLM_MODEL || "gemini-2.5-flash",
      mode: "api",
    };
  }
  if (process.env.OPENAI_API_KEY) {
    return {
      name: "OpenAI",
      model: process.env.OPENAI_LLM_MODEL || "gpt-4o-mini",
      mode: "api",
    };
  }
  return {
    name: "Extractive Grounded Synthesizer (Fallback)",
    model: "extractive-fallback",
    mode: "local-fallback",
  };
}

export interface GenerateAnswerResult {
  answer: string;
  hasAnswer: boolean;
  noAnswerReason?: string;
  usedCitationIndices: number[];
  promptTokens: number;
  completionTokens: number;
  provider: ReturnType<typeof getActiveLlmProvider>;
}

const SYSTEM_PROMPT = `You are a strictly grounded RAG assistant.
Answer the user's question ONLY using the provided numbered context sources ([1], [2], ...).
Rules:
1. Cite every factual claim inline using square brackets matching the source number, e.g. [1] or [1][2].
2. Do NOT fabricate facts, numbers, dates, or policies not explicitly present in the context.
3. Keep the answer concise, structured, and directly responsive.
4. If the provided context does NOT contain enough information to answer the question, respond with EXACTLY:
NO_ANSWER: ${NO_ANSWER_PHRASE}`;

export async function generateGroundedAnswer(
  query: string,
  chunks: RetrievedChunk[],
  minRelevanceScore = 0.22
): Promise<GenerateAnswerResult> {
  const active = getActiveLlmProvider();

  if (chunks.length === 0) {
    return {
      answer: NO_ANSWER_PHRASE,
      hasAnswer: false,
      noAnswerReason: "No chunks are indexed or matched the filter criteria.",
      usedCitationIndices: [],
      promptTokens: estimateTokens(query),
      completionTokens: estimateTokens(NO_ANSWER_PHRASE),
      provider: active,
    };
  }

  const topScore = chunks[0].rerankScore;
  if (topScore < minRelevanceScore) {
    const reason = `Top reranked chunk score (${topScore.toFixed(3)}) is below the relevance threshold (${minRelevanceScore.toFixed(2)}).`;
    return {
      answer: `${NO_ANSWER_PHRASE}\n\n${reason}`,
      hasAnswer: false,
      noAnswerReason: reason,
      usedCitationIndices: [],
      promptTokens: estimateTokens(query),
      completionTokens: estimateTokens(NO_ANSWER_PHRASE + reason),
      provider: active,
    };
  }

  const contextBlock = chunks
    .map(
      (c, i) =>
        `[${i + 1}] Title: ${c.metadata.title} | Source: ${c.metadata.source} | Section: ${c.metadata.section} | Chunk #${c.metadata.position}\n${c.text}`
    )
    .join("\n\n---\n\n");

  const userPrompt = `CONTEXT SOURCES:\n${contextBlock}\n\nQUESTION: ${query}\n\nANSWER (with inline citations like [1], [2]):`;
  const estimatedPromptTokens = estimateTokens(SYSTEM_PROMPT + userPrompt);

  // 1. Groq Cloud (OpenAI-compatible fast inference)
  if (process.env.GROQ_API_KEY) {
    const model = process.env.GROQ_MODEL || "openai/gpt-oss-120b";
    try {
      const res = await fetch("https://api.groq.com/openai/v1/chat/completions", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${process.env.GROQ_API_KEY}`,
        },
        body: JSON.stringify({
          model,
          temperature: 0.1,
          max_tokens: 550,
          messages: [
            { role: "system", content: SYSTEM_PROMPT },
            { role: "user", content: userPrompt },
          ],
        }),
      });
      if (!res.ok) {
        throw new Error(`Groq HTTP ${res.status}: ${(await res.text()).slice(0, 220)}`);
      }
      const data = (await res.json()) as {
        choices: Array<{ message: { content: string } }>;
        usage?: { prompt_tokens: number; completion_tokens: number };
      };
      const rawAnswer = data.choices?.[0]?.message?.content?.trim() || NO_ANSWER_PHRASE;
      return finalizeLlmResponse(
        rawAnswer,
        chunks.length,
        data.usage?.prompt_tokens ?? estimatedPromptTokens,
        data.usage?.completion_tokens ?? estimateTokens(rawAnswer),
        { name: "Groq Cloud", model, mode: "api" }
      );
    } catch (err) {
      logWarn("groq_llm_failed_fallback", {
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  // 2. Google Gemini
  if (process.env.GEMINI_API_KEY) {
    const model = process.env.GEMINI_LLM_MODEL || "gemini-2.5-flash";
    try {
      const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(
        process.env.GEMINI_API_KEY
      )}`;
      const res = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: SYSTEM_PROMPT }] },
          contents: [{ role: "user", parts: [{ text: userPrompt }] }],
          generationConfig: { temperature: 0.1, maxOutputTokens: 550 },
        }),
      });
      if (!res.ok) {
        throw new Error(`Gemini HTTP ${res.status}: ${(await res.text()).slice(0, 220)}`);
      }
      const data = (await res.json()) as {
        candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
        usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number };
      };
      const rawAnswer =
        data.candidates?.[0]?.content?.parts?.map((p) => p.text || "").join("").trim() ||
        NO_ANSWER_PHRASE;
      return finalizeLlmResponse(
        rawAnswer,
        chunks.length,
        data.usageMetadata?.promptTokenCount ?? estimatedPromptTokens,
        data.usageMetadata?.candidatesTokenCount ?? estimateTokens(rawAnswer),
        { name: "Google Gemini", model, mode: "api" }
      );
    } catch (err) {
      logWarn("gemini_llm_failed_fallback", {
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  // 3. OpenAI
  if (process.env.OPENAI_API_KEY) {
    const model = process.env.OPENAI_LLM_MODEL || "gpt-4o-mini";
    try {
      const res = await fetch("https://api.openai.com/v1/chat/completions", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${process.env.OPENAI_API_KEY}`,
        },
        body: JSON.stringify({
          model,
          temperature: 0.1,
          max_tokens: 550,
          messages: [
            { role: "system", content: SYSTEM_PROMPT },
            { role: "user", content: userPrompt },
          ],
        }),
      });
      if (!res.ok) {
        throw new Error(`OpenAI HTTP ${res.status}: ${(await res.text()).slice(0, 220)}`);
      }
      const data = (await res.json()) as {
        choices: Array<{ message: { content: string } }>;
        usage?: { prompt_tokens: number; completion_tokens: number };
      };
      const rawAnswer = data.choices?.[0]?.message?.content?.trim() || NO_ANSWER_PHRASE;
      return finalizeLlmResponse(
        rawAnswer,
        chunks.length,
        data.usage?.prompt_tokens ?? estimatedPromptTokens,
        data.usage?.completion_tokens ?? estimateTokens(rawAnswer),
        { name: "OpenAI", model, mode: "api" }
      );
    } catch (err) {
      logWarn("openai_llm_failed_fallback", {
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  // 4. Extractive Grounded Fallback (zero-key local demo mode)
  return extractiveFallbackAnswer(query, chunks, estimatedPromptTokens);
}

function normalizeCitations(text: string): string {
  return (
    text
      // Convert fullwidth/CJK lenticular brackets e.g. 【1】 or 【1, 2】 to ASCII [1] / [1][2]
      .replace(/【([\d,\s]+)】/g, (_, inner: string) =>
        inner
          .split(",")
          .map((n) => n.trim())
          .filter((n) => /^\d+$/.test(n))
          .map((n) => `[${n}]`)
          .join("")
      )
      // Convert grouped citations like [1, 2] to [1][2]
      .replace(/\[(\d+(?:\s*,\s*\d+)+)\]/g, (_, inner: string) =>
        inner
          .split(",")
          .map((n) => n.trim())
          .filter((n) => /^\d+$/.test(n))
          .map((n) => `[${n}]`)
          .join("")
      )
  );
}

function finalizeLlmResponse(
  rawAnswer: string,
  chunkCount: number,
  promptTokens: number,
  completionTokens: number,
  provider: ReturnType<typeof getActiveLlmProvider>
): GenerateAnswerResult {
  const isNoAnswer = rawAnswer.toUpperCase().startsWith("NO_ANSWER:");
  const cleanAnswer = isNoAnswer
    ? rawAnswer.replace(/^NO_ANSWER:\s*/i, "").trim() || NO_ANSWER_PHRASE
    : normalizeCitations(rawAnswer);

  const usedIndices = isNoAnswer ? [] : extractCitationIndices(cleanAnswer, chunkCount);

  return {
    answer: cleanAnswer,
    hasAnswer: !isNoAnswer,
    noAnswerReason: isNoAnswer ? "Model determined context was insufficient." : undefined,
    usedCitationIndices: usedIndices,
    promptTokens,
    completionTokens,
    provider,
  };
}

function extractiveFallbackAnswer(
  query: string,
  chunks: RetrievedChunk[],
  promptTokens: number
): GenerateAnswerResult {
  const queryStems = Array.from(new Set(tokenize(query).map(lightStem))).filter(
    (t) => t.length >= 2 && !FALLBACK_STOPWORDS.has(t)
  );

  // Rank individual sentences across top chunks by stem overlap
  const candidates: Array<{ sentence: string; citationIdx: number; score: number; hits: number; coverage: number }> = [];

  chunks.forEach((chunk, chunkIdx) => {
    // Strip markdown heading lines into context rather than letting a bare heading win alone
    const cleanedLines = chunk.text
      .split(/\n+/)
      .map((line) => line.trim())
      .filter((line) => line.length > 0 && !/^#{1,6}\s+/.test(line));
    const joinedBody = cleanedLines.join(" ");
    const rawLines = joinedBody
      .split(/(?<=[.!?])\s+/)
      .map((s) => s.trim().replace(/^[•\-*]\s*/, ""))
      .filter((s) => s.length >= 25 && s.length <= 360);

    for (const sentence of rawLines) {
      const sStems = new Set(tokenize(sentence).map(lightStem));
      let hits = 0;
      for (const qt of queryStems) {
        if (sStems.has(qt)) hits += 1;
      }
      if (hits === 0) continue;
      const coverage = hits / Math.max(1, queryStems.length);
      const score = coverage * 0.72 + chunk.rerankScore * 0.28;
      candidates.push({ sentence, citationIdx: chunkIdx + 1, score, hits, coverage });
    }
  });

  candidates.sort((a, b) => b.score - a.score);

  // Guard against entity-only false positives (e.g., "Predusk Technology" matching an out-of-scope NASDAQ query)
  const bestCoverage = candidates[0]?.coverage ?? 0;
  const distinctMatched = new Set<string>();
  for (const c of candidates.slice(0, 5)) {
    const sStems = new Set(tokenize(c.sentence).map(lightStem));
    for (const qt of queryStems) {
      if (sStems.has(qt)) distinctMatched.add(qt);
    }
  }
  const overallCoverage = distinctMatched.size / Math.max(1, queryStems.length);

  if (
    candidates.length === 0 ||
    candidates[0].score < 0.28 ||
    (queryStems.length >= 4 && bestCoverage < 0.34 && overallCoverage < 0.5)
  ) {
    const reason =
      "No grounded sentences matched enough specific query terms with sufficient confidence (extractive fallback mode).";
    return {
      answer: `${NO_ANSWER_PHRASE}\n\n${reason}`,
      hasAnswer: false,
      noAnswerReason: reason,
      usedCitationIndices: [],
      promptTokens,
      completionTokens: estimateTokens(NO_ANSWER_PHRASE),
      provider: {
        name: "Extractive Grounded Synthesizer (Fallback)",
        model: "extractive-fallback",
        mode: "local-fallback",
      },
    };
  }

  // Pick top 3 non-duplicate sentences
  const picked: typeof candidates = [];
  const seen = new Set<string>();
  for (const cand of candidates) {
    const norm = cand.sentence.toLowerCase().slice(0, 50);
    if (seen.has(norm)) continue;
    seen.add(norm);
    picked.push(cand);
    if (picked.length >= 3) break;
  }

  const lines = picked.map((p) => {
    const clean = p.sentence.replace(/\.$/, "");
    return `- ${clean}. [${p.citationIdx}]`;
  });

  const answer = `Based on the retrieved context:\n\n${lines.join("\n")}`;
  const usedCitationIndices = extractCitationIndices(answer, chunks.length);

  return {
    answer,
    hasAnswer: true,
    usedCitationIndices,
    promptTokens,
    completionTokens: estimateTokens(answer),
    provider: {
      name: "Extractive Grounded Synthesizer (Fallback)",
      model: "extractive-fallback",
      mode: "local-fallback",
    },
  };
}

export function extractCitationIndices(text: string, maxIdx: number): number[] {
  const matches = text.matchAll(/\[(\d+)\]/g);
  const set = new Set<number>();
  for (const m of matches) {
    const num = parseInt(m[1], 10);
    if (num >= 1 && num <= maxIdx) set.add(num);
  }
  return Array.from(set).sort((a, b) => a - b);
}

const FALLBACK_STOPWORDS = new Set([
  "what", "when", "where", "which", "who", "whom", "why", "how", "the", "and",
  "for", "with", "that", "this", "from", "are", "was", "were", "will", "would",
  "can", "could", "should", "does", "did", "about", "into", "tell", "give",
  "list", "show", "explain", "is", "in", "on", "of", "to", "a", "an",
]);
