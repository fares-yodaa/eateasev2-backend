// API integration tests against a separate test database (TEST_DATABASE_URL).
// They are skipped automatically when no test database is configured.
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const TEST_DB = process.env.TEST_DATABASE_URL;
const suite = TEST_DB ? describe : describe.skip;

let request, app, pool;
const tokens = {};

suite('EatEase API', () => {
  beforeAll(async () => {
    process.env.DATABASE_URL = TEST_DB;
    process.env.NODE_ENV = 'test';
    process.env.JWT_SECRET = 'test-secret';
    request = (await import('supertest')).default;
    ({ pool } = await import('../src/db.js'));
    const sql = fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '../db/schema.sql'), 'utf8');
    await pool.query(sql);
    app = (await import('../src/app.js')).createApp();
    for (const [k, email] of Object.entries({ admin: 'admin@eatease.jo', shopper: 'lina@example.com', store: 'manager@carrefour.jo' })) {
      const res = await request(app).post('/api/auth/login').send({ email, password: 'Password123!' });
      tokens[k] = res.body.token;
    }
  });
  afterAll(async () => pool && pool.end());

  const auth = (k) => ({ Authorization: 'Bearer ' + tokens[k] });

  it('registers a shopper (201) and rejects a duplicate email (409)', async () => {
    const body = { fullName: 'Test User', email: 'test.user@example.com', password: 'abc12345' };
    const ok = await request(app).post('/api/auth/register').send(body);
    expect(ok.status).toBe(201);
    expect(ok.body.token).toBeTruthy();
    expect(ok.body.user.role).toBe('shopper');
    const dupe = await request(app).post('/api/auth/register').send(body);
    expect(dupe.status).toBe(409);
  });

  it('validates registration input (400 with field details)', async () => {
    const res = await request(app).post('/api/auth/register').send({ fullName: 'A', email: 'nope', password: 'short' });
    expect(res.status).toBe(400);
    expect(res.body.details.map((d) => d.field)).toEqual(expect.arrayContaining(['fullName', 'email', 'password']));
  });

  it('cannot self-register as admin', async () => {
    const res = await request(app).post('/api/auth/register').send({ fullName: 'Sneaky', email: 'sneaky@example.com', password: 'abc12345', role: 'admin' });
    expect(res.status).toBe(400);
  });

  it('rejects wrong passwords (401) and verifies tokens on /me', async () => {
    expect((await request(app).post('/api/auth/login').send({ email: 'lina@example.com', password: 'wrongpass1' })).status).toBe(401);
    expect((await request(app).get('/api/auth/me')).status).toBe(401);
    expect((await request(app).get('/api/auth/me').set({ Authorization: 'Bearer abc' })).status).toBe(401);
    const me = await request(app).get('/api/auth/me').set(auth('shopper'));
    expect(me.status).toBe(200);
    expect(me.body.user.email).toBe('lina@example.com');
  });

  it('enforces roles (403)', async () => {
    expect((await request(app).get('/api/admin/stats').set(auth('shopper'))).status).toBe(403);
    expect((await request(app).post('/api/plans').set(auth('store')).send({})).status).toBe(403);
    expect((await request(app).get('/api/my-store/products').set(auth('shopper'))).status).toBe(403);
    expect((await request(app).get('/api/admin/stats').set(auth('admin'))).status).toBe(200);
  });

  it('generates, reads, swaps and deletes a plan', async () => {
    const stores = await request(app).get('/api/supermarkets');
    const carrefour = stores.body.supermarkets.find((s) => s.name === 'Carrefour');
    const body = { supermarketId: carrefour.id, budget: 40, periodDays: 7, mealsPerDay: 2, householdSize: 4, diet: 'none', allergies: ['nuts'], leftovers: true, seed: 7 };
    const created = await request(app).post('/api/plans').set(auth('shopper')).send(body);
    expect(created.status).toBe(201);
    const plan = created.body.plan;
    expect(plan.total).toBeLessThanOrEqual(40);
    expect(plan.meals).toHaveLength(14);

    const meal = plan.meals.find((m) => !m.isLeftover);
    const alts = await request(app).get('/api/plans/' + plan.id + '/meals/' + meal.id + '/alternatives').set(auth('shopper'));
    expect(alts.status).toBe(200);
    expect(alts.body.options.length).toBeGreaterThan(0);
    const swapped = await request(app).put('/api/plans/' + plan.id + '/meals/' + meal.id).set(auth('shopper')).send({ recipeId: alts.body.options[0].recipeId });
    expect(swapped.status).toBe(200);
    expect(swapped.body.plan.meals.find((m) => m.day === meal.day && m.slot === meal.slot).recipeId).toBe(alts.body.options[0].recipeId);

    const pdf = await request(app).get('/api/plans/' + plan.id + '/pdf').set(auth('shopper'));
    expect(pdf.status).toBe(200);
    expect(pdf.headers['content-type']).toContain('application/pdf');

    // another shopper cannot see it
    const omar = await request(app).post('/api/auth/login').send({ email: 'omar@example.com', password: 'Password123!' });
    expect((await request(app).get('/api/plans/' + plan.id).set({ Authorization: 'Bearer ' + omar.body.token })).status).toBe(404);

    expect((await request(app).delete('/api/plans/' + plan.id).set(auth('shopper'))).status).toBe(204);
    expect((await request(app).get('/api/plans/' + plan.id).set(auth('shopper'))).status).toBe(404);
  });

  it('returns 422 with a minimum budget when the budget is too low', async () => {
    const stores = await request(app).get('/api/supermarkets');
    const res = await request(app).post('/api/plans').set(auth('shopper')).send({ supermarketId: stores.body.supermarkets[0].id, budget: 2, periodDays: 7, mealsPerDay: 3, householdSize: 4, diet: 'none' });
    expect(res.status).toBe(422);
    expect(res.body.code).toBe('BUDGET_TOO_LOW');
    expect(res.body.minimumBudget).toBeGreaterThan(2);
  });

  it('lets a supermarket CRUD only its own products', async () => {
    const created = await request(app).post('/api/my-store/products').set(auth('store')).send({ name: 'Test dates 500 g', category: 'Pantry', packLabel: '500 g', packQty: 500, price: 1.95, stock: 20 });
    expect(created.status).toBe(201);
    const id = created.body.product.id;
    const bad = await request(app).put('/api/my-store/products/' + id).set(auth('store')).send({ name: 'x', category: 'Pantry', packLabel: '1', packQty: -1, price: 0, stock: -5 });
    expect(bad.status).toBe(400);
    expect((await request(app).patch('/api/my-store/products/' + id).set(auth('store')).send({ stock: 5 })).body.product.stock).toBe(5);
    const cozmo = await request(app).post('/api/auth/login').send({ email: 'manager@cozmo.jo', password: 'Password123!' });
    expect((await request(app).delete('/api/my-store/products/' + id).set({ Authorization: 'Bearer ' + cozmo.body.token })).status).toBe(403);
    expect((await request(app).delete('/api/my-store/products/' + id).set(auth('store'))).status).toBe(204);
  });

  it('manages the kitchen and rejects bad input', async () => {
    const list = await request(app).get('/api/kitchen').set(auth('shopper'));
    expect(list.status).toBe(200);
    expect(list.body.items.map((i) => i.name)).toContain('Egyptian rice');
    const { ingredientId } = list.body.items[0];
    const changed = await request(app).put('/api/kitchen/' + ingredientId).set(auth('shopper')).send({ quantity: 750 });
    expect(changed.body.items.find((i) => i.ingredientId === ingredientId).quantity).toBe(750);
    expect((await request(app).put('/api/kitchen/' + ingredientId).set(auth('shopper')).send({ quantity: 0 })).status).toBe(400);
    expect((await request(app).put('/api/kitchen/999999').set(auth('shopper')).send({ quantity: 5 })).status).toBe(404);
    expect((await request(app).get('/api/kitchen').set(auth('store'))).status).toBe(403);
    expect((await request(app).delete('/api/kitchen/' + ingredientId).set(auth('shopper'))).status).toBe(204);
    expect((await request(app).delete('/api/kitchen/' + ingredientId).set(auth('shopper'))).status).toBe(404);
  });

  it('plans with the kitchen, then takes the used food out exactly once', async () => {
    await pool.query('DELETE FROM kitchen_items');
    const { ingredients } = (await request(app).get('/api/ingredients').set(auth('shopper'))).body;
    for (const i of ingredients) await request(app).put('/api/kitchen/' + i.id).set(auth('shopper')).send({ quantity: 300 });
    const body = { supermarketId: 1, budget: 60, periodDays: 3, mealsPerDay: 2, householdSize: 4, diet: 'none', leftovers: false, savePreferences: false, useKitchen: true, seed: 8 };
    const { plan } = (await request(app).post('/api/plans').set(auth('shopper')).send(body)).body;
    expect(plan.kitchen.used.length).toBeGreaterThan(0);
    expect(plan.kitchen.saves).toBeGreaterThan(0);
    const url = '/api/plans/' + plan.id;
    const pdf = await request(app).get(url + '/pdf').set(auth('shopper'));
    expect(pdf.status).toBe(200);

    const clicks = await Promise.all([1, 2].map(() => request(app).post(url + '/take-from-kitchen').set(auth('shopper'))));
    expect(clicks.map((r) => r.status).sort()).toEqual([200, 409]);
    const left = new Map((await request(app).get('/api/kitchen').set(auth('shopper'))).body.items.map((i) => [i.ingredientId, i.quantity]));
    for (const u of plan.kitchen.used) expect(left.get(u.ingredientId) ?? 0).toBeCloseTo(300 - u.quantity);

    // the food is gone, so the plan can no longer change
    expect((await request(app).put(url + '/supermarket').set(auth('shopper')).send({ supermarketId: 2 })).status).toBe(409);
    expect((await request(app).get(url + '/meals/' + plan.meals[0].id + '/alternatives').set(auth('shopper'))).status).toBe(409);
  });

  it('leaves the kitchen alone when a plan does not use it', async () => {
    const body = { supermarketId: 1, budget: 60, periodDays: 2, mealsPerDay: 1, householdSize: 4, diet: 'none', leftovers: false, savePreferences: false, seed: 8 };
    const { plan } = (await request(app).post('/api/plans').set(auth('shopper')).send(body)).body;
    expect(plan.kitchen).toEqual({ used: [], saves: 0, takenAt: null });
    expect((await request(app).post('/api/plans/' + plan.id + '/take-from-kitchen').set(auth('shopper'))).status).toBe(400);
  });

  it('adds up planned spending per week, category and store for the signed-in shopper only', async () => {
    const reg = await request(app).post('/api/auth/register').send({ fullName: 'Spending Test', email: 'spending@example.com', password: 'abc12345' });
    const mine = { Authorization: 'Bearer ' + reg.body.token };
    const get = async (weeks) => (await request(app).get('/api/spending?weeks=' + weeks).set(mine)).body;

    const none = await get(4);
    expect(none.weeks.map((w) => w.planned)).toEqual([0, 0, 0, 0]);
    expect(none.summary).toMatchObject({ plans: 0, planned: 0, perPersonDay: 0 });

    const body = { budget: 60, periodDays: 2, mealsPerDay: 2, householdSize: 2, diet: 'none', leftovers: false, savePreferences: false, seed: 4 };
    const a = (await request(app).post('/api/plans').set(mine).send({ ...body, supermarketId: 1 })).body.plan;
    const b = (await request(app).post('/api/plans').set(mine).send({ ...body, supermarketId: 2 })).body.plan;
    await pool.query("UPDATE meal_plans SET created_at = NOW() - INTERVAL '14 days', status = 'archived' WHERE id = $1", [b.id]);

    const res = await get(4);
    const sum = (rows) => rows.reduce((t, r) => t + r.planned, 0);
    expect(res.weeks.map((w) => w.plans)).toEqual([0, 1, 0, 1]);
    expect(res.weeks[3].planned).toBeCloseTo(a.total, 1);
    expect(res.summary).toMatchObject({ plans: 2, budget: 120, overBudget: 0 });
    expect(res.summary.planned).toBeCloseTo(a.total + b.total, 1);
    expect(res.summary.perPersonDay).toBeCloseTo((a.total + b.total) / 8, 1);
    expect(sum(res.categories)).toBeCloseTo(res.summary.planned, 1);
    expect(sum(res.stores)).toBeCloseTo(res.summary.planned, 1);
    expect((await get(1)).summary.plans).toBe(1); // only this week
    expect((await request(app).get('/api/spending?weeks=0').set(mine)).status).toBe(400);
    expect((await request(app).get('/api/spending').set(auth('store'))).status).toBe(403);
  });

  it('compares supermarkets with the same meals and moves the plan to another store', async () => {
    const body = { supermarketId: 1, budget: 60, periodDays: 3, mealsPerDay: 2, householdSize: 4, diet: 'none', leftovers: true, savePreferences: false, seed: 11 };
    const { plan } = (await request(app).post('/api/plans').set(auth('shopper')).send(body)).body;
    const url = '/api/plans/' + plan.id;
    const res = await request(app).get(url + '/compare').set(auth('shopper'));
    expect(res.status).toBe(200);
    const { options, currentTotal } = res.body;
    expect(currentTotal).toBeCloseTo(plan.total);
    expect(options.find((o) => o.isCurrent)).toMatchObject({ supermarketId: 1, savesVsCurrent: 0 });
    expect(options.some((o) => o.name === 'Al-Salam Market')).toBe(false); // still waiting for approval
    const totals = options.filter((o) => o.available).map((o) => o.total);
    expect(totals).toEqual([...totals].sort((a, b) => a - b));

    const other = options.find((o) => o.available && !o.isCurrent);
    const moved = await request(app).put(url + '/supermarket').set(auth('shopper')).send({ supermarketId: other.supermarketId });
    expect(moved.status).toBe(200);
    expect(moved.body.plan.supermarket.id).toBe(other.supermarketId);
    expect(moved.body.plan.total).toBeCloseTo(other.total);
    expect(moved.body.plan.meals.map((m) => m.recipeId)).toEqual(plan.meals.map((m) => m.recipeId));
    expect((await request(app).put(url + '/supermarket').set(auth('shopper')).send({ supermarketId: other.supermarketId })).status).toBe(400);
    expect((await request(app).get('/api/plans/999999/compare').set(auth('shopper'))).status).toBe(404);
  });

  it('says why a supermarket cannot supply a plan and refuses to move it there', async () => {
    const body = { supermarketId: 1, budget: 60, periodDays: 2, mealsPerDay: 1, householdSize: 4, diet: 'none', leftovers: false, savePreferences: false, seed: 5 };
    const { plan } = (await request(app).post('/api/plans').set(auth('shopper')).send(body)).body;
    await pool.query('UPDATE products SET stock = 0 WHERE supermarket_id = 2');
    const { options } = (await request(app).get('/api/plans/' + plan.id + '/compare').set(auth('shopper'))).body;
    const empty = options.at(-1);
    expect(empty).toMatchObject({ supermarketId: 2, available: false, total: null });
    expect(empty.reason).toMatch(/^Not enough in stock: /);
    const moved = await request(app).put('/api/plans/' + plan.id + '/supermarket').set(auth('shopper')).send({ supermarketId: 2 });
    expect(moved.status).toBe(422);
    expect((await request(app).get('/api/plans/' + plan.id).set(auth('shopper'))).body.plan.supermarket.id).toBe(1);
    await pool.query('UPDATE products SET stock = 50 WHERE supermarket_id = 2');
  });

  it('still offers swaps after a product sells out or a recipe is unpublished, and explains a suspended store', async () => {
    const stores = await request(app).get('/api/supermarkets');
    const store = stores.body.supermarkets.find((s) => s.name === 'Carrefour');
    const body = { supermarketId: store.id, budget: 60, periodDays: 5, mealsPerDay: 2, householdSize: 4, diet: 'none', leftovers: false, savePreferences: false, seed: 3 };
    const { plan } = (await request(app).post('/api/plans').set(auth('shopper')).send(body)).body;
    const url = '/api/plans/' + plan.id + '/meals/' + plan.meals[0].id;
    const recipeUrl = '/api/recipes/' + plan.meals[1].recipeId;
    const alternatives = () => request(app).get(url + '/alternatives').set(auth('shopper'));
    const setStock = (stock) => request(app).patch('/api/my-store/products/' + plan.shoppingList[0].productId).set(auth('store')).send({ stock });

    expect((await setStock(0)).status).toBe(200);
    expect((await request(app).patch(recipeUrl).set(auth('admin')).send({ isPublished: false })).status).toBe(200);
    const offered = await alternatives();
    expect(offered.status).toBe(200);
    expect(offered.body.options.length).toBeGreaterThan(0);
    expect(offered.body.options.some((o) => o.recipeId === plan.meals[1].recipeId)).toBe(false);
    const choice = offered.body.options[0];
    const swapped = await request(app).put(url).set(auth('shopper')).send({ recipeId: choice.recipeId });
    expect(swapped.status).toBe(200);
    expect(swapped.body.plan.total).toBeCloseTo(choice.newTotal);

    await setStock(50);
    await request(app).patch(recipeUrl).set(auth('admin')).send({ isPublished: true });
    await request(app).patch('/api/admin/supermarkets/' + store.id).set(auth('admin')).send({ status: 'suspended' });
    const suspended = await alternatives();
    await request(app).patch('/api/admin/supermarkets/' + store.id).set(auth('admin')).send({ status: 'active' });
    expect(suspended.status).toBe(422);
    expect(suspended.body.code).toBe('UNAVAILABLE');
  });

  it('signs out other sessions when the password changes', async () => {
    const { token: old } = (await request(app).post('/api/auth/register').send({ fullName: 'Token Test', email: 'token.test@example.com', password: 'abc12345' })).body;
    const me = (token) => request(app).get('/api/auth/me').set({ Authorization: 'Bearer ' + token });
    expect((await me(old)).status).toBe(200);
    const changed = await request(app).put('/api/auth/password').set({ Authorization: 'Bearer ' + old }).send({ currentPassword: 'abc12345', newPassword: 'abc123456' });
    expect(changed.status).toBe(200);
    expect((await me(old)).status).toBe(401);
    expect((await me(changed.body.token)).status).toBe(200);
  });

  it('answers bad values with 4xx, not 500', async () => {
    const product = { name: 'Huge pack', category: 'Pantry', packLabel: 'x', packQty: 1e12, price: 1, stock: 1 };
    expect((await request(app).post('/api/my-store/products').set(auth('store')).send(product)).status).toBe(400);
    expect((await request(app).get('/api/recipes/99999999999').set(auth('shopper'))).status).toBe(400);
    expect((await request(app).put('/api/auth/me').set(auth('shopper')).send({ fullName: 'Li\u0000na', city: 'Amman' })).status).toBe(400);
    expect((await request(app).post('/api/auth/login').send({ email: 'a@b.co', password: 'x'.repeat(200000) })).status).toBe(413);
  });

  it('keeps the plan name short when a plan is regenerated many times', async () => {
    const { copyName } = await import('../src/services/planService.js');
    expect(copyName('Week 1')).toBe('Week 1 (new)');
    expect(copyName('Week 1 (new)')).toBe('Week 1 (new)');
    expect(copyName('x'.repeat(100))).toHaveLength(100);
  });

  it('does not let an imported recipe lose an allergen', async () => {
    const meal = { idMeal: '99901', strMeal: 'Import test dish', strCategory: 'Side', strInstructions: 'Mix everything.', strIngredient1: 'Peanut Butter', strMeasure1: '100g', strIngredient2: 'Rice', strMeasure2: '300g' };
    const upstream = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify({ meals: [meal] })));
    const res = await request(app).post('/api/recipes/import/99901').set(auth('admin'));
    upstream.mockRestore();
    expect(res.status).toBe(201);
    expect(res.body.matched.map((m) => m.name)).toEqual(['Egyptian rice']);
    expect(res.body.unmatched).toEqual(['Peanut Butter (100g)']);

    const url = '/api/recipes/' + res.body.id;
    const { recipe } = (await request(app).get(url).set(auth('admin'))).body;
    expect(recipe.description).toContain('Peanut Butter');
    expect((await request(app).patch(url).set(auth('admin')).send({ isPublished: true })).status).toBe(409);
    const edited = { title: recipe.title, mealType: recipe.mealType, cuisine: recipe.cuisine, prepMinutes: recipe.prepMinutes, servings: recipe.servings, instructions: recipe.instructions, ingredients: recipe.ingredients.map(({ ingredientId, quantity }) => ({ ingredientId, quantity })), isPublished: true };
    expect((await request(app).put(url).set(auth('admin')).send({ ...edited, description: recipe.description })).status).toBe(409);
    expect((await request(app).put(url).set(auth('admin')).send({ ...edited, description: 'Checked by an admin' })).status).toBe(200);
    expect((await request(app).delete(url).set(auth('admin'))).status).toBe(204);
  });

  it('returns 404 JSON for unknown routes', async () => {
    const res = await request(app).get('/api/nope');
    expect(res.status).toBe(404);
    expect(res.body.error).toMatch(/not found/);
  });
});
