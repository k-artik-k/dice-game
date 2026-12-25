import { DurableObject } from 'cloudflare:workers';
import type { Env, PublicRoomListing } from './types.ts';

const DIR_KEY = 'rooms';
const STALE_MS = 3 * 60 * 60 * 1000;

export class RoomDirectory extends DurableObject<Env> {
  private rooms: Record<string, PublicRoomListing> = {};
  private loaded = false;

  private async ensureLoaded(): Promise<void> {
    if (!this.loaded) {
      this.rooms = (await this.ctx.storage.get<Record<string, PublicRoomListing>>(DIR_KEY)) ?? {};
      this.loaded = true;
    }
  }

  private async pruneAndSave(): Promise<void> {
    const cutoff = Date.now() - STALE_MS;
    for (const [code, item] of Object.entries(this.rooms)) {
      if (item.createdAt < cutoff || item.phase === 'ENDED') {
        delete this.rooms[code];
      }
    }
    await this.ctx.storage.put(DIR_KEY, this.rooms);
  }

  async fetch(request: Request): Promise<Response> {
    await this.ensureLoaded();
    const url = new URL(request.url);

    if (request.method === 'GET' && url.pathname === '/list') {
      const cutoff = Date.now() - STALE_MS;
      const list = Object.values(this.rooms)
        .filter(r => r.createdAt >= cutoff && r.phase !== 'ENDED')
        .sort((a, b) => b.createdAt - a.createdAt)
        .slice(0, 40);
      return Response.json({ rooms: list });
    }

    if (request.method === 'POST' && url.pathname === '/upsert') {
      const body = (await request.json().catch(() => null)) as PublicRoomListing | null;
      if (!body || typeof body.code !== 'string' || !/^[A-Z2-9]{6}$/.test(body.code)) {
        return Response.json({ error: 'Invalid room listing' }, { status: 400 });
      }
      if (body.phase === 'ENDED') {
        delete this.rooms[body.code];
      } else {
        this.rooms[body.code] = body;
      }
      await this.pruneAndSave();
      return Response.json({ ok: true });
    }

    if (request.method === 'DELETE' && url.pathname.startsWith('/room/')) {
      const code = url.pathname.slice('/room/'.length).toUpperCase();
      if (code in this.rooms) {
        delete this.rooms[code];
        await this.ctx.storage.put(DIR_KEY, this.rooms);
      }
      return Response.json({ ok: true });
    }

    return new Response('Not Found', { status: 404 });
  }
}
