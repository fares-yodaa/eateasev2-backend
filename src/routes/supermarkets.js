import { Router } from 'express';
import { z } from 'zod';
import { query } from '../db.js';
import { validate } from '../middleware/validate.js';
import { notFound } from '../utils/httpError.js';

// Public, read-only: active supermarkets and their products
const router = Router();

router.get('/', async (_req, res) => {
  const { rows } = await query(
    "SELECT s.id, s.name, s.branch, s.city, s.address, COUNT(p.id)::int AS product_count FROM supermarkets s LEFT JOIN products p ON p.supermarket_id = s.id AND p.is_active WHERE s.status = 'active' GROUP BY s.id ORDER BY s.name"
  );
  res.json({ supermarkets: rows.map((s) => ({ id: s.id, name: s.name, branch: s.branch, city: s.city, address: s.address, productCount: s.product_count })) });
});

const productQuery = z.object({
  q: z.string().trim().max(60).optional(),
  category: z.string().trim().max(40).optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});
router.get('/:id/products', validate({ params: z.object({ id: z.coerce.number().int().positive() }), query: productQuery }), async (req, res) => {
  const store = await query("SELECT id, name, branch FROM supermarkets WHERE id = $1 AND status = 'active'", [req.params.id]);
  if (!store.rows[0]) throw notFound('Supermarket');
  const { q, category, page, limit } = req.validQuery;
  const params = [req.params.id];
  let where = 'supermarket_id = $1 AND is_active';
  if (q) { params.push('%' + q + '%'); where += ' AND name ILIKE $' + params.length; }
  if (category) { params.push(category); where += ' AND category = $' + params.length; }
  const { rows } = await query('SELECT id, name, category, pack_label, price_jod, stock FROM products WHERE ' + where + ' ORDER BY category, name LIMIT ' + limit + ' OFFSET ' + (page - 1) * limit, params);
  res.json({ supermarket: store.rows[0], products: rows.map((p) => ({ id: p.id, name: p.name, category: p.category, packLabel: p.pack_label, price: p.price_jod, inStock: p.stock > 0 })) });
});

export default router;
