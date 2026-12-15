/**
 * Semantic search for SDMx dataflows over the deployment's catalogue index
 * (models/dataflow-index.json, built by scripts/build-index.ts), when its
 * profile has one. The embeddings themselves are embedding-model.ts.
 */

import { readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { embed } from "../models/embedding-model";
import { profile } from "../profile";

const INDEX_PATH = join(process.cwd(), "models", "dataflow-index.json");

// ── Index types ──

export interface DataflowDimension {
  id: string;
  position: number;
  type: string;
  codelist: string | null;
}

export interface DataflowAttribute {
  id: string;
  assignment_status: string;
}

export interface DataflowStructure {
  id: string;
  key_template: string;
  dimensions: DataflowDimension[];
  attributes: DataflowAttribute[];
  measure: string;
}

export interface DataflowCategory {
  scheme: string;
  id: string;
  name: string;
}

export interface CountryAvailability {
  code: string;
  obsCount: number;
  timeStart: string | null;
  timeEnd: string | null;
}

export interface DimensionAvailability {
  id: string;
  values: string[];
}

export interface AvailabilityInfo {
  obsCount: number;
  timeStart: string | null;
  timeEnd: string | null;
  frequencies: string[];
  dimensions: DimensionAvailability[];
  countries: CountryAvailability[];
}

export interface DataflowIndexEntry {
  id: string;
  name: string;
  description: string;
  richText: string;
  embedding: number[];
  categories: DataflowCategory[];
  structure: DataflowStructure | null;
  availability: AvailabilityInfo | null;
  // Registry key of the provider this entry was fetched from.
  endpoint: string;
}

export interface DataflowIndex {
  modelId: string;
  createdAt: string;
  entries: DataflowIndexEntry[];
}

/**
 * Load the pre-built index from disk.
 */
export function loadIndex(): DataflowIndex | null {
  if (!profile.data.catalogueIndex || !existsSync(INDEX_PATH)) return null;
  try {
    const raw = readFileSync(INDEX_PATH, "utf-8");
    return JSON.parse(raw) as DataflowIndex;
  } catch {
    return null;
  }
}

/**
 * Cosine similarity between two vectors.
 */
function cosineSimilarity(a: number[], b: number[]): number {
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
  }
  const denom = Math.sqrt(normA) * Math.sqrt(normB);
  return denom === 0 ? 0 : dot / denom;
}

export interface SearchResult {
  id: string;
  name: string;
  description: string;
  score: number;
  endpoint: string;
}

/**
 * Semantic search: embed the query via Google API, compare against the pre-built index, return top-k.
 */
export async function semanticSearch(
  query: string,
  topK: number = 10,
): Promise<SearchResult[]> {
  const index = loadIndex();
  if (!index || index.entries.length === 0) {
    return [];
  }

  const queryEmbedding = await embed(query);

  const scored = index.entries.map((entry) => ({
    id: entry.id,
    name: entry.name,
    description: entry.description,
    score: cosineSimilarity(queryEmbedding, entry.embedding),
    endpoint: entry.endpoint,
  }));

  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, topK);
}

/**
 * Look up a single dataflow entry by ID (including its pre-built structure).
 */
export function getDataflowEntry(dataflowId: string): DataflowIndexEntry | null {
  const index = loadIndex();
  if (!index) return null;
  return index.entries.find((e) => e.id === dataflowId) || null;
}
