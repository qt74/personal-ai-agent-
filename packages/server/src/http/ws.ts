import type { FastifyInstance } from 'fastify';
import type { ServerEvent } from '@ai-os/shared';
import { log } from '../logger.js';
import { subscribe } from '../core/bus.js';
import { isAuthorised } from './auth.js';
import { snapshot } from './snapshot.js';

/**
 * Real-time event stream. Clients receive a full snapshot on connect, then
 * incremental events — so the office never polls the model or the API for
 * status, and animation costs nothing.
 */
export function registerWebSocket(app: FastifyInstance): void {
  const sockets = new Set<{ send: (data: string) => void }>();

  subscribe((event: ServerEvent) => {
    const payload = JSON.stringify(event);
    for (const socket of sockets) {
      try {
        socket.send(payload);
      } catch {
        sockets.delete(socket);
      }
    }
  });

  app.get('/ws', { websocket: true }, (connection, req) => {
    if (!isAuthorised(req)) {
      connection.close(4401, 'unauthorized');
      return;
    }

    sockets.add(connection);
    log.debug(`websocket connected (${sockets.size} open)`);
    connection.send(JSON.stringify({ type: 'snapshot', data: snapshot() }));

    // Keep the link alive through proxies without any model involvement.
    const ping = setInterval(() => {
      try {
        connection.ping?.();
      } catch {
        /* closed */
      }
    }, 30_000);
    ping.unref?.();

    connection.on('close', () => {
      clearInterval(ping);
      sockets.delete(connection);
      log.debug(`websocket closed (${sockets.size} open)`);
    });
    connection.on('error', () => {
      clearInterval(ping);
      sockets.delete(connection);
    });
  });
}
