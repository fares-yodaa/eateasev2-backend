import { Router } from 'express';
import { z } from 'zod';
import { query } from '../db.js';
import { authenticate, authorize } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import { notFound } from '../utils/httpError.js';

const router = Router();
router.use(authenticate, authorize('shopper'));
const idParams = z.object({ recipeId: z.coerce.number().int().positive() });

router.get('/', async (req, res) => {
  const { rows } = await query('SELECT r.id, r.title, r.cuisine, r.prep_minutes, r.meal_type, f.created_at FROM favorites f JOIN recipes r ON r.id = f.recipe_id WHERE f.user_id = $1 ORDER BY f.created_at DESC', [req.user.id]);
  res.json({ favorites: rows.map((r) => ({ id: r.id, title: r.title, cuisine: r.cuisine, prepMinutes: r.prep_minutes, mealType: r.meal_type, savedAt: r.created_at })) });
});

router.post('/:recipeId', validate({ params: idParams }), async (req, res) => {
  const r = await query('SELECT id FROM recipes WHERE id = $1 AND is_published', [req.params.recipeId]);
  if (!r.rowCount) throw notFound('Recipe');
  await query('INSERT INTO favorites (user_id, recipe_id) VALUES ($1,$2) ON CONFLICT DO NOTHING', [req.user.id, req.params.recipeId]);
  res.status(201).json({ saved: true });
});

router.delete('/:recipeId', validate({ params: idParams }), async (req, res) => {
  await query('DELETE FROM favorites WHERE user_id = $1 AND recipe_id = $2', [req.user.id, req.params.recipeId]);
  res.status(204).end();
});

export default router;
