/** Which computer is running the tournament, when that is a question. */
import { useState } from 'react';
import type { HostView } from '@qbsheet/hub-types';
import { Button } from '@qbsheet/ui';
import { useGo } from './Answers';
import { hub } from './hub';

export function Host({ host }: { host: HostView }) {
  const { run } = useGo();
  const [waiting, setWaiting] = useState(false);
  const ask = () => {
    setWaiting(true);
    void run(hub.askToRun).finally(() => setWaiting(false));
  };

  if (host.asking) {
    const { name, behind } = host.asking;
    return (
      <div className="host" role="alert">
        <p>
          <b>{name} wants to run this tournament.</b>
          {behind > 0 &&
            ` Its copy is missing your changes. Save a new copy under Run and open that one there.`}
        </p>
        <Button onPress={() => void run(() => hub.handOver(true))}>Hand over</Button>
        <Button onPress={() => void run(() => hub.handOver(false))}>Not now</Button>
      </div>
    );
  }
  if (host.here) return null;
  return (
    <div className="host" role="status">
      <p>
        <b>This computer is not running the tournament.</b>{' '}
        {host.last ? `It was last run on ${host.last}.` : 'Another computer is running it.'}
      </p>
      <Button isDisabled={waiting} onPress={ask}>
        {waiting ? 'Waiting for an answer…' : 'Ask that computer'}
      </Button>
      <Button onPress={() => void run(hub.runHere)}>Run it here</Button>
    </div>
  );
}
