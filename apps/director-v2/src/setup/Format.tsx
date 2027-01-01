import { useState } from 'react';
import { Radio, RadioGroup } from 'react-aria-components';
import type { Offer, SetupView, Shape } from '@qbsheet/hub-types';
import { Button } from '@qbsheet/ui';
import { useGo } from '../Answers';
import { Counter } from '../ui/Counter';
import { Icon } from '../ui/Icon';
import { PageHead } from '../ui/PageHead';
import { count, list } from '../ui/words';
import { Divisions } from '../ui/Divisions';
import { BuildFormat } from './BuildFormat';
import { Drawing } from './Drawing';
import { fieldsOf, playingIn } from './fields';
import { Scoring } from './Scoring';

const key = (s: Shape) => JSON.stringify(s);

export function Format({ view, onNext }: { view: SetupView; onNext: () => void }) {
  const { go } = useGo();
  const [all, setAll] = useState(false);
  const [building, setBuilding] = useState(false);
  const fields = fieldsOf(view);
  const lacking = fields.filter((f) => !f.chosen);
  const [picked, setPicked] = useState(() => (lacking[0] ?? fields[0]).id);
  const field = fields.find((f) => f.id === picked) ?? fields[0];
  const chosen = field.chosen && key(field.chosen);
  const shown = field.offers.filter((o) => all || o.best || key(o.shape) === chosen);
  const hidden = field.offers.length - shown.length;
  const fits = shown.filter((o) => o.fits);
  const others = shown.filter((o) => !o.fits);
  const choose = (o: Offer) => go({ do: 'choose-plan', division: field.id, shape: o.shape, force: false });
  /** To the next division that has no format, or on when they all do. */
  const onward = () => {
    const next = lacking.find((f) => f !== field);
    if (next) setPicked(next.id);
    else onNext();
  };
  /** Chosen, but not one of the ready-made ones. */
  const own = field.chosen?.kind === 'stages' && !field.offers.some((o) => key(o.shape) === chosen);
  const open = view.rooms.filter((r) => !r.closed).length;
  const rooms = (
    <Counter
      label="Rooms you can use"
      value={open}
      max={64}
      onChange={(n) => void go({ do: 'set-room-count', count: n })}
    />
  );
  const locked = view.locked || (view.in_play && field.id !== null);
  if (locked) {
    return (
      <>
        <PageHead title="Format">
          {view.locked
            ? 'Games have been played, so the format can no longer change. '
            : 'Rounds have started, so no division can change its format. '}
          You can still add rooms, and change the scoring for games that have not started.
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
          field.chosen ? (
            <Button variant="primary" isDisabled={lacking.length > 0} onPress={onNext}>
              Next: Schedule
            </Button>
          ) : (
            fits[0] && (
              <Button variant="primary" onPress={() => void choose(fits[0]).then((ok) => ok && onward())}>
                Use the suggested format
              </Button>
            )
          )
        }
      >
        {field.id === null || !field.chosen || !lacking.length
          ? 'Say how much space and time you have, then choose how the teams will play.'
          : `${list(lacking.map((f) => f.name))} still ${lacking.length === 1 ? 'needs' : 'need'} a format.`}
      </PageHead>
      <Divisions of={fields} at={field.id} onChange={setPicked} />
      <div className="settings">
        {rooms}
        <Counter
          label="Rounds you have time for"
          value={field.rounds}
          max={30}
          onChange={(n) => void go({ do: 'set-rounds', division: field.id, count: n })}
        />
        <Scoring rules={view.rules} ties={view.tie_order} />
      </div>
      {field.id !== null && field.rooms < open && (
        <p>
          {fields.length === 2 ? `${fields.find((f) => f !== field)?.name} uses` : 'The other divisions use'}{' '}
          up to {open - field.rooms} of these rooms at once, so {field.name} can use {field.rooms}.
        </p>
      )}
      {field.chosen?.kind === 'file' && (
        <p>You are using the schedule from your file. Choosing a format below replaces it.</p>
      )}
      <RadioGroup
        key={`plans-${field.id}`}
        className="plans"
        aria-label="Format"
        value={chosen}
        onChange={(k) => {
          const offer = field.offers.find((o) => key(o.shape) === k);
          if (offer) void choose(offer);
        }}
      >
        {fits.length > 0 ? (
          <h2>Formats that fit</h2>
        ) : (
          <p className="none-fit">
            {playingIn(field) < 2
              ? `${field.name || 'The tournament'} needs at least two teams.`
              : 'Nothing fits yet. Add rooms or rounds above to see formats you can choose.'}
          </p>
        )}
        {own && (
          <p className="own-format">
            <b>{field.chosen_title}</b>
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
      {playingIn(field) > 1 && (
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
      {building && <BuildFormat field={field} onClose={() => setBuilding(false)} />}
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
