import test from 'node:test';
import assert from 'node:assert/strict';
import { mergeMessages, preview, conversationName } from './model.js';

test('retry or repeated event is deduplicated and receipt state is monotonic', () => {
  const initial = { id: '1', deliveredBy: ['b'], readBy: ['b'], action: { status: 'resolved' } };
  const old = { id: '1', deliveredBy: [], readBy: [], action: { status: 'open' } };
  const result = mergeMessages([initial], [old, { id: '2' }]);
  assert.equal(result.length, 2);
  assert.deepEqual(result[0].readBy, ['b']);
  assert.equal(result[0].action.status, 'resolved');
});
test('direct chats have peer names and file previews show filenames', () => {
  assert.equal(
    conversationName(
      {
        kind: 'direct',
        members: [
          { id: 'a', name: 'Alex' },
          { id: 'b', name: 'Jordan' },
        ],
      },
      'a',
    ),
    'Jordan',
  );
  assert.equal(preview({ kind: 'file', attachment: { name: 'notes.pdf' } }), 'notes.pdf');
});
