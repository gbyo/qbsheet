import { useState } from 'react';
import { Radio, RadioGroup } from 'react-aria-components';
import type { Offer, SetupView, Shape } from '@qbsheet/hub-types';
import { Button } from '@qbsheet/ui';
import { useGo } from '../Answers';
import { Counter } from '../ui/Counter';
import { Icon } from '../ui/Icon';
import { PageHead } from '../ui/PageHead';
import { count } from '../ui/words';
import { BuildFormat } from './BuildFormat';
import { Drawing } from './Drawing';
import { Scoring } from './Scoring';

const key = (s: Shape) => JSON.stringify(s);

export function Format({ view, onNext }: { view: SetupView; onNext: () => void }) {
  const { go } = useGo();
  const [all, setAll] = useState(false);
  const [building, setBuilding] = useState(false);
  const chosen = view.chosen && key(view.chosen);
  const shown = view.offers.filter((o) => all || o.best || key(o.shape) === chosen);
  const hidden = view.offers.length - shown.length;
  const fits = shown.filter((o) => o.fits);
  const others = shown.filter((o) => !o.fits);
  const choose = (o: Offer) => go({ do: 'choose-plan', division: null, shape: o.shape, force: false });
  /** Chosen, but not one of the ready-made ones. */
  const own = view.chosen?.kind === 'stages' && !view.offers.some((o) => key(o.shape) === chosen);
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
          <Scoring rules={view.rules} ties={view.tie_order} />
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
          onChange={(n) => void go({ do: 'set-rounds', division: null, count: n })}
        />
        <Scoring rules={view.rules} ties={view.tie_order} />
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
        {own && (
          <p className="own-format">
            <b>{view.chosen_title}</b>
            <span>You built this format. Choosing one below replaces it.</span>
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
      {view.teams.length > 1 && (
        <div className="format-more">
          {(hidden > 0 || all) && (
            <Button onPress={() => setAll(!all)}>
              {all ? 'Show fewer formats' : `Show ${count(hidden, 'more format')}`}
            </Button>
          )}
          <Button onPress={() => setBuilding(true)}>
            <Icon name="edit" /> {chosen ? 'Change this format' : 'Build a format'}
          </Button>
        </div>
      )}
      {building && <BuildFormat view={view} onClose={() => setBuilding(false)} />}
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
