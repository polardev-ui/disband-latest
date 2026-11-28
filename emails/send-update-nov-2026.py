"""Send the Update 2.33 email to every Disband account with a verified email.

    python3 -I emails/send-update-nov-2026.py --dry-run     # count recipients, send nothing
    python3 -I emails/send-update-nov-2026.py --check       # are iPhone and Android 1.24 public yet?
    python3 -I emails/send-update-nov-2026.py --when-live   # send to everyone once both are public
    python3 -I emails/send-update-nov-2026.py --now         # send to everyone now

Recipients: a confirmed email, not a bot, not banned or deleted, not a
placeholder (.invalid) address, and not unsubscribed (user_metadata.email_updates
is false, set by /api/email/unsubscribe).

Sent with Resend's transactional batch API, 100 per request, because Resend's
marketing contacts are capped at 1,000 on this plan. Every email carries its
own unsubscribe link and one-click List-Unsubscribe headers. Progress is kept
in ~/.disband-email/update-2-33/, so a rerun never emails anyone twice and two
runs can't overlap. Never prints keys or addresses.
"""
import base64, fcntl, hashlib, hmac, html as H, json, os, re, sys, time
import urllib.error, urllib.parse, urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
TEMPLATE = ROOT / "emails" / "updates-nov-2026.html"
STATE = Path.home() / ".disband-email" / "update-2-33"
FROM = "Disband <updates@disband.dev>"
SUBJECT = "Still here. And we’ve been busy."
TARGET = (1, 24, 0)
APP_STORE_ID = "6783881800"
PLAY_ID = "com.wsgpolar.disband"
BATCH = 100
PAUSE = 8  # seconds between batches: ~17 minutes for 12,500

env = dict(re.findall(r"^([A-Z_]+)=(.*)$", (ROOT / ".env.local").read_text(), re.M))
clean = lambda k: env[k].strip().strip('"').strip("'")
SB_URL, SB_KEY, RESEND_KEY = clean("NEXT_PUBLIC_SUPABASE_URL"), clean("SUPABASE_SERVICE_ROLE_KEY"), clean("RESEND_API_KEY")
UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36"


def http(method, url, body=None, headers=None, timeout=60):
    data = json.dumps(body).encode() if body is not None else None
    req = urllib.request.Request(url, data=data, method=method, headers={"User-Agent": "disband-admin", **(headers or {})})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        raw = r.read()
        return r.status, raw


def vtuple(s):
    return tuple(int(x) for x in re.findall(r"\d+", s)[:3]) if s else (0,)


# --------------------------------------------------------------------- stores

def app_store_version():
    _, raw = http("GET", f"https://itunes.apple.com/lookup?id={APP_STORE_ID}&country=us")
    res = json.loads(raw).get("results") or [{}]
    return res[0].get("version")


def play_version():
    _, raw = http("GET", f"https://play.google.com/store/apps/details?id={PLAY_ID}&hl=en_US&gl=US", headers={"User-Agent": UA})
    found = re.findall(r'\[\[\["(\d+\.\d+\.\d+)"\]\]', raw.decode("utf-8", "replace"))
    return max(found, key=vtuple) if found else None


def both_live():
    ios, android = app_store_version(), play_version()
    live = vtuple(ios) >= TARGET and vtuple(android) >= TARGET
    print(f"App Store {ios}, Google Play {android}: {'both live' if live else 'waiting for 1.24.0'}")
    return live


# ----------------------------------------------------------------- recipients

def sb_headers():
    return {"apikey": SB_KEY, "Authorization": f"Bearer {SB_KEY}"}


def bot_ids():
    ids, offset = set(), 0
    while True:
        _, raw = http("GET", f"{SB_URL}/rest/v1/profiles?select=id&is_bot=eq.true&limit=1000&offset={offset}", headers=sb_headers())
        rows = json.loads(raw)
        ids.update(r["id"] for r in rows)
        if len(rows) < 1000:
            return ids
        offset += 1000


def users_page(page, per_page, stats):
    """One page of auth users. A handful of accounts seeded by SQL in June have
    NULL token columns, and GoTrue fails ("Database error finding users") on
    any page that holds one, so a failing page is re-read in smaller pages and
    only the unreadable accounts themselves are skipped."""
    try:
        _, raw = http("GET", f"{SB_URL}/auth/v1/admin/users?page={page}&per_page={per_page}", headers=sb_headers(), timeout=120)
        return json.loads(raw).get("users", [])
    except urllib.error.HTTPError as e:
        if e.code != 500:
            raise
        if per_page == 1:
            stats["unreadable"] += 1
            return []
        smaller = 1 if per_page <= 10 else per_page // 10
        out = []
        for p in range((page - 1) * (per_page // smaller) + 1, page * (per_page // smaller) + 1):
            out += users_page(p, smaller, stats)
        return out


def recipients():
    bots = bot_ids()
    stats = dict(accounts=0, unconfirmed=0, bots=0, banned_or_deleted=0, placeholder=0, unsubscribed=0, duplicate=0, unreadable=0)
    out, seen, page = [], set(), 1
    now = time.strftime("%Y-%m-%dT%H:%M:%S", time.gmtime())
    while True:
        before = stats["unreadable"]
        users = users_page(page, 1000, stats)
        for u in users:
            stats["accounts"] += 1
            email = (u.get("email") or "").strip().lower()
            if not email or not u.get("email_confirmed_at") or u.get("is_anonymous"):
                stats["unconfirmed"] += 1
            elif u["id"] in bots:
                stats["bots"] += 1
            elif u.get("deleted_at") or (u.get("banned_until") or "") > now:
                stats["banned_or_deleted"] += 1
            elif email.endswith(".invalid") or "@" not in email:
                stats["placeholder"] += 1
            elif (u.get("user_metadata") or {}).get("email_updates") is False:
                stats["unsubscribed"] += 1
            elif email in seen:
                stats["duplicate"] += 1
            else:
                seen.add(email)
                out.append((u["id"], email))
        if len(users) + stats["unreadable"] - before < 1000:
            break
        page += 1
    return out, stats


# ---------------------------------------------------------------------- email

def unsubscribe_url(user_id):
    tok = base64.urlsafe_b64encode(hmac.new(SB_KEY.encode(), f"email-updates:{user_id}".encode(), hashlib.sha256).digest()).rstrip(b"=").decode()[:32]
    return "https://www.disband.dev/api/email/unsubscribe?" + urllib.parse.urlencode({"u": user_id, "t": tok})


def build_text(html):
    body = re.sub(r"<!--.*?-->|<style.*?</style>|<head.*?</head>", "", html, flags=re.S)
    body = re.sub(r"<br\s*/?>", "\n", body)
    body = re.sub(r"</(p|h1|h2|tr)>", "\n\n", body)
    body = re.sub(r"<[^>]+>", "", body)
    return re.sub(r"\n\s*\n+", "\n\n", H.unescape(body)).strip()


def messages(batch, html, text):
    msgs = []
    for user_id, email in batch:
        url = unsubscribe_url(user_id)
        msgs.append({
            "from": FROM, "to": [email], "subject": SUBJECT,
            "html": html.replace("{{{RESEND_UNSUBSCRIBE_URL}}}", H.escape(url)),
            "text": text.replace("{{{RESEND_UNSUBSCRIBE_URL}}}", "").rstrip() + f"\n\nOpen Disband: https://www.disband.dev/app\nUnsubscribe: {url}",
            "headers": {"List-Unsubscribe": f"<{url}>", "List-Unsubscribe-Post": "List-Unsubscribe=One-Click"},
            "tags": [{"name": "campaign", "value": "update-2-33"}],
        })
    return msgs


def send_batch(msgs, key):
    for attempt in range(6):
        try:
            st, raw = http("POST", "https://api.resend.com/emails/batch", msgs, timeout=120, headers={
                "Authorization": f"Bearer {RESEND_KEY}", "Content-Type": "application/json",
                "Idempotency-Key": key, "x-batch-validation": "permissive"})
            j = json.loads(raw or b"{}")
            return len(j.get("data") or []), len(j.get("errors") or [])
        except urllib.error.HTTPError as e:
            detail = e.read().decode("utf-8", "replace")[:200]
            if e.code in (429, 500, 502, 503, 504):
                time.sleep(5 * (attempt + 1))
                continue
            raise SystemExit(f"Resend refused a batch ({e.code}): {detail}")
        except (urllib.error.URLError, TimeoutError, OSError):
            time.sleep(5 * (attempt + 1))
    raise SystemExit("Resend didn't answer after several tries; rerun later to pick up where this stopped.")


def send_all():
    STATE.mkdir(parents=True, exist_ok=True)
    lock = open(STATE / "lock", "w")
    try:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except BlockingIOError:
        raise SystemExit("Another send is already running.")
    if (STATE / "done").exists():
        print("Already sent:", (STATE / "done").read_text().strip())
        return
    html = TEMPLATE.read_text()
    assert "{{{RESEND_UNSUBSCRIBE_URL}}}" in html and "{{BASE}}" not in html and "{{ADDRESS}}" not in html
    text = build_text(html)
    sent_file = STATE / "sent.txt"
    already = set(sent_file.read_text().split()) if sent_file.exists() else set()
    todo, stats = recipients()
    todo = [r for r in todo if r[0] not in already]
    print(f"Sending to {len(todo)} ({len(already)} already sent). Skipped: {stats}")
    ok = bad = 0
    with open(sent_file, "a") as log:
        for i in range(0, len(todo), BATCH):
            batch = todo[i:i + BATCH]
            key = "update-2-33-" + hashlib.sha256("".join(u for u, _ in batch).encode()).hexdigest()[:40]
            s, e = send_batch(messages(batch, html, text), key)
            ok, bad = ok + s, bad + e
            log.write("".join(f"{u}\n" for u, _ in batch))
            log.flush()
            print(f"  {min(i + BATCH, len(todo))}/{len(todo)} accepted {ok}, rejected {bad}", flush=True)
            time.sleep(PAUSE)
    (STATE / "done").write_text(f"{time.strftime('%Y-%m-%d %H:%M %Z')}: {ok} accepted, {bad} rejected\n")
    print(f"Done: {ok} accepted by Resend, {bad} rejected.")


if __name__ == "__main__":
    mode = sys.argv[1] if len(sys.argv) > 1 else "--dry-run"
    if mode == "--dry-run":
        todo, stats = recipients()
        sent = STATE / "sent.txt"
        n_sent = len(set(sent.read_text().split())) if sent.exists() else 0
        print(f"Would send to {len(todo)} accounts ({n_sent} already sent). Skipped: {stats}")
    elif mode == "--check":
        both_live()
    elif mode == "--when-live":
        # The send takes ~17 minutes, longer than whatever checks for the
        # release may wait, so it runs as its own process and logs to a file.
        if (STATE / "done").exists():
            print("Already sent:", (STATE / "done").read_text().strip())
        elif both_live():
            import subprocess
            STATE.mkdir(parents=True, exist_ok=True)
            log = open(STATE / "send.log", "a")
            subprocess.Popen([sys.executable, "-I", str(Path(__file__).resolve()), "--now"], stdout=log, stderr=log,
                             stdin=subprocess.DEVNULL, start_new_session=True, cwd=str(ROOT))
            print(f"Both apps are live: started sending in the background. Progress: {STATE / 'send.log'}")
    elif mode == "--now":
        send_all()
    else:
        raise SystemExit(__doc__)
