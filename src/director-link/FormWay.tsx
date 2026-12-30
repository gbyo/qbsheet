/** Putting a result into the director's form: copy it or save its file, then open the form. */
import { useState } from 'react';
import type { SendForm } from '@qbsheet/hub-types';
import type { IFileSent } from '../game/GameStore';
import { downloadFile } from '../integrations/file/QbjDownload';
import type { GameFile } from './gameFile';
import WayRow from './WayRow';

export default function FormWay(props: {
  form: SendForm;
  file: GameFile | null;
  done: boolean;
  /** The next thing to do here. */
  primary?: boolean;
  onSent: (how: IFileSent['how']) => void;
}) {
  const { form, file, done, primary, onSent } = props;
  const [did, setDid] = useState<'copied' | 'downloaded' | null>(null);
  const [problem, setProblem] = useState('');
  const finish = (how: 'copied' | 'downloaded') => {
    setDid(how);
    setProblem('');
    onSent(how);
    // Some browsers refuse this after the copy. The link that appears in the row does the same.
    const page = window.open(form.to, '_blank');
    if (page) page.opener = null;
  };
  const paste = async () => {
    if (!file?.copy) return;
    if (await copyText(file.copy)) finish('copied');
    else setProblem('This browser would not copy the result. Send the file instead.');
  };
  const upload = () => {
    if (file && downloadFile(file.text, file.name)) finish('downloaded');
    else setProblem('This browser would not save the file.');
  };
  const pasting = form.paste && file?.copy !== null;
  // The result cannot be pasted, and this form takes nothing else.
  if (!pasting && !form.upload) {
    return (
      <WayRow
        name="Google Form"
        done={done}
        about="This result is too long to paste into the form. Download the file and give it to the director."
        action="Download file"
        disabled={!file}
        problem={problem}
        onPress={() => {
          if (file && downloadFile(file.text, file.name)) setProblem('');
          else setProblem('This browser would not save the file.');
        }}
      />
    );
  }
  const words = {
    copied: 'Result copied. Paste it into the form, then submit the form.',
    downloaded: 'File downloaded. Add it to the form, then submit the form.',
  };
  const how = pasting
    ? 'Copies the result and opens the form. Paste it in, then submit the form.'
    : 'Downloads the file and opens the form. Add the file, then submit the form.';
  return (
    <WayRow
      name="Google Form"
      done={done}
      about={did ? words[did] : how}
      action={pasting ? 'Copy and open form' : 'Download and open form'}
      primary={primary && !done}
      disabled={!file}
      problem={problem}
      onPress={() => void (pasting ? paste() : upload())}
    >
      {did && (
        <a href={form.to} target="_blank" rel="noopener noreferrer">
          Open the form
        </a>
      )}
      {pasting && form.upload && (
        <button type="button" disabled={!file} onClick={upload}>
          Upload the file instead
        </button>
      )}
    </WayRow>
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
