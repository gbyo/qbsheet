/** Putting a result into the director's form: copy it or save its file, then open the form. */
import { useState } from 'react';
import type { SendForm } from '@qbsheet/hub-types';
import { isWebLink } from '@qbsheet/link-client';
import type { IFileSent } from '../game/GameStore';
import { downloadFile } from '../integrations/file/QbjDownload';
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
  const finish = (how: 'copied' | 'downloaded') => {
    setDid(how);
    setProblem('');
    onSent(how);
    // Some browsers refuse this after the copy. The link that appears here does the same.
    const page = isWebLink(form.to) ? window.open(form.to, '_blank') : null;
    if (page) page.opener = null;
  };
  const paste = async () => {
    if (!file?.copy) return;
    if (await copyText(file.copy)) finish('copied');
    else setProblem('This browser would not copy the result. Upload the file instead.');
  };
  const upload = () => {
    if (file && downloadFile(file.text, file.name)) finish('downloaded');
    else setProblem('This browser would not save the file.');
  };
  const pasting = form.paste && file?.copy !== null;
  // The result cannot be pasted, and this form takes nothing else.
  if (!pasting && !form.upload) {
    return (
      <Task
        icon="form"
        title="This result does not fit in the form"
        about="It is too long to paste. Download the file and give it to the director."
        action="Download file"
        actionIcon="download"
        primary={primary}
        disabled={!file}
        problem={problem}
        onPress={() => {
          if (file && downloadFile(file.text, file.name)) setProblem('');
          else setProblem('This browser would not save the file.');
        }}
      />
    );
  }
  const how = did ?? done;
  if (how) {
    const copied = how === 'copied';
    return (
      <Task
        icon="form"
        title={copied ? 'Now paste it into the Google Form' : 'Now add the file to the Google Form'}
        about={`The result is ${copied ? 'copied' : 'downloaded'}. ${copied ? 'Paste it in' : 'Add it'}, then submit the form.`}
        problem={problem}
        links={
          <>
            {isWebLink(form.to) && (
              <a href={form.to} target="_blank" rel="noopener noreferrer">
                <ControlIcon name="next" />
                Open the form
              </a>
            )}
            <button type="button" disabled={!file} onClick={() => void (pasting ? paste() : upload())}>
              <ControlIcon name={pasting ? 'copy' : 'download'} />
              {pasting ? 'Copy it again' : 'Download it again'}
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
        pasting
          ? 'This copies the result and opens the form. Paste it in, then submit the form.'
          : 'This downloads the file and opens the form. Add the file, then submit the form.'
      }
      actionIcon={pasting ? 'copy' : 'download'}
      action={pasting ? 'Copy and open form' : 'Download and open form'}
      primary={primary}
      disabled={!file}
      problem={problem}
      onPress={() => void (pasting ? paste() : upload())}
      links={
        pasting &&
        (form.upload || problem) && (
          <button type="button" disabled={!file} onClick={upload}>
            <ControlIcon name="upload" />
            Upload a file instead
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
