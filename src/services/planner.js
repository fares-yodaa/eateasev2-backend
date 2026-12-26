// EatEase budget planner: pure functions, no database access (unit tested in tests/planner.test.js).
//
// Inputs are plain objects:
//   ingredient: { id, name, allergens: string[], animal: 'none'|'dairy'|'egg'|'meat'|'fish', substituteId, baseUnit }
//   recipe:     { id, title, mealType: 'breakfast'|'main', cuisine, prepMinutes, servings, ingredients: [{ ingredientId, quantity }] }
//   product:    { id, ingredientId, name, category, packLabel, packQty, price, stock }
//   prefs:      { allergies, diet, disliked, maxPrepMinutes, cuisines }
//   kitchen:    [{ ingredientId, quantity }] food the shopper already has, used before anything is bought

export class PlanError extends Error {
  constructor(code, message, extra = {}) {
    super(message);
    this.code = code;
    Object.assign(this, extra);
  }
}

export const SLOTS_BY_MEALS = { 1: ['dinner'], 2: ['lunch', 'dinner'], 3: ['breakfast', 'lunch', 'dinner'] };
const poolFor = (slot) => (slot === 'breakfast' ? 'breakfast' : 'main');
const EPSILON = 1e-9;
const MAX_SWAP_ROUNDS = 60;
const round3 = (n) => Math.round(n * 1000) / 1000;

// Small seeded PRNG so a plan is reproducible for the same seed (mulberry32).
export function makeRng(seed = Date.now()) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Cheapest in-stock product per ingredient, compared by price per base unit.
export function buildPriceIndex(products) {
  const index = new Map();
  for (const p of products) {
    if (!p.ingredientId || p.stock <= 0 || p.packQty <= 0) continue;
    const unitPrice = p.price / p.packQty;
    const cur = index.get(p.ingredientId);
    if (!cur || unitPrice < cur.unitPrice) index.set(p.ingredientId, { ...p, unitPrice });
  }
  return index;
}

// Every in-stock product per ingredient, cheapest per base unit first.
export function buildProductIndex(products) {
  const index = new Map();
  for (const p of products) {
    if (!p.ingredientId || p.stock <= 0 || p.packQty <= 0) continue;
    if (!index.has(p.ingredientId)) index.set(p.ingredientId, []);
    index.get(p.ingredientId).push({ ...p, unitPrice: p.price / p.packQty });
  }
  for (const list of index.values()) list.sort((a, b) => a.unitPrice - b.unitPrice);
  return index;
}

const BLOCKED_ANIMALS = { none: [], pescatarian: ['meat'], vegetarian: ['meat', 'fish'], vegan: ['meat', 'fish', 'dairy', 'egg'] };

export function ingredientAllowed(ing, prefs = {}) {
  if (!ing) return false;
  const allergies = (prefs.allergies || []).map((a) => a.toLowerCase());
  if (ing.allergens.some((a) => allergies.includes(a.toLowerCase()))) return false;
  const blocked = BLOCKED_ANIMALS[prefs.diet || 'none'] || [];
  if (blocked.includes(ing.animal)) return false;
  const disliked = (prefs.disliked || []).map((d) => d.toLowerCase().trim()).filter(Boolean);
  if (disliked.some((d) => ing.name.toLowerCase().includes(d))) return false;
  return true;
}

// Picks a cheaper allowed + available substitute for an ingredient, or null.
export function cheaperSubstitute(ingId, ctx) {
  const ing = ctx.ingredientsById.get(ingId);
  if (!ing || !ing.substituteId) return null;
  const sub = ctx.ingredientsById.get(ing.substituteId);
  const subProduct = ctx.priceIndex.get(ing.substituteId);
  if (!sub || !subProduct || !ingredientAllowed(sub, ctx.prefs)) return null;
  if (sub.baseUnit && ing.baseUnit && sub.baseUnit !== ing.baseUnit) return null;
  const orig = ctx.priceIndex.get(ingId);
  if (orig && subProduct.unitPrice >= orig.unitPrice) return null;
  return sub.id;
}

const effective = (ingId, subs) => (subs && subs.has(ingId) ? subs.get(ingId) : ingId);

// Quantity of each (substituted) ingredient a recipe needs for N servings.
function recipeNeeds(recipe, servings, subs) {
  const needs = new Map();
  for (const { ingredientId, quantity } of recipe.ingredients) {
    const id = effective(ingredientId, subs);
    needs.set(id, (needs.get(id) || 0) + (quantity * servings) / recipe.servings);
  }
  return needs;
}

// Lowers what is left in the kitchen by what a meal needs.
function takeFromKitchen(kitchen, needs) {
  for (const [id, qty] of needs) if (kitchen.has(id)) kitchen.set(id, Math.max(0, kitchen.get(id) - qty));
}

// A recipe is eligible if every (possibly substituted) ingredient is allowed and can be bought in stock.
// An ingredient this store does not sell is still fine when the shopper has some at home.
export function isRecipeEligible(recipe, ctx, subs = ctx.subs) {
  if (ctx.prefs.maxPrepMinutes && recipe.prepMinutes > ctx.prefs.maxPrepMinutes) return false;
  return recipe.ingredients.every(({ ingredientId }) => {
    let id = effective(ingredientId, subs);
    let ing = ctx.ingredientsById.get(id);
    if (!ingredientAllowed(ing, ctx.prefs) || !ctx.priceIndex.has(id)) {
      // allergy/diet/stock problem: try the ingredient's substitute instead
      const alt = ing && ing.substituteId;
      const altIng = ctx.ingredientsById.get(alt);
      if (!alt || !ingredientAllowed(altIng, ctx.prefs) || !ctx.priceIndex.has(alt)) return ingredientAllowed(ing, ctx.prefs) && ctx.kitchen.has(id);
      if (subs) subs.set(ingredientId, alt);
      id = alt;
    }
    return true;
  });
}

// Proportional cost of cooking a recipe for N servings (what the meal "uses").
// Whatever is still in `kitchen` (ingredient id -> quantity) is free.
export function recipeCost(recipe, servings, ctx, subs = ctx.subs, kitchen = new Map()) {
  let total = 0;
  for (const [id, needed] of recipeNeeds(recipe, servings, subs)) {
    const toBuy = needed - (kitchen.get(id) || 0);
    if (toBuy <= EPSILON) continue;
    const p = ctx.priceIndex.get(id);
    if (!p) return Infinity;
    total += p.unitPrice * toBuy;
  }
  return round3(total);
}

// Total quantity of each (substituted) ingredient the cooked meals need.
function ingredientNeeds(meals, ctx, subs) {
  const need = new Map();
  for (const m of meals) {
    if (m.isLeftover) continue;
    for (const [id, qty] of recipeNeeds(ctx.recipesById.get(m.recipeId), m.servings, subs)) need.set(id, (need.get(id) || 0) + qty);
  }
  return need;
}

// Chooses whole packs for a quantity, cheapest product first, never more packs than are in stock.
// `missing` is the quantity the store cannot supply (0 when the need is covered).
export function allocatePacks(quantity, products = []) {
  const lines = [];
  let missing = quantity;
  for (const product of products) {
    if (missing <= EPSILON) break;
    const packs = Math.min(Math.ceil(missing / product.packQty - EPSILON), product.stock);
    lines.push({ product, packs, quantity: Math.min(missing, packs * product.packQty) });
    missing -= packs * product.packQty;
  }
  return { lines, missing: missing > EPSILON ? missing : 0 };
}

// Aggregates ingredient needs over all meals and rounds up to whole packs (what you actually pay).
// Food from the kitchen is used first and listed in `fromKitchen`, so only the rest is bought.
// `shortages` names the ingredients the store does not have enough of.
export function buildShoppingList(meals, ctx, subs = ctx.subs) {
  const items = [];
  const shortages = [];
  const fromKitchen = [];
  for (const [ingredientId, needed] of ingredientNeeds(meals, ctx, subs)) {
    const ing = ctx.ingredientsById.get(ingredientId);
    const owned = Math.min(needed, ctx.kitchen.get(ingredientId) || 0);
    if (owned > EPSILON) fromKitchen.push({ ingredientId, name: ing.name, quantity: Math.round(owned * 100) / 100, unit: ing.baseUnit || 'g' });
    const { lines, missing } = allocatePacks(needed - owned, ctx.productIndex.get(ingredientId));
    if (missing) shortages.push(ing.name);
    for (const { product, packs, quantity } of lines) {
      items.push({
        ingredientId,
        productId: product.id,
        productName: product.name,
        category: product.category,
        packLabel: product.packLabel,
        quantityNeeded: Math.round(quantity * 100) / 100,
        unit: ing.baseUnit || 'g',
        packs,
        unitPrice: product.price,
        lineCost: round3(packs * product.price),
      });
    }
  }
  items.sort((a, b) => a.category.localeCompare(b.category) || a.productName.localeCompare(b.productName));
  const total = round3(items.reduce((s, i) => s + i.lineCost, 0));
  return { items, total, shortages, fromKitchen };
}

// How much less the shopping list costs because of the food already at home (in whole packs).
function kitchenSaving(meals, ctx, total) {
  if (!ctx.kitchen.size) return 0;
  return round3(Math.max(0, buildShoppingList(meals, { ...ctx, kitchen: new Map() }).total - total));
}

export function createContext({ recipes, ingredients, products, prefs = {}, kitchen = [] }) {
  const ingredientsById = new Map(ingredients.map((i) => [i.id, i]));
  const recipesById = new Map(recipes.map((r) => [r.id, r]));
  return { ingredientsById, recipesById, priceIndex: buildPriceIndex(products), productIndex: buildProductIndex(products), kitchen: new Map(kitchen.map((k) => [k.ingredientId, k.quantity])), prefs, subs: new Map() };
}

function buildSlots(days, mealsPerDay, leftovers) {
  const types = SLOTS_BY_MEALS[mealsPerDay];
  if (!types) throw new PlanError('INVALID_INPUT', 'mealsPerDay must be 1, 2 or 3');
  const slots = [];
  for (let d = 0; d < days; d++) for (const slot of types) slots.push({ day: d, slot, isLeftover: leftovers && slot === 'lunch' && types.includes('dinner') && d > 0 });
  return slots;
}

// Recomputes servings / leftover links / per-meal cost after any change.
function finalizeMeals(meals, householdSize, ctx) {
  for (const m of meals) m.servings = householdSize;
  for (const m of meals) {
    if (!m.isLeftover) continue;
    const prevDinner = meals.find((x) => x.day === m.day - 1 && x.slot === 'dinner');
    m.recipeId = prevDinner.recipeId;
    prevDinner.servings = householdSize * 2; // cook double, eat half tomorrow at lunch
  }
  const kitchen = new Map(ctx.kitchen); // used up meal by meal, in plan order
  for (const m of meals) {
    if (m.isLeftover) {
      m.cost = 0;
      continue;
    }
    const recipe = ctx.recipesById.get(m.recipeId);
    m.cost = recipeCost(recipe, m.servings, ctx, ctx.subs, kitchen);
    takeFromKitchen(kitchen, recipeNeeds(recipe, m.servings, ctx.subs));
  }
  return meals;
}

// Shopping-list total for a set of meals; Infinity when the store cannot supply them.
function totalFor(meals, householdSize, ctx, subs = ctx.subs) {
  const copy = finalizeMeals(meals.map((m) => ({ ...m })), householdSize, ctx);
  const { total, shortages } = buildShoppingList(copy, ctx, subs);
  return shortages.length ? Infinity : total;
}

const withRecipe = (meals, index, recipeId) => meals.map((m, i) => (i === index ? { ...m, recipeId } : m));
const sameDayRecipes = (meals, index) => meals.filter((m, i) => i !== index && m.day === meals[index].day).map((m) => m.recipeId);

// Redirects `from` (and anything already replaced by it) to `to`.
function addSubstitution(subs, from, to) {
  const next = new Map(subs);
  for (const [k, v] of next) if (v === from) next.set(k, to);
  return next.set(from, to);
}

// Fills every cooked slot with the lowest-scoring recipe the remaining stock can still supply.
function pickMeals(slots, pools, householdSize, ctx, scoreRecipe) {
  const meals = slots.map((s) => ({ ...s, recipeId: null }));
  const used = new Map(); // ingredient -> quantity already planned
  const kitchen = new Map(ctx.kitchen); // what is still at home after the meals picked so far
  const inStock = (r, servings) =>
    [...recipeNeeds(r, servings, ctx.subs)].every(([id, qty]) => !allocatePacks((used.get(id) || 0) + qty - (ctx.kitchen.get(id) || 0), ctx.productIndex.get(id)).missing);

  for (const m of meals) {
    if (m.isLeftover) continue;
    const feedsNextLunch = m.slot === 'dinner' && meals.some((x) => x.isLeftover && x.day === m.day + 1);
    const servings = householdSize * (feedsNextLunch ? 2 : 1);
    let best = null;
    for (const r of pools[poolFor(m.slot)]) {
      if (!inStock(r, servings)) continue;
      const cost = recipeCost(r, servings, ctx, ctx.subs, kitchen);
      const fullCost = kitchen.size ? recipeCost(r, servings, ctx) : cost;
      const score = scoreRecipe({ recipe: r, meal: m, meals, cost, fullCost });
      if (!best || score < best.score) best = { r, score, cost };
    }
    if (!best) throw new PlanError('NOT_ENOUGH_STOCK', 'This supermarket does not have enough stock for the whole plan. Try fewer days, fewer meals a day or another supermarket.');
    m.recipeId = best.r.id;
    const needs = recipeNeeds(best.r, servings, ctx.subs);
    for (const [id, qty] of needs) used.set(id, (used.get(id) || 0) + qty);
    takeFromKitchen(kitchen, needs);
    scoreRecipe.onPick?.(best);
  }
  return meals;
}

// How strongly a recipe that is mostly made from food at home is preferred.
const KITCHEN_BONUS = 1.2;

// Scores recipes by closeness to the remaining budget per slot, with variety rules and a little randomness.
function budgetScorer({ budget, slotCount, cuisines, rng }) {
  const favourites = cuisines.map((c) => c.toLowerCase());
  const uses = new Map();
  let spent = 0;
  let remainingSlots = slotCount;

  const score = ({ recipe, meal, meals, cost, fullCost }) => {
    const target = (budget * 0.97 - spent) / remainingSlots;
    const planned = meals.filter((x) => x.recipeId === recipe.id);
    let points = Math.abs(cost - target) / Math.max(target, 0.5);
    if (cost > target) points += 0.6; // prefer staying under the per-meal target
    if (planned.some((x) => x.day === meal.day)) points += 50;
    if (planned.some((x) => x.day >= meal.day - 2)) points += 3;
    points += (uses.get(recipe.id) || 0) * 1.5;
    if (favourites.includes((recipe.cuisine || '').toLowerCase())) points -= 0.4;
    if (fullCost > cost) points -= KITCHEN_BONUS * (Number.isFinite(fullCost) ? 1 - cost / fullCost : 1);
    return points + rng() * 0.5;
  };
  score.onPick = ({ r, cost }) => {
    uses.set(r.id, (uses.get(r.id) || 0) + 1);
    spent += cost;
    remainingSlots--;
  };
  return score;
}

// Scores recipes by cost only. No randomness, so the same request always gives the same answer.
const cheapestScorer = ({ recipe, meal, meals, cost }) => cost + (meals.some((x) => x.day === meal.day && x.recipeId === recipe.id) ? 1000 : 0);

/**
 * Lowers the total until it reaches `target` or nothing helps any more:
 * 1) cheaper ingredient substitutions (e.g. basmati -> Egyptian rice), 2) cheaper meal swaps.
 * Every step is priced on the whole shopping list and skipped if the store lacks the stock.
 */
function reduceCost(meals, target, pools, householdSize, ctx) {
  const substitutions = [];
  const swaps = [];
  let total = totalFor(meals, householdSize, ctx);

  const planned = new Set(ingredientNeeds(finalizeMeals(meals.map((m) => ({ ...m })), householdSize, ctx), ctx, ctx.subs).keys());
  const candidates = [...planned].map((id) => [id, cheaperSubstitute(id, ctx)]).filter(([, to]) => to);
  while (total > target && candidates.length) {
    let best = null;
    candidates.forEach(([from, to], index) => {
      const subs = addSubstitution(ctx.subs, from, to);
      const newTotal = totalFor(meals, householdSize, ctx, subs);
      if (newTotal < (best ? best.total : total)) best = { index, subs, total: newTotal };
    });
    if (!best) break;
    const [from, to] = candidates.splice(best.index, 1)[0];
    ctx.subs = best.subs;
    substitutions.push({ fromIngredientId: from, toIngredientId: to, from: ctx.ingredientsById.get(from).name, to: ctx.ingredientsById.get(to).name, saves: round3(total - best.total) });
    total = best.total;
  }

  for (let round = 0; total > target && round < MAX_SWAP_ROUNDS; round++) {
    let best = null;
    meals.forEach((m, index) => {
      if (m.isLeftover) return;
      const sameDay = sameDayRecipes(meals, index);
      for (const r of pools[poolFor(m.slot)]) {
        if (r.id === m.recipeId || sameDay.includes(r.id)) continue;
        const newTotal = totalFor(withRecipe(meals, index, r.id), householdSize, ctx);
        if (newTotal < total - 0.001 && (!best || newTotal < best.total)) best = { index, recipeId: r.id, total: newTotal };
      }
    });
    if (!best) break;
    const { day, slot, recipeId } = meals[best.index];
    swaps.push({ day, slot, fromRecipeId: recipeId, toRecipeId: best.recipeId, saves: round3(total - best.total) });
    meals = withRecipe(meals, best.index, best.recipeId);
    total = best.total;
  }
  return { meals, substitutions, swaps, subs: ctx.subs, total };
}

/**
 * Generates a plan that tries to stay under budget.
 * 1) A varied plan aimed at the budget, made cheaper if it is over.
 * 2) If that is still over, the cheapest plan. It does not depend on the budget or the seed, so the
 *    minimum budget quoted from it is accepted when the shopper asks again with that amount.
 */
export function generatePlan({ recipes, ingredients, products, prefs = {}, budget, days = 7, mealsPerDay = 2, householdSize = 2, leftovers = false, kitchen = [], seed }) {
  if (!(budget > 0)) throw new PlanError('INVALID_INPUT', 'budget must be greater than 0');
  if (!(days >= 1 && days <= 14)) throw new PlanError('INVALID_INPUT', 'days must be between 1 and 14');
  if (!(householdSize >= 1 && householdSize <= 12)) throw new PlanError('INVALID_INPUT', 'householdSize must be between 1 and 12');

  const ctx = createContext({ recipes, ingredients, products, prefs, kitchen });
  const slots = buildSlots(days, mealsPerDay, leftovers);

  const pools = { breakfast: [], main: [] };
  for (const r of recipes) if (isRecipeEligible(r, ctx)) pools[r.mealType].push(r);
  for (const slot of new Set(slots.map((s) => poolFor(s.slot)))) {
    if (pools[slot].length === 0) throw new PlanError('NO_RECIPES', 'No ' + slot + ' recipes match these preferences at this supermarket. Try relaxing the diet, allergies or cooking time.');
  }

  const scorer = budgetScorer({ budget, slotCount: slots.filter((s) => !s.isLeftover).length, cuisines: prefs.cuisines || [], rng: makeRng(seed) });
  const attempt = (scoreRecipe, target) => {
    const own = { ...ctx, subs: new Map(ctx.subs) };
    return reduceCost(pickMeals(slots, pools, householdSize, own, scoreRecipe), target, pools, householdSize, own);
  };
  let plan = null;
  try {
    plan = attempt(scorer, budget);
  } catch (err) {
    if (err.code !== 'NOT_ENOUGH_STOCK') throw err; // the cheapest plan may still fit the stock
  }
  if (!plan || plan.total > budget) plan = attempt(cheapestScorer, 0);

  const finalCtx = { ...ctx, subs: plan.subs };
  const meals = finalizeMeals(plan.meals.map((m) => ({ ...m })), householdSize, finalCtx);
  const list = buildShoppingList(meals, finalCtx);
  return {
    status: list.total <= budget ? 'ok' : 'over_budget',
    budget,
    total: list.total,
    remaining: round3(budget - list.total),
    minimumBudget: list.total > budget ? Math.ceil(list.total) : null,
    meals: meals.map(({ day, slot, recipeId, servings, cost, isLeftover }) => ({ day, slot, recipeId, servings, cost, isLeftover })),
    shoppingList: list.items,
    fromKitchen: list.fromKitchen,
    kitchenSaves: kitchenSaving(meals, finalCtx, list.total),
    substitutions: plan.substitutions,
    swaps: plan.swaps,
    subsMap: [...plan.subs.entries()],
  };
}

// Explains why a saved plan can no longer be priced, or returns null when it can.
function planProblem(meals, ctx) {
  for (const m of meals) {
    const r = ctx.recipesById.get(m.recipeId);
    if (!r) return 'A recipe in this plan no longer exists';
    if (!m.isLeftover && !isRecipeEligible(r, ctx)) return r.title + ' is not available at this supermarket or does not match the preferences';
  }
  return null;
}

// Recalculates a saved plan after a meal swap (keeps the plan's substitutions).
export function recalculate({ meals, recipes, ingredients, products, prefs, householdSize, subsMap = [], kitchen = [] }) {
  const ctx = createContext({ recipes, ingredients, products, prefs, kitchen });
  ctx.subs = new Map(subsMap);
  const problem = planProblem(meals, ctx);
  if (problem) throw new PlanError('UNAVAILABLE', problem);
  const final = finalizeMeals(meals.map((m) => ({ ...m })), householdSize, ctx);
  const list = buildShoppingList(final, ctx);
  if (list.shortages.length) throw new PlanError('NOT_ENOUGH_STOCK', 'Not enough stock for this plan: ' + list.shortages.join(', '));
  return { meals: final, shoppingList: list.items, total: list.total, fromKitchen: list.fromKitchen, kitchenSaves: kitchenSaving(final, ctx, list.total), subsMap: [...ctx.subs.entries()] };
}

// Names every ingredient a store cannot supply for these meals (empty when it can, or when a recipe is gone).
export function missingIngredients({ meals, recipes, ingredients, products, prefs, subsMap = [], kitchen = [] }) {
  const ctx = createContext({ recipes, ingredients, products, prefs, kitchen });
  ctx.subs = new Map(subsMap);
  if (meals.some((m) => !ctx.recipesById.has(m.recipeId))) return [];
  for (const m of meals) isRecipeEligible(ctx.recipesById.get(m.recipeId), ctx); // fills in the substitutes this store needs
  return buildShoppingList(meals, ctx).shortages;
}

// Alternatives for one meal slot, cheapest first, with the new plan total for each.
// `currentTotal` is the saved total, because today's products may no longer be able to price the old plan.
export function swapOptions({ meals, index, currentTotal, recipes, ingredients, products, prefs, householdSize, subsMap = [], kitchen = [], limit = 6 }) {
  const m = meals[index];
  if (!m) throw new PlanError('NOT_FOUND', 'Meal not found');
  if (m.isLeftover) throw new PlanError('INVALID_INPUT', 'Leftover meals follow the previous dinner; swap that dinner instead');
  const sameDay = sameDayRecipes(meals, index);
  const out = [];
  let problem = null;
  for (const r of recipes) {
    if (r.isPublished === false || r.id === m.recipeId || sameDay.includes(r.id) || r.mealType !== poolFor(m.slot)) continue;
    try {
      const plan = recalculate({ meals: withRecipe(meals, index, r.id), recipes, ingredients, products, prefs, householdSize, subsMap, kitchen });
      out.push({ recipeId: r.id, title: r.title, cuisine: r.cuisine, prepMinutes: r.prepMinutes, mealCost: plan.meals[index].cost, newTotal: plan.total, delta: round3(plan.total - currentTotal) });
    } catch (err) {
      if (!(err instanceof PlanError)) throw err;
      problem = err; // this recipe does not fit; keep looking
    }
  }
  if (!out.length && problem) {
    const ctx = createContext({ recipes, ingredients, products, prefs, kitchen });
    ctx.subs = new Map(subsMap);
    const blocker = planProblem(meals.filter((_, i) => i !== index && !meals[i].isLeftover), ctx);
    if (blocker) throw new PlanError('UNAVAILABLE', blocker + '. Swap that meal first or generate a new plan.');
  }
  out.sort((a, b) => a.newTotal - b.newTotal);
  return out.slice(0, limit);
}
