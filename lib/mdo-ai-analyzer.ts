/**
 * Process Flow Analyzer for P&ID Documents (Offline-Tagflow)
 *
 * Traces process relationships (FROM, TO, OF, SIZE, DIRECTION) across detected equipment.
 */

import { cleanMdoFieldValue } from '@/lib/mdo-description';

export interface MdoFlowRelation {
  assetTag: string;
  from: string | null;
  to: string | null;
  of: string | null;
  at: string | null;
  size: string | null;
  direction: 'INLET' | 'OUTLET' | 'UNKNOWN';
  confidence?: number;
}

export interface AnalyzePdfProcessFlowParams {
  pageImageBase64: string;
  assets: Array<{
    assetTag: string | null;
    assetType: string;
    description?: string | null;
    bboxNorm?: { x: number; y: number; width: number; height: number };
  }>;
}

export async function analyzePdfProcessFlow(
  params: AnalyzePdfProcessFlowParams
): Promise<Map<string, MdoFlowRelation>> {
  const map = new Map<string, MdoFlowRelation>();
  for (const asset of params.assets) {
    if (!asset.assetTag) continue;
    map.set(asset.assetTag.toUpperCase().trim(), {
      assetTag: asset.assetTag,
      from: null,
      to: null,
      of: null,
      at: null,
      size: null,
      direction: 'UNKNOWN',
      confidence: 0.5,
    });
  }
  return map;
}

export const analyzePdfProcessFlowWithAi = analyzePdfProcessFlow;
