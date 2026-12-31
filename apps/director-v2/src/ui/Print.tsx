import type { ReactNode } from 'react';
import { Button } from '@qbsheet/ui';
import { AWAY } from '../away';
import { Icon } from './Icon';

/** Printing is for the laptop, which is the one near a printer. */
export function Print({ onPress, children = 'Print' }: { onPress?: () => void; children?: ReactNode }) {
  if (AWAY) return null;
  return (
    <Button onPress={onPress ?? (() => window.print())}>
      <Icon name="print" /> {children}
    </Button>
  );
}
