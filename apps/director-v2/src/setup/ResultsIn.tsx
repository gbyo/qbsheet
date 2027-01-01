import { useState, type FormEvent, type ReactNode } from 'react';
import type { RoomsView, SendTo } from '@qbsheet/hub-types';
import { Button } from '@qbsheet/ui';
import { useGo } from '../Answers';
import { hub } from '../hub';
import { Icon, type IconName } from '../ui/Icon';
import { Sheet } from '../ui/Sheet';
import { list } from '../ui/words';
import { ResultModes } from './Connect';
import { FormLink, useFormCheck } from './FormLink';
import { Service } from './Services';

const FORM = 'Google Form';

/** How results come back, on one line, with every choice behind it. */
export function ResultsIn({ view, guided }: { view: RoomsView; guided: boolean }) {
  const [open, setOpen] = useState(false);
  const links = view.connect === 'links';
  const { form, email, folder } = view.send;
  const names = (always: boolean) =>
    [
      form?.always === always && `a ${FORM}`,
      email?.always === always && 'email',
      folder?.always === always && 'a shared folder',
    ].filter((n): n is string => Boolean(n));
  const [every, missing] = [names(true), names(false)];
  const uses = [
    every.length > 0 && `${list(every)} after every game`,
    missing.length > 0 && `${list(missing)} if a result hasn’t arrived`,
  ].filter(Boolean);
  const words = uses.length > 0 && `Scorekeepers ${links ? '' : 'also '}use ${uses.join(', and ')}.`;
  const add = links
    ? 'Add one so that every result comes to one place.'
    : 'Add one so that you get results even if a room can’t connect.';
  return (
    <>
      {guided && <ResultModes view={view} onForm={() => setOpen(true)} />}
      <Service
        id="results"
        status={form ? 'on' : 'missing'}
        icon={form ? 'import' : 'alert'}
        title={
          form
            ? links
              ? 'Results: sent by scorekeepers.'
              : 'Results: sent automatically.'
            : 'No Google Form yet.'
        }
        about={form ? words || '' : [add, words].filter(Boolean).join(' ')}
        action={form ? 'Change' : 'Set up the form'}
        onPress={() => setOpen(true)}
      />
      {open && <Choose view={view} onClose={() => setOpen(false)} />}
    </>
  );
}

const EVERY = 'After every game';
const MISSING = 'Only if a result hasn’t arrived';

function Choose({ view, onClose }: { view: RoomsView; onClose: () => void }) {
  const { send } = view;
  const { run } = useGo();
  const [form, setForm] = useState(send.form ?? { to: '', always: true });
  const [email, setEmail] = useState(send.email ?? { to: '', always: false });
  const [folder, setFolder] = useState(send.folder ?? { to: '', always: false });
  const [note, setNote] = useState(send.note ?? '');
  // The recommended way is ready to be filled in until there is a form.
  const [on, setOn] = useState({ form: true, email: !!send.email, folder: !!send.folder });
  const { found, look } = useFormCheck(form.to, on.form);
  const [warned, setWarned] = useState('');
  // Open when something in it is already set, so nothing saved is out of sight.
  const [more] = useState(!!(send.email || send.folder || send.note));
  const save = async (e: FormEvent) => {
    e.preventDefault();
    // A form that was left empty does not hold up the other ways.
    const withForm = on.form && (form.to.trim() !== '' || !(on.email || on.folder || note.trim()));
    const seen = withForm ? await look() : null;
    if (seen?.trouble && !found && warned !== form.to) return setWarned(form.to);
    // Without the internet, what was known about the same form still holds.
    const fill = seen?.fill ?? (seen?.to === send.form?.to ? send.form?.fill : undefined);
    const chosen = {
      form: withForm ? { ...form, to: seen?.to ?? form.to, fill } : null,
      email: on.email ? email : null,
      folder: on.folder ? folder : null,
      note: note || null,
    };
    if (await run(() => hub.sendTo(chosen))) onClose();
  };
  return (
    <Sheet title="How results reach you" wide onClose={onClose}>
      <form className="fields results-in" noValidate onSubmit={(e) => void save(e)}>
        <div className="fields">
          <p>Scorekeepers see the ways you choose in QBSheet after each game, and on their desk card.</p>
          {view.connect !== 'links' && (
            <div className="result-way">
              <Icon name="check" />
              <Icon name="device" />
              <p>
                <b>Automatically</b>
                <small>
                  {view.connect === 'wifi'
                    ? 'Over this Wi-Fi.'
                    : 'Over the internet, or directly over the Wi-Fi.'}
                </small>
              </p>
            </div>
          )}
          <ResultWay
            icon="paper"
            name={FORM}
            // With room links the form is how results arrive. Otherwise it is a second way.
            label={view.connect === 'links' ? 'Recommended' : 'Recommended backup'}
            about="Opens already filled in. Scorekeepers press Submit."
            on={on.form}
            onSwitch={(form) => setOn({ ...on, form })}
          >
            <FormLink to={form.to} found={found} onChange={(to) => setForm({ ...form, to })} />
            <When name={FORM} always={form.always} onChange={(always) => setForm({ ...form, always })} />
          </ResultWay>
          <details className="more-options" open={more}>
            <summary>More options</summary>
            <div className="fields">
              <ResultWay
                icon="mail"
                name="Email"
                about="Scorekeepers send you the game’s file."
                on={on.email}
                onSwitch={(email) => setOn({ ...on, email })}
              >
                <label>
                  Your email address
                  <input
                    className="input"
                    type="email"
                    value={email.to}
                    onChange={(e) => setEmail({ ...email, to: e.target.value })}
                  />
                </label>
                <When
                  name="email"
                  always={email.always}
                  onChange={(always) => setEmail({ ...email, always })}
                />
              </ResultWay>
              <ResultWay
                icon="folder"
                name="Shared folder"
                about="Scorekeepers add the game’s file to it."
                on={on.folder}
                onSwitch={(folder) => setOn({ ...on, folder })}
              >
                <label>
                  Link to the folder
                  <input
                    className="input"
                    type="url"
                    placeholder="https://drive.google.com/…"
                    value={folder.to}
                    onChange={(e) => setFolder({ ...folder, to: e.target.value })}
                  />
                  <small>Share the folder so that scorekeepers can add files to it.</small>
                </label>
                <When
                  name="shared folder"
                  always={folder.always}
                  onChange={(always) => setFolder({ ...folder, always })}
                />
              </ResultWay>
              <label>
                Message to scorekeepers
                <textarea
                  className="input"
                  rows={2}
                  maxLength={300}
                  placeholder="Bring the packet back to the library after each round."
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                />
              </label>
            </div>
          </details>
        </div>
        <footer>
          <Button type="submit" variant="primary">
            {on.form && found?.trouble ? 'Save anyway' : 'Save'}
          </Button>
        </footer>
      </form>
    </Sheet>
  );
}

/** One way results can come back. What it needs appears once it is ticked. */
function ResultWay(props: {
  icon: IconName;
  name: string;
  about: string;
  label?: string;
  on: boolean;
  onSwitch: (on: boolean) => void;
  children: ReactNode;
}) {
  const { icon, name, about, label, on, onSwitch, children } = props;
  return (
    <div>
      <label className="result-way">
        <input type="checkbox" checked={on} onChange={(e) => onSwitch(e.target.checked)} />
        <Icon name={icon} />
        <span>
          <b>{name}</b>
          {label && <em>{label}</em>}
          <small>{about}</small>
        </span>
      </label>
      {on && <div className="result-way-more">{children}</div>}
    </div>
  );
}

function When(props: { name: string; always: boolean; onChange: (always: boolean) => void }) {
  const { name, always, onChange } = props;
  return (
    <label>
      When
      <select
        className="input"
        aria-label={`When to use the ${name}`}
        value={always ? EVERY : MISSING}
        onChange={(e) => onChange(e.target.value === EVERY)}
      >
        <option>{EVERY}</option>
        <option>{MISSING}</option>
      </select>
    </label>
  );
}

/** What to do after a game, for the card on the room's table. The same words as Scorer's own buttons. */
export function AfterEachGame({ send }: { send: SendTo }) {
  const how = (always: boolean) => {
    const { form, email, folder } = send;
    const lines: ReactNode[] = [];
    if (form?.always === always)
      lines.push(
        form.fill ? (
          <>
            Press <b>Open the form</b>. The result is already in it, so just submit it.
          </>
        ) : (
          <>
            Press <b>Copy and open form</b>. Paste the result into the form and submit it.
          </>
        ),
      );
    if (email?.always === always)
      lines.push(
        <>
          Press <b>Send result</b> and email it to <b>{email.to}</b>.
        </>,
      );
    if (folder?.always === always)
      lines.push(
        <>
          Press <b>Send result</b> and add it to the director’s shared folder.
        </>,
      );
    return lines;
  };
  const missing = how(false);
  return (
    <section className="after-each">
      <div>
        <h2>After each game</h2>
        <ol>
          <li>
            Press <b>Submit result</b>. QBSheet sends it to the director.
          </li>
          {how(true).map((line, i) => (
            <li key={i}>{line}</li>
          ))}
        </ol>
      </div>
      <div>
        <h2>If QBSheet can’t reach the director</h2>
        <ul>
          <li>Keep scoring. It sends everything when it reconnects.</li>
          <li>
            Press <b>Show a code to scan</b> beside the director.
          </li>
          {missing.map((line, i) => (
            <li key={i}>{line}</li>
          ))}
        </ul>
      </div>
      {send.note && <p className="note">{send.note}</p>}
    </section>
  );
}
