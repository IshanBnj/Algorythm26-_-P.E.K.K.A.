# FreelanceFlow

Freelance Project & Milestone Management. Clients publish, freelancers propose, accepted work is split into milestones, deliverables are reviewed, and payment status flips to **Released** (simulated — no real money).

## A) Run locally

### Node.js
1. `npm install`
2. `cp .env.example .env` and edit if your MySQL password/port differ
3. Ensure MySQL is running (only one process on port 3306)
4. `npm run dev`
5. Open http://localhost:3000

The schema auto-installs on first boot. Demo accounts:

- **Client:** `priya@demo.flow` / `Demo1234!` (button: “Demo Client”)
- **Freelancer:** `shuvam@demo.flow` / `Demo1234!` (button: “Demo Freelancer”)

### Top freelancer photos (optional)
The landing page’s “Top Talent” section pulls `public/avatars/shuvam.jpg` and `public/avatars/soumyadeep.jpg` if present, else falls back to lime initials. Drop your two photos there (compressed to <200 KB) — this is a local-only asset and is not uploaded to the DB.

## B) Aiven MySQL
1. Create a free MySQL service on Aiven
2. Copy the **Service URI** (e.g. `mysql://avnadmin:PASSWORD@HOST:PORT/defaultdb?ssl-mode=REQUIRED`)
3. Download the CA cert (Service → Overview → “CA certificate”)
4. Paste the URI into `DATABASE_URL` and the CA contents into `DB_SSL_CA` on Render. If you skip the CA, `DB_SSL=true` will use `rejectUnauthorized: false` (encrypted but not cert-verified) — acceptable for a hackathon demo.

## C) Deploy to Render
1. Push the repo to GitHub
2. New → Blueprint → connect repo → the `render.yaml` is auto-detected
3. Set the secret env vars:
   - `DATABASE_URL`
   - `DB_SSL_CA`
   - `JWT_SECRET` (long random string)
4. Deploy → wait for the green dot → open `/api/health`

## D) Troubleshooting
- **Cold start.** Free Render sleeps after 15 min idle; the first request can take ~60 s. Optionally use a free uptime pinger hitting `/api/health` every 10 min.
- **“Unknown database.”** First boot only creates the DB when `DB_HOST` is local. On Aiven the DB (`defaultdb`) already exists.
- **SSL errors.** Set `DB_SSL=true` and either supply `DB_SSL_CA` or accept unverified (`rejectUnauthorized: false`).
- **“Too many connections.”** Free Aiven plans cap connections. FreelanceFlow uses a pool max of 5 — do not increase it.
- **502 / 504.** The service is asleep; retry after ~60 s.

## Known limitations
- No password-reset email flow (no email service on the free tier).
- Payments are simulated labels only — no gateway, no currency transfer.
- Roles are permanent after signup.

## API base URL
Client builds `API_BASE` from `document.baseURI` — safe at `/`, `/subfolder/`, and `/index.html`. Never hard-coded.

## Sample flow (3-minute demo)
1. **Demo Client** logs in → opens “Brand Identity Package” → sees submitted milestone → **Approve**
2. Simulated payment flips to **Released**, milestone to **Approved**
3. **Demo Freelancer** logs in → sees notification, views earnings
4. Open any **Open** project → **Submit Proposal** → Client accepts → contract appears → both sign by typing their name → **Download contract PDF** → Milestone submission → rejection reason → resubmit → approval.