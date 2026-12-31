/** The link to the director's Google Form, looked at as soon as it is pasted. */
import { useEffect, useState } from 'react';
import type { FormCheck } from '@qbsheet/hub-types';
import { hub } from '../hub';
import { Icon } from '../ui/Icon';
import { FORM_TEMPLATE } from './formTemplate';

export interface CheckedForm {
  /** What was found at `link`, or null before that is known. */
  found: FormCheck | null;
  /** The same for a link that is about to be saved. */
  look: () => Promise<FormCheck>;
}

export function useFormCheck(pasted: string, on: boolean): CheckedForm {
  const link = pasted.trim();
  const [last, setLast] = useState<{ link: string; found: FormCheck } | null>(null);
  const found = last?.link === link ? last.found : null;
  const look = async () => {
    if (found) return found;
    const now = await hub.checkForm(link).catch((): FormCheck => ({ to: link }));
    setLast({ link, found: now });
    return now;
  };
  useEffect(() => {
    if (!on || !/^https:\/\/(docs\.google\.com\/forms|forms\.gle)\/./.test(link)) return;
    let over = false;
    // Not after every letter, for a link that is typed.
    const timer = setTimeout(() => {
      hub.checkForm(link).then(
        (now) => !over && setLast({ link, found: now }),
        () => {},
      );
    }, 300);
    return () => {
      over = true;
      clearTimeout(timer);
    };
  }, [link, on]);
  return { found, look };
}

export function FormLink(props: { to: string; found: FormCheck | null; onChange: (to: string) => void }) {
  const { to, found, onChange } = props;
  return (
    <>
      <label>
        Link to the form
        <input
          className="input"
          type="url"
          placeholder="https://docs.google.com/forms/…"
          value={to}
          onChange={(e) => onChange(e.target.value)}
        />
      </label>
      <p className="form-found" role="status" data-trouble={found?.trouble ? '' : undefined}>
        {found?.trouble && (
          <>
            <Icon name="alert" />
            <span>{found.trouble}</span>
          </>
        )}
        {found?.fill && (
          <>
            <Icon name="check" />
            <span>This form opens with the result already in it. Scorekeepers press Submit.</span>
          </>
        )}
      </p>
      <details>
        <summary>How to make the form</summary>
        <ol className="how">
          {FORM_TEMPLATE ? (
            <li>
              <a className="link" href={FORM_TEMPLATE} target="_blank" rel="noreferrer">
                Copy QBSheet’s form
              </a>{' '}
              into your own Google account.
            </li>
          ) : (
            <li>
              In Google Forms, make a form with two short answer questions, Room and Round, and a paragraph
              question, Result.
            </li>
          )}
          <li>Publish it, and let anyone with the link respond.</li>
          <li>Paste its link above. The one in the address bar works too.</li>
          <li>
            To import, open Responses in Google Forms and download them as a CSV. Drop that on Director’s
            window.
          </li>
        </ol>
      </details>
    </>
  );
}
