import { NextFunction, Request, Response } from 'express';
import { ZodError } from 'zod';

// Throw this anywhere in a route to send a clean error to the browser.
// `code` is an optional short tag the website can react to, like 'code_required'.
export class HttpError extends Error {
  constructor(public status: number, message: string, public code?: string) {
    super(message);
  }
}

export const badRequest = (msg: string, code?: string) => new HttpError(400, msg, code);
export const unauthorized = (msg = 'Please log in', code?: string) => new HttpError(401, msg, code);
export const forbidden = (msg = 'You do not have permission to do that', code?: string) => new HttpError(403, msg, code);
export const notFound = (msg = 'Not found', code?: string) => new HttpError(404, msg, code);
export const conflict = (msg: string) => new HttpError(409, msg);

// Turns any thrown error into a JSON response.
export function errorHandler(err: any, _req: Request, res: Response, _next: NextFunction) {
  if (err instanceof HttpError) {
    return res.status(err.status).json({ error: err.message, ...(err.code ? { code: err.code } : {}) });
  }
  if (err instanceof ZodError) {
    return res.status(400).json({
      error: 'Some fields are missing or invalid',
      fields: err.issues.map((i) => ({ field: i.path.join('.'), message: i.message })),
    });
  }
  // Errors raised by our database rules (the RAISE EXCEPTION lines in schema.sql)
  if (err?.code === 'P0001') {
    return res.status(409).json({ error: err.message });
  }
  if (err?.code === '23505') {
    return res.status(409).json({ error: 'That already exists' });
  }
  if (err?.code === '23514' || err?.code === '22P02' || err?.code === '22007' || err?.code === '22008') {
    return res.status(400).json({ error: 'Some values are not valid' });
  }
  if (err?.type === 'entity.parse.failed') {
    return res.status(400).json({ error: 'The request body is not valid JSON' });
  }
  console.error(err);
  return res.status(500).json({ error: 'Something went wrong' });
}