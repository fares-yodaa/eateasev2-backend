import { Router } from 'express';
import { z } from 'zod';
import { query } from '../db.js';
import { authenticate, authorize } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import { notFound } from '../utils/httpError.js';

const router = Router();
router.use(authenticate);

router.get('/', async (_req, res) => {
  const { rows } = await query('SELECT i.*, s.name AS substitute_name FROM ingredients i LEFT JOIN ingredients s ON s.id = i.substitute_id ORDER BY i.category, i.name');
  res.json({ ingredients: rows.map((i) => ({ id: i.id, name: i.name, category: i.category, baseUnit: i.base_unit, allergens: i.allergens, animal: i.animal, substituteId: i.substitute_id, substituteName: i.substitute_name })) });
});

const schema = z.object({
  name: z.string().trim().min(2).max(80),
  category: z.string().trim().min(2).max(40),
  baseUnit: z.enum(['g', 'ml', 'pc']),
  allergens: z.array(z.enum(['gluten', 'dairy', 'egg', 'nuts', 'sesame', 'fish'])).default([]),
  animal: z.enum(['none', 'dairy', 'egg', 'meat', 'fish']).default('none'),
  substituteId: z.coerce.number().int().positive().nullable().optional(),
});
const idParams = z.object({ id: z.coerce.number().int().positive() });

router.post('/', authorize('admin'), validate({ body: schema }), async (req, res) => {
  const b = req.body;
  const { rows } = await query('INSERT INTO ingredients (name, category, base_unit, allergens, animal, substitute_id) VALUES ($1,$2,$3,$4,$5,$6) RETURNING *', [b.name, b.category, b.baseUnit, b.allergens, b.animal, b.substituteId ?? null]);
  res.status(201).json({ ingredient: rows[0] });
});

router.put('/:id', authorize('admin'), validate({ params: idParams, body: schema }), async (req, res) => {
  const b = req.body;
  const { rows } = await query('UPDATE ingredients SET name=$1, category=$2, base_unit=$3, allergens=$4, animal=$5, substitute_id=$6 WHERE id=$7 RETURNING *', [b.name, b.category, b.baseUnit, b.allergens, b.animal, b.substituteId ?? null, req.params.id]);
  if (!rows[0]) throw notFound('Ingredient');
  res.json({ ingredient: rows[0] });
});

router.delete('/:id', authorize('admin'), validate({ params: idParams }), async (req, res) => {
  const r = await query('DELETE FROM ingredients WHERE id = $1', [req.params.id]); // FK RESTRICT -> 409 if used in recipes
  if (!r.rowCount) throw notFound('Ingredient');
  res.status(204).end();
});

export default router;
