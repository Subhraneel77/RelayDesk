const required = (name) => {
  const value = process.env[name];
  if (!value) throw new Error(`Missing environment variable: ${name}`);
  return value;
};

export const config = {
  port: Number(process.env.PORT || 4000),
  origin: process.env.APP_ORIGIN || 'http://localhost:3000',
  postgresUrl: required('DATABASE_URL'),
  mongoUrl: required('MONGO_URL'),
  redisUrl: required('REDIS_URL'),
  jwtSecret: required('JWT_SECRET'),
  secureCookie: process.env.COOKIE_SECURE === 'true',
  mongoDb: process.env.MONGO_DB || 'relaydesk',
  sessionSeconds: 86400,
};

if (config.jwtSecret.length < 32) throw new Error('JWT_SECRET must be at least 32 characters');
