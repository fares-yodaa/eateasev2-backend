import { Router } from 'express';
import { z } from 'zod';
import { query } from '../db.js';
import { authenticate, authorize } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';

const router = Router();
router.use(authenticate, authorize('shopper'));

export const ALLERGENS = ['gluten', 'dairy', 'egg', 'nuts', 'sesame', 'fish'];
export const prefsSchema = z.object({
  householdSize: z.coerce.number().int().min(1).max(12),
  budget: z.coerce.number().positive('Budget must be more than 0').max(10000),
  periodDays: z.coerce.number().int().min(1).max(14),
  mealsPerDay: z.coerce.number().int().min(1).max(3),
  diet: z.enum(['none', 'vegetarian', 'vegan', 'pescatarian']),
  allergies: z.array(z.enum(ALLERGENS)).default([]),
  disliked: z.array(z.string().trim().min(2).max(40)).max(20).default([]),
  maxPrepMinutes: z.coerce.number().int().min(10).max(240).default(90),
  cuisines: z.array(z.string().trim().max(40)).max(10).default([]),
  leftovers: z.boolean().default(true),
  supermarketId: z.coerce.number().int().positive().nullable().optional(),
});

const toApi = (p) => p && ({
  householdSize: p.household_size, budget: p.budget_jod, periodDays: p.period_days, mealsPerDay: p.meals_per_day, diet: p.diet,
  allergies: p.allergies, disliked: p.disliked, maxPrepMinutes: p.max_prep_minutes, cuisines: p.cuisines, leftovers: p.leftovers, supermarketId: p.preferred_supermarket_id,
});

router.get('/', async (req, res) => {
  const { rows } = await query('SELECT * FROM shopper_preferences WHERE user_id = $1', [req.user.id]);
  res.json({ preferences: toApi(rows[0]) || null, allergens: ALLERGENS });
});

router.put('/', validate({ body: prefsSchema }), async (req, res) => {
  const b = req.body;
  const { rows } = await query(
    'INSERT INTO shopper_preferences (user_id, household_size, budget_jod, period_days, meals_per_day, diet, allergies, disliked, max_prep_minutes, cuisines, leftovers, preferred_supermarket_id, updated_at) ' +
      'VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,NOW()) ON CONFLICT (user_id) DO UPDATE SET household_size=$2, budget_jod=$3, period_days=$4, meals_per_day=$5, diet=$6, allergies=$7, disliked=$8, max_prep_minutes=$9, cuisines=$10, leftovers=$11, preferred_supermarket_id=$12, updated_at=NOW() RETURNING *',
    [req.user.id, b.householdSize, b.budget, b.periodDays, b.mealsPerDay, b.diet, b.allergies, b.disliked, b.maxPrepMinutes, b.cuisines, b.leftovers, b.supermarketId ?? null]
  );
  res.json({ preferences: toApi(rows[0]) });
});

export default router;
