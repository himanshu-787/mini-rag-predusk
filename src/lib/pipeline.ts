import { chunkText } from "./chunker";
import { estimateCostUsd } from "./cost";
import { embedTexts, getActiveEmbeddingProvider } from "./embeddings";
import { generateGroundedAnswer, getActiveLlmProvider } from "./llm";
import { deterministicUuid, logInfo } from "./logger";
import { selectWithMmr } from "./mmr";
import { getActiveRerankerProvider, rerankChunks } from "./reranker";
import { GOLD_EVAL_SET, SAMPLE_DOCUMENTS } from "./sample-docs";
import type {
  ActiveProviders,
  CitationItem,
  EvalCaseResult,
  EvalSummary,
  IngestRequest,
  IngestResponse,
  QueryRequestOptions,
  QueryResponse,
  StoredChunk,
} from "./types";
import {
  getActiveVectorDbProvider,
  getTotalChunkCount,
  listDocuments,
  searchVectors,
  upsertChunks,
} from "./vectordb";

export function getActiveProviders(): ActiveProviders {
  return {
    vectorDb: getActiveVectorDbProvider(),
    embeddings: getActiveEmbeddingProvider(),
    reranker: getActiveRerankerProvider(),
    llm: getActiveLlmProvider(),
  };
}

export async function runIngest(req: IngestRequest): Promise<IngestResponse> {
  const tStart = performance.now();
  const title = req.title.trim();
  const source = req.source.trim();
  const content = req.content.trim();
  const docId = deterministicUuid(`${source.toLowerCase()}::${title.toLowerCase()}`);

  const chunkSizeTokens = Math.min(
    2000,
    Math.max(150, req.chunkSizeTokens ?? Number(process.env.DEFAULT_CHUNK_SIZE_TOKENS || 900))
  );
  const chunkOverlapTokens = Math.min(
    Math.floor(chunkSizeTokens * 0.35),
    Math.max(0, req.chunkOverlapTokens ?? Number(process.env.DEFAULT_CHUNK_OVERLAP_TOKENS || 120))
  );

  const tChunkStart = performance.now();
  const rawChunks = chunkText(content, {
    docId,
    chunkSizeTokens,
    chunkOverlapTokens,
  });
  const chunkMs = Math.round(performance.now() - tChunkStart);

  if (rawChunks.length === 0) {
    throw new Error("No text chunks could be generated from the provided input.");
  }

  const tEmbedStart = performance.now();
  const { vectors, provider: embProvider } = await embedTexts(
    rawChunks.map((c) => c.text),
    "RETRIEVAL_DOCUMENT"
  );
  const embedMs = Math.round(performance.now() - tEmbedStart);

  const createdAt = new Date().toISOString();
  const storedChunks: StoredChunk[] = rawChunks.map((chunk, i) => ({
    id: chunk.id,
    text: chunk.text,
    vector: vectors[i],
    metadata: {
      docId,
      source,
      title,
      section: chunk.section,
      position: chunk.position,
      totalChunks: chunk.totalChunks,
      charStart: chunk.charStart,
      charEnd: chunk.charEnd,
      tokenCount: chunk.tokenCount,
      contentHash: chunk.contentHash,
      createdAt,
    },
  }));

  const tUpsertStart = performance.now();
  await upsertChunks(storedChunks);
  const upsertMs = Math.round(performance.now() - tUpsertStart);
  const totalMs = Math.round(performance.now() - tStart);

  const totalTokens = rawChunks.reduce((sum, c) => sum + c.tokenCount, 0);
  const vectorDbProvider = getActiveVectorDbProvider();

  logInfo("ingest_complete", {
    docId,
    source,
    chunks: rawChunks.length,
    totalTokens,
    chunkSizeTokens,
    chunkOverlapTokens,
    vectorDb: vectorDbProvider.mode,
    embeddings: embProvider.model,
    totalMs,
  });

  return {
    docId,
    title,
    source,
    chunkCount: rawChunks.length,
    totalTokens,
    chunkSizeTokens,
    chunkOverlapTokens,
    overlapPercent: Number(((chunkOverlapTokens / chunkSizeTokens) * 100).toFixed(1)),
    timingsMs: {
      chunk: chunkMs,
      embed: embedMs,
      upsert: upsertMs,
      total: totalMs,
    },
    providers: {
      vectorDb: vectorDbProvider,
      embeddings: embProvider,
    },
    sampleChunks: rawChunks.slice(0, 3).map((c) => ({
      position: c.position,
      section: c.section,
      tokenCount: c.tokenCount,
      preview: c.text.length > 180 ? c.text.slice(0, 180) + "..." : c.text,
    })),
  };
}

export async function runQuery(
  query: string,
  options: QueryRequestOptions = {}
): Promise<QueryResponse> {
  const tStart = performance.now();
  const cleanQuery = query.trim();

  const fetchK = Math.min(50, Math.max(2, options.fetchK ?? Number(process.env.DEFAULT_FETCH_K || 20)));
  const topK = Math.min(fetchK, Math.max(1, options.topK ?? Number(process.env.DEFAULT_TOP_K || 10)));
  const mmrLambda = Math.min(1, Math.max(0, options.mmrLambda ?? Number(process.env.DEFAULT_MMR_LAMBDA || 0.7)));
  const rerankTopN = Math.min(
    topK,
    Math.max(1, options.rerankTopN ?? Number(process.env.DEFAULT_RERANK_TOP_N || 5))
  );
  const minRelevanceScore = Math.min(
    1,
    Math.max(0, options.minRelevanceScore ?? Number(process.env.DEFAULT_MIN_RELEVANCE_SCORE || 0.22))
  );

  // 1. Embed Query
  const tEmbedStart = performance.now();
  const { vectors, provider: embProvider } = await embedTexts([cleanQuery], "RETRIEVAL_QUERY");
  const queryVector = vectors[0];
  const embedMs = Math.round(performance.now() - tEmbedStart);

  // 2. Vector DB Fetch + MMR Diversification
  const tRetrieveStart = performance.now();
  const rawHits = await searchVectors(queryVector, fetchK, options.sourceFilter);
  const mmrSelected = selectWithMmr(queryVector, rawHits, topK, mmrLambda);
  const retrieveMmrMs = Math.round(performance.now() - tRetrieveStart);

  // 3. Rerank
  const tRerankStart = performance.now();
  const { reranked, provider: rerankProvider } = await rerankChunks(
    cleanQuery,
    mmrSelected,
    rerankTopN
  );
  const rerankMs = Math.round(performance.now() - tRerankStart);

  // 4. Grounded LLM Answer with inline citations
  const tLlmStart = performance.now();
  const llmResult = await generateGroundedAnswer(cleanQuery, reranked, minRelevanceScore);
  const llmMs = Math.round(performance.now() - tLlmStart);
  const totalMs = Math.round(performance.now() - tStart);

  const citations: CitationItem[] = reranked.map((c, idx) => ({
    index: idx + 1,
    chunkId: c.id,
    docId: c.metadata.docId,
    source: c.metadata.source,
    title: c.metadata.title,
    section: c.metadata.section,
    position: c.metadata.position,
    snippet: buildSnippet(c.text, cleanQuery),
    text: c.text,
    retrievalScore: c.retrievalScore,
    rerankScore: c.rerankScore,
    mmrRank: c.mmrRank,
    finalRank: c.finalRank,
    rankDelta: c.rankDelta,
    tokenCount: c.metadata.tokenCount,
  }));

  const estimatedCostUsd = estimateCostUsd(
    llmResult.provider.model,
    llmResult.promptTokens,
    llmResult.completionTokens
  );

  const vectorDbProvider = getActiveVectorDbProvider();

  logInfo("query_complete", {
    queryLen: cleanQuery.length,
    retrieved: rawHits.length,
    mmrSelected: mmrSelected.length,
    reranked: reranked.length,
    hasAnswer: llmResult.hasAnswer,
    citationsUsed: llmResult.usedCitationIndices.length,
    totalMs,
    providers: {
      vectorDb: vectorDbProvider.mode,
      embeddings: embProvider.model,
      reranker: rerankProvider.model,
      llm: llmResult.provider.model,
    },
  });

  return {
    query: cleanQuery,
    answer: llmResult.answer,
    hasAnswer: llmResult.hasAnswer,
    noAnswerReason: llmResult.noAnswerReason,
    citations,
    usedCitationIndices: llmResult.usedCitationIndices,
    retrievedCount: rawHits.length,
    rerankedCount: reranked.length,
    timingsMs: {
      embed: embedMs,
      retrieveMmr: retrieveMmrMs,
      rerank: rerankMs,
      llm: llmMs,
      total: totalMs,
    },
    usage: {
      promptTokens: llmResult.promptTokens,
      completionTokens: llmResult.completionTokens,
      totalTokens: llmResult.promptTokens + llmResult.completionTokens,
      estimatedCostUsd,
    },
    providers: {
      vectorDb: vectorDbProvider,
      embeddings: embProvider,
      reranker: rerankProvider,
      llm: llmResult.provider,
    },
    config: {
      fetchK,
      topK,
      mmrLambda,
      rerankTopN,
      minRelevanceScore,
    },
  };
}

export async function loadSampleDocuments(): Promise<IngestResponse[]> {
  const results: IngestResponse[] = [];
  for (const doc of SAMPLE_DOCUMENTS) {
    // Use ~260-token chunks for the compact sample docs so evaluators can visually
    // observe multi-chunk MMR retrieval and reranking reordering right away.
    const res = await runIngest({
      title: doc.title,
      source: doc.source,
      content: doc.content,
      chunkSizeTokens: 220,
      chunkOverlapTokens: 35,
    });
    results.push(res);
  }
  return results;
}

export async function ensureSampleDocsIfEmpty(): Promise<boolean> {
  const count = await getTotalChunkCount();
  if (count === 0) {
    await loadSampleDocuments();
    return true;
  }
  return false;
}

export async function runGoldEvaluation(): Promise<EvalSummary> {
  // Ensure sample docs are present for deterministic gold-set evaluation
  const docs = await listDocuments();
  const existingSources = new Set(docs.map((d) => d.source));
  for (const sample of SAMPLE_DOCUMENTS) {
    if (!existingSources.has(sample.source)) {
      await runIngest({
        title: sample.title,
        source: sample.source,
        content: sample.content,
        chunkSizeTokens: 220,
        chunkOverlapTokens: 35,
      });
    }
  }

  const results: EvalCaseResult[] = [];
  let providers = getActiveProviders();

  for (const evalCase of GOLD_EVAL_SET) {
    const res = await runQuery(evalCase.question, {
      fetchK: 20,
      topK: 10,
      mmrLambda: 0.7,
      rerankTopN: 5,
      minRelevanceScore: 0.25,
    });
    providers = res.providers;

    const expectNoAnswer = Boolean(evalCase.expectNoAnswer);
    const citationSources = res.citations.map((c) => c.source);
    const topSource = res.citations[0]?.source;
    const topRerankScore = res.citations[0]?.rerankScore;

    if (expectNoAnswer) {
      const noAnswerAccurate = !res.hasAnswer;
      results.push({
        id: evalCase.id,
        question: evalCase.question,
        expectedKeywords: [],
        expectedSources: [],
        expectNoAnswer: true,
        referenceAnswer: evalCase.referenceAnswer,
        actualAnswer: res.answer,
        hasAnswer: res.hasAnswer,
        retrievalHit: true,
        rerankHit: true,
        keywordRecall: noAnswerAccurate ? 1 : 0,
        citationPresent: true,
        noAnswerAccurate,
        passed: noAnswerAccurate,
        latencyMs: res.timingsMs.total,
        topSource,
        topRerankScore,
      });
      continue;
    }

    const retrievalHit = evalCase.expectedSources.some((src) => citationSources.includes(src));
    const rerankHit = topSource ? evalCase.expectedSources.includes(topSource) : false;

    const lowerAnswer = res.answer.toLowerCase();
    const matchedKeywords = evalCase.expectedKeywords.filter((kw) =>
      lowerAnswer.includes(kw.toLowerCase())
    );
    const keywordRecall =
      evalCase.expectedKeywords.length > 0
        ? matchedKeywords.length / evalCase.expectedKeywords.length
        : 1;

    const citationPresent = res.usedCitationIndices.length > 0;
    const passed = res.hasAnswer && retrievalHit && citationPresent && keywordRecall >= 0.5;

    results.push({
      id: evalCase.id,
      question: evalCase.question,
      expectedKeywords: evalCase.expectedKeywords,
      expectedSources: evalCase.expectedSources,
      expectNoAnswer: false,
      referenceAnswer: evalCase.referenceAnswer,
      actualAnswer: res.answer,
      hasAnswer: res.hasAnswer,
      retrievalHit,
      rerankHit,
      keywordRecall: Number(keywordRecall.toFixed(2)),
      citationPresent,
      noAnswerAccurate: true,
      passed,
      latencyMs: res.timingsMs.total,
      topSource,
      topRerankScore,
    });
  }

  const answerable = results.filter((r) => !r.expectNoAnswer);
  const noAnswerCases = results.filter((r) => r.expectNoAnswer);
  const passedCases = results.filter((r) => r.passed).length;

  return {
    totalCases: results.length,
    passedCases,
    successRate: Number((passedCases / Math.max(1, results.length)).toFixed(2)),
    retrievalRecallAtK: Number(
      (
        answerable.filter((r) => r.retrievalHit).length / Math.max(1, answerable.length)
      ).toFixed(2)
    ),
    rerankHitRate: Number(
      (answerable.filter((r) => r.rerankHit).length / Math.max(1, answerable.length)).toFixed(2)
    ),
    avgKeywordRecall: Number(
      (
        answerable.reduce((s, r) => s + r.keywordRecall, 0) / Math.max(1, answerable.length)
      ).toFixed(2)
    ),
    citationRate: Number(
      (
        answerable.filter((r) => r.citationPresent).length / Math.max(1, answerable.length)
      ).toFixed(2)
    ),
    noAnswerAccuracy: Number(
      (
        noAnswerCases.filter((r) => r.noAnswerAccurate).length /
        Math.max(1, noAnswerCases.length)
      ).toFixed(2)
    ),
    avgLatencyMs: Math.round(
      results.reduce((s, r) => s + r.latencyMs, 0) / Math.max(1, results.length)
    ),
    providers,
    results,
  };
}

function buildSnippet(text: string, query: string): string {
  const clean = text.replace(/\s+/g, " ").trim();
  if (clean.length <= 280) return clean;
  const terms = query
    .toLowerCase()
    .split(/\s+/)
    .filter((w) => w.length >= 4);
  const lower = clean.toLowerCase();
  let matchIdx = -1;
  for (const term of terms) {
    const idx = lower.indexOf(term);
    if (idx !== -1) {
      matchIdx = idx;
      break;
    }
  }
  if (matchIdx <= 60) return clean.slice(0, 280) + "...";
  const start = Math.max(0, matchIdx - 80);
  const end = Math.min(clean.length, start + 280);
  return (start > 0 ? "..." : "") + clean.slice(start, end) + (end < clean.length ? "..." : "");
}
