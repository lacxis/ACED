import { useEffect, type ReactNode, type CSSProperties, type ComponentType } from 'react';

export function Avatar({ name, size = 36 }: { name: string; size?: number }) {
  const ini = name.split(' ').map((p) => p[0]).slice(0, 2).join('').toUpperCase();
  return (
    <div style={{
      width: size, height: size, borderRadius: size / 3, flexShrink: 0,
      background: 'linear-gradient(135deg,var(--orange),var(--orange-2))', color: '#fff',
      display: 'flex', alignItems: 'center', justifyContent: 'center',
      fontWeight: 700, fontSize: size * 0.4,
    }}>{ini}</div>
  );
}

/** ACED brand mark — orange tile + wordmark. `onDark` for navy surfaces. */
export function Logo({ size = 36, sub = true, onDark = false }: { size?: number; sub?: boolean; onDark?: boolean }) {
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: '.6rem' }}>
      <div style={{
        width: size, height: size, borderRadius: size * 0.26, flexShrink: 0,
        background: 'linear-gradient(135deg,var(--orange),var(--orange-2))', color: '#fff',
        display: 'grid', placeItems: 'center', fontWeight: 800, fontSize: size * 0.5,
        boxShadow: '0 3px 10px rgba(240,122,26,.4)',
      }}>A</div>
      <div style={{ lineHeight: 1.08, minWidth: 0 }}>
        <div style={{ fontWeight: 800, fontSize: '1.02rem', letterSpacing: '-.01em', color: onDark ? '#fff' : 'var(--ink)' }}>ACED</div>
        {sub && <div style={{ fontSize: '.6rem', fontWeight: 600, letterSpacing: '.02em', color: onDark ? 'rgba(255,255,255,.62)' : 'var(--ink-3)', whiteSpace: 'nowrap' }}>Business Solutions Consulting</div>}
      </div>
    </div>
  );
}

const BADGE: Record<string, [string, string]> = {
  present: ['var(--green)', 'var(--green-t)'], late: ['var(--amber)', 'var(--amber-t)'],
  absent: ['var(--red)', 'var(--red-t)'], clocked_in: ['var(--blue)', 'var(--blue-t)'],
  on_leave: ['var(--ink-2)', 'var(--soft)'], not_started: ['var(--ink-2)', 'var(--soft)'],
  incomplete: ['var(--amber)', 'var(--amber-t)'], holiday: ['var(--purple)', 'var(--purple-t)'],
  non_working: ['var(--ink-3)', 'var(--soft)'],
};
export function Badge({ status, label }: { status: string; label: string }) {
  const [fg, bg] = BADGE[status] ?? ['var(--ink-2)', 'var(--soft)'];
  return (
    <span style={{
      display: 'inline-flex', alignItems: 'center', gap: '.4rem', color: fg, background: bg,
      fontSize: '.72rem', fontWeight: 700, padding: '.28rem .64rem', borderRadius: 20,
    }}>
      <span style={{ width: 6, height: 6, borderRadius: '50%', background: 'currentColor' }} />{label}
    </span>
  );
}

export function Card({ children, style, className }: { children: ReactNode; style?: CSSProperties; className?: string }) {
  return (
    <div className={`rise card-hover${className ? ` ${className}` : ''}`} style={{
      background: 'var(--card)', borderRadius: 'var(--r)', border: '1px solid var(--line)',
      boxShadow: 'var(--sh)', padding: '1.2rem', ...style,
    }}>{children}</div>
  );
}

export function Tile({ label, value, sub, tint }: { label: string; value: string; sub?: string; tint: string }) {
  return (
    <Card style={{ padding: '1.15rem' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <span style={{ fontSize: '.76rem', color: 'var(--ink-2)', fontWeight: 600 }}>{label}</span>
        <span style={{ width: 10, height: 10, borderRadius: '50%', background: tint }} />
      </div>
      <div style={{ fontWeight: 800, fontSize: '1.85rem', marginTop: '.5rem', letterSpacing: '-.02em' }}>{value}</div>
      {sub && <div style={{ fontSize: '.73rem', marginTop: '.42rem', color: 'var(--ink-3)', fontWeight: 600 }}>{sub}</div>}
    </Card>
  );
}

/** A centred modal sheet: blurred backdrop, entrance animation, Esc-to-close, scroll-lock. */
export function Modal({ children, onClose, width = 720 }: { children: ReactNode; onClose: () => void; width?: number }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('keydown', onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { document.removeEventListener('keydown', onKey); document.body.style.overflow = prev; };
  }, [onClose]);

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal-sheet" style={{ maxWidth: width }} onClick={(e) => e.stopPropagation()}>
        <button className="modal-close" onClick={onClose} aria-label="Close">×</button>
        {children}
      </div>
    </div>
  );
}

/** Consistent page header across every screen: title, optional subtitle + action. */
export function PageHeader({ title, subtitle, action }: { title: string; subtitle?: string; action?: ReactNode }) {
  return (
    <div style={{ display: 'flex', alignItems: 'flex-start', gap: '1rem', marginBottom: '1.15rem', flexWrap: 'wrap' }}>
      <div style={{ flex: 1, minWidth: 0 }}>
        <h1 style={{ fontWeight: 800, fontSize: '1.35rem', letterSpacing: '-.025em' }}>{title}</h1>
        {subtitle && <div style={{ color: 'var(--ink-2)', fontSize: '.82rem', marginTop: 4, lineHeight: 1.45 }}>{subtitle}</div>}
      </div>
      {action && <div style={{ flexShrink: 0 }}>{action}</div>}
    </div>
  );
}

/** A friendly empty state: soft icon badge, title, hint and an optional action. */
export function EmptyState({ icon: Icon, title, hint, action }: {
  icon?: ComponentType<{ size?: number }>; title: string; hint?: string; action?: ReactNode;
}) {
  return (
    <div style={{ textAlign: 'center', padding: '2.2rem 1rem', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '.5rem' }}>
      {Icon && (
        <div style={{ width: 52, height: 52, borderRadius: 16, background: 'var(--soft)', color: 'var(--ink-3)', display: 'grid', placeItems: 'center', marginBottom: '.2rem' }}>
          <Icon size={24} />
        </div>
      )}
      <div style={{ fontWeight: 800, fontSize: '.95rem', color: 'var(--ink)' }}>{title}</div>
      {hint && <div style={{ fontSize: '.8rem', color: 'var(--ink-3)', maxWidth: '32ch', lineHeight: 1.5 }}>{hint}</div>}
      {action && <div style={{ marginTop: '.5rem' }}>{action}</div>}
    </div>
  );
}

/** A shimmering placeholder block for loading states. */
export function Skeleton({ h = 14, w = '100%', r = 8, style }: { h?: number | string; w?: number | string; r?: number; style?: CSSProperties }) {
  return <span className="skeleton" style={{ display: 'block', height: h, width: w, borderRadius: r, ...style }} />;
}

/** A few skeleton rows standing in for a list/table while it loads. */
export function SkeletonList({ rows = 3 }: { rows?: number }) {
  return (
    <div style={{ display: 'grid', gap: '.8rem' }}>
      {Array.from({ length: rows }).map((_, i) => (
        <div key={i} style={{ display: 'flex', alignItems: 'center', gap: '.8rem' }}>
          <Skeleton h={38} w={38} r={11} />
          <div style={{ flex: 1, display: 'grid', gap: '.4rem' }}>
            <Skeleton h={12} w={`${55 + (i % 3) * 12}%`} />
            <Skeleton h={10} w={`${30 + (i % 2) * 15}%`} />
          </div>
        </div>
      ))}
    </div>
  );
}

export function Button({ children, variant = 'primary', onClick, full, disabled, type }: {
  children: ReactNode; variant?: 'primary' | 'ghost'; onClick?: () => void; full?: boolean;
  disabled?: boolean; type?: 'button' | 'submit';
}) {
  const primary = variant === 'primary';
  return (
    <button onClick={onClick} disabled={disabled} type={type}
      className={`btn ${primary ? 'btn-primary' : 'btn-ghost'}`}
      style={{ width: full ? '100%' : undefined }}>{children}</button>
  );
}
