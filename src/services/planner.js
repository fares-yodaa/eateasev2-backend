// EatEase budget planner: pure functions, no database access (unit tested in tests/planner.test.js).
//
// Inputs are plain objects:
//   ingredient: { id, name, allergens: string[], animal: 'none'|'dairy'|'egg'|'meat'|'fish', substituteId, baseUnit }
//   recipe:     { id, title, mealType: 'breakfast'|'main', cuisine, prepMinutes, servings, ingredients: [{ ingredientId, quantity }] }
//   product:    { id, ingredientId, name, category, packLabel, packQty, price, stock }
//   prefs:      { allergies, diet, disliked, maxPrepMinutes, cuisines }

export class PlanError extends Error {
  constructor(code, message, extra = {}) {
    super(message);
    this.code = code;
    Object.assign(this, extra);
  }
}

export const SLOTS_BY_MEALS = { 1: ['dinner'], 2: ['lunch', 'dinner'], 3: ['breakfast', 'lunch', 'dinner'] };
const poolFor = (slot) => (slot === 'breakfast' ? 'breakfast' : 'main');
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

// A recipe is eligible if every (possibly substituted) ingredient is allowed and sold in stock.
export function isRecipeEligible(recipe, ctx, subs = ctx.subs) {
  if (ctx.prefs.maxPrepMinutes && recipe.prepMinutes > ctx.prefs.maxPrepMinutes) return false;
  return recipe.ingredients.every(({ ingredientId }) => {
    let id = effective(ingredientId, subs);
    let ing = ctx.ingredientsById.get(id);
    if (!ingredientAllowed(ing, ctx.prefs) || !ctx.priceIndex.has(id)) {
      // allergy/diet/stock problem: try the ingredient's substitute instead
      const alt = ing && ing.substituteId;
      if (!alt) return false;
      const altIng = ctx.ingredientsById.get(alt);
      if (!ingredientAllowed(altIng, ctx.prefs) || !ctx.priceIndex.has(alt)) return false;
      if (subs) subs.set(ingredientId, alt);
      id = alt;
    }
    return true;
  });
}

// Proportional cost of cooking a recipe for N servings (what the meal "uses").
export function recipeCost(recipe, servings, ctx, subs = ctx.subs) {
  const scale = servings / recipe.servings;
  let total = 0;
  for (const { ingredientId, quantity } of recipe.ingredients) {
    const p = ctx.priceIndex.get(effective(ingredientId, subs));
    if (!p) return Infinity;
    total += p.unitPrice * quantity * scale;
  }
  return round3(total);
}

// Aggregates ingredient needs over all meals and rounds up to whole packs (what you actually pay).
export function buildShoppingList(meals, ctx, subs = ctx.subs) {
  const need = new Map();
  for (const m of meals) {
    if (m.isLeftover) continue;
    const r = ctx.recipesById.get(m.recipeId);
    const scale = m.servings / r.servings;
    for (const { ingredientId, quantity } of r.ingredients) {
      const id = effective(ingredientId, subs);
      need.set(id, (need.get(id) || 0) + quantity * scale);
    }
  }
  const items = [];
  for (const [ingredientId, qty] of need) {
    const p = ctx.priceIndex.get(ingredientId);
    const ing = ctx.ingredientsById.get(ingredientId);
    const packs = Math.max(1, Math.ceil(qty / p.packQty - 1e-9));
    items.push({
      ingredientId,
      productId: p.id,
      productName: p.name,
      category: p.category,
      packLabel: p.packLabel,
      quantityNeeded: Math.round(qty * 100) / 100,
      unit: ing.baseUnit || 'g',
      packs,
      unitPrice: p.price,
      lineCost: round3(packs * p.price),
    });
  }
  items.sort((a, b) => a.category.localeCompare(b.category) || a.productName.localeCompare(b.productName));
  const total = round3(items.reduce((s, i) => s + i.lineCost, 0));
  return { items, total };
}

export function createContext({ recipes, ingredients, products, prefs = {} }) {
  const ingredientsById = new Map(ingredients.map((i) => [i.id, i]));
  const recipesById = new Map(recipes.map((r) => [r.id, r]));
  const priceIndex = buildPriceIndex(products);
  return { ingredientsById, recipesById, priceIndex, prefs, subs: new Map() };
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
  for (const m of meals) m.cost = m.isLeftover ? 0 : recipeCost(ctx.recipesById.get(m.recipeId), m.servings, ctx);
  return meals;
}

function totalFor(meals, householdSize, ctx) {
  const copy = finalizeMeals(meals.map((m) => ({ ...m })), householdSize, ctx);
  return buildShoppingList(copy, ctx).total;
}

/**
 * Generates a plan that tries to stay under budget.
 * Steps: filter recipes -> greedy pick per slot aiming at (remaining budget / remaining slots)
 *        with variety rules -> if over budget: cheaper ingredient substitutions, then cheaper meal swaps.
 */
export function generatePlan({ recipes, ingredients, products, prefs = {}, budget, days = 7, mealsPerDay = 2, householdSize = 2, leftovers = false, seed }) {
  if (!(budget > 0)) throw new PlanError('INVALID_INPUT', 'budget must be greater than 0');
  if (!(days >= 1 && days <= 14)) throw new PlanError('INVALID_INPUT', 'days must be between 1 and 14');
  if (!(householdSize >= 1 && householdSize <= 12)) throw new PlanError('INVALID_INPUT', 'householdSize must be between 1 and 12');

  const ctx = createContext({ recipes, ingredients, products, prefs });
  const rng = makeRng(seed);
  const slots = buildSlots(days, mealsPerDay, leftovers);

  const pools = { breakfast: [], main: [] };
  for (const r of recipes) if (isRecipeEligible(r, ctx)) pools[r.mealType].push(r);
  for (const slot of new Set(slots.map((s) => poolFor(s.slot)))) {
    if (pools[slot].length === 0) throw new PlanError('NO_RECIPES', 'No ' + slot + ' recipes match these preferences at this supermarket. Try relaxing the diet, allergies or cooking time.');
  }

  const favCuisines = (prefs.cuisines || []).map((c) => c.toLowerCase());
  const cookSlots = slots.filter((s) => !s.isLeftover);
  const meals = slots.map((s) => ({ ...s, recipeId: null }));
  let spent = 0;
  let remainingSlots = cookSlots.length;
  const uses = new Map();

  for (const m of meals) {
    if (m.isLeftover) continue;
    const servings = householdSize * (leftovers && m.slot === 'dinner' && m.day < days - 1 && mealsPerDay >= 2 ? 2 : 1);
    const target = (budget * 0.97 - spent) / remainingSlots;
    const sameDay = meals.filter((x) => x.day === m.day && x.recipeId).map((x) => x.recipeId);
    const recent = meals.filter((x) => x.recipeId && x.day >= m.day - 2).map((x) => x.recipeId);
    let best = null;
    for (const r of pools[poolFor(m.slot)]) {
      const cost = recipeCost(r, servings, ctx);
      let score = Math.abs(cost - target) / Math.max(target, 0.5);
      if (cost > target) score += 0.6; // prefer staying under the per-meal target
      if (sameDay.includes(r.id)) score += 50;
      if (recent.includes(r.id)) score += 3;
      score += (uses.get(r.id) || 0) * 1.5;
      if (favCuisines.includes((r.cuisine || '').toLowerCase())) score -= 0.4;
      score += rng() * 0.5;
      if (!best || score < best.score) best = { r, score, cost };
    }
    m.recipeId = best.r.id;
    uses.set(best.r.id, (uses.get(best.r.id) || 0) + 1);
    spent += best.cost;
    remainingSlots--;
  }

  const substitutions = [];
  const swaps = [];
  let total = totalFor(meals, householdSize, ctx);

  // 1) smart ingredient substitution (e.g. basmati -> Egyptian rice, olive oil -> sunflower oil)
  if (total > budget) {
    const used = new Set();
    for (const m of meals) if (!m.isLeftover) for (const ri of ctx.recipesById.get(m.recipeId).ingredients) used.add(effective(ri.ingredientId, ctx.subs));
    const candidates = [...used].map((id) => [id, cheaperSubstitute(id, ctx)]).filter(([, s]) => s);
    while (total > budget && candidates.length) {
      let bestIdx = -1, bestTotal = total;
      candidates.forEach(([from, to], idx) => {
        const trial = new Map(ctx.subs);
        for (const [k, v] of trial) if (v === from) trial.set(k, to);
        trial.set(from, to);
        const t = buildShoppingList(finalizeMeals(meals.map((x) => ({ ...x })), householdSize, ctx), ctx, trial).total;
        if (t < bestTotal) { bestTotal = t; bestIdx = idx; }
      });
      if (bestIdx < 0) break;
      const [from, to] = candidates.splice(bestIdx, 1)[0];
      for (const [k, v] of ctx.subs) if (v === from) ctx.subs.set(k, to);
      ctx.subs.set(from, to);
      substitutions.push({ fromIngredientId: from, toIngredientId: to, from: ctx.ingredientsById.get(from).name, to: ctx.ingredientsById.get(to).name, saves: round3(total - bestTotal) });
      total = bestTotal;
    }
  }

  // 2) smart meal swaps: replace the meal whose cheaper alternative saves the most, repeat
  let guard = 0;
  while (total > budget && guard++ < 60) {
    let best = null;
    for (let i = 0; i < meals.length; i++) {
      const m = meals[i];
      if (m.isLeftover) continue;
      const sameDay = meals.filter((x, j) => j !== i && x.day === m.day).map((x) => x.recipeId);
      for (const r of pools[poolFor(m.slot)]) {
        if (r.id === m.recipeId || sameDay.includes(r.id)) continue;
        const trial = meals.map((x, j) => (j === i ? { ...x, recipeId: r.id } : { ...x }));
        const t = totalFor(trial, householdSize, ctx);
        if (t < total - 0.001 && (!best || t < best.total)) best = { i, recipeId: r.id, total: t };
      }
    }
    if (!best) break;
    swaps.push({ day: meals[best.i].day, slot: meals[best.i].slot, fromRecipeId: meals[best.i].recipeId, toRecipeId: best.recipeId, saves: round3(total - best.total) });
    meals[best.i].recipeId = best.recipeId;
    total = best.total;
  }

  finalizeMeals(meals, householdSize, ctx);
  const list = buildShoppingList(meals, ctx);
  return {
    status: list.total <= budget ? 'ok' : 'over_budget',
    budget,
    total: list.total,
    remaining: round3(budget - list.total),
    minimumBudget: list.total > budget ? Math.ceil(list.total) : null,
    meals: meals.map(({ day, slot, recipeId, servings, cost, isLeftover }) => ({ day, slot, recipeId, servings, cost, isLeftover })),
    shoppingList: list.items,
    substitutions,
    swaps,
    subsMap: [...ctx.subs.entries()],
  };
}

// Recalculates a saved plan after a meal swap (keeps the plan's substitutions).
export function recalculate({ meals, recipes, ingredients, products, prefs, householdSize, subsMap = [] }) {
  const ctx = createContext({ recipes, ingredients, products, prefs });
  ctx.subs = new Map(subsMap);
  for (const m of meals) {
    const r = ctx.recipesById.get(m.recipeId);
    if (!r) throw new PlanError('NOT_FOUND', 'Recipe ' + m.recipeId + ' not found');
    if (!m.isLeftover && !isRecipeEligible(r, ctx)) throw new PlanError('UNAVAILABLE', r.title + ' is not available at this supermarket or does not match the preferences');
  }
  const final = finalizeMeals(meals.map((m) => ({ ...m })), householdSize, ctx);
  const list = buildShoppingList(final, ctx);
  return { meals: final, shoppingList: list.items, total: list.total, subsMap: [...ctx.subs.entries()] };
}

// Alternatives for one meal slot, cheapest first, with the new plan total for each.
export function swapOptions({ meals, index, recipes, ingredients, products, prefs, householdSize, subsMap = [], limit = 6 }) {
  const ctx = createContext({ recipes, ingredients, products, prefs });
  ctx.subs = new Map(subsMap);
  const m = meals[index];
  if (!m) throw new PlanError('NOT_FOUND', 'Meal not found');
  if (m.isLeftover) throw new PlanError('INVALID_INPUT', 'Leftover meals follow the previous dinner; swap that dinner instead');
  const current = totalFor(meals, householdSize, ctx);
  const sameDay = meals.filter((x, j) => j !== index && x.day === m.day).map((x) => x.recipeId);
  const out = [];
  for (const r of recipes) {
    if (r.id === m.recipeId || sameDay.includes(r.id) || r.mealType !== poolFor(m.slot)) continue;
    if (!isRecipeEligible(r, ctx)) continue;
    const trial = meals.map((x, j) => (j === index ? { ...x, recipeId: r.id } : { ...x }));
    const newTotal = totalFor(trial, householdSize, ctx);
    out.push({ recipeId: r.id, title: r.title, cuisine: r.cuisine, prepMinutes: r.prepMinutes, mealCost: recipeCost(r, m.servings, ctx), newTotal, delta: round3(newTotal - current) });
  }
  out.sort((a, b) => a.newTotal - b.newTotal);
  return out.slice(0, limit);
}
