# Deployment Pattern (single EC2 + Docker Compose)

A reusable recipe for deploying a Node.js API: one EC2 server running Docker Compose with nginx,
certbot, the app and Redis, plus AWS RDS (PostgreSQL) and S3. The templates live in `deploy/`.

For each project, swap the placeholders below and follow the same steps.

| Placeholder      | Meaning                         | Example                                      |
| ---------------- | ------------------------------- | -------------------------------------------- |
| `<app>`          | project / folder / compose name | `my-app`                                     |
| `<prefix>`       | short container prefix          | `app`                                        |
| `<domain>`       | API domain                      | `api.example.com`                            |
| `<port>`         | app port inside the container   | `6001`                                       |
| `<repo>`         | GitHub repo (SSH)               | `git@github.com:<org>/<app>-backend.git`     |
| `<db_name>`      | database name on RDS            | `my_app_db`                                  |
| `<rds-endpoint>` | RDS host                        | `my-app-db.xxxx.us-east-1.rds.amazonaws.com` |
| `<EC2_IP>`       | Elastic IP of the server        | `203.0.113.10`                               |

---

## 1. Architecture

```
Mobile app / Admin panel
   │  https://<domain>
   ▼
DNS A record → EC2 Elastic IP
   ▼
EC2 (Docker Compose, project "<app>")
 ├── <prefix>-nginx     :80 / :443   SSL, HTTP→HTTPS, reverse proxy, WebSockets
 ├── <prefix>-certbot                renews the certificate every 12 hours
 ├── <prefix>-app       :<port>      internal only
 └── <prefix>-redis     :6379        internal only (queues, socket adapter, cache)
   │
   ├──▶ RDS PostgreSQL (private, SSL)
   └──▶ S3 bucket (media)
```

- Only nginx publishes ports (80/443). The app and Redis use `expose`, so they are reachable only
  inside the Docker network.
- Containers talk to each other by service name (`app`, `redis`).
- The database is managed (RDS) and is not a container, so app redeploys never touch data.

## 2. Server folder layout

```
/opt/<app>/
├── .env                             app settings + secrets (never in git)
├── docker-compose.yml               copied from the repo's deploy/ folder
├── nginx.conf                       copied from the repo's deploy/ folder
├── firebase-service-account.json    other secret files, if the app needs them (never in git)
├── certs/
│   └── global-bundle.pem            RDS CA bundle
├── certbot/
│   ├── conf/                        Let's Encrypt certificates
│   └── www/                         renewal challenge files
└── src/                             git clone of the backend repo (build context)
```

Everything server-specific lives **outside** `src/`. Updating the app is just `git pull` inside
`src/` and a rebuild; secrets, certificates and config are never overwritten by git.

## 3. What the repo must contain

| File                        | Purpose                                                                                  |
| --------------------------- | ---------------------------------------------------------------------------------------- |
| `Dockerfile`                | builds the app; runs migrations on start                                                 |
| `.dockerignore`             | keeps `.env*`, `node_modules`, `.git`, `logs`, `dist`, `docs`, `deploy` out of the image |
| `prisma/migrations/`        | **committed**. `prisma migrate deploy` applies them in production                        |
| `deploy/docker-compose.yml` | template for the server (copy to `/opt/<app>/`)                                          |
| `deploy/nginx.conf`         | template for the server (copy to `/opt/<app>/`)                                          |
| `deploy/.gitattributes`     | `* text=auto eol=lf`. CRLF line endings break nginx and shell commands                   |
| `GET /health` endpoint      | returns 200 and checks the DB; used by the Docker healthcheck                            |

> `deploy/` is committed in this boilerplate, so on the server you can
> `cp src/deploy/... /opt/<app>/`. If a project git-ignores it, copy the two files with `scp`
> instead.

### Dockerfile essentials

```dockerfile
FROM node:26-alpine
WORKDIR /app
RUN apk add --no-cache curl                       # for the healthcheck

COPY package.json package-lock.json ./
RUN npm ci --ignore-scripts
COPY . .

# Prisma generate needs a DATABASE_URL at build time; the real one comes from .env at runtime
ENV DATABASE_URL="postgresql://placeholder:placeholder@localhost:5432/placeholder?schema=public"
ENV NODE_OPTIONS="--max-old-space-size=2048"
RUN npm run build

# Non-root user (uid 1001); it must own /app and the logs folder
RUN addgroup -g 1001 -S nodejs && adduser -S nodejs -u 1001
RUN mkdir -p /app/logs && chown -R nodejs:nodejs /app
USER nodejs

EXPOSE <port>
CMD ["sh", "-c", "npx prisma generate && npx prisma migrate deploy && npm start"]
```

## 4. Templates

### `deploy/docker-compose.yml`

```yaml
name: <app>

services:
  nginx:
    image: nginx:1.27-alpine
    container_name: <prefix>-nginx
    ports:
      - '80:80'
      - '443:443'
    volumes:
      - ./nginx.conf:/etc/nginx/nginx.conf:ro
      - ./certbot/conf:/etc/letsencrypt:ro
      - ./certbot/www:/var/www/certbot:ro
    # Reload every 6 hours so renewed certificates are picked up
    command:
      /bin/sh -c "while :; do sleep 6h & wait $${!}; nginx -s reload; done & nginx -g 'daemon off;'"
    depends_on:
      - app
    restart: unless-stopped
    logging: { driver: json-file, options: { max-size: '10m', max-file: '3' } }

  certbot:
    image: certbot/certbot:latest
    container_name: <prefix>-certbot
    volumes:
      - ./certbot/conf:/etc/letsencrypt
      - ./certbot/www:/var/www/certbot
    entrypoint:
      /bin/sh -c "trap exit TERM; while :; do certbot renew --webroot -w /var/www/certbot --quiet;
      sleep 12h & wait $${!}; done"
    restart: unless-stopped
    logging: { driver: json-file, options: { max-size: '5m', max-file: '2' } }

  app:
    build:
      context: ./src
      dockerfile: Dockerfile
    image: <app>-api:latest
    container_name: <prefix>-app
    env_file:
      - ./.env
    environment: # these override .env
      - NODE_ENV=production
      - APP_PORT=<port>
      - REDIS_HOST=redis
      - REDIS_PORT=6379
      - NODE_EXTRA_CA_CERTS=/app/certs/global-bundle.pem # trust the RDS SSL certificate
    expose:
      - '<port>'
    volumes:
      - ./firebase-service-account.json:/app/firebase-service-account.json:ro
      - ./certs:/app/certs:ro
      - app_logs:/app/logs
    depends_on:
      redis:
        condition: service_healthy
    restart: unless-stopped
    healthcheck:
      test: ['CMD', 'curl', '-fs', 'http://localhost:<port>/health']
      interval: 30s
      timeout: 10s
      start_period: 60s
      retries: 3
    logging: { driver: json-file, options: { max-size: '10m', max-file: '5' } }

  redis:
    image: redis:7-alpine
    container_name: <prefix>-redis
    command: ['redis-server', '--appendonly', 'yes']
    expose:
      - '6379'
    volumes:
      - redis_data:/data
    restart: unless-stopped
    healthcheck:
      test: ['CMD', 'redis-cli', 'ping']
      interval: 10s
      timeout: 3s
      retries: 5
    logging: { driver: json-file, options: { max-size: '5m', max-file: '2' } }

volumes:
  redis_data:
  app_logs:
```

`$${!}` is intentional: `$$` escapes `$` in compose files.

### `deploy/nginx.conf`

Replace `<domain>` (4 places) and `<port>`.

```nginx
user nginx;
worker_processes auto;
error_log /var/log/nginx/error.log warn;
pid /var/run/nginx.pid;

events { worker_connections 1024; }

http {
    include /etc/nginx/mime.types;
    default_type application/octet-stream;
    access_log /var/log/nginx/access.log;
    sendfile on;
    tcp_nopush on;
    keepalive_timeout 65;
    server_tokens off;
    gzip on;
    gzip_types application/json text/plain text/css application/javascript;
    client_max_body_size 20m;                       # match the app's largest upload

    upstream api_app {
        server app:<port>;
        keepalive 32;
    }

    map $http_upgrade $connection_upgrade {
        default upgrade;
        ''      close;
    }

    # HTTP: certificate renewal + redirect to HTTPS
    server {
        listen 80;
        listen [::]:80;
        server_name <domain>;

        location /.well-known/acme-challenge/ { root /var/www/certbot; }
        location / { return 301 https://$host$request_uri; }
    }

    server {
        listen 443 ssl;
        listen [::]:443 ssl;
        http2 on;
        server_name <domain>;

        ssl_certificate     /etc/letsencrypt/live/<domain>/fullchain.pem;
        ssl_certificate_key /etc/letsencrypt/live/<domain>/privkey.pem;
        ssl_protocols TLSv1.2 TLSv1.3;
        ssl_prefer_server_ciphers off;
        ssl_session_cache shared:SSL:10m;
        ssl_session_timeout 1d;
        ssl_session_tickets off;
        add_header Strict-Transport-Security "max-age=31536000; includeSubDomains" always;

        proxy_http_version 1.1;
        proxy_set_header Host              $host;
        proxy_set_header X-Real-IP         $remote_addr;
        proxy_set_header X-Forwarded-For   $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;

        # WebSockets (Socket.io); drop this block if the app has none
        location /socket.io/ {
            proxy_pass http://api_app;
            proxy_set_header Upgrade    $http_upgrade;
            proxy_set_header Connection $connection_upgrade;
            proxy_read_timeout 1h;
            proxy_send_timeout 1h;
            proxy_buffering off;
        }

        location / {
            proxy_pass http://api_app;
            proxy_set_header Connection "";
            proxy_read_timeout 120s;
            proxy_send_timeout 120s;
        }
    }
}
```

## 5. First deployment

### 5.1 AWS (once)

- **EC2:** Ubuntu 24.04 (t4g.small or bigger) with an Elastic IP.
- **EC2 security group:** inbound 22 (your IP only), 80 and 443 (anywhere).
- **RDS PostgreSQL:** its security group allows 5432 **from the EC2 security group**. Not public.
- **S3 bucket** + IAM access keys for the app.
- **DNS:** A record `<domain>` → `<EC2_IP>`. On Cloudflare keep it **DNS only** (grey cloud) while
  issuing the certificate.

### 5.2 Your machine: push the code

Make sure `Dockerfile`, `.dockerignore` and `prisma/migrations/` are committed and pushed.

### 5.3 Server: Docker, git and swap

```bash
ssh -i key.pem ubuntu@<EC2_IP>
sudo apt-get update && sudo apt-get install -y git curl
curl -fsSL https://get.docker.com | sudo sh
sudo usermod -aG docker ubuntu
exit                                   # log in again so the docker group applies
```

On 2 GB RAM instances, add swap so the TypeScript build doesn't run out of memory:

```bash
sudo fallocate -l 2G /swapfile && sudo chmod 600 /swapfile
sudo mkswap /swapfile && sudo swapon /swapfile
echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab
```

### 5.4 Server: GitHub deploy key (read-only)

```bash
ssh-keygen -t ed25519 -C "<app>-server" -f ~/.ssh/<app>_deploy -N ""
cat ~/.ssh/<app>_deploy.pub            # GitHub repo → Settings → Deploy keys → Add (no write access)

cat >> ~/.ssh/config <<'EOF'
Host github.com
  IdentityFile ~/.ssh/<app>_deploy
  IdentitiesOnly yes
EOF
ssh -T git@github.com                  # "successfully authenticated"
```

One deploy key works for one repo. For a second app on the same server, use a host alias (e.g.
`Host github-<app>`) and clone with `git@github-<app>:owner/repo.git`.

### 5.5 Server: folder, clone, certificates folder

```bash
sudo mkdir -p /opt/<app> && sudo chown ubuntu:ubuntu /opt/<app>
cd /opt/<app>
git clone <repo> src
mkdir -p certs certbot/conf certbot/www
curl -o certs/global-bundle.pem https://truststore.pki.rds.amazonaws.com/global/global-bundle.pem
```

### 5.6 Your machine: copy config and secrets

```bash
scp -i key.pem deploy/docker-compose.yml deploy/nginx.conf ubuntu@<EC2_IP>:/opt/<app>/
scp -i key.pem .env.production ubuntu@<EC2_IP>:/opt/<app>/.env
scp -i key.pem firebase-service-account.json ubuntu@<EC2_IP>:/opt/<app>/
```

### 5.7 Server: permissions

```bash
cd /opt/<app>
chmod 600 .env firebase-service-account.json
sudo chown 1001:1001 firebase-service-account.json   # the container user (uid 1001) must read it
docker compose config > /dev/null && echo OK         # validates compose + .env, no WARN lines
```

### 5.8 Database on RDS (if not created yet)

```bash
docker run --rm postgres:17-alpine psql \
  'postgresql://<user>:<password>@<rds-endpoint>:5432/postgres?sslmode=require' \
  -c "CREATE DATABASE <db_name>;"
```

"already exists" is fine. If the command hangs, the RDS security group isn't allowing the EC2.

### 5.9 SSL certificate (first time, standalone)

nginx can't start without a certificate, so the first one is issued by certbot itself on port 80:

```bash
getent hosts <domain>                  # must print <EC2_IP>
docker compose run --rm -p 80:80 --entrypoint "certbot certonly --standalone \
  -d <domain> --email <email> --agree-tos --no-eff-email" certbot
ls certbot/conf/live/<domain>/         # fullchain.pem  privkey.pem
```

After this, the `certbot` service renews through nginx (`--webroot`) automatically.

### 5.10 Start, seed, check

```bash
docker compose up -d --build
docker compose ps                      # app → healthy
docker compose logs -f app             # migrations applied, server running
docker compose exec app npx prisma db seed
curl https://<domain>/health
```

Then point third-party services at the domain (Stripe webhook, admin panel `API_URL`, mobile app
base URL, CORS origins).

## 6. Day-to-day

| Change                      | Command (in `/opt/<app>`)                                                                              |
| --------------------------- | ------------------------------------------------------------------------------------------------------ |
| New code (incl. migrations) | `git -C src pull && docker compose up -d --build app && docker image prune -f`                         |
| `.env` only                 | `docker compose up -d app` (recreates the container; `restart` does **not** reload env)                |
| `nginx.conf`                | `docker compose restart nginx`                                                                         |
| Logs                        | `docker compose logs -f app` / `logs -f nginx`                                                         |
| Migration status            | `docker compose exec app npx prisma migrate status`                                                    |
| Seed                        | `docker compose exec app npx prisma db seed`                                                           |
| Renewal test                | `docker compose run --rm --entrypoint "certbot renew --dry-run --webroot -w /var/www/certbot" certbot` |

## 7. Pitfalls we hit (check these first)

| Symptom                                                                    | Cause                                                                                        | Fix                                               |
| -------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- | ------------------------------------------------- |
| No migrations applied in production                                        | `prisma/migrations` was git-ignored                                                          | commit the migrations folder                      |
| Secrets or local settings inside the image                                 | `.env` copied by `COPY . .`                                                                  | add `.env` and `.env.*` to `.dockerignore`        |
| `EACCES` on `/app/logs`                                                    | non-root user can't create the folder                                                        | `mkdir -p /app/logs && chown` in the Dockerfile   |
| `EACCES ... firebase-service-account.json`, app restarting                 | file is `chmod 600` and owned by `ubuntu` (uid 1000), container runs as uid 1001             | `sudo chown 1001:1001` the file                   |
| `WARN The "XYZ" variable is not set`                                       | compose interpolates `$XYZ` inside **double-quoted** `.env` values, silently cutting secrets | use **single quotes** for values containing `$`   |
| `.env` change has no effect                                                | `docker compose restart` keeps the old environment                                           | `docker compose up -d app`                        |
| `docker ps` shows the app "Up 10 seconds" while it was created minutes ago | crash loop                                                                                   | `docker compose logs --tail=80 app`               |
| `dotenv-flow ... no ".env*" files` in logs                                 | expected: env comes from `env_file`, not a file in the container                             | ignore                                            |
| RDS SSL error (`self-signed certificate in chain`)                         | RDS CA not trusted                                                                           | `certs/global-bundle.pem` + `NODE_EXTRA_CA_CERTS` |
| psql / app hangs connecting to RDS                                         | RDS security group                                                                           | allow 5432 from the EC2 security group            |
| certbot fails                                                              | DNS not pointing to the server yet, or Cloudflare proxy on                                   | wait for DNS, use DNS-only                        |
| nginx won't start: `cannot load certificate`                               | started before the first certificate                                                         | run step 5.9 first                                |
| Build killed / out of memory                                               | small instance                                                                               | add swap (5.3)                                    |
| `nano`-pasted compose fails                                                | broken indentation                                                                           | `docker compose config`, or copy with `scp`       |
