import { Router } from 'express';
import { z } from 'zod';
import { query } from '../db.js';
import { authenticate, authorize } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import { notFound } from '../utils/httpError.js';

// Food the shopper already has at home. The planner uses it before anything is bought.
const router = Router();
router.use(authenticate, authorize('shopper'));
const idParams = z.object({ ingredientId: z.coerce.number().int().positive() });

const toApi = (k) => ({ ingredientId: k.ingredient_id, name: k.name, category: k.category, unit: k.base_unit, quantity: k.quantity, updatedAt: k.updated_at });
const listItems = async (userId) => {
  const { rows } = await query('SELECT k.*, i.name, i.category, i.base_unit FROM kitchen_items k JOIN ingredients i ON i.id = k.ingredient_id WHERE k.user_id = $1 ORDER BY i.category, i.name', [userId]);
  return rows.map(toApi);
};

router.get('/', async (req, res) => {
  res.json({ items: await listItems(req.user.id) });
});

// adds an ingredient or changes how much of it there is
const quantity = z.coerce.number().min(0.01, 'Enter an amount above 0').max(100000, 'That amount is too large');
router.put('/:ingredientId', validate({ params: idParams, body: z.object({ quantity }) }), async (req, res) => {
  const ingredient = await query('SELECT id FROM ingredients WHERE id = $1', [req.params.ingredientId]);
  if (!ingredient.rowCount) throw notFound('Ingredient');
  await query(
    'INSERT INTO kitchen_items (user_id, ingredient_id, quantity) VALUES ($1,$2,$3) ON CONFLICT (user_id, ingredient_id) DO UPDATE SET quantity = $3, updated_at = NOW()',
    [req.user.id, req.params.ingredientId, req.body.quantity]
  );
  res.json({ items: await listItems(req.user.id) });
});

router.delete('/:ingredientId', validate({ params: idParams }), async (req, res) => {
  const r = await query('DELETE FROM kitchen_items WHERE user_id = $1 AND ingredient_id = $2', [req.user.id, req.params.ingredientId]);
  if (!r.rowCount) throw notFound('Kitchen item');
  res.status(204).end();
});

export default router;
