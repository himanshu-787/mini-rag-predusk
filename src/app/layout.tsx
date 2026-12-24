import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Mini RAG — Predusk Technology (ProcessVenue) AI Assessment",
  description:
    "Cloud-hosted Vector DB (Qdrant) + Token-aware Chunking + MMR Retriever + Reranker + Grounded LLM Answering with Inline Citations & Gold-Set Evaluation.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className="dark">
      <body className="min-h-screen bg-zinc-950 text-zinc-100">{children}</body>
    </html>
  );
}
