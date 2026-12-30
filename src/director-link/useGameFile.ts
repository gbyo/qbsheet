import { useEffect, useState } from 'react';
import type { RoomLink } from '@qbsheet/link-client';
import type { IStoredGameRecord } from '../game/GameStore';
import { gameFile, type GameFile } from './gameFile';

/** Sharing and copying have to start the moment a button is pressed, so the file is made before that. */
export function useGameFile(link: RoomLink, record: IStoredGameRecord) {
  const [file, setFile] = useState<GameFile | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let over = false;
    gameFile(link, record).then(
      (made) => !over && setFile(made),
      () => !over && setFailed(true),
    );
    return () => {
      over = true;
    };
  }, [link, record]);
  return { file, failed };
}
