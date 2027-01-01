/** Which division the page is about. Nothing at all in a tournament without them. */
export function Divisions<Id extends number | null>({
  of,
  at,
  onChange,
}: {
  of: { id: Id; name: string }[];
  at: Id;
  onChange: (id: Id) => void;
}) {
  if (of.length < 2) return null;
  return (
    <div className="report-scope" role="group" aria-label="Division">
      {of.map((d) => (
        <button key={d.id} type="button" aria-pressed={d.id === at} onClick={() => onChange(d.id)}>
          {d.name}
        </button>
      ))}
    </div>
  );
}
