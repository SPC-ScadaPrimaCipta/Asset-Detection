import { NextResponse } from 'next/server';
import { getAgyStatus } from '@/lib/antigravity-headless-client';

export async function POST() {
  try {
    const status = await getAgyStatus();
    return NextResponse.json({
      valid: status.authenticated,
      models: status.models,
      quota: {
        balance: 'Active (OAuth)',
        currency: 'Google Cloud Account',
      },
    });
  } catch (err) {
    return NextResponse.json({
      valid: false,
      models: [],
      error: err instanceof Error ? err.message : 'Failed to scan models',
    });
  }
}
