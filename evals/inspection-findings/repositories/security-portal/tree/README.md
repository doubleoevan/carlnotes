# customer-portal

The customer portal: a signed-in customer's orders, invoices and attachments, public profiles, announcement comments,
and link previews. The API runs on Express over Postgres. Merchants embed the portal in their own sites.

A Python worker in `worker/` runs the queued link previews and supplier feed reads. The mail service sends the queued
emails.

`legacy/` is the old reports app, kept running until the portal has reports of its own.

```bash
npm install
cp .env.example .env
npm run build && npm start
npm run worker
```
