/**
 * Sends requests and deals with the hub saying no, the same way everywhere: a refusal that can be
 * overridden asks first, and any other says why at the bottom of the window.
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import type { Command } from '@qbsheet/hub-types';
import { ConfirmDialog } from '@qbsheet/ui';
import { hub, Refused } from './hub';
import { Icon } from './ui/Icon';

interface Doing {
  /** Resolves true once it is done, or false if it was refused or called off. */
  go: (command: Command) => Promise<boolean>;
  run: (ask: () => Promise<unknown>) => Promise<boolean>;
}
const Context = createContext<Doing | null>(null);

export function useGo(): Doing {
  const doing = useContext(Context);
  if (!doing) throw new Error('useGo needs <Answers> around it.');
  return doing;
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
    async (command: Command) => {
      try {
        await hub.do(command);
        setProblem(null);
        return true;
      } catch (e) {
        if (!(e instanceof Refused) || !e.refusal.can_force) return run(() => Promise.reject(e));
        const yes = await new Promise<boolean>((answer) => setAsking({ message: e.message, answer }));
        setAsking(null);
        return yes && run(() => hub.do({ ...command, force: true } as Command));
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
