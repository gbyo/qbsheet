import { useState, type FormEvent } from 'react';
import type { DeskChange, DeskView } from '@qbsheet/hub-types';
import { Button } from '@qbsheet/ui';
import { useGo } from '../Answers';
import { ChecklistPaper } from '../print/DeskPaper';
import { Icon } from '../ui/Icon';
import { PageHead } from '../ui/PageHead';
import { WHEN } from './kinds';

export function Checklist({ view }: { view: DeskView }) {
  const { go } = useGo();
  const { tasks } = view;
  const send = (change: DeskChange) => go({ do: 'desk', change });
  return (
    <>
      <ChecklistPaper view={view} />
      <PageHead
        title="Checklist"
        aside={`${tasks.filter((t) => t.done).length} of ${tasks.length} done`}
        actions={
          <Button onPress={() => window.print()}>
            <Icon name="print" /> Print
          </Button>
        }
      />
      <div className="checklist">
        {WHEN.map(([when, title]) => (
          <section key={when} aria-labelledby={`tasks-${when}`}>
            <h2 id={`tasks-${when}`}>{title}</h2>
            <ul>
              {tasks.map(
                (t) =>
                  t.when === when && (
                    <li key={t.text}>
                      <label className="check">
                        <input
                          type="checkbox"
                          checked={t.done}
                          onChange={(e) =>
                            void send({ set: 'tick-task', text: t.text, done: e.target.checked })
                          }
                        />
                        <span>{t.text}</span>
                      </label>
                      <button
                        type="button"
                        className="plain-icon"
                        aria-label={`Remove “${t.text}”`}
                        onClick={() => void send({ set: 'remove-task', text: t.text })}
                      >
                        <Icon name="close" />
                      </button>
                    </li>
                  ),
              )}
            </ul>
            <AddTask title={title} onAdd={(text) => send({ set: 'add-task', when, text })} />
          </section>
        ))}
      </div>
    </>
  );
}

function AddTask({ title, onAdd }: { title: string; onAdd: (text: string) => Promise<boolean> }) {
  const [text, setText] = useState('');
  const add = async (e: FormEvent) => {
    e.preventDefault();
    if (text.trim() && (await onAdd(text))) setText('');
  };
  return (
    <form className="add-task" onSubmit={(e) => void add(e)}>
      <input
        className="input"
        aria-label={`Add to ${title}`}
        placeholder="Add a job"
        value={text}
        onChange={(e) => setText(e.target.value)}
      />
      {text.trim() && <Button type="submit">Add</Button>}
    </form>
  );
}
