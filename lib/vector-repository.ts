/**
 * Vector Repository (Offline-Tagflow Stub)
 */

export interface SymbolEmbeddingRecord {
  id: string;
  project_id: string | null;
  asset_type: string;
  asset_name: string;
  tag_prefix: string | null;
  canonical_features: string;
  crop_hash: string | null;
  confirmed_count: number;
  created_at: string;
  updated_at: string;
}

export interface SimilarityMatch extends SymbolEmbeddingRecord {
  similarity: number;
}

export async function storeEmbedding(opts: {
  projectId: string | null;
  assetType: string;
  assetName: string;
  tagPrefix: string | null;
  canonical: string;
  embedding?: number[];
  cropHash: string | null;
}): Promise<SymbolEmbeddingRecord | null> {
  return null;
}

export async function searchSimilar(opts: {
  embedding: number[];
  projectId: string | null;
  limit?: number;
}): Promise<SimilarityMatch[]> {
  return [];
}

export async function getProjectEmbeddings(_projectId: string | null): Promise<SymbolEmbeddingRecord[]> {
  return [];
}

export async function searchSimilarSymbols(
  _embedding: number[],
  _projectId: string | null,
  _limit = 5,
  _minSimilarity = 0.70
): Promise<SimilarityMatch[]> {
  return [];
}

export async function findMatchingStandardSymbol(
  _tagPrefix: string,
  _cropHash?: string | null
): Promise<SimilarityMatch | null> {
  return null;
}
