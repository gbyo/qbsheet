/** Choosing how rooms connect and how results come back, with what each choice gives up side by side. */
import { useState, type ReactNode } from 'react';
import { Label, Radio, RadioGroup, Text } from 'react-aria-components';
import type { Connect, RoomsView } from '@qbsheet/hub-types';
import { useGo } from '../Answers';
import { hub } from '../hub';
import { Icon } from '../ui/Icon';

interface Mode {
  how: Connect;
  name: string;
  about: string;
  /** The same questions in the same order for every choice, and whether the answer is a good one. */
  facts: [good: boolean, words: string][];
  drawing: ReactNode;
}

const TABLET = <path d="M4 10h16v24H4ZM10 30h4" />;
const LAPTOP = <path d="M92 12h24v17H92ZM88 34h32" />;
const MODES: Mode[] = [
  {
    how: 'automatic',
    name: 'Automatic',
    about: 'Each room scans a code once.',
    facts: [
      [true, 'You see scores live'],
      [true, 'Results arrive by themselves'],
      [true, 'Schedule changes reach rooms by themselves'],
      [true, 'Works on any Wi-Fi or mobile data'],
      [false, 'Needs internet. If it goes out, scores send later'],
    ],
    drawing: (
      <>
        <path d="M46 28a7 7 0 0 1 0-14 11 11 0 0 1 21-1 7.5 7.5 0 0 1-1 15Z" />
        <path d="M25 22h9M74 22h9" strokeDasharray="3 3" />
      </>
    ),
  },
  {
    how: 'wifi',
    name: 'This Wi-Fi only',
    about: 'Each room scans a code once.',
    facts: [
      [true, 'You see scores live'],
      [true, 'Results arrive by themselves'],
      [true, 'Schedule changes reach rooms by themselves'],
      [false, 'Every device has to be on this computer’s Wi-Fi, and some schools block it'],
      [true, 'Works without internet'],
    ],
    drawing: (
      <>
        <path d="M43 19a18 18 0 0 1 26 0M48 24.5a11 11 0 0 1 16 0M53 30a4.5 4.5 0 0 1 6 0" />
        <path d="M25 22h9M76 22h7" strokeDasharray="3 3" />
      </>
    ),
  },
  {
    how: 'links',
    name: 'Room links',
    about: 'You send each room a link with its games in it.',
    facts: [
      [false, 'You do not see scores live'],
      [false, 'Scorekeepers send you every result'],
      [false, 'You send a new link when the schedule changes'],
      [true, 'Works on any Wi-Fi or mobile data'],
      [true, 'Works without internet once the link is open'],
    ],
    drawing: (
      <>
        <path d="M83 16H30M35 11l-5 5 5 5" />
        <path d="M27 28h53M75 23l5 5-5 5" strokeDasharray="3 3" />
      </>
    ),
  },
];

export const CONNECTED: Record<Connect, string> = {
  automatic: 'They connect automatically.',
  wifi: 'They connect over this Wi-Fi only.',
  links: 'You send each room a link.',
};

export function ConnectModes({ view }: { view: RoomsView }) {
  const { run } = useGo();
  // A Director started without internet connections has only the other two.
  const modes = MODES.filter((m) => m.how !== 'automatic' || view.mailbox !== null);
  return (
    <RadioGroup
      className="ways compare"
      value={view.connect}
      onChange={(how) => void run(() => hub.connect(how as Connect))}
    >
      <Label>How will rooms connect?</Label>
      <Text slot="description">You can change this at any time, also during a round.</Text>
      <div>
        {modes.map(({ how, name, about, facts, drawing }) => (
          <Radio key={how} value={how} className="way">
            <svg className="way-drawing" viewBox="0 0 124 44" aria-hidden="true">
              {TABLET}
              {drawing}
              {LAPTOP}
            </svg>
            <span className="way-name">
              {name}
              {how === 'automatic' && <em>Recommended</em>}
            </span>
            <span className="way-about">{about}</span>
            {facts.map(([good, words]) => (
              <span key={words} className="way-fact" data-good={good || undefined}>
                <Icon name={good ? 'check' : 'close'} />
                <span>{words}</span>
              </span>
            ))}
          </Radio>
        ))}
      </div>
    </RadioGroup>
  );
}

/** With or without the form. Everything else about it is behind `onForm`. */
export function ResultModes({ view, onForm }: { view: RoomsView; onForm: () => void }) {
  const { run } = useGo();
  const links = view.connect === 'links';
  const { form } = view.send;
  // The form is chosen until the director chooses otherwise.
  const [plain, setPlain] = useState(false);
  const pick = (value: string) => {
    setPlain(value === 'plain');
    if (value === 'form') onForm();
    else void run(() => hub.sendTo({ ...view.send, form: null }));
  };
  return (
    <RadioGroup className="ways" value={form || !plain ? 'form' : 'plain'} onChange={pick}>
      <Label>How will results reach you?</Label>
      <Text slot="description">Director counts each result once, however many ways it arrives.</Text>
      {/* Pressing a choice that is already chosen is not a change, and it still has to open the form. The radio
          stops its click there, so it is caught on the way in. The radio inside takes the keyboard. */}
      {/* eslint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-static-element-interactions */}
      <div onClickCapture={(e) => !form && !plain && (e.target as Element).closest('.form-way') && onForm()}>
        <Radio value="form" className="way form-way">
          <Icon name="paper" />
          <span className="way-name">
            {links ? 'A Google Form' : 'Automatically and by Google Form'}
            <em>Recommended</em>
          </span>
          <span className="way-about">
            {links
              ? 'After each game the form opens already filled in, and the scorekeeper presses Submit.'
              : 'After each game the form also opens already filled in, and the scorekeeper presses Submit. If a room can’t connect, you still get its result.'}
          </span>
        </Radio>
        <Radio value="plain" className="way">
          <Icon name={links ? 'mail' : 'import'} />
          <span className="way-name">{links ? 'Any other way' : 'Automatically'}</span>
          <span className="way-about">
            {links
              ? 'Scorekeepers email or text you each result, or you scan it from their screen.'
              : 'Scorekeepers do nothing extra. If a room can’t connect, its results wait on the device.'}
          </span>
        </Radio>
      </div>
    </RadioGroup>
  );
}
