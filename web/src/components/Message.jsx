import React from 'react';
import {
  Check,
  CheckCheck,
  CircleCheck,
  Download,
  FileText,
  Zap,
  Sparkles,
} from 'lucide-react';
import { fileUrl } from '../api.js';
import { fileSize, timeLabel } from '../model.js';
import Avatar from './Avatar.jsx';

function Receipt({ message, group }) {
  const read = message.readBy?.length || 0;
  const delivered = message.deliveredBy?.length || 0;
  return (
    <span
      className={'receipt ' + (read ? 'read' : '')}
      title={
        read ? `Read by ${read}` : delivered ? `Delivered to ${delivered}` : 'Saved on server'
      }
    >
      {read || delivered ? <CheckCheck size={15} /> : <Check size={15} />}
      {group && !!read && <span>{read}</span>}
    </span>
  );
}

export default function Message({ message: m, self, group, onResolve, onCapture }) {
  const mine = m.senderId === self;
  return (
    <div className={`message-row ${mine ? 'mine' : ''}`}>
      {!mine && <Avatar name={m.senderName} size="tiny" />}
      <div className="message-content">
        {!mine && <div className="message-sender">{m.senderName}</div>}
        <div className={`bubble ${m.kind === 'action' ? 'action-bubble' : ''}`}>
          {m.kind === 'action' && (
            <div className="action-label">
              <Zap size={14} /> Action item{' '}
              <span
                className={m.action?.status === 'resolved' ? 'action-done' : 'action-open'}
              >
                {m.action?.status === 'resolved' ? 'Resolved' : 'Open'}
              </span>
            </div>
          )}
          {m.attachment && (
            <div className="attachment">
              {m.attachment.preview && (
                <img loading="lazy" src={fileUrl(m) + '?inline=1'} alt={m.attachment.name} />
              )}
              <a className="attachment-link" href={fileUrl(m)}>
                <FileText size={23} />
                <span>
                  <b>{m.attachment.name}</b>
                  <small>{fileSize(m.attachment.size)}</small>
                </span>
                <Download size={18} />
              </a>
            </div>
          )}
          {m.text && <div className="message-text">{m.text}</div>}
          {m.kind === 'action' &&
            (m.action?.status === 'resolved' ? (
              <div className="action-result">
                <CircleCheck size={14} /> Resolved by {m.action.resolvedByName}
              </div>
            ) : (
              <button className="resolve-btn" onClick={() => onResolve(m)}>
                <CircleCheck size={15} /> Mark resolved
              </button>
            ))}
          {m.kind === 'text' && (
            <details className="message-capture">
              <summary title="Capture this message">
                <Sparkles size={13} /> Capture
              </summary>
              <div style={{ flexWrap: 'wrap' }}>
                <button onClick={() => onCapture(m, 'task')}>As task</button>
                <button onClick={() => onCapture(m, 'decision')}>As decision</button>
                <button onClick={() => onCapture(m, 'task_change')}>As deadline change</button>
              </div>
            </details>
          )}
          <div className="message-meta">
            {timeLabel(m.createdAt)} {mine && <Receipt message={m} group={group} />}
          </div>
        </div>
      </div>
    </div>
  );
}
