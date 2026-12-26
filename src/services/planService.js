import { query, transaction, logActivity } from '../db.js';
import { generatePlan, recalculate, swapOptions, missingIngredients, PlanError, SLOTS_BY_MEALS } from './planner.js';
import { badRequest, conflict, notFound } from '../utils/httpError.js';

// ---------- loading catalogue data in the shape the planner expects ----------
// With a planId, the catalogue also keeps what that saved plan already uses: its recipes even if they are
// unpublished now, and its products (at least the planned packs) even if they have since sold out.
export async function loadCatalogue(supermarketId, planId = null) {
  const [ings, recs, ris, prods] = await Promise.all([
    query('SELECT id, name, category, base_unit, allergens, animal, substitute_id FROM ingredients'),
    query(
      'SELECT id, title, meal_type, cuisine, prep_minutes, servings, is_published FROM recipes ' +
        'WHERE is_published OR id IN (SELECT recipe_id FROM plan_meals WHERE plan_id = $1)',
      [planId]
    ),
    query('SELECT recipe_id, ingredient_id, quantity FROM recipe_ingredients'),
    query(
      'SELECT p.id, p.ingredient_id, p.name, p.category, p.pack_label, p.pack_qty, p.price_jod, ' +
        'GREATEST(CASE WHEN p.is_active THEN p.stock ELSE 0 END, COALESCE(planned.packs, 0))::int AS stock FROM products p ' +
        'JOIN supermarkets s ON s.id = p.supermarket_id ' +
        'LEFT JOIN (SELECT product_id, SUM(packs) AS packs FROM shopping_list_items WHERE plan_id = $2 GROUP BY product_id) planned ON planned.product_id = p.id ' +
        "WHERE p.supermarket_id = $1 AND s.status = 'active' AND (p.is_active OR planned.packs > 0)",
      [supermarketId, planId]
    ),
  ]);
  const byRecipe = new Map();
  for (const ri of ris.rows) {
    if (!byRecipe.has(ri.recipe_id)) byRecipe.set(ri.recipe_id, []);
    byRecipe.get(ri.recipe_id).push({ ingredientId: ri.ingredient_id, quantity: ri.quantity });
  }
  return {
    ingredients: ings.rows.map((i) => ({ id: i.id, name: i.name, category: i.category, baseUnit: i.base_unit, allergens: i.allergens, animal: i.animal, substituteId: i.substitute_id })),
    recipes: recs.rows
      .map((r) => ({ id: r.id, title: r.title, mealType: r.meal_type, cuisine: r.cuisine, prepMinutes: r.prep_minutes, servings: r.servings, isPublished: r.is_published, ingredients: byRecipe.get(r.id) || [] }))
      .filter((r) => r.ingredients.length > 0),
    products: prods.rows.map((p) => ({ id: p.id, ingredientId: p.ingredient_id, name: p.name, category: p.category, packLabel: p.pack_label, packQty: p.pack_qty, price: p.price_jod, stock: p.stock })),
  };
}

async function activeStore(id) {
  const { rows } = await query("SELECT id, name, branch FROM supermarkets WHERE id = $1 AND status = 'active'", [id]);
  if (!rows[0]) throw new PlanError('INVALID_INPUT', 'Please choose an active supermarket');
  return rows[0];
}

// Food the shopper has at home, in the shape the planner expects.
async function loadKitchen(userId) {
  const { rows } = await query('SELECT ingredient_id, quantity FROM kitchen_items WHERE user_id = $1', [userId]);
  return rows.map((k) => ({ ingredientId: k.ingredient_id, quantity: k.quantity }));
}

// A plan whose food has left the kitchen is being cooked, so its meals and store stay as they are.
function assertNotTaken(plan) {
  if (plan.kitchen.takenAt) throw conflict('This plan has already used food from your kitchen, so it can no longer be changed');
}

async function saveMealsAndItems(client, planId, meals, items, keepChecked = new Set()) {
  await client.query('DELETE FROM plan_meals WHERE plan_id = $1', [planId]);
  await client.query('DELETE FROM shopping_list_items WHERE plan_id = $1', [planId]);
  for (const m of meals) {
    await client.query(
      'INSERT INTO plan_meals (plan_id, day_index, slot, recipe_id, servings, cost_jod, is_leftover) VALUES ($1,$2,$3,$4,$5,$6,$7)',
      [planId, m.day, m.slot, m.recipeId, m.servings, m.cost, m.isLeftover]
    );
  }
  for (const it of items) {
    await client.query(
      'INSERT INTO shopping_list_items (plan_id, ingredient_id, product_id, product_name, category, pack_label, quantity_needed, unit, packs, unit_price, line_cost, checked) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)',
      [planId, it.ingredientId, it.productId, it.productName, it.category, it.packLabel, it.quantityNeeded, it.unit, it.packs, it.unitPrice, it.lineCost, keepChecked.has(it.productId)]
    );
  }
}

// ---------- create ----------
export async function createPlan(userId, input) {
  const store = await activeStore(input.supermarketId);
  const cat = await loadCatalogue(store.id);
  const prefs = { allergies: input.allergies, diet: input.diet, disliked: input.disliked, maxPrepMinutes: input.maxPrepMinutes, cuisines: input.cuisines };
  const kitchen = input.useKitchen ? await loadKitchen(userId) : [];
  const result = generatePlan({
    ...cat,
    kitchen,
    prefs,
    budget: input.budget,
    days: input.periodDays,
    mealsPerDay: input.mealsPerDay,
    householdSize: input.householdSize,
    leftovers: input.leftovers,
    seed: input.seed,
  });
  if (result.status === 'over_budget' && !input.allowOverBudget) {
    throw new PlanError('BUDGET_TOO_LOW', 'Even the cheapest plan we can build costs JD ' + result.total.toFixed(2) + ' at ' + store.name + '. Raise the budget to at least JD ' + result.minimumBudget + ', reduce days or meals per day, or try another supermarket.', {
      minimumBudget: result.minimumBudget,
      cheapestTotal: result.total,
    });
  }
  const name = input.name || 'Week of ' + new Date().toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
  const planId = await transaction(async (client) => {
    const { rows } = await client.query(
      'INSERT INTO meal_plans (user_id, supermarket_id, name, budget_jod, period_days, household_size, meals_per_day, preferences, substitutions, total_cost, kitchen, kitchen_used, kitchen_saving) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING id',
      [userId, store.id, name, input.budget, input.periodDays, input.householdSize, input.mealsPerDay, { ...prefs, leftovers: input.leftovers, useKitchen: !!input.useKitchen, swaps: result.swaps, substitutionsApplied: result.substitutions }, JSON.stringify(result.subsMap), result.total, JSON.stringify(kitchen), JSON.stringify(result.fromKitchen), result.kitchenSaves]
    );
    await saveMealsAndItems(client, rows[0].id, result.meals, result.shoppingList);
    await logActivity(userId, 'plan.created', 'Generated "' + name + '" at ' + store.name + ' (JD ' + result.total.toFixed(2) + ' of ' + input.budget + ')', client);
    return rows[0].id;
  });
  return getPlan(userId, planId);
}

// ---------- read ----------
export async function getPlan(userId, planId, { isAdmin = false } = {}) {
  const { rows } = await query(
    'SELECT p.*, s.name AS supermarket_name, s.branch AS supermarket_branch FROM meal_plans p LEFT JOIN supermarkets s ON s.id = p.supermarket_id WHERE p.id = $1' + (isAdmin ? '' : ' AND p.user_id = $2'),
    isAdmin ? [planId] : [planId, userId]
  );
  const plan = rows[0];
  if (!plan) throw notFound('Plan');
  const [meals, items] = await Promise.all([
    query(
      'SELECT m.id, m.day_index, m.slot, m.recipe_id, m.servings, m.cost_jod, m.is_leftover, r.title, r.cuisine, r.prep_minutes, r.image_url, r.meal_type FROM plan_meals m JOIN recipes r ON r.id = m.recipe_id WHERE m.plan_id = $1 ORDER BY m.day_index, CASE m.slot WHEN \'breakfast\' THEN 0 WHEN \'lunch\' THEN 1 ELSE 2 END',
      [planId]
    ),
    query('SELECT * FROM shopping_list_items WHERE plan_id = $1 ORDER BY category, product_name', [planId]),
  ]);
  return {
    id: plan.id,
    name: plan.name,
    status: plan.status,
    supermarket: { id: plan.supermarket_id, name: plan.supermarket_name, branch: plan.supermarket_branch },
    budget: plan.budget_jod,
    total: plan.total_cost,
    remaining: Math.round((plan.budget_jod - plan.total_cost) * 1000) / 1000,
    periodDays: plan.period_days,
    householdSize: plan.household_size,
    mealsPerDay: plan.meals_per_day,
    preferences: plan.preferences,
    kitchen: { used: plan.kitchen_used, saves: plan.kitchen_saving, takenAt: plan.kitchen_taken_at },
    createdAt: plan.created_at,
    updatedAt: plan.updated_at,
    meals: meals.rows.map((m) => ({ id: m.id, day: m.day_index, slot: m.slot, recipeId: m.recipe_id, title: m.title, cuisine: m.cuisine, prepMinutes: m.prep_minutes, imageUrl: m.image_url, servings: m.servings, cost: m.cost_jod, isLeftover: m.is_leftover })),
    shoppingList: items.rows.map((i) => ({ id: i.id, ingredientId: i.ingredient_id, productId: i.product_id, productName: i.product_name, category: i.category, packLabel: i.pack_label, quantityNeeded: i.quantity_needed, unit: i.unit, packs: i.packs, unitPrice: i.unit_price, lineCost: i.line_cost, checked: i.checked })),
  };
}

async function planContext(userId, planId) {
  const plan = await getPlan(userId, planId);
  assertNotTaken(plan);
  const { rows } = await query('SELECT substitutions, kitchen FROM meal_plans WHERE id = $1', [planId]);
  if (!plan.supermarket.id) throw new PlanError('UNAVAILABLE', 'The supermarket of this plan no longer exists; generate a new plan');
  const store = await query('SELECT status FROM supermarkets WHERE id = $1', [plan.supermarket.id]);
  if (store.rows[0]?.status !== 'active') throw new PlanError('UNAVAILABLE', plan.supermarket.name + ' is not available on EatEase right now, so meals cannot be swapped');
  const cat = await loadCatalogue(plan.supermarket.id, planId);
  const meals = plan.meals.map((m) => ({ id: m.id, day: m.day, slot: m.slot, recipeId: m.recipeId, servings: m.servings, isLeftover: m.isLeftover }));
  return { plan, cat, meals, subsMap: rows[0].substitutions || [], kitchen: rows[0].kitchen };
}

// ---------- compare supermarkets ----------
// Prices the plan's meals with one store's products. Returns { result } or { reason } when the store cannot supply them.
async function priceAtStore(storeId, { plan, meals, subsMap, kitchen }) {
  const cat = await loadCatalogue(storeId, plan.id);
  try {
    return { result: recalculate({ meals, ...cat, prefs: plan.preferences, householdSize: plan.householdSize, subsMap, kitchen }) };
  } catch (err) {
    if (!(err instanceof PlanError)) throw err;
    const missing = missingIngredients({ meals, ...cat, prefs: plan.preferences, subsMap, kitchen });
    return { reason: missing.length ? 'Not enough in stock: ' + missing.join(', ') : err.message };
  }
}

async function planMeals(userId, planId) {
  const plan = await getPlan(userId, planId);
  const { rows } = await query('SELECT substitutions, kitchen FROM meal_plans WHERE id = $1', [planId]);
  const meals = plan.meals.map((m) => ({ day: m.day, slot: m.slot, recipeId: m.recipeId, servings: m.servings, isLeftover: m.isLeftover }));
  return { plan, meals, subsMap: rows[0].substitutions || [], kitchen: rows[0].kitchen };
}

// The same meals priced today at every active supermarket, cheapest first; stores that cannot supply them come last.
export async function compareStores(userId, planId) {
  const priceable = await planMeals(userId, planId);
  const { plan } = priceable;
  const { rows: stores } = await query("SELECT id, name, branch, city FROM supermarkets WHERE status = 'active' ORDER BY name");
  const priced = [];
  for (const store of stores) {
    const { result, reason } = await priceAtStore(store.id, priceable);
    priced.push({ supermarketId: store.id, name: store.name, branch: store.branch, city: store.city, isCurrent: store.id === plan.supermarket.id, available: !!result, total: result?.total ?? null, reason: reason ?? null });
  }
  // when today's stock cannot price the plan at its own store, fall back to what was saved
  const currentTotal = priced.find((s) => s.isCurrent && s.available)?.total ?? plan.total;
  const options = priced.map((s) => ({ ...s, withinBudget: s.available && s.total <= plan.budget, savesVsCurrent: s.available ? Math.round((currentTotal - s.total) * 1000) / 1000 : null }));
  options.sort((a, b) => b.available - a.available || a.total - b.total);
  return { currentTotal, savedTotal: plan.total, budget: plan.budget, options };
}

// Keeps the meals and moves the plan to another supermarket: new products, prices and total.
export async function movePlan(userId, planId, supermarketId) {
  const store = await activeStore(supermarketId);
  const priceable = await planMeals(userId, planId);
  const { plan } = priceable;
  assertNotTaken(plan);
  if (plan.supermarket.id === store.id) throw new PlanError('INVALID_INPUT', 'This plan already uses ' + store.name);
  const { result, reason } = await priceAtStore(store.id, priceable);
  if (!result) throw new PlanError('UNAVAILABLE', store.name + ' cannot supply this plan. ' + reason);
  await transaction(async (client) => {
    // the savings listed on the plan were worked out with the old store's prices, so they no longer apply
    await client.query(
      "UPDATE meal_plans SET supermarket_id = $1, total_cost = $2, substitutions = $3, preferences = preferences || '{\"substitutionsApplied\": []}'::jsonb, kitchen_used = $4, kitchen_saving = $5, updated_at = NOW() WHERE id = $6",
      [store.id, result.total, JSON.stringify(result.subsMap), JSON.stringify(result.fromKitchen), result.kitchenSaves, planId]
    );
    await saveMealsAndItems(client, planId, result.meals, result.shoppingList);
    await logActivity(userId, 'plan.moved', 'Moved "' + plan.name + '" to ' + store.name + ' (JD ' + result.total.toFixed(2) + ')', client);
  });
  return getPlan(userId, planId);
}

// ---------- swap ----------
export async function getSwapOptions(userId, planId, mealId) {
  const { plan, cat, meals, subsMap, kitchen } = await planContext(userId, planId);
  const index = meals.findIndex((m) => m.id === mealId);
  if (index < 0) throw notFound('Meal');
  const options = swapOptions({ meals, index, currentTotal: plan.total, ...cat, prefs: plan.preferences, householdSize: plan.householdSize, subsMap, kitchen });
  return options.map((o) => ({ ...o, withinBudget: o.newTotal <= plan.budget, savesVsCurrent: -o.delta }));
}

export async function swapMeal(userId, planId, mealId, recipeId) {
  const { plan, cat, meals, subsMap, kitchen } = await planContext(userId, planId);
  const index = meals.findIndex((m) => m.id === mealId);
  if (index < 0) throw notFound('Meal');
  if (meals[index].isLeftover) throw new PlanError('INVALID_INPUT', 'Leftover meals follow the previous dinner; swap that dinner instead');
  const recipe = cat.recipes.find((r) => r.id === recipeId && r.isPublished);
  if (!recipe) throw notFound('Recipe');
  const slotPool = meals[index].slot === 'breakfast' ? 'breakfast' : 'main';
  if (recipe.mealType !== slotPool) throw new PlanError('INVALID_INPUT', recipe.title + ' is not a ' + slotPool + ' recipe');
  meals[index].recipeId = recipeId;
  const res = recalculate({ meals, ...cat, prefs: plan.preferences, householdSize: plan.householdSize, subsMap, kitchen });
  const checked = new Set(plan.shoppingList.filter((i) => i.checked).map((i) => i.productId));
  await transaction(async (client) => {
    await client.query('UPDATE meal_plans SET total_cost = $1, substitutions = $2, kitchen_used = $3, kitchen_saving = $4, updated_at = NOW() WHERE id = $5', [res.total, JSON.stringify(res.subsMap), JSON.stringify(res.fromKitchen), res.kitchenSaves, planId]);
    await saveMealsAndItems(client, planId, res.meals, res.shoppingList, checked);
  });
  return getPlan(userId, planId);
}

// ---------- take the used food out of the kitchen ----------
export async function takeKitchenFood(userId, planId) {
  await transaction(async (client) => {
    // the row lock stops two clicks from taking the food twice
    const { rows } = await client.query('SELECT kitchen_used, kitchen_taken_at FROM meal_plans WHERE id = $1 AND user_id = $2 FOR UPDATE', [planId, userId]);
    if (!rows[0]) throw notFound('Plan');
    if (rows[0].kitchen_taken_at) throw conflict('The food for this plan has already been taken out of your kitchen');
    if (!rows[0].kitchen_used.length) throw badRequest('This plan does not use anything from your kitchen');
    for (const { ingredientId, quantity } of rows[0].kitchen_used) {
      await client.query('DELETE FROM kitchen_items WHERE user_id = $1 AND ingredient_id = $2 AND quantity <= $3', [userId, ingredientId, quantity]);
      await client.query('UPDATE kitchen_items SET quantity = quantity - $3, updated_at = NOW() WHERE user_id = $1 AND ingredient_id = $2', [userId, ingredientId, quantity]);
    }
    await client.query('UPDATE meal_plans SET kitchen_taken_at = NOW(), updated_at = NOW() WHERE id = $1', [planId]);
  });
  return getPlan(userId, planId);
}

// ---------- regenerate with same settings ----------
const MAX_PLAN_NAME = 100;
const COPY_SUFFIX = ' (new)';
// "Week 1" -> "Week 1 (new)", and stays "Week 1 (new)" however often the plan is regenerated.
export function copyName(name) {
  const original = name.endsWith(COPY_SUFFIX) ? name.slice(0, -COPY_SUFFIX.length) : name;
  return original.slice(0, MAX_PLAN_NAME - COPY_SUFFIX.length) + COPY_SUFFIX;
}

export async function regeneratePlan(userId, planId) {
  const plan = await getPlan(userId, planId);
  const p = plan.preferences;
  const fresh = await createPlan(userId, {
    supermarketId: plan.supermarket.id,
    budget: plan.budget,
    periodDays: plan.periodDays,
    mealsPerDay: plan.mealsPerDay,
    householdSize: plan.householdSize,
    allergies: p.allergies || [],
    diet: p.diet || 'none',
    disliked: p.disliked || [],
    maxPrepMinutes: p.maxPrepMinutes,
    cuisines: p.cuisines || [],
    leftovers: !!p.leftovers,
    useKitchen: !!p.useKitchen,
    name: copyName(plan.name),
    allowOverBudget: false,
  });
  return fresh;
}

export const slotsFor = (mealsPerDay) => SLOTS_BY_MEALS[mealsPerDay];
