export interface MailMessage { from: string; to: string; subject: string; html: string }
/** Sends one message; throws on failure. Injected in tests so nothing touches the network. */
export type MailSender = (msg: MailMessage) => Promise<void>;

export type Template = 'invite' | 'request' | 'newLink' | 'decision' | 'nudge' | 'digest';
export interface MailOpts { send?: MailSender; domain?: string; baseUrl?: string }

const ESC: Record<string, string> = { '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&#39;' };
export const esc = (s: unknown): string => String(s ?? '').replace(/[<>&"']/g, (c) => ESC[c]);

const allowedDomain = () => (process.env.ALLOWED_EMAIL_DOMAIN || 'acedconsulting.com').toLowerCase();

/** Real sender: Resend over HTTPS. Key comes from the environment, never the repo. */
export const resendSender: MailSender = async (msg) => {
  const key = process.env.RESEND_API_KEY;
  if (!key) throw new Error('email_not_configured');
  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(msg),
  });
  if (!res.ok) throw new Error(`send_failed_${res.status}`);
};

function shell(title: string, intro: string, detail: string, link: string, cta: string, foot: string): string {
  return `
  <div style="font-family:Segoe UI,Arial,sans-serif;max-width:520px;margin:0 auto;border:1px solid #e6e8ef;border-radius:14px;overflow:hidden">
    <div style="background:#0b1b4d;color:#fff;padding:18px 22px;font-weight:800;font-size:16px">ACED Attendance</div>
    <div style="padding:22px">
      <h2 style="margin:0 0 6px;font-size:18px;color:#0b1b4d">${esc(title)}</h2>
      <p style="margin:0 0 14px;color:#444;font-size:14px">${esc(intro)}</p>
      ${detail ? `<div style="background:#f5f6fa;border-radius:10px;padding:12px 14px;font-size:14px;color:#222;margin-bottom:18px">${esc(detail)}</div>` : ''}
      <a href="${esc(link)}" style="display:inline-block;background:#b94c06;color:#fff;text-decoration:none;font-weight:700;font-size:14px;padding:11px 20px;border-radius:11px">${esc(cta)} &rarr;</a>
      <p style="margin:18px 0 0;color:#4a5066;font-size:13px">${esc(foot)} ${esc(link)}</p>
    </div>
  </div>`;
}

/** The first thing a new person sees of ACED. Plain tables-free HTML that reads well with pictures blocked. */
function inviteHtml(v: Record<string, string>): string {
  const first = (v.inviter || '').split(' ')[0];
  const p = (t: string) => `<p style="margin:0 0 14px;font-size:16px;line-height:1.5;color:#1f2433">${t}</p>`;
  return `
  <div style="font-family:Segoe UI,Arial,sans-serif;max-width:560px;margin:0 auto;background:#ffffff;border:1px solid #d9dce6;border-radius:14px;padding:24px 22px">
    <img src="${esc(new URL('/logo.png', v.link).href)}" alt="ACED" height="34" style="height:34px;width:auto;display:block;margin:0 0 16px">
    <h1 style="margin:0 0 14px;font-size:23px;line-height:1.2;color:#0b1b4d">Welcome, ${esc(v.name || 'there')}</h1>
    ${p(`${esc(v.inviter || 'Your admin')} has set up your ACED account. You’ll use it to clock in, ask for leave and see your appraisals.`)}
    ${p('It takes about two minutes. <b>Open this on your phone if you can.</b>')}
    <a href="${esc(v.link)}" style="display:inline-block;margin:4px 0 18px;background:#b94c06;color:#ffffff;text-decoration:none;font-weight:700;font-size:16px;padding:14px 22px;border-radius:12px">Set up my account</a>
    <p style="margin:0 0 10px;font-size:14px;line-height:1.5;color:#4a5066">This link is only for you. It works once, until ${esc(v.until || 'a week from now')}. Not expecting this? Ignore it, or ask ${esc(first || 'your admin')}.</p>
    <p style="margin:0;font-size:13px;line-height:1.5;color:#4a5066;word-break:break-all">Button not working? Open ${esc(v.link)}</p>
  </div>`;
}

/** A weekly summary: a heading, a short list of figures, an optional line for the reader, one button. */
function digestHtml(v: Record<string, string>): string {
  let rows: [string, string][] = [];
  try { rows = JSON.parse(v.rows ?? '[]'); } catch { rows = []; }
  return `
  <div style="font-family:Segoe UI,Arial,sans-serif;max-width:560px;margin:0 auto;background:#ffffff;border:1px solid #d9dce6;border-radius:14px;padding:24px 22px">
    <img src="${esc(new URL('/logo.png', v.link).href)}" alt="ACED" height="34" style="height:34px;width:auto;display:block;margin:0 0 16px">
    <h1 style="margin:0 0 14px;font-size:21px;line-height:1.25;color:#0b1b4d">${esc(v.title)}</h1>
    <table role="presentation" style="width:100%;border-collapse:collapse;margin:0 0 16px">${rows.map(([k, val]) => `<tr><td style="padding:9px 0;border-top:1px solid #e6e8ef;font-size:15px;color:#4a5066">${esc(k)}</td><td style="padding:9px 0;border-top:1px solid #e6e8ef;font-size:15px;font-weight:700;color:#1f2433;text-align:right">${esc(val)}</td></tr>`).join('')}</table>
    ${v.note ? `<p style="margin:0 0 16px;font-size:15px;color:#1f2433"><b>${esc(v.note)}</b></p>` : ''}
    <a href="${esc(v.link)}" style="display:inline-block;margin:0 0 16px;background:#b94c06;color:#ffffff;text-decoration:none;font-weight:700;font-size:15px;padding:12px 20px;border-radius:12px">${esc(v.cta)}</a>
    <p style="margin:0;font-size:13px;line-height:1.5;color:#4a5066">${esc(v.foot)}</p>
  </div>`;
}

export function render(template: Template, vars: Record<string, string>): { subject: string; html: string } {
  if (template === 'digest') return { subject: vars.subject, html: digestHtml(vars) };
  if (template === 'invite') return { subject: 'You’re invited to ACED Attendance', html: inviteHtml(vars) };
  if (template === 'decision') return { subject: vars.title, html: shell(vars.title, vars.detail ?? '', '', vars.link, 'Open ACED', 'If the button does not work, open:') };
  if (template === 'nudge') return { subject: 'You’re not clocked in yet', html: shell(`Morning${vars.name ? `, ${vars.name}` : ''}. You’re not clocked in yet`, vars.body ?? '', '', vars.link, 'Open ACED', 'If the button does not work, open:') };
  if (template === 'newLink') {
    return {
      subject: `${vars.name} asked for a new link`,
      html: shell(`${vars.name} asked for a new link`, 'Their invitation expired before they used it. Send a new one from the People screen; it only goes to the address you invited.',
        '', vars.link, 'Open People', 'If the button does not work, open:'),
    };
  }
  return {
    subject: `${vars.title} from ${vars.requester}`,
    html: shell(vars.title, `${vars.requester} has submitted a request that needs your review.`, vars.detail ?? '',
      vars.link, 'Review & approve', "You'll be asked to sign in to approve. If the button doesn't work, open:"),
  };
}

/** Send a fixed template to one staff address. Returns false (never throws) if it was not sent. */
export async function sendTemplate(
  to: string, template: Template, vars: Record<string, string>, opts: MailOpts = {},
): Promise<boolean> {
  try {
    const domain = (opts.domain ?? allowedDomain()).toLowerCase();
    if (typeof to !== 'string' || !to.toLowerCase().endsWith('@' + domain)) return false;
    const { subject, html } = render(template, vars);
    const from = process.env.MAIL_FROM || 'ACED Attendance <onboarding@resend.dev>';
    await (opts.send ?? resendSender)({ from, to, subject, html });
    return true;
  } catch {
    return false;
  }
}
