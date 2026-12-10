import Anthropic from "@anthropic-ai/sdk";
import { buildUserContent, type ImageInput } from "./llm-content";

// ── Claude transport for the scanner service ─────────────────────────
//
// One call, one place. Every AI call site in scanner-service/src/ai.ts goes
// through generateContent() below. This file is deliberately separate from
// lib/llm.ts (the Next.js side): the scanner is the always-on Railway
// process, the drafting runs on Vercel, and neither imports the other.
//
// Sonnet 5.5 notes that bind this file:
//   - The model reasons adaptively by default, so response.content can hold
//     reasoning blocks ahead of the answer. Text is read by filtering for text
//     blocks, never by indexing the first block.
//   - Sampling parameters, reasoning-budget parameters and assistant prefill
//     are rejected with a 400. None of them is sent.
//   - There is no response-mime-type switch. JSON comes from the prompt;
//     the `json` option only tidies the returned text before JSON.parse.

export const LLM_MODEL = "claude-sonnet-5-5";
export const LLM_EFFORT = "medium" as const;
export const LLM_MAX_TOKENS = 16000;

const FALLBACK_BETA = "server-side-fallback-2026-07-01";

export class LlmRefusalError extends Error {
  constructor(message = `${LLM_MODEL} refused the request`) {
    super(message);
    this.name = "LlmRefusalError";
  }
}

export interface GenerateContentOptions {
  prompt: string;
  // `json` exists for parity with lib/llm.ts, which does not use it today.
  json?: boolean;
  /** Sent before the prompt, in order. More than one image gets "Image N:" labels. */
  images?: ImageInput[];
  maxTokens?: number;
}

let client: Anthropic | null = null;

/** True when ANTHROPIC_API_KEY is set. Never cached, never exposes the value. */
export function hasLlmKey(): boolean {
  return Boolean(process.env.ANTHROPIC_API_KEY);
}

function getClient(): Anthropic {
  if (!hasLlmKey()) {
    throw new Error("ANTHROPIC_API_KEY is not set");
  }
  // The SDK reads ANTHROPIC_API_KEY from the environment itself.
  if (!client) client = new Anthropic();
  return client;
}

function stripFence(text: string): string {
  const fenced = text.match(/^```[a-zA-Z0-9]*\s*\n([\s\S]*?)\n?```$/);
  return fenced ? fenced[1].trim() : text;
}

function extractJson(text: string): string {
  const unfenced = stripFence(text);
  const objStart = unfenced.indexOf("{");
  const arrStart = unfenced.indexOf("[");
  const candidates = [objStart, arrStart].filter((i) => i !== -1);
  if (candidates.length === 0) return text;
  const start = Math.min(...candidates);
  const close = unfenced[start] === "{" ? "}" : "]";
  const end = unfenced.lastIndexOf(close);
  if (end <= start) return text;
  return unfenced.slice(start, end + 1);
}

export async function generateContent(
  options: GenerateContentOptions
): Promise<string> {
  const anthropic = getClient();

  const content: Anthropic.Beta.BetaContentBlockParam[] = buildUserContent(options.prompt, options.images ?? []);

  const response = await anthropic.beta.messages.create({
    model: LLM_MODEL,
    max_tokens: options.maxTokens ?? LLM_MAX_TOKENS,
    betas: [FALLBACK_BETA],
    fallbacks: "default",
    output_config: { effort: LLM_EFFORT },
    messages: [{ role: "user", content }],
  });

  if (response.stop_reason === "refusal") {
    console.error(`[llm] ${LLM_MODEL} refused the request (stop_reason=refusal)`);
    throw new LlmRefusalError();
  }

  const text = response.content
    .filter((block) => block.type === "text")
    .map((block) => block.text)
    .join("\n")
    .trim();

  return options.json ? extractJson(text) : text;
}
