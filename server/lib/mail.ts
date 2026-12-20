export interface MailMessage { from: string; to: string; subject: string; html: string }
/** Sends one message; throws on failure. Injected in tests so nothing touches the network. */
export type MailSender = (msg: MailMessage) => Promise<void>;

export type Template = 'invite' | 'request';
export interface MailOpts { send?: MailSender; domain?: string; baseUrl?: string }

const ESC: Record<string, string> = { '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&#39;' };
export const esc = (s: unknown): string => String(s ?? '').replace(/[<>&"']/g, (c) => ESC[c]);

const allowedDomain = () => (process.env.ALLOWED_EMAIL_DOMAIN || 'acedconsulting.com').toLowerCase();
export const siteUrl = () => (process.env.DEPLOY_PRIME_URL || process.env.URL || '').replace(/\/+$/, '');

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
      <a href="${esc(link)}" style="display:inline-block;background:#f07a1a;color:#fff;text-decoration:none;font-weight:700;font-size:14px;padding:11px 20px;border-radius:11px">${esc(cta)} &rarr;</a>
      <p style="margin:18px 0 0;color:#8a90a2;font-size:12px">${esc(foot)} ${esc(link)}</p>
    </div>
  </div>`;
}

export function render(template: Template, vars: Record<string, string>): { subject: string; html: string } {
  if (template === 'invite') {
    const name = vars.name || 'there';
    return {
      subject: 'You are invited to ACED Attendance',
      html: shell('Welcome to ACED Attendance', `Hi ${name}, you have been invited to join ACED Attendance. This link works once and expires in 7 days.`,
        '', vars.link, 'Set up my account', 'If the button does not work, open:'),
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
