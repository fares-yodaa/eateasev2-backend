import { badRequest } from '../utils/httpError.js';

// validate({ body: schema, query: schema, params: schema }) using zod; replaces req.* with parsed values.
export const validate = (schemas) => (req, _res, next) => {
  for (const key of ['params', 'query', 'body']) {
    if (!schemas[key]) continue;
    const result = schemas[key].safeParse(req[key] ?? {});
    if (!result.success) {
      const details = result.error.issues.map((i) => ({ field: i.path.join('.') || key, message: i.message }));
      return next(badRequest('Validation failed', details));
    }
    if (key === 'query') req.validQuery = result.data;
    else req[key] = result.data;
  }
  next();
};
