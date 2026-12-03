/**
 * Embedding Service (Offline-Tagflow Stub)
 */

export function formatEmbeddingForPg(embedding: number[]): string {
  return `[${embedding.join(',')}]`;
}

export async function generateSymbolEmbedding(_text: string): Promise<number[]> {
  return [];
}

export async function embedCanonical(_text: string): Promise<{ embedding: number[] } | null> {
  return { embedding: [] };
}
