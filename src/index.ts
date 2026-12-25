import { GameRoom } from './game-room.ts';
import { generateRoomCode, normalizeRoomCode, sanitizeConfig } from './rules.ts';
import type { Env, RoomConfig } from './types.ts';

export { GameRoom };

const MAX_CREATE_ATTEMPTS = 6;

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    const { pathname } = url;

    // Health check
    if (pathname === '/api/health') {
      return Response.json({ ok: true, service: 'roll-and-stake' });
    }

    // Create a new room
    if (pathname === '/api/rooms' && request.method === 'POST') {
      let body: { config?: Partial<RoomConfig>; hostToken?: string } | null = null;
      try {
        body = (await request.json()) as { config?: Partial<RoomConfig>; hostToken?: string } | null;
      } catch {
        return Response.json({ error: 'Invalid JSON body' }, { status: 400 });
      }
      if (!body || typeof body !== 'object') {
        return Response.json({ error: 'Invalid JSON body' }, { status: 400 });
      }

      const config = sanitizeConfig(body.config);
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
          body: JSON.stringify({ code, config, hostToken }),
        });

        if (res.ok) {
          return Response.json({ code, config }, { status: 201 });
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

    // WebSocket endpoint: GET /api/rooms/:code/ws
    const wsMatch = pathname.match(/^\/api\/rooms\/([^/]+)\/ws$/);
    if (wsMatch && request.method === 'GET') {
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

    // Fall back to static assets
    return env.ASSETS.fetch(request);
  },
} satisfies ExportedHandler<Env>;
