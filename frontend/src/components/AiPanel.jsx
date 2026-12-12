import { useMemo, useRef, useState } from 'react';
import { Sparkles, Mic, Send, Paperclip, Link2, FileText, Image as ImageIcon, X } from 'lucide-react';
import Panel from './Panel';
import Spinner from './Spinner';
import './AiPanel.css';

const MAX_FILES = 3;
const MAX_FILE_BYTES = 4 * 1024 * 1024;
const ALLOWED_EXTS = new Set(['pdf', 'txt', 'md', 'markdown', 'csv', 'json', 'png', 'jpg', 'jpeg', 'webp']);
const ALLOWED_MIMES = new Set([
  'application/pdf',
  'text/plain',
  'text/markdown',
  'text/x-markdown',
  'text/csv',
  'application/json',
  'application/csv',
  'image/png',
  'image/jpeg',
  'image/webp',
]);
const URL_REGEX = /https?:\/\/[^\s<>"'`]+/gi;

function isAllowedFile(file) {
  const mime = (file.type || '').toLowerCase().split(';')[0].trim();
  if (ALLOWED_MIMES.has(mime)) return true;
  const ext = (file.name.split('.').pop() || '').toLowerCase();
  return ALLOWED_EXTS.has(ext);
}

function formatBytes(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export default function AiPanel({ onSubmit, sending = false }) {
  const [text, setText] = useState('');
  const [files, setFiles] = useState([]);
  const [dragging, setDragging] = useState(false);
  const [hint, setHint] = useState(null);
  const fileInputRef = useRef(null);

  const detectedLinks = useMemo(() => {
    const matches = text.match(URL_REGEX) ?? [];
    const unique = new Set();
    for (const raw of matches) {
      const cleaned = raw.replace(/[.,;:!?\]}>"']+$/, '');
      try {
        const u = new URL(cleaned);
        if (u.protocol === 'http:' || u.protocol === 'https:') unique.add(cleaned);
      } catch {
        // ignore invalid URL
      }
    }
    return [...unique].slice(0, 3);
  }, [text]);

  const addFiles = (incomingList) => {
    const incoming = Array.from(incomingList ?? []);
    if (incoming.length === 0) return;

    setHint(null);
    const next = [...files];
    for (const file of incoming) {
      if (next.length >= MAX_FILES) {
        setHint(`Max ${MAX_FILES} files per brain dump.`);
        break;
      }
      if (!isAllowedFile(file)) {
        setHint(`"${file.name}" is not supported. Use PDF, PNG/JPG/WEBP, or TXT/MD/CSV/JSON.`);
        continue;
      }
      if (file.size > MAX_FILE_BYTES) {
        setHint(`"${file.name}" exceeds the 4 MB limit.`);
        continue;
      }
      const dup = next.some((f) => f.name === file.name && f.size === file.size);
      if (!dup) next.push(file);
    }
    setFiles(next);
  };

  const removeFile = (index) => {
    setFiles((prev) => prev.filter((_, i) => i !== index));
    setHint(null);
  };

  const trimmed = text.trim();
  const hasPayload = trimmed.length >= 10 || files.length > 0 || detectedLinks.length > 0;

  const send = async () => {
    if (sending) return;
    if (!hasPayload) {
      if (trimmed.length > 0 && trimmed.length < 10) {
        setHint('Write at least 10 characters, paste a link, or attach a file.');
      }
      return;
    }

    setHint(null);
    try {
      const ok = await onSubmit?.({ text: trimmed, files });
      if (ok !== false) {
        setText('');
        setFiles([]);
      }
    } catch {
      // Keep text and files intact on failure so user can retry.
    }
  };

  const handlePaste = (e) => {
    const pastedFiles = Array.from(e.clipboardData?.files ?? []);
    if (pastedFiles.length > 0) {
      e.preventDefault();
      addFiles(pastedFiles);
    }
  };

  const handleDrop = (e) => {
    e.preventDefault();
    setDragging(false);
    if (sending) return;
    addFiles(e.dataTransfer?.files);
  };

  return (
    <Panel icon={Sparkles} title="AI assistant">
      <div
        className={`ai${dragging ? ' is-dragging' : ''}`}
        onDragOver={(e) => { e.preventDefault(); if (!sending) setDragging(true); }}
        onDragLeave={() => setDragging(false)}
        onDrop={handleDrop}
      >
        <textarea
          value={text}
          onChange={(e) => { setText(e.target.value); if (hint) setHint(null); }}
          onPaste={handlePaste}
          disabled={sending}
          placeholder="Tell us everything that’s on your mind — whatever is concerning you, we’ll turn it into small, gentle steps together."
        />

        {detectedLinks.length > 0 && (
          <div className="ai__links" aria-live="polite">
            <Link2 size={12} />
            <span>
              {detectedLinks.length} {detectedLinks.length === 1 ? 'link' : 'links'} detected · AI will read &amp; analyze
            </span>
          </div>
        )}

        {files.length > 0 && (
          <ul className="ai__files" aria-label="Attached files">
            {files.map((file, idx) => {
              const isImage = (file.type || '').startsWith('image/');
              return (
                <li key={`${file.name}-${file.size}`} className="ai__file">
                  {isImage ? <ImageIcon size={12} /> : <FileText size={12} />}
                  <span className="ai__file-name" title={file.name}>{file.name}</span>
                  <span className="ai__file-size">{formatBytes(file.size)}</span>
                  <button
                    type="button"
                    className="ai__file-remove"
                    aria-label={`Remove ${file.name}`}
                    onClick={() => removeFile(idx)}
                    disabled={sending}
                  >
                    <X size={11} />
                  </button>
                </li>
              );
            })}
          </ul>
        )}

        {hint && <p className="ai__hint" role="alert">{hint}</p>}

        <input
          ref={fileInputRef}
          type="file"
          hidden
          multiple
          accept=".pdf,.txt,.md,.markdown,.csv,.json,.png,.jpg,.jpeg,.webp"
          onChange={(e) => {
            addFiles(e.target.files);
            e.target.value = '';
          }}
        />

        <div className="ai__actions">
          <div className="ai__left-actions">
            <button
              type="button"
              className="ai__attach"
              aria-label="Attach file"
              title="Attach PDF, image, or text file (max 3 files, 4 MB each)"
              disabled={sending || files.length >= MAX_FILES}
              onClick={() => fileInputRef.current?.click()}
            >
              <Paperclip size={14} />
            </button>
            <button type="button" className="ai__mic" aria-label="Dictate" disabled={sending}>
              <Mic size={14} />
            </button>
          </div>
          <button
            type="button"
            className="ai__send"
            aria-label={sending ? 'Sending' : 'Send'}
            onClick={send}
            disabled={sending || (!trimmed && files.length === 0)}
          >
            {sending ? <Spinner size={13} /> : <Send size={13} />}
          </button>
        </div>
      </div>
    </Panel>
  );
}
