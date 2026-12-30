import type { Kind, When } from '@qbsheet/hub-types';

export const KINDS: [Kind, string][] = [
  ['buzzers', 'Buzzer sets'],
  ['device', 'Laptops and tablets'],
  ['timer', 'Timers'],
  ['other', 'Other'],
];
export const WHEN: [When, string][] = [
  ['before', 'Before the day'],
  ['morning', 'Morning'],
  ['lunch', 'Lunch'],
  ['end', 'End of the day'],
];
