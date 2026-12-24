# Sending email from your company address

This guide is for the business owner. It takes about 30 minutes, and then up to a day while the
internet picks up the change. **Do it before launch.** Until it's done, ACED sends from a
test address that only reaches the Resend account owner, so invitations never reach staff.

You need two logins: **Resend** (the email service ACED already uses) and whoever manages your
company domain's **DNS** settings, for example your domain registrar, Cloudflare, or your IT
provider. If someone else manages the domain, send them steps 2 and 3.

## 1. Choose the sending address

Use an address on your company domain that nobody needs to reply to, for example
`attendance@` followed by your domain. We suggest a sending subdomain such as `notify.` plus your
domain. That way, if a mail provider ever marks ACED's email as junk, your staff's own email isn't affected.

## 2. Add the domain in Resend

1. Sign in to Resend and open **Domains**, then **Add domain**.
2. Type the domain or subdomain from step 1, choose the region nearest Nigeria (Europe), then **Add**.
3. Resend shows a short list of records (TXT and MX). Leave this page open.

## 3. Add the records to your DNS

1. Sign in where your domain's DNS is managed.
2. Add each record **exactly** as Resend shows it: the type, the name and the value. Copy and paste; don't retype.
3. Optional but recommended: add a DMARC record, if your domain doesn't have one already. Resend's page explains it.
4. Back in Resend, click **Verify DNS records**. It can take from a few minutes to a day. Resend emails you when it's done.

## 4. Make a key that can only send

1. In Resend open **API keys**, then **Create API key**.
2. Name it `ACED production`, choose **Sending access** and pick only the domain from step 2.
3. Copy the key. It's shown once. **Don't put it in an email, a chat or a file.**

## 5. Put both in Netlify

In Netlify open **Site configuration**, then **Environment variables**. For **Production**:

- `RESEND_API_KEY`: the key from step 4.
- `MAIL_FROM`: the name and address, written like this: `ACED Attendance <attendance@notify.yourdomain>` (with your real address).
- `ALLOWED_EMAIL_DOMAIN`: your staff's email domain, if it isn't set already. Only addresses on it can be invited.

For deploy previews, either leave email off (invitations then show the link to copy instead) or
use a separate test key. Never use the production key for previews.

## 6. Check it

After the next production deploy, invite yourself from **Admin, People, Invite**. The email
should come from your address within a minute and not land in junk. If it doesn't arrive,
check Resend's **Emails** page, which shows each message and why it failed.

Tell your developer when it works, and it comes off the launch list.
