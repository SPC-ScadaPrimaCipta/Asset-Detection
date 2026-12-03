/**
 * Shared Visual Fingerprint schema & helpers for Legend Symbols.
 *
 * Stored under `legend_symbols.computed_features.visual_fingerprint` (JSONB)
 * so it coexists cleanly with CV crop quality diagnostics (`inkDensity`,
 * `borderScore`, `textScore`, `duplicateGroup`).
 */

export interface VisualFingerprint {
  base_shape: string;
  center_mark: string;
  actuator: string;
  modifiers: string[];
  visual_summary: string;
  extracted_at?: string;
}

function cleanToken(val: unknown, fallback: string): string {
  if (typeof val !== 'string') return fallback;
  const trimmed = val.trim().toLowerCase().replace(/\s+/g, '_');
  return trimmed || fallback;
}

/** Normalize raw AI output into a strict VisualFingerprint object. */
export function normalizeVisualFingerprint(raw: unknown): VisualFingerprint | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;

  const baseShape = cleanToken(obj.base_shape ?? obj.baseShape, 'custom');
  const centerMark = cleanToken(obj.center_mark ?? obj.centerMark, 'none');
  const actuator = cleanToken(obj.actuator, 'none');

  const rawMods = Array.isArray(obj.modifiers) ? obj.modifiers : [];
  const modifiers = rawMods
    .map((m) => cleanToken(m, ''))
    .filter((m) => m !== '' && m !== 'none');

  const summaryRaw = obj.visual_summary ?? obj.visualSummary ?? obj.description;
  const visualSummary = typeof summaryRaw === 'string' ? summaryRaw.trim().slice(0, 320) : '';

  if (!visualSummary && baseShape === 'custom' && centerMark === 'none' && actuator === 'none') {
    return null;
  }

  return {
    base_shape: baseShape,
    center_mark: centerMark,
    actuator,
    modifiers: Array.from(new Set(modifiers)),
    visual_summary:
      visualSummary ||
      `Shape: ${baseShape}, center: ${centerMark}, actuator: ${actuator}${modifiers.length ? `, modifiers: ${modifiers.join(', ')}` : ''}`,
    extracted_at:
      typeof obj.extracted_at === 'string' ? obj.extracted_at : new Date().toISOString(),
  };
}

/** Read the VisualFingerprint from a `legend_symbols.computed_features` JSONB value. */
export function getVisualFingerprint(computedFeatures: unknown): VisualFingerprint | null {
  if (!computedFeatures || typeof computedFeatures !== 'object') return null;
  const cf = computedFeatures as Record<string, unknown>;
  if (!cf.visual_fingerprint || typeof cf.visual_fingerprint !== 'object') return null;
  return normalizeVisualFingerprint(cf.visual_fingerprint);
}

/** Merge a VisualFingerprint into existing `computed_features` without dropping CV metrics. */
export function buildComputedFeaturesWithFingerprint(
  existing: Record<string, unknown> | null | undefined,
  fp: VisualFingerprint | null | undefined,
): Record<string, unknown> | null {
  if (!fp) return existing ?? null;
  return {
    ...(existing && typeof existing === 'object' ? existing : {}),
    visual_fingerprint: fp,
  };
}

/** Clean out transient batch contact-sheet index references like "contrasting with #6" or "unlike #11". */
function cleanSummaryForPrompt(summary: string): string {
  return summary
    .replace(/[,;]?\s*(?:contrasting with|unlike|similar to|same as|versus|vs\.?)\s*#\d+[^.;]*/gi, '')
    .replace(/\s*\(#\d+[^)]*\)/g, '')
    .replace(/#\d+\b/g, '')
    .replace(/\s{2,}/g, ' ')
    .replace(/\s+([.,;])/g, '$1')
    .trim();
}

/** Format a symbol's stored VisualFingerprint into a compact prompt discriminator line. */
export function formatVisualFingerprintForPrompt(computedFeatures: unknown): string | null {
  const fp = getVisualFingerprint(computedFeatures);
  if (!fp) return null;
  const mods = fp.modifiers.length > 0 ? `, mods=${fp.modifiers.join('+')}` : '';
  const cleanedSummary = cleanSummaryForPrompt(fp.visual_summary);
  return `Geometry[shape=${fp.base_shape}, center=${fp.center_mark}, actuator=${fp.actuator}${mods}] Visual: ${cleanedSummary || fp.visual_summary}`;
}

/** Extract compact geometric tags (without verbose English prose) for lightweight prompt hints. */
export function formatCompactGeometryTag(computedFeatures: unknown): string | null {
  const fp = getVisualFingerprint(computedFeatures);
  if (!fp) return null;
  const parts = [fp.base_shape];
  if (fp.center_mark && fp.center_mark !== 'none') parts.push(`center=${fp.center_mark}`);
  if (fp.actuator && fp.actuator !== 'none') parts.push(`act=${fp.actuator}`);
  if (fp.modifiers.length > 0) parts.push(fp.modifiers.join('+'));
  return parts.join(', ');
}
