import { useEffect, useState } from 'react';
import type { Rules, Template, TieStep } from '@qbsheet/hub-types';
import { AWAY } from '../away';
import { hub } from '../hub';
import { RulesSheet } from './RulesSheet';
import { nameOf, summary, tieWords } from './rules';
import { TieSheet } from './Ties';

export function Scoring({ rules, ties }: { rules: Rules; ties: TieStep[] }) {
  const [open, setOpen] = useState<'rules' | 'ties' | null>(null);
  /** The director's own templates. Without them, the usual sets still work. */
  const [own, setOwn] = useState<Template[]>([]);
  useEffect(() => {
    if (!AWAY) void hub.templates().then(setOwn, () => {});
  }, []);
  const name = nameOf(rules, own);
  return (
    <>
      <div className="setting">
        <span>Scoring</span>
        <p>
          {name && <b>{name}: </b>}
          {summary(rules)}{' '}
          <button type="button" className="link" aria-label="Change scoring" onClick={() => setOpen('rules')}>
            Change
          </button>
        </p>
      </div>
      <div className="setting">
        <span>Ties</span>
        <p>
          {tieWords(ties)}{' '}
          <button type="button" className="link" aria-label="Change ties" onClick={() => setOpen('ties')}>
            Change
          </button>
        </p>
      </div>
      {open === 'rules' && (
        <RulesSheet rules={rules} ties={ties} own={own} onOwn={setOwn} onClose={() => setOpen(null)} />
      )}
      {open === 'ties' && <TieSheet order={ties} onClose={() => setOpen(null)} />}
    </>
  );
}
