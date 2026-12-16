import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Icon, type IconName } from './icons';

export interface Command { id: string; label: string; hint?: string; icon: IconName; to: string; group: string }

/** Ctrl/Cmd+K launcher. Navigation commands come from the same role-aware list as the sidebar; anything that looks like a claim or policy number becomes a search. */
export function CommandPalette({ commands, onClose }: { commands: Command[]; onClose: () => void }) {
  const nav = useNavigate();
  const [q, setQ] = useState('');
  const [i, setI] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => input.current?.focus(), []);

  const items = useMemo(() => {
    const v = q.trim();
    const hits = commands.filter((c) => c.label.toLowerCase().includes(v.toLowerCase()));
    const found: Command[] = [];
    if (v) {
      const policy = /^pol/i.test(v);
      found.push({ id: 'search', label: `Search ${policy ? 'policies' : 'claims'} for “${v}”`, icon: 'search', group: 'Search', to: `${policy ? '/policies' : '/claims'}?number=${encodeURIComponent(v)}` });
    }
    return [...found, ...hits];
  }, [q, commands]);

  const go = (c: Command | undefined) => { if (c) { nav(c.to); onClose(); } };
  const key = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); setI((x) => Math.min(x + 1, items.length - 1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setI((x) => Math.max(x - 1, 0)); }
    else if (e.key === 'Enter') { e.preventDefault(); go(items[i]); }
    else if (e.key === 'Escape') onClose();
  };

  let last = '';
  return (
    <div className="modal-back palette-back" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="palette" role="dialog" aria-modal="true" aria-label="Command palette">
        <input ref={input} value={q} onChange={(e) => { setQ(e.target.value); setI(0); }} onKeyDown={key} placeholder="Jump to a page, or type a claim or policy number…" aria-label="Command" role="combobox" aria-expanded="true" aria-controls="palette-list" />
        <ul id="palette-list" role="listbox">
          {items.length === 0 && <li aria-selected="false" role="option">Nothing matches.</li>}
          {items.map((c, n) => {
            const head = c.group !== last;
            last = c.group;
            return (
              <Fragment key={c.id}>
                {head && <li role="presentation" className="group">{c.group}</li>}
                <li role="option" aria-selected={n === i} onMouseEnter={() => setI(n)} onClick={() => go(c)}>
                  <Icon name={c.icon} size={17} />{c.label}{c.hint && <small>{c.hint}</small>}
                </li>
              </Fragment>
            );
          })}
        </ul>
        <footer><span><span className="kbd">↑↓</span> move</span><span><span className="kbd">↵</span> open</span><span><span className="kbd">esc</span> close</span></footer>
      </div>
    </div>
  );
}
