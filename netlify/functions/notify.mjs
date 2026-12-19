// Sends a transactional email via Resend when a leave or correction request is
// raised, so approvers are notified even when they're not in the app.
//
// Secrets/config come from Netlify environment variables, never the repo:
//   RESEND_API_KEY        (required) — your Resend API key
//   MAIL_FROM             (optional) — e.g. "ACED Attendance <no-reply@acedconsulting.com>"
//                                      defaults to Resend's sandbox sender for testing
//   ALLOWED_EMAIL_DOMAIN  (optional) — recipients must be on this domain (default acedconsulting.com)
// Netlify provides DEPLOY_PRIME_URL / URL automatically for the approve link.

const esc = (s) => String(s ?? '').replace(/[<>&]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;' }[c]));

export async function handler(event) {
  if (event.httpMethod !== 'POST') return { statusCode: 405, body: 'Method not allowed' };

  const key = process.env.RESEND_API_KEY;
  if (!key) return { statusCode: 500, body: JSON.stringify({ error: 'email_not_configured' }) };

  let p;
  try { p = JSON.parse(event.body || '{}'); } catch { return { statusCode: 400, body: 'bad json' }; }
  const { to, kind, requesterName, detail } = p;

  const domain = (process.env.ALLOWED_EMAIL_DOMAIN || 'acedconsulting.com').toLowerCase();
  if (!to || typeof to !== 'string' || !to.toLowerCase().endsWith('@' + domain)) {
    return { statusCode: 400, body: JSON.stringify({ error: 'recipient_not_allowed' }) };
  }

  const base = process.env.DEPLOY_PRIME_URL || process.env.URL || '';
  const path = kind === 'correction' || kind === 'earlyout' ? '/attendance' : kind === 'appraisal' ? '/appraisals' : '/leave';
  const link = base + path;
  const title = kind === 'correction' ? 'Attendance correction request'
    : kind === 'earlyout' ? 'Early clock-out request'
    : kind === 'appraisal' ? 'Performance appraisal' : 'Leave request';
  const from = process.env.MAIL_FROM || 'ACED Attendance <onboarding@resend.dev>';

  const html = `
  <div style="font-family:Segoe UI,Arial,sans-serif;max-width:520px;margin:0 auto;border:1px solid #e6e8ef;border-radius:14px;overflow:hidden">
    <div style="background:#0b1b4d;color:#fff;padding:18px 22px;font-weight:800;font-size:16px">ACED Attendance</div>
    <div style="padding:22px">
      <h2 style="margin:0 0 6px;font-size:18px;color:#0b1b4d">${esc(title)}</h2>
      <p style="margin:0 0 14px;color:#444;font-size:14px">${esc(requesterName)} has submitted a request that needs your review.</p>
      <div style="background:#f5f6fa;border-radius:10px;padding:12px 14px;font-size:14px;color:#222;margin-bottom:18px">${esc(detail)}</div>
      <a href="${esc(link)}" style="display:inline-block;background:#f07a1a;color:#fff;text-decoration:none;font-weight:700;font-size:14px;padding:11px 20px;border-radius:11px">Review &amp; approve &rarr;</a>
      <p style="margin:18px 0 0;color:#8a90a2;font-size:12px">You'll be asked to sign in to approve. If the button doesn't work, open: ${esc(link)}</p>
    </div>
  </div>`;

  try {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from, to, subject: `${title} from ${requesterName}`, html }),
    });
    if (!res.ok) {
      const text = await res.text();
      return { statusCode: 502, body: JSON.stringify({ error: 'send_failed', detail: text }) };
    }
    return { statusCode: 200, body: JSON.stringify({ ok: true }) };
  } catch (err) {
    return { statusCode: 502, body: JSON.stringify({ error: 'send_failed', detail: String(err) }) };
  }
}
