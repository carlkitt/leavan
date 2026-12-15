# Lea & Van: wedding invitation system

The invitation guests open, the dashboard the couple manage it from, and the private guest list that connects the two. Built to "Lea & Van wedding invitation system: full plan" and the five designed admin screens.

```
frontend/   Static pages, hosted on Vercel
  index.html                    the invitation: envelope, cover, sections, PIN box, reply
  invitation.css, invitation.js its design, and how it behaves
  assets/                       its artwork
  admin/                        the dashboard: sign in, dashboard, families, family, settings
  vercel.json                   sends /api/* on to the back end, and sets the security headers
backend/    Node.js + Express + MongoDB, hosted on Render
  server/                       the guest list service: PIN checks, replies, sign-in, lists, emails, backups
  scripts/                      seed, add-admin, backup, restore
  test/                         the plan's test checklist, automated
render.yaml                     Render's set-up for the back end
```

Guests only ever see the Vercel address. Vercel passes every `/api/...` request on to Render, so to the browser it is all one site: no cross-site cookies, and the Render address appears nowhere a guest can see.

## Run it on your own computer

You need Node.js 22 or newer and MongoDB running locally.

```
cd backend
npm install
copy .env.example .env        (macOS/Linux: cp .env.example .env)
```

In `.env`, put an email address in `OWNER_EMAILS` (any address works for local sign-in), then:

```
npm run seed                  six made-up families, with PINs printed for you
npm start
```

- Invitation: http://localhost:3000 (open the envelope, choose RSVP and try PIN `204 816`)
- Dashboard: http://localhost:3000/admin (use "Local sign-in" with the email from `OWNER_EMAILS`)

On your computer the back end also serves the `frontend` folder, so one command runs everything. `npm run dev` restarts the server when a back-end file changes.

`npm test` runs the checks against a throwaway database whose name starts with `leavan_test_`. It never touches the `leavan` database or any other.

## Put it online

Do these in order. Each later step needs something from the one before.

### 1. The database: MongoDB Atlas

Render does not host MongoDB, so the guest list lives in MongoDB Atlas (the free tier is enough for a wedding).

1. Create a free cluster and a database user with a password.
2. Under Network Access, allow connections from Render. The simple way is "allow access from anywhere"; the stricter way is to add the outbound addresses Render shows for your service.
3. Copy the connection string and add the database name before the `?`:
   `mongodb+srv://USER:PASSWORD@cluster0.xxxxx.mongodb.net/leavan?retryWrites=true&w=majority`

### 2. The back end: Render

1. Push this repository to GitHub.
2. In Render choose New > Blueprint and pick the repository. `render.yaml` sets the folder (`backend`), the commands and the health check, and makes `SECRET_KEY` and `CRON_SECRET` for you.
3. Fill in the values Render asks for:

| Name | Value |
| --- | --- |
| `MONGODB_URI` | The Atlas connection string from step 1 |
| `PUBLIC_URL` | The address guests will open: your Vercel address (step 3), later your own domain. No slash at the end |
| `OWNER_EMAILS` | Lea's and Van's Google email addresses, separated by a comma |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | From step 4 |
| `WEDDING_DATE` | `YYYY-MM-DD`. A PIN is never made from this date |
| `TIMEZONE` | For example `Asia/Manila`. Decides when the deadline day ends |
| `SMTP_URL`, `MAIL_FROM` | Optional, for emails to the Owners. For example `smtps://user:password@smtp.example.com:465` |

You will not know `PUBLIC_URL` until Vercel gives you an address. Put a placeholder in, then correct it after step 3.

4. When it is live, open `https://YOUR-SERVICE.onrender.com/api/health`. It should answer `{"ok":true}`.

Setting it up by hand instead of with the Blueprint: Web Service, Root Directory `backend`, Build Command `npm ci --omit=dev`, Start Command `npm start`, Health Check Path `/api/health`, and the variables above plus `NODE_ENV=production`, `SERVE_FRONTEND=false`, `TRUST_PROXY=true` and a long random `SECRET_KEY`.

### 3. The front end: Vercel

1. In `frontend/vercel.json`, replace `YOUR-RENDER-SERVICE.onrender.com` with your Render address, and push.
2. In Vercel choose Add New > Project and import the repository. Set **Root Directory** to `frontend`. Framework preset: Other. No build command.
3. Deploy. Copy the address Vercel gives you into `PUBLIC_URL` on Render (Render restarts by itself).
4. For the couple's own domain, add it to the Vercel project, then change `PUBLIC_URL` on Render and the redirect address in Google (step 4) to match.

Until `vercel.json` points at the real Render address, the invitation shows "We could not reach the invitation just now" when a PIN is entered.

### 4. Sign-in: Google

1. In Google Cloud Console create a project, then APIs & Services > OAuth consent screen (External). While it is in "Testing", add each admin's email as a test user, or publish the app.
2. Credentials > Create credentials > OAuth client ID > Web application.
3. Authorised redirect URI: `PUBLIC_URL` followed by `/api/admin/auth/google/callback`, for example `https://leaandvan.vercel.app/api/admin/auth/google/callback`. Add `http://localhost:3000/api/admin/auth/google/callback` too if you want Google sign-in on your own computer.
4. Put the client ID and secret into `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` on Render.

Only the emails on the approved list get in. The Owners in `OWNER_EMAILS` are added when the server starts; they add Helpers in Settings. Anyone else sees "This account does not have access."

### 5. Check it

- Open the Vercel address, choose RSVP, enter a wrong PIN: you should see "That PIN does not match an invitation."
- Open `/admin`, sign in with Google, add a family, copy its PIN, and open it on the invitation.
- In Settings, read the last line: "the server sees this device at ...". See "Wrong-try limits" below.

### What to know about Render's free plan

- **It sleeps.** After about 15 minutes without visitors the server stops, and the next request waits while it starts, sometimes most of a minute. The invitation knocks on the server the moment the page opens, so it is normally awake by the time a guest reaches the PIN box. A paid instance does not sleep.
- **The evening work needs the server awake.** The summary email, the daily backup and the clean-up of removed families run at `EVENING_HOUR`. If the server slept through the evening, they run as soon as it next wakes. To have them on time, point any free scheduler at it once each evening: `POST https://YOUR-SERVICE.onrender.com/api/jobs/evening` with the header `Authorization: Bearer <CRON_SECRET>`.
- **Its disk does not last.** That is why backups are kept in the database, not in files (see Backups).
- **Email.** Some hosts block the usual mail ports on free plans. If no email arrives, check the Render log for `[mail]` lines and try your mail provider's alternative port.

## Putting in the real content

The names, the date and the place are in. The rest still shows placeholders. In `frontend/index.html`:

- **The cover artwork must be replaced before guests see it.** `frontend/assets/cover.webp` is a stock site's preview with its "dreamstime" watermark across the middle. Buy the picture (or choose another), save it under the same name in the same proportions (505 by 900, or larger), and both the envelope and the cover use it.
- Wording: the formal invitation text, parents' names, the story, the ceremony and reception cards, the schedule times, and the five Good to know answers. Search for "Your", "PARENTS", "Venue name", "Time", "Sample times" and "Chapter one".
- Maps: the two "View map" buttons open Google Maps at no particular place. Put each venue's own link in its `href`.
- Pictures: save them in `frontend/assets/` and put an `<img src="/assets/your-file.webp" alt="Who or what it shows">` in place of the words "Your portrait", "Your photo" and "Photo". They are cropped to fit; the gallery shows the whole picture when it is tapped.
- If the date or time changes: the countdown counts to `data-date` on the countdown section, and the date is also written on the cover, above the countdown and at the foot of the page.
- Link preview: add the `og:image` line shown in the `<head>`.
- The music is still the built-in music box (Pachelbel's Canon, public domain). Playing the couple's own song needs an audio file they have the right to use.

A link that ends in `#reply` skips the envelope and goes straight to the PIN box.

Also set, in the dashboard's Settings: the reply deadline, the contact person guests are told to message, and the wording of the invitation message.

## How it behaves

**The invitation can ask the back end only two things.** "Open invitation" sends the six digits a guest typed and gets back that one family's card: first names, seats, personal line, their reply if any, and whether replies are open. "Send reply" sends the PIN, the number attending and the names. A wrong PIN gets only "no match". The page never receives the list, a surname or anyone's PIN. (It also knocks on `/api/health` to wake a sleeping server; that asks for nothing.)

**PINs** are six digits, made when a family is saved. Never a run, a repeat or the wedding date, never starting with 0 (spreadsheets drop leading zeros), and never one slip away from another family's PIN, so a mistyped PIN cannot open somebody else's card.

**Wrong tries are limited on the server**, so reloading the page changes nothing:

| Limit | What happens |
| --- | --- |
| 5 wrong tries from one device | That device waits one minute |
| 15 wrong tries against one family's PIN in an hour | That PIN locks until an admin unlocks it, and it appears under Needs attention |
| 100 wrong tries from everywhere in 10 minutes | Every check goes through one at a time with a pause between, and the Owners are emailed |

A wrong PIN matches nobody, so "against one family's PIN" needs a rule: a try counts against a family when it is one slip from their PIN (one digit different, or two neighbouring digits swapped).

**Replies.** The newest reply counts; every reply is kept in the family's history. A count can never exceed the family's seats, and each person attending needs a first and last name. Replies from the invitation stop at the end of the deadline day (in `TIMEZONE`) or when an Owner switches them off. Admins can still enter replies.

**Roles are enforced by the server.** Helpers can do everything except remove or restore families, open Settings, manage admins and open the PIN list. Sign-in ends after 30 minutes without activity; the dashboard refreshing by itself does not count as activity.

**Uploading a list** takes a spreadsheet saved as CSV with the columns Family, Names and Seats. Excel's own `.xlsx` format is not read: use Save As > CSV. Nothing is saved until you have seen the preview.

**Downloads** are CSV files that open in Excel and Google Sheets. PINs appear only in the PIN list, which only Owners can open.

### Wrong-try limits

The five-tries limit needs each guest's own internet address. Requests reach Render through Vercel, so the back end reads the address Vercel passes on; that is what `TRUST_PROXY=true` does.

To check it, sign in as an Owner and read the last line of Settings: "the server sees this device at ...". It should be your own public address (search "what is my IP" to compare). If it shows the same address for everyone, or an address starting with `10.`, guests would be sharing one limit: set `TRUST_PROXY` to the number of proxies in between (try `2`, then `3`) and check again.

One thing to keep in mind: the Render address itself is public to anyone who learns it, and a request sent straight to it can claim any address. That is why the third limit exists, which does not depend on addresses at all. Keep the repository private if you can, since `frontend/vercel.json` names the Render address.

### Backups

Every evening the server keeps a backup of the guest list (families, replies, history, settings, admins) in the database, and keeps 30 days of them. This protects against mistakes, such as a wrong upload or a family removed and purged. It does not protect against losing the database itself, so pull a copy to your computer now and then:

```
cd backend
npm run backup                          makes a backup and writes a copy to backend/backups/
npm run restore                         lists the backups kept in the database
npm run restore -- 2026-12-09 --yes     puts the list back as it was that day
```

Run these with `MONGODB_URI` in `.env` pointing at the live database. A restore replaces everything saved since that backup.

## Commands

Run from `backend/`.

| Command | What it does |
| --- | --- |
| `npm start` | Starts the server |
| `npm run dev` | The same, restarting when a file changes |
| `npm test` | Runs the checks against a throwaway database |
| `npm run seed` | Adds six example families, only if the list is empty |
| `npm run add-admin -- email "Name" owner` | Approves a Google account as `owner` or `helper` |
| `npm run backup`, `npm run restore` | See Backups |
