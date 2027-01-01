import { useState } from 'react';
import { IGameDefinition } from '../game/GameDefinition';
import { IManualGameInput } from '../game/ManualGame';
import ManualGameEditor from './ManualGameEditor';
import {
  clearManualGameDraft,
  hasManualInput,
  manualDraftStorageKey,
  readManualGamePresets,
  rememberManualGamePreset,
} from './ManualGameDraft';
import { useManualGameDraft } from './useManualGameDraft';
export {
  manualDraftStorageKey,
  manualPresetStorageKey,
  readManualGameDraft,
  clearManualGameDraft,
  readManualGamePresets,
  rememberManualGamePreset,
} from './ManualGameDraft';
export type { IManualGamePreset } from './ManualGameDraft';

/** Scorer-owned draft, navigation and handoff; the fields are shared with the standalone creator. */
export default function ManualGameSetup(props: {
  initialInput?: IManualGameInput;
  onStart: (definition: IGameDefinition) => void | Promise<void>;
  onCancel: () => void;
}) {
  const { input, setInput, draftSaveState } = useManualGameDraft(manualDraftStorageKey, props.initialInput);
  const [presets, setPresets] = useState(readManualGamePresets);
  return (
    <main className="shell manual-shell">
      <header className="shell-header">
        <h1 className="shell-title">New game</h1>
        <p className="shell-subtitle">Type in the two teams, then start. The game is saved on this device.</p>
      </header>
      <ManualGameEditor
        input={input}
        setInput={setInput}
        presets={presets}
        draftSaveState={draftSaveState}
        onSubmit={async (submitted, definition) => {
          await props.onStart(definition);
          setPresets(rememberManualGamePreset(submitted));
          clearManualGameDraft();
        }}
        onCancel={() => {
          if (hasManualInput(input) && !window.confirm('Discard this game setup?')) return;
          clearManualGameDraft();
          props.onCancel();
        }}
      />
    </main>
  );
}
