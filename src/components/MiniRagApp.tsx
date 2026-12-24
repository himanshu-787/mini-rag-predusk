"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  Activity,
  AlertCircle,
  ArrowDown,
  ArrowUp,
  BookOpen,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Coins,
  Cpu,
  Database,
  FileText,
  FlaskConical,
  Layers,
  Loader2,
  Play,
  Search,
  Settings2,
  Sparkles,
  Trash2,
  Upload,
  XCircle,
} from "lucide-react";
import type {
  ActiveProviders,
  DocumentSummary,
  EvalSummary,
  IngestResponse,
  QueryResponse,
} from "@/lib/types";

type TabId = "workspace" | "eval" | "architecture";

interface HealthPayload {
  status: string;
  providers: ActiveProviders;
  index: {
    collection: string;
    dimensions: number;
    distance: string;
    upsertStrategy: string;
    payloadIndexes: string[];
    documentCount: number;
    chunkCount: number;
  };
  defaults: {
    chunkSizeTokens: number;
    chunkOverlapTokens: number;
    fetchK: number;
    topK: number;
    mmrLambda: number;
    rerankTopN: number;
    minRelevanceScore: number;
  };
  envConfigured: Record<string, boolean>;
}

const EXAMPLE_QUERIES = [
  "Where is Predusk headquartered and when was it established?",
  "What certifications does ProcessVenue hold?",
  "What chunking strategy and reranker are required?",
  "What is Predusk's stock ticker on NASDAQ?",
];

export default function MiniRagApp() {
  const [activeTab, setActiveTab] = useState<TabId>("workspace");
  const [health, setHealth] = useState<HealthPayload | null>(null);
  const [documents, setDocuments] = useState<DocumentSummary[]>([]);
  const [totalChunks, setTotalChunks] = useState(0);
  const [totalTokens, setTotalTokens] = useState(0);

  // Ingest state
  const [title, setTitle] = useState("");
  const [source, setSource] = useState("");
  const [content, setContent] = useState("");
  const [chunkSize, setChunkSize] = useState(900);
  const [chunkOverlap, setChunkOverlap] = useState(120);
  const [ingesting, setIngesting] = useState(false);
  const [loadingSample, setLoadingSample] = useState(false);
  const [ingestBanner, setIngestBanner] = useState<IngestResponse | null>(null);
  const [ingestError, setIngestError] = useState<string | null>(null);

  // Query state
  const [query, setQuery] = useState("");
  const [sourceFilter, setSourceFilter] = useState("");
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [fetchK, setFetchK] = useState(20);
  const [topK, setTopK] = useState(10);
  const [mmrLambda, setMmrLambda] = useState(0.7);
  const [rerankTopN, setRerankTopN] = useState(5);
  const [minRelevance, setMinRelevance] = useState(0.22);
  const [querying, setQuerying] = useState(false);
  const [queryError, setQueryError] = useState<string | null>(null);
  const [result, setResult] = useState<QueryResponse | null>(null);
  const [highlightedCitation, setHighlightedCitation] = useState<number | null>(null);
  const [expandedChunks, setExpandedChunks] = useState<Record<number, boolean>>({});

  // Eval state
  const [runningEval, setRunningEval] = useState(false);
  const [evalSummary, setEvalSummary] = useState<EvalSummary | null>(null);
  const [evalError, setEvalError] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);

  const fetchDocuments = useCallback(async (seed = false) => {
    try {
      const res = await fetch(`/api/documents${seed ? "?seed=true" : ""}`);
      if (!res.ok) return;
      const data = await res.json();
      setDocuments(data.documents || []);
      setTotalChunks(data.totalChunks || 0);
      setTotalTokens(data.totalTokens || 0);
    } catch {
      // handled silently on initial hydration
    }
  }, []);

  const fetchHealth = useCallback(async () => {
    try {
      const res = await fetch("/api/health");
      if (!res.ok) return;
      const data = (await res.json()) as HealthPayload;
      setHealth(data);
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    fetchDocuments(true).then(() => fetchHealth());
  }, [fetchDocuments, fetchHealth]);

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      setContent(text);
      if (!source) setSource(file.name);
      if (!title) setTitle(file.name.replace(/\.[^.]+$/, "").replace(/[-_]+/g, " "));
      setIngestError(null);
    } catch {
      setIngestError("Could not read the selected file.");
    } finally {
      e.target.value = "";
    }
  };

  const handleIngest = async (e: React.FormEvent) => {
    e.preventDefault();
    setIngestError(null);
    setIngestBanner(null);

    if (!title.trim() || !source.trim() || content.trim().length < 20) {
      setIngestError("Please provide a title, source name, and at least 20 characters of text.");
      return;
    }

    setIngesting(true);
    try {
      const res = await fetch("/api/ingest", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: title.trim(),
          source: source.trim(),
          content: content.trim(),
          chunkSizeTokens: chunkSize,
          chunkOverlapTokens: chunkOverlap,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || "Ingestion failed");
      }
      setIngestBanner(data as IngestResponse);
      setTitle("");
      setSource("");
      setContent("");
      await fetchDocuments(false);
      await fetchHealth();
    } catch (err) {
      setIngestError(err instanceof Error ? err.message : "Failed to ingest document");
    } finally {
      setIngesting(false);
    }
  };

  const handleLoadSamples = async () => {
    setLoadingSample(true);
    setIngestError(null);
    try {
      const res = await fetch("/api/sample", { method: "POST" });
      if (!res.ok) throw new Error("Failed to load sample docs");
      await fetchDocuments(false);
      await fetchHealth();
    } catch (err) {
      setIngestError(err instanceof Error ? err.message : "Failed to load samples");
    } finally {
      setLoadingSample(false);
    }
  };

  const handleDeleteDoc = async (docId: string) => {
    try {
      await fetch(`/api/documents?docId=${encodeURIComponent(docId)}`, { method: "DELETE" });
      await fetchDocuments(false);
      await fetchHealth();
    } catch {
      // ignore
    }
  };

  const runSearch = async (qOverride?: string) => {
    const q = (qOverride ?? query).trim();
    if (q.length < 2) {
      setQueryError("Please enter a question (at least 2 characters).");
      return;
    }
    if (qOverride) setQuery(qOverride);
    setQuerying(true);
    setQueryError(null);
    setExpandedChunks({});
    setHighlightedCitation(null);

    try {
      const res = await fetch("/api/query", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          query: q,
          fetchK,
          topK,
          mmrLambda,
          rerankTopN,
          minRelevanceScore: minRelevance,
          sourceFilter: sourceFilter || undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Query failed");
      setResult(data as QueryResponse);
    } catch (err) {
      setQueryError(err instanceof Error ? err.message : "Query pipeline error");
    } finally {
      setQuerying(false);
    }
  };

  const handleRunEval = async () => {
    setRunningEval(true);
    setEvalError(null);
    try {
      const res = await fetch("/api/eval", { method: "POST" });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Evaluation failed");
      setEvalSummary(data as EvalSummary);
      await fetchDocuments(false);
      await fetchHealth();
    } catch (err) {
      setEvalError(err instanceof Error ? err.message : "Evaluation failed");
    } finally {
      setRunningEval(false);
    }
  };

  const focusCitation = (idx: number) => {
    setHighlightedCitation(idx);
    setExpandedChunks((prev) => ({ ...prev, [idx]: true }));
    const el = document.getElementById(`citation-card-${idx}`);
    if (el) {
      el.scrollIntoView({ behavior: "smooth", block: "center" });
    }
    setTimeout(() => setHighlightedCitation(null), 1600);
  };

  const renderAnswerWithCitations = (text: string) => {
    const parts = text.split(/(\[\d+\])/g);
    return parts.map((part, i) => {
      const match = part.match(/^\[(\d+)\]$/);
      if (match) {
        const num = parseInt(match[1], 10);
        return (
          <button
            key={i}
            type="button"
            onClick={() => focusCitation(num)}
            className="mx-0.5 inline-flex items-center rounded bg-sky-500/20 px-1.5 py-0.5 text-xs font-semibold text-sky-300 ring-1 ring-sky-500/40 transition hover:bg-sky-500/35"
            title={`Jump to source [${num}]`}
          >
            [{num}]
          </button>
        );
      }
      return <span key={i}>{part}</span>;
    });
  };

  const overlapPct = chunkSize > 0 ? ((chunkOverlap / chunkSize) * 100).toFixed(1) : "0.0";

  return (
    <div className="min-h-screen bg-zinc-950 text-zinc-100">
      {/* Top Header */}
      <header className="sticky top-0 z-30 border-b border-zinc-800/80 bg-zinc-950/90 backdrop-blur">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-4 px-4 py-3 sm:px-6">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-gradient-to-br from-sky-500 to-emerald-500 text-zinc-950 shadow-lg shadow-sky-500/15">
              <Sparkles className="h-5 w-5" />
            </div>
            <div>
              <h1 className="text-base font-semibold tracking-tight text-white">
                Mini RAG Studio
              </h1>
              <p className="text-xs text-zinc-400">
                Predusk Technology · ProcessVenue AI Intern Assessment
              </p>
            </div>
          </div>

          {/* Navigation Tabs */}
          <nav className="flex items-center gap-1 rounded-lg border border-zinc-800 bg-zinc-900/70 p-1">
            {[
              { id: "workspace" as TabId, label: "Workspace", icon: Search },
              { id: "eval" as TabId, label: "Eval Suite (5 Q/A)", icon: FlaskConical },
              { id: "architecture" as TabId, label: "Architecture", icon: Layers },
            ].map((tab) => {
              const Icon = tab.icon;
              const active = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setActiveTab(tab.id)}
                  className={`flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition ${
                    active
                      ? "bg-zinc-800 text-white shadow-sm"
                      : "text-zinc-400 hover:bg-zinc-800/50 hover:text-zinc-200"
                  }`}
                >
                  <Icon className="h-3.5 w-3.5" />
                  {tab.label}
                </button>
              );
            })}
          </nav>

          {/* Compact Index Status */}
          <div className="hidden items-center gap-2 text-xs lg:flex">
            <span
              className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 ring-1 ${
                health?.providers.vectorDb.mode === "cloud"
                  ? "bg-emerald-500/10 text-emerald-300 ring-emerald-500/30"
                  : "bg-amber-500/10 text-amber-300 ring-amber-500/30"
              }`}
            >
              <Database className="h-3 w-3" />
              {health?.providers.vectorDb.mode === "cloud"
                ? health.providers.vectorDb.name
                : "Local Store"}
            </span>
            <span className="rounded-full bg-zinc-900 px-2.5 py-1 text-zinc-400 ring-1 ring-zinc-800">
              {documents.length} docs · {totalChunks} chunks
            </span>
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="mx-auto max-w-7xl px-4 py-6 sm:px-6">
        {activeTab === "workspace" && (
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
            {/* LEFT COLUMN: Ingest & Knowledge Base */}
            <aside className="space-y-5 lg:col-span-4">
              <section className="rounded-xl border border-zinc-800 bg-zinc-900/50 p-4">
                <div className="mb-3 flex items-center justify-between">
                  <h2 className="flex items-center gap-2 text-sm font-semibold text-white">
                    <Upload className="h-4 w-4 text-sky-400" />
                    Ingest Knowledge
                  </h2>
                  <button
                    type="button"
                    onClick={handleLoadSamples}
                    disabled={loadingSample}
                    className="inline-flex items-center gap-1 rounded-md border border-zinc-700 bg-zinc-800 px-2.5 py-1 text-[11px] font-medium text-zinc-200 transition hover:bg-zinc-700 disabled:opacity-50"
                  >
                    {loadingSample ? (
                      <Loader2 className="h-3 w-3 animate-spin" />
                    ) : (
                      <BookOpen className="h-3 w-3 text-emerald-400" />
                    )}
                    Load Sample Docs
                  </button>
                </div>

                <form onSubmit={handleIngest} className="space-y-3">
                  <div className="grid grid-cols-2 gap-2.5">
                    <div>
                      <label className="mb-1 block text-[11px] font-medium text-zinc-400">
                        Document Title
                      </label>
                      <input
                        type="text"
                        value={title}
                        onChange={(e) => setTitle(e.target.value)}
                        placeholder="e.g. Company Policy"
                        className="w-full rounded-lg border border-zinc-800 bg-zinc-950 px-2.5 py-1.5 text-xs text-zinc-100 placeholder-zinc-600 focus:border-sky-500 focus:outline-none"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-[11px] font-medium text-zinc-400">
                        Source Name
                      </label>
                      <input
                        type="text"
                        value={source}
                        onChange={(e) => setSource(e.target.value)}
                        placeholder="e.g. policy.md"
                        className="w-full rounded-lg border border-zinc-800 bg-zinc-950 px-2.5 py-1.5 text-xs text-zinc-100 placeholder-zinc-600 focus:border-sky-500 focus:outline-none"
                      />
                    </div>
                  </div>

                  <div>
                    <div className="mb-1 flex items-center justify-between">
                      <label className="text-[11px] font-medium text-zinc-400">
                        Text Content (Paste or Upload)
                      </label>
                      <button
                        type="button"
                        onClick={() => fileInputRef.current?.click()}
                        className="text-[11px] font-medium text-sky-400 hover:text-sky-300"
                      >
                        Upload .txt / .md
                      </button>
                      <input
                        ref={fileInputRef}
                        type="file"
                        accept=".txt,.md,.markdown,.json,.csv"
                        onChange={handleFileUpload}
                        className="hidden"
                      />
                    </div>
                    <textarea
                      rows={6}
                      value={content}
                      onChange={(e) => setContent(e.target.value)}
                      placeholder="Paste documentation, notes, articles, or Markdown here..."
                      className="w-full resize-y rounded-lg border border-zinc-800 bg-zinc-950 p-2.5 text-xs leading-relaxed text-zinc-100 placeholder-zinc-600 focus:border-sky-500 focus:outline-none"
                    />
                  </div>

                  {/* Chunking Params */}
                  <div className="rounded-lg border border-zinc-800/80 bg-zinc-950/60 p-2.5">
                    <div className="mb-2 flex items-center justify-between text-[11px]">
                      <span className="font-medium text-zinc-300">Chunking Strategy</span>
                      <span className="text-zinc-500">Overlap: {overlapPct}%</span>
                    </div>
                    <div className="grid grid-cols-2 gap-2.5">
                      <div>
                        <label className="mb-0.5 block text-[10px] text-zinc-500">
                          Size (tokens)
                        </label>
                        <input
                          type="number"
                          min={150}
                          max={2000}
                          step={50}
                          value={chunkSize}
                          onChange={(e) => setChunkSize(Number(e.target.value) || 900)}
                          className="w-full rounded border border-zinc-800 bg-zinc-900 px-2 py-1 text-xs text-zinc-200 focus:border-sky-500 focus:outline-none"
                        />
                      </div>
                      <div>
                        <label className="mb-0.5 block text-[10px] text-zinc-500">
                          Overlap (tokens)
                        </label>
                        <input
                          type="number"
                          min={0}
                          max={500}
                          step={10}
                          value={chunkOverlap}
                          onChange={(e) => setChunkOverlap(Number(e.target.value) || 0)}
                          className="w-full rounded border border-zinc-800 bg-zinc-900 px-2 py-1 text-xs text-zinc-200 focus:border-sky-500 focus:outline-none"
                        />
                      </div>
                    </div>
                  </div>

                  <button
                    type="submit"
                    disabled={ingesting}
                    className="flex w-full items-center justify-center gap-2 rounded-lg bg-sky-600 px-4 py-2 text-xs font-semibold text-white transition hover:bg-sky-500 disabled:opacity-60"
                  >
                    {ingesting ? (
                      <>
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        Chunking & Indexing...
                      </>
                    ) : (
                      <>
                        <Database className="h-3.5 w-3.5" />
                        Chunk, Embed & Upsert
                      </>
                    )}
                  </button>
                </form>

                {ingestError && (
                  <div className="mt-3 flex items-start gap-2 rounded-lg border border-red-500/30 bg-red-500/10 p-2.5 text-xs text-red-300">
                    <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                    <span>{ingestError}</span>
                  </div>
                )}

                {ingestBanner && (
                  <div className="mt-3 rounded-lg border border-emerald-500/30 bg-emerald-500/10 p-2.5 text-xs text-emerald-200">
                    <div className="flex items-center gap-1.5 font-medium">
                      <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" />
                      Indexed {ingestBanner.chunkCount} chunks ({ingestBanner.totalTokens} tokens)
                    </div>
                    <p className="mt-1 text-[11px] text-emerald-300/80">
                      Chunk {ingestBanner.timingsMs.chunk}ms · Embed{" "}
                      {ingestBanner.timingsMs.embed}ms · Upsert {ingestBanner.timingsMs.upsert}ms
                    </p>
                  </div>
                )}
              </section>

              {/* Indexed Documents List */}
              <section className="rounded-xl border border-zinc-800 bg-zinc-900/50 p-4">
                <div className="mb-3 flex items-center justify-between">
                  <h3 className="flex items-center gap-2 text-sm font-semibold text-white">
                    <FileText className="h-4 w-4 text-emerald-400" />
                    Indexed Knowledge Base
                  </h3>
                  <span className="text-[11px] text-zinc-500">
                    {totalTokens.toLocaleString()} tok
                  </span>
                </div>

                {documents.length === 0 ? (
                  <p className="rounded-lg border border-dashed border-zinc-800 p-4 text-center text-xs text-zinc-500">
                    No documents indexed yet. Paste text above or click Load Sample Docs.
                  </p>
                ) : (
                  <ul className="space-y-2">
                    {documents.map((doc) => (
                      <li
                        key={doc.docId}
                        className="group flex items-start justify-between gap-2 rounded-lg border border-zinc-800/80 bg-zinc-950/60 p-2.5 transition hover:border-zinc-700"
                      >
                        <div className="min-w-0">
                          <p className="truncate text-xs font-medium text-zinc-100">
                            {doc.title}
                          </p>
                          <p className="mt-0.5 truncate font-mono text-[10px] text-sky-400/90">
                            {doc.source}
                          </p>
                          <p className="mt-1 text-[10px] text-zinc-500">
                            {doc.chunkCount} chunks · {doc.totalTokens} tokens
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => handleDeleteDoc(doc.docId)}
                          className="rounded p-1 text-zinc-500 transition hover:bg-red-500/15 hover:text-red-400"
                          title="Delete document chunks"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            </aside>

            {/* RIGHT COLUMN: Query, Answer, Telemetry, Sources */}
            <section className="space-y-5 lg:col-span-8">
              {/* Query Box */}
              <div className="rounded-xl border border-zinc-800 bg-zinc-900/50 p-4">
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    runSearch();
                  }}
                  className="space-y-3"
                >
                  <div className="flex flex-col gap-2 sm:flex-row">
                    <div className="relative flex-1">
                      <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-500" />
                      <input
                        type="text"
                        value={query}
                        onChange={(e) => setQuery(e.target.value)}
                        placeholder="Ask a grounded question over your indexed documents..."
                        className="w-full rounded-lg border border-zinc-700 bg-zinc-950 py-2.5 pl-9 pr-3 text-sm text-zinc-100 placeholder-zinc-500 focus:border-sky-500 focus:outline-none"
                      />
                    </div>
                    <button
                      type="submit"
                      disabled={querying}
                      className="inline-flex items-center justify-center gap-2 rounded-lg bg-emerald-600 px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-emerald-500 disabled:opacity-60"
                    >
                      {querying ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : (
                        <Play className="h-4 w-4" />
                      )}
                      Ask
                    </button>
                  </div>

                  {/* Quick Prompts */}
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-[11px] text-zinc-500">Try:</span>
                    {EXAMPLE_QUERIES.map((q) => (
                      <button
                        key={q}
                        type="button"
                        onClick={() => runSearch(q)}
                        className="rounded-full border border-zinc-800 bg-zinc-950 px-2.5 py-1 text-[11px] text-zinc-300 transition hover:border-sky-500/50 hover:text-sky-300"
                      >
                        {q}
                      </button>
                    ))}
                  </div>

                  {/* Advanced Retrieval & Reranker Toggle */}
                  <div className="flex items-center justify-between pt-1">
                    <button
                      type="button"
                      onClick={() => setShowAdvanced((v) => !v)}
                      className="inline-flex items-center gap-1.5 text-[11px] font-medium text-zinc-400 hover:text-zinc-200"
                    >
                      <Settings2 className="h-3.5 w-3.5" />
                      Retriever & Reranker Settings
                      {showAdvanced ? (
                        <ChevronUp className="h-3 w-3" />
                      ) : (
                        <ChevronDown className="h-3 w-3" />
                      )}
                    </button>

                    {documents.length > 0 && (
                      <select
                        value={sourceFilter}
                        onChange={(e) => setSourceFilter(e.target.value)}
                        className="rounded border border-zinc-800 bg-zinc-950 px-2 py-1 text-[11px] text-zinc-300 focus:border-sky-500 focus:outline-none"
                      >
                        <option value="">All sources</option>
                        {Array.from(new Set(documents.map((d) => d.source))).map((src) => (
                          <option key={src} value={src}>
                            {src}
                          </option>
                        ))}
                      </select>
                    )}
                  </div>

                  {showAdvanced && (
                    <div className="grid grid-cols-2 gap-3 rounded-lg border border-zinc-800 bg-zinc-950/70 p-3 sm:grid-cols-5">
                      <div>
                        <label className="block text-[10px] text-zinc-500">Fetch k</label>
                        <input
                          type="number"
                          min={2}
                          max={50}
                          value={fetchK}
                          onChange={(e) => setFetchK(Number(e.target.value) || 20)}
                          className="mt-0.5 w-full rounded border border-zinc-800 bg-zinc-900 px-2 py-1 text-xs"
                        />
                      </div>
                      <div>
                        <label className="block text-[10px] text-zinc-500">MMR Top k</label>
                        <input
                          type="number"
                          min={1}
                          max={30}
                          value={topK}
                          onChange={(e) => setTopK(Number(e.target.value) || 10)}
                          className="mt-0.5 w-full rounded border border-zinc-800 bg-zinc-900 px-2 py-1 text-xs"
                        />
                      </div>
                      <div>
                        <label className="block text-[10px] text-zinc-500">
                          MMR λ ({mmrLambda})
                        </label>
                        <input
                          type="range"
                          min={0}
                          max={1}
                          step={0.1}
                          value={mmrLambda}
                          onChange={(e) => setMmrLambda(Number(e.target.value))}
                          className="mt-2 w-full accent-sky-500"
                        />
                      </div>
                      <div>
                        <label className="block text-[10px] text-zinc-500">Rerank Top N</label>
                        <input
                          type="number"
                          min={1}
                          max={15}
                          value={rerankTopN}
                          onChange={(e) => setRerankTopN(Number(e.target.value) || 5)}
                          className="mt-0.5 w-full rounded border border-zinc-800 bg-zinc-900 px-2 py-1 text-xs"
                        />
                      </div>
                      <div>
                        <label className="block text-[10px] text-zinc-500">
                          Min Score
                        </label>
                        <input
                          type="number"
                          min={0}
                          max={1}
                          step={0.05}
                          value={minRelevance}
                          onChange={(e) => setMinRelevance(Number(e.target.value) || 0)}
                          className="mt-0.5 w-full rounded border border-zinc-800 bg-zinc-900 px-2 py-1 text-xs"
                        />
                      </div>
                    </div>
                  )}
                </form>

                {queryError && (
                  <div className="mt-3 flex items-center gap-2 rounded-lg border border-red-500/30 bg-red-500/10 p-3 text-xs text-red-300">
                    <AlertCircle className="h-4 w-4 shrink-0" />
                    {queryError}
                  </div>
                )}
              </div>

              {/* Results Area */}
              {!result && !querying && (
                <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-zinc-800 bg-zinc-900/20 px-6 py-16 text-center">
                  <Sparkles className="mb-3 h-8 w-8 text-zinc-600" />
                  <h3 className="text-sm font-medium text-zinc-300">
                    Ready for grounded Q&amp;A with citations
                  </h3>
                  <p className="mt-1 max-w-md text-xs text-zinc-500">
                    Submit a question above to run the full RAG pipeline: query embedding →
                    vector search → MMR diversification → reranking → grounded LLM answer
                    with clickable inline citations.
                  </p>
                </div>
              )}

              {querying && (
                <div className="flex items-center justify-center gap-3 rounded-xl border border-zinc-800 bg-zinc-900/40 px-6 py-16 text-sm text-zinc-400">
                  <Loader2 className="h-5 w-5 animate-spin text-sky-400" />
                  Embedding query, retrieving with MMR, reranking, and synthesizing grounded
                  answer...
                </div>
              )}

              {result && !querying && (
                <>
                  {/* Telemetry & Provider Bar */}
                  <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                    <div className="rounded-lg border border-zinc-800 bg-zinc-900/60 p-3">
                      <div className="flex items-center gap-1.5 text-[11px] text-zinc-400">
                        <Clock className="h-3.5 w-3.5 text-sky-400" />
                        Total Latency
                      </div>
                      <p className="mt-1 text-base font-semibold text-white">
                        {result.timingsMs.total} ms
                      </p>
                      <p className="mt-0.5 text-[10px] text-zinc-500">
                        E:{result.timingsMs.embed} · R:{result.timingsMs.retrieveMmr} · K:
                        {result.timingsMs.rerank} · L:{result.timingsMs.llm}
                      </p>
                    </div>

                    <div className="rounded-lg border border-zinc-800 bg-zinc-900/60 p-3">
                      <div className="flex items-center gap-1.5 text-[11px] text-zinc-400">
                        <Activity className="h-3.5 w-3.5 text-emerald-400" />
                        Token Estimate
                      </div>
                      <p className="mt-1 text-base font-semibold text-white">
                        {result.usage.totalTokens.toLocaleString()}
                      </p>
                      <p className="mt-0.5 text-[10px] text-zinc-500">
                        {result.usage.promptTokens} in / {result.usage.completionTokens} out
                      </p>
                    </div>

                    <div className="rounded-lg border border-zinc-800 bg-zinc-900/60 p-3">
                      <div className="flex items-center gap-1.5 text-[11px] text-zinc-400">
                        <Coins className="h-3.5 w-3.5 text-amber-400" />
                        Est. Cost
                      </div>
                      <p className="mt-1 text-base font-semibold text-white">
                        ${result.usage.estimatedCostUsd.toFixed(6)}
                      </p>
                      <p className="mt-0.5 text-[10px] text-zinc-500">
                        {result.providers.llm.model}
                      </p>
                    </div>

                    <div className="rounded-lg border border-zinc-800 bg-zinc-900/60 p-3">
                      <div className="flex items-center gap-1.5 text-[11px] text-zinc-400">
                        <Cpu className="h-3.5 w-3.5 text-purple-400" />
                        Funnel
                      </div>
                      <p className="mt-1 text-base font-semibold text-white">
                        {result.retrievedCount} → {result.rerankedCount}
                      </p>
                      <p className="mt-0.5 text-[10px] text-zinc-500">
                        {result.usedCitationIndices.length} cited · λ={result.config.mmrLambda}
                      </p>
                    </div>
                  </div>

                  {/* Answer Card */}
                  <div
                    className={`rounded-xl border p-5 ${
                      result.hasAnswer
                        ? "border-zinc-700 bg-zinc-900/70"
                        : "border-amber-500/40 bg-amber-500/5"
                    }`}
                  >
                    <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        {result.hasAnswer ? (
                          <CheckCircle2 className="h-4 w-4 text-emerald-400" />
                        ) : (
                          <AlertCircle className="h-4 w-4 text-amber-400" />
                        )}
                        <h3 className="text-sm font-semibold text-white">
                          {result.hasAnswer ? "Grounded Answer" : "No Grounded Answer Found"}
                        </h3>
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5 text-[10px]">
                        <span className="rounded bg-zinc-800 px-2 py-0.5 text-zinc-300">
                          DB:{" "}
                          {result.providers.vectorDb.mode === "cloud"
                            ? result.providers.vectorDb.name
                            : "Local Fallback"}
                        </span>
                        <span className="rounded bg-zinc-800 px-2 py-0.5 text-zinc-300">
                          Rerank: {result.providers.reranker.model}
                        </span>
                        <span className="rounded bg-zinc-800 px-2 py-0.5 text-zinc-300">
                          LLM: {result.providers.llm.model}
                        </span>
                      </div>
                    </div>

                    <div className="whitespace-pre-wrap text-sm leading-relaxed text-zinc-100">
                      {renderAnswerWithCitations(result.answer)}
                    </div>
                  </div>

                  {/* Citations & Reranked Sources */}
                  <div className="rounded-xl border border-zinc-800 bg-zinc-900/50 p-4">
                    <div className="mb-3 flex items-center justify-between">
                      <h3 className="flex items-center gap-2 text-sm font-semibold text-white">
                        <Layers className="h-4 w-4 text-sky-400" />
                        Reranked Source Chunks ({result.citations.length})
                      </h3>
                      <span className="text-[11px] text-zinc-500">
                        Click inline [n] badges to jump here
                      </span>
                    </div>

                    {result.citations.length === 0 ? (
                      <p className="text-xs text-zinc-500">No source chunks retrieved.</p>
                    ) : (
                      <div className="space-y-3">
                        {result.citations.map((cit) => {
                          const isCited = result.usedCitationIndices.includes(cit.index);
                          const isExpanded = Boolean(expandedChunks[cit.index]);
                          const isHighlighted = highlightedCitation === cit.index;

                          return (
                            <article
                              key={cit.chunkId}
                              id={`citation-card-${cit.index}`}
                              className={`rounded-lg border p-3.5 transition ${
                                isHighlighted
                                  ? "citation-highlight"
                                  : isCited
                                  ? "border-sky-500/40 bg-zinc-950/90"
                                  : "border-zinc-800 bg-zinc-950/50"
                              }`}
                            >
                              <div className="flex flex-wrap items-start justify-between gap-2">
                                <div className="flex flex-wrap items-center gap-2">
                                  <span
                                    className={`inline-flex h-6 min-w-[1.5rem] items-center justify-center rounded px-1.5 text-xs font-bold ${
                                      isCited
                                        ? "bg-sky-500 text-zinc-950"
                                        : "bg-zinc-800 text-zinc-300"
                                    }`}
                                  >
                                    [{cit.index}]
                                  </span>
                                  <div>
                                    <p className="text-xs font-semibold text-zinc-100">
                                      {cit.title}
                                      <span className="ml-2 font-normal text-zinc-400">
                                        § {cit.section}
                                      </span>
                                    </p>
                                    <p className="font-mono text-[10px] text-zinc-500">
                                      {cit.source} · chunk #{cit.position} · {cit.tokenCount}{" "}
                                      tokens
                                    </p>
                                  </div>
                                </div>

                                <div className="flex items-center gap-2 text-[11px]">
                                  <span
                                    className="rounded bg-zinc-900 px-2 py-0.5 text-zinc-400 ring-1 ring-zinc-800"
                                    title="Cosine similarity from vector DB"
                                  >
                                    vec: {cit.retrievalScore.toFixed(3)}
                                  </span>
                                  <span
                                    className="rounded bg-emerald-500/10 px-2 py-0.5 font-medium text-emerald-300 ring-1 ring-emerald-500/30"
                                    title="Score after reranking"
                                  >
                                    rerank: {cit.rerankScore.toFixed(3)}
                                  </span>
                                  {cit.rankDelta > 0 && (
                                    <span
                                      className="inline-flex items-center gap-0.5 rounded bg-sky-500/10 px-1.5 py-0.5 text-[10px] font-medium text-sky-300"
                                      title={`Moved up from MMR rank #${cit.mmrRank} to #${cit.finalRank}`}
                                    >
                                      <ArrowUp className="h-2.5 w-2.5" />
                                      {cit.rankDelta}
                                    </span>
                                  )}
                                  {cit.rankDelta < 0 && (
                                    <span
                                      className="inline-flex items-center gap-0.5 rounded bg-zinc-800 px-1.5 py-0.5 text-[10px] text-zinc-400"
                                      title={`Moved down from MMR rank #${cit.mmrRank} to #${cit.finalRank}`}
                                    >
                                      <ArrowDown className="h-2.5 w-2.5" />
                                      {Math.abs(cit.rankDelta)}
                                    </span>
                                  )}
                                </div>
                              </div>

                              <p className="mt-2.5 whitespace-pre-wrap text-xs leading-relaxed text-zinc-300">
                                {isExpanded ? cit.text : cit.snippet}
                              </p>

                              {cit.text.length > cit.snippet.length && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    setExpandedChunks((prev) => ({
                                      ...prev,
                                      [cit.index]: !prev[cit.index],
                                    }))
                                  }
                                  className="mt-2 text-[11px] font-medium text-sky-400 hover:text-sky-300"
                                >
                                  {isExpanded ? "Show snippet" : "Expand full chunk"}
                                </button>
                              )}
                            </article>
                          );
                        })}
                      </div>
                    )}
                  </div>
                </>
              )}
            </section>
          </div>
        )}

        {/* EVAL SUITE TAB */}
        {activeTab === "eval" && (
          <div className="space-y-6">
            <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-zinc-800 bg-zinc-900/50 p-5">
              <div>
                <h2 className="flex items-center gap-2 text-base font-semibold text-white">
                  <FlaskConical className="h-5 w-5 text-emerald-400" />
                  5 Q/A Gold-Set Evaluation Suite
                </h2>
                <p className="mt-1 text-xs text-zinc-400">
                  Evaluates 4 in-scope questions (retrieval recall, rerank top-1 hit rate,
                  keyword recall, inline citations) and 1 out-of-scope question (graceful
                  no-answer accuracy).
                </p>
              </div>
              <button
                type="button"
                onClick={handleRunEval}
                disabled={runningEval}
                className="inline-flex items-center gap-2 rounded-lg bg-emerald-600 px-4 py-2.5 text-xs font-semibold text-white transition hover:bg-emerald-500 disabled:opacity-60"
              >
                {runningEval ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    Running 5 Q/A Eval...
                  </>
                ) : (
                  <>
                    <Play className="h-4 w-4" />
                    Run Gold-Set Evaluation
                  </>
                )}
              </button>
            </div>

            {evalError && (
              <div className="flex items-center gap-2 rounded-lg border border-red-500/30 bg-red-500/10 p-3 text-xs text-red-300">
                <AlertCircle className="h-4 w-4" />
                {evalError}
              </div>
            )}

            {evalSummary && (
              <>
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
                  {[
                    {
                      label: "Success Rate",
                      value: `${Math.round(evalSummary.successRate * 100)}%`,
                      sub: `${evalSummary.passedCases}/${evalSummary.totalCases} passed`,
                      color: "text-emerald-400",
                    },
                    {
                      label: "Retrieval Recall@k",
                      value: `${Math.round(evalSummary.retrievalRecallAtK * 100)}%`,
                      sub: "Source in top-5",
                      color: "text-sky-400",
                    },
                    {
                      label: "Rerank Hit@1",
                      value: `${Math.round(evalSummary.rerankHitRate * 100)}%`,
                      sub: "Top-1 right source",
                      color: "text-purple-400",
                    },
                    {
                      label: "Avg Keyword Recall",
                      value: `${Math.round(evalSummary.avgKeywordRecall * 100)}%`,
                      sub: "Answer coverage",
                      color: "text-amber-400",
                    },
                    {
                      label: "Citation Rate",
                      value: `${Math.round(evalSummary.citationRate * 100)}%`,
                      sub: "Inline [n] present",
                      color: "text-cyan-400",
                    },
                    {
                      label: "No-Answer Acc.",
                      value: `${Math.round(evalSummary.noAnswerAccuracy * 100)}%`,
                      sub: `Avg ${evalSummary.avgLatencyMs} ms`,
                      color: "text-pink-400",
                    },
                  ].map((m) => (
                    <div
                      key={m.label}
                      className="rounded-xl border border-zinc-800 bg-zinc-900/60 p-4"
                    >
                      <p className="text-[11px] text-zinc-400">{m.label}</p>
                      <p className={`mt-1 text-2xl font-bold ${m.color}`}>{m.value}</p>
                      <p className="mt-0.5 text-[10px] text-zinc-500">{m.sub}</p>
                    </div>
                  ))}
                </div>

                <div className="space-y-3">
                  {evalSummary.results.map((item) => (
                    <div
                      key={item.id}
                      className={`rounded-xl border p-4 ${
                        item.passed
                          ? "border-emerald-500/30 bg-zinc-900/60"
                          : "border-red-500/30 bg-zinc-900/60"
                      }`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          {item.passed ? (
                            <CheckCircle2 className="h-4 w-4 text-emerald-400" />
                          ) : (
                            <XCircle className="h-4 w-4 text-red-400" />
                          )}
                          <span className="rounded bg-zinc-800 px-2 py-0.5 font-mono text-xs font-semibold text-zinc-200">
                            {item.id}
                          </span>
                          <span className="text-sm font-medium text-white">
                            {item.question}
                          </span>
                        </div>
                        <div className="flex items-center gap-2 text-[11px]">
                          {item.expectNoAnswer ? (
                            <span className="rounded bg-amber-500/15 px-2 py-0.5 text-amber-300">
                              No-Answer Test
                            </span>
                          ) : (
                            <>
                              <span className="rounded bg-zinc-800 px-2 py-0.5 text-zinc-300">
                                KW Recall: {Math.round(item.keywordRecall * 100)}%
                              </span>
                              <span className="rounded bg-zinc-800 px-2 py-0.5 text-zinc-300">
                                Top: {item.topSource || "none"} (
                                {item.topRerankScore?.toFixed(2) ?? "0"})
                              </span>
                            </>
                          )}
                          <span className="text-zinc-500">{item.latencyMs} ms</span>
                        </div>
                      </div>

                      <div className="mt-3 grid grid-cols-1 gap-3 md:grid-cols-2">
                        <div className="rounded-lg border border-zinc-800 bg-zinc-950/60 p-3">
                          <p className="mb-1 text-[10px] font-semibold uppercase tracking-wide text-zinc-500">
                            Reference Answer
                          </p>
                          <p className="text-xs leading-relaxed text-zinc-300">
                            {item.referenceAnswer}
                          </p>
                        </div>
                        <div className="rounded-lg border border-zinc-800 bg-zinc-950/60 p-3">
                          <p className="mb-1 text-[10px] font-semibold uppercase tracking-wide text-sky-400">
                            Actual RAG Output
                          </p>
                          <p className="whitespace-pre-wrap text-xs leading-relaxed text-zinc-200">
                            {item.actualAnswer}
                          </p>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              </>
            )}
          </div>
        )}

        {/* ARCHITECTURE & CONFIG TAB */}
        {activeTab === "architecture" && (
          <div className="space-y-6">
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              <div className="rounded-xl border border-zinc-800 bg-zinc-900/50 p-5">
                <h2 className="mb-3 flex items-center gap-2 text-sm font-semibold text-white">
                  <Database className="h-4 w-4 text-sky-400" />
                  Vector Index Configuration
                </h2>
                <dl className="space-y-2 text-xs">
                  <div className="flex justify-between gap-2 border-b border-zinc-800/70 pb-2">
                    <dt className="text-zinc-400">Collection Name</dt>
                    <dd className="font-mono text-sky-300">
                      {health?.index.collection || "predusk_mini_rag"}
                    </dd>
                  </div>
                  <div className="flex justify-between gap-2 border-b border-zinc-800/70 pb-2">
                    <dt className="text-zinc-400">Vector Dimensionality</dt>
                    <dd className="font-mono text-zinc-100">
                      {health?.index.dimensions || 768} dims
                    </dd>
                  </div>
                  <div className="flex justify-between gap-2 border-b border-zinc-800/70 pb-2">
                    <dt className="text-zinc-400">Distance Metric</dt>
                    <dd className="font-mono text-zinc-100">
                      {health?.index.distance || "Cosine"}
                    </dd>
                  </div>
                  <div className="flex justify-between gap-2 border-b border-zinc-800/70 pb-2">
                    <dt className="text-zinc-400">Payload Indexes</dt>
                    <dd className="font-mono text-zinc-100">
                      {(health?.index.payloadIndexes || ["docId", "source"]).join(", ")}
                    </dd>
                  </div>
                  <div className="pt-1">
                    <dt className="mb-1 text-zinc-400">Upsert Strategy</dt>
                    <dd className="rounded bg-zinc-950 p-2 font-mono text-[11px] leading-relaxed text-zinc-300">
                      {health?.index.upsertStrategy ||
                        "Idempotent deterministic UUIDv5 (SHA-256 of docId:position:contentHash), batched upsert (64 points/request, wait=true)."}
                    </dd>
                  </div>
                </dl>
              </div>

              <div className="rounded-xl border border-zinc-800 bg-zinc-900/50 p-5">
                <h2 className="mb-3 flex items-center gap-2 text-sm font-semibold text-white">
                  <Cpu className="h-4 w-4 text-emerald-400" />
                  Active Pipeline Providers
                </h2>
                <div className="space-y-2.5 text-xs">
                  {health &&
                    [
                      { role: "Vector DB", name: health.providers.vectorDb.name, detail: `${health.providers.vectorDb.collection} (${health.providers.vectorDb.dimensions}d)`, tag: health.providers.vectorDb.mode === "cloud" ? "CLOUD" : "LOCAL" },
                      { role: "Embeddings", name: health.providers.embeddings.name, detail: health.providers.embeddings.model, tag: health.providers.embeddings.mode === "api" ? "API" : "FALLBACK" },
                      { role: "Reranker", name: health.providers.reranker.name, detail: health.providers.reranker.model, tag: health.providers.reranker.mode === "api" ? "API" : "FALLBACK" },
                      { role: "LLM", name: health.providers.llm.name, detail: health.providers.llm.model, tag: health.providers.llm.mode === "api" ? "API" : "FALLBACK" },
                    ].map((row) => (
                      <div
                        key={row.role}
                        className="flex items-center justify-between rounded-lg border border-zinc-800 bg-zinc-950/60 p-2.5"
                      >
                        <div>
                          <p className="text-[11px] text-zinc-400">{row.role}</p>
                          <p className="font-medium text-zinc-100">{row.name}</p>
                          <p className="font-mono text-[10px] text-zinc-500">
                            {row.detail}
                          </p>
                        </div>
                        <span
                          className={`rounded px-2 py-0.5 text-[10px] font-semibold ${
                            row.tag === "CLOUD" || row.tag === "API"
                              ? "bg-emerald-500/15 text-emerald-300 ring-1 ring-emerald-500/30"
                              : "bg-amber-500/15 text-amber-300 ring-1 ring-amber-500/30"
                          }`}
                        >
                          {row.tag}
                        </span>
                      </div>
                    ))}
                </div>
              </div>
            </div>

            {/* Env Variables Status */}
            <div className="rounded-xl border border-zinc-800 bg-zinc-900/50 p-5">
              <h2 className="mb-3 text-sm font-semibold text-white">
                Server-Side Environment Variables Status
              </h2>
              <p className="mb-3 text-xs text-zinc-400">
                API keys are never exposed to the browser. Add these to{" "}
                <code className="rounded bg-zinc-800 px-1.5 py-0.5 text-zinc-200">
                  .env.local
                </code>{" "}
                or Vercel Environment Variables to switch from local fallback to cloud providers.
              </p>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                {Object.entries(health?.envConfigured || {}).map(([key, ok]) => (
                  <div
                    key={key}
                    className={`flex items-center justify-between rounded-lg border px-3 py-2 text-[11px] ${
                      ok
                        ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-200"
                        : "border-zinc-800 bg-zinc-950/60 text-zinc-500"
                    }`}
                  >
                    <span className="font-mono">{key}</span>
                    <span className="font-semibold">{ok ? "SET" : "UNSET"}</span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}
      </main>
    </div>
  );
}
