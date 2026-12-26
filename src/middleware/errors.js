import { HttpError } from '../utils/httpError.js';
import { PlanError } from '../services/planner.js';

export const notFoundHandler = (req, res) => res.status(404).json({ error: 'Route ' + req.method + ' ' + req.originalUrl + ' not found' });

const PLAN_STATUS = { INVALID_INPUT: 400, NOT_FOUND: 404, NO_RECIPES: 422, BUDGET_TOO_LOW: 422, NOT_ENOUGH_STOCK: 422, UNAVAILABLE: 422 };

// PostgreSQL: text too long, number out of range, invalid character
const INVALID_DATA = new Set(['22001', '22003', '22021']);

// eslint-disable-next-line no-unused-vars
export function errorHandler(err, req, res, _next) {
  if (err instanceof HttpError) return res.status(err.status).json({ error: err.message, details: err.details });
  if (err instanceof PlanError) {
    const { code, message, ...extra } = err;
    return res.status(PLAN_STATUS[code] || 422).json({ error: message, code, ...extra });
  }
  if (err.type === 'entity.parse.failed') return res.status(400).json({ error: 'Malformed JSON body' });
  if (err.type === 'entity.too.large') return res.status(413).json({ error: 'The request is too large' });
  // PostgreSQL constraint errors
  if (err.code === '23505') return res.status(409).json({ error: 'A record with these details already exists', detail: err.detail });
  if (err.code === '23503') return res.status(409).json({ error: 'This record is linked to other data', detail: err.detail });
  if (err.code === '23514' || err.code === '22P02') return res.status(400).json({ error: 'Invalid value', detail: err.detail || err.message });
  if (INVALID_DATA.has(err.code)) return res.status(400).json({ error: 'A value is too long, too large or contains characters that are not allowed' });
  console.error(err);
  res.status(500).json({ error: 'Something went wrong on our side' });
}
