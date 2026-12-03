/**
 * Server-only Visual Contact-Sheet Composer for Legend Symbols.
 *
 * Kept separate from `lib/legend-visual-fingerprint.ts` so Client Components
 * (like `app/legends/[id]/review/page.tsx`) stay free of Node/native `sharp` imports.
 */
import sharp from 'sharp';

function escapeXml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

export interface LabeledContactSheetItem {
  label: string;
  pngBuffer: Buffer;
}

/**
 * Render a labeled visual contact-sheet PNG grid from cropped legend symbol thumbnails.
 * Gives Vision models direct visual reference of twin symbols (e.g. Ball vs Gate vs Check Valve)
 * without flooding prompts with hundreds of prose sentences.
 */
export async function composeLabeledContactSheet(
  items: LabeledContactSheetItem[],
  opts: { cols?: number; cellW?: number; headerH?: number; imgH?: number } = {},
): Promise<Buffer | null> {
  if (items.length === 0) return null;
  const cols = opts.cols ?? 5;
  const cellW = opts.cellW ?? 220;
  const headerH = opts.headerH ?? 30;
  const imgH = opts.imgH ?? 100;
  const cellH = headerH + imgH + 6;
  const rows = Math.ceil(items.length / cols);

  const composites: Array<{ input: Buffer; top: number; left: number }> = [];

  for (let i = 0; i < items.length; i++) {
    const col = i % cols;
    const row = Math.floor(i / cols);
    const left = col * cellW;
    const top = row * cellH;
    const safeLabel = escapeXml(items[i].label.slice(0, 30));

    const headerSvg = Buffer.from(
      `<svg width="${cellW}" height="${cellH}">
        <rect x="2" y="2" width="${cellW - 4}" height="${cellH - 4}" fill="#ffffff" stroke="#cbd5e1" stroke-width="1.5" rx="4"/>
        <rect x="2" y="2" width="${cellW - 4}" height="${headerH}" fill="#f1f5f9" rx="4"/>
        <text x="8" y="21" font-family="Arial, sans-serif" font-size="12" font-weight="bold" fill="#0f172a">${safeLabel}</text>
      </svg>`,
    );
    composites.push({ input: headerSvg, top, left });

    try {
      const thumb = await sharp(items[i].pngBuffer)
        .resize(cellW - 16, imgH - 10, {
          fit: 'contain',
          background: { r: 255, g: 255, b: 255, alpha: 1 },
        })
        .png()
        .toBuffer();
      composites.push({ input: thumb, top: top + headerH + 4, left: left + 8 });
    } catch {
      // Skip unreadable thumbnail buffer
    }
  }

  return sharp({
    create: {
      width: cols * cellW,
      height: rows * cellH,
      channels: 3,
      background: { r: 248, g: 250, b: 252 },
    },
  })
    .composite(composites)
    .png()
    .toBuffer();
}
