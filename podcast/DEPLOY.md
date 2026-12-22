# Putting the podcast online

You need: your Cloudflare account (the one that already holds deeley.org), and your GitHub repository. Nothing here needs a terminal. Steps 1 to 3 and 5 are yours, because they need your Cloudflare login. Step 4 is one button in GitHub.

## 1. Switch on R2 (one time)

Cloudflare dashboard → **R2 Object Storage**. If it asks you to enable R2, do so. It needs a payment method on file, but the free allowance (10 GB, no charge for downloads) covers a long time. Nothing is created yet.

## 2. Check the Cloudflare token can create databases and storage

The deploy uses the repository secret `CLOUDFLARE_API` (or `CLOUDFLARE_API_TOKEN`) you already set up for the other apps. The podcast needs two more permissions on it:

Dashboard → My Profile → **API Tokens** → edit that token → add

- Account → **D1** → Edit
- Account → **Workers R2 Storage** → Edit

Save. The token value does not change, so you do not need to touch GitHub.

## 3. Deploy

GitHub → **Actions** → **Deploy Cloudflare Workers** → **Run workflow** → choose `podcast` → Run.

It runs the tests, creates the `podcast-db` database and the `podcast-media` bucket if they are missing, sets up the tables, deploys the Worker, and adds `podcast.deeley.org` to your DNS and certificate automatically. The last steps check the feed and the home page, and fail loudly if `/admin` were open to the public.

If the smoke test says the site did not answer, wait three minutes (a new address takes a moment to appear) and run it again; it is safe to repeat.

When it finishes, https://podcast.deeley.org shows the site and https://podcast.deeley.org/feed.xml serves a valid, empty feed. **/admin is locked** ("Admin is locked") until step 4, on purpose.

## 4. Turn on the login (Cloudflare Access)

Cloudflare dashboard → **Zero Trust**. (First time: pick a team name, for example `alexdeeley`, and the Free plan.)

1. **Access → Applications → Add an application → Self-hosted.**
2. Name: `Podcast admin`. Session duration: 1 month is fine for your own phone.
3. Add **two** public hostnames (destinations), both on `podcast.deeley.org`:
   - path `admin`
   - path `api/admin`

   Do not protect the whole domain, `/feed.xml`, `/audio/` or `/artwork/`. Podcast apps must reach those without logging in.
4. Add a policy: **Allow**, include **Emails** = your email address. Save the application.
5. Open the application again and copy its **Application Audience (AUD) Tag**. Your **team domain** is on Zero Trust → Settings → Custom pages, or in the sign-in address: `https://<team>.cloudflareaccess.com`.

Now give those to GitHub: repository → Settings → Secrets and variables → Actions → **Variables** tab → New repository variable:

| Name | Value |
|---|---|
| `PODCAST_ACCESS_TEAM_DOMAIN` | for example `alexdeeley.cloudflareaccess.com` |
| `PODCAST_ACCESS_AUD` | the AUD tag you copied |
| `PODCAST_ADMIN_EMAILS` | optional: your email, to allow only that address even if the Access policy is later widened |

Run the **Deploy Cloudflare Workers** action with `podcast` again. Then open https://podcast.deeley.org/admin on your iPhone, sign in with the one-time code Cloudflare emails you, and Add to Home Screen if you like.

If you see "Your Access session is not valid", the AUD tag or team domain is mistyped. If you see "Admin is locked", one of the variables is empty.

## 5. First-time checklist (about ten minutes)

1. **Show** tab: upload the cover (square, 3000 × 3000 ideal), check the name, description and categories, and add a **contact email**. Apple and Spotify email a code to it.
2. **Upload** tab: pick an MP3 (the iPhone Files picker works), watch the upload finish, add a title and description, then **Save draft**, then **Preview**.
3. **Publish now**. All five steps should tick. Open the public page and press play.
4. **Distribution** tab → **Validate feed**. It should say the feed is valid.
5. Unpublish and delete the test episode, or keep it as episode one.

## 6. Tell Apple and Spotify (once)

Each reads your feed address, https://podcast.deeley.org/feed.xml, and then checks it on their own schedule. A new episode can take from minutes to a few hours to appear in their apps; being in the feed does not mean it is there yet.

- **Apple Podcasts:** podcastsconnect.apple.com → Add a show → paste the feed address. Review usually takes a few days.
- **Spotify:** creators.spotify.com → add your podcast → paste the feed address → enter the code emailed to your contact address.

When each approves the show, paste its listing address on the **Distribution** tab. The Apple and Spotify buttons then appear on the public site.

## Everyday use

Upload → fill in → Publish now (or pick a future date and time and press **Schedule**). A scheduled episode goes live by itself; the check runs every five minutes and the episode is also visible to the site and feed from the exact minute.

**Unpublish** hides an episode from the site and feed but keeps the audio online, so old links do not break. **Delete** asks you to type the episode's page address and never removes the audio unless you also choose that.

## Backups

The System tab has **Download backup now** (one file with every episode, setting and counter). A copy is also saved automatically in storage every night at 03:00 UTC (the newest 30 are kept). Audio and artwork stay in R2 and are not deleted by anything except the explicit delete-audio choice.

To rebuild after a disaster: redeploy (step 3), then restore the backup's rows into the new database with `wrangler d1 execute podcast-db --remote` or ask Claude Code to write the import. The audio is still in the bucket, so the episodes' `audio_key` values stay valid.

## Costs and limits

- **R2:** free up to 10 GB stored; downloads cost nothing.
- **Workers:** the Free plan allows 100,000 requests a day, and every audio request, feed check and page view is one. A small show fits. If the show grows (podcast apps fetch audio in several pieces, and directories poll the feed), move the account to Workers Paid ($5 a month), which raises this to 10 million requests a month.
- **File size:** up to 500 MB per MP3.

## Troubleshooting

| Symptom | Fix |
|---|---|
| Deploy fails at "Create or find the database and storage bucket" | Step 2 (token permissions) or step 1 (R2 not enabled). |
| `/admin` says "Admin is locked" | The two Access variables are not set, or you have not re-run the deploy since setting them. |
| `/admin` says "Your Access session is not valid" | Wrong AUD tag or team domain; or your email is not in `PODCAST_ADMIN_EMAILS`. |
| Upload stops partway | Press **Retry upload**. It continues from the last finished part, even after closing the page, if you pick the same file. |
| Publish stops at "Feed would be valid" | The message names what is missing, usually the show description, a category, or the episode description. |
| Apple says the feed has an error | Run **Validate feed**, fix what it lists, and resubmit. |
| Episode is in the feed but not in the app | The directories refresh on their own schedule. Wait, or in Apple Podcasts Connect use "Refresh feed". |
