import path from 'node:path';
import { HttpError } from '../errors.js';

const documentTypes = new Set(['.pdf', '.txt', '.md', '.csv', '.docx', '.xlsx', '.pptx']);
const imageTypes = {
  '.png': {
    mime: 'image/png',
    valid: (b) => b.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])),
  },
  '.jpg': { mime: 'image/jpeg', valid: (b) => b[0] === 255 && b[1] === 216 && b[2] === 255 },
  '.jpeg': { mime: 'image/jpeg', valid: (b) => b[0] === 255 && b[1] === 216 && b[2] === 255 },
  '.gif': {
    mime: 'image/gif',
    valid: (b) => ['GIF87a', 'GIF89a'].includes(b.subarray(0, 6).toString()),
  },
  '.webp': {
    mime: 'image/webp',
    valid: (b) => b.subarray(0, 4).toString() === 'RIFF' && b.subarray(8, 12).toString() === 'WEBP',
  },
};
export const maxFileSize = 8 * 1024 * 1024;

export function makeAttachment(file) {
  if (!file || !file.buffer?.length) throw new HttpError(400, 'Choose a non-empty file');
  const name = path
    .basename(file.originalname.replaceAll('\\', '/'))
    .replace(/[\x00-\x1f\x7f]/g, '')
    .slice(-180);
  const ext = path.extname(name).toLowerCase();
  const image = imageTypes[ext];
  if (file.buffer.length > maxFileSize) throw new HttpError(413, 'Files must be 8 MB or smaller');
  if (image && !image.valid(file.buffer)) throw new HttpError(400, 'Invalid image format');
  if (!image && !documentTypes.has(ext)) throw new HttpError(400, 'Unsupported file type');
  return {
    name,
    size: file.buffer.length,
    mime: image?.mime || 'application/octet-stream',
    preview: Boolean(image),
    data: file.buffer,
  };
}
