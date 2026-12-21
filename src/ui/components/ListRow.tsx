import type { ReactNode } from 'react';
import './ListRow.css';

export function ListRow({ title, meta, trailing, onClick }: { title: ReactNode; meta?: ReactNode; trailing?: ReactNode; onClick?: () => void }) {
  const body = (
    <>
      <span className="ui-row__main">
        <span className="ui-row__title">{title}</span>
        {meta && <span className="ui-row__meta">{meta}</span>}
      </span>
      {trailing && <span className="ui-row__trailing">{trailing}</span>}
    </>
  );
  return onClick
    ? <button type="button" className="ui-row ui-row--click" onClick={onClick}>{body}</button>
    : <div className="ui-row">{body}</div>;
}
