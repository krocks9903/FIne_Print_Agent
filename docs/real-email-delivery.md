# Sending real FinePrint reminder emails (demo integration)

This feature uses the Resend transactional email API. It never accepts an arbitrary
recipient from the browser: only the **opt-in address configured on the server**
receives emails. Never commit `.env.local` or an API key.

## Server configuration

Create a Resend account, obtain a sending API key, and choose a valid sender.
For initial Resend testing, `onboarding@resend.dev` can generally send only to
the email associated with your Resend account. For other recipients, verify a
domain with Resend and use a sender at that domain.

Add to `apps/web/.env.local` (replace the examples):

```dotenv
RESEND_API_KEY=re_your_key_here
FINEPRINT_EMAIL_FROM=FinePrint <onboarding@resend.dev>
FINEPRINT_EMAIL_TO=the_email_you_own@example.com
CRON_SECRET=long_random_private_secret
FINEPRINT_ENABLE_DUE_EMAILS=false
```

Restart the dev server after changing environment variables. Never paste your
API keys into chat or screenshots.

## Local demonstration

1. Run `npm test` (builds workspaces), `npm run typecheck`, and `npm run build`.
2. Run `MODEL_PROVIDER=mock npm run dev`.
3. Go to `/mailbox`. The **Send real test email** button appears if configured.
4. Click the button once. Check the configured recipient's inbox/spam folder.
5. The API returns an email-provider message ID; it does not send to arbitrary users.

Test sending is intentionally disabled in production and is rate limited to
one attempt per minute per Node process.

## Scheduled sending (requires additional infrastructure)

`GET /api/reminders/dispatch` is protected by `Authorization: Bearer $CRON_SECRET`
and disabled unless `FINEPRINT_ENABLE_DUE_EMAILS=true`.
It checks the stored calendar events **due today in UTC** and sends reminders
to the same fixed recipient. Resend idempotency keys suppress duplicate emails
within its 24-hour idempotency window.

Manual local smoke-test (only after you opt in and understand emails will send):

```bash
curl -H "Authorization: Bearer $CRON_SECRET" http://localhost:3000/api/reminders/dispatch
```

**Important: not production-ready scheduling.** FinePrint's current local
JSON mailbox does not persist reliably across stateless/serverless instances,
so it is not a durable queue. Before production rollout, move scheduled
records, confirmed recipient consent, delivery receipts, and retry state to
Supabase or another transactional database. Schedule this secured endpoint with
Vercel Cron (or another job runner) only *after* durable storage is in place.
It should not send private contract quotations through the email provider.

## Privacy and security

- No arbitrary recipient addresses in public requests.
- No private quote/page body in outgoing emails; only a redacted event title/date.
- Provider API key stays on the server.
- Test button works only on localhost with `NODE_ENV=development`.
- Scheduled route requires a server-side secret and explicit feature toggle.
- This demo is single-recipient; user accounts, recipient verification,
  unsubscribing, retries and durable storage are needed for a public service.
