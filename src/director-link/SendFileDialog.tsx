/** Getting a game to the director as a file, when the connection will not carry it. */
import { useMemo, useState } from 'react';
import type { RoomLink } from '@qbsheet/link-client';
import NativeDialog from '../app/NativeDialog';
import { isActive, type IFileSent, type IStoredGameRecord } from '../game/GameStore';
import { downloadFile } from '../integrations/file/QbjDownload';
import deriveGame from '../scoring/deriveGame';
import { directorGameOf } from './directorGame';
import FormWay, { copyText } from './FormWay';
import { shareable } from './gameFile';
import { useGameFile } from './useGameFile';
import type { WayBack } from './ways';
import './director-room.css';

export default function SendFileDialog(props: {
  link: RoomLink;
  record: IStoredGameRecord;
  /** The way the scorekeeper picked. Without one, every way the director gave is here. */
  way?: WayBack;
  onSent: (how: IFileSent['how'], to?: WayBack) => void;
  onClose: () => void;
}) {
  const { link, record, way, onSent, onClose } = props;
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
  const wanted = (w: WayBack) => !way || way === w;
  const form = wanted('form') ? send?.form : null;
  const email = wanted('email') ? send?.email?.to : null;
  const folder = wanted('folder') ? send?.folder?.to : null;
  const has = link.delivered(directorGameOf(record.package)?.game ?? 0);

  const sent = (how: IFileSent['how']) => {
    setDone(how);
    setProblem('');
    onSent(how, way);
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
  const subject = encodeURIComponent(`${round.name}, ${room?.name ?? ''}: ${left.name} and ${right.name}`);

  return (
    <NativeDialog title="Send file" onClose={onClose} className="send-file">
      <div className="send-file-game">
        <p>
          {round.name}
          {unfinished && `, not finished. Saved after tossup ${game.tossupsRead}.`}
        </p>
        <p>
          <span>{left.name}</span> <b>{points.left}</b>
        </p>
        <p>
          <span>{right.name}</span> <b>{points.right}</b>
        </p>
      </div>
      {has && !unfinished && <p>Director already has this result.</p>}
      {form && (
        <ul className="send-file-form">
          <FormWay form={form} file={file} done={false} onSent={(how) => onSent(how, 'form')} />
        </ul>
      )}
      {(email || folder) && (
        <div className="send-file-to">
          <h3>Send the file to the director</h3>
          {email && (
            <p>
              <a href={`mailto:${email}?subject=${subject}`}>{email}</a>
              <button
                type="button"
                className="shell-button"
                onClick={() =>
                  void navigator.clipboard?.writeText(email).then(
                    () => setCopied(true),
                    () => setProblem('Copying did not work. Press and hold the address to copy it.'),
                  )
                }
              >
                {copied ? 'Copied' : 'Copy address'}
              </button>
            </p>
          )}
          {folder && (
            <p>
              <span>The director’s shared folder</span>
              <a className="shell-button" href={folder} target="_blank" rel="noopener noreferrer">
                Open folder
              </a>
            </p>
          )}
        </div>
      )}
      <div className="send-file-actions">
        {sharing && (
          <button type="button" className="shell-button is-primary" data-dialog-autofocus onClick={share}>
            Share file
          </button>
        )}
        <button
          type="button"
          className={`shell-button${sharing ? '' : ' is-primary'}`}
          disabled={!file}
          onClick={download}
        >
          Download
        </button>
        {!way && file?.copy && (
          <button
            type="button"
            className="shell-button"
            onClick={() =>
              void copyText(file.copy ?? '').then((ok) =>
                ok ? sent('copied') : setProblem('This browser would not copy the result.'),
              )
            }
          >
            Copy as text
          </button>
        )}
      </div>
      <p className="shell-hint" role="status">
        {done === 'shared' && 'Shared. The game stays on this device.'}
        {done === 'downloaded' && `Downloaded as ${file?.name}. Now send that file to the director.`}
        {done === 'copied' && 'Copied. Paste it into a message or document for the director.'}
        {!done && !form && !email && !folder && 'Ask the director where to send it.'}
      </p>
      {(problem || failed) && (
        <p className="shell-warning" role="alert">
          {problem || 'The file could not be made. Reload the page and try again.'}
        </p>
      )}
    </NativeDialog>
  );
}
