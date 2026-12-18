import { Router } from 'express';
import { randomUUID } from 'node:crypto';
import bcrypt from 'bcryptjs';
import { sql } from '../db.js';
import { authLimit, clearSession, issueSession, requireAuth } from '../auth.js';
import { HttpError } from '../errors.js';
import { loginSchema, registerSchema } from '../validation.js';

export const authRouter = Router();
const publicColumns = 'id, name, email';

authRouter.post('/register', authLimit, async (req, res) => {
  const { name, email, password } = registerSchema.parse(req.body);
  const hash = await bcrypt.hash(password, 12);
  const {
    rows: [user],
  } = await sql.query(
    `INSERT INTO users (id,name,email,password_hash) VALUES ($1,$2,$3,$4) RETURNING ${publicColumns}`,
    [randomUUID(), name, email, hash],
  );
  issueSession(res, user);
  res.status(201).json({ user });
});

authRouter.post('/login', authLimit, async (req, res) => {
  const { email, password } = loginSchema.parse(req.body);
  const {
    rows: [row],
  } = await sql.query('SELECT id,name,email,password_hash FROM users WHERE email=$1', [email]);
  const valid = await bcrypt.compare(
    password,
    row?.password_hash || '$2b$12$CXHn8vzRr27MNPj3lrJL/.SyR4ujzq1pY1skJb0Pkp2IpYKScx47i',
  );
  if (!row || !valid) throw new HttpError(401, 'Incorrect email or password');
  const { password_hash, ...user } = row;
  issueSession(res, user);
  res.json({ user });
});

authRouter.get('/me', requireAuth, async (req, res) => {
  const {
    rows: [user],
  } = await sql.query(`SELECT ${publicColumns} FROM users WHERE id=$1`, [req.user.id]);
  if (!user) throw new HttpError(401, 'Please sign in');
  res.json({ user });
});
authRouter.post('/logout', (req, res) => {
  clearSession(res);
  res.status(204).end();
});
