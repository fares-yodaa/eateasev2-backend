import { Router } from 'express';
import { z } from 'zod';
import { query, logActivity } from '../db.js';
import { authenticate, authorize } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import { notFound, forbidden } from '../utils/httpError.js';

// Supermarket role: manage own store, products, prices and stock
const router = Router();
router.use(authenticate, authorize('supermarket'));

router.use(async (req, _res, next) => {
  const { rows } = await query('SELECT * FROM supermarkets WHERE owner_id = $1', [req.user.id]);
  if (!rows[0]) return next(notFound('Store for this account'));
  req.store = rows[0];
  next();
});

const storeApi = (s) => ({ id: s.id, name: s.name, branch: s.branch, city: s.city, address: s.address, phone: s.phone, status: s.status, createdAt: s.created_at });
const productApi = (p) => ({ id: p.id, name: p.name, brand: p.brand, category: p.category, ingredientId: p.ingredient_id, ingredientName: p.ingredient_name, packLabel: p.pack_label, packQty: p.pack_qty, price: p.price_jod, stock: p.stock, isActive: p.is_active, updatedAt: p.updated_at });

router.get('/', (req, res) => res.json({ store: storeApi(req.store) }));

router.put('/', validate({ body: z.object({ name: z.string().trim().min(2).max(80), branch: z.string().trim().min(2).max(80), city: z.string().trim().min(2).max(60), address: z.string().trim().max(160).optional().or(z.literal('')), phone: z.string().trim().max(30).optional().or(z.literal('')) }) }), async (req, res) => {
  const b = req.body;
  const { rows } = await query('UPDATE supermarkets SET name=$1, branch=$2, city=$3, address=$4, phone=$5 WHERE id=$6 RETURNING *', [b.name, b.branch, b.city, b.address || null, b.phone || null, req.store.id]);
  res.json({ store: storeApi(rows[0]) });
});

const listQuery = z.object({
  q: z.string().trim().max(60).optional(),
  category: z.string().trim().max(40).optional(),
  stock: z.enum(['all', 'low', 'out']).default('all'),
  sort: z.enum(['name', 'price', 'stock', 'updated']).default('name'),
});
router.get('/products', validate({ query: listQuery }), async (req, res) => {
  const { q, category, stock, sort } = req.validQuery;
  const params = [req.store.id];
  let where = 'p.supermarket_id = $1';
  if (q) { params.push('%' + q + '%'); where += ' AND p.name ILIKE $' + params.length; }
  if (category) { params.push(category); where += ' AND p.category = $' + params.length; }
  if (stock === 'low') where += ' AND p.stock BETWEEN 1 AND 10';
  if (stock === 'out') where += ' AND p.stock = 0';
  const order = { name: 'p.name', price: 'p.price_jod DESC', stock: 'p.stock', updated: 'p.updated_at DESC' }[sort];
  const { rows } = await query('SELECT p.*, i.name AS ingredient_name FROM products p LEFT JOIN ingredients i ON i.id = p.ingredient_id WHERE ' + where + ' ORDER BY ' + order, params);
  const summary = await query('SELECT COUNT(*)::int AS total, COUNT(*) FILTER (WHERE stock = 0)::int AS out_of_stock, COUNT(*) FILTER (WHERE stock BETWEEN 1 AND 10)::int AS low_stock, COALESCE(SUM(price_jod * stock),0) AS stock_value FROM products WHERE supermarket_id = $1', [req.store.id]);
  res.json({ products: rows.map(productApi), summary: { total: summary.rows[0].total, outOfStock: summary.rows[0].out_of_stock, lowStock: summary.rows[0].low_stock, stockValue: summary.rows[0].stock_value } });
});

const productSchema = z.object({
  name: z.string().trim().min(2, 'Name is too short').max(120),
  brand: z.string().trim().max(60).optional().or(z.literal('')),
  category: z.string().trim().min(2).max(40),
  ingredientId: z.coerce.number().int().positive().nullable().optional(),
  packLabel: z.string().trim().min(1).max(30),
  packQty: z.coerce.number().positive('Pack size must be more than 0'),
  price: z.coerce.number().min(0.01, 'Price must be at least JD 0.01').max(1000),
  stock: z.coerce.number().int().min(0, 'Stock cannot be negative').max(100000),
  isActive: z.boolean().default(true),
});
const idParams = z.object({ id: z.coerce.number().int().positive() });

async function ownProduct(storeId, id) {
  const { rows } = await query('SELECT * FROM products WHERE id = $1', [id]);
  if (!rows[0]) throw notFound('Product');
  if (rows[0].supermarket_id !== storeId) throw forbidden('This product belongs to another supermarket');
  return rows[0];
}

router.get('/products/:id', validate({ params: idParams }), async (req, res) => {
  res.json({ product: productApi(await ownProduct(req.store.id, req.params.id)) });
});

router.post('/products', validate({ body: productSchema }), async (req, res) => {
  const b = req.body;
  const { rows } = await query(
    'INSERT INTO products (supermarket_id, ingredient_id, name, brand, category, pack_label, pack_qty, price_jod, stock, is_active) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING *',
    [req.store.id, b.ingredientId ?? null, b.name, b.brand || null, b.category, b.packLabel, b.packQty, b.price, b.stock, b.isActive]
  );
  await logActivity(req.user.id, 'product.created', req.store.name + ' added ' + b.name);
  res.status(201).json({ product: productApi(rows[0]) });
});

router.put('/products/:id', validate({ params: idParams, body: productSchema }), async (req, res) => {
  await ownProduct(req.store.id, req.params.id);
  const b = req.body;
  const { rows } = await query(
    'UPDATE products SET ingredient_id=$1, name=$2, brand=$3, category=$4, pack_label=$5, pack_qty=$6, price_jod=$7, stock=$8, is_active=$9, updated_at=NOW() WHERE id=$10 RETURNING *',
    [b.ingredientId ?? null, b.name, b.brand || null, b.category, b.packLabel, b.packQty, b.price, b.stock, b.isActive, req.params.id]
  );
  res.json({ product: productApi(rows[0]) });
});

// quick inline edit of price / stock from the inventory table
router.patch('/products/:id', validate({ params: idParams, body: z.object({ price: z.coerce.number().min(0.01).max(1000).optional(), stock: z.coerce.number().int().min(0).max(100000).optional(), isActive: z.boolean().optional() }).refine((b) => Object.keys(b).length > 0, 'Nothing to update') }), async (req, res) => {
  await ownProduct(req.store.id, req.params.id);
  const b = req.body;
  const { rows } = await query('UPDATE products SET price_jod = COALESCE($1, price_jod), stock = COALESCE($2, stock), is_active = COALESCE($3, is_active), updated_at = NOW() WHERE id = $4 RETURNING *', [b.price ?? null, b.stock ?? null, b.isActive ?? null, req.params.id]);
  res.json({ product: productApi(rows[0]) });
});

router.delete('/products/:id', validate({ params: idParams }), async (req, res) => {
  const p = await ownProduct(req.store.id, req.params.id);
  await query('DELETE FROM products WHERE id = $1', [p.id]);
  await logActivity(req.user.id, 'product.deleted', req.store.name + ' removed ' + p.name);
  res.status(204).end();
});

// demand insights: how often this store's products appear in shoppers' plans
router.get('/insights', async (req, res) => {
  const [top, plans] = await Promise.all([
    query('SELECT i.product_name, SUM(i.packs)::int AS packs, SUM(i.line_cost) AS revenue FROM shopping_list_items i JOIN meal_plans p ON p.id = i.plan_id WHERE p.supermarket_id = $1 GROUP BY i.product_name ORDER BY packs DESC LIMIT 8', [req.store.id]),
    query('SELECT COUNT(*)::int AS n, COALESCE(SUM(total_cost),0) AS value, COALESCE(AVG(budget_jod),0) AS avg_budget FROM meal_plans WHERE supermarket_id = $1', [req.store.id]),
  ]);
  res.json({ plans: plans.rows[0].n, planValue: plans.rows[0].value, avgBudget: Math.round(plans.rows[0].avg_budget * 100) / 100, topProducts: top.rows.map((r) => ({ name: r.product_name, packs: r.packs, revenue: r.revenue })) });
});

export default router;
