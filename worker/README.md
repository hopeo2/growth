# Growly automation worker

Python worker that polls the web app for queued jobs, runs
[InstaPy](https://github.com/InstaPy/InstaPy) against the requested Instagram
account, and streams activity back to the app.

```
web app (TanStack Start)  ──/api/worker/*──►  worker (this package)
        ▲                                          │
        └──────────── jobs / activity_logs ────────┘
                    (local Postgres)
```

The worker never talks to Postgres directly: everything goes through the
token-authenticated HTTP API at `/api/worker/{heartbeat,schedule,claim,progress,
events,complete,fail}`. Instagram credentials are decrypted locally with the
shared `CREDENTIALS_ENCRYPTION_KEY`.

## Layout

| File | Purpose |
| --- | --- |
| `__main__.py` | Poll loop: heartbeat → claim → run → complete/fail. |
| `config.py` | Reads environment (+ repo-root `.env`). |
| `crypto.py` | AES-256-GCM decryption, byte-compatible with the web app. |
| `api.py` | HTTP client for `/api/worker/*`. |
| `events.py` | `logging.Handler` that turns InstaPy logs into activity events. |
| `runner.py` | Builds an `InstaPy` instance from the job payload and runs it. |

## Growth modes

Growth settings choose which engine runs a `growth_run` job:

- **Default — hashtag engagement** (`hashtag_engagement`): mirrors
  `instapy-00/hashtag_engagement.py` with a broader activity mix. It follows
  the followers and commenters of your username targets, follows back new
  followers, watches (and optionally likes) stories of followed accounts,
  likes every other recent post of followed accounts, likes comments and
  replies, engages with target accounts' recent posts, follows poster
  accounts from hashtags, posts direct comments, and finally rotates through
  the configured hashtags. The controls in the settings page map directly to
  the script's safety limits. When enabled, it also DMs people who commented
  on the target accounts' recent posts, referencing a randomly selected post
  from the same page.
- **Classic — InstaPy phases** (`classic`): keeps the previous phase list
  (`like_by_tags`, `follow_by_tags`, `interact_by_users`, ...).

Both modes share login, verification-code handling, cancellation and the
`/api/worker/*` events, so only the growth phase body changes.

## Setup

1. **System packages** (Firefox/geckodriver are installed by InstaPy's
   `instapy-dependencies-setup` scripts; on a headless VM you also want a
   virtual display):

   ```bash
   sudo apt-get update
   sudo apt-get install -y python3-venv firefox-geckodriver xvfb
   ```

2. **Virtualenv + dependencies:**

   ```bash
   cd /opt/growly            # wherever the repo lives
   npm run worker:install    # venv + InstaPy + worker deps
   ```

   It is equivalent to:

   ```bash
   python3 -m venv .venv
   .venv/bin/pip install --upgrade pip
   .venv/bin/pip install -r instapy-00/requirements.txt -r worker/requirements.txt
   ```

3. **Configure** — the worker reads the same `.env` as the web app, plus a few
   `WORKER_*` keys. At minimum:

   ```dotenv
   APP_ORIGIN="http://127.0.0.1:3000"   # or the public URL
   WORKER_API_TOKEN="<same value as the web app>"
   CREDENTIALS_ENCRYPTION_KEY="<same value as the web app>"
   INSTAPY_PATH="./instapy-00"
   WORKER_NAME="worker-1"
   WORKER_POLL_SECONDS="3"
   WORKER_HEADLESS="true"
   # On a desktop, open a visible Firefox window for Instagram human checks.
   # On a headless server leave this false and handle the dashboard card.
   WORKER_VERIFY_VISIBLE="false"
   WORKER_VERIFY_TIMEOUT_SECONDS="600"
   # Faster Selenium waits; raise them if Instagram is slow on your network.
   WORKER_PAGE_DELAY="5"
   WORKER_PAGE_LOAD_TIMEOUT="20"
   # Return control at DOMContentLoaded instead of waiting for every image.
   WORKER_PAGE_LOAD_STRATEGY="eager"
   # Cap InstaPy's hard-coded implicit wait so missing-element probes are fast.
   WORKER_IMPLICIT_WAIT="1"
   # Fallback proxy for accounts without their own (see "Proxies" below):
   # WORKER_DEFAULT_PROXY="http://user:pass@proxy-host:8080"
   ```

   `WORKER_API_URL` overrides `APP_ORIGIN` if the API is reachable at a
   different address.

   With `WORKER_VERIFY_VISIBLE=true`, login checks run in a visible Firefox
   window on the worker machine. Complete the check in that window: it is the
   worker's real session for the right Instagram account, and the worker
   continues automatically once the page is usable again. The dashboard shows
   an “Instagram verification in progress” card with a spinner while the
   window is waiting.

   When a headless growth run hits a check, the app automatically queues a
   visible login check for the same account, so no manual retry is needed. The
   window is only kept open for `WORKER_VERIFY_TIMEOUT_SECONDS`; after that the
   job is parked in `security_check` with a screenshot for the dashboard.

## Proxies (required in some countries)

Instagram is blocked in some countries (Iran among them) and blocks many
datacenter IPs, so the worker usually needs an **HTTP(S) proxy**:

- per account: fill in the `proxyUrl` field when adding the account;
- globally: set `WORKER_DEFAULT_PROXY`, used for any account without its own.

InstaPy only supports **HTTP(S)** proxies. If you only have a SOCKS proxy, run
`gost`/`3proxy` locally to expose it as HTTP and point the worker at that.

## Run

```bash
npm run worker
# or, after `source .venv/bin/activate`:
python -m worker
```

Start one process per `WORKER_NAME`. Multiple workers are safe: claim uses
`SELECT … FOR UPDATE SKIP LOCKED`, so no two workers get the same job.

### Keeping it running

Run it under `tmux`, `screen`, `nohup`, or your own process manager:

```bash
nohup python -m worker > worker.log 2>&1 &
```

## How a run works

1. `claim` returns a `job` (`id`, `type`, `payload`) and the account
   (`username`, `proxyUrl`, encrypted `credentials`).
2. The worker decrypts the password and constructs `InstaPy(...)` with
   `log_handler=InstaPyLogHandler(...)`.
3. `login()` runs; on failure the job is reported as failed.
4. For `growth_run`, phases run in order — `like_by_tags`, `follow_by_tags`,
   `interact_by_users`, `like_by_locations`, `story_by_tags`, `unfollow_users` —
   each guarded so one failure doesn't abort the rest.
5. Progress is reported along the way; events are batched and flushed.
6. `complete` sends counters read from the InstaPy instance
   (`liked_img`, `stories_liked`, `liked_comments`, `followed`, `unfollowed`,
   `commented`, `stories_watched`, `dmed`, `followed_by`, `following_num`).
   Story and comment likes are counted as likes and share the like quota; the
   app folds these into daily stats.

`login_check` and `account_sync` jobs just verify the session and refresh
follower/following counts.

## Notes & limits

- InstaPy caches its logger per username. The worker clears
  `Settings.loggers[username]` before and after each run so the event handler is
  attached fresh and never leaks between accounts.
- Only HTTP(S) proxies are supported by InstaPy; other schemes are logged and
  ignored.
- Daily caps (`likesPerDay`, …) are divided by the number of runs per day to get
  a per-run budget. InstaPy's own quota supervisor is the backstop.
- `actionDelayMinSec`/`actionDelayMaxSec` apply to every action in both modes:
  likes, comment likes, story likes, comments/replies, follows, unfollows and
  the pause after each account's stories. Each action sleeps for a random time
  in that range.
- In hashtag mode the run is ordered by value: unfollows (capped to a small
  slice of the run), target-follower follows, target-commenter follows,
  target-commenter DMs, follow-backs, story watching, recent-post likes,
  comment likes, target-user engagement, follow-by-hashtags, direct comments,
  then hashtags. Each
  non-hashtag phase receives a share of the per-run like/comment/follow
  budget, and the hashtag loop uses the remaining time. Group pauses are
  shortened so they never sleep past the run budget. This keeps a slow
  unfollow, story feed or comment sweep from starving the later activities.
  The commenter phase reads public post/reel comments, so it keeps working
  when Instagram hides an account's followers list.
- DM commenters: the phase collects public comment authors from the target
  page, picks a random recent post from that same page, and sends the
  configured template through `instagram.com/direct/new/`. Every successful
  recipient is stored in `logs/<account>/dm_history.json`, so the same person
  is never messaged twice; the daily DM cap is enforced from that history.
  Messages go to the recipient's request inbox when you do not follow them,
  and Instagram may block DM sending on new or flagged sessions. Start with
  the low default (20/day, 4 per run) and raise it only after watching the
  activity log. Template placeholders are `{account}`, `{post_url}` and
  `{username}`; if `{post_url}` is missing it is appended automatically. The
  template and DM limits can be edited in the settings page under
  **Direct messages to commenters**, with a live preview of the rendered
  message.
- New accounts start with growth automation enabled. Built-in hashtags are
  disabled by default so the Targets page controls which hashtags are used.
- The default per-run budget is 25 likes, 10 follows and 4 comments (150/60/24
  per day over six runs), with hourly caps of 30 likes, 12 follows and 8
  comments. Raise or lower these in the settings page.
- Keep `WORKER_CONCURRENCY=1`: a single Firefox session per job avoids
  resource contention and account-safety issues.
