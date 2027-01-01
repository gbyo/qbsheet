/** The screen after a game: the score, whether Director has it, then one thing to do at a time. */
import { useState } from 'react';
import type { SendTo } from '@qbsheet/hub-types';
import type { RoomLink } from '@qbsheet/link-client';
import type { IFileSent, IStoredGameRecord } from '../game/GameStore';
import ControlIcon, { type ControlIconName } from '../scorer/ControlIcon';
import FormWay from './FormWay';
import RoomScore from './RoomScore';
import Task, { Check } from './Task';
import { useGameFile } from './useGameFile';
import { everyGame, ifMissing, sentSince, stillToDo, type SendBy, type WayBack } from './ways';

const TASKS: Record<WayBack, string> = {
  form: 'Put the result in the Google Form',
  email: 'Email the result to the director',
  folder: 'Add the result to the shared folder',
};
export const WAY_ICONS: Record<WayBack, ControlIconName> = { form: 'form', email: 'mail', folder: 'folder' };
const BY: Record<WayBack, string> = { form: 'Google Form', email: 'email', folder: 'shared folder' };

export default function AfterGame(props: {
  link: RoomLink;
  record: IStoredGameRecord;
  send?: SendTo;
  delivered: boolean;
  /** Director does not have the result and cannot be reached. */
  missing: boolean;
  /** This device only has a room link, so the result has to be sent by hand. */
  alone: boolean;
  /** Where the result is, in words. */
  status: string;
  /** The round after this one, if there is one. */
  next?: number;
  onSent: (how: IFileSent['how'], to: WayBack) => void;
  onSend: (to?: SendBy) => void;
  onFix: () => void;
  onNext: () => void;
}) {
  const { link, record, send, delivered, missing, alone, status, next, onSent, onSend, onFix, onNext } =
    props;
  const { file } = useGameFile(link, record);
  const [picked, setPicked] = useState<WayBack | null>(null);
  const sent = sentSince(record);
  const every = everyGame(send, alone);
  const left = stillToDo(send, record, alone);
  /** The director named no way to send it. */
  const byHand = alone && !every.length;
  const current = picked && left.includes(picked) ? picked : left[0];
  const others = missing ? ifMissing(send).filter((w) => !every.includes(w)) : [];
  const { round } = record.package;
  const score = record.finalScore;

  const task = (way: WayBack) => {
    if (way === 'form' && send?.form && (way === current || !left.includes(way))) {
      return (
        <FormWay
          form={send.form}
          file={file}
          done={left.includes(way) ? undefined : sent?.how}
          primary
          onSent={(how) => onSent(how, way)}
        />
      );
    }
    if (way === current) {
      const about =
        way === 'email' ? `Send the file to ${send?.email?.to ?? ''}.` : 'Save the file, then add it there.';
      return (
        <Task
          icon={WAY_ICONS[way]}
          title={TASKS[way]}
          about={about}
          action="Send result"
          actionIcon="upload"
          primary
          onPress={() => onSend(way)}
        />
      );
    }
    const done = !left.includes(way);
    return (
      <p className="room-line">
        {done ? <Check /> : <ControlIcon name={WAY_ICONS[way]} />}
        <span>
          {TASKS[way]}
          {done && <span className="visually-hidden">, done here</span>}
        </span>
        <button
          type="button"
          className="room-link"
          aria-label={`${done ? 'Send again' : 'Do this first'}: ${TASKS[way]}`}
          onClick={() => (done ? onSend(way) : setPicked(way))}
        >
          {done ? 'Send again' : 'Do this first'}
        </button>
      </p>
    );
  };

  return (
    <section className="after-game" aria-labelledby="after-title">
      <RoomScore
        title={<h2 id="after-title">{round.name} is finished</h2>}
        teams={[record.package.left.name, record.package.right.name]}
        points={score && [score.left, score.right]}
        settled={delivered}
      >
        <p className="room-line" role="status">
          {delivered ? <Check /> : <ControlIcon name={missing ? 'device' : 'upload'} />}
          <span>{status}</span>
          <button type="button" className="room-link" onClick={onFix}>
            <ControlIcon name="pencil" />
            Fix a mistake
          </button>
        </p>
        {missing && !byHand && (
          <p className="room-links">
            {others.length > 0 && (
              <button type="button" onClick={() => onSend(others.length === 1 ? others[0] : undefined)}>
                <ControlIcon name={others.length === 1 ? WAY_ICONS[others[0]] : 'upload'} />
                Send it now by {others.map((w) => BY[w]).join(' or ')}
              </button>
            )}
            <button type="button" onClick={() => onSend('code')}>
              <ControlIcon name="qr" />
              Show a code to scan
            </button>
          </p>
        )}
      </RoomScore>
      {byHand && (
        <div className="room-card room-task">
          <Task
            icon="upload"
            title={sent ? 'You sent this result' : 'Send the result to the director'}
            about={
              sent
                ? undefined
                : 'This device is not connected to the director. Show a code, or send a message.'
            }
            action={sent ? 'Send it again' : 'Send result'}
            actionIcon="upload"
            primary={!sent}
            onPress={() => onSend()}
          />
        </div>
      )}
      {every.map((way) => (
        <div className="room-card room-task" key={way}>
          {task(way)}
        </div>
      ))}
      {send?.note && (
        <div className="room-card room-note">
          <h3 className="room-title">
            <ControlIcon name="message" />
            From the director
          </h3>
          <p>{send.note}</p>
        </div>
      )}
      {next === undefined && <p className="after-last">That was the last game in this room.</p>}
      <button
        type="button"
        className={`shell-button room-button after-next${current || (byHand && !sent) ? '' : ' is-primary'}`}
        onClick={onNext}
      >
        <ControlIcon name={next === undefined ? 'check' : 'next'} />
        {next === undefined ? 'Done' : `Go to round ${next}`}
      </button>
    </section>
  );
}
