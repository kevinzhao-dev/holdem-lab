import { readFile } from 'node:fs/promises';
import { createServer as createHttpServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { extname, join, normalize, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  getOpenAICompatConfig,
  probeAllHarnesses,
  setOpenAICompatConfig,
  testHarnessPing,
} from '../ai/harnesses.ts';
import type { ActionType, GameMode, HarnessProvider, PersonaId } from '../engine/types.ts';
import { GameSessionManager } from './sessionStore.ts';

const __dirname = fileURLToPath(new URL('.', import.meta.url));
const PUBLIC_DIR = resolve(__dirname, '../../public');

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};

function sendJson(res: ServerResponse, status: number, payload: unknown): void {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

async function readJsonBody<T>(req: IncomingMessage): Promise<T> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buf.length;
    if (total > 1_048_576) {
      throw new Error('Request payload too large');
    }
    chunks.push(buf);
  }
  const raw = Buffer.concat(chunks).toString('utf8').trim();
  if (!raw) return {} as T;
  return JSON.parse(raw) as T;
}

export function createRequestHandler(session = new GameSessionManager('cash-6max')) {
  return async (req: IncomingMessage, res: ServerResponse) => {
    const url = new URL(req.url ?? '/', 'http://localhost');
    const path = url.pathname;
    const method = req.method ?? 'GET';

    try {
      // ==================== REST API ====================
      if (path === '/api/state' && method === 'GET') {
        return sendJson(res, 200, session.getClientView());
      }

      if (path === '/api/game/new' && method === 'POST') {
        const body = await readJsonBody<{ mode?: GameMode }>(req);
        const mode: GameMode =
          body.mode === 'heads-up' || body.mode === 'sng-6max' ? body.mode : 'cash-6max';
        session.resetGame(mode);
        session.dealNextHand();
        return sendJson(res, 200, session.getClientView());
      }

      if (path === '/api/hand/start' && method === 'POST') {
        session.dealNextHand();
        return sendJson(res, 200, session.getClientView());
      }

      if (path === '/api/hand/scenario' && method === 'POST') {
        const body = await readJsonBody<{ scenarioId?: string }>(req);
        if (!body.scenarioId) {
          return sendJson(res, 400, { error: 'Missing scenarioId' });
        }
        session.loadScenario(body.scenarioId);
        return sendJson(res, 200, session.getClientView());
      }

      if (path === '/api/hand/action' && method === 'POST') {
        const body = await readJsonBody<{ action?: ActionType; amount?: number }>(req);
        if (!body.action) {
          return sendJson(res, 400, { error: 'Missing action' });
        }
        const result = session.applyHeroAction(body.action, body.amount);
        return sendJson(res, 200, {
          state: session.getClientView(),
          handSummary: result.handSummary ?? null,
          audit: result.audit ?? null,
        });
      }

      if (path === '/api/hand/step-ai' && method === 'POST') {
        const result = await session.stepSingleAITurn();
        return sendJson(res, 200, {
          acted: result.acted,
          thinkMs: result.thinkMs ?? 0,
          state: session.getClientView(),
          handSummary: result.handSummary ?? null,
        });
      }

      if (path === '/api/config/reaction' && method === 'POST') {
        const body = await readJsonBody<{ minMs?: number; maxMs?: number }>(req);
        session.setReactionRange(body.minMs, body.maxMs);
        return sendJson(res, 200, session.getClientView());
      }

      if (path === '/api/config/coach' && method === 'POST') {
        const body = await readJsonBody<{ enabled?: boolean }>(req);
        session.setCoachMode(Boolean(body.enabled));
        return sendJson(res, 200, session.getClientView());
      }

      if (path === '/api/seats/update' && method === 'POST') {
        const body = await readJsonBody<{
          seatIndex?: number;
          name?: string;
          provider?: HarnessProvider;
          persona?: PersonaId;
          model?: string;
          effort?: 'low' | 'medium' | 'high';
        }>(req);
        if (typeof body.seatIndex !== 'number') {
          return sendJson(res, 400, { error: 'Missing seatIndex' });
        }
        session.updateSeatConfig(body.seatIndex, body);
        return sendJson(res, 200, session.getClientView());
      }

      if (path === '/api/harnesses' && method === 'GET') {
        const harnesses = await probeAllHarnesses();
        return sendJson(res, 200, {
          harnesses,
          openaiCompat: getOpenAICompatConfig(),
        });
      }

      if (path === '/api/harnesses/openai-config' && method === 'POST') {
        const body = await readJsonBody<{ baseUrl?: string; apiKey?: string; model?: string }>(req);
        setOpenAICompatConfig(body);
        return sendJson(res, 200, {
          ok: true,
          openaiCompat: getOpenAICompatConfig(),
        });
      }

      if (path === '/api/harnesses/test' && method === 'POST') {
        const body = await readJsonBody<{ provider?: HarnessProvider; model?: string }>(req);
        if (!body.provider) {
          return sendJson(res, 400, { error: 'Missing provider' });
        }
        const ping = await testHarnessPing(body.provider, body.model);
        return sendJson(res, 200, ping);
      }

      if (path === '/api/coach/review' && method === 'POST') {
        const body = await readJsonBody<{
          handNumber?: number;
          provider?: HarnessProvider;
          model?: string;
        }>(req);
        const review = await session.generateCoachReview(
          body.handNumber,
          body.provider ?? 'builtin-gto',
          body.model,
        );
        return sendJson(res, 200, review);
      }

      if (path === '/api/export/history' && method === 'GET') {
        return sendJson(res, 200, {
          exportedAt: new Date().toISOString(),
          sessionId: session.state.sessionId,
          hands: session.handHistory,
        });
      }

      // ==================== STATIC WEB ASSETS ====================
      if (method === 'GET') {
        const cleanPath = path === '/' ? 'index.html' : path.replace(/^\/+/, '');
        const safeRel = normalize(cleanPath).replace(/^(\.\.(\/|\\|$))+/, '');
        const absPath = resolve(join(PUBLIC_DIR, safeRel));
        if (!absPath.startsWith(PUBLIC_DIR)) {
          res.writeHead(403);
          res.end('Forbidden');
          return;
        }
        try {
          const content = await readFile(absPath);
          const mime = MIME_TYPES[extname(absPath)] ?? 'application/octet-stream';
          res.writeHead(200, { 'Content-Type': mime });
          res.end(content);
          return;
        } catch {
          res.writeHead(404);
          res.end('Not Found');
          return;
        }
      }

      sendJson(res, 404, { error: 'Not Found' });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      sendJson(res, 400, { error: msg });
    }
  };
}

export function createAppServer(session = new GameSessionManager('cash-6max')) {
  const handler = createRequestHandler(session);
  const server = createHttpServer(handler);
  return { server, session, handler };
}

// Start server directly if executed as main module
const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const port = Number(process.env.PORT ?? 3456);
  const host = process.env.HOST ?? '127.0.0.1';
  const { server } = createAppServer();
  server.listen(port, host, () => {
    console.log('');
    console.log('  ♠ ♥ ♦ ♣  HoldemLab — AI Texas Hold\'em Training & Agent Harness Arena');
    console.log(`  ➜  Local Web UI : http://${host}:${port}`);
    console.log('  ➜  AI Harnesses : Antigravity (agy) · Claude Code (claude) · Codex (codex) · Built-in GTO');
    console.log('  ➜  Press Ctrl+C to stop');
    console.log('');
  });
}
