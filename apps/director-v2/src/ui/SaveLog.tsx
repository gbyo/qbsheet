import { useGo } from '../Answers';
import { hub } from '../hub';
import { download } from '../reports/files';

export function SaveLog() {
  const { run } = useGo();
  const save = async () => download('QBSheet Director log.txt', await hub.log(), 'text/plain');
  return (
    <button type="button" className="link" onClick={() => void run(save)}>
      Save error log
    </button>
  );
}
