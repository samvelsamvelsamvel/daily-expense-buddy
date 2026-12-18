# 💸 Daily Expense Buddy — multi-user version

A simple daily expense tracker that **other people can also use, with their own
private data**. Everyone signs up with their own email and password, and each
person can only see their own expenses. Nobody can see anyone else's.

## What the app does

- Sign up, sign in, sign out (email + password)
- Add, edit, and delete expenses: amount in ₹, category
  (Food, Bus, Recharge, Fun, Other), optional note, date
- Home screen: today's total, this week's total, category-wise totals
- Daily limit (starts at ₹300, each user can change their own)
  with "how much is left" / "over limit" shown clearly
- Expenses grouped by day, mobile-friendly, simple language

## Tech stack

| Part | Tool | Why |
|---|---|---|
| Frontend | React + Vite (JavaScript) | The screens people see |
| Login + database | Supabase (Auth + Postgres) | Accounts and saved data |
| Privacy | Supabase Row Level Security (RLS) | Each user only touches their own rows |
| Hosting | Vercel | Puts the website online with a public link |

You need accounts on **Supabase** and **Vercel** to publish this live.
Both have free tiers you can start with — check their current pricing pages
before signing up, and don't enter payment details unless you decide to.

---

## Step 1 — Set up Supabase (login + database)

1. Go to [supabase.com](https://supabase.com) and create an account.
2. Click **New project**, give it a name like `daily-expense-buddy`,
   choose a strong database password (save it somewhere safe), and create it.
   Wait a minute or two for the project to finish setting up.
3. In the left sidebar, open **SQL Editor** → **New query**.
4. Open the file `supabase/schema.sql` from this project, copy **all** of it,
   paste it into the SQL Editor, and click **Run**.
   - This creates two tables (`expenses` and `user_settings`) and turns on
     Row Level Security with policies so users only access their own rows.
   - It is safe to run again later; it will not delete your data.
5. Find your keys: **Project Settings → API**. You need two values:
   - **Project URL** → this is `VITE_SUPABASE_URL`
   - **anon / publishable key** → this is `VITE_SUPABASE_ANON_KEY`
   - ⚠️ Do **not** use the `service_role` key anywhere in this app.
     See "Security notes" below.
6. Auth redirect settings: go to **Authentication → URL Configuration**.
   - **Site URL**: for now use `http://localhost:5173`
     (you will change this to your Vercel link after deploying).
   - **Redirect URLs**: add both
     - `http://localhost:5173`
     - your future Vercel URL, e.g. `https://daily-expense-buddy.vercel.app`
       (add it after Step 3, then come back here)
   - These settings make email confirmation links send people back to
     the right place.
7. Optional but recommended: **Authentication → Providers → Email**.
   Keep **Confirm email** ON so people verify their email when signing up.
   The app already shows a friendly "check your email" message in that case.

## Step 2 — Run it on your computer

You need [Node.js](https://nodejs.org) installed (the LTS version is fine).

```bash
# 1. Open a terminal inside this project folder, then:
npm install

# 2. Create your .env file from the example:
cp .env.example .env
#    Now open .env and paste your real Supabase URL + anon key.

# 3. Start the app:
npm run dev
```

Open the link it prints (usually `http://localhost:5173`).
Create an account, confirm your email if asked, sign in, and add an expense.
Refresh the page — your expense should still be there. 🎉

> If you see the "Almost there — setup" screen instead, your `.env` values
> are missing or still contain the placeholder text. Fix `.env` and restart
> `npm run dev`. (Vite only reads `.env` when it starts.)

## Step 3 — Publish it on Vercel (public link)

First, put the code on GitHub (you already have an account):

```bash
git init
git add .
git commit -m "Daily Expense Buddy multi-user"
# Create a new empty repo on github.com, then:
git remote add origin https://github.com/YOUR-USERNAME/daily-expense-buddy.git
git branch -M main
git push -u origin main
```

`.env` is in `.gitignore`, so your keys will **not** be uploaded. Good.

Then deploy:

1. Go to [vercel.com](https://vercel.com), sign up (you can use your
   GitHub account to sign in).
2. Click **Add New → Project** and import your `daily-expense-buddy` repo.
3. Vercel should detect Vite automatically:
   - Build command: `npm run build`
   - Output directory: `dist`
4. **Before clicking Deploy**, open **Environment Variables** and add both:
   - `VITE_SUPABASE_URL` = your Supabase project URL
   - `VITE_SUPABASE_ANON_KEY` = your Supabase anon/publishable key
5. Click **Deploy** and wait for it to finish. You will get a public link
   like `https://daily-expense-buddy.vercel.app`. That is the link you share.
6. Go back to Supabase → **Authentication → URL Configuration** and:
   - Set **Site URL** to your Vercel link.
   - Add your Vercel link to **Redirect URLs** (keep localhost too).
7. If you ever change environment variables in Vercel later, you must
   **redeploy** for the change to take effect:
   Vercel → your project → **Deployments** → ⋯ → **Redeploy**.

That's it — anyone with the link can create their own account and use it,
and everyone's expenses stay private to them.

---

## How to test privacy with two accounts (important!)

Do this once before sharing the link widely:

1. Sign up as **User A** (your email), add an expense, e.g. ₹40 Bus.
2. Sign out. Sign up as **User B** (a second email you control),
   confirm the email, and sign in.
3. User B should see an **empty** list — no sign of User A's ₹40.
4. Add a different expense as User B, sign out, sign back in as User A.
5. User A should see only their own expense, not User B's.
6. Also check the daily limit: change it as one user and confirm the
   other user's limit did not change.

If all of that holds, privacy is working. It works because of the RLS
policies in `supabase/schema.sql`: every row has a `user_id`, and the
database itself rejects any request where `auth.uid() ≠ user_id` —
even if someone tries to cheat from the browser console.

## Security notes

- **The anon/publishable key is meant to be public.** It only identifies
  your Supabase project. Your data is protected by Row Level Security,
  not by hiding this key. That is why it is safe in `.env` / Vercel env vars
  for a frontend app like this.
- **Never share or use the `service_role` key in frontend code.**
  That key bypasses Row Level Security completely. It belongs only on a
  private server, which this app does not have or need.
- Never commit your real `.env` file to GitHub. `.gitignore` already
  blocks it — keep it that way.
- Passwords are handled by Supabase Auth; this app never sees or stores
  them directly.
- Before a big public launch, also read Supabase's and Vercel's own
  guidance on rate limits, email sending limits, and backups, and consider
  adding a simple privacy policy page for your users.

## Common errors / troubleshooting

| Problem | Likely cause & fix |
|---|---|
| "Almost there — setup" screen | `.env` missing/placeholder values, or you didn't restart `npm run dev` after editing `.env`. On Vercel: env vars missing → add them and redeploy. |
| Sign-up works but sign-in says "Email not confirmed" | Confirmation email not clicked yet. Check spam folder. Also check Supabase → Authentication → URL Configuration has the right Site URL / Redirect URLs. |
| Confirmation link opens localhost (or the wrong site) | Site URL / Redirect URLs in Supabase still point to the old address. Update them to your Vercel link. |
| "relation \"public.expenses\" does not exist" | `supabase/schema.sql` was not run (or run in a different project). Run it in the SQL Editor of the same project your `.env` points to. |
| Expenses save locally but not on Vercel (or vice versa) | Different env vars in the two places — check they point to the same Supabase project. Redeploy after changing Vercel env vars. |
| "new row violates row-level security policy" | The row's `user_id` doesn't match the signed-in user. In this app that should not happen; if it does, sign out/in and check you ran the latest `schema.sql`. |
| Blank page after deploy | Check Vercel build logs; usually a missing env var or a build error. Run `npm run build` locally to reproduce. |
| Emails not arriving | Free-tier email limits / spam folder. Check Supabase → Authentication → Logs. For a real launch, set up custom SMTP in Supabase. |

## Project structure

```
daily-expense-buddy-multiuser/
├── index.html
├── package.json
├── vite.config.js
├── .env.example          # copy to .env, fill in your Supabase values
├── supabase/
│   └── schema.sql        # tables + Row Level Security policies
└── src/
    ├── main.jsx
    ├── App.jsx           # auth screens + expense home screen
    ├── supabaseClient.js # Supabase connection (anon key only)
    └── styles.css
```

## Ideas for later (not in version 1)

- Google sign-in (Supabase Auth supports it)
- Monthly totals and a simple chart
- Export expenses to CSV
- Categories you can customise
- A Java Spring Boot backend version, for learning full-stack the Java way
