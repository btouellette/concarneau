# Concarneau

Multiplayer web game using the same rules as Carcassone. Currently supports the base game along with the Inns and Cathedrals and the Traders and Builders expansion packs.

Running at https://www.concarneau.net

For a quick demo of capabilities you can start a solo game by logging in, hitting the + icon and selecting start which will start a solo game where you are laying all the tiles and pieces.

## Run your own copy

Install Git and Docker with the Compose plugin. From a terminal, run

```sh
git clone https://github.com/btouellette/concarneau.git
cd concarneau
docker compose up -d --build
```

Open [https://localhost:8443](https://localhost:8443). Use **localhost** in the
address so the certificate and game connection match. Caddy generates a local
certificate, so your browser may ask you to approve it for this localhost site.
If the app is still starting, wait a few seconds and refresh.

1. Choose **Local Signup**, enter an email and password, and pick a username.
2. Click **+** and then **Start** to play solo. To try multiplayer on the same
   computer, create another account in a separate browser profile and add
   that username as a friend.

Compose builds the Node.js app and starts MongoDB and Caddy. Only the HTTPS
port is published, and only on your computer. Local accounts work without
OAuth credentials. Social login, password reset emails and turn notifications
are disabled in this setup.

### Stop, restart or troubleshoot

- Run `docker compose down` to stop the services. Accounts and games stay in
  the MongoDB volume.
- Run `docker compose up -d --build` again to restart or pick up code changes.
  Each app restart generates a fresh session secret, so sign in again.
- Run `docker compose logs --tail=50 app proxy mongo` to check startup errors.
- If your browser requires a trusted certificate, copy the public certificate
  from your own running proxy with the command below and import it into your
  development browser profile as a trusted authority.

```sh
docker compose cp proxy:/data/caddy/pki/authorities/local/root.crt ./concarneau-local.crt
```

### Host on your own domain

For a public installation, build the app with `docker build -t concarneau .`.
Run it on a private network behind one HTTPS reverse proxy. Forward HTTP and
WebSocket upgrades to port 8082, preserve the host and overwrite forwarded
headers with the actual client address and protocol. Keep MongoDB private.

For local account login on your domain, supply these environment variables
to the app container. Store secrets outside the repository.

| Variable | Value |
| --- | --- |
| `LOCAL_ACCOUNTS_ONLY` | `true` to use email and password login without external providers |
| `SERVER_URL` | Your exact HTTPS origin, such as `https://games.example.org`. This also sets the allowed WebSocket origin in local account mode. |
| `MONGO_URI` | A MongoDB connection string including the database name |
| `EXPRESS_SESSION_SECRET` | A unique, persistent random secret. Generate one with `openssl rand -hex 32`. |

Leave `ENFORCE_HTTPS` unset and redirect HTTP at your proxy. For social
login, remove `LOCAL_ACCOUNTS_ONLY`, replace the provider identifiers in
`config/auth.js` and set your own exact HTTPS origins in `app/socket-auth.js`.
Register `/auth/google/callback` and `/auth/twitter/callback` on your domain
and set `GOOGLE_CALLBACK` and `TWITTER_CALLBACK` to those full URLs. Supply
`GOOGLE_SECRET` and `TWITTER_SECRET` from your provider apps. For notifications,
configure your own sender in `app/mailer.js` and the mail messages, and supply
`GOOGLE_REFRESH_TOKEN` and `TWITTER_ACCESS_SECRET`.

### Development checks

With Node.js 22.20 or newer, run `npm ci`, `npm test` and `npm run lint`
from the repository root. The authentication tests use a temporary loopback
server and simulated provider responses.

## Data Retention & Deletion

Game data is saved until any player in the game removes the game from the UI via the trash can icon at which point all game data and messages are deleted permanently

The only user data retained is what is necessary for the functioning of the app, see: https://github.com/btouellette/concarneau/blob/main/app/models/user.js

Games and messages may be manually removed yourself as above and if user account deletion is desired you may email btouellette@gmail.com to have your user account removed
