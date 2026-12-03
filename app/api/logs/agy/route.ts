import { NextResponse } from 'next/server';
import fs from 'fs';
import path from 'path';

export async function GET() {
  try {
    const logPath = path.resolve(process.cwd(), 'storage', 'logs', 'agy-latest.log');
    if (!fs.existsSync(logPath)) {
      return NextResponse.json({
        exists: false,
        message: 'Belum ada proses Antigravity CLI yang dijalankan. Log akan muncul setelah deteksi pertama.',
      });
    }

    const content = fs.readFileSync(logPath, 'utf-8');
    return new NextResponse(content, {
      headers: {
        'Content-Type': 'text/plain; charset=utf-8',
        'Cache-Control': 'no-cache',
      },
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : String(err) },
      { status: 500 }
    );
  }
}
