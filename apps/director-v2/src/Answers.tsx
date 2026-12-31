/**
 * Sends requests and deals with the hub saying no, the same way everywhere: a refusal that can be
 * overridden asks first, and any other says why at the bottom of the window.
 */
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from 'react';
import type { Command } from '@qbsheet/hub-types';
import { ConfirmDialog } from '@qbsheet/ui';
import { hub, Refused, seen } from './hub';
import { Icon } from './ui/Icon';

interface Doing {
  /**
   * Resolves true once it is done, or false if it was refused or called off. `since` is how much of the
   * tournament had been seen when whatever this sends was begun, if that was not just now.
   */
  go: (command: Command, since?: RefObject<number | null>) => Promise<boolean>;
  run: (ask: () => Promise<unknown>) => Promise<boolean>;
}
const Context = createContext<Doing | null>(null);

/**
 * `form` is for something that is filled in and then sent. It asks before going over what has changed since it
 * was opened, even if the screen behind it has kept up.
 */
export function useGo(form = false): Doing {
  const doing = useContext(Context);
  if (!doing) throw new Error('useGo needs <Answers> around it.');
  const opened = useRef(seen());
  const { go, run } = doing;
  return useMemo(() => (form ? { go: (command) => go(command, opened), run } : { go, run }), [form, go, run]);
}

export function Answers({ children }: { children: ReactNode }) {
  const [problem, setProblem] = useState<string | null>(null);
  const [asking, setAsking] = useState<{ message: string; answer: (yes: boolean) => void } | null>(null);

  const run = useCallback(async (ask: () => Promise<unknown>) => {
    try {
      await ask();
      setProblem(null);
      return true;
    } catch (e) {
      setProblem(e instanceof Error ? e.message : String(e));
      return false;
    }
  }, []);

  const go = useCallback(
    async (command: Command, since?: RefObject<number | null>) => {
      let [sending, upTo] = [command, since?.current ?? seen()];
      for (;;) {
        try {
          await hub.do(sending, upTo);
          setProblem(null);
          return true;
        } catch (e) {
          const no = e instanceof Refused ? e.refusal : null;
          if (!no || (no.newer === null && !no.can_force)) return run(() => Promise.reject(e));
          const yes = await new Promise<boolean>((answer) => setAsking({ message: no.message, answer }));
          setAsking(null);
          if (!yes) return false;
          if (no.newer === null) sending = { ...sending, force: true } as Command;
          else {
            upTo = no.newer;
            if (since) since.current = upTo;
          }
        }
      }
    },
    [run],
  );

  useEffect(() => {
    if (!problem) return;
    const timer = setTimeout(() => setProblem(null), 9000);
    return () => clearTimeout(timer);
  }, [problem]);

  const doing = useMemo(() => ({ go, run }), [go, run]);
  return (
    <Context.Provider value={doing}>
      {children}
      <div className="problem-place" role="status">
        {problem && (
          <div className="problem">
            <Icon name="alert" />
            <span>{problem}</span>
            <button
              type="button"
              className="plain-icon"
              aria-label="Dismiss"
              onClick={() => setProblem(null)}
            >
              <Icon name="close" />
            </button>
          </div>
        )}
      </div>
      <ConfirmDialog
        isOpen={asking !== null}
        title="Change this anyway?"
        confirmLabel="Change it"
        onConfirm={() => asking?.answer(true)}
        onCancel={() => asking?.answer(false)}
      >
        {asking?.message}
      </ConfirmDialog>
    </Context.Provider>
  );
}
