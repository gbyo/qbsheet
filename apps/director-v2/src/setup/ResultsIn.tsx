import { useState, type FormEvent, type ReactNode } from 'react';
import type { RoomsView, SendTo } from '@qbsheet/hub-types';
import { Button } from '@qbsheet/ui';
import { useGo } from '../Answers';
import { hub } from '../hub';
import { Icon, type IconName } from '../ui/Icon';
import { Sheet } from '../ui/Sheet';
import { list } from '../ui/words';
import { Service } from './Services';

const FORM = 'Google Form';

/** How results come back, on one line, with every choice behind it. */
export function ResultsIn({ view }: { view: RoomsView }) {
  const [open, setOpen] = useState(false);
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
  const words = uses.length > 0 && `Scorekeepers also use ${uses.join(', and ')}.`;
  return (
    <>
      <Service
        id="results"
        status="on"
        icon="import"
        title="Results: sent automatically."
        about={words || ''}
        action={words || view.send.note ? 'Change' : 'Add another way'}
        onPress={() => setOpen(true)}
      />
      {open && <Choose send={view.send} onClose={() => setOpen(false)} />}
    </>
  );
}

const EVERY = 'After every game';
const MISSING = 'Only if a result hasn’t arrived';

function Choose({ send, onClose }: { send: SendTo; onClose: () => void }) {
  const { run } = useGo();
  const [form, setForm] = useState(send.form ?? { to: '', always: true, paste: true, upload: false });
  const [email, setEmail] = useState(send.email ?? { to: '', always: false });
  const [folder, setFolder] = useState(send.folder ?? { to: '', always: false });
  const [note, setNote] = useState(send.note ?? '');
  const [on, setOn] = useState({ form: !!send.form, email: !!send.email, folder: !!send.folder });
  const save = async (e: FormEvent) => {
    e.preventDefault();
    const chosen = {
      form: on.form ? form : null,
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
          <div className="result-way">
            <Icon name="check" />
            <Icon name="device" />
            <p>
              <b>Automatically</b>
              <small>Over the Wi-Fi, or the backup connection if that is on.</small>
            </p>
          </div>
          <ResultWay
            icon="paper"
            name={FORM}
            about="Every result in one place, from any device."
            on={on.form}
            onSwitch={(form) => setOn({ ...on, form })}
          >
            <label>
              Link to the form
              <input
                className="input"
                type="url"
                placeholder="https://docs.google.com/forms/…"
                value={form.to}
                onChange={(e) => setForm({ ...form, to: e.target.value })}
              />
            </label>
            <When name={FORM} always={form.always} onChange={(always) => setForm({ ...form, always })} />
            <fieldset>
              <legend>Scorekeepers can</legend>
              <label className="check">
                <input
                  type="checkbox"
                  checked={form.paste}
                  onChange={(e) => setForm({ ...form, paste: e.target.checked })}
                />
                Paste the result
              </label>
              <label className="check">
                <input
                  type="checkbox"
                  checked={form.upload}
                  onChange={(e) => setForm({ ...form, upload: e.target.checked })}
                />
                Upload the file
              </label>
              {form.upload && <small>Google asks people to sign in before they can upload a file.</small>}
            </fieldset>
            <details>
              <summary>How to make the form</summary>
              <ol className="how">
                <li>In Google Forms, make a form with two short questions: Room and Round.</li>
                {form.paste && <li>Add a paragraph question called Result, for pasting.</li>}
                {form.upload && <li>Add a file upload question that allows every type of file.</li>}
                <li>Copy the link for people who fill it in, and paste it above.</li>
                <li>
                  To import, open Responses in Google Forms and download them as a CSV. Drop that on this
                  window.
                  {form.upload && ' For uploads, download their folder from Google Drive and drop that.'}
                </li>
              </ol>
            </details>
          </ResultWay>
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
            <When name="email" always={email.always} onChange={(always) => setEmail({ ...email, always })} />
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
        <footer>
          <Button type="submit" variant="primary">
            Save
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
  on: boolean;
  onSwitch: (on: boolean) => void;
  children: ReactNode;
}) {
  const { icon, name, about, on, onSwitch, children } = props;
  return (
    <div>
      <label className="result-way">
        <input type="checkbox" checked={on} onChange={(e) => onSwitch(e.target.checked)} />
        <Icon name={icon} />
        <span>
          <b>{name}</b>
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
        form.paste ? (
          <>
            Press <b>Copy and open form</b>. Paste the result into the form and submit it.
          </>
        ) : (
          <>
            Press <b>Download and open form</b>. Add the file to the form and submit it.
          </>
        ),
      );
    if (form?.always === always && form.paste && form.upload)
      lines[lines.length - 1] = (
        <>Open the director’s form from QBSheet. Paste the result or upload the file, then submit the form.</>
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
