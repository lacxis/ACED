/** A row of choices where one is on. */
export function Pick<T extends string>({ label, value, onChange, options }: { label: string; value: T; onChange: (v: T) => void; options: [T, string][] }) {
  return <div className="adm__seg" role="group" aria-label={label}>{options.map(([k, l]) => <button key={k} type="button" aria-pressed={k === value} onClick={() => onChange(k)}>{l}</button>)}</div>;
}

/** Only when the email could not be sent: the link lets one person in, so it is passed on privately. */
export function LinkNote({ name, url }: { name: string; url: string }) {
  return (
    <div className="adm__note" role="status">
      <b>The email to {name} didn’t go out.</b>
      <p>Give {name} this link yourself, privately. It works once and lasts 7 days.</p>
      <label>Link<input readOnly value={url} onFocus={(e) => e.target.select()} /></label>
    </div>
  );
}
