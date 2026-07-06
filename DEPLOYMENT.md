# Deployment Guide — Portfolio Platform

## 0. Security fix — do this first

`frontend/.env` was committed to git (commit `da2e6bb`) and contains real-looking
admin credentials and your Cloudinary details. This has already been partially
fixed in this update:
- `frontend/.gitignore` now excludes `.env`
- The file has been untracked (`git rm --cached`) so it won't be committed again

**You still need to do two things yourself:**

1. **Rotate the admin password immediately** — change it in your database (or
   via your own re-seed process) regardless of whether the GitHub repo is
   public or private. Committed credentials should always be treated as
   compromised.

2. **Purge it from git history** (untracking alone leaves it in old commits).
   From your repo root, with the [`git-filter-repo`](https://github.com/newren/git-filter-repo) tool installed:
   ```bash
   pip install git-filter-repo
   git filter-repo --path frontend/.env --invert-paths
   git push origin --force --all
   ```
   This rewrites history — coordinate with anyone else who has this repo cloned,
   since they'll need to re-clone afterward.

Also do a final check for any other secrets before your next push:
```bash
git log --all --oneline -- "**/.env" "**/.env.*"
```

---

## 1. Architecture for this deployment

| Piece | Service | Why |
|---|---|---|
| Frontend (React/Vite) | **Vercel** | Genuinely free tier, purpose-built for Vite SPAs, you already have an account |
| Backend (Express, Dockerized) | **Render** | See note below on Railway |
| Database | **MongoDB Atlas** (M0 free tier) | You already have an account |
| Redis | **Upstash** (free tier) | Serverless Redis, generous free allowance, works as a drop-in with `ioredis` |

**A note on Railway:** you mentioned already having a Railway account, but as of
now Railway no longer has a real indefinite free tier — new accounts get a
one-time $5 trial credit (30 days, requires a card on file), after which it's
$1–5/month minimum. Since you asked for free-tier-only, I've built this guide
around **Render** instead, which has a genuinely free (if slower-to-wake) Docker
web service tier. If you'd rather use your existing Railway account and accept
the small ongoing cost, the same `server/Dockerfile` works there unchanged —
just skip to §4 and substitute Railway's "Deploy from Dockerfile" flow.

---

## 2. MongoDB Atlas

You already have this — just need the connection string and network access:

1. Atlas dashboard → your cluster → **Connect** → **Drivers** → copy the
   `mongodb+srv://...` URI
2. **Network Access** → **Add IP Address** → **Allow Access from Anywhere**
   (`0.0.0.0/0`) — required since Render's outbound IPs aren't static on the
   free tier
3. Make sure the database user's password doesn't contain unescaped special
   characters (`@`, `:`, `/` need URL-encoding in the connection string)

---

## 3. Upstash Redis (new — free, no card required)

1. Sign up at [upstash.com](https://upstash.com) → **Create Database**
2. Choose the **Regional** free tier, pick a region close to your Render
   region (matching regions cuts latency)
3. Copy the **`rediss://` connection URL** shown on the database details page
   (note: `rediss://` with two S's — TLS-enabled, which `ioredis` supports
   natively)
4. This becomes your `REDIS_URL` env var

---

## 4. Backend — Render (Dockerized)

1. Push your (cleaned) repo to GitHub if you haven't already
2. Render dashboard → **New** → **Web Service** → connect your GitHub repo
3. Settings:
   - **Root Directory**: `server`
   - **Runtime**: Docker (Render auto-detects the `Dockerfile`)
   - **Instance Type**: Free
4. **Environment variables** — add every key from `server/.env.example`, with
   real production values:
   - `MONGODB_URI` — from step 2
   - `REDIS_URL` — from step 3
   - `JWT_ACCESS_SECRET` / `JWT_REFRESH_SECRET` — generate fresh random 64+ char
     strings for production (`openssl rand -hex 64`), don't reuse local dev
     secrets
   - `FRONTEND_URL` — you'll fill this in after step 5 (Vercel gives you the
     domain first)
   - `CLOUDINARY_*`, `RAZORPAY_*`, `SMTP_*`, `OWNER_EMAIL`, `IP_HASH_SALT` — your
     real production values
   - `NODE_ENV=production`, `PORT=5000` (Render sets its own `PORT` too, but
     your app already binds to `env.PORT` so this is just a documented default)
5. Deploy. Render will build the Docker image and give you a URL like
   `https://portfolio-backend-xxxx.onrender.com`

**Free tier caveat:** Render's free web services spin down after ~15 minutes
of inactivity and take 30–50 seconds to wake on the next request. Fine for a
personal portfolio; if that cold start bothers you, a cheap always-on paid
tier or Railway's Hobby plan removes it.

---

## 5. Frontend — Vercel

1. Vercel dashboard → **Add New Project** → import the same GitHub repo
2. Settings:
   - **Root Directory**: `frontend`
   - **Framework Preset**: Vite (auto-detected)
   - **Build Command**: `npm run build` (default)
   - **Output Directory**: `dist` (default)
3. **Environment variables**:
   - `VITE_API_URL` = your Render backend URL from step 4 (e.g.
     `https://portfolio-backend-xxxx.onrender.com`) — **no trailing slash**
   - `VITE_CLOUDINARY_CLOUD_NAME`, `VITE_CLOUDINARY_UPLOAD_PRESET`,
     `VITE_RESUME_URL` — your real values
4. Deploy. Vercel gives you a domain like `https://your-project.vercel.app`

---

## 6. Close the loop — update backend CORS

Now that you have the Vercel domain:

1. Back in Render → your backend service → **Environment** → update
   `FRONTEND_URL` to your Vercel domain (you can list more than one,
   comma-separated, e.g. `https://your-project.vercel.app,https://your-project-git-main.vercel.app`)
2. Redeploy the backend so the new CORS origin takes effect

---

## 7. Post-deploy checklist

- [ ] Visit the Vercel URL — public portfolio pages load and fetch data
- [ ] `/admin/login` works with your **rotated** password
- [ ] `/admin/api-explorer` loads the manifest and you can send a test `GET` request
- [ ] Browser devtools → no CORS errors in the console
- [ ] Razorpay dashboard → update the webhook URL to
      `https://your-backend.onrender.com/api/v1/payment/webhook`
- [ ] Contact form submission actually sends an email (SMTP creds working)
- [ ] Image upload (Cloudinary) works from the admin panel

---

## 8. Local development with Docker (optional, but handy)

The included `docker-compose.yml` spins up Mongo + Redis + backend + frontend
together, using local containers instead of Atlas/Upstash — useful for testing
changes before pushing:

```bash
docker compose up --build
```
- Frontend: http://localhost:5173
- Backend: http://localhost:5000
- Mongo/Redis run in disposable containers (data persists in named volumes
  between runs, `docker compose down -v` to wipe them)

This uses your existing `server/.env` for secrets but overrides `MONGODB_URI`
and `REDIS_URL` to point at the compose-internal containers — your real Atlas/
Upstash credentials are never touched by this.
