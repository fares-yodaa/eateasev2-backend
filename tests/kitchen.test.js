import { describe, it, expect } from 'vitest';
import { generatePlan, recalculate, swapOptions, missingIngredients } from '../src/services/planner.js';
import { ingredients, recipes, products } from './fixtures.js';

const base = { recipes, ingredients, products, prefs: {}, budget: 60, days: 3, mealsPerDay: 1, householdSize: 4, seed: 42 };
const lentilSoup = [{ day: 0, slot: 'dinner', recipeId: 202, servings: 4, isLeftover: false }]; // 400 g lentils, 200 g tomato, 300 g bread
const price = (kitchen, extra = {}) => recalculate({ meals: lentilSoup, recipes, ingredients, products, prefs: {}, householdSize: 4, kitchen, ...extra });
const ids = (res) => res.shoppingList.map((i) => i.ingredientId);

describe('planning with food from the kitchen', () => {
  it('leaves food that covers the whole need off the shopping list', () => {
    const without = price([]);
    const withFood = price([{ ingredientId: 4, quantity: 1000 }]);
    expect(ids(without)).toContain(4);
    expect(ids(withFood)).not.toContain(4);
    expect(withFood.total).toBeCloseTo(without.total - 1.2);
    expect(withFood.kitchenSaves).toBeCloseTo(1.2);
    expect(withFood.fromKitchen).toEqual([{ ingredientId: 4, name: 'Red lentils', quantity: 400, unit: 'g' }]); // only what is needed
  });

  it('buys the rest when there is not enough at home, and saves nothing if that is still a whole pack', () => {
    const res = price([{ ingredientId: 4, quantity: 100 }]);
    expect(res.shoppingList.find((i) => i.ingredientId === 4)).toMatchObject({ quantityNeeded: 300, packs: 1 });
    expect(res.kitchenSaves).toBe(0);
  });

  it('does not use the same food twice across meals', () => {
    const meals = [0, 1].map((day) => ({ ...lentilSoup[0], day }));
    const res = price([{ ingredientId: 4, quantity: 500 }], { meals });
    expect(res.fromKitchen[0].quantity).toBe(500);
    expect(res.shoppingList.find((i) => i.ingredientId === 4).quantityNeeded).toBe(300);
    expect(res.meals[1].cost).toBeGreaterThan(res.meals[0].cost);
  });

  it('can cook with an ingredient the store does not sell when there is enough at home', () => {
    const noLentils = products.filter((p) => p.ingredientId !== 4);
    expect(() => price([], { products: noLentils })).toThrow();
    expect(() => price([{ ingredientId: 4, quantity: 100 }], { products: noLentils })).toThrow(/Not enough stock/);
    expect(ids(price([{ ingredientId: 4, quantity: 400 }], { products: noLentils }))).not.toContain(4);
  });

  it('prefers recipes that use what is at home', () => {
    const count = (kitchen) => {
      let n = 0;
      for (let seed = 1; seed <= 20; seed++) n += generatePlan({ ...base, seed, kitchen }).meals.filter((m) => m.recipeId === 205).length;
      return n;
    };
    expect(count([{ ingredientId: 12, quantity: 5000 }, { ingredientId: 2, quantity: 5000 }])).toBeGreaterThan(count([]));
  });

  it('never uses food the shopper is allergic to', () => {
    const plan = generatePlan({ ...base, prefs: { allergies: ['gluten'] }, kitchen: [{ ingredientId: 5, quantity: 5000 }] });
    expect(plan.fromKitchen).toEqual([]);
  });

  it('fits a budget that is too low without the kitchen', () => {
    const kitchen = ingredients.map((i) => ({ ingredientId: i.id, quantity: 100000 }));
    expect(generatePlan({ ...base, budget: 1 }).status).toBe('over_budget');
    expect(generatePlan({ ...base, budget: 1, kitchen })).toMatchObject({ status: 'ok', total: 0, shoppingList: [] });
  });

  it('counts food at home in the totals of meal swaps', () => {
    const args = { meals: lentilSoup, index: 0, currentTotal: 2, recipes, ingredients, products, prefs: {}, householdSize: 4 };
    const total = (kitchen) => swapOptions({ ...args, kitchen }).find((o) => o.recipeId === 204).newTotal; // tomato rice
    expect(total([{ ingredientId: 3, quantity: 500 }])).toBeCloseTo(total([]) - 1.05);
  });
});

describe('what a store is missing', () => {
  const args = { meals: lentilSoup, recipes, ingredients, prefs: {} };
  it('names every ingredient it cannot supply, unless it is at home', () => {
    const few = products.filter((p) => ![4, 8].includes(p.ingredientId));
    expect(missingIngredients({ ...args, products })).toEqual([]);
    expect(missingIngredients({ ...args, products: few })).toEqual(['Red lentils', 'Tomatoes']);
    expect(missingIngredients({ ...args, products: few, kitchen: [{ ingredientId: 8, quantity: 200 }] })).toEqual(['Red lentils']);
  });
  it('does not name an ingredient the store has a substitute for', () => {
    const meals = [{ ...lentilSoup[0], recipeId: 201 }]; // basmati can be replaced by Egyptian rice
    expect(missingIngredients({ ...args, meals, products: products.filter((p) => p.ingredientId !== 2) })).toEqual([]);
  });
});
