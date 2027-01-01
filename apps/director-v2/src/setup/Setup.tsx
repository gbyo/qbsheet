import { useState } from 'react';
import type { SetupView } from '@qbsheet/hub-types';
import { useView } from '../hub';
import { Icon } from '../ui/Icon';
import { useInSight } from '../ui/useInSight';
import { count } from '../ui/words';
import { Checklist } from '../desk/Checklist';
import { CheckIn } from '../desk/CheckIn';
import { Equipment } from '../desk/Equipment';
import { Staff } from '../desk/Staff';
import { deskPages, type DeskPage } from '../desk/pages';
import { fieldsOf, playingIn } from './fields';
import { Format } from './Format';
import { Rooms } from './Rooms';
import { Schedule } from './Schedule';
import { Teams } from './Teams';

export type Step = 'teams' | 'format' | 'schedule' | 'rooms' | DeskPage;

export interface SetupProps {
  /** Where to begin, when another screen sent the director here for something in particular. */
  at: { step: Step; room?: number } | null;
  onRun: () => void;
}

/**
 * Four small questions, in the order they need answering. Every one can be changed later. Under them is
 * what else a director keeps track of, which can be left alone.
 */
export function Setup(props: SetupProps) {
  const { view } = useView('setup');
  return view && <Steps view={view} {...props} />;
}

function firstUnanswered(view: SetupView): Step {
  if (view.teams.length < 2) return 'teams';
  return fieldsOf(view).every((f) => f.chosen) ? 'rooms' : 'format';
}

function Steps({ view, at, onRun }: SetupProps & { view: SetupView }) {
  const [step, setStep] = useState<Step>(() => at?.step ?? firstUnanswered(view));
  const strip = useInSight<HTMLElement>(step);
  const { view: rooms } = useView('rooms');
  const { view: desk } = useView('desk');
  const playing = view.teams.filter((t) => !t.dropped).length;
  const fields = fieldsOf(view);
  const enough = fields.every((f) => playingIn(f) >= 2);
  const chosen = fields.filter((f) => f.chosen).length;
  const planned = chosen === fields.length && view.schedule.length > 0;
  // Rooms on paper or another app have nothing to connect.
  const devices = rooms?.rooms.filter((r) => r.way === 'qbsheet' && !r.closed) ?? [];
  const connected = devices.filter((r) => r.devices.some((d) => d.connected && !d.waiting)).length;
  const steps: { id: Step; label: string; answer: string; done: boolean; ready: boolean }[] = [
    {
      id: 'teams',
      label: 'Teams',
      answer: playing ? count(playing, 'team') : 'Who is playing?',
      done: enough,
      ready: true,
    },
    {
      id: 'format',
      label: 'Format',
      answer:
        fields.length === 1
          ? (view.chosen_title ?? 'How will they play?')
          : chosen === fields.length
            ? count(chosen, 'division')
            : `${chosen} of ${count(fields.length, 'division')}`,
      done: chosen === fields.length,
      ready: enough,
    },
    {
      id: 'schedule',
      label: 'Schedule',
      answer: planned ? count(view.schedule.length, 'round') : 'Made for you',
      done: planned,
      ready: planned,
    },
    {
      id: 'rooms',
      label: 'Rooms',
      answer: !planned
        ? 'How they keep score'
        : devices.length || !rooms
          ? `${connected} of ${devices.length} connected`
          : count(rooms.rooms.filter((r) => !r.closed).length, 'room'),
      done: planned && rooms !== null && connected === devices.length,
      ready: planned,
    },
  ];
  return (
    <div className="setup">
      <nav className="steps" ref={strip} aria-label="Setup steps">
        <ol>
          {steps.map((s, i) => (
            <li key={s.id}>
              <button
                type="button"
                aria-current={s.id === step ? 'step' : undefined}
                disabled={!s.ready}
                onClick={() => setStep(s.id)}
              >
                <span className={s.done ? 'step-mark done' : 'step-mark'}>
                  {s.done ? <Icon name="check" /> : i + 1}
                </span>
                <span>
                  {s.label}
                  <small>{s.answer}</small>
                </span>
              </button>
            </li>
          ))}
        </ol>
        {desk && (
          <>
            <h2 className="steps-more">For the day</h2>
            <ul>
              {deskPages(desk).map((p) => (
                <li key={p.id}>
                  <button
                    type="button"
                    aria-current={p.id === step ? 'step' : undefined}
                    onClick={() => setStep(p.id)}
                  >
                    <Icon name={p.icon} />
                    <span>
                      {p.label}
                      <small>{p.answer}</small>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </>
        )}
      </nav>
      <main className="step">
        {step === 'teams' && <Teams view={view} onNext={() => setStep('format')} />}
        {step === 'format' && <Format view={view} onNext={() => setStep('schedule')} />}
        {step === 'schedule' && <Schedule view={view} onNext={() => setStep('rooms')} />}
        {step === 'rooms' && rooms && (
          <Rooms view={rooms} setup={view} first={at?.room ?? null} onNext={onRun} />
        )}
        {desk && step === 'staff' && <Staff view={desk} />}
        {desk && step === 'equipment' && <Equipment view={desk} />}
        {desk && step === 'check-in' && <CheckIn view={desk} />}
        {desk && step === 'checklist' && <Checklist view={desk} />}
      </main>
    </div>
  );
}
