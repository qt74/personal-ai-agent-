import { existsSync } from 'node:fs';
import Fastify from 'fastify';
import cors from '@fastify/cors';
import websocket from '@fastify/websocket';
import fastifyStatic from '@fastify/static';
import { config } from './config.js';
import { log } from './logger.js';
import { closeDb, getDb } from './db/index.js';
import { recordActivity } from './core/bus.js';
import { openOffice, seedEmployees } from './core/employees.js';
import { publishHealth } from './core/health.js';
import { seedDefaultRoutines, startScheduler, stopScheduler, tick } from './core/scheduler.js';
import { emergencyStopped } from './core/state.js';
import { drainQueue } from './agents/runtime.js';
import { registerRoutes } from './http/routes.js';
import { registerWebSocket } from './http/ws.js';

async function main(): Promise<void> {
  getDb();
  seedEmployees();
  seedDefaultRoutines();

  if (emergencyStopped()) {
    log.warn('emergency stop is engaged from a previous session — nothing will run');
  } else {
    openOffice();
  }

  const app = Fastify({
    logger: false,
    bodyLimit: 2 * 1024 * 1024,
    trustProxy: true,
  });

  await app.register(cors, {
    origin: config.corsOrigin === '*' ? true : config.corsOrigin.split(','),
    credentials: true,
  });
  await app.register(websocket, { options: { maxPayload: 1 * 1024 * 1024 } });

  // A DELETE that declares application/json and sends no body is a perfectly
  // ordinary request — most HTTP clients set the header once for the whole
  // session. Treat an empty body as an empty object instead of a 400.
  app.addContentTypeParser(
    'application/json',
    { parseAs: 'string' },
    (_req, body: string, done) => {
      const text = body.trim();
      if (text.length === 0) return done(null, {});
      try {
        done(null, JSON.parse(text));
      } catch (err) {
        done(err as Error, undefined);
      }
    },
  );

  registerRoutes(app);
  registerWebSocket(app);

  // Serve the built PWA from the same origin, so the iPhone needs one URL.
  if (config.serveWeb && existsSync(config.webDist)) {
    await app.register(fastifyStatic, { root: config.webDist, wildcard: false });
    app.setNotFoundHandler(async (req, reply) => {
      if (req.url.startsWith('/api') || req.url.startsWith('/ws')) {
        return reply.code(404).send({ error: 'not found' });
      }
      return reply.sendFile('index.html');
    });
    log.info(`serving web client from ${config.webDist}`);
  } else if (config.serveWeb) {
    log.warn(`web client not built yet (${config.webDist}) — API only`);
  }

  await app.listen({ host: config.host, port: config.port });
  log.info(`Personal AI OS listening on http://${config.host}:${config.port}`);
  log.info(`timezone ${config.timezone} · reporting in QAR · mode default ${config.defaultMode}`);
  if (config.simulated) {
    log.warn('no ANTHROPIC_API_KEY: rules and connectors run for real, model work is simulated');
  }
  if (config.authRequired) {
    log.info(`access token: ${config.accessToken.slice(0, 6)}… (full value in ${config.dataDir}/access-token)`);
  }

  recordActivity({
    kind: 'system',
    text: {
      en: 'Cloud backend started. The office runs whether or not your computer is on.',
      ar: 'بدأ التشغيل السحابي. المكتب يعمل سواء كان حاسبك مشغّلاً أم لا.',
    },
    path: 'system',
  });

  // First pass immediately, then on the scheduler's cadence.
  tick();
  void drainQueue().catch((err) => log.error('initial drain failed', String(err)));
  startScheduler(() => drainQueue());
  publishHealth();

  const shutdown = async (signal: string): Promise<void> => {
    log.info(`${signal} received, shutting down`);
    stopScheduler();
    try {
      await app.close();
    } finally {
      closeDb();
      process.exit(0);
    }
  };
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('SIGINT', () => void shutdown('SIGINT'));
}

main().catch((err) => {
  log.error('fatal startup error', err instanceof Error ? err.stack : String(err));
  process.exit(1);
});
