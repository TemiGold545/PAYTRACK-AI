# PAYTRACK AI

Responsive dark-first SaaS starter for invoice, customer, payment and AI-assisted business finance workflows.

## Stack
- Frontend: HTML, CSS, vanilla JavaScript
- Authentication and database: Supabase
- API: FastAPI (Python)
- AI: OpenRouter API called only from the backend (model is configurable)
- Planned payments: Stripe (checkout and signed webhook activation must be completed before live billing)
- Deployment: Render static site + Render web service, or another static host

## Important scope
This is a working foundation/MVP scaffold, not a completed production accounting system. It includes authentication, workspace bootstrap, customer and invoice creation/listing, payment recording, dashboard totals, and an AI assistant endpoint. Stripe subscription checkout, signed webhook handling, automated email/SMS, gateway settlement, PDF generation, advanced reports, team invitations and accounting integrations are not yet production-complete. Do not accept live subscription payments until Stripe checkout, webhook verification, subscription activation/cancellation and renewal handling have been implemented and tested.

## 1. Create Supabase project
1. Create a project at https://supabase.com.
2. Open SQL Editor and run `supabase/schema.sql`.
3. In Authentication > URL Configuration, add your deployed frontend URL to Site URL and Redirect URLs.
4. Copy the Project URL and anon/public key.

## 2. Configure frontend
Edit `frontend.js` and replace:
- `YOUR_SUPABASE_URL`
- `YOUR_SUPABASE_ANON_KEY`

The anon key is intended for browser use. Never put the Supabase service-role key in frontend code.

## 3. Run locally
The frontend can be opened with a local static server, for example:
```bash
python -m http.server 5500
```
Then visit http://localhost:5500.

## 4. Run the API locally
```bash
cd backend
python -m venv .venv
# Windows: .venv\Scripts\activate
# macOS/Linux: source .venv/bin/activate
pip install -r requirements.txt
copy .env.example .env   # Windows
# cp .env.example .env   # macOS/Linux
uvicorn main:app --reload --port 8000
```
Set `OPENROUTER_API_KEY` and `OPENROUTER_MODEL` in `backend/.env`. The default model setting is `openrouter/free`; check OpenRouter for currently available free models and their rate limits. Never commit `.env`.

## 5. Deploy
### Frontend
Deploy the repository root as a Render Static Site:
- Build command: leave blank
- Publish directory: `.`
- Add rewrite rule `/*` -> `/index.html` if your host requires SPA fallback (this starter is a single-page static app).

### Backend
Create a Render Web Service:
- Root directory: `backend`
- Build command: `pip install -r requirements.txt`
- Start command: `uvicorn main:app --host 0.0.0.0 --port $PORT`
- Environment variables:
  - `OPENROUTER_API_KEY` = your private OpenRouter key
  - `OPENROUTER_MODEL` = `openrouter/free` or another model ID available to your account
  - `OPENROUTER_SITE_URL` = your deployed frontend URL
  - `OPENROUTER_APP_NAME` = `PAYTRACK AI`
  - `FRONTEND_ORIGIN` = deployed frontend URL
  - `SUPABASE_URL` = your Supabase project URL
  - `SUPABASE_ANON_KEY` = your Supabase anon/public key

### API authentication note
The included `/api/ai/assist` endpoint validates the caller Supabase access token through Supabase Auth. It does not currently fetch private business records. Before adding invoice/customer context to AI requests, enforce workspace membership server-side and send only the minimum necessary data. Add rate limiting and per-plan usage limits before public launch.

## Security checklist before public launch
- Enable email confirmation in Supabase.
- Configure exact redirect URLs and CORS origins.
- Keep service-role keys and AI keys server-side.
- Review RLS policies in `supabase/schema.sql`.
- Add Supabase JWT verification to backend before connecting AI to private customer data.
- Add rate limiting, abuse controls, logging and backups.
- Test that User A cannot read or modify User B's records.
- Use payment provider webhooks and server-side signature verification; never trust browser payment-success messages.
- Add privacy policy, terms, support contact and data deletion flow.
- Obtain appropriate professional review before presenting reports as tax/accounting advice.

## Current database model
Users can belong to multiple businesses through `business_members`. All customer, invoice, invoice-item, payment and expense records are scoped to a business. RLS requires active membership. The first signed-in user is offered a new workspace during onboarding.

## Suggested next milestones
1. Replace temporary AI header authentication with Supabase JWT verification.
2. Add secure PDF invoice generation.
3. Add recurring invoices and scheduled reminders.
4. Complete Stripe Checkout, signed webhook verification, renewals, cancellations and server-side subscription activation.
5. Test subscription entitlements and AI-point allowances end-to-end.
6. Add team invitations and granular role permissions.


## AI point allowances

- Free: 5 AI points total (one-time allowance).
- Starter: 50 AI points per paid billing period.
- Pro: 100 AI points per paid billing period.
- Business: 1,000 AI points per paid billing period.
- One successful AI assistant request costs 1 point.

Point checks and deductions happen on the backend through the `change_ai_usage` Supabase RPC; browser code cannot change balances. A failed AI-provider request returns its reserved point. Paid plans count only while the subscription status is `active`, and paid-plan points reset at the start of each calendar month while the subscription remains active, including annual subscriptions. Your payment webhook must set the subscription to `active` and update `current_period_start` / `current_period_end` only after the payment provider confirms payment. Do not activate a paid plan based on a browser redirect or client-side success message.


## OpenRouter setup

1. Create an OpenRouter account and an API key.
2. Add `OPENROUTER_API_KEY` to Render as a secret environment variable.
3. Set `OPENROUTER_MODEL` to `openrouter/free` to request a free model where available, or select a specific model ID from OpenRouter. Free models have provider and gateway rate limits and are not guaranteed to be continuously available.
4. Keep the key out of browser code, GitHub commits and chat messages.

## Subscription prices and AI points

| Plan | Monthly | Annual | AI points |
|---|---:|---:|---:|
| Free | $0 | $0 | 5 total, one-time |
| Starter | $9 | $90 | 50 per billing month |
| Pro | $19 | $190 | 100 per billing month |
| Business | $39 | $390 | 1,000 per billing month |

One successful AI assistant request consumes one point. The Supabase function enforces the allowance server-side. Paid plans must only become active after a verified Stripe webhook updates the subscription row. Stripe environment placeholders are included, but the actual checkout and webhook implementation is not yet active in this starter.
