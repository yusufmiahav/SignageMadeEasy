import { useState } from 'react';
import { DialogShell } from './DialogShell';

interface EditTagsDialogProps {
  title: string;
  initial: string[];
  /** Existing tags across the library, offered as one-tap chips. */
  suggestions: string[];
  onSave: (tags: string[]) => void;
  onClose: () => void;
}

/** Tags are free-form labels for searching and filtering the library. */
export function EditTagsDialog({ title, initial, suggestions, onSave, onClose }: EditTagsDialogProps) {
  const [text, setText] = useState(initial.join(', '));
  const tags = [...new Set(text.split(',').map((t) => t.trim()).filter(Boolean))];
  const unused = suggestions.filter((s) => !tags.includes(s));

  const save = () => { onSave(tags); onClose(); };

  return (
    <DialogShell title={title} onClose={onClose}>
      <label className="text-muted" htmlFor="tags-input" style={{ fontSize: 13 }}>Separate tags with commas</label>
      <input
        id="tags-input"
        className="input"
        value={text}
        autoFocus
        placeholder="e.g. menu, christmas, reception"
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => { if (e.key === 'Enter') save(); }}
        style={{ width: '100%', marginTop: 6 }}
      />
      {unused.length > 0 && (
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 10 }}>
          {unused.map((s) => (
            <button key={s} type="button" className="chip" style={{ border: '1px solid var(--row-border)' }} onClick={() => setText(tags.concat(s).join(', '))}>
              + {s}
            </button>
          ))}
        </div>
      )}
      <div className="dialog-actions">
        <button type="button" className="btn btn-secondary" onClick={onClose}>Cancel</button>
        <button type="button" className="btn btn-primary" onClick={save}>Save tags</button>
      </div>
    </DialogShell>
  );
}
