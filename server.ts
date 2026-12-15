import 'dotenv/config';
import express from 'express';
import fs from 'fs';
import http from 'http';
import path from 'path';
import { validateSessionSecretConfig } from './server/auth.ts';
import {
  isInProcessSchedulerDisabled,
  startAutomationScheduler,
  stopAutomationScheduler,
} from './server/automation.ts';
import { ensureFirstAdminBootstrap } from './server/bootstrap.ts';
import { closeDb, initializeSchema } from './server/db.ts';
import { apiRouter } from './server/routes.ts';
import { seedInitialData } from './server/seed.ts';

async function startServer() {
  const PORT = Number(process.env.PORT || 3000);
  validateSessionSecretConfig();
  await initializeSchema();
  await seedInitialData();
  await ensureFirstAdminBootstrap({ port: PORT });

  const app = express();
  app.set('trust proxy', 1);
  const httpServer = http.createServer(app);

  app.use((_req, res, next) => {
    res.setHeader('Referrer-Policy', 'no-referrer');
    next();
  });
  app.use(express.json({ limit: '2mb' }));
  app.use((err: unknown, _req: express.Request, res: express.Response, next: express.NextFunction) => {
    if (err instanceof SyntaxError && 'body' in (err as unknown as Record<string, unknown>)) {
      res.status(400).json({ error: 'Invalid JSON request body.' });
      return;
    }
    next(err);
  });

  app.use('/api', apiRouter);

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const hmrDisabled = process.env.DISABLE_HMR === 'true';
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: !hmrDisabled,
        ws: { server: httpServer },
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(process.cwd(), 'dist');
    if (fs.existsSync(distPath)) {
      app.use(express.static(distPath));
      app.get('*', (_req, res) => {
        res.sendFile(path.join(distPath, 'index.html'));
      });
    }
  }

  let shuttingDown = false;
  const shutdown = async (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`[PropRent] Received ${signal}. Stopping automation scheduler, HTTP server, and database...`);
    setTimeout(() => process.exit(0), 5000).unref();
    await stopAutomationScheduler();
    await new Promise<void>((resolve) => {
      httpServer.close(() => resolve());
    });
    await closeDb();
    process.exit(0);
  };

  process.once('SIGINT', () => {
    void shutdown('SIGINT');
  });
  process.once('SIGTERM', () => {
    void shutdown('SIGTERM');
  });

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`PropRent server listening on http://0.0.0.0:${PORT}`);
    if (isInProcessSchedulerDisabled()) {
      console.log('[PropRent Automation] In-process scheduler disabled via DISABLE_IN_PROCESS_SCHEDULER.');
    } else {
      startAutomationScheduler();
    }
  });
}

startServer().catch((err) => {
  console.error('Failed to start PropRent server:', err);
  process.exit(1);
});
