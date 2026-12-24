import { useConnection, type ConnectedSubscribe } from '@/data/connection';
import './ConnectionBanner.css';

export function ConnectionBanner({ subscribe }: { subscribe?: ConnectedSubscribe }) {
  const state = useConnection(subscribe);
  if (state === 'online') return null;
  return (
    <div className="ui-new ui-connection" role="status">
      You're offline. Clock-ins are saved and sent when you're back.
    </div>
  );
}
