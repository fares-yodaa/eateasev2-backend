import { Router } from 'express';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import { query, transaction, logActivity } from '../db.js';
import { authenticate, authorize } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import { notFound, badRequest, HttpError } from '../utils/httpError.js';

const router = Router();
router.use(authenticate, authorize('admin'));
const idParams = z.object({ id: z.coerce.number().int().positive() });

// ---------- analytics dashboard ----------
router.get('/stats', async (_req, res) => {
  const [users, stores, plans, weekly, topRecipes, budgetBands, storeShare, pending, recipes] = await Promise.all([
    query("SELECT COUNT(*)::int AS total, COUNT(*) FILTER (WHERE role='shopper')::int AS shoppers, COUNT(*) FILTER (WHERE created_at >= NOW() - INTERVAL '7 days')::int AS new_this_week FROM users"),
    query("SELECT COUNT(*) FILTER (WHERE status='active')::int AS active, COUNT(*) FILTER (WHERE status='pending')::int AS pending, COUNT(*) FILTER (WHERE status='suspended')::int AS suspended FROM supermarkets"),
    query("SELECT COUNT(*)::int AS total, COALESCE(AVG(budget_jod),0) AS avg_budget, COALESCE(AVG(total_cost),0) AS avg_cost, COALESCE(SUM(GREATEST(budget_jod-total_cost,0)),0) AS saved, COUNT(*) FILTER (WHERE total_cost <= budget_jod)::int AS under FROM meal_plans"),
    query("SELECT to_char(w, 'DD Mon') AS week, COALESCE(c.n,0)::int AS plans FROM generate_series(date_trunc('week', NOW()) - INTERVAL '7 weeks', date_trunc('week', NOW()), INTERVAL '1 week') w LEFT JOIN (SELECT date_trunc('week', created_at) AS wk, COUNT(*) AS n FROM meal_plans GROUP BY 1) c ON c.wk = w ORDER BY w"),
    query('SELECT r.title, COUNT(*)::int AS n FROM plan_meals m JOIN recipes r ON r.id = m.recipe_id WHERE NOT m.is_leftover GROUP BY r.title ORDER BY n DESC LIMIT 6'),
    query("SELECT CASE WHEN budget_jod < 20 THEN 'Under JD 20' WHEN budget_jod < 35 THEN 'JD 20-35' WHEN budget_jod < 50 THEN 'JD 35-50' ELSE 'JD 50+' END AS band, COUNT(*)::int AS n FROM meal_plans GROUP BY 1 ORDER BY MIN(budget_jod)"),
    query("SELECT s.name || ' · ' || s.branch AS store, COUNT(p.id)::int AS n FROM supermarkets s LEFT JOIN meal_plans p ON p.supermarket_id = s.id WHERE s.status = 'active' GROUP BY s.id ORDER BY n DESC"),
    query("SELECT s.id, s.name, s.branch, s.city, s.created_at, u.email FROM supermarkets s LEFT JOIN users u ON u.id = s.owner_id WHERE s.status = 'pending' ORDER BY s.created_at"),
    query('SELECT COUNT(*) FILTER (WHERE is_published)::int AS published, COUNT(*) FILTER (WHERE NOT is_published)::int AS drafts FROM recipes'),
  ]);
  const p = plans.rows[0];
  res.json({
    users: { total: users.rows[0].total, shoppers: users.rows[0].shoppers, newThisWeek: users.rows[0].new_this_week },
    supermarkets: stores.rows[0],
    recipes: recipes.rows[0],
    plans: { total: p.total, avgBudget: +(+p.avg_budget).toFixed(2), avgCost: +(+p.avg_cost).toFixed(2), underBudgetRate: p.total ? Math.round((p.under / p.total) * 100) : 0, totalSaved: +(+p.saved).toFixed(2) },
    plansPerWeek: weekly.rows,
    topRecipes: topRecipes.rows,
    budgetBands: budgetBands.rows,
    storeShare: storeShare.rows,
    pendingStores: pending.rows,
  });
});

router.get('/activity', async (_req, res) => {
  const { rows } = await query('SELECT a.id, a.action, a.details, a.created_at, u.full_name AS actor FROM activity_log a LEFT JOIN users u ON u.id = a.actor_id ORDER BY a.created_at DESC LIMIT 15');
  res.json({ activity: rows });
});

// ---------- users ----------
router.get('/users', validate({ query: z.object({ q: z.string().trim().max(60).optional(), role: z.enum(['shopper', 'supermarket', 'admin']).optional() }) }), async (req, res) => {
  const params = [];
  const where = [];
  if (req.validQuery.q) { params.push('%' + req.validQuery.q + '%'); where.push('(u.full_name ILIKE $' + params.length + ' OR u.email ILIKE $' + params.length + ')'); }
  if (req.validQuery.role) { params.push(req.validQuery.role); where.push('u.role = $' + params.length); }
  const { rows } = await query(
    'SELECT u.id, u.full_name, u.email, u.role, u.city, u.is_active, u.created_at, (SELECT COUNT(*)::int FROM meal_plans p WHERE p.user_id = u.id) AS plans FROM users u ' + (where.length ? 'WHERE ' + where.join(' AND ') : '') + ' ORDER BY u.created_at DESC',
    params
  );
  res.json({ users: rows.map((u) => ({ id: u.id, fullName: u.full_name, email: u.email, role: u.role, city: u.city, isActive: u.is_active, createdAt: u.created_at, plans: u.plans })) });
});

router.post('/users', validate({ body: z.object({ fullName: z.string().trim().min(2).max(100), email: z.string().trim().toLowerCase().email(), password: z.string().min(8).max(72), role: z.enum(['shopper', 'admin']) }) }), async (req, res) => {
  const b = req.body;
  const { rows } = await query('INSERT INTO users (full_name, email, password_hash, role) VALUES ($1,$2,$3,$4) RETURNING id', [b.fullName, b.email, await bcrypt.hash(b.password, 10), b.role]);
  if (b.role === 'shopper') await query('INSERT INTO shopper_preferences (user_id) VALUES ($1)', [rows[0].id]);
  await logActivity(req.user.id, 'user.created', 'Created ' + b.role + ' ' + b.email);
  res.status(201).json({ id: rows[0].id });
});

router.patch('/users/:id', validate({ params: idParams, body: z.object({ role: z.enum(['shopper', 'admin']).optional(), isActive: z.boolean().optional() }).refine((b) => b.role !== undefined || b.isActive !== undefined, 'Nothing to update') }), async (req, res) => {
  if (req.params.id === req.user.id) throw badRequest('You cannot change your own role or status');
  const cur = await query('SELECT role FROM users WHERE id = $1', [req.params.id]);
  if (!cur.rows[0]) throw notFound('User');
  if (req.body.role && cur.rows[0].role === 'supermarket') throw badRequest('Supermarket accounts keep their role; suspend the store instead');
  const { rows } = await query('UPDATE users SET role = COALESCE($1, role), is_active = COALESCE($2, is_active), updated_at = NOW() WHERE id = $3 RETURNING id, email, role, is_active', [req.body.role ?? null, req.body.isActive ?? null, req.params.id]);
  await logActivity(req.user.id, 'user.updated', 'Updated ' + rows[0].email + ' (' + rows[0].role + (rows[0].is_active ? '' : ', deactivated') + ')');
  res.json({ user: rows[0] });
});

router.delete('/users/:id', validate({ params: idParams }), async (req, res) => {
  if (req.params.id === req.user.id) throw badRequest('You cannot delete your own account here');
  const r = await query('DELETE FROM users WHERE id = $1 RETURNING email', [req.params.id]);
  if (!r.rowCount) throw notFound('User');
  await logActivity(req.user.id, 'user.deleted', 'Deleted ' + r.rows[0].email);
  res.status(204).end();
});

// ---------- supermarkets ----------
router.get('/supermarkets', async (_req, res) => {
  const { rows } = await query(
    'SELECT s.*, u.email AS owner_email, (SELECT COUNT(*)::int FROM products p WHERE p.supermarket_id = s.id) AS products, (SELECT COUNT(*)::int FROM meal_plans m WHERE m.supermarket_id = s.id) AS plans FROM supermarkets s LEFT JOIN users u ON u.id = s.owner_id ORDER BY s.status, s.name'
  );
  res.json({ supermarkets: rows.map((s) => ({ id: s.id, name: s.name, branch: s.branch, city: s.city, address: s.address, status: s.status, ownerEmail: s.owner_email, products: s.products, plans: s.plans, createdAt: s.created_at })) });
});

const storeSchema = z.object({
  name: z.string().trim().min(2).max(80),
  branch: z.string().trim().min(2).max(80),
  city: z.string().trim().min(2).max(60),
  address: z.string().trim().max(160).optional().or(z.literal('')),
  ownerEmail: z.string().trim().toLowerCase().email('Enter the manager email'),
  ownerName: z.string().trim().min(2).max(100),
  ownerPassword: z.string().min(8, 'Temporary password must be at least 8 characters').max(72),
});
router.post('/supermarkets', validate({ body: storeSchema }), async (req, res) => {
  const b = req.body;
  const id = await transaction(async (c) => {
    const exists = await c.query('SELECT 1 FROM users WHERE email = $1', [b.ownerEmail]);
    if (exists.rowCount) throw new HttpError(409, 'A user with this email already exists');
    const u = await c.query("INSERT INTO users (full_name, email, password_hash, role, city) VALUES ($1,$2,$3,'supermarket',$4) RETURNING id", [b.ownerName, b.ownerEmail, await bcrypt.hash(b.ownerPassword, 10), b.city]);
    const s = await c.query("INSERT INTO supermarkets (owner_id, name, branch, city, address, status) VALUES ($1,$2,$3,$4,$5,'active') RETURNING id", [u.rows[0].id, b.name, b.branch, b.city, b.address || null]);
    await logActivity(req.user.id, 'store.created', 'Added ' + b.name + ' (' + b.branch + ')', c);
    return s.rows[0].id;
  });
  res.status(201).json({ id });
});

router.patch('/supermarkets/:id', validate({ params: idParams, body: z.object({ status: z.enum(['pending', 'active', 'suspended']) }) }), async (req, res) => {
  const { rows } = await query('UPDATE supermarkets SET status = $1 WHERE id = $2 RETURNING id, name, branch, status', [req.body.status, req.params.id]);
  if (!rows[0]) throw notFound('Supermarket');
  const verb = { active: 'Approved', suspended: 'Suspended', pending: 'Moved to pending' }[req.body.status];
  await logActivity(req.user.id, 'store.' + req.body.status, verb + ' ' + rows[0].name + ' (' + rows[0].branch + ')');
  res.json({ supermarket: rows[0] });
});

router.delete('/supermarkets/:id', validate({ params: idParams }), async (req, res) => {
  const r = await query('DELETE FROM supermarkets WHERE id = $1 RETURNING name', [req.params.id]);
  if (!r.rowCount) throw notFound('Supermarket');
  await logActivity(req.user.id, 'store.deleted', 'Deleted ' + r.rows[0].name);
  res.status(204).end();
});

export default router;
