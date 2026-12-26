import { describe, it, expect } from 'vitest';
import { generatePlan, buildPriceIndex, buildShoppingList, createContext, recipeCost, isRecipeEligible, ingredientAllowed, swapOptions, recalculate, PlanError } from '../src/services/planner.js';
import { ingredients, recipes, products } from './fixtures.js';

const base = { recipes, ingredients, products, prefs: {}, budget: 60, days: 7, mealsPerDay: 2, householdSize: 4, seed: 42 };

describe('price index', () => {
  it('picks the cheapest in-stock product per ingredient', () => {
    const idx = buildPriceIndex(products);
    expect(idx.get(2).id).toBe(2); // 1.75 beats 2.50
    expect(idx.get(4).id).toBe(4); // 0.50 one is out of stock
    expect(idx.get(4).unitPrice).toBeCloseTo(0.0012);
  });
});

describe('filters', () => {
  it('blocks allergens, diets and disliked ingredients', () => {
    const nuts = ingredients.find((i) => i.id === 9);
    const chicken = ingredients.find((i) => i.id === 1);
    expect(ingredientAllowed(nuts, { allergies: ['nuts'] })).toBe(false);
    expect(ingredientAllowed(chicken, { diet: 'vegetarian' })).toBe(false);
    expect(ingredientAllowed(ingredients[6], { diet: 'vegetarian' })).toBe(true); // labneh
    expect(ingredientAllowed(ingredients[6], { diet: 'vegan' })).toBe(false);
    expect(ingredientAllowed(ingredients[11], { disliked: ['mushroom'] })).toBe(false);
  });

  it('respects max cooking time', () => {
    const ctx = createContext({ recipes, ingredients, products, prefs: { maxPrepMinutes: 40 } });
    expect(isRecipeEligible(recipes.find((r) => r.id === 203), ctx)).toBe(false);
    expect(isRecipeEligible(recipes.find((r) => r.id === 202), ctx)).toBe(true);
  });
});

describe('costing', () => {
  it('scales recipe cost with servings', () => {
    const ctx = createContext({ recipes, ingredients, products });
    const soup = recipes.find((r) => r.id === 202);
    // 400g lentils*0.0012 + 200g tomato*0.0006 + 300g bread*0.0004 = 0.48+0.12+0.12 = 0.72
    expect(recipeCost(soup, 4, ctx)).toBeCloseTo(0.72);
    expect(recipeCost(soup, 8, ctx)).toBeCloseTo(1.44);
  });

  it('rounds the shopping list up to whole packs and aggregates across meals', () => {
    const ctx = createContext({ recipes, ingredients, products });
    const meals = [
      { day: 0, slot: 'dinner', recipeId: 202, servings: 4 },
      { day: 1, slot: 'dinner', recipeId: 202, servings: 4 },
      { day: 2, slot: 'dinner', recipeId: 202, servings: 4 },
    ];
    const { items, total } = buildShoppingList(meals, ctx);
    const lentils = items.find((i) => i.ingredientId === 4);
    expect(lentils.quantityNeeded).toBe(1200);
    expect(lentils.packs).toBe(2); // 1200g -> 2 x 1kg
    expect(total).toBeCloseTo(items.reduce((s, i) => s + i.lineCost, 0));
  });
});

describe('generatePlan', () => {
  it('fills every slot and stays under a reasonable budget', () => {
    const plan = generatePlan(base);
    expect(plan.meals).toHaveLength(14);
    expect(plan.status).toBe('ok');
    expect(plan.total).toBeLessThanOrEqual(60);
    expect(plan.remaining).toBeCloseTo(60 - plan.total);
  });

  it('never repeats a recipe within the same day', () => {
    const plan = generatePlan({ ...base, mealsPerDay: 2, leftovers: false });
    for (let d = 0; d < 7; d++) {
      const ids = plan.meals.filter((m) => m.day === d).map((m) => m.recipeId);
      expect(new Set(ids).size).toBe(ids.length);
    }
  });

  it('is reproducible with the same seed', () => {
    expect(generatePlan(base).meals).toEqual(generatePlan(base).meals);
  });

  it('turns dinner into next-day lunch when leftovers are on', () => {
    const plan = generatePlan({ ...base, leftovers: true });
    const lunchDay2 = plan.meals.find((m) => m.day === 2 && m.slot === 'lunch');
    const dinnerDay1 = plan.meals.find((m) => m.day === 1 && m.slot === 'dinner');
    expect(lunchDay2.isLeftover).toBe(true);
    expect(lunchDay2.recipeId).toBe(dinnerDay1.recipeId);
    expect(lunchDay2.cost).toBe(0);
    expect(dinnerDay1.servings).toBe(8);
    expect(plan.meals.find((m) => m.day === 0 && m.slot === 'lunch').isLeftover).toBe(false);
  });

  it('never plans allergens or excluded diets', () => {
    const plan = generatePlan({ ...base, prefs: { allergies: ['nuts', 'egg'], diet: 'vegetarian' }, mealsPerDay: 3, budget: 80 });
    const used = new Set(plan.shoppingList.map((i) => i.ingredientId));
    for (const id of [1, 6, 9, 10, 11]) expect(used.has(id)).toBe(false);
  });

  it('applies smart substitution (basmati -> Egyptian rice) when the budget is tight', () => {
    const roomy = generatePlan({ ...base, recipes: recipes.filter((r) => [101, 201, 205].includes(r.id)), mealsPerDay: 1, budget: 500 });
    expect(roomy.substitutions).toHaveLength(0);
    const tight = generatePlan({ ...base, recipes: recipes.filter((r) => [101, 201, 205].includes(r.id)), mealsPerDay: 1, budget: roomy.total - 0.5 });
    expect(tight.substitutions.some((s) => s.from === 'Basmati rice' && s.to === 'Egyptian rice')).toBe(true);
    expect(tight.total).toBeLessThan(roomy.total);
  });

  it('swaps expensive meals for cheaper ones when over budget', () => {
    const plan = generatePlan({ ...base, budget: 25, mealsPerDay: 1 });
    expect(plan.meals.some((m) => m.recipeId === 203)).toBe(false); // lamb is far too expensive
    expect(plan.total).toBeLessThanOrEqual(25);
  });

  it('reports over_budget with a minimum budget when nothing fits', () => {
    const plan = generatePlan({ ...base, budget: 3 });
    expect(plan.status).toBe('over_budget');
    expect(plan.minimumBudget).toBeGreaterThan(3);
    expect(plan.minimumBudget).toBe(Math.ceil(plan.total));
  });

  it('throws NO_RECIPES when preferences exclude a whole meal type', () => {
    expect(() => generatePlan({ ...base, mealsPerDay: 3, prefs: { allergies: ['gluten', 'egg'] } })).toThrowError(PlanError);
    try { generatePlan({ ...base, mealsPerDay: 3, prefs: { allergies: ['gluten', 'egg'] } }); } catch (e) { expect(e.code).toBe('NO_RECIPES'); }
  });

  it('validates inputs', () => {
    expect(() => generatePlan({ ...base, budget: 0 })).toThrow(/budget/);
    expect(() => generatePlan({ ...base, days: 30 })).toThrow(/days/);
    expect(() => generatePlan({ ...base, householdSize: 0 })).toThrow(/householdSize/);
  });
});

describe('meal swap', () => {
  it('lists cheaper alternatives first and recalculates the list after a swap', () => {
    const plan = generatePlan({ ...base, mealsPerDay: 1, leftovers: false });
    const index = 0;
    const opts = swapOptions({ meals: plan.meals, index, currentTotal: plan.total, recipes, ingredients, products, prefs: {}, householdSize: 4, subsMap: plan.subsMap });
    expect(opts.length).toBeGreaterThan(0);
    for (let i = 1; i < opts.length; i++) expect(opts[i].newTotal).toBeGreaterThanOrEqual(opts[i - 1].newTotal);
    expect(opts.every((o) => o.recipeId !== plan.meals[0].recipeId)).toBe(true);

    const meals = plan.meals.map((m, i) => (i === index ? { ...m, recipeId: opts[0].recipeId } : m));
    const res = recalculate({ meals, recipes, ingredients, products, prefs: {}, householdSize: 4, subsMap: plan.subsMap });
    expect(res.total).toBeCloseTo(opts[0].newTotal);
  });
});

describe('stock limits', () => {
  const oneRecipe = (id) => recipes.filter((r) => r.id === id);
  const withStock = (id, stock) => products.map((p) => (p.id === id ? { ...p, stock } : p));

  it('never asks for more packs than the store has', () => {
    const limited = withStock(8, 2); // 2 kg of tomatoes for the whole week
    const plan = generatePlan({ ...base, products: limited, budget: 200 });
    for (const item of plan.shoppingList) expect(item.packs).toBeLessThanOrEqual(limited.find((p) => p.id === item.productId).stock);
  });

  it('tops up with the next cheapest product when the cheapest runs out', () => {
    const ctx = createContext({ recipes, ingredients, products: withStock(2, 1) });
    const meals = [0, 1, 2].map((day) => ({ day, slot: 'dinner', recipeId: 201, servings: 4 })); // 1.5 kg basmati
    const { items, shortages } = buildShoppingList(meals, ctx);
    expect(items.filter((i) => i.ingredientId === 2).map((i) => [i.productId, i.packs])).toEqual([[13, 1], [2, 1]]); // sorted by name
    expect(shortages).toEqual([]);
  });

  it('reports NOT_ENOUGH_STOCK when the plan cannot be supplied', () => {
    const run = () => generatePlan({ ...base, recipes: oneRecipe(202), products: withStock(4, 1), mealsPerDay: 1, budget: 200 });
    expect(run).toThrowError(expect.objectContaining({ code: 'NOT_ENOUGH_STOCK' }));
  });
});

describe('minimum budget', () => {
  it('accepts the minimum it quoted, whatever the seed', () => {
    for (const mealsPerDay of [1, 2, 3]) {
      const { minimumBudget } = generatePlan({ ...base, mealsPerDay, budget: 1 });
      for (let seed = 1; seed <= 20; seed++) expect(generatePlan({ ...base, mealsPerDay, budget: minimumBudget, seed }).status).toBe('ok');
    }
  });

  it('quotes the same minimum for every seed', () => {
    const quotes = [1, 2, 3, 4, 5].map((seed) => generatePlan({ ...base, budget: 1, seed }).minimumBudget);
    expect(new Set(quotes).size).toBe(1);
  });
});

describe('swapping when the catalogue has changed', () => {
  const plan = generatePlan({ ...base, mealsPerDay: 1, budget: 60, recipes: recipes.filter((r) => [201, 202].includes(r.id)) });
  const swap = (overrides) => swapOptions({ meals: plan.meals, currentTotal: plan.total, recipes, ingredients, products, prefs: {}, householdSize: 4, subsMap: plan.subsMap, ...overrides });

  it('explains which other meal blocks the swap instead of crashing', () => {
    const noChicken = products.filter((p) => p.ingredientId !== 1);
    const index = plan.meals.findIndex((m) => m.recipeId === 202);
    expect(() => swap({ index, products: noChicken })).toThrowError(expect.objectContaining({ code: 'UNAVAILABLE', message: expect.stringContaining('Chicken & rice') }));
  });

  it('does not offer unpublished recipes', () => {
    const drafts = recipes.map((r) => ({ ...r, isPublished: r.id !== 204 }));
    expect(swap({ index: 0, recipes: drafts }).some((o) => o.recipeId === 204)).toBe(false);
  });
});
