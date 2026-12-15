# Clickwhisper sync

Keeps your chats, projects, memory and settings the same in the Clickwhisper app on the Mac and on Android.

- **End-to-end encrypted.** The apps encrypt every item (AES-256-GCM) with a key that never leaves your devices.
  The server stores only encrypted blobs and random ids. It cannot read your chats.
- **One owner.** The first device that pairs takes the server (`CW_SYNC_MAX_ACCOUNTS=1`). Others get "Unknown token".
- **Nothing to the Mac.** The Mac and the phone connect out to the server. The server never connects to them.
- No dependencies. Node 18 or newer.

## Install on a Linux server

```sh
sudo useradd --system --home /var/lib/clickwhisper-sync --shell /usr/sbin/nologin cwsync
sudo install -d -o cwsync -g cwsync -m 700 /var/lib/clickwhisper-sync
sudo install -d /opt/clickwhisper-sync
sudo install -m 644 server.mjs package.json /opt/clickwhisper-sync/
sudo install -m 644 clickwhisper-sync.service /etc/systemd/system/
sudo systemctl daemon-reload && sudo systemctl enable --now clickwhisper-sync
curl -s http://127.0.0.1:8787/v1/health   # {"ok":true}
```

The server listens on 127.0.0.1 only. Put HTTPS in front of it, for example with [Caddy](https://github.com/caddyserver/caddy):

```
sync.example.com {
    reverse_proxy 127.0.0.1:8787
}
```

Or with a **Cloudflare tunnel** (no open ports on the server): a public hostname such as `sync.example.com` → `http://127.0.0.1:8787`.
Leave Cloudflare Access off for it (the apps don't log in; the token protects it), and don't put a browser challenge
(Bot Fight Mode, "I'm Under Attack") in front of it: the apps can't answer one.

No domain? `<your-ip-with-dashes>.sslip.io` (for example `203-0-113-9.sslip.io`) points to your server's IP and gets a free certificate the same way.
Open port 443 (and 80 for the certificate) in the firewall. Port 8787 stays closed.

In the Mac app: **Settings → Sync**, enter `https://sync.example.com`, then scan the QR code with the Android app.

## Settings (environment)

| Variable | Default | |
|---|---|---|
| `CW_SYNC_DATA` | `./data` | Where the encrypted items are kept |
| `CW_SYNC_HOST` / `CW_SYNC_PORT` | `127.0.0.1` / `8787` | |
| `CW_SYNC_MAX_ACCOUNTS` | `1` | |
| `CW_SYNC_MAX_ITEM_MB` | `8` | One item (a chat, a picture) |
| `CW_SYNC_MAX_ACCOUNT_MB` | `2048` | Everything together |

## Protocol

All calls send `Authorization: Bearer <token>`. The token and the encryption key are both derived on the devices from one sync key.

- `POST /v1/pair` — creates the account the first time, then just checks the token.
- `PUT /v1/items` — `{ "items": [{ "id", "data" (base64) }, { "id", "deleted": true }] }` → `{ "seq" }`. All or nothing.
- `GET /v1/items?since=N&wait=30` — items changed after `seq` N, waiting up to 30 s for a change → `{ "seq", "items": [{ "id", "seq", "data", "deleted" }] }`.
- `GET /v1/health`.

Ten wrong tokens from one address lock it out for 15 minutes (behind a proxy, by `CF-Connecting-IP` or `X-Forwarded-For`).

## Remove

```sh
sudo systemctl disable --now clickwhisper-sync
sudo rm /etc/systemd/system/clickwhisper-sync.service && sudo rm -r /opt/clickwhisper-sync /var/lib/clickwhisper-sync
sudo userdel cwsync
```
