import { Code } from '../ui/Code';
import { Paper } from './Paper';

/** For a wall or a projector: the code that opens the public page. */
export function LiveCard({ name, link }: { name: string; link: string }) {
  return (
    <Paper title={`${name} - QBSheet Live`} over>
      <article className="live-card">
        <h1>{name}</h1>
        <p>Follow scores, schedules and standings on your phone.</p>
        <Code link={link} />
        <p>Point your phone’s camera at this code and open the link.</p>
      </article>
    </Paper>
  );
}
