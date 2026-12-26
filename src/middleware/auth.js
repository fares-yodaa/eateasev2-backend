import { createHmac, timingSafeEqual } from 'node:crypto';
import jwt from 'jsonwebtoken';
import { config } from '../config.js';
import { query } from '../db.js';
import { unauthorized, forbidden } from '../utils/httpError.js';

// Changes whenever the password changes, so tokens issued before a password change stop working.
const passwordVersion = (user) => createHmac('sha256', config.jwtSecret).update(user.password_hash).digest('base64url').slice(0, 22);
const sameVersion = (a, b) => typeof a === 'string' && a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

// `user` is a full users row (it needs password_hash).
export const signToken = (user) => jwt.sign({ sub: user.id, role: user.role, pwv: passwordVersion(user) }, config.jwtSecret, { expiresIn: config.jwtExpiresIn });

// Verifies the Bearer token AND re-reads the user, so a deactivated account, changed role or new password takes effect at once.
export async function authenticate(req, _res, next) {
  const header = req.headers.authorization || '';
  const [scheme, token] = header.split(' ');
  if (scheme !== 'Bearer' || !token) return next(unauthorized());
  let payload;
  try {
    payload = jwt.verify(token, config.jwtSecret);
  } catch (err) {
    return next(unauthorized(err.name === 'TokenExpiredError' ? 'Session expired, please sign in again' : 'Invalid token'));
  }
  const { rows } = await query('SELECT id, full_name, email, role, is_active, password_hash FROM users WHERE id = $1', [payload.sub]);
  if (!rows[0]) return next(unauthorized('Account no longer exists'));
  if (!sameVersion(payload.pwv, passwordVersion(rows[0]))) return next(unauthorized('Session expired, please sign in again'));
  const { password_hash: _hash, ...user } = rows[0];
  if (!user.is_active) return next(forbidden('This account has been deactivated'));
  req.user = user;
  next();
}

// Role-based authorization: authorize('admin'), authorize('supermarket', 'admin') ...
export const authorize = (...roles) => (req, _res, next) => {
  if (!req.user) return next(unauthorized());
  if (!roles.includes(req.user.role)) return next(forbidden('This action needs the ' + roles.join(' or ') + ' role'));
  next();
};
