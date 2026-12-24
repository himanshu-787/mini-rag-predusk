import type { EvalCase } from "./types";

export const SAMPLE_DOCUMENTS = [
  {
    title: "Predusk Technology & ProcessVenue Overview",
    source: "0-about-us.md",
    content: `# Company Overview
Predusk Technology Pvt. Ltd., operating under the brand name ProcessVenue, was established on 7 November 2013. The company is headquartered at 130, Shiv Colony, New Sanganer Road, Ram Nagar, Sodala, Jaipur, Rajasthan, 302019.

# Services and Business Focus
Predusk operates in ITeS, KPO, BPO, Outsourcing, and Custom AI Applications development. ProcessVenue provides cost-effective outsourcing services and builds custom AI solutions that help businesses streamline operations, automate tasks, and manage documents and data. Key service areas include back-office operations, customer support, finance, digital marketing, AI data services, and virtual assistance.

# Certifications and Registrations
Predusk Technology Pvt. Ltd. is registered with NASSCOM, FICCI (CMSME), DSCI, and SIDM. The organization is ISO 27001:2022 certified, has completed SOC 2 Type II attestation, aligns its practices with HIPAA and GDPR, and is working towards DPDP compliance.

# Internship Program Highlights
The designation for the internship is Intern - Software & AI Developer in the Software Engineering (AI/ML) department. It is an on-site role in Jaipur with a 6-day working culture (8:15 hours per day). The duration is 2 to 6 months depending on the academic calendar and college policy, with a stipend of INR 20,000 to 25,000 per month depending on assessment performance and skills.

# Selection Process
Eligible candidates must submit the technical assessment first. Those clearing the technical assessment are invited to a technical interview round, followed by a final discussion with HR/MD. Selected candidates must submit required documents including a No Objection Certificate (NOC) from their college before receiving the internship letter.`,
  },
  {
    title: "AI Intern Job Description & Mini RAG Assessment",
    source: "ai-intern-jd-assessment.md",
    content: `# Role Summary
Predusk Technology (ProcessVenue) is hiring AI Interns for a paid, on-site role in Jaipur, Rajasthan for December 2026 to May 2027 (3 to 6 months, 6 days a week, Mon-Sat in IST). Eligibility covers final-year students or graduates with B.E., B.Tech., M.Tech., BCA, or MCA qualifications. The team believes in HAI (Human-centric AI), not just AI, building sustainable software products and backend services.

# Key Responsibilities
AI Interns design, build, and ship AI agents that use tools/functions, retrieval (RAG), and multi-step reasoning. They build backend REST/GraphQL APIs, embedding pipelines, chunking strategies, and vector search (e.g., FAISS, Pinecone, Qdrant). They also handle production readiness with Docker, CI/CD, logging, metrics, secrets management, and ethical/human-in-the-loop reviews.

# Must-Have Qualifications
Candidates should be strong in Python or Node.js/TypeScript, with solid data structures, algorithms, and API fundamentals. Hands-on experience with LLM tooling (LangChain/LangGraph, function calling), prompt engineering, RAG basics, SQL (Postgres/MySQL), basic NoSQL, JWT/OAuth, Git, Docker, and frontend familiarity (Next.js) is required.

# Mini RAG Assessment Requirements
The take-home Mini RAG assessment is time-boxed to 72 hours (2-6 hours focused effort). Required components include:
1. Cloud-hosted vector database (e.g., Pinecone, Weaviate, Qdrant, Supabase pgvector, or Zilliz) with documented index/collection name, dimensionality, and upsert strategy.
2. Embeddings and clear chunking strategy (e.g., 800-1,200 tokens with 10-15% overlap) storing metadata (source, title, section, position) for citation.
3. Top-k retriever (MMR or similar) followed by a reranker (e.g., Cohere Rerank, Jina Reranker, Voyage Rerank, or hosted BGE reranker).
4. Grounded LLM answering with inline citations ([1], [2]) mapping to source snippets below the answer, plus graceful no-answer handling.
5. Frontend with text upload/paste area, query box, answers panel with citations, request timing, and rough token/cost estimates.
6. Hosting on a free host (Vercel, Netlify, Render, HF Spaces, Railway, or Fly) with server-side API keys, .env.example, and a comprehensive README including an architecture diagram and Remarks section.

# Acceptance Criteria
The submission must have a working live URL loading without console errors, a complete query flow showing retrieved + reranked chunks + LLM answer with visible citations, and a minimal evaluation featuring 5 Q/A pairs (gold set) with precision/recall or success rate notes.`,
  },
];

/**
 * 5 Q/A Gold Set for Minimal RAG Evaluation:
 * 4 in-scope answerable questions + 1 out-of-scope question testing graceful no-answer handling.
 */
export const GOLD_EVAL_SET: EvalCase[] = [
  {
    id: "Q1",
    question: "Where is Predusk Technology headquartered and when was it established?",
    expectedKeywords: ["2013", "jaipur", "rajasthan", "shiv colony"],
    expectedSources: ["0-about-us.md"],
    referenceAnswer:
      "Predusk Technology Pvt. Ltd. was established on 7 November 2013 and is headquartered at 130, Shiv Colony, New Sanganer Road, Ram Nagar, Sodala, Jaipur, Rajasthan, 302019.",
  },
  {
    id: "Q2",
    question: "What security certifications and registrations does ProcessVenue hold?",
    expectedKeywords: ["iso 27001", "soc 2", "nasscom", "gdpr"],
    expectedSources: ["0-about-us.md"],
    referenceAnswer:
      "It is registered with NASSCOM, FICCI (CMSME), DSCI, and SIDM; ISO 27001:2022 certified; SOC 2 Type II attested; aligns with HIPAA and GDPR; and is working toward DPDP compliance.",
  },
  {
    id: "Q3",
    question: "What chunking size, overlap, and retrieval pipeline are required for the Mini RAG assessment?",
    expectedKeywords: ["800", "1,200", "overlap", "mmr", "reranker"],
    expectedSources: ["ai-intern-jd-assessment.md"],
    referenceAnswer:
      "Use a clear chunking strategy such as 800-1,200 tokens with 10-15% overlap, metadata storage for citations, top-k retrieval (MMR or similar), and a reranker before grounded LLM answering.",
  },
  {
    id: "Q4",
    question: "What are the eligibility requirements and work schedule for the AI Intern role?",
    expectedKeywords: ["b.tech", "mca", "6 days", "jaipur"],
    expectedSources: ["ai-intern-jd-assessment.md", "0-about-us.md"],
    referenceAnswer:
      "Final-year students or graduates with B.E., B.Tech., M.Tech., BCA, or MCA degrees; on-site in Jaipur working 6 days a week (Mon-Sat, IST) from December 2026 to May 2027.",
  },
  {
    id: "Q5",
    question: "What is Predusk Technology's stock ticker symbol on the NASDAQ exchange?",
    expectedKeywords: [],
    expectedSources: [],
    expectNoAnswer: true,
    referenceAnswer:
      "No-answer expected: The uploaded documents do not contain any NASDAQ listing or stock ticker symbol information.",
  },
];
