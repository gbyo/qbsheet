/**
 * Results that come as files or as copied text. They can be dropped or pasted anywhere in the window, so a
 * director never has to find the right screen first, and every one of them is answered for in a list.
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import type { Command, ImportChoice, Imported, ImportedAs } from '@qbsheet/hub-types';
import { Button } from '@qbsheet/ui';
import { useGo } from '../Answers';
import { AWAY } from '../away';
import { hub } from '../hub';
import { Icon, type IconName } from '../ui/Icon';
import { Sheet } from '../ui/Sheet';
import { count } from '../ui/words';
import { openFile, type Text } from './open';
import { Scan } from './Scan';

const Context = createContext<{ open: () => void } | null>(null);

/** `null` on a device somewhere else, where nothing is imported. */
export function useImport() {
  const importing = useContext(Context);
  if (!importing && !AWAY) throw new Error('useImport needs <Importing> around it.');
  return importing;
}

/** One line of the list. The file is kept in case the director has to say which game it is. */
interface Line extends Imported {
  key: number;
  file: Text;
}

/** What needs the director comes first. */
const ORDER: ImportedAs[] = ['review', 'choose', 'unread', 'unfinished', 'counted', 'had'];
const ICONS: Record<ImportedAs, IconName> = {
  review: 'alert',
  choose: 'alert',
  unread: 'close',
  unfinished: 'playing',
  counted: 'check',
  had: 'check',
};
let keys = 0;

const holdsFiles = (e: DragEvent) => e.dataTransfer?.types.includes('Files') ?? false;

export function Importing({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const [over, setOver] = useState(false);
  const [lines, setLines] = useState<Line[]>([]);
  const [reading, setReading] = useState<{ at: number; of: number } | null>(null);
  const queue = useRef<(File | Text)[]>([]);
  const working = useRef(false);

  const add = useCallback(async (files: (File | Text)[]) => {
    if (!files.length) return;
    setOpen(true);
    queue.current.push(...files);
    if (working.current) return;
    working.current = true;
    let at = 0;
    for (let file = queue.current.shift(); file; file = queue.current.shift()) {
      at += 1;
      setReading({ at, of: at + queue.current.length });
      const found = await read(file);
      setLines((had) =>
        [...found, ...had].sort((a, b) => ORDER.indexOf(a.as) - ORDER.indexOf(b.as) || a.key - b.key),
      );
    }
    working.current = false;
    setReading(null);
  }, []);

  useEffect(() => {
    let leaving: ReturnType<typeof setTimeout>;
    const onOver = (e: DragEvent) => {
      if (!holdsFiles(e)) return;
      e.preventDefault();
      clearTimeout(leaving);
      setOver(true);
      // The browser repeats this while the files are over the window, and says nothing reliable when they go.
      leaving = setTimeout(() => setOver(false), 600);
    };
    const onDrop = (e: DragEvent) => {
      if (!holdsFiles(e)) return;
      e.preventDefault();
      clearTimeout(leaving);
      setOver(false);
      void add([...(e.dataTransfer?.files ?? [])]);
    };
    const onPaste = (e: ClipboardEvent) => {
      const typing = e.target instanceof Element && e.target.closest('input, textarea, select');
      if (typing && !typing.matches('.import-paste')) return;
      const files = [...(e.clipboardData?.files ?? [])];
      const text = e.clipboardData?.getData('text/plain').trim();
      if (!files.length && !text) return;
      // Anywhere else, only what looks like a result, so a stray paste does not open anything.
      if (!typing && !files.length && !text?.includes('[[QBSHEET')) return;
      e.preventDefault();
      void add(files.length ? files : [{ name: 'Pasted text', text: text ?? '' }]);
    };
    window.addEventListener('paste', onPaste);
    window.addEventListener('dragover', onOver);
    window.addEventListener('drop', onDrop);
    return () => {
      clearTimeout(leaving);
      window.removeEventListener('paste', onPaste);
      window.removeEventListener('dragover', onOver);
      window.removeEventListener('drop', onDrop);
    };
  }, [add]);

  const importing = useMemo(() => ({ open: () => setOpen(true) }), []);
  return (
    <Context.Provider value={importing}>
      {children}
      {open && (
        <ImportSheet
          lines={lines}
          reading={reading}
          over={over}
          onFiles={(files) => void add(files)}
          onScanned={(text) => void add([{ name: 'Scanned result', text }])}
          onLine={(line) => setLines((all) => all.map((l) => (l.key === line.key ? line : l)))}
          // Taking one score answers the whole game, so its other questions go too.
          onTaken={(game, key) =>
            setLines((all) =>
              all.map((l) =>
                l.key !== key && l.ask && l.game === game
                  ? { ...l, ask: null, as: 'had', text: 'Not used.' }
                  : l,
              ),
            )
          }
          onClose={() => {
            setOpen(false);
            setLines([]);
          }}
        />
      )}
      {over && !open && (
        <div className="drop-anywhere" aria-hidden="true">
          <p>
            <Icon name="import" />
            Drop to import results
          </p>
        </div>
      )}
    </Context.Provider>
  );
}

async function read(dropped: File | Text): Promise<Line[]> {
  const lines: Line[] = [];
  const opened = dropped instanceof File ? await openFile(dropped) : [dropped];
  for (const file of opened) {
    const { name } = file;
    const failed = (text: string) =>
      lines.push({ key: keys++, file: { name, text: '' }, title: name, as: 'unread', text, ...NOTHING });
    if ('problem' in file) {
      failed(file.problem);
      continue;
    }
    try {
      const found = await hub.import({ ...file, pick: null });
      lines.push(...found.map((f) => ({ ...f, key: keys++, file })));
    } catch (e) {
      failed(e instanceof Error ? e.message : 'This could not be read. Try again.');
    }
  }
  return lines;
}
const NOTHING = { score: null, game: null, ask: null, easy: false, choices: [] };

function ImportSheet({
  lines,
  reading,
  over,
  onFiles,
  onScanned,
  onLine,
  onTaken,
  onClose,
}: {
  lines: Line[];
  reading: { at: number; of: number } | null;
  over: boolean;
  onFiles: (files: File[]) => void;
  onScanned: (text: string) => void;
  onLine: (line: Line) => void;
  onTaken: (game: number, key: number) => void;
  onClose: () => void;
}) {
  const { go, run } = useGo();
  const picker = useRef<HTMLInputElement>(null);
  const [scanning, setScanning] = useState(false);
  const answer = async (line: Line, command: Command) => {
    if (!(await go(command))) return;
    const used = uses(command);
    onLine({ ...line, ask: null, as: used ? 'counted' : 'had', text: used ? 'Counted.' : 'Not used.' });
    if (used && line.game !== null) onTaken(line.game, line.key);
  };
  const choose = (line: Line, pick: ImportChoice) =>
    run(async () => {
      const [found] = await hub.import({ ...line.file, pick });
      onLine({ ...line, ...found });
    });
  // Only those with nothing to lose. A file somebody edited, or one that replaces a score, needs its own look.
  // Nor does one of two files about the same game.
  const asked = lines.filter((l) => l.ask);
  const easy = asked.filter((l) => l.easy && asked.filter((x) => x.game === l.game).length === 1);
  return (
    <Sheet title="Import results" wide onClose={onClose}>
      <div className={`import${lines.length ? ' has-lines' : ''}`}>
        {scanning && <Scan onResult={onScanned} onClose={() => setScanning(false)} />}
        <div className={`drop${over ? ' over' : ''}`} hidden={scanning}>
          <Icon name="import" />
          <p>
            <b>{lines.length ? 'Drop more files here' : 'Drop result files here'}</b>
            {!lines.length && <span>From QBSheet, a form’s responses, or any app that exports QBJ.</span>}
          </p>
          <div className="actions">
            <Button variant={lines.length ? 'secondary' : 'primary'} onPress={() => picker.current?.click()}>
              Choose files
            </Button>
            <Button onPress={() => setScanning(true)}>
              <Icon name="code" />
              Scan a result
            </Button>
          </div>
          <input
            ref={picker}
            type="file"
            multiple
            hidden
            aria-label="Result files"
            onChange={(e) => {
              onFiles([...(e.target.files ?? [])]);
              e.target.value = '';
            }}
          />
        </div>
        <textarea
          className="input import-paste"
          hidden={scanning}
          rows={1}
          aria-label="Paste copied results"
          placeholder="Or paste copied results here"
          value=""
          onChange={() => undefined}
        />
        {((reading && reading.of > 1) || lines.length > 1) && (
          <header className="import-total">
            <p role="status">
              {reading && reading.of > 1 ? `Reading file ${reading.at} of ${reading.of}…` : total(lines)}
            </p>
            {easy.length > 1 && !reading && (
              <Button
                onPress={async () => {
                  for (const l of easy) if (l.ask) await answer(l, l.ask.choices[0].command);
                }}
              >
                Use all {easy.length}
              </Button>
            )}
          </header>
        )}
        {lines.length > 0 && (
          <ul className="import-lines" aria-live="polite">
            {lines.map((l) => (
              <li key={l.key} className={l.as}>
                <Icon name={ICONS[l.as]} />
                <div>
                  <h3>{l.title}</h3>
                  {l.score && <p>{l.score}</p>}
                  <p className="why">{l.ask?.question ?? l.text}</p>
                  {l.ask?.details.map((d, i) => (
                    <p key={i} className="why">
                      {d}
                    </p>
                  ))}
                  {l.as === 'choose' && <Which line={l} onPick={(pick) => void choose(l, pick)} />}
                </div>
                {l.ask && (
                  <div className="actions">
                    {l.ask.choices.map((c) => (
                      <Button
                        key={c.label}
                        variant={uses(c.command) ? 'secondary' : 'quiet'}
                        onPress={() => void answer(l, c.command)}
                      >
                        {c.label}
                      </Button>
                    ))}
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>
    </Sheet>
  );
}

/** Whether an answer counts the file’s score, rather than turning it down. */
function uses(command: Command): boolean {
  if (command.do === 'settle-held') return command.take !== null;
  return command.do === 'place-stray' && command.game !== null;
}

function Which({ line, onPick }: { line: Line; onPick: (pick: ImportChoice) => void }) {
  return (
    <select
      className="input"
      aria-label={`Which game is ${line.title}?`}
      value=""
      onChange={(e) => onPick(line.choices[Number(e.target.value)])}
    >
      <option value="" disabled>
        Which game is this?
      </option>
      {line.choices.map((c, i) => (
        <option key={i} value={i}>
          {c.label}
        </option>
      ))}
    </select>
  );
}

function total(lines: Line[]) {
  const n = (...as: ImportedAs[]) => lines.filter((l) => as.includes(l.as)).length;
  const asking = n('review', 'choose');
  const parts = [
    n('counted') && `${n('counted')} counted`,
    asking && `${asking} ${asking === 1 ? 'needs' : 'need'} you`,
    n('unfinished') && `${n('unfinished')} not finished`,
    n('had') && `${n('had')} already here`,
    n('unread') && `${n('unread')} not read`,
  ].filter(Boolean);
  return lines.length === 1 ? '' : `${count(lines.length, 'result')}: ${parts.join(', ')}.`;
}
