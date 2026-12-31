/** Getting a game to the director by hand: pick a way, then do its steps one at a time. */
import { useMemo, useState, type ReactNode } from 'react';
import type { RoomLink } from '@qbsheet/link-client';
import NativeDialog from '../app/NativeDialog';
import { isActive, type IFileSent, type IStoredGameRecord } from '../game/GameStore';
import { downloadFile } from '../integrations/file/QbjDownload';
import deriveGame from '../scoring/deriveGame';
import ControlIcon from '../scorer/ControlIcon';
import { WAY_ICONS } from './AfterGame';
import { directorGameOf } from './directorGame';
import FormWay, { copyText } from './FormWay';
import { shareable } from './gameFile';
import RoomScore from './RoomScore';
import { Check } from './Task';
import { useGameFile } from './useGameFile';
import ResultCodes from './ResultCodes';
import type { SendBy, WayBack } from './ways';
import './director-room.css';

export default function SendFileDialog(props: {
  link: RoomLink;
  record: IStoredGameRecord;
  /** The way the scorekeeper already picked. */
  way?: SendBy;
  onSent: (how: IFileSent['how'], to?: WayBack) => void;
  onClose: () => void;
}) {
  const { link, record, onSent, onClose } = props;
  const { file, failed } = useGameFile(link, record);
  const [refused, setRefused] = useState(false);
  const sharing = useMemo(() => (file && !refused ? shareable(file) : null), [file, refused]);
  const [done, setDone] = useState<IFileSent['how'] | null>(null);
  const [problem, setProblem] = useState('');
  const [copied, setCopied] = useState(false);
  const { left, right, round, room, scorekeeperFormat } = record.package;
  const game = deriveGame(scorekeeperFormat, record.setup, record.events);
  const unfinished = isActive(record);
  const points = (!unfinished && record.finalScore) || {
    left: game.left.points,
    right: game.right.points,
  };
  const send = link.getState().room?.send;
  const has = link.delivered(directorGameOf(record.package)?.game ?? 0);

  const ways: { way: SendBy; name: string; about?: string }[] = [];
  if (send?.form) ways.push({ way: 'form', name: 'Google Form' });
  if (send?.email) ways.push({ way: 'email', name: 'Email', about: send.email.to });
  if (send?.folder) ways.push({ way: 'folder', name: 'Shared folder' });
  const asked = ways.length;
  if (!file || file.codes) {
    ways.push({ way: 'code', name: 'Show a code', about: 'The director or another room scans this screen' });
  }
  ways.push({ way: 'file', name: asked ? 'Another way' : 'File or text' });
  const [way, setWay] = useState<SendBy | null>(props.way ?? (asked === 1 ? ways[0].way : null));

  const sent = (how: IFileSent['how']) => {
    setDone(how);
    setProblem('');
    onSent(how, way === 'file' || way === 'code' || !way ? undefined : way);
  };
  const share = async () => {
    if (!sharing) return;
    try {
      await navigator.share({ files: [sharing], title: `${round.name}, ${room?.name ?? ''}` });
      sent('shared');
    } catch (e) {
      // Closing the share menu is not a problem.
      if ((e as Error).name !== 'AbortError') {
        setRefused(true);
        setProblem('This device would not share the file. Download it instead.');
      }
    }
  };
  const download = () => {
    if (file && downloadFile(file.text, file.name)) sent('downloaded');
    else setProblem('This browser would not save the file. Try another browser on this device.');
  };
  const copyAddress = (address: string) =>
    void copyText(address).then((ok) =>
      ok ? setCopied(true) : setProblem('Copying did not work. Press and hold the address to copy it.'),
    );
  const copyResult = () =>
    void copyText(file?.copy ?? '').then((ok) =>
      ok ? sent('copied') : setProblem('This browser would not copy the result.'),
    );

  const email = way === 'email' ? send?.email?.to : undefined;
  const folder = way === 'folder' ? send?.folder?.to : undefined;
  const subject = encodeURIComponent(`${round.name}, ${room?.name ?? ''}: ${left.name} and ${right.name}`);
  const DONE: Record<IFileSent['how'], string> = {
    shared: 'Shared. The game stays on this device.',
    downloaded: `Downloaded as ${file?.name}.`,
    copied: 'Copied. Paste it into a message or document for the director.',
    filled: 'The form was opened with the result in it.',
    scanned: 'Scanned. The game stays on this device.',
  };
  const what = (): ReactNode => {
    if (done === 'downloaded') {
      if (email) return <>Attach it to an email to {email}.</>;
      return folder ? 'Add it to the shared folder.' : 'Give that file to the director.';
    }
    if (done) return null;
    if (email) {
      return sharing ? (
        <>Share the file, pick your email app, and send it to {email}.</>
      ) : (
        <>Download the file, then attach it to an email to {email}.</>
      );
    }
    if (folder) {
      return sharing ? 'Share the file to the app for that folder.' : 'Download the file, then add it there.';
    }
    return 'Ask the director where to send it.';
  };
  // After a download, the next step is the one that needs the button.
  const then = done === 'downloaded' && (email || folder);

  return (
    <NativeDialog title={unfinished ? 'Send game' : 'Send result'} onClose={onClose} className="room-dialog">
      <RoomScore
        title={
          <p className="room-score-title">
            {round.name}
            {unfinished && `, not finished. Saved after tossup ${game.tossupsRead}.`}
          </p>
        }
        teams={[left.name, right.name]}
        points={[points.left, points.right]}
        settled={has}
      >
        {has && !unfinished && (
          <p className="room-line">
            <Check />
            <span>The director already has this result</span>
          </p>
        )}
      </RoomScore>
      {!way && (
        <div>
          <h3>How do you want to send it?</h3>
          <ul className="room-ways">
            {ways.map((w) => (
              <li key={w.way}>
                <button type="button" onClick={() => setWay(w.way)}>
                  <ControlIcon
                    name={w.way === 'file' ? 'file' : w.way === 'code' ? 'qr' : WAY_ICONS[w.way]}
                  />
                  <span>
                    {w.name}
                    {w.about && <small>{w.about}</small>}
                  </span>
                  <svg className="room-games-more" viewBox="0 0 16 16" aria-hidden="true">
                    <path d="m6 3 5 5-5 5" />
                  </svg>
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
      {way === 'form' && send?.form && (
        <div className="room-task">
          <FormWay form={send.form} file={file} primary onSent={(how) => onSent(how, 'form')} />
        </div>
      )}
      {way === 'code' && file?.codes && (
        <ResultCodes codes={file.codes} done={done === 'scanned'} onScanned={() => sent('scanned')} />
      )}
      {way === 'code' && file && !file.codes && (
        <p className="room-problem" role="alert">
          This game is too long for a code. Send it another way.
        </p>
      )}
      {way && way !== 'form' && way !== 'code' && (
        <div className="room-task">
          <p role="status">
            {done && DONE[done]} {what()}
          </p>
          {then ? (
            <a
              className="shell-button room-button is-primary"
              href={email ? `mailto:${email}?subject=${subject}` : folder}
              {...(folder && { target: '_blank', rel: 'noopener noreferrer' })}
            >
              <ControlIcon name={email ? 'mail' : 'folder'} />
              {email ? 'Write the email' : 'Open the folder'}
            </a>
          ) : (
            <button
              type="button"
              className={`shell-button room-button${done ? '' : ' is-primary'}`}
              data-dialog-autofocus
              disabled={!file}
              onClick={sharing ? () => void share() : download}
            >
              <ControlIcon name={sharing ? 'upload' : 'download'} />
              {sharing ? 'Share file' : 'Download'}
            </button>
          )}
          <p className="room-links">
            {(sharing || then) && (
              <button type="button" disabled={!file} onClick={download}>
                <ControlIcon name="download" />
                {then ? 'Download it again' : 'Download it instead'}
              </button>
            )}
            {email && (
              <button type="button" onClick={() => copyAddress(email)}>
                <ControlIcon name={copied ? 'check' : 'copy'} />
                {copied ? 'Address copied' : 'Copy the address'}
              </button>
            )}
            {folder && !then && (
              <a href={folder} target="_blank" rel="noopener noreferrer">
                <ControlIcon name="folder" />
                Open the folder
              </a>
            )}
            {way === 'file' && file?.copy && (
              <button type="button" onClick={copyResult}>
                <ControlIcon name="copy" />
                Copy it as text
              </button>
            )}
          </p>
        </div>
      )}
      {(problem || failed) && (
        <p className="room-problem" role="alert">
          {problem || 'The file could not be made. Reload the page and try again.'}
        </p>
      )}
      {way && ways.length > 1 && (
        <p className="room-links">
          <button
            type="button"
            onClick={() => {
              setWay(null);
              setDone(null);
              setProblem('');
            }}
          >
            <ControlIcon name="undo" />
            Send it another way
          </button>
        </p>
      )}
    </NativeDialog>
  );
}
