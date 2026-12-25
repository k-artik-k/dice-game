import { GameRoom } from './game-room.ts';
import { RoomDirectory } from './room-directory.ts';
import { generateRoomCode, normalizeRoomCode, sanitizeConfig } from './rules.ts';
import type { Env, RoomConfig } from './types.ts';

export { GameRoom, RoomDirectory };

const MAX_CREATE_ATTEMPTS = 6;
const CREATE_WINDOW_MS = 60_000;
const CREATE_LIMIT_PER_IP = 12;
const createRateMap = new Map<string, number[]>();

function checkCreateRateLimit(ip: string): boolean {
  const now = Date.now();
  const cutoff = now - CREATE_WINDOW_MS;
  const recent = (createRateMap.get(ip) ?? []).filter(t => t > cutoff);
  if (recent.length >= CREATE_LIMIT_PER_IP) {
    createRateMap.set(ip, recent);
    return false;
  }
  recent.push(now);
  createRateMap.set(ip, recent);
  if (createRateMap.size > 500) {
    for (const [k, ts] of createRateMap.entries()) {
      const kept = ts.filter(t => t > cutoff);
      if (kept.length === 0) createRateMap.delete(k);
      else createRateMap.set(k, kept);
    }
  }
  return true;
}

const APP_ROUTE_PATTERNS = [
  /^\/$/,
  /^\/rooms\/?$/,
  /^\/create\/?$/,
  /^\/rules\/?$/,
  /^\/play\/[A-Za-z0-9]{4,8}\/?$/,
  /^\/error\/(404|500|offline|not-found|full|expired)\/?$/,
];

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    try {
      const url = new URL(request.url);
      const { pathname } = url;

      if (pathname === '/api/health') {
        return Response.json({ ok: true, service: 'dice-game' });
      }

      // List public active rooms
      if (pathname === '/api/rooms' && request.method === 'GET') {
        const dir = env.ROOM_DIRECTORY.get(env.ROOM_DIRECTORY.idFromName('global'));
        return dir.fetch('https://dir.internal/list');
      }

      // Create a new room
      if (pathname === '/api/rooms' && request.method === 'POST') {
        const ip = request.headers.get('CF-Connecting-IP') || 'local';
        if (!checkCreateRateLimit(ip)) {
          return Response.json({ error: 'Too many rooms created. Please wait a minute.' }, { status: 429 });
        }
        let body: { config?: Partial<RoomConfig> & { pin?: string }; hostToken?: string } | null = null;
        try {
          body = (await request.json()) as { config?: Partial<RoomConfig> & { pin?: string }; hostToken?: string } | null;
        } catch {
          return Response.json({ error: 'Invalid JSON body' }, { status: 400 });
        }
        if (!body || typeof body !== 'object') {
          return Response.json({ error: 'Invalid JSON body' }, { status: 400 });
        }

        const config = sanitizeConfig(body.config);
        const rawPin = typeof body.config?.pin === 'string' ? body.config.pin.trim() : undefined;
        const hostToken =
          typeof body.hostToken === 'string' && body.hostToken.trim().length >= 16
            ? body.hostToken.trim().slice(0, 128)
            : crypto.randomUUID();

        for (let attempt = 0; attempt < MAX_CREATE_ATTEMPTS; attempt++) {
          const code = generateRoomCode();
          const stub = env.GAME_ROOM.get(env.GAME_ROOM.idFromName(code));
          const res = await stub.fetch('https://room.internal/init', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ code, config: { ...config, pin: rawPin }, hostToken }),
          });

          if (res.ok) {
            const payload = (await res.json()) as { code: string; config: RoomConfig };
            return Response.json({ code: payload.code, config: payload.config }, { status: 201 });
          }
          if (res.status !== 409) {
            return Response.json({ error: 'Could not initialize room' }, { status: 500 });
          }
        }
        return Response.json({ error: 'Unable to allocate room code, please retry' }, { status: 503 });
      }

      // Room summary: GET /api/rooms/:code
      const summaryMatch = pathname.match(/^\/api\/rooms\/([^/]+)$/);
      if (summaryMatch && request.method === 'GET') {
        const code = normalizeRoomCode(summaryMatch[1]);
        if (!code) {
          return Response.json({ exists: false, code: summaryMatch[1].toUpperCase(), error: 'Invalid code format' }, { status: 400 });
        }
        const stub = env.GAME_ROOM.get(env.GAME_ROOM.idFromName(code));
        return stub.fetch(`https://room.internal/summary?code=${code}`);
      }

      // WebSocket endpoint: GET /api/rooms/:code/ws (Origin check prevents CSWSH)
      const wsMatch = pathname.match(/^\/api\/rooms\/([^/]+)\/ws$/);
      if (wsMatch && request.method === 'GET') {
        const origin = request.headers.get('Origin');
        if (origin && origin !== url.origin) {
          return new Response('Forbidden origin', { status: 403 });
        }
        const code = normalizeRoomCode(wsMatch[1]);
        if (!code) {
          return Response.json({ error: 'Invalid room code' }, { status: 400 });
        }
        const stub = env.GAME_ROOM.get(env.GAME_ROOM.idFromName(code));
        return stub.fetch('https://room.internal/ws', {
          method: 'GET',
          headers: request.headers,
        });
      }

      if (pathname.startsWith('/api/')) {
        return Response.json({ error: 'Endpoint not found' }, { status: 404 });
      }

      // Serve static files first when they exist
      const assetRes = await env.ASSETS.fetch(request);
      if (assetRes.status !== 404) {
        return assetRes;
      }

      // SPA fallback for known app routes (returns index.html with 200)
      const isAppRoute = APP_ROUTE_PATTERNS.some(re => re.test(pathname));
      const indexUrl = new URL('/index.html', url.origin);
      const indexRes = await env.ASSETS.fetch(new Request(indexUrl, { method: 'GET' }));
      if (isAppRoute && indexRes.ok) {
        return new Response(indexRes.body, {
          status: 200,
          headers: { 'Content-Type': 'text/html; charset=utf-8' },
        });
      }

      // Unknown path -> serve SPA shell with real HTTP 404 so our custom 404 page renders
      if (indexRes.ok) {
        return new Response(indexRes.body, {
          status: 404,
          headers: { 'Content-Type': 'text/html; charset=utf-8' },
        });
      }

      return new Response('Not Found', { status: 404 });
    } catch {
      return Response.json({ error: 'Internal server error' }, { status: 500 });
    }
  },
} satisfies ExportedHandler<Env>;
