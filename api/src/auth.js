import jwt from 'jsonwebtoken';
import { parse } from 'cookie';
import { config } from './config.js';
import { HttpError } from './errors.js';
import { redis } from './db.js';

const cookieName = 'relay_session';
const options = { httpOnly: true, sameSite: 'strict', secure: config.secureCookie, path: '/' };
export function issueSession(res, user) {
  const token = jwt.sign({ sub: user.id }, config.jwtSecret, {
    algorithm: 'HS256',
    expiresIn: config.sessionSeconds,
    issuer: 'relaydesk',
    audience: 'relaydesk',
  });
  res.cookie(cookieName, token, { ...options, maxAge: config.sessionSeconds * 1000 });
}
export function clearSession(res) {
  res.clearCookie(cookieName, options);
}
export function verifySession(headers) {
  try {
    const token = parse(headers.cookie || '')[cookieName];
    const payload = jwt.verify(token, config.jwtSecret, {
      algorithms: ['HS256'],
      issuer: 'relaydesk',
      audience: 'relaydesk',
    });
    return { id: payload.sub, expires: payload.exp };
  } catch {
    throw new HttpError(401, 'Please sign in');
  }
}
export function requireAuth(req, res, next) {
  try {
    req.user = verifySession(req.headers);
    next();
  } catch (error) {
    next(error);
  }
}
export function checkOrigin(req, res, next) {
  if (
    !['GET', 'HEAD', 'OPTIONS'].includes(req.method) &&
    req.headers.origin &&
    req.headers.origin !== config.origin
  ) {
    return next(new HttpError(403, 'Origin not allowed'));
  }
  next();
}
export async function authLimit(req, res, next) {
  try {
    const key = `auth-limit:${req.ip}`;
    const count = await redis.eval(
      "local n=redis.call('INCR',KEYS[1]); if n==1 then redis.call('EXPIRE',KEYS[1],60) end; return n",
      { keys: [key], arguments: [] },
    );
    if (Number(count) > 20) throw new HttpError(429, 'Too many attempts. Try again in a minute.');
    next();
  } catch (error) {
    next(error);
  }
}
