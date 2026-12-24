export interface ChunkMetadata {
  docId: string;
  source: string;
  title: string;
  section: string;
  position: number;
  totalChunks: number;
  charStart: number;
  charEnd: number;
  tokenCount: number;
  contentHash: string;
  createdAt: string;
}

export interface StoredChunk {
  id: string;
  text: string;
  vector: number[];
  metadata: ChunkMetadata;
}

export interface RetrievedChunk {
  id: string;
  text: string;
  metadata: ChunkMetadata;
  vector?: number[];
  retrievalScore: number;
  mmrRank: number;
  rerankScore: number;
  finalRank: number;
  rankDelta: number; // positive = moved up after reranking
}

export interface CitationItem {
  index: number; // 1-based [1], [2], ...
  chunkId: string;
  docId: string;
  source: string;
  title: string;
  section: string;
  position: number;
  snippet: string;
  text: string;
  retrievalScore: number;
  rerankScore: number;
  mmrRank: number;
  finalRank: number;
  rankDelta: number;
  tokenCount: number;
}

export interface DocumentSummary {
  docId: string;
  title: string;
  source: string;
  chunkCount: number;
  totalTokens: number;
  createdAt: string;
}

export interface StageTimingsMs {
  embed: number;
  retrieveMmr: number;
  rerank: number;
  llm: number;
  total: number;
}

export interface TokenEstimate {
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
  estimatedCostUsd: number;
}

export interface ActiveProviders {
  vectorDb: {
    name: string;
    mode: "cloud" | "local-fallback";
    collection: string;
    dimensions: number;
  };
  embeddings: {
    name: string;
    model: string;
    mode: "api" | "local-fallback";
    dimensions: number;
  };
  reranker: {
    name: string;
    model: string;
    mode: "api" | "local-fallback";
  };
  llm: {
    name: string;
    model: string;
    mode: "api" | "local-fallback";
  };
}

export interface QueryRequestOptions {
  fetchK?: number;
  topK?: number;
  mmrLambda?: number;
  rerankTopN?: number;
  minRelevanceScore?: number;
  sourceFilter?: string;
}

export interface QueryResponse {
  query: string;
  answer: string;
  hasAnswer: boolean;
  noAnswerReason?: string;
  citations: CitationItem[];
  usedCitationIndices: number[];
  retrievedCount: number;
  rerankedCount: number;
  timingsMs: StageTimingsMs;
  usage: TokenEstimate;
  providers: ActiveProviders;
  config: {
    fetchK: number;
    topK: number;
    mmrLambda: number;
    rerankTopN: number;
    minRelevanceScore: number;
  };
}

export interface IngestRequest {
  title: string;
  source: string;
  content: string;
  chunkSizeTokens?: number;
  chunkOverlapTokens?: number;
}

export interface IngestResponse {
  docId: string;
  title: string;
  source: string;
  chunkCount: number;
  totalTokens: number;
  chunkSizeTokens: number;
  chunkOverlapTokens: number;
  overlapPercent: number;
  timingsMs: {
    chunk: number;
    embed: number;
    upsert: number;
    total: number;
  };
  providers: {
    vectorDb: ActiveProviders["vectorDb"];
    embeddings: ActiveProviders["embeddings"];
  };
  sampleChunks: Array<{
    position: number;
    section: string;
    tokenCount: number;
    preview: string;
  }>;
}

export interface EvalCase {
  id: string;
  question: string;
  expectedKeywords: string[];
  expectedSources: string[];
  expectNoAnswer?: boolean;
  referenceAnswer: string;
}

export interface EvalCaseResult {
  id: string;
  question: string;
  expectedKeywords: string[];
  expectedSources: string[];
  expectNoAnswer: boolean;
  referenceAnswer: string;
  actualAnswer: string;
  hasAnswer: boolean;
  retrievalHit: boolean;
  rerankHit: boolean;
  keywordRecall: number;
  citationPresent: boolean;
  noAnswerAccurate: boolean;
  passed: boolean;
  latencyMs: number;
  topSource?: string;
  topRerankScore?: number;
}

export interface EvalSummary {
  totalCases: number;
  passedCases: number;
  successRate: number;
  retrievalRecallAtK: number;
  rerankHitRate: number;
  avgKeywordRecall: number;
  citationRate: number;
  noAnswerAccuracy: number;
  avgLatencyMs: number;
  providers: ActiveProviders;
  results: EvalCaseResult[];
}
