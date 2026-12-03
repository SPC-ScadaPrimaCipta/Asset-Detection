import { NextResponse } from 'next/server';
import { getAgyStatus } from '@/lib/antigravity-headless-client';

export async function GET() {
  try {
    const status = await getAgyStatus();
    return NextResponse.json(status);
  } catch (err) {
    return NextResponse.json(
      {
        installed: false,
        version: null,
        authenticated: false,
        selectedModel: '',
        models: [],
        binaryPath: null,
        error: err instanceof Error ? err.message : String(err),
      },
      { status: 500 }
    );
  }
}
