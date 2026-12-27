/**
 * What the two scoring layouts are, opened from the Game menu.
 *
 * Nobody is asked before a game starts: a scorekeeper who has not seen either layout cannot choose
 * between them. A new game opens in the layout this device used last, and the switch above the
 * players changes it at any time.
 *
 * Pressing a card answers and closes. Escape and the close button keep the card shown as selected,
 * because arrow keys move that selection and the marked card must be the layout in force.
 */
import { useRef, useState } from 'react';
import ScorerDialog from './ScorerDialog';
import ScoringLayoutSwitcher from './ScoringLayoutSwitcher';
import { ScoringView } from './scoringViewPreference';

export interface IScoringLayoutDialogProps {
  /** The layout to preselect: this device's last used one. */
  value: ScoringView;
  onChoose: (layout: ScoringView) => void;
}

export default function ScoringLayoutDialog(props: IScoringLayoutDialogProps) {
  const { value, onChoose } = props;
  /*
   * What the cards show, and what dismissing the dialog will commit.
   *
   * Arrow keys move the selection, which is what `role="radio"` promises; a press is the same move
   * followed immediately by the answer. Dismissal answers with whatever this holds.
   */
  const [selected, setSelected] = useState<ScoringView>(value);
  /*
   * Answered once, whichever way it was answered.
   *
   * A press answers and closes, and closing is itself an answer, so the two routes can both fire for
   * one decision — the native dialog's own `close` event arrives after the press has already been
   * acted on. Nothing here is destructive, but a second answer would carry the selection as it stood
   * before the press, which is the opposite of what was pressed.
   */
  const answered = useRef(false);
  const answer = (layout: ScoringView) => {
    if (answered.current) return;
    answered.current = true;
    onChoose(layout);
  };

  return (
    <ScorerDialog title="Scoring layout" onClose={() => answer(selected)}>
      <p className="scorer-dialog-note">Switch whenever you like. The score stays the same.</p>
      <ScoringLayoutSwitcher
        variant="cards"
        value={selected}
        focusOnMount
        label="Scoring layout"
        onChange={(layout, cause) => {
          setSelected(layout);
          // Arrows read the cards; a press answers. See `LayoutChangeCause`.
          if (cause === 'press') answer(layout);
        }}
      />
    </ScorerDialog>
  );
}
