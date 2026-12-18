import { ZodError } from 'zod';

export class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export function errorHandler(error, req, res, next) {
  if (res.headersSent) return next(error);
  if (error instanceof ZodError)
    return res.status(400).json({ error: error.issues[0]?.message || 'Invalid request' });
  if (error.code === 'LIMIT_FILE_SIZE')
    return res.status(413).json({ error: 'Files must be 8 MB or smaller' });
  if (error.name === 'MulterError') return res.status(400).json({ error: 'Invalid file upload' });
  if (error instanceof HttpError) return res.status(error.status).json({ error: error.message });
  if (error.code === '23505') return res.status(409).json({ error: 'This record already exists' });
  if (error.status === 413) return res.status(413).json({ error: 'Request too large' });
  if (error.type === 'entity.parse.failed') return res.status(400).json({ error: 'Invalid JSON' });
  console.error(error);
  res.status(500).json({ error: 'Something went wrong. Please try again.' });
}
