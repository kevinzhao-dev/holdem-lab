import { execFile, spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { constants as fsConstants, mkdirSync } from 'node:fs';
import { access, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { getLegalActions } from '../engine/game.ts';
import type {
  ActionType,
  GameState,
  HandSummary,
  HarnessProvider,
  SeatHUDStats,
} from '../engine/types.ts';
import { decideWithGtoBot, type BotDecision } from './gtoBot.ts';
import {
  buildAgentDecisionPrompt,
  buildDeepCoachPrompt,
  COACH_REVIEW_JSON_SCHEMA,
  POKER_DECISION_JSON_SCHEMA,
} from './promptBuilder.ts';

const execFileAsync = promisify(execFile);

/** Empty working directory for spawned agent CLIs (see runProcessWithStdin). */
const HARNESS_CWD = join(tmpdir(), 'holdem-lab-harness');
try {
  mkdirSync(HARNESS_CWD, { recursive: true });
} catch {
  // tmpdir not writable: spawn will fall back to an error and the built-in engine takes over
}

export interface HarnessStatusInfo {
  provider: HarnessProvider;
  label: string;
  authMethod: string;
  loginCommand: string;
  installed: boolean;
  binaryPath: string | null;
  defaultModel: string;
  notesZh: string;
}

export interface OpenAICompatConfig {
  baseUrl: string;
  apiKey: string;
  model: string;
}

export interface HarnessDecisionResult extends BotDecision {
  provider: HarnessProvider;
  latencyMs: number;
  fallbackUsed: boolean;
  error?: string;
}

export interface CoachReviewResult {
  provider: HarnessProvider;
  latencyMs: number;
  fallbackUsed: boolean;
  headline: string;
  overallGrade: 'S' | 'A' | 'B' | 'C' | 'D';
  keyMistakes: string[];
  whatYouDidWell: string[];
  actionableDrill: string;
  error?: string;
}

const DEFAULT_TIMEOUT_MS = 35_000;

let openAICompatConfig: OpenAICompatConfig = {
  baseUrl: process.env.HOLDEM_OPENAI_BASE_URL ?? 'http://127.0.0.1:11434/v1',
  apiKey: process.env.HOLDEM_OPENAI_API_KEY ?? '',
  model: process.env.HOLDEM_OPENAI_MODEL ?? 'qwen2.5:14b',
};

export function getOpenAICompatConfig(): OpenAICompatConfig {
  return {
    baseUrl: openAICompatConfig.baseUrl,
    apiKey: openAICompatConfig.apiKey ? '***configured***' : '',
    model: openAICompatConfig.model,
  };
}

export function setOpenAICompatConfig(cfg: Partial<OpenAICompatConfig>): void {
  if (typeof cfg.baseUrl === 'string' && cfg.baseUrl.trim()) {
    openAICompatConfig.baseUrl = cfg.baseUrl.trim().replace(/\/+$/, '');
  }
  if (typeof cfg.apiKey === 'string') {
    openAICompatConfig.apiKey = cfg.apiKey.trim();
  }
  if (typeof cfg.model === 'string' && cfg.model.trim()) {
    openAICompatConfig.model = cfg.model.trim();
  }
}

async function resolveBinary(name: string): Promise<string | null> {
  const candidates = [
    `/Users/${process.env.USER ?? ''}/.local/bin/${name}`,
    `/opt/homebrew/bin/${name}`,
    `/usr/local/bin/${name}`,
    `/usr/bin/${name}`,
  ];
  for (const p of candidates) {
    try {
      await access(p, fsConstants.X_OK);
      return p;
    } catch {
      // keep checking
    }
  }
  try {
    const { stdout } = await execFileAsync('which', [name], { timeout: 2000 });
    const found = stdout.trim();
    return found || null;
  } catch {
    return null;
  }
}

/**
 * Non-intrusive discovery of local OAuth-authenticated AI Agent Harnesses.
 * Checks executable presence without touching credentials until the user plays or runs a test ping.
 */
export async function probeAllHarnesses(): Promise<HarnessStatusInfo[]> {
  const [agyPath, claudePath, codexPath] = await Promise.all([
    resolveBinary('agy'),
    resolveBinary('claude'),
    resolveBinary('codex'),
  ]);

  return [
    {
      provider: 'builtin-gto',
      label: 'Built-in GTO Math Engine',
      authMethod: '本機內建（零延遲 / 零費用）',
      loginCommand: '無需登入',
      installed: true,
      binaryPath: 'internal',
      defaultModel: 'MonteCarlo + GTO-Ranges v1',
      notesZh: '高速精準的數學與 GTO 混合策略引擎，可獨立對戰並作為其他 Harness 超時的安全備援。',
    },
    {
      provider: 'agy',
      label: 'Antigravity CLI (agy)',
      authMethod: 'OAuth 訂閱帳號 (agy login)',
      loginCommand: 'agy login',
      installed: Boolean(agyPath),
      binaryPath: agyPath,
      defaultModel: '預設訂閱模型',
      notesZh: '直接複用本機 agy OAuth 登入憑證，透過 --output-format json 與 --json-schema 取得結構化撲克決策。',
    },
    {
      provider: 'claude',
      label: 'Claude Code CLI (claude)',
      authMethod: 'OAuth 訂閱帳號 (claude auth login)',
      loginCommand: 'claude auth login',
      installed: Boolean(claudePath),
      binaryPath: claudePath,
      defaultModel: '預設訂閱模型 (可選 sonnet / opus)',
      notesZh: '使用 --safe-mode --tools "" --no-session-persistence --json-schema 安全呼叫已登入的 Claude Code。',
    },
    {
      provider: 'codex',
      label: 'OpenAI Codex CLI (codex)',
      authMethod: 'OAuth 訂閱帳號 (codex login)',
      loginCommand: 'codex login',
      installed: Boolean(codexPath),
      binaryPath: codexPath,
      defaultModel: '預設訂閱模型',
      notesZh: '使用 codex exec --ephemeral --sandbox read-only --output-schema 執行唯讀無狀態推理。',
    },
    {
      provider: 'openai-compat',
      label: 'OpenAI-Compatible / Ollama',
      authMethod: '本機 Endpoint 或自訂 API Key',
      loginCommand: '於下方填入 Base URL 與模型名稱',
      installed: true,
      binaryPath: openAICompatConfig.baseUrl,
      defaultModel: openAICompatConfig.model,
      notesZh: '支援本機 Ollama / LM Studio 或任何 OpenAI 相容端點，方便開源社群零成本擴充。',
    },
  ];
}

function runProcessWithStdin(
  binary: string,
  args: string[],
  stdinText: string,
  timeoutMs: number,
): Promise<{ stdout: string; stderr: string; exitCode: number }> {
  return new Promise((resolve, reject) => {
    // Run agent CLIs from an empty scratch directory so they never pick up this repo's
    // files / project instructions, and have nothing to read or modify.
    const child = spawn(binary, args, {
      stdio: ['pipe', 'pipe', 'pipe'],
      env: { ...process.env },
      cwd: HARNESS_CWD,
    });

    let stdout = '';
    let stderr = '';
    let settled = false;

    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      child.kill('SIGTERM');
      setTimeout(() => child.kill('SIGKILL'), 1500);
      reject(new Error(`Harness process timed out after ${timeoutMs}ms`));
    }, timeoutMs);

    child.stdout.on('data', (chunk) => {
      stdout += String(chunk);
    });
    child.stderr.on('data', (chunk) => {
      stderr += String(chunk);
    });
    child.on('error', (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(err);
    });
    child.on('close', (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({ stdout, stderr, exitCode: code ?? 0 });
    });

    child.stdin.write(stdinText);
    child.stdin.end();
  });
}

/**
 * Extracts a JSON object robustly from CLI stdout (handles envelope fields like
 * `structured_output`, `result`, `output`, or markdown fenced JSON blocks).
 */
export function extractStructuredJson<T>(rawText: string): T | null {
  const trimmed = rawText.trim();
  if (!trimmed) return null;

  const tryParse = (s: string): unknown | null => {
    try {
      return JSON.parse(s);
    } catch {
      return null;
    }
  };

  const unwrapEnvelope = (obj: unknown): unknown => {
    if (!obj || typeof obj !== 'object') return obj;
    const rec = obj as Record<string, unknown>;
    if (rec.structured_output && typeof rec.structured_output === 'object') {
      return rec.structured_output;
    }
    if (typeof rec.result === 'string') {
      const inner = extractStructuredJson(rec.result);
      if (inner) return inner;
    }
    if (rec.result && typeof rec.result === 'object') {
      return rec.result;
    }
    if (typeof rec.response === 'string') {
      const inner = extractStructuredJson(rec.response);
      if (inner) return inner;
    }
    return rec;
  };

  // 1. Direct JSON parse
  const direct = tryParse(trimmed);
  if (direct !== null) {
    return unwrapEnvelope(direct) as T;
  }

  // 2. Markdown code fence ```json ... ```
  const fenceMatch = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenceMatch) {
    const inside = tryParse(fenceMatch[1].trim());
    if (inside !== null) return unwrapEnvelope(inside) as T;
  }

  // 3. Last balanced JSON object in stdout (handles log lines printed before JSON)
  const firstBrace = trimmed.indexOf('{');
  const lastBrace = trimmed.lastIndexOf('}');
  if (firstBrace !== -1 && lastBrace > firstBrace) {
    const candidate = tryParse(trimmed.slice(firstBrace, lastBrace + 1));
    if (candidate !== null) return unwrapEnvelope(candidate) as T;
  }

  return null;
}

/**
 * Executes a structured JSON prompt through the requested paid OAuth CLI harness or HTTP endpoint.
 */
async function invokeStructuredHarness<T>(
  provider: HarnessProvider,
  prompt: string,
  schema: Record<string, unknown>,
  options: { model?: string; effort?: 'low' | 'medium' | 'high'; timeoutMs?: number } = {},
): Promise<T> {
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const schemaStr = JSON.stringify(schema);

  if (provider === 'agy') {
    const bin = await resolveBinary('agy');
    if (!bin) throw new Error('未偵測到 agy CLI，請先安裝並執行 agy login');
    const args = [
      '-p',
      '--disable-slash-commands',
      '--output-format',
      'json',
      '--json-schema',
      schemaStr,
      '--effort',
      options.effort ?? 'low',
    ];
    if (options.model) args.push('--model', options.model);
    const { stdout, stderr, exitCode } = await runProcessWithStdin(bin, args, prompt, timeoutMs);
    const parsed = extractStructuredJson<T>(stdout);
    if (parsed) return parsed;
    throw new Error(`agy 回傳非預期格式 (exit ${exitCode}): ${(stderr || stdout).slice(0, 220)}`);
  }

  if (provider === 'claude') {
    const bin = await resolveBinary('claude');
    if (!bin) throw new Error('未偵測到 claude CLI，請先安裝並執行 claude auth login');
    const args = [
      '-p',
      '--safe-mode',
      '--tools',
      '',
      '--no-session-persistence',
      '--output-format',
      'json',
      '--json-schema',
      schemaStr,
      '--effort',
      options.effort ?? 'low',
    ];
    if (options.model) args.push('--model', options.model);
    const { stdout, stderr, exitCode } = await runProcessWithStdin(bin, args, prompt, timeoutMs);
    const parsed = extractStructuredJson<T>(stdout);
    if (parsed) return parsed;
    throw new Error(`claude 回傳非預期格式 (exit ${exitCode}): ${(stderr || stdout).slice(0, 220)}`);
  }

  if (provider === 'codex') {
    const bin = await resolveBinary('codex');
    if (!bin) throw new Error('未偵測到 codex CLI，請先安裝並執行 codex login');
    const workDir = await mkdtemp(join(tmpdir(), 'holdem-codex-'));
    const schemaFile = join(workDir, 'schema.json');
    const outFile = join(workDir, `out-${randomUUID()}.json`);
    try {
      await writeFile(schemaFile, schemaStr, 'utf8');
      const args = [
        'exec',
        '--ephemeral',
        '--skip-git-repo-check',
        '--sandbox',
        'read-only',
        '--output-schema',
        schemaFile,
        '-o',
        outFile,
      ];
      if (options.model) args.push('-m', options.model);
      args.push('-'); // read prompt from stdin

      const { stdout, stderr, exitCode } = await runProcessWithStdin(bin, args, prompt, timeoutMs);
      let fileText = '';
      try {
        fileText = await readFile(outFile, 'utf8');
      } catch {
        // Fallback to stdout if -o wasn't written
      }
      const parsed = extractStructuredJson<T>(fileText || stdout);
      if (parsed) return parsed;
      throw new Error(`codex 回傳非預期格式 (exit ${exitCode}): ${(stderr || stdout).slice(0, 220)}`);
    } finally {
      await rm(workDir, { recursive: true, force: true }).catch(() => {});
    }
  }

  if (provider === 'openai-compat') {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (openAICompatConfig.apiKey) {
        headers.Authorization = `Bearer ${openAICompatConfig.apiKey}`;
      }
      const res = await fetch(`${openAICompatConfig.baseUrl}/chat/completions`, {
        method: 'POST',
        headers,
        signal: controller.signal,
        body: JSON.stringify({
          model: options.model || openAICompatConfig.model,
          temperature: 0.35,
          response_format: { type: 'json_object' },
          messages: [
            {
              role: 'system',
              content: `Return ONLY valid JSON conforming to this schema: ${schemaStr}`,
            },
            { role: 'user', content: prompt },
          ],
        }),
      });
      if (!res.ok) {
        throw new Error(`HTTP ${res.status}: ${(await res.text()).slice(0, 180)}`);
      }
      const data = (await res.json()) as {
        choices?: Array<{ message?: { content?: string } }>;
      };
      const content = data.choices?.[0]?.message?.content ?? '';
      const parsed = extractStructuredJson<T>(content);
      if (parsed) return parsed;
      throw new Error('OpenAI-compatible endpoint returned non-JSON content');
    } finally {
      clearTimeout(timer);
    }
  }

  throw new Error(`Unsupported external provider: ${provider}`);
}

/**
 * Normalizes & clamps any LLM decision into a 100% legal action for the current GameState.
 */
export function sanitizeDecisionToLegal(
  state: GameState,
  seatIndex: number,
  raw: { action?: string; amount?: number; reasoning?: string; tableTalk?: string },
): BotDecision {
  const legal = getLegalActions(state, seatIndex);
  const act = (raw.action ?? '').toLowerCase() as ActionType;
  const reasoning = (raw.reasoning ?? '依據牌面與位置做出標準決策。').trim().slice(0, 320);
  const tableTalk = raw.tableTalk ? raw.tableTalk.trim().slice(0, 120) : undefined;

  if (act === 'check' && legal.canCheck) {
    return { action: 'check', reasoning, tableTalk };
  }
  if (act === 'fold' && legal.canFold) {
    return { action: 'fold', reasoning, tableTalk };
  }
  if (act === 'call' && legal.canCall) {
    return { action: 'call', reasoning, tableTalk };
  }
  if (act === 'all-in') {
    return { action: 'all-in', amount: legal.maxBetOrRaiseTo, reasoning, tableTalk };
  }
  if (act === 'bet' && legal.canBet) {
    const amt = Number.isFinite(raw.amount) ? Number(raw.amount) : legal.minBetOrRaiseTo;
    return {
      action: 'bet',
      amount: Math.max(legal.minBetOrRaiseTo, Math.min(legal.maxBetOrRaiseTo, Math.round(amt))),
      reasoning,
      tableTalk,
    };
  }
  if (act === 'raise' && legal.canRaise) {
    const amt = Number.isFinite(raw.amount) ? Number(raw.amount) : legal.minBetOrRaiseTo;
    return {
      action: 'raise',
      amount: Math.max(legal.minBetOrRaiseTo, Math.min(legal.maxBetOrRaiseTo, Math.round(amt))),
      reasoning,
      tableTalk,
    };
  }

  // Graceful coercion when LLM says "bet" while facing a bet, or "fold" when check is free
  if ((act === 'bet' || act === 'raise') && legal.canRaise) {
    const amt = Number.isFinite(raw.amount) ? Number(raw.amount) : legal.minBetOrRaiseTo;
    return {
      action: 'raise',
      amount: Math.max(legal.minBetOrRaiseTo, Math.min(legal.maxBetOrRaiseTo, Math.round(amt))),
      reasoning,
      tableTalk,
    };
  }
  if ((act === 'bet' || act === 'raise') && legal.canBet) {
    const amt = Number.isFinite(raw.amount) ? Number(raw.amount) : legal.minBetOrRaiseTo;
    return {
      action: 'bet',
      amount: Math.max(legal.minBetOrRaiseTo, Math.min(legal.maxBetOrRaiseTo, Math.round(amt))),
      reasoning,
      tableTalk,
    };
  }
  if (legal.canCheck) return { action: 'check', reasoning, tableTalk };
  if (legal.canCall && act !== 'fold') return { action: 'call', reasoning, tableTalk };
  return { action: 'fold', reasoning, tableTalk };
}

/**
 * Main AI Turn Entrypoint: routes to Built-in GTO Engine or Paid OAuth Harness (`agy`, `claude`, `codex`, `openai-compat`),
 * with automatic guaranteed fallback to Built-in GTO if an external harness errors or times out.
 */
export async function requestAIDecision(
  state: GameState,
  seatIndex: number,
): Promise<HarnessDecisionResult> {
  const start = Date.now();
  const seat = state.seats[seatIndex];
  const provider: HarnessProvider = seat.aiConfig?.provider ?? 'builtin-gto';

  if (provider === 'builtin-gto') {
    const decision = decideWithGtoBot(state, seatIndex);
    return {
      ...decision,
      provider: 'builtin-gto',
      latencyMs: Date.now() - start,
      fallbackUsed: false,
    };
  }

  try {
    const prompt = buildAgentDecisionPrompt(state, seatIndex);
    const raw = await invokeStructuredHarness<{
      action: string;
      amount: number;
      reasoning: string;
      tableTalk: string;
    }>(provider, prompt, POKER_DECISION_JSON_SCHEMA as unknown as Record<string, unknown>, {
      model: seat.aiConfig?.model,
      effort: seat.aiConfig?.effort ?? 'low',
      timeoutMs: seat.aiConfig?.timeoutMs ?? DEFAULT_TIMEOUT_MS,
    });

    const sanitized = sanitizeDecisionToLegal(state, seatIndex, raw);
    return {
      ...sanitized,
      provider,
      latencyMs: Date.now() - start,
      fallbackUsed: false,
    };
  } catch (err) {
    const fallback = decideWithGtoBot(state, seatIndex);
    const errMsg = err instanceof Error ? err.message : String(err);
    return {
      ...fallback,
      reasoning: `${fallback.reasoning}（已自動切換內建 GTO 引擎：${provider} 暫時無回應）`,
      provider,
      latencyMs: Date.now() - start,
      fallbackUsed: true,
      error: errMsg,
    };
  }
}

/**
 * Runs a user-triggered connectivity & OAuth health test against a specific harness.
 */
export async function testHarnessPing(
  provider: HarnessProvider,
  model?: string,
): Promise<{ ok: boolean; provider: HarnessProvider; latencyMs: number; message: string }> {
  const start = Date.now();
  if (provider === 'builtin-gto') {
    return {
      ok: true,
      provider,
      latencyMs: 1,
      message: 'Built-in GTO Math Engine 運作正常（零延遲）。',
    };
  }

  const pingSchema = {
    type: 'object',
    additionalProperties: false,
    required: ['status', 'reply'],
    properties: {
      status: { type: 'string', enum: ['ok'] },
      reply: { type: 'string' },
    },
  };

  try {
    const res = await invokeStructuredHarness<{ status: string; reply: string }>(
      provider,
      'You are testing a Texas Holdem AI agent harness connection. Return {"status":"ok","reply":"已連線，準備上桌！"} in JSON.',
      pingSchema,
      { model, effort: 'low', timeoutMs: 25_000 },
    );
    return {
      ok: true,
      provider,
      latencyMs: Date.now() - start,
      message: `${provider} OAuth 連線成功：${res.reply || 'OK'}`,
    };
  } catch (err) {
    return {
      ok: false,
      provider,
      latencyMs: Date.now() - start,
      message: err instanceof Error ? err.message : String(err),
    };
  }
}

/**
 * Generates an in-depth post-hand coaching report using either a paid OAuth harness
 * (`agy` / `claude` / `codex`) or the built-in quantitative coach.
 */
export async function requestDeepCoachReview(
  summary: HandSummary,
  heroHud: SeatHUDStats,
  provider: HarnessProvider = 'builtin-gto',
  model?: string,
): Promise<CoachReviewResult> {
  const start = Date.now();

  const buildBuiltinReview = (fallbackUsed: boolean, error?: string): CoachReviewResult => {
    const mistakes = summary.heroAudits
      .filter((a) => a.grade === 'inaccuracy' || a.grade === 'mistake' || a.grade === 'blunder')
      .map(
        (a) =>
          `[${a.street.toUpperCase()}] 你選擇 ${a.heroAction.toUpperCase()}，但 GTO 建議 ${a.recommendedAction.toUpperCase()}（估計 EV 損失 ${a.evLossBb} BB）：${a.explanationZh}`,
      );
    const goods = summary.heroAudits
      .filter((a) => a.grade === 'optimal' || a.grade === 'good')
      .map(
        (a) =>
          `[${a.street.toUpperCase()}] ${a.heroAction.toUpperCase()} 決策精準（勝率 ${a.equityPct}% vs 底池賠率 ${a.potOddsPct}%）。`,
      );

    let overallGrade: CoachReviewResult['overallGrade'] = 'A';
    if (summary.totalEvLossBb <= 0.3) overallGrade = 'S';
    else if (summary.totalEvLossBb <= 1.0) overallGrade = 'A';
    else if (summary.totalEvLossBb <= 2.5) overallGrade = 'B';
    else if (summary.totalEvLossBb <= 5.0) overallGrade = 'C';
    else overallGrade = 'D';

    return {
      provider,
      latencyMs: Date.now() - start,
      fallbackUsed,
      headline:
        mistakes.length === 0
          ? `第 #${summary.handNumber} 手執行非常扎實！總估計 EV 損失僅 ${summary.totalEvLossBb} BB。`
          : `第 #${summary.handNumber} 手發現 ${mistakes.length} 處可優化決策，累計 EV 損失約 ${summary.totalEvLossBb} BB。`,
      overallGrade,
      keyMistakes:
        mistakes.length > 0 ? mistakes : ['本手牌未出現明顯負 EV 失誤，繼續保持位置與賠率紀律！'],
      whatYouDidWell:
        goods.length > 0 ? goods : ['能勇敢檢視每一街的底池賠率與範圍，就是邁向盈利玩家的第一步。'],
      actionableDrill:
        mistakes.length > 0
          ? '實戰提醒：每次跟注前先花 3 秒心算「需要投入 / (底池 + 需投入)」，若低於自身勝率與聽牌二四法則再跟注。'
          : '實戰提醒：接下來可以試著關閉「即時教練提示」進入實戰模式，檢驗自己的獨立計算能力！',
      error,
    };
  };

  if (provider === 'builtin-gto') {
    return buildBuiltinReview(false);
  }

  try {
    const prompt = buildDeepCoachPrompt(summary, heroHud);
    const raw = await invokeStructuredHarness<{
      headline: string;
      overallGrade: 'S' | 'A' | 'B' | 'C' | 'D';
      keyMistakes: string[];
      whatYouDidWell: string[];
      actionableDrill: string;
    }>(provider, prompt, COACH_REVIEW_JSON_SCHEMA as unknown as Record<string, unknown>, {
      model,
      effort: 'medium',
      timeoutMs: 45_000,
    });

    return {
      provider,
      latencyMs: Date.now() - start,
      fallbackUsed: false,
      headline: raw.headline || `第 #${summary.handNumber} 手 AI 深度復盤完成`,
      overallGrade: raw.overallGrade || 'B',
      keyMistakes: Array.isArray(raw.keyMistakes) ? raw.keyMistakes : [],
      whatYouDidWell: Array.isArray(raw.whatYouDidWell) ? raw.whatYouDidWell : [],
      actionableDrill: raw.actionableDrill || '持續留意位置優勢與底池賠率。',
    };
  } catch (err) {
    return buildBuiltinReview(true, err instanceof Error ? err.message : String(err));
  }
}
