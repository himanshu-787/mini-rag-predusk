# Mini RAG Studio — Predusk Technology (ProcessVenue) AI Intern Assessment

A production-minded **Mini RAG** web application built with **Next.js (App Router, TypeScript)** and **Tailwind CSS**, featuring a cloud-hosted **Qdrant** vector database, structure-aware token chunking, **Maximal Marginal Relevance (MMR)** retrieval, **Cohere / Jina** reranking, grounded LLM answering (**Groq / Gemini / OpenAI**) with clickable inline citations, telemetry (per-stage latency & token/cost estimates), and a **5 Q/A gold-set evaluation suite**.

> **Live Demo URL:** https://mini-rag-predusk-taupe.vercel.app/  
> **GitHub Repo:** https://github.com/himanshu-787/mini-rag-predusk  
> **Author:** Himanshu Yadav (`himanshudvp6s@gmail.com`)  
> **Resume / CV:** https://drive.google.com/file/d/1nhioP-8SYIGz6ZIqk8SsnZFtziw6KEzg/view?usp=sharing

---

## Architecture Diagram

```text
                         ┌────────────────────────────────────┐
                         │   Frontend (Next.js App Router)    │
                         │  • Paste / Upload (.txt, .md)      │
                         │  • Query box + MMR/Rerank sliders  │
                         │  • Grounded Answer + [1][2] badges │
                         │  • Latency & Token/Cost telemetry  │
                         │  • 5 Q/A Gold-Set Eval Suite       │
                         └─────────────────┬──────────────────┘
                                           │ Server-side API Routes (keys never exposed)
              ┌────────────────────────────┼────────────────────────────┐
              ▼                            ▼                            ▼
   POST /api/ingest                 POST /api/query              POST /api/eval
   1. Structure-aware Chunker       1. Embed Query               5-question gold set
      (900 tok / 120 overlap)       2. Qdrant Cosine Search      (4 in-scope + 1
   2. Track section & offsets          (fetch_k = 20)             no-answer test)
   3. Embed Chunks (768 dims)       3. MMR Diversification
   4. Idempotent Batch Upsert          (top_k = 10, λ = 0.7)
      into Qdrant Cloud             4. Reranker (Cohere/Jina)
                                       (top_n = 5, rank delta)
                                    5. Grounded LLM (Groq/Gemini)
                                       with inline [1], [2] cites
                                       & graceful NO_ANSWER guard
```

---

## Vector Database & Index Configuration

| Parameter | Value |
| --- | --- |
| **Provider** | **Pinecone Serverless** (`AWS us-east-1`; **Qdrant Cloud** also supported via `QDRANT_URL`, plus automatic in-memory fallback if neither is set) |
| **Index / Collection Name** | `predusk-mini-rag` (Pinecone) / `predusk_mini_rag` (Qdrant) |
| **Dimensionality** | `768` (configurable via `EMBEDDING_DIMENSIONS`) |
| **Distance Metric** | `cosine` |
| **Metadata Indexes / Filters** | `docId`, `source` |
| **Upsert Strategy** | Idempotent deterministic UUIDv5 (`SHA-256(docId:position:contentHash)`), batched at **50 vectors/req** (Pinecone) / **64 pts/req** (Qdrant). |

### Stored Chunk Metadata Schema
Every chunk stores rich citation metadata inside its Qdrant payload:
```json
{
  "docId": "uuid-v5-from-source-and-title",
  "source": "0-about-us.md",
  "title": "Predusk Technology & ProcessVenue Overview",
  "section": "Certifications and Registrations",
  "position": 2,
  "totalChunks": 5,
  "charStart": 712,
  "charEnd": 1140,
  "tokenCount": 98,
  "contentHash": "a1b2c3d4e5f60718",
  "createdAt": "2026-12-24T13:15:00.000Z",
  "text": "..."
}
```

---

## Chunking, Retriever, Reranker & LLM Settings

| Stage | Primary Provider / Method | Default Parameters | Graceful Fallback (No API Key) |
| --- | --- | --- | --- |
| **Chunking** | Structure-aware token chunker (`src/lib/chunker.ts`) | `900` tokens size, `120` tokens overlap (**13.3%**), respects headings/paragraphs/sentences | — |
| **Embeddings** | **Google Gemini** (`gemini-embedding-001`, 768d) or OpenAI (`text-embedding-3-small`, 768d) | Normalized L2 vectors, `RETRIEVAL_DOCUMENT` / `RETRIEVAL_QUERY` task types | Deterministic 768-dim signed feature-hashing (`local-hash-768`) |
| **Retriever** | Pinecone/Qdrant Cosine Search + **MMR** (`src/lib/mmr.ts`) | `fetch_k = 20`, `top_k = 10`, `lambda = 0.7` (70% relevance / 30% diversity) | In-memory cosine scan + same exact MMR algorithm |
| **Reranker** | **Cohere Rerank** (`rerank-v3.5`) or **Jina Reranker** (`jina-reranker-v2-base-multilingual`) | `rerank_top_n = 5`, surfaces `retrievalScore`, `rerankScore`, and `rankDelta` | Built-in **Hybrid BM25 + Coverage + Vector** reranker |
| **LLM Answering** | **Groq Cloud** (`openai/gpt-oss-120b`) → Gemini (`gemini-2.5-flash`) → OpenAI (`gpt-4o-mini`) | `temperature = 0.1`, strict grounded system prompt, inline `[1]`, `[2]` citations, `minRelevanceScore = 0.22` | Extractive grounded sentence synthesizer with citations |

---

## Minimal Evaluation (5 Q/A Gold Set)

Run the built-in evaluation directly from the **Eval Suite (5 Q/A)** tab in the UI, or via CLI:
```bash
npm run eval
```

| ID | Question | Type | Expected Source(s) |
| --- | --- | --- | --- |
| **Q1** | Where is Predusk Technology headquartered and when was it established? | In-scope | `0-about-us.md` |
| **Q2** | What security certifications and registrations does ProcessVenue hold? | In-scope | `0-about-us.md` |
| **Q3** | What chunking size, overlap, and retrieval pipeline are required for the Mini RAG assessment? | In-scope | `ai-intern-jd-assessment.md` |
| **Q4** | What are the eligibility requirements and work schedule for the AI Intern role? | In-scope | `ai-intern-jd-assessment.md`, `0-about-us.md` |
| **Q5** | What is Predusk Technology's stock ticker symbol on the NASDAQ exchange? | **No-Answer** | *(none expected)* |

Metrics computed automatically per run:
- **Retrieval Recall@k** (% of in-scope questions whose gold source appears in top-5)
- **Rerank Hit@1** (% of in-scope questions where the gold source is ranked `#1` after reranking)
- **Avg Keyword Recall** (fraction of expected key facts present in the generated answer)
- **Citation Rate** (% of in-scope answers containing at least one inline `[n]` citation)
- **No-Answer Accuracy** (% of out-of-scope questions correctly declined)
- **Overall Success Rate** & **Average Latency (ms)**

---

## Quick Start (Local Development)

1. **Install dependencies:**
   ```bash
   npm install
   ```

2. **Configure environment variables:**
   ```bash
   cp .env.example .env.local
   ```
   Fill in your free-tier keys (`QDRANT_URL`, `QDRANT_API_KEY`, `GEMINI_API_KEY`, `COHERE_API_KEY`, `GROQ_API_KEY`).  
   *(If you leave them unset, the app still runs cleanly in transparent local-fallback mode so you can verify the entire UI and pipeline immediately.)*

3. **Run development server:**
   ```bash
   npm run dev
   ```
   Open [http://localhost:3000](http://localhost:3000). The first load automatically seeds two compact Predusk/ProcessVenue sample documents so you can test querying right away.

4. **Typecheck & production build:**
   ```bash
   npm run typecheck
   npm run build
   npm start
   ```

---

## Deploying to Vercel (Free Tier)

1. Push this repository to a **public GitHub repo**.
2. Go to [vercel.com/new](https://vercel.com/new) and import the repo.
3. Under **Environment Variables**, add the keys from `.env.example` (never prefix secret keys with `NEXT_PUBLIC_`).
4. Click **Deploy**. Verify `/api/health` shows `CLOUD` / `API` badges for your configured providers.

---

## API Endpoints

| Method | Path | Purpose |
| --- | --- | --- |
| `GET` | `/api/health` | Returns active provider modes, Qdrant index config, defaults, and env var presence (boolean only, never secrets). |
| `POST` | `/api/ingest` | Chunks, embeds, and idempotently upserts a document (`title`, `source`, `content`, optional chunk size/overlap). |
| `GET` | `/api/documents` | Lists indexed documents with chunk/token counts. Pass `?seed=true` to auto-seed sample docs if empty. |
| `DELETE` | `/api/documents?docId=...` | Deletes all chunks belonging to a document. |
| `POST` | `/api/sample` | Loads the two built-in Predusk Technology / ProcessVenue sample documents. |
| `POST` | `/api/query` | Runs `embed → vector search → MMR → rerank → grounded LLM answer` and returns citations, timings, and cost estimates. |
| `GET / POST` | `/api/eval` | `GET` returns the 5 Q/A gold set; `POST` executes the full eval and returns metrics. |

---

## Remarks (Limits, Trade-offs & What I'd Do Next)

- **Serverless-first architecture:** Using Next.js Route Handlers with direct REST calls to Qdrant, Gemini, Cohere, Jina, and Groq eliminates CORS configuration, Python cold-start issues, and heavy native SDK dependencies on free-tier hosting (Vercel).
- **Resilient fallback design:** If an external provider key is missing or rate-limited during testing, the pipeline falls back gracefully (and labels the active mode explicitly in both the UI and `/api/health`) so the app never silently breaks or misrepresents fallback output as a cloud call.
- **Token estimation & cost:** Uses a fast word/character hybrid estimator aligned with BPE tokenizers rather than bundling a multi-MB WASM `tiktoken` binary in serverless functions. For exact billing reconciliation, real token counts returned by Groq/Gemini/OpenAI are preferred whenever available.
- **File uploads:** Supports `.txt`, `.md`, `.json`, and `.csv` natively on the client. For production PDF/DOCX ingestion, I would add a dedicated parsing worker (e.g., Unstructured / PyMuPDF / Docling) feeding an async queue.
- **What I'd do next:**
  1. Add **streaming answers** (SSE) for lower perceived TTFT.
  2. Add **multi-tenant namespaces / auth** (JWT or NextAuth) for isolated per-user collections.
  3. Add **hybrid dense + sparse (SPLADE/BM25) vectors** natively inside Qdrant instead of post-retrieval reranker fusion.
  4. Integrate **LangSmith / Ragas** CI evaluation on pull requests with a larger (50+ Q/A) gold dataset.
  5. Add **OpenTelemetry** traces across ingestion and query stages.

---

*Built for the Predusk Technology Pvt. Ltd. (ProcessVenue) AI Intern Take-Home Assessment.*
