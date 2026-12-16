// API integration tests against a separate test database (TEST_DATABASE_URL).
// They are skipped automatically when no test database is configured.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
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

  it('returns 404 JSON for unknown routes', async () => {
    const res = await request(app).get('/api/nope');
    expect(res.status).toBe(404);
    expect(res.body.error).toMatch(/not found/);
  });
});
