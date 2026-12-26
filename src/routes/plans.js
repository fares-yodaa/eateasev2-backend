import { Router } from 'express';
import { z } from 'zod';
import { query } from '../db.js';
import { authenticate, authorize } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import { prefsSchema } from './preferences.js';
import { createPlan, getPlan, getSwapOptions, swapMeal, regeneratePlan, compareStores, movePlan, takeKitchenFood } from '../services/planService.js';
import { streamPlanPdf } from '../services/pdf.js';
import { notFound } from '../utils/httpError.js';

const router = Router();
router.use(authenticate, authorize('shopper'));

const idParams = z.object({ id: z.coerce.number().int().positive() });
const mealParams = idParams.extend({ mealId: z.coerce.number().int().positive() });

const createSchema = prefsSchema.extend({
  supermarketId: z.coerce.number().int().positive({ message: 'Choose a supermarket' }),
  name: z.string().trim().min(2).max(100).optional(),
  allowOverBudget: z.boolean().default(false),
  useKitchen: z.boolean().default(false),
  savePreferences: z.boolean().default(true),
  seed: z.number().int().optional(),
});

// generate + save a new plan
router.post('/', validate({ body: createSchema }), async (req, res) => {
  const b = req.body;
  const plan = await createPlan(req.user.id, b);
  if (b.savePreferences) {
    await query(
      'INSERT INTO shopper_preferences (user_id, household_size, budget_jod, period_days, meals_per_day, diet, allergies, disliked, max_prep_minutes, cuisines, leftovers, preferred_supermarket_id) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) ' +
        'ON CONFLICT (user_id) DO UPDATE SET household_size=$2, budget_jod=$3, period_days=$4, meals_per_day=$5, diet=$6, allergies=$7, disliked=$8, max_prep_minutes=$9, cuisines=$10, leftovers=$11, preferred_supermarket_id=$12, updated_at=NOW()',
      [req.user.id, b.householdSize, b.budget, b.periodDays, b.mealsPerDay, b.diet, b.allergies, b.disliked, b.maxPrepMinutes, b.cuisines, b.leftovers, b.supermarketId]
    );
  }
  res.status(201).location('/api/plans/' + plan.id).json({ plan });
});

// plan history with filters
const listQuery = z.object({
  status: z.enum(['active', 'archived', 'all']).default('all'),
  filter: z.enum(['all', 'under', 'over', 'month']).default('all'),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(50).default(20),
});
router.get('/', validate({ query: listQuery }), async (req, res) => {
  const { status, filter, page, limit } = req.validQuery;
  const where = ['p.user_id = $1'];
  const params = [req.user.id];
  if (status !== 'all') { params.push(status); where.push('p.status = $' + params.length); }
  if (filter === 'under') where.push('p.total_cost <= p.budget_jod');
  if (filter === 'over') where.push('p.total_cost > p.budget_jod');
  if (filter === 'month') where.push("p.created_at >= NOW() - INTERVAL '30 days'");
  const whereSql = where.join(' AND ');
  const [list, count] = await Promise.all([
    query(
      'SELECT p.id, p.name, p.status, p.budget_jod, p.total_cost, p.period_days, p.household_size, p.meals_per_day, p.preferences, p.created_at, s.name AS supermarket_name, s.branch AS supermarket_branch, ' +
        '(SELECT array_agg(r.title ORDER BY m.day_index, m.slot) FROM (SELECT DISTINCT ON (recipe_id) recipe_id, day_index, slot FROM plan_meals WHERE plan_id = p.id AND NOT is_leftover ORDER BY recipe_id, day_index) m JOIN recipes r ON r.id = m.recipe_id) AS recipes ' +
        'FROM meal_plans p LEFT JOIN supermarkets s ON s.id = p.supermarket_id WHERE ' + whereSql + ' ORDER BY p.created_at DESC LIMIT ' + limit + ' OFFSET ' + (page - 1) * limit,
      params
    ),
    query('SELECT COUNT(*)::int AS n FROM meal_plans p WHERE ' + whereSql, params),
  ]);
  res.json({
    plans: list.rows.map((p) => ({ id: p.id, name: p.name, status: p.status, budget: p.budget_jod, total: p.total_cost, periodDays: p.period_days, householdSize: p.household_size, mealsPerDay: p.meals_per_day, diet: p.preferences.diet, allergies: p.preferences.allergies || [], supermarket: p.supermarket_name ? p.supermarket_name + ' · ' + p.supermarket_branch : 'Removed store', createdAt: p.created_at, recipes: (p.recipes || []).slice(0, 4) })),
    total: count.rows[0].n,
    page,
    limit,
  });
});

router.get('/:id', validate({ params: idParams }), async (req, res) => {
  res.json({ plan: await getPlan(req.user.id, req.params.id) });
});

router.patch('/:id', validate({ params: idParams, body: z.object({ name: z.string().trim().min(2).max(100).optional(), status: z.enum(['active', 'archived']).optional() }).refine((b) => b.name || b.status, 'Nothing to update') }), async (req, res) => {
  const { rows } = await query('UPDATE meal_plans SET name = COALESCE($1, name), status = COALESCE($2, status), updated_at = NOW() WHERE id = $3 AND user_id = $4 RETURNING id', [req.body.name ?? null, req.body.status ?? null, req.params.id, req.user.id]);
  if (!rows[0]) throw notFound('Plan');
  res.json({ plan: await getPlan(req.user.id, req.params.id) });
});

router.delete('/:id', validate({ params: idParams }), async (req, res) => {
  const r = await query('DELETE FROM meal_plans WHERE id = $1 AND user_id = $2', [req.params.id, req.user.id]);
  if (!r.rowCount) throw notFound('Plan');
  res.status(204).end();
});

router.post('/:id/regenerate', validate({ params: idParams }), async (req, res) => {
  const plan = await regeneratePlan(req.user.id, req.params.id);
  res.status(201).json({ plan });
});

router.post('/:id/take-from-kitchen', validate({ params: idParams }), async (req, res) => {
  res.json({ plan: await takeKitchenFood(req.user.id, req.params.id) });
});

router.get('/:id/compare', validate({ params: idParams }), async (req, res) => {
  res.json(await compareStores(req.user.id, req.params.id));
});

router.put('/:id/supermarket', validate({ params: idParams, body: z.object({ supermarketId: z.coerce.number().int().positive() }) }), async (req, res) => {
  res.json({ plan: await movePlan(req.user.id, req.params.id, req.body.supermarketId) });
});

router.get('/:id/meals/:mealId/alternatives', validate({ params: mealParams }), async (req, res) => {
  res.json({ options: await getSwapOptions(req.user.id, req.params.id, req.params.mealId) });
});

router.put('/:id/meals/:mealId', validate({ params: mealParams, body: z.object({ recipeId: z.coerce.number().int().positive() }) }), async (req, res) => {
  res.json({ plan: await swapMeal(req.user.id, req.params.id, req.params.mealId, req.body.recipeId) });
});

router.patch('/:id/items/:itemId', validate({ params: idParams.extend({ itemId: z.coerce.number().int().positive() }), body: z.object({ checked: z.boolean() }) }), async (req, res) => {
  const { rows } = await query(
    'UPDATE shopping_list_items i SET checked = $1 FROM meal_plans p WHERE i.id = $2 AND i.plan_id = p.id AND p.id = $3 AND p.user_id = $4 RETURNING i.id, i.checked',
    [req.body.checked, req.params.itemId, req.params.id, req.user.id]
  );
  if (!rows[0]) throw notFound('Shopping list item');
  res.json({ item: rows[0] });
});

router.get('/:id/pdf', validate({ params: idParams }), async (req, res) => {
  const plan = await getPlan(req.user.id, req.params.id);
  streamPlanPdf(plan, res);
});

export default router;
