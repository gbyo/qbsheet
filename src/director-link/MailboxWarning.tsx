/** Says when the internet mailbox does not answer, because codes and rooms on other networks need it. */
import { useEffect, useState } from 'react';

export const STATUS_PAGE = 'https://status.qbsheet.com/';
const EVERY_MS = 30_000;

export default function MailboxWarning() {
  const [down, setDown] = useState(false);
  useEffect(() => {
    let over = false;
    const ask = async () => {
      // With no network at all, the mailbox is not what is wrong.
      let answers = !navigator.onLine;
      if (!answers) {
        const { mailboxAnswers } = await import('@qbsheet/link-client');
        answers = await mailboxAnswers();
      }
      if (!over) setDown(!answers && navigator.onLine);
    };
    const now = () => void ask().catch(() => {});
    now();
    const timer = setInterval(now, EVERY_MS);
    // Losing the network takes the warning away at once, and getting it back asks again.
    const lost = () => setDown(false);
    window.addEventListener('offline', lost);
    window.addEventListener('online', now);
    return () => {
      over = true;
      clearInterval(timer);
      window.removeEventListener('offline', lost);
      window.removeEventListener('online', now);
    };
  }, []);
  if (!down) return null;
  return (
    <p className="room-problem mailbox-warning" role="alert">
      This device cannot reach the QBSheet mailbox.{' '}
      <a href={STATUS_PAGE} target="_blank" rel="noopener noreferrer">
        Check its status<span className="visually-hidden"> (opens in a new tab)</span>
      </a>
    </p>
  );
}
