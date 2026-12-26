import { Router } from 'express';
import { z } from 'zod';
import { query, transaction, logActivity } from '../db.js';
import { authenticate, authorize } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import { notFound, conflict, HttpError } from '../utils/httpError.js';
import { lookupMeal } from '../services/mealdb.js';
import { findIngredient, hasUnmatchedNote, UNMATCHED_NOTE } from '../services/ingredientMatcher.js';
import { buildPriceIndex } from '../services/planner.js';
import { loadCatalogue } from '../services/planService.js';

const router = Router();
router.use(authenticate);

const idParams = z.object({ id: z.coerce.number().int().positive() });

function dietTags(ings) {
  const animals = new Set(ings.map((i) => i.animal));
  const allergens = [...new Set(ings.flatMap((i) => i.allergens))].sort();
  const diet = animals.has('meat') ? 'meat' : animals.has('fish') ? 'pescatarian' : animals.has('dairy') || animals.has('egg') ? 'vegetarian' : 'vegan';
  return { diet, allergens };
}

const listQuery = z.object({
  q: z.string().trim().max(60).optional(),
  mealType: z.enum(['breakfast', 'main']).optional(),
  includeDrafts: z.enum(['true', 'false']).default('false'),
});
router.get('/', validate({ query: listQuery }), async (req, res) => {
  const { q, mealType, includeDrafts } = req.validQuery;
  const params = [];
  const where = [];
  if (!(includeDrafts === 'true' && req.user.role === 'admin')) where.push('r.is_published');
  if (q) { params.push('%' + q + '%'); where.push('r.title ILIKE $' + params.length); }
  if (mealType) { params.push(mealType); where.push('r.meal_type = $' + params.length); }
  const { rows } = await query(
    'SELECT r.*, COALESCE(json_agg(json_build_object(\'animal\', i.animal, \'allergens\', i.allergens)) FILTER (WHERE i.id IS NOT NULL), \'[]\') AS ings, ' +
      '(SELECT COUNT(*)::int FROM plan_meals pm WHERE pm.recipe_id = r.id) AS times_planned ' +
      'FROM recipes r LEFT JOIN recipe_ingredients ri ON ri.recipe_id = r.id LEFT JOIN ingredients i ON i.id = ri.ingredient_id ' +
      (where.length ? 'WHERE ' + where.join(' AND ') : '') + ' GROUP BY r.id ORDER BY r.meal_type, r.title',
    params
  );
  res.json({ recipes: rows.map((r) => ({ id: r.id, title: r.title, mealType: r.meal_type, cuisine: r.cuisine, prepMinutes: r.prep_minutes, servings: r.servings, description: r.description, imageUrl: r.image_url, source: r.source, isPublished: r.is_published, timesPlanned: r.times_planned, ingredientCount: r.ings.length, ...dietTags(r.ings) })) });
});

// recipe detail, optionally priced at a supermarket (?supermarketId=1&servings=4)
router.get('/:id', validate({ params: idParams, query: z.object({ supermarketId: z.coerce.number().int().positive().optional(), servings: z.coerce.number().int().min(1).max(24).optional() }) }), async (req, res) => {
  const { rows } = await query('SELECT * FROM recipes WHERE id = $1', [req.params.id]);
  const r = rows[0];
  if (!r || (!r.is_published && req.user.role !== 'admin')) throw notFound('Recipe');
  const ings = await query('SELECT ri.quantity, i.* FROM recipe_ingredients ri JOIN ingredients i ON i.id = ri.ingredient_id WHERE ri.recipe_id = $1 ORDER BY ri.quantity DESC', [r.id]);
  const servings = req.validQuery.servings || r.servings;
  let priceIndex = null;
  if (req.validQuery.supermarketId) priceIndex = buildPriceIndex((await loadCatalogue(req.validQuery.supermarketId)).products);
  let cost = 0;
  const ingredients = ings.rows.map((i) => {
    const qty = (Number(i.quantity) * servings) / r.servings;
    const p = priceIndex && priceIndex.get(i.id);
    const line = p ? Math.round(p.unitPrice * qty * 1000) / 1000 : null;
    if (line !== null) cost += line;
    return { ingredientId: i.id, name: i.name, quantity: Math.round(qty * 10) / 10, unit: i.base_unit, allergens: i.allergens, animal: i.animal, product: p ? { id: p.id, name: p.name, price: p.price, packLabel: p.packLabel } : null, cost: line };
  });
  const fav = await query('SELECT 1 FROM favorites WHERE user_id = $1 AND recipe_id = $2', [req.user.id, r.id]);
  res.json({
    recipe: {
      id: r.id, title: r.title, mealType: r.meal_type, cuisine: r.cuisine, prepMinutes: r.prep_minutes, servings, baseServings: r.servings, description: r.description, instructions: r.instructions, imageUrl: r.image_url, source: r.source, externalId: r.external_id, isPublished: r.is_published,
      ingredients, cost: priceIndex ? Math.round(cost * 1000) / 1000 : null, isFavorite: fav.rowCount > 0, ...dietTags(ings.rows),
    },
  });
});

const recipeSchema = z.object({
  title: z.string().trim().min(3).max(120),
  mealType: z.enum(['breakfast', 'main']),
  cuisine: z.string().trim().min(2).max(40),
  prepMinutes: z.coerce.number().int().min(1).max(600),
  servings: z.coerce.number().int().min(1).max(20),
  description: z.string().trim().max(500).optional().or(z.literal('')),
  instructions: z.array(z.string().trim().min(3).max(500)).min(1, 'Add at least one step').max(30),
  imageUrl: z.string().trim().url().optional().or(z.literal('')),
  isPublished: z.boolean().default(true),
  ingredients: z.array(z.object({ ingredientId: z.coerce.number().int().positive(), quantity: z.coerce.number().positive() })).min(1, 'Add at least one ingredient'),
});

function assertPublishable(description) {
  if (hasUnmatchedNote(description)) throw conflict('Some original ingredients are not in this recipe, so its allergens may be wrong. Add or replace them, delete the "' + UNMATCHED_NOTE + '" note from the description, then publish.');
}

async function writeIngredients(c, recipeId, list) {
  const ids = new Set();
  for (const i of list) {
    if (ids.has(i.ingredientId)) throw new HttpError(400, 'Each ingredient can only be listed once');
    ids.add(i.ingredientId);
  }
  await c.query('DELETE FROM recipe_ingredients WHERE recipe_id = $1', [recipeId]);
  for (const i of list) await c.query('INSERT INTO recipe_ingredients (recipe_id, ingredient_id, quantity) VALUES ($1,$2,$3)', [recipeId, i.ingredientId, i.quantity]);
}

router.post('/', authorize('admin'), validate({ body: recipeSchema }), async (req, res) => {
  const b = req.body;
  const id = await transaction(async (c) => {
    const { rows } = await c.query(
      'INSERT INTO recipes (title, meal_type, cuisine, prep_minutes, servings, description, instructions, image_url, is_published, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id',
      [b.title, b.mealType, b.cuisine, b.prepMinutes, b.servings, b.description || null, b.instructions, b.imageUrl || null, b.isPublished, req.user.id]
    );
    await writeIngredients(c, rows[0].id, b.ingredients);
    await logActivity(req.user.id, 'recipe.created', 'Added recipe ' + b.title, c);
    return rows[0].id;
  });
  res.status(201).location('/api/recipes/' + id).json({ id });
});

router.put('/:id', authorize('admin'), validate({ params: idParams, body: recipeSchema }), async (req, res) => {
  const b = req.body;
  if (b.isPublished) assertPublishable(b.description);
  await transaction(async (c) => {
    const { rowCount } = await c.query(
      'UPDATE recipes SET title=$1, meal_type=$2, cuisine=$3, prep_minutes=$4, servings=$5, description=$6, instructions=$7, image_url=$8, is_published=$9 WHERE id=$10',
      [b.title, b.mealType, b.cuisine, b.prepMinutes, b.servings, b.description || null, b.instructions, b.imageUrl || null, b.isPublished, req.params.id]
    );
    if (!rowCount) throw notFound('Recipe');
    await writeIngredients(c, req.params.id, b.ingredients);
  });
  res.json({ id: req.params.id });
});

router.patch('/:id', authorize('admin'), validate({ params: idParams, body: z.object({ isPublished: z.boolean() }) }), async (req, res) => {
  const current = await query('SELECT description FROM recipes WHERE id = $1', [req.params.id]);
  if (req.body.isPublished) assertPublishable(current.rows[0]?.description);
  const { rows } = await query('UPDATE recipes SET is_published = $1 WHERE id = $2 RETURNING id, is_published', [req.body.isPublished, req.params.id]);
  if (!rows[0]) throw notFound('Recipe');
  res.json({ recipe: rows[0] });
});

router.delete('/:id', authorize('admin'), validate({ params: idParams }), async (req, res) => {
  const used = await query('SELECT COUNT(*)::int AS n FROM plan_meals WHERE recipe_id = $1', [req.params.id]);
  if (used.rows[0].n > 0) throw conflict('This recipe is used in ' + used.rows[0].n + ' saved meals. Unpublish it instead of deleting.');
  const r = await query('DELETE FROM recipes WHERE id = $1 RETURNING title', [req.params.id]);
  if (!r.rowCount) throw notFound('Recipe');
  await logActivity(req.user.id, 'recipe.deleted', 'Deleted recipe ' + r.rows[0].title);
  res.status(204).end();
});

// "400g" -> 400, "1kg" -> 1000, "250ml" -> 250, "1 litre" -> 1000 (when units match the ingredient); otherwise null
export function parseMeasure(measure = '', baseUnit) {
  const m = measure.toLowerCase().replace(',', '.').match(/([\d.]+)\s*(kg|g|ml|l|litre|liter)\b/);
  if (!m) return null;
  const n = parseFloat(m[1]);
  if (!(n > 0)) return null;
  const grams = { kg: 1000, g: 1 }[m[2]];
  const ml = { ml: 1, l: 1000, litre: 1000, liter: 1000 }[m[2]];
  if (baseUnit === 'g' && grams) return n * grams;
  if (baseUnit === 'ml' && ml) return n * ml;
  return null;
}

// Import a TheMealDB recipe as an unpublished draft, matching its ingredients to our catalogue.
router.post('/import/:externalId', authorize('admin'), validate({ params: z.object({ externalId: z.string().regex(/^\d{3,10}$/, 'Invalid TheMealDB id') }) }), async (req, res) => {
  let meal;
  try {
    meal = await lookupMeal(req.params.externalId);
  } catch (err) {
    throw new HttpError(502, 'TheMealDB is not reachable right now: ' + err.message);
  }
  if (!meal) throw notFound('TheMealDB recipe');
  const dupe = await query('SELECT id FROM recipes WHERE (source = $1 AND external_id = $2) OR title = $3', ['themealdb', meal.externalId, meal.title]);
  if (dupe.rowCount) throw conflict('This recipe is already in the catalogue');
  const { rows: all } = await query('SELECT id, name, base_unit FROM ingredients');
  const DEFAULT_QTY = { g: 200, ml: 30, pc: 1 };
  const matched = [];
  const unmatched = [];
  for (const ing of meal.ingredients) {
    const hit = findIngredient(ing.name, all);
    if (hit && !matched.some((m) => m.ingredientId === hit.id)) matched.push({ ingredientId: hit.id, name: hit.name, quantity: parseMeasure(ing.measure, hit.base_unit) ?? DEFAULT_QTY[hit.base_unit], measure: ing.measure });
    else if (!hit) unmatched.push(ing.name + (ing.measure ? ' (' + ing.measure + ')' : ''));
  }
  if (!matched.length) throw new HttpError(422, 'None of this recipe\'s ingredients exist in the EatEase catalogue yet', { unmatched });
  const intro = 'Imported from TheMealDB (' + (meal.category || 'recipe') + '). Check quantities before publishing.';
  const description = unmatched.length ? (UNMATCHED_NOTE + ' ' + unmatched.join(', ')).slice(0, 380) + '. ' + intro : intro;
  const id = await transaction(async (c) => {
    const { rows } = await c.query(
      "INSERT INTO recipes (title, meal_type, cuisine, prep_minutes, servings, description, instructions, image_url, source, external_id, is_published, created_by) VALUES ($1,'main',$2,45,4,$3,$4,$5,'themealdb',$6,FALSE,$7) RETURNING id",
      [meal.title, meal.area || 'International', description, meal.instructions.slice(0, 30), meal.imageUrl, meal.externalId, req.user.id]
    );
    await writeIngredients(c, rows[0].id, matched);
    await logActivity(req.user.id, 'recipe.imported', 'Imported ' + meal.title + ' from TheMealDB', c);
    return rows[0].id;
  });
  res.status(201).json({ id, matched, unmatched });
});

export default router;
