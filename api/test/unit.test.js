import test from 'node:test';
import assert from 'node:assert/strict';
import { makeAttachment, maxFileSize } from '../src/services/files.js';
import { registerSchema, sendSchema, pageSchema, receiptSchema } from '../src/validation.js';

const clientId = '20da735c-8883-43c9-92d2-caf123456789';
test('validates message shape and prevents whitespace-only entries', () => {
  assert.deepEqual(sendSchema.parse({ clientId, text: ' Hello ' }), {
    clientId,
    text: 'Hello',
    kind: 'text',
  });
  assert.throws(() => sendSchema.parse({ clientId, text: ' ' }));
  assert.throws(() => sendSchema.parse({ clientId, text: 'x'.repeat(4001) }));
  assert.throws(() => sendSchema.parse({ clientId, text: 'hello', kind: 'file' }));
});
test('normalizes email and enforces bcrypt byte boundary', () => {
  assert.equal(
    registerSchema.parse({ name: 'Alex', email: 'A@EXAMPLE.COM', password: 'strongpass' }).email,
    'a@example.com',
  );
  assert.throws(() =>
    registerSchema.parse({ name: 'Alex', email: 'a@example.com', password: '🙂'.repeat(19) }),
  );
});
test('validates receipt IDs and bounded pagination', () => {
  assert.equal(pageSchema.parse({}).limit, 30);
  assert.throws(() => pageSchema.parse({ limit: 51 }));
  assert.throws(() => receiptSchema.parse({ ids: ['not-an-objectid'], state: 'read' }));
});
test('image preview requires approved file signature', () => {
  const attachment = makeAttachment({
    originalname: '../test.png',
    buffer: Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 0]),
  });
  assert.equal(attachment.name, 'test.png');
  assert.equal(attachment.mime, 'image/png');
  assert.equal(attachment.preview, true);
  assert.throws(() =>
    makeAttachment({ originalname: 'fake.png', buffer: Buffer.from('plain text') }),
  );
  assert.throws(() =>
    makeAttachment({ originalname: 'unsafe.svg', buffer: Buffer.from('<svg/>') }),
  );
});
test('documents are download-only and size-capped', () => {
  const attachment = makeAttachment({
    originalname: 'notes.pdf',
    buffer: Buffer.from('%PDF example'),
  });
  assert.equal(attachment.preview, false);
  assert.equal(attachment.mime, 'application/octet-stream');
  assert.throws(() =>
    makeAttachment({ originalname: 'evil.html', buffer: Buffer.from('<html/>') }),
  );
  assert.throws(() =>
    makeAttachment({ originalname: 'large.txt', buffer: Buffer.alloc(maxFileSize + 1) }),
  );
});
