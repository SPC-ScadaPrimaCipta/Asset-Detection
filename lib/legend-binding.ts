/**
 * Deterministic Legend Binding & Naming Engine (Offline-Tagflow)
 *
 * Single source of truth connecting P&ID detections and MDO records directly
 * to the project's active `legend_symbols` (symbol_name, tag_pattern, aliases),
 * eliminating hardcoded equipment dictionaries when a legend rule exists.
 */
import db from '@/lib/db';

export interface LegendSymbolRecord {
  id: string;
  legend_id: string;
  asset_type: string;
  symbol_name: string | null;
  tag_pattern: string | null;
  description: string | null;
  aliases: string[] | null;
  computed_features: Record<string, unknown> | null;
  reference_image_url?: string | null;
}

const NON_PHYSICAL_NOTATION_RE =
  /^(?:SKID OUTLINE|FUTURE FACILITY|INDICATION FOR FIRE PROOFING|INSULATION OF VESSEL|OBJECT OR MINOR FLOWLINE|ELECTRICAL SIGNAL|HYDRAULIC SIGNAL|PNEUMATIC LINES|CAPILLARY TUBING|ELECTROMAGNETIC\/SONIC|RADIO LINK|SOFTWARE OR DATA LINK|HIGH SELECT|LOW SELECT|HIGH\/LOW|AVAILABLE AT|AVAILABLE IN|OUTSIDE DCS|DCS-CONTROL|PLC CONTROL|ESS PROGRAM|FGS PROGRAM|PRIMARY FUNCTION|FUNCTIONS CONNECTED|FOR ESD AND FGS|STATUS LAMP|DUAL FUNCTION INDICATOR|INTERLOCK \(PCS\)|INSTRUMENT - MOUNTED REAR)/i;

/**
 * Filter out pure drafting lines, DCS/PLC logic boxes, and annotation boilerplate
 * from prompt context while keeping all symbols available for deterministic post-binding.
 */
export function isPhysicalPromptLegendSymbol(s: LegendSymbolRecord): boolean {
  const label = (s.symbol_name || s.asset_type || '').trim();
  if (!label) return false;
  return !NON_PHYSICAL_NOTATION_RE.test(label);
}

export interface LegendBindingResult {
  symbol: LegendSymbolRecord;
  matchMethod: 'id' | 'exact_name' | 'alias' | 'tag_pattern' | 'token_overlap';
  tagPatternPrefix: string | null;
}

const GENERIC_PLACEHOLDER_PREFIXES = new Set([
  'OTH', 'OTHER', 'UNK', 'PC', 'INST', 'VLV', 'EQ', 'EQUIP', 'MISC',
  'IN', 'MM', 'CM', 'DN', 'PN', 'PSI', 'BAR', 'TYP', 'REF', 'TBD',
]);

const GENERIC_ASSET_TYPES = new Set([
  'other', 'unknown', 'valve', 'instrument', 'vessel', 'equipment', 'piping component',
]);

export function normalizeAssetTag(rawTag: unknown): string | null {
  if (rawTag === null || rawTag === undefined) return null;
  const s = String(rawTag).replace(/\s+/g, ' ').trim();
  if (
    !s ||
    /^(?:-|n\/a|na|null|undefined|nan|none|untagged|tbd|typ|typical|spare|existing|future|open|close|closed|nc|no|lo|lc|cso|csc)$/i.test(s) ||
    /^\d+(?:[.,/]\d+)?\s*(?:"|''|in|mm|cm|dn|pn)?$/i.test(s)
  ) {
    return null;
  }
  return s;
}

/**
 * Strip numbered multi-state legend footnotes ("1) OPEN POSITION 2) CLOSED POSITION"),
 * placeholder notes ("(XXX = ...)"), and redundant parenthetical echoes ("BALL VALVE (BALL VALVE)").
 */
export function stripLegendFootnoteSuffix(text: string | null | undefined): string {
  let s = (text ?? '').trim();
  if (!s) return '';
  s = s.replace(/\s+1\)\s*[\s\S]*$/i, '').trim();
  s = s.replace(/\(\s*X{2,}\s*=[^)]*\)/gi, '').trim();
  s = s.replace(/\s*\(([^)]+)\)/g, (full, inner: string, offset: number, whole: string) => {
    const before = whole.slice(0, offset).toUpperCase().replace(/[^A-Z0-9]/g, '');
    const innerKey = inner.toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (innerKey && before && before === innerKey) return '';
    return full;
  });
  return s.replace(/\s{2,}/g, ' ').trim();
}

export function normalizeMatchKey(text: string | null | undefined): string {
  return stripLegendFootnoteSuffix(text)
    .toUpperCase()
    .replace(/\([^)]*\)/g, ' ')
    .replace(/[^A-Z0-9]/g, '');
}

function tokenize(text: string | null | undefined): string[] {
  return stripLegendFootnoteSuffix(text)
    .toUpperCase()
    .replace(/[^A-Z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 2 && !['THE', 'AND', 'FOR', 'WITH', 'WITHOUT', 'TYPE', 'SYMBOL', 'OR', 'ON', 'OF', 'IN', 'BY'].includes(w));
}

const GENERIC_CLASS_TOKENS = new Set([
  'VESSEL', 'VALVE', 'INSTRUMENT', 'COMPONENT', 'EQUIPMENT', 'PIPING', 'STATIC', 'ROTATING', 'SYSTEM', 'UNIT',
]);

/** Extract clean alphabetic prefix from a legend tag_pattern like "CHV-###", "GTV-###", "FE". */
export function extractTagPatternPrefix(tagPattern: string | null | undefined): string | null {
  if (!tagPattern) return null;
  const trimmed = tagPattern.trim().toUpperCase();
  if (!trimmed || trimmed === 'NONE' || trimmed === 'NULL' || trimmed === '-') return null;
  const match = trimmed.match(/^([A-Z]{1,6})(?:[-_\s#0-9]|$)/);
  return match?.[1] ?? null;
}

/** Extract clean leading alphabetic prefix from an asset tag like "PCV K-004A", "LC-V-010", "PG-0016-B-6\"". */
export function extractTagPrefixFromAssetTag(assetTag: string | null | undefined): string | null {
  const clean = normalizeAssetTag(assetTag);
  if (!clean) return null;
  // Ignore leading nominal pipe size tokens like 2", 6", 1/2"
  const withoutSize = clean.replace(/^\d+(?:\/\d+)?\s*(?:"|IN)?\s*[- ]*/i, '');
  const match = withoutSize.match(/^([A-Z]{1,5})(?=[-\s\d]|$)/i);
  return match?.[1] ? match[1].toUpperCase() : null;
}

/** Load non-rejected legend symbols for an explicit list of legend IDs. */
export async function loadLegendSymbolsForIds(legendIds: string[]): Promise<LegendSymbolRecord[]> {
  if (legendIds.length === 0) return [];
  const res = await db.query<LegendSymbolRecord>(
    `SELECT id, legend_id, asset_type, symbol_name, tag_pattern, description, aliases, computed_features, reference_image_url
     FROM legend_symbols
     WHERE legend_id = ANY($1::uuid[]) AND status != 'REJECTED'
     ORDER BY asset_type ASC, symbol_name ASC`,
    [legendIds],
  );
  return res.rows;
}

/** Resolve active legend symbols attached to a document via its jobs, detections, or project. */
export async function loadLegendSymbolsForDocument(documentId: string): Promise<{
  legendIds: string[];
  symbols: LegendSymbolRecord[];
}> {
  const legendIdSet = new Set<string>();

  // 1. From latest detection_jobs on this document
  const jobRes = await db.query<{ legend_id: string | null; legend_ids: string[] | null }>(
    `SELECT legend_id, legend_ids
     FROM detection_jobs
     WHERE document_id = $1
     ORDER BY created_at DESC
     LIMIT 3`,
    [documentId],
  );
  for (const row of jobRes.rows) {
    if (Array.isArray(row.legend_ids)) {
      for (const lid of row.legend_ids) if (lid) legendIdSet.add(lid);
    }
    if (row.legend_id) legendIdSet.add(row.legend_id);
  }

  // 2. From detections already bound to a legend
  if (legendIdSet.size === 0) {
    const detRes = await db.query<{ legend_id: string }>(
      `SELECT DISTINCT legend_id FROM detections WHERE document_id = $1 AND legend_id IS NOT NULL`,
      [documentId],
    );
    for (const row of detRes.rows) {
      if (row.legend_id) legendIdSet.add(row.legend_id);
    }
  }

  // 3. Fallback: non-rejected custom legends belonging to the document's project
  if (legendIdSet.size === 0) {
    const projRes = await db.query<{ id: string }>(
      `SELECT l.id
       FROM legends l
       JOIN documents d ON d.project_id = l.project_id
       WHERE d.id = $1 AND l.status != 'REJECTED'
       ORDER BY l.is_builtin ASC, l.updated_at DESC
       LIMIT 3`,
      [documentId],
    );
    for (const row of projRes.rows) {
      legendIdSet.add(row.id);
    }
  }

  const legendIds = Array.from(legendIdSet);
  const symbols = await loadLegendSymbolsForIds(legendIds);
  return { legendIds, symbols };
}

/**
 * Deterministically bind a detected asset to the best matching symbol in the project's legend.
 */
export function bindDetectionToLegend(
  input: {
    assetTag?: string | null;
    assetType?: string | null;
    description?: string | null;
    legendSymbolId?: string | null;
  },
  legendSymbols: LegendSymbolRecord[],
): LegendBindingResult | null {
  if (legendSymbols.length === 0) return null;

  const cleanTag = normalizeAssetTag(input.assetTag);
  const tagPrefix = extractTagPrefixFromAssetTag(cleanTag);
  const typeKey = normalizeMatchKey(input.assetType);
  const descKey = normalizeMatchKey(input.description);

  // 1. Direct ID match (with sanity guard if Vessel description explicitly specifies a different subtype)
  if (input.legendSymbolId) {
    const byId = legendSymbols.find((s) => s.id === input.legendSymbolId);
    if (byId) {
      const descTokens = tokenize(input.description);
      const symTokens = new Set(tokenize(byId.symbol_name));
      const explicitSubtypeConflict =
        byId.asset_type.toLowerCase() === 'vessel' &&
        descTokens.some((t) => ['SCRUBBER', 'SEPARATOR', 'COMPRESSOR', 'CATCHER', 'DRUM', 'TANK', 'PUMP'].includes(t)) &&
        !descTokens.some((t) => symTokens.has(t));
      if (!explicitSubtypeConflict) {
        return {
          symbol: byId,
          matchMethod: 'id',
          tagPatternPrefix: extractTagPatternPrefix(byId.tag_pattern),
        };
      }
    }
  }

  // 2. Exact normalized symbol_name match (also check stripped parentheticals)
  if (typeKey) {
    const exactMatches = legendSymbols.filter((s) => {
      const symKey = normalizeMatchKey(s.symbol_name);
      const rawSymNoParen = (s.symbol_name ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
      return symKey === typeKey || rawSymNoParen === typeKey;
    });
    if (exactMatches.length === 1) {
      const s = exactMatches[0];
      return { symbol: s, matchMethod: 'exact_name', tagPatternPrefix: extractTagPatternPrefix(s.tag_pattern) };
    }
    if (exactMatches.length > 1) {
      const withTagPrefix = tagPrefix
        ? exactMatches.find((s) => extractTagPatternPrefix(s.tag_pattern) === tagPrefix)
        : undefined;
      const chosen = withTagPrefix ?? exactMatches[0];
      return { symbol: chosen, matchMethod: 'exact_name', tagPatternPrefix: extractTagPatternPrefix(chosen.tag_pattern) };
    }
  }

  // 3. Alias match
  if (typeKey) {
    const aliasMatch = legendSymbols.find((s) =>
      Array.isArray(s.aliases) && s.aliases.some((a) => normalizeMatchKey(a) === typeKey),
    );
    if (aliasMatch) {
      return {
        symbol: aliasMatch,
        matchMethod: 'alias',
        tagPatternPrefix: extractTagPatternPrefix(aliasMatch.tag_pattern),
      };
    }
  }

  // 4. Tag pattern prefix match (skip generic placeholders like OTH/PC/VLV/INST)
  if (tagPrefix && !GENERIC_PLACEHOLDER_PREFIXES.has(tagPrefix)) {
    const patternMatches = legendSymbols.filter(
      (s) => extractTagPatternPrefix(s.tag_pattern) === tagPrefix,
    );
    if (patternMatches.length === 1) {
      const s = patternMatches[0];
      // Guard: if input explicitly describes a very different asset category (e.g. V-010 Scrubber vs Calibration Pot),
      // require either matching category/tokens OR non-generic specific symbol tag pattern (length >= 2)
      const inTokens = new Set([...tokenize(input.assetType), ...tokenize(input.description)]);
      const symTokens = tokenize(s.symbol_name);
      const hasOverlap = symTokens.some((t) => inTokens.has(t));
      if (tagPrefix.length >= 2 || hasOverlap || GENERIC_ASSET_TYPES.has((input.assetType ?? '').trim().toLowerCase())) {
        return { symbol: s, matchMethod: 'tag_pattern', tagPatternPrefix: tagPrefix };
      }
    } else if (patternMatches.length > 1) {
      // Disambiguate among shared pattern symbols (e.g. multiple FE or V symbols) via specific functional token overlap
      const specificInTokens = new Set(
        [...tokenize(input.assetType), ...tokenize(input.description)].filter((t) => !GENERIC_CLASS_TOKENS.has(t)),
      );
      let best: LegendSymbolRecord | null = null;
      let bestScore = 0;
      for (const s of patternMatches) {
        const symTokens = tokenize(s.symbol_name).filter((t) => !GENERIC_CLASS_TOKENS.has(t));
        const overlap = symTokens.filter((t) => specificInTokens.has(t)).length;
        if (overlap > bestScore) {
          bestScore = overlap;
          best = s;
        }
      }
      if (best && bestScore > 0) {
        return { symbol: best, matchMethod: 'tag_pattern', tagPatternPrefix: tagPrefix };
      }
    }
  }

  // 5. High-confidence token overlap against symbol_name (handles e.g. "Thermowell" -> "THERMOWELL (WITHOUT ELEMENT)")
  if (typeKey && !GENERIC_ASSET_TYPES.has((input.assetType ?? '').trim().toLowerCase())) {
    const inputTokens = tokenize(input.assetType);
    if (inputTokens.length > 0) {
      let best: LegendSymbolRecord | null = null;
      let bestRatio = 0;
      for (const s of legendSymbols) {
        const symTokens = tokenize(s.symbol_name);
        if (symTokens.length === 0) continue;
        const hits = inputTokens.filter((t) => symTokens.includes(t)).length;
        // Require all tokens of input.assetType OR strong containment
        const ratio = hits / Math.max(inputTokens.length, symTokens.length);
        if (hits === inputTokens.length && ratio > bestRatio && ratio >= 0.45) {
          bestRatio = ratio;
          best = s;
        }
      }
      if (best) {
        return {
          symbol: best,
          matchMethod: 'token_overlap',
          tagPatternPrefix: extractTagPatternPrefix(best.tag_pattern),
        };
      }
    }
  }

  // Fallback check on description if typeKey was generic
  if (descKey && GENERIC_ASSET_TYPES.has((input.assetType ?? '').trim().toLowerCase())) {
    const descMatch = legendSymbols.find((s) => {
      const sk = normalizeMatchKey(s.symbol_name);
      return sk.length >= 5 && descKey.includes(sk);
    });
    if (descMatch) {
      return {
        symbol: descMatch,
        matchMethod: 'token_overlap',
        tagPatternPrefix: extractTagPatternPrefix(descMatch.tag_pattern),
      };
    }
  }

  return null;
}

/** Extract a specific readable function name from a description when assetType is overly generic. */
function extractSpecificNameFromDescription(
  assetTag: string | null,
  description: string | null | undefined,
  boundName: string,
): string | null {
  if (!description) return null;
  let cleaned = description.trim();
  if (assetTag) {
    const escapedTag = assetTag.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    cleaned = cleaned.replace(new RegExp(`\\b${escapedTag}\\b`, 'ig'), '').trim();
  }
  cleaned = cleaned.replace(/^(?:locally\s+mounted|front\s+panel\s+mounted|panel\s+mounted)\s+/i, '').trim();
  cleaned = cleaned.replace(/[\s\-:()]+$/, '').replace(/^[\s\-:()]+/, '').trim();
  if (!cleaned || cleaned.length < 4) return null;
  if (normalizeMatchKey(cleaned) === normalizeMatchKey(boundName)) return null;
  // Avoid returning pure numeric/spec noise
  if (!/[a-zA-Z]{3,}/.test(cleaned)) return null;
  return cleaned;
}

/** Format uppercase legend symbol names cleanly if needed, or preserve exact symbol_name. */
export function resolveCanonicalNaming(
  input: {
    assetTag?: string | null;
    assetType: string;
    description?: string | null;
  },
  binding: LegendBindingResult | null,
  fallbackAbbreviator: (name: string) => string,
): {
  assetTag: string | null;
  assetType: string;
  shortType: string;
  equipmentName: string;
  legendId: string | null;
  legendSymbolId: string | null;
} {
  const cleanTag = normalizeAssetTag(input.assetTag);
  const tagPrefix = extractTagPrefixFromAssetTag(cleanTag);

  const boundName = binding ? stripLegendFootnoteSuffix(binding.symbol.symbol_name || binding.symbol.asset_type) : null;
  const patternPrefix = binding?.tagPatternPrefix ?? null;
  const inputTypeTrimmed = input.assetType?.trim() || '';
  const isGenericLegendBucket = Boolean(
    boundName &&
    (
      (patternPrefix && GENERIC_PLACEHOLDER_PREFIXES.has(patternPrefix)) ||
      /^INSTRUMENT\s*-/i.test(boundName)
    ),
  );

  let canonicalType = boundName || inputTypeTrimmed || 'EQUIPMENT';
  if (isGenericLegendBucket && boundName) {
    // Keep specific ISA / equipment type instead of overwriting every PI/PC/LC/LG with "INSTRUMENT - LOCALLY MOUNTED"
    if (
      inputTypeTrimmed &&
      normalizeMatchKey(inputTypeTrimmed) !== normalizeMatchKey(boundName) &&
      !GENERIC_ASSET_TYPES.has(inputTypeTrimmed.toLowerCase())
    ) {
      canonicalType = inputTypeTrimmed;
    } else {
      const fromDesc = extractSpecificNameFromDescription(cleanTag, input.description, boundName);
      if (fromDesc) {
        canonicalType = fromDesc;
      }
    }
  }

  // Deterministic shortType precedence:
  // 1. Specific bound legend tag_pattern prefix (e.g. CHV from CHV-###, GTV from GTV-###),
  //    EXCEPT when the item carries a more specific ISA tag prefix on the drawing itself (e.g. LCV vs generic VLV).
  // 2. Explicit alphabetic prefix parsed from asset_tag (e.g. PSV, PCV, PG, K, V).
  // 3. Fallback abbreviator when legend has no tag_pattern and item is untagged.
  let shortType: string;
  if (tagPrefix && (!patternPrefix || GENERIC_PLACEHOLDER_PREFIXES.has(patternPrefix))) {
    shortType = tagPrefix;
  } else if (patternPrefix && !GENERIC_PLACEHOLDER_PREFIXES.has(patternPrefix)) {
    // Prefer an explicit valid stamped tag prefix when the asset matched generically
    // (e.g. LCV-010 bound via Control Valve whose default legend pattern is FCV-###).
    if (
      tagPrefix &&
      tagPrefix !== patternPrefix &&
      binding?.matchMethod !== 'tag_pattern' &&
      !GENERIC_PLACEHOLDER_PREFIXES.has(tagPrefix) &&
      tagPrefix.length <= 5
    ) {
      shortType = tagPrefix;
    } else {
      shortType = patternPrefix;
    }
  } else if (tagPrefix) {
    shortType = tagPrefix;
  } else {
    shortType = fallbackAbbreviator(canonicalType);
  }

  return {
    assetTag: cleanTag,
    assetType: canonicalType,
    shortType: shortType.toUpperCase(),
    equipmentName: canonicalType,
    legendId: binding ? binding.symbol.legend_id : null,
    legendSymbolId: binding ? binding.symbol.id : null,
  };
}
