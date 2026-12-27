import type { Request } from 'express';
import type { RequestMeta } from '../types/principal';

export const requestMeta = (req: Request): RequestMeta => ({
  ip: req.ip,
  userAgent: req.headers['user-agent'],
});
