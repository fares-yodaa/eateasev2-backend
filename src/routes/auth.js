import { Router } from 'express';
import bcrypt from 'bcryptjs';
import { rateLimit } from 'express-rate-limit';
import { z } from 'zod';
import { query, transaction, logActivity } from '../db.js';
import { validate } from '../middleware/validate.js';
import { authenticate, signToken } from '../middleware/auth.js';
import { HttpError, unauthorized, forbidden, badRequest } from '../utils/httpError.js';

const router = Router();
const limiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 50, standardHeaders: true, legacyHeaders: false, message: { error: 'Too many attempts, try again in a few minutes' } });

const password = z.string().min(8, 'Password must be at least 8 characters').max(72).regex(/[A-Za-z]/, 'Password needs a letter').regex(/[0-9]/, 'Password needs a number');
const registerSchema = z.object({
  fullName: z.string().trim().min(2, 'Name is too short').max(100),
  email: z.string().trim().toLowerCase().email('Enter a valid email'),
  password,
  role: z.enum(['shopper', 'supermarket']).default('shopper'), // admins are never self-registered
  phone: z.string().trim().max(30).optional().or(z.literal('')),
  city: z.string().trim().max(60).optional().default('Amman'),
  store: z.object({ name: z.string().trim().min(2).max(80), branch: z.string().trim().min(2).max(80), address: z.string().trim().max(160).optional() }).optional(),
}).refine((v) => v.role !== 'supermarket' || v.store, { message: 'Store name and branch are required for supermarket accounts', path: ['store'] });

const publicUser = (u) => ({ id: u.id, fullName: u.full_name, email: u.email, role: u.role, phone: u.phone, city: u.city, createdAt: u.created_at });

router.post('/register', limiter, validate({ body: registerSchema }), async (req, res) => {
  const { fullName, email, password: pw, role, phone, city, store } = req.body;
  const exists = await query('SELECT 1 FROM users WHERE email = $1', [email]);
  if (exists.rowCount) throw new HttpError(409, 'An account with this email already exists');
  const hash = await bcrypt.hash(pw, 10);
  const user = await transaction(async (c) => {
    const { rows } = await c.query('INSERT INTO users (full_name, email, password_hash, role, phone, city) VALUES ($1,$2,$3,$4,$5,$6) RETURNING *', [fullName, email, hash, role, phone || null, city]);
    if (role === 'supermarket') {
      await c.query('INSERT INTO supermarkets (owner_id, name, branch, city, address) VALUES ($1,$2,$3,$4,$5)', [rows[0].id, store.name, store.branch, city, store.address || null]);
      await logActivity(rows[0].id, 'store.registered', store.name + ' (' + store.branch + ') registered and is waiting for approval', c);
    } else {
      await c.query('INSERT INTO shopper_preferences (user_id) VALUES ($1)', [rows[0].id]);
      await logActivity(rows[0].id, 'user.registered', fullName + ' created a shopper account', c);
    }
    return rows[0];
  });
  res.status(201).json({ token: signToken(user), user: publicUser(user) });
});

const loginSchema = z.object({ email: z.string().trim().toLowerCase().email('Enter a valid email'), password: z.string().min(1, 'Password is required') });

router.post('/login', limiter, validate({ body: loginSchema }), async (req, res) => {
  const { rows } = await query('SELECT * FROM users WHERE email = $1', [req.body.email]);
  const user = rows[0];
  if (!user || !(await bcrypt.compare(req.body.password, user.password_hash))) throw unauthorized('Email or password is incorrect');
  if (!user.is_active) throw forbidden('This account has been deactivated. Contact support.');
  res.json({ token: signToken(user), user: publicUser(user) });
});

// "verify identity": returns the user behind the token
router.get('/me', authenticate, async (req, res) => {
  const { rows } = await query('SELECT * FROM users WHERE id = $1', [req.user.id]);
  let store = null;
  if (rows[0].role === 'supermarket') store = (await query('SELECT id, name, branch, status FROM supermarkets WHERE owner_id = $1', [req.user.id])).rows[0] || null;
  res.json({ user: publicUser(rows[0]), store });
});

const profileSchema = z.object({ fullName: z.string().trim().min(2).max(100), phone: z.string().trim().max(30).optional().or(z.literal('')), city: z.string().trim().min(2).max(60) });
router.put('/me', authenticate, validate({ body: profileSchema }), async (req, res) => {
  const { rows } = await query('UPDATE users SET full_name = $1, phone = $2, city = $3, updated_at = NOW() WHERE id = $4 RETURNING *', [req.body.fullName, req.body.phone || null, req.body.city, req.user.id]);
  res.json({ user: publicUser(rows[0]) });
});

router.put('/password', authenticate, validate({ body: z.object({ currentPassword: z.string().min(1), newPassword: password }) }), async (req, res) => {
  const { rows } = await query('SELECT password_hash FROM users WHERE id = $1', [req.user.id]);
  if (!(await bcrypt.compare(req.body.currentPassword, rows[0].password_hash))) throw badRequest('Current password is incorrect');
  const updated = await query('UPDATE users SET password_hash = $1, updated_at = NOW() WHERE id = $2 RETURNING *', [await bcrypt.hash(req.body.newPassword, 10), req.user.id]);
  res.json({ message: 'Password updated', token: signToken(updated.rows[0]) }); // other sessions are signed out
});

router.delete('/me', authenticate, async (req, res) => {
  if (req.user.role === 'admin') throw forbidden('Admin accounts cannot delete themselves');
  await query('DELETE FROM users WHERE id = $1', [req.user.id]);
  res.status(204).end();
});

export default router;
