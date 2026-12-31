import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, test, vi } from 'vitest';
import type { RoomsView } from '@qbsheet/hub-types';
import { Answers } from '../apps/director-v2/src/Answers';
import { ResultModes } from '../apps/director-v2/src/setup/Connect';

/** The form is already chosen, so pressing it is not a change. It still has to open the form's settings. */
test('pressing the recommended way opens the form although it is already chosen', async () => {
  const onForm = vi.fn();
  const view = { connect: 'automatic', send: { form: null } } as unknown as RoomsView;
  render(
    <Answers>
      <ResultModes view={view} onForm={onForm} />
    </Answers>,
  );
  await userEvent.click(screen.getByText('Automatically and by Google Form'));
  expect(onForm).toHaveBeenCalled();
});
