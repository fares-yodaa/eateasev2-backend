import { Router } from 'express';
import { z } from 'zod';
import { query } from '../db.js';
import { authenticate, authorize } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';

// What a shopper planned to spend, built from their saved plans (archived plans count too).
const router = Router();
router.use(authenticate, authorize('shopper'));

const round2 = (n) => Math.round(n * 100) / 100;
const FIRST_WEEK = "date_trunc('week', NOW()) - ($2::int - 1) * INTERVAL '1 week'";
const IN_RANGE = 'p.user_id = $1 AND p.created_at >= ' + FIRST_WEEK;

const rangeQuery = z.object({ weeks: z.coerce.number().int().min(1).max(26).default(8) });
router.get('/', validate({ query: rangeQuery }), async (req, res) => {
  const params = [req.user.id, req.validQuery.weeks];
  const [weekly, summary, categories, stores] = await Promise.all([
    // generate_series keeps the weeks without a plan, so gaps in the chart are real gaps
    query(
      "SELECT to_char(w.start, 'YYYY-MM-DD') AS week, COUNT(p.id)::int AS plans, COALESCE(SUM(p.total_cost), 0) AS planned, COALESCE(SUM(p.budget_jod), 0) AS budget " +
        'FROM generate_series(' + FIRST_WEEK + ", date_trunc('week', NOW()), INTERVAL '1 week') AS w(start) " +
        "LEFT JOIN meal_plans p ON p.user_id = $1 AND p.created_at >= w.start AND p.created_at < w.start + INTERVAL '1 week' GROUP BY w.start ORDER BY w.start",
      params
    ),
    query(
      'SELECT COUNT(*)::int AS plans, COALESCE(SUM(p.total_cost), 0) AS planned, COALESCE(SUM(p.budget_jod), 0) AS budget, COUNT(*) FILTER (WHERE p.total_cost > p.budget_jod)::int AS over_budget, ' +
        'COALESCE(SUM(p.kitchen_saving), 0) AS kitchen_saving, COALESCE(SUM(p.total_cost) / NULLIF(SUM(p.household_size * p.period_days), 0), 0) AS per_person_day FROM meal_plans p WHERE ' + IN_RANGE,
      params
    ),
    query('SELECT i.category, SUM(i.line_cost) AS planned FROM shopping_list_items i JOIN meal_plans p ON p.id = i.plan_id WHERE ' + IN_RANGE + ' GROUP BY i.category ORDER BY planned DESC', params),
    query("SELECT COALESCE(s.name || ' · ' || s.branch, 'Removed store') AS store, COUNT(*)::int AS plans, SUM(p.total_cost) AS planned FROM meal_plans p LEFT JOIN supermarkets s ON s.id = p.supermarket_id WHERE " + IN_RANGE + ' GROUP BY 1 ORDER BY planned DESC', params),
  ]);
  const s = summary.rows[0];
  res.json({
    weeks: weekly.rows.map((w) => ({ week: w.week, plans: w.plans, planned: round2(w.planned), budget: round2(w.budget) })),
    summary: { plans: s.plans, planned: round2(s.planned), budget: round2(s.budget), overBudget: s.over_budget, kitchenSaving: round2(s.kitchen_saving), perPersonDay: round2(s.per_person_day) },
    categories: categories.rows.map((c) => ({ category: c.category, planned: round2(c.planned) })),
    stores: stores.rows.map((x) => ({ store: x.store, plans: x.plans, planned: round2(x.planned) })),
  });
});

export default router;
