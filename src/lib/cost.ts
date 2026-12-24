/**
 * Approximate token counting aligned with BPE tokenizers (cl100k/gemini):
 * ~4 characters per token for English prose, adjusted for punctuation and whitespace.
 */
export function estimateTokens(text: string): number {
  const trimmed = text.trim();
  if (!trimmed) return 0;
  // Blend word-based and char-based estimates for better accuracy on technical text.
  const words = trimmed.split(/\s+/).length;
  const charEstimate = trimmed.length / 4;
  return Math.max(1, Math.round(words * 0.55 + charEstimate * 0.45));
}

export interface CostRate {
  inputPer1M: number;
  outputPer1M: number;
}

const MODEL_RATES: Record<string, CostRate> = {
  "openai/gpt-oss-120b": { inputPer1M: 0.15, outputPer1M: 0.6 },
  "openai/gpt-oss-20b": { inputPer1M: 0.08, outputPer1M: 0.3 },
  "qwen/qwen3.8-27b": { inputPer1M: 0.15, outputPer1M: 0.6 },
  "llama-3.3-70b-versatile": { inputPer1M: 0.59, outputPer1M: 0.79 },
  "gemini-2.0-flash": { inputPer1M: 0.1, outputPer1M: 0.4 },
  "gemini-2.5-flash": { inputPer1M: 0.15, outputPer1M: 0.6 },
  "gpt-4o-mini": { inputPer1M: 0.15, outputPer1M: 0.6 },
  "extractive-fallback": { inputPer1M: 0, outputPer1M: 0 },
};

export function estimateCostUsd(
  model: string,
  promptTokens: number,
  completionTokens: number
): number {
  const rate = MODEL_RATES[model] ?? { inputPer1M: 0.15, outputPer1M: 0.6 };
  const cost =
    (promptTokens / 1_000_000) * rate.inputPer1M +
    (completionTokens / 1_000_000) * rate.outputPer1M;
  return Number(cost.toFixed(6));
}
