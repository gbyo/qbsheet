/** A link that opens the director's Google Form with the result already in it. */
import type { SendForm } from '@qbsheet/hub-types';
import type { GameFile } from './gameFile';

/** Google turned away an address of 8,300 letters and took one of 8,000, on 2026-12-30. */
const MOST_LETTERS = 7500;

/** Null when the form's questions are not known, its address cannot be read, or the result is too long for a
 * link. It is pasted then. */
export function filledForm(form: SendForm, file: GameFile): string | null {
  if (!form.fill || !file.copy) return null;
  let link: URL;
  try {
    link = new URL(form.to);
  } catch {
    // Anyone can write a room link, and this runs while the screen is being drawn.
    return null;
  }
  link.search = '';
  link.searchParams.set('usp', 'pp_url');
  const put = (question: string | undefined, answer: string) => {
    if (question) link.searchParams.set(`entry.${question}`, answer);
  };
  put(form.fill.room, file.room);
  put(form.fill.round, String(file.round));
  put(form.fill.result, file.copy);
  return link.href.length <= MOST_LETTERS ? link.href : null;
}
