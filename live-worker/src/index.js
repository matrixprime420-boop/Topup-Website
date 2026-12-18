export class LiveHub {
  constructor(state, env) {
    this.state = state;
    this.env = env;
  }

  async fetch(request) {
    const url = new URL(request.url);
    if (url.pathname === '/broadcast' && request.method === 'POST') {
      const supplied = request.headers.get('x-fricaa-internal') || '';
      if (!this.env.LIVE_INTERNAL_SECRET || supplied !== this.env.LIVE_INTERNAL_SECRET) {
        return new Response('Forbidden', { status: 403 });
      }
      let event;
      try { event = await request.json(); } catch { return new Response('Invalid event', { status: 400 }); }
      const payload = JSON.stringify(event);
      let delivered = 0;
      for (const socket of this.state.getWebSockets()) {
        try { socket.send(payload); delivered++; } catch { try { socket.close(1011, 'Broadcast failed'); } catch {} }
      }
      return Response.json({ ok: true, delivered });
    }

    if (url.pathname === '/connect' && request.headers.get('Upgrade')?.toLowerCase() === 'websocket') {
      const userId = request.headers.get('x-fricaa-user-id');
      const role = request.headers.get('x-fricaa-role') || 'user';
      const channel = url.searchParams.get('channel') || '';
      if (!userId || !channel) return new Response('Unauthorized', { status: 401 });
      const pair = new WebSocketPair();
      const client = pair[0];
      const server = pair[1];
      this.state.acceptWebSocket(server, ['members']);
      server.serializeAttachment({ userId, role, channel, connectedAt: Date.now() });
      server.send(JSON.stringify({ type: 'connected', channel, at: new Date().toISOString() }));
      return new Response(null, { status: 101, webSocket: client });
    }

    return new Response('Not found', { status: 404 });
  }

  async webSocketMessage(socket, message) {
    // Client sockets are intentionally not allowed to broadcast arbitrary content.
    // Chat messages must pass the authenticated Pages Function and be written to D1 first.
    if (typeof message !== 'string' || message.length > 500) {
      try { socket.close(1009, 'Message too large'); } catch {}
      return;
    }
    let payload;
    try { payload = JSON.parse(message); } catch { return; }
    if (payload?.type === 'ping') {
      try { socket.send(JSON.stringify({ type: 'pong', at: Date.now() })); } catch {}
    }
  }

  async webSocketClose(socket, code, reason, wasClean) {
    try { socket.close(code, reason || 'Connection closed'); } catch {}
  }

  async webSocketError(socket) {
    try { socket.close(1011, 'WebSocket error'); } catch {}
  }
}

export default {
  async fetch() {
    return new Response('Fricaa live hub is private. Connect through the Fricaa website.', {
      status: 404,
      headers: { 'content-type': 'text/plain; charset=utf-8' },
    });
  },
};
