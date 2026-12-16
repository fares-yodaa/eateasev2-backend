import { Router } from 'express';
import { z } from 'zod';
import { authenticate } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import { searchMeals, randomMeals, lookupMeal } from '../services/mealdb.js';
import { notFound, HttpError } from '../utils/httpError.js';

// Proxy to the third-party recipe API (keeps keys on the server, adds caching + fallback)
const router = Router();
router.use(authenticate);

router.get('/meals/search', validate({ query: z.object({ q: z.string().trim().min(2, 'Type at least 2 letters').max(60) }) }), async (req, res) => {
  res.json(await searchMeals(req.validQuery.q));
});

router.get('/meals/random', async (_req, res) => {
  res.json(await randomMeals(6));
});

router.get('/meals/:id', validate({ params: z.object({ id: z.string().regex(/^\d{3,10}$/) }) }), async (req, res) => {
  let meal;
  try {
    meal = await lookupMeal(req.params.id);
  } catch (err) {
    throw new HttpError(502, 'Recipe service unavailable: ' + err.message);
  }
  if (!meal) throw notFound('Recipe');
  res.json({ meal });
});

export default router;
