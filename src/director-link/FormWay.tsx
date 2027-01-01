/** Putting a result into the director's form: open it already filled in, or copy the result and paste it. */
import { useState } from 'react';
import type { SendForm } from '@qbsheet/hub-types';
import { isWebLink } from '@qbsheet/link-client';
import type { IFileSent } from '../game/GameStore';
import { downloadFile } from '../integrations/file/QbjDownload';
import { filledForm } from './formLink';
import type { GameFile } from './gameFile';
import ControlIcon from '../scorer/ControlIcon';
import Task from './Task';

export default function FormWay(props: {
  form: SendForm;
  file: GameFile | null;
  /** How the result left this device. Only a person knows whether the form was submitted. */
  done?: IFileSent['how'];
  /** The next thing to do here. */
  primary?: boolean;
  onSent: (how: IFileSent['how']) => void;
}) {
  const { form, file, done, primary, onSent } = props;
  const [did, setDid] = useState<IFileSent['how'] | undefined>();
  const [problem, setProblem] = useState('');
  const filled = file && filledForm(form, file);

  const finish = (how: 'filled' | 'copied', to?: string) => {
    setDid(how);
    setProblem('');
    onSent(how);
    if (!to) return;
    // Some browsers refuse this after the copy. The link that appears here does the same.
    try {
      const page = isWebLink(to) ? window.open(to, '_blank') : null;
      if (page) page.opener = null;
    } catch {
      // The browser refuses an address it cannot read. The result is copied all the same.
    }
  };
  const copy = async (to?: string) => {
    if (file?.copy && (await copyText(file.copy))) finish('copied', to);
    else setProblem('This browser would not copy the result. Download the file and give it to the director.');
  };
  const download = () => {
    if (file && downloadFile(file.text, file.name)) setProblem('');
    else setProblem('This browser would not save the file.');
  };

  if (file && file.copy === null) {
    return (
      <Task
        icon="form"
        title="This result does not fit in the form"
        about="It is too long to paste. Download the file and give it to the director."
        action="Download file"
        actionIcon="download"
        primary={primary}
        problem={problem}
        onPress={download}
      />
    );
  }
  const how = did ?? done;
  if (how) {
    const ready = how === 'filled' && filled;
    return (
      <Task
        icon="form"
        title={ready ? 'Now submit the Google Form' : 'Now paste it into the Google Form'}
        about={
          ready
            ? 'The result is already in the form. Press Submit there.'
            : 'The result is copied. Paste it in, then submit the form.'
        }
        problem={problem}
        links={
          <>
            {isWebLink(form.to) && (
              <a href={ready || form.to} target="_blank" rel="noopener noreferrer">
                <ControlIcon name="next" />
                Open the form
              </a>
            )}
            <button type="button" disabled={!file} onClick={() => void copy()}>
              <ControlIcon name="copy" />
              {ready ? 'It opened empty? Copy the result' : 'Copy it again'}
            </button>
          </>
        }
      />
    );
  }
  return (
    <Task
      icon="form"
      title="Put the result in the Google Form"
      about={
        filled || (!file && form.fill)
          ? 'The form opens with the result already in it. Press Submit there.'
          : 'This copies the result and opens the form. Paste it in, then submit the form.'
      }
      actionIcon={filled || (!file && form.fill) ? 'form' : 'copy'}
      action={filled || (!file && form.fill) ? 'Open the form' : 'Copy and open form'}
      primary={primary}
      disabled={!file}
      problem={problem}
      onPress={() => (filled ? finish('filled', filled) : void copy(form.to))}
      links={
        problem && (
          <button type="button" disabled={!file} onClick={download}>
            <ControlIcon name="download" />
            Download file
          </button>
        )
      }
    />
  );
}

export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    // Scorer opened straight from Director is not on https, where that does not exist.
    const box = document.createElement('textarea');
    box.value = text;
    box.style.cssText = 'position:fixed;top:0;opacity:0;font-size:16px';
    const place = document.activeElement?.closest('dialog') ?? document.body;
    place.append(box);
    box.select();
    box.setSelectionRange(0, text.length);
    const copied = document.execCommand?.('copy') ?? false;
    box.remove();
    return copied;
  }
}
