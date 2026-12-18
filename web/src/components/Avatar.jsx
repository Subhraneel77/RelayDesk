import React from 'react';
import { Hash } from 'lucide-react';

export default function Avatar({ name, online, group = false, size = '' }) {
  let index = 0;
  for (const c of name || '?') index = (index + c.charCodeAt(0)) % 5;
  return (
    <div className={`avatar tint-${index} ${size}`}>
      {group ? (
        <Hash size={20} />
      ) : (
        (name || '?')
          .split(/\s+/)
          .slice(0, 2)
          .map((s) => s[0])
          .join('')
          .toUpperCase()
      )}
      {online && <i />}
    </div>
  );
}
