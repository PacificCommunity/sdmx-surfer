/**
 * Text embeddings with Google's gemini-embedding-001 (via @ai-sdk/google), for
 * the dataflow index: built by scripts/build-index.ts, searched by
 * embeddings.ts. Needs only GOOGLE_AI_API_KEY, not the app's profile, so a
 * script can embed outside Next.
 */

import { readEnv } from "../deployment/env";
import { embed as aiEmbed, embedMany as aiEmbedMany } from "ai";
import { createGoogle } from "@ai-sdk/google";

function getEmbeddingModel() {
  const apiKey = readEnv("GOOGLE_AI_API_KEY");
  if (!apiKey) {
    throw new Error("GOOGLE_AI_API_KEY is required for semantic search");
  }
  const google = createGoogle({ apiKey });
  return google.embeddingModel("gemini-embedding-001");
}

/**
 * Embed a single text string, returning a vector.
 */
export async function embed(text: string): Promise<number[]> {
  const model = getEmbeddingModel();
  const { embedding } = await aiEmbed({ model, value: text });
  return embedding;
}

/**
 * Embed multiple texts in batch (chunks of 100 due to Google API limit).
 */
export async function embedBatch(texts: string[]): Promise<number[][]> {
  const model = getEmbeddingModel();
  const BATCH_SIZE = 100;
  const results: number[][] = [];

  for (let i = 0; i < texts.length; i += BATCH_SIZE) {
    const chunk = texts.slice(i, i + BATCH_SIZE);
    const { embeddings } = await aiEmbedMany({ model, values: chunk });
    results.push(...embeddings);
  }

  return results;
}
