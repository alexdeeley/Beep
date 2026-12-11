# Deploying Torrent Box on a fresh Ubuntu LTS server

This guide assumes you can copy and paste commands into a terminal. Replace `torrents.example.com` and `203.0.113.10` with your own domain and server address. Commands starting with `sudo` need your server user's password.

> **Only download content you have permission to obtain** (Linux ISOs, Creative Commons media, your own files and the like).

## 1. Choose a server

- **Disk:** at least `STORAGE_QUOTA_GB` (default 200 GB) **plus headroom**: `MIN_FREE_DISK_GB` (10 GB), the operating system (about 10 GB) and Docker images (about 3 GB). A 250 GB disk suits the defaults. A download is written to the server first and only then saved to your phone, so a big file needs its full size free.
- **Memory and CPU:** 2 GB of RAM and 2 CPU cores are plenty.
- **Bandwidth:** every download crosses the server twice (in from the swarm, out to your phone), and qBittorrent also shares what it has downloaded until the seeding limit is reached. Pick a plan with a generous allowance, or an unmetered one, and check what happens when you go over.
- **Check your provider's terms on torrent traffic** before you buy. Some hosts forbid it or restrict it; a suspended server loses your files.
- **Operating system:** Ubuntu 24.04 LTS (or the current LTS), 64-bit.

## 2. Create a non-root user and lock down SSH

Log in as root once (your provider gives you the address and a password or key) and run:

```bash
adduser tbox                 # choose a strong password
usermod -aG sudo tbox
mkdir -p /home/tbox/.ssh
cp ~/.ssh/authorized_keys /home/tbox/.ssh/authorized_keys   # if you logged in with a key
chown -R tbox:tbox /home/tbox/.ssh && chmod 700 /home/tbox/.ssh && chmod 600 /home/tbox/.ssh/authorized_keys
```

If you only have a password so far, create a key **on your own computer** and copy it over, then test that you can log in as `tbox` **in a second terminal** before continuing:

```bash
# on your computer
ssh-keygen -t ed25519
ssh-copy-id tbox@203.0.113.10
ssh tbox@203.0.113.10        # must work without asking for the server password
```

Now turn off password and root logins (on the server, as `tbox`):

```bash
sudo tee /etc/ssh/sshd_config.d/99-hardening.conf <<'CONF'
PermitRootLogin no
PasswordAuthentication no
KbdInteractiveAuthentication no
CONF
sudo systemctl restart ssh
```

Keep your first terminal open until you have confirmed a fresh `ssh tbox@203.0.113.10` still works.

## 3. Install Docker Engine and the Compose plugin

From Docker's official repository (not the older `docker.io` package):

```bash
sudo apt-get update && sudo apt-get install -y ca-certificates curl git
sudo install -m 0755 -d /etc/apt/keyrings
sudo curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
sudo chmod a+r /etc/apt/keyrings/docker.asc
echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/ubuntu $(. /etc/os-release && echo "${UBUNTU_CODENAME:-$VERSION_CODENAME}") stable" | sudo tee /etc/apt/sources.list.d/docker.list > /dev/null
sudo apt-get update
sudo apt-get install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
sudo usermod -aG docker tbox      # log out and back in afterwards
docker compose version
```

## 4. Firewall (`ufw`)

Pick the peer port first. It is `TORRENT_PORT` in `.env` (default 51413); the commands below use that.

```bash
sudo ufw default deny incoming
sudo ufw default allow outgoing
sudo ufw allow 22/tcp                 # SSH (use your port if you changed it)
sudo ufw allow 80/tcp                 # Let's Encrypt and the redirect to HTTPS
sudo ufw allow 443/tcp
sudo ufw allow 443/udp                # HTTP/3
sudo ufw allow 51413                  # peers, TCP and UDP
sudo ufw enable
sudo ufw status verbose
```

> **Docker bypasses `ufw` for ports it publishes.** Docker adds its own firewall rules, so a published port is open to the internet even if `ufw` says deny. That is why this project publishes only Caddy (80, 443) and the torrent peer port, and **never qBittorrent's web interface (8080)**. Do not add `8080` to the `ports:` list of any service.

Verify from **another computer** (not the server) after step 7:

```bash
nc -zv 203.0.113.10 8080      # must FAIL (connection refused or timed out)
nc -zv 203.0.113.10 443       # must succeed
nc -zv 203.0.113.10 51413     # must succeed (TCP)
```

## 5. Point your domain at the server

At your DNS provider, create an **A** record for `torrents.example.com` pointing to the server's IPv4 address (and an **AAAA** record for IPv6 if you have one). Wait until `dig +short torrents.example.com` shows the address. Caddy cannot get a certificate until this works.

## 6. Get the code and configure it

```bash
git clone https://github.com/YOUR-NAME/YOUR-REPO.git torrent-box     # or copy the torrent-box folder here
cd torrent-box
cp .env.example .env
mkdir -p downloads appdata qbit-config
sudo chown -R 1000:1000 downloads appdata qbit-config                  # PUID:PGID from .env
```

Generate the secrets and the password hash. `npm` is not installed on the server, so run them in a throw-away container:

```bash
docker run --rm -v "$PWD":/app -w /app node:22-bookworm-slim sh -c "npm ci --silent && npm run --silent gen-secrets"
docker run --rm -it -v "$PWD":/app -w /app node:22-bookworm-slim sh -c "npm run --silent hash-password"
```

Copy the printed lines into `.env`: `SESSION_SECRET`, `LINK_SECRET`, `QBIT_PASSWORD` and `APP_PASSWORD_HASH`. **Keep the hash in single quotes** exactly as printed. Then edit the rest of `.env`: `PUBLIC_URL`, `DOMAIN`, `ACME_EMAIL`, and the storage limits. Protect the file: `chmod 600 .env`.

## 7. Start it

```bash
docker compose up -d --build
docker compose ps                         # app and qbittorrent should become "healthy"
docker compose logs -f qbit-init          # "qBittorrent ... is configured"
curl -s https://torrents.example.com/api/health      # {"ok":true}
curl -sI https://torrents.example.com | head -5      # HTTP/2 200 or 307, with a valid certificate
```

The first start takes a few minutes while the images build and Caddy obtains the certificate (`docker compose logs caddy`). If a service fails, `docker compose logs SERVICE` says why; configuration mistakes are listed in plain words by the app.

## 8. Put it on your iPhone

1. Open `https://torrents.example.com` in **Safari** and sign in.
2. Tap **Share**, then **Add to Home Screen**, then **Add**.
3. Open it from the Home Screen: it runs full screen with its own icon.

Saved files land in **Files › Downloads** (or wherever you set Safari's download location in Settings › Safari › Downloads).

A Home Screen app keeps its own cookies, separate from Safari, so you sign in once inside it. Download links work without a cookie, so they also open in Safari when needed (see "Troubleshooting").

## 9. Updating, backups and rotating secrets

**Update:**

```bash
cd torrent-box
git pull
docker compose pull qbittorrent caddy
docker compose up -d --build
docker image prune -f
```

To move to a newer qBittorrent, change `QBIT_IMAGE_TAG` in `.env` (read the release notes first), then `docker compose up -d`.

**Back up** `.env` and `qbit-config/` (the engine's settings). Downloads are temporary by design and do not need a backup.

**Rotate secrets** (for example if `.env` leaked):

- New `SESSION_SECRET`: signs everyone out. New `LINK_SECRET`: every outstanding download link stops working. Both are safe to change at any time. Run `npm run gen-secrets` as in step 6, edit `.env`, then `docker compose up -d`.
- New app password: run `hash-password` again, replace `APP_PASSWORD_HASH`, `docker compose up -d`.
- New engine password: edit `QBIT_PASSWORD`, then `docker compose run --rm -e QBIT_TEMP_PASSWORD=<the old password> qbit-init`. The script signs in with the old password and switches to the new one.

## 10. Optional hardening

```bash
sudo apt-get install -y unattended-upgrades && sudo dpkg-reconfigure -plow unattended-upgrades
sudo apt-get install -y fail2ban && sudo systemctl enable --now fail2ban      # protects SSH
```

## 11. Troubleshooting

**The header says "ENGINE OFFLINE".** The app cannot reach qBittorrent. `docker compose ps` and `docker compose logs qbittorrent qbit-init`. Common causes: the engine is still starting, or `QBIT_PASSWORD` does not match the one stored in `qbit-config/` (the engine was started once with another password). Fix: `docker compose run --rm -e QBIT_TEMP_PASSWORD=<the password in the engine's log or your old one> qbit-init`.

**Downloads start but stay at "Waiting for peers" / no speed.** Your peer port is probably not reachable. Check the firewall (`sudo ufw status`), the provider's firewall or security group (open `TORRENT_PORT` TCP and UDP there as well), and that `TORRENT_PORT` in `.env` matches. A torrent with no seeders also looks like this.

**Certificate errors or the site does not load over HTTPS.** DNS must point at the server **before** Caddy starts (step 5); ports 80 and 443 must be open to the internet. `docker compose logs caddy` shows the Let's Encrypt attempts. After fixing DNS, `docker compose restart caddy`.

**"Permission denied" or empty downloads.** The `downloads`, `appdata` and `qbit-config` folders must belong to `PUID:PGID` from `.env` (`sudo chown -R 1000:1000 downloads appdata qbit-config`).

**"Save file to iPhone" does nothing, or the download does not appear in Files.**
1. Wait a moment: a large file shows Safari's download button in the address bar or a download indicator first.
2. In the Home Screen app, tap **Open in Safari** under the button. That link needs no sign-in and always uses Safari's normal download manager.
3. Links expire after `LINK_TTL_MINUTES`; if you see "This link has expired", open Torrent Box and tap Save again.
4. If a file over 4 GB fails, make sure the server's Caddy and any CDN in front of it are not buffering or limiting downloads (Cloudflare's proxy, for example, may restrict very large or long transfers; use DNS only).

**Disk almost full ("DISK 91%" in amber).** Remove finished downloads with REMOVE, or lower `RETENTION_HOURS` or `STORAGE_QUOTA_GB`. The worker already deletes the oldest finished downloads first when over quota.

**Start over (this deletes all downloads and the engine's settings):**

```bash
docker compose down -v
sudo rm -rf downloads appdata qbit-config && mkdir downloads appdata qbit-config && sudo chown -R 1000:1000 downloads appdata qbit-config
docker compose up -d --build
```
