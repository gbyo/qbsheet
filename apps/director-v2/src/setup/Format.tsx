import { useState } from 'react';
import { Radio, RadioGroup } from 'react-aria-components';
import type { Offer, SetupView, Shape } from '@qbsheet/hub-types';
import { Button } from '@qbsheet/ui';
import { useGo } from '../Answers';
import { Counter } from '../ui/Counter';
import { PageHead } from '../ui/PageHead';
import { count } from '../ui/words';
import { Scoring } from './Scoring';

const key = (s: Shape) => JSON.stringify(s);

export function Format({ view, onNext }: { view: SetupView; onNext: () => void }) {
  const { go } = useGo();
  const [all, setAll] = useState(false);
  const chosen = view.chosen && key(view.chosen);
  const shown = view.offers.filter((o) => all || o.best || key(o.shape) === chosen);
  const hidden = view.offers.length - shown.length;
  const fits = shown.filter((o) => o.fits);
  const others = shown.filter((o) => !o.fits);
  const choose = (o: Offer) => go({ do: 'choose-plan', shape: o.shape, force: false });
  const rooms = (
    <Counter
      label="Rooms you can use"
      value={view.rooms.length}
      max={64}
      onChange={(n) => void go({ do: 'set-room-count', count: n })}
    />
  );
  if (view.locked) {
    return (
      <>
        <PageHead title="Format">
          Games have been played, so the format can no longer change. You can still add rooms, and change the
          scoring for games that have not started.
        </PageHead>
        <div className="settings">
          {rooms}
          <Scoring rules={view.rules} />
        </div>
      </>
    );
  }
  return (
    <>
      <PageHead
        title="Format"
        actions={
          view.chosen ? (
            <Button variant="primary" onPress={onNext}>
              Next: Schedule
            </Button>
          ) : (
            fits[0] && (
              <Button variant="primary" onPress={() => void choose(fits[0]).then((ok) => ok && onNext())}>
                Use the suggested format
              </Button>
            )
          )
        }
      >
        Say how much space and time you have, then choose how the teams will play.
      </PageHead>
      <div className="settings">
        {rooms}
        <Counter
          label="Rounds you have time for"
          value={view.rounds}
          max={30}
          onChange={(n) => void go({ do: 'set-rounds', count: n })}
        />
        <Scoring rules={view.rules} />
      </div>
      {view.chosen?.kind === 'file' && (
        <p>You are using the schedule from your file. Choosing a format below replaces it.</p>
      )}
      <RadioGroup
        className="plans"
        aria-label="Format"
        value={chosen}
        onChange={(k) => {
          const offer = view.offers.find((o) => key(o.shape) === k);
          if (offer) void choose(offer);
        }}
      >
        {fits.length > 0 ? (
          <h2>Formats that fit</h2>
        ) : (
          <p className="none-fit">
            Nothing fits yet. Add rooms or rounds above to see formats you can choose.
          </p>
        )}
        {fits.map((o, i) => (
          <Plan key={key(o.shape)} offer={o} suggested={i === 0 && o.best} />
        ))}
        {others.length > 0 && <h2>With more rooms or rounds</h2>}
        {others.map((o) => (
          <Plan key={key(o.shape)} offer={o} />
        ))}
      </RadioGroup>
      {(hidden > 0 || all) && (
        <div>
          <Button onPress={() => setAll(!all)}>
            {all ? 'Show fewer formats' : `Show ${count(hidden, 'more format')}`}
          </Button>
        </div>
      )}
    </>
  );
}

function Plan({ offer: o, suggested }: { offer: Offer; suggested?: boolean }) {
  return (
    <Radio value={key(o.shape)} isDisabled={!o.fits} className="plan">
      <span className="plan-dot" />
      <span className="plan-text">
        <span className="plan-title">
          {o.title}
          {suggested && <em>Suggested</em>}
        </span>
        <span>{o.detail}</span>
      </span>
      <Drawing offer={o} />
      <span className="plan-size">
        {o.problem ?? (
          <>
            {count(o.rounds, 'round')}
            <br />
            {count(o.rooms, 'room')}
          </>
        )}
      </span>
    </Radio>
  );
}

/** The day from left to right: a box for each pool or bracket, as wide as the rounds it takes. */
function Drawing({ offer }: { offer: Offer }) {
  const [width, height, gap] = [132, 44, 8];
  const rounds = offer.stages.reduce((n, s) => n + s.rounds, 0);
  const room = width - gap * (offer.stages.length - 1);
  const wide = offer.stages.map((s) => Math.max((room * s.rounds) / rounds, 10));
  const over = wide.reduce((a, b) => a + b, 0) / room;
  return (
    <svg className="plan-drawing" viewBox={`0 0 ${width} ${height}`} aria-hidden="true">
      {offer.stages.map((s, i) => {
        const x = wide.slice(0, i).reduce((a, b) => a + b / over + gap, 0);
        const between = s.groups.length > 6 ? 1.5 : 3;
        const tall = (height - 2 - between * (s.groups.length - 1)) / s.groups.length;
        return s.groups.map((_, g) => (
          <rect
            key={`${i}/${g}`}
            className={i > 0 && g === 0 ? 'title-group' : undefined}
            x={x + 0.75}
            y={1 + g * (tall + between)}
            width={wide[i] / over - 1.5}
            height={tall}
            rx={1.5}
          />
        ));
      })}
    </svg>
  );
}
