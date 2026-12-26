import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import morgan from 'morgan';
import { config } from './config.js';
import { pool, query } from './db.js';
import authRoutes from './routes/auth.js';
import preferenceRoutes from './routes/preferences.js';
import planRoutes from './routes/plans.js';
import supermarketRoutes from './routes/supermarkets.js';
import myStoreRoutes from './routes/myStore.js';
import ingredientRoutes from './routes/ingredients.js';
import recipeRoutes from './routes/recipes.js';
import externalRoutes from './routes/external.js';
import favoriteRoutes from './routes/favorites.js';
import kitchenRoutes from './routes/kitchen.js';
import spendingRoutes from './routes/spending.js';
import adminRoutes from './routes/admin.js';
import { notFoundHandler, errorHandler } from './middleware/errors.js';

export function createApp() {
  const app = express();
  if (process.env.VERCEL === '1') app.set('trust proxy', 1); // so rate limits count each visitor, not Vercel's proxy
  app.use(helmet());
  app.use(cors({ origin: config.corsOrigin, exposedHeaders: ['Location', 'Content-Disposition'] }));
  app.use(express.json({ limit: '100kb' }));
  if (config.env !== 'test') app.use(morgan('dev'));

  app.get('/api/health', async (_req, res) => {
    await query('SELECT 1');
    res.json({ status: 'ok', time: new Date().toISOString() });
  });

  app.use('/api/auth', authRoutes);
  app.use('/api/preferences', preferenceRoutes);
  app.use('/api/plans', planRoutes);
  app.use('/api/supermarkets', supermarketRoutes);
  app.use('/api/my-store', myStoreRoutes);
  app.use('/api/ingredients', ingredientRoutes);
  app.use('/api/recipes', recipeRoutes);
  app.use('/api/external', externalRoutes);
  app.use('/api/favorites', favoriteRoutes);
  app.use('/api/kitchen', kitchenRoutes);
  app.use('/api/spending', spendingRoutes);
  app.use('/api/admin', adminRoutes);

  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}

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
