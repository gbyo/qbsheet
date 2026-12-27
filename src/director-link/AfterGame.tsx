/** The screen after a game: its score, whether Director has it, and what else the director asked for. */
import type { SendTo } from '@qbsheet/hub-types';
import type { RoomLink } from '@qbsheet/link-client';
import type { IFileSent, IStoredGameRecord } from '../game/GameStore';
import FormWay from './FormWay';
import { useGameFile } from './useGameFile';
import WayRow from './WayRow';
import { everyGame, ifMissing, sentSince, stillToDo, type WayBack } from './ways';

export default function AfterGame(props: {
  link: RoomLink;
  record: IStoredGameRecord;
  send: SendTo;
  delivered: boolean;
  /** Director does not have the result and cannot be reached. */
  missing: boolean;
  /** Where the result is, in words. */
  status: string;
  /** The round after this one, if there is one. */
  next?: number;
  onSent: (how: IFileSent['how'], to: WayBack) => void;
  onSend: (to?: WayBack) => void;
  onNext: () => void;
}) {
  const { link, record, send, delivered, missing, status, next, onSent, onSend, onNext } = props;
  const { file } = useGameFile(link, record);
  const done = sentSince(record)?.to ?? [];
  const [first] = stillToDo(send, record);
  const { left, right, round } = record.package;
  const score = record.finalScore;
  const every = everyGame(send);
  const others = missing ? ifMissing(send) : [];
  const files = others.filter((w) => w !== 'form');
  const form = [...every, ...others].includes('form') ? send.form : null;
  const names = { form: '', email: 'email', folder: 'the shared folder' };
  return (
    <section className="after-game" aria-labelledby="after-title">
      <h2 id="after-title">{round.name} is finished</h2>
      {score && (
        <dl>
          <dt>{left.name}</dt>
          <dd>{score.left}</dd>
          <dt>{right.name}</dt>
          <dd>{score.right}</dd>
        </dl>
      )}
      <ul>
        <WayRow name="Director" about={status} done={delivered} />
        {form && (
          <FormWay
            form={form}
            file={file}
            done={done.includes('form')}
            primary={first === 'form'}
            onSent={(how) => onSent(how, 'form')}
          />
        )}
        {every.includes('email') && (
          <WayRow
            name="Email"
            about={`Send the file to ${send.email?.to ?? ''}.`}
            done={done.includes('email')}
            action="Send file"
            label="Send file by email"
            primary={first === 'email'}
            onPress={() => onSend('email')}
          />
        )}
        {every.includes('folder') && (
          <WayRow
            name="Shared folder"
            about="Add the file to the director’s folder."
            done={done.includes('folder')}
            action="Send file"
            label="Send file to the shared folder"
            primary={first === 'folder'}
            onPress={() => onSend('folder')}
          />
        )}
        {files.length > 0 && (
          <WayRow
            name="Can’t wait for Director?"
            about={`Send the file by ${files.map((w) => names[w]).join(' or ')}.`}
            action="Send file"
            label="Send file another way"
            onPress={() => onSend(files.length === 1 ? files[0] : undefined)}
          />
        )}
        {send.note && <WayRow name="From the director" about={send.note} />}
      </ul>
      {next !== undefined && (
        <button
          type="button"
          className={`shell-button after-next${first ? '' : ' is-primary'}`}
          onClick={onNext}
        >
          Go to round {next}
        </button>
      )}
    </section>
  );
}
