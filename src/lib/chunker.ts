import { estimateTokens } from "./cost";
import { deterministicUuid, sha256Short } from "./logger";

export interface RawChunk {
  id: string;
  text: string;
  section: string;
  position: number;
  totalChunks: number;
  charStart: number;
  charEnd: number;
  tokenCount: number;
  contentHash: string;
}

export interface ChunkOptions {
  docId: string;
  chunkSizeTokens?: number;
  chunkOverlapTokens?: number;
}

interface TextSegment {
  text: string;
  section: string;
  charStart: number;
  charEnd: number;
  tokens: number;
}

const HEADING_REGEX = /^(?:#{1,6}\s+(.+)|([A-Z][A-Za-z0-9 &/()-]{2,60}):\s*)$/;

/**
 * Structure-aware token chunker:
 * - Default: 900 tokens (within 800-1,200 target)
 * - Default overlap: 120 tokens (~13.3%, within 10-15% target)
 * - Splits on paragraph & sentence boundaries while tracking Markdown/colon section headings.
 * - Falls back to word-level sliding window for single giant paragraphs.
 */
export function chunkText(content: string, options: ChunkOptions): RawChunk[] {
  const normalized = content.replace(/\r\n/g, "\n").trim();
  if (!normalized) return [];

  const chunkSizeTokens = Math.min(
    2000,
    Math.max(150, options.chunkSizeTokens ?? Number(process.env.DEFAULT_CHUNK_SIZE_TOKENS || 900))
  );
  const requestedOverlap =
    options.chunkOverlapTokens ?? Number(process.env.DEFAULT_CHUNK_OVERLAP_TOKENS || 120);
  const chunkOverlapTokens = Math.min(
    Math.floor(chunkSizeTokens * 0.35),
    Math.max(0, requestedOverlap)
  );

  // Split into paragraphs while tracking active heading/section and character offsets.
  const segments: TextSegment[] = [];
  let activeSection = "General";
  let cursor = 0;

  const blocks = normalized.split(/\n{2,}/);
  for (const block of blocks) {
    const idx = normalized.indexOf(block, cursor);
    const charStart = idx >= 0 ? idx : cursor;
    const charEnd = charStart + block.length;
    cursor = charEnd;

    const trimmedBlock = block.trim();
    if (!trimmedBlock) continue;

    // Detect if the block starts with a heading.
    const firstLine = trimmedBlock.split("\n")[0].trim();
    const headingMatch = firstLine.match(HEADING_REGEX);
    if (headingMatch) {
      activeSection = (headingMatch[1] || headingMatch[2] || "General").trim();
    }

    const tokens = estimateTokens(trimmedBlock);
    if (tokens <= chunkSizeTokens) {
      segments.push({
        text: trimmedBlock,
        section: activeSection,
        charStart,
        charEnd,
        tokens,
      });
    } else {
      // Sub-split oversized paragraphs by sentence, then by words if still too large.
      const subSegments = splitOversizedBlock(trimmedBlock, charStart, chunkSizeTokens, activeSection);
      segments.push(...subSegments);
    }
  }

  // Greedily pack segments into chunks up to chunkSizeTokens with token overlap.
  const built: Array<{
    text: string;
    section: string;
    charStart: number;
    charEnd: number;
    tokenCount: number;
  }> = [];

  let current: TextSegment[] = [];
  let currentTokens = 0;

  const flushCurrent = () => {
    if (current.length === 0) return;
    const text = current.map((s) => s.text).join("\n\n").trim();
    if (!text) return;
    const firstSection = current.find((s) => s.section !== "General")?.section ?? current[0].section;
    built.push({
      text,
      section: firstSection,
      charStart: current[0].charStart,
      charEnd: current[current.length - 1].charEnd,
      tokenCount: estimateTokens(text),
    });
  };

  for (const seg of segments) {
    if (currentTokens + seg.tokens > chunkSizeTokens && current.length > 0) {
      flushCurrent();

      // Retain trailing segments totaling <= chunkOverlapTokens for context continuity.
      if (chunkOverlapTokens > 0) {
        const overlapSegments: TextSegment[] = [];
        let overlapTokens = 0;
        for (let i = current.length - 1; i >= 0; i--) {
          const candidate = current[i];
          if (overlapTokens + candidate.tokens > chunkOverlapTokens && overlapSegments.length > 0) {
            break;
          }
          overlapSegments.unshift(candidate);
          overlapTokens += candidate.tokens;
          if (overlapTokens >= chunkOverlapTokens) break;
        }
        current = overlapSegments;
        currentTokens = overlapTokens;
      } else {
        current = [];
        currentTokens = 0;
      }
    }

    current.push(seg);
    currentTokens += seg.tokens;
  }

  flushCurrent();

  const totalChunks = built.length;
  return built.map((item, position) => {
    const contentHash = sha256Short(item.text);
    return {
      id: deterministicUuid(`${options.docId}:${position}:${contentHash}`),
      text: item.text,
      section: item.section,
      position,
      totalChunks,
      charStart: item.charStart,
      charEnd: item.charEnd,
      tokenCount: item.tokenCount,
      contentHash,
    };
  });
}

function splitOversizedBlock(
  block: string,
  baseStart: number,
  maxTokens: number,
  section: string
): TextSegment[] {
  const sentences = block.match(/[^.!?]+[.!?]+(?:\s+|$)|[^.!?]+$/g) ?? [block];
  const segments: TextSegment[] = [];
  let offset = 0;

  for (const sentence of sentences) {
    const clean = sentence.trim();
    const charStart = baseStart + offset;
    offset += sentence.length;
    if (!clean) continue;

    const tokens = estimateTokens(clean);
    if (tokens <= maxTokens) {
      segments.push({
        text: clean,
        section,
        charStart,
        charEnd: charStart + sentence.length,
        tokens,
      });
    } else {
      // Hard word-window split for massive single sentences.
      const words = clean.split(/\s+/);
      const wordsPerWindow = Math.max(40, Math.floor(maxTokens * 0.72));
      for (let i = 0; i < words.length; i += wordsPerWindow) {
        const piece = words.slice(i, i + wordsPerWindow).join(" ");
        segments.push({
          text: piece,
          section,
          charStart,
          charEnd: charStart + piece.length,
          tokens: estimateTokens(piece),
        });
      }
    }
  }

  return segments;
}
