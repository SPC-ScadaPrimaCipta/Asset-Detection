/**
 * Antigravity Headless Client
 *
 * Bridge to invoke Antigravity CLI (`agy`) headlessly via Node.js child_process.
 * Now equipped with live console streaming, persistent disk logging, and execution audit.
 */
import { spawn, execSync } from 'child_process';
import path from 'path';
import fs from 'fs';

export interface AntigravityPromptOptions {
  prompt: string;
  effort?: 'low' | 'medium' | 'high' | 'xhigh';
  model?: string;
  timeoutMs?: number;
  cwd?: string;
  logLabel?: string;
}

export interface AntigravityResponse {
  conversationId: string;
  status: 'SUCCESS' | 'ERROR';
  rawResponse: string;
  parsedJson?: unknown;
  durationSeconds: number;
  logFilePath?: string;
  usage?: {
    inputTokens: number;
    outputTokens: number;
    totalTokens: number;
  };
}

export interface AgyModelItem {
  id: string;
  name: string;
}

export interface AgyStatusResult {
  installed: boolean;
  version: string | null;
  authenticated: boolean;
  selectedModel: string;
  models: AgyModelItem[];
  binaryPath: string | null;
}

/**
 * Locate the agy executable on Windows or POSIX.
 */
export function getAgyBinaryPath(): string {
  if (process.platform === 'win32') {
    const localAppData = process.env.LOCALAPPDATA;
    if (localAppData) {
      const candidate = path.join(localAppData, 'agy', 'bin', 'agy.exe');
      if (fs.existsSync(candidate)) {
        return candidate;
      }
    }
    return 'agy.exe';
  }
  return 'agy';
}

/**
 * Check Antigravity CLI installation and OAuth status.
 */
export async function getAgyStatus(): Promise<AgyStatusResult> {
  const binary = getAgyBinaryPath();

  let installed = false;
  let version: string | null = null;
  let authenticated = false;
  let models: AgyModelItem[] = [];
  let selectedModel = 'gemini-3.8-flash-high';

  try {
    const verOutput = execSync(`"${binary}" --version`, {
      encoding: 'utf-8',
      stdio: ['pipe', 'pipe', 'ignore'],
      windowsHide: true,
    }).trim();
    if (verOutput) {
      installed = true;
      version = verOutput;
    }
  } catch {
    installed = false;
  }

  if (installed) {
    try {
      const modelsOutput = execSync(`"${binary}" models`, {
        encoding: 'utf-8',
        stdio: ['pipe', 'pipe', 'ignore'],
        windowsHide: true,
      });

      authenticated = true;
      const lines = modelsOutput.split('\n');
      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed || trimmed.startsWith('Fetching')) continue;
        const parts = trimmed.split('\t');
        if (parts.length >= 2) {
          models.push({ id: parts[0].trim(), name: parts[1].trim() });
        } else {
          models.push({ id: trimmed, name: trimmed });
        }
      }

      if (models.length > 0) {
        selectedModel = models[0].id;
      }
    } catch {
      authenticated = false;
    }
  }

  return {
    installed,
    version,
    authenticated,
    selectedModel,
    models,
    binaryPath: installed ? binary : null,
  };
}

/**
 * Execute prompt via headless agy CLI session with live streaming & log files.
 */
export async function runAntigravityHeadless(
  opts: AntigravityPromptOptions
): Promise<AntigravityResponse> {
  const {
    prompt,
    effort = 'low',
    model,
    timeoutMs = 180_000,
    cwd = process.cwd(),
    logLabel = 'detection',
  } = opts;

  const logsDir = path.resolve(cwd, 'storage', 'logs');
  if (!fs.existsSync(logsDir)) {
    fs.mkdirSync(logsDir, { recursive: true });
  }

  const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
  const logFilePath = path.join(logsDir, `agy-${logLabel}-${timestamp}.log`);
  const latestLogPath = path.join(logsDir, 'agy-latest.log');

  const logHeader = `=== ANTIGRAVITY HEADLESS EXECUTION ===\nTimestamp: ${new Date().toISOString()}\nModel: ${model || 'default'}\nEffort: ${effort}\nPrompt:\n${prompt}\n======================================\n\n`;
  fs.writeFileSync(logFilePath, logHeader, 'utf-8');
  fs.writeFileSync(latestLogPath, logHeader, 'utf-8');

  console.log(`[agy] Spawning process (model: ${model || 'default'}, effort: ${effort})...`);
  console.log(`[agy] Logging to: ${logFilePath}`);

  return new Promise((resolve, reject) => {
    const args: string[] = [
      '--dangerously-skip-permissions',
      '--output-format',
      'json',
      `--effort=${effort}`,
    ];

    if (model) {
      args.push(`--model=${model}`);
    }

    const agyBin = getAgyBinaryPath();
    const child = spawn(agyBin, args, {
      cwd,
      shell: false,
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'pipe'],
      env: {
        ...process.env,
      },
    });

    let stdout = '';
    let stderr = '';

    // Pipe the prompt cleanly via standard input
    child.stdin.write(prompt);
    child.stdin.end();

    child.stdout.on('data', (chunk) => {
      const str = chunk.toString();
      stdout += str;
      fs.appendFileSync(logFilePath, str);
      fs.appendFileSync(latestLogPath, str);
    });

    child.stderr.on('data', (chunk) => {
      const str = chunk.toString();
      stderr += str;
      fs.appendFileSync(logFilePath, `[STDERR] ${str}`);
      fs.appendFileSync(latestLogPath, `[STDERR] ${str}`);
      // Stream live progress indicator to terminal
      process.stdout.write(`\x1b[36m[agy-live]\x1b[0m ${str}`);
    });

    const timer = setTimeout(() => {
      child.kill('SIGTERM');
      const timeoutErr = `Antigravity Headless timed out after ${timeoutMs}ms`;
      fs.appendFileSync(logFilePath, `\n[ERROR] ${timeoutErr}\n`);
      fs.appendFileSync(latestLogPath, `\n[ERROR] ${timeoutErr}\n`);
      reject(new Error(timeoutErr));
    }, timeoutMs);

    child.on('close', (code) => {
      clearTimeout(timer);

      const closeMsg = `\n[PROCESS CLOSED] Exit code: ${code}\n`;
      fs.appendFileSync(logFilePath, closeMsg);
      fs.appendFileSync(latestLogPath, closeMsg);

      if (code !== 0 && !stdout.trim()) {
        const errMsg = `Antigravity CLI exited with code ${code}. Stderr: ${stderr.slice(0, 500)}`;
        console.error(`[agy] ${errMsg}`);
        return reject(new Error(errMsg));
      }

      try {
        const rawJson = JSON.parse(stdout.trim());
        const responseText = rawJson.response || '';

        let parsedJson: unknown = null;
        try {
          const jsonMatch = responseText.match(/```(?:json)?\s*([\s\S]*?)\s*```/);
          const candidate = (jsonMatch ? jsonMatch[1] : responseText).trim();
          parsedJson = JSON.parse(candidate);
        } catch {
          // Plain text response
        }

        console.log(`[agy] Completed successfully in ${rawJson.duration_seconds || 0}s`);

        resolve({
          conversationId: rawJson.conversation_id || '',
          status: rawJson.status === 'SUCCESS' ? 'SUCCESS' : 'ERROR',
          rawResponse: responseText,
          parsedJson,
          durationSeconds: rawJson.duration_seconds || 0,
          logFilePath,
          usage: rawJson.usage
            ? {
                inputTokens: rawJson.usage.input_tokens || 0,
                outputTokens: rawJson.usage.output_tokens || 0,
                totalTokens: rawJson.usage.total_tokens || 0,
              }
            : undefined,
        });
      } catch (err) {
        const parseErr = `Failed to parse Antigravity CLI output: ${err instanceof Error ? err.message : String(err)}. Raw: ${stdout.slice(0, 500)}`;
        console.error(`[agy] ${parseErr}`);
        reject(new Error(parseErr));
      }
    });

    child.on('error', (err) => {
      clearTimeout(timer);
      const spawnErr = `Failed to start Antigravity process: ${err.message}`;
      console.error(`[agy] ${spawnErr}`);
      fs.appendFileSync(logFilePath, `\n[SPAWN ERROR] ${spawnErr}\n`);
      fs.appendFileSync(latestLogPath, `\n[SPAWN ERROR] ${spawnErr}\n`);
      reject(new Error(spawnErr));
    });
  });
}
