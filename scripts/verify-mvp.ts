/**
 * End-to-End MVP Verification Script for Offline-Tagflow
 * 
 * Verifies all 8 user requirements:
 * 1. Upload legend
 * 2. Deteksi Legend
 * 3. Edit Legend
 * 4. Approve Legend
 * 5. Upload Project
 * 6. Deteksi Project
 * 7. Output Project
 * 8. Edit tag project
 */
import fs from 'fs';
import path from 'path';
import { pool } from '../lib/db';

const BASE_URL = 'http://localhost:3000';

interface StepResult {
  step: number;
  name: string;
  success: boolean;
  details: string;
}

const results: StepResult[] = [];

async function logStep(step: number, name: string, fn: () => Promise<string>) {
  console.log(`\n======================================================`);
  console.log(`>>> STEP ${step}: ${name}`);
  console.log(`======================================================`);
  try {
    const details = await fn();
    console.log(`[PASS] ${name}: ${details}`);
    results.push({ step, name, success: true, details });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error(`[FAIL] ${name}: ${msg}`);
    results.push({ step, name, success: false, details: msg });
  }
}

async function run() {
  console.log('=== STARTING OFFLINE-TAGFLOW MVP VERIFICATION ===');
  
  // 0. Login & Get Session Cookie
  let cookieHeader = '';
  await logStep(0, 'Authenticate via /api/auth/login', async () => {
    const res = await fetch(`${BASE_URL}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'admin@tagflow.ai', password: 'SuperAdmin123!' }),
    });
    if (!res.ok) {
      throw new Error(`Login failed HTTP ${res.status}: ${await res.text()}`);
    }
    const rawSetCookie = res.headers.get('set-cookie');
    if (rawSetCookie) {
      cookieHeader = rawSetCookie.split(';')[0];
    }
    const data = await res.json();
    return `Logged in as ${data.user.email} (Role: ${data.user.role}). Session cookie obtained.`;
  });

  const authHeaders = {
    Cookie: cookieHeader,
  };

  let legendId = '';
  let sampleSymbolId = '';

  // STEP 1 & 2: Upload Legend & Deteksi Legend
  await logStep(1, 'Upload Legend & Deteksi Legend (Vision Extractor)', async () => {
    const legendPdfPath = path.resolve(
      process.cwd(),
      'storage',
      'legends',
      'legend-2af38f93-b620-4f53-a193-5ca90d893db4.pdf'
    );
    if (!fs.existsSync(legendPdfPath)) {
      throw new Error(`Legend PDF not found at ${legendPdfPath}`);
    }

    const fileBuf = fs.readFileSync(legendPdfPath);
    const blob = new Blob([fileBuf], { type: 'application/pdf' });
    const formData = new FormData();
    formData.append('file', blob, 'Sample_Legend_Sheet.pdf');
    formData.append('name', `MVP Verification Legend ${Date.now()}`);

    console.log('Uploading legend PDF and triggering Antigravity Vision detection...');
    const res = await fetch(`${BASE_URL}/api/legends/upload`, {
      method: 'POST',
      headers: authHeaders,
      body: formData,
    });

    if (!res.ok) {
      throw new Error(`Upload failed HTTP ${res.status}: ${await res.text()}`);
    }

    const data = await res.json();
    legendId = data.id || data.result?.id;
    if (!legendId) {
      throw new Error('No legend ID returned from upload endpoint');
    }

    // Query DB to inspect extracted symbols
    const symRes = await pool.query(
      'SELECT id, asset_type, symbol_name, tag_pattern, bbox_x, bbox_y, bbox_w, bbox_h FROM legend_symbols WHERE legend_id = $1',
      [legendId]
    );

    if (symRes.rows.length === 0) {
      throw new Error(`Legend was created (ID: ${legendId}), but 0 symbols were extracted by vision.`);
    }

    sampleSymbolId = symRes.rows[0].id;
    return `Legend created (ID: ${legendId}). AGY Vision extracted ${symRes.rows.length} symbols. Sample: [${symRes.rows[0].asset_type}] ${symRes.rows[0].symbol_name || 'unnamed'} (Pattern: ${symRes.rows[0].tag_pattern || 'none'})`;
  });

  // STEP 3: Edit Legend
  await logStep(3, 'Edit Legend Symbol', async () => {
    if (!legendId || !sampleSymbolId) throw new Error('Cannot edit: Legend or symbol ID missing from Step 1');

    const updatePayload = {
      asset_type: 'Valve',
      symbol_name: 'Gate Valve (Verified MVP)',
      tag_pattern: 'GV-###',
      description: 'Modified during E2E verification test',
      aliases: ['GateValve', 'GV'],
      status: 'DRAFT',
      bbox_x: 100,
      bbox_y: 200,
      bbox_w: 50,
      bbox_h: 50,
      pid_page: 1,
    };

    const res = await fetch(`${BASE_URL}/api/legends/${legendId}/symbols/${sampleSymbolId}`, {
      method: 'PUT',
      headers: { ...authHeaders, 'Content-Type': 'application/json' },
      body: JSON.stringify(updatePayload),
    });

    if (!res.ok) {
      throw new Error(`Edit symbol failed HTTP ${res.status}: ${await res.text()}`);
    }

    const updated = await res.json();
    return `Symbol ${sampleSymbolId} successfully updated to "${updated.symbol_name}" with tag pattern "${updated.tag_pattern}".`;
  });

  // STEP 4: Approve Legend
  await logStep(4, 'Approve Legend & Symbols', async () => {
    if (!legendId) throw new Error('Cannot approve: Legend ID missing');

    // 1. Bulk approve symbols
    const bulkRes = await fetch(`${BASE_URL}/api/legends/${legendId}/symbols/bulk-approve`, {
      method: 'POST',
      headers: authHeaders,
    });
    if (!bulkRes.ok) {
      throw new Error(`Bulk approve symbols failed HTTP ${bulkRes.status}: ${await bulkRes.text()}`);
    }

    // 2. Update legend status to ACTIVE
    const legRes = await fetch(`${BASE_URL}/api/legends/${legendId}`, {
      method: 'PUT',
      headers: { ...authHeaders, 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'MVP Approved Legend', status: 'ACTIVE', force: true }),
    });
    if (!legRes.ok) {
      throw new Error(`Approve legend failed HTTP ${legRes.status}: ${await legRes.text()}`);
    }

    const legData = await legRes.json();
    return `Legend "${legData.name}" (ID: ${legendId}) status set to "${legData.status}". All symbols approved.`;
  });

  let projectId = '';
  let documentId = '';

  // STEP 5: Upload Project & Document
  await logStep(5, 'Upload Project & P&ID Document', async () => {
    // a. Create Project
    const projRes = await fetch(`${BASE_URL}/api/projects`, {
      method: 'POST',
      headers: { ...authHeaders, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: `MVP Test Project ${Date.now()}`,
        description: 'Offline-Tagflow automated verification project',
        visibility: 'PRIVATE',
      }),
    });
    if (!projRes.ok) throw new Error(`Create project failed HTTP ${projRes.status}: ${await projRes.text()}`);
    const projData = await projRes.json();
    projectId = projData.id;

    // b. Upload Document
    const pidPdfPath = path.resolve(
      process.cwd(),
      '..',
      'Asset-Detection',
      'sample-docs',
      'Sample_PID_Sheet_1.pdf'
    );
    if (!fs.existsSync(pidPdfPath)) {
      throw new Error(`P&ID PDF not found at ${pidPdfPath}`);
    }

    const fileBuf = fs.readFileSync(pidPdfPath);
    const blob = new Blob([fileBuf], { type: 'application/pdf' });
    const formData = new FormData();
    formData.append('file', blob, 'Sample_PID_Sheet_1.pdf');
    formData.append('project_id', projectId);

    const docRes = await fetch(`${BASE_URL}/api/documents`, {
      method: 'POST',
      headers: authHeaders,
      body: formData,
    });
    if (!docRes.ok) throw new Error(`Upload document failed HTTP ${docRes.status}: ${await docRes.text()}`);
    const docData = await docRes.json();
    documentId = docData.id;

    return `Project "${projData.name}" created (ID: ${projectId}). Document "${docData.filename}" uploaded (ID: ${documentId}, pages: ${docData.page_count}).`;
  });

  let jobId = '';
  let sampleDetectionId = '';

  // STEP 6: Deteksi Project
  await logStep(6, 'Deteksi Project (P&ID Equipment & Tags via AGY)', async () => {
    if (!projectId || !documentId) throw new Error('Missing project or document ID');

    // Create job
    const jobRes = await fetch(`${BASE_URL}/api/detection/jobs`, {
      method: 'POST',
      headers: { ...authHeaders, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        document_id: documentId,
        project_id: projectId,
        legend_id: legendId || null,
        detection_mode: 'full',
      }),
    });

    if (!jobRes.ok) throw new Error(`Create detection job failed HTTP ${jobRes.status}: ${await jobRes.text()}`);
    const jobData = await jobRes.json();
    jobId = jobData.id;

    console.log(`Job created (ID: ${jobId}). Waiting for AGY Headless detection runner to complete...`);

    // Poll until COMPLETED or FAILED (max 180s)
    const startTime = Date.now();
    let completed = false;
    let finalJob: Record<string, unknown> = {};

    while (Date.now() - startTime < 180_000) {
      await new Promise((r) => setTimeout(r, 4000));
      const q = await pool.query('SELECT status, progress_pct, error_detail FROM detection_jobs WHERE id = $1', [jobId]);
      if (q.rows.length === 0) continue;
      const j = q.rows[0];
      process.stdout.write(`  [Job Progress] Status: ${j.status}, Progress: ${j.progress_pct}%\r`);
      if (j.status === 'COMPLETED') {
        completed = true;
        finalJob = j;
        break;
      }
      if (j.status === 'FAILED') {
        throw new Error(`Detection job failed: ${j.error_detail}`);
      }
    }

    if (!completed) {
      throw new Error(`Detection job timed out after 180s. Last status: ${finalJob.status || 'unknown'}`);
    }

    // Check detections in DB
    const detRes = await pool.query(
      'SELECT id, asset_tag, asset_type, description, confidence, bbox_x, bbox_y, bbox_w, bbox_h FROM detections WHERE job_id = $1',
      [jobId]
    );

    if (detRes.rows.length === 0) {
      throw new Error(`Job completed, but 0 detections were saved in the database.`);
    }

    sampleDetectionId = detRes.rows[0].id;
    return `Detection job completed! Total ${detRes.rows.length} P&ID assets detected. Sample asset: Tag="${detRes.rows[0].asset_tag || 'none'}", Type="${detRes.rows[0].asset_type}", Desc="${detRes.rows[0].description}"`;
  });

  // STEP 8: Edit Tag Project (Verify review & tag correction)
  await logStep(8, 'Edit Tag Project (Update & Confirm Tag)', async () => {
    if (!sampleDetectionId) throw new Error('No detection ID available to edit');

    // a. Update asset tag
    const editRes = await fetch(`${BASE_URL}/api/detections/${sampleDetectionId}`, {
      method: 'PUT',
      headers: { ...authHeaders, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        asset_tag: 'P-MVP-VERIFIED-101',
        asset_type: 'Pump',
        description: 'Verified Centrifugal Feed Pump',
      }),
    });
    if (!editRes.ok) throw new Error(`Edit detection failed HTTP ${editRes.status}: ${await editRes.text()}`);

    // b. Confirm detection
    const confirmRes = await fetch(`${BASE_URL}/api/detections/${sampleDetectionId}/confirm`, {
      method: 'POST',
      headers: authHeaders,
    });
    if (!confirmRes.ok) throw new Error(`Confirm detection failed HTTP ${confirmRes.status}: ${await confirmRes.text()}`);

    // Verify in DB that it is registered in `assets`
    const assetCheck = await pool.query('SELECT id, asset_tag, asset_type FROM assets WHERE detection_id = $1', [sampleDetectionId]);
    if (assetCheck.rows.length === 0) {
      throw new Error(`Detection was confirmed, but was not inserted into assets table.`);
    }

    return `Detection ${sampleDetectionId} updated tag to "P-MVP-VERIFIED-101" and confirmed. Registered in assets table as ID ${assetCheck.rows[0].id}.`;
  });

  // STEP 7: Output Project (Export Excel / Asset Register)
  await logStep(7, 'Output Project (Excel / Assets Register Export)', async () => {
    if (!documentId || !projectId) throw new Error('Missing document or project ID');

    // Test 1: Document Export
    const docExportRes = await fetch(`${BASE_URL}/api/documents/${documentId}/export`, {
      method: 'GET',
      headers: authHeaders,
    });
    if (!docExportRes.ok) {
      throw new Error(`Document export failed HTTP ${docExportRes.status}: ${await docExportRes.text()}`);
    }
    const docBuf = Buffer.from(await docExportRes.arrayBuffer());

    // Test 2: Project Asset Register Export
    const projExportRes = await fetch(`${BASE_URL}/api/export/assets?project_id=${projectId}`, {
      method: 'GET',
      headers: authHeaders,
    });
    if (!projExportRes.ok) {
      throw new Error(`Project export failed HTTP ${projExportRes.status}: ${await projExportRes.text()}`);
    }
    const projBuf = Buffer.from(await projExportRes.arrayBuffer());

    return `Document export generated (${docBuf.length} bytes). Project Asset Register XLSX generated (${projBuf.length} bytes).`;
  });

  console.log('\n======================================================');
  console.log('=== MVP VERIFICATION SUMMARY ===');
  console.log('======================================================');
  let allPass = true;
  for (const r of results) {
    const icon = r.success ? '✅ PASS' : '❌ FAIL';
    console.log(`${icon} [Step ${r.step}] ${r.name}`);
    console.log(`     ${r.details}`);
    if (!r.success) allPass = false;
  }

  await pool.end();
  process.exit(allPass ? 0 : 1);
}

run().catch((e) => {
  console.error('Fatal test error:', e);
  process.exit(1);
});
