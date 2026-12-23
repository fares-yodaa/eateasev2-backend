import { createApp } from './app.js';
import { config } from './config.js';
import { pool } from './db.js';

const app = createApp();

const onVercel = process.env.VERCEL === '1';

if (!onVercel && config.env !== 'test') {
  const server = app.listen(config.port, () =>
    console.log('EatEase API listening on http://localhost:' + config.port),
  );
  const shutdown = () => server.close(() => pool.end().then(() => process.exit(0)));
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}

export default app;