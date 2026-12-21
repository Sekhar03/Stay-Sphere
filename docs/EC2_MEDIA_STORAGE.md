# Amazon EC2 Image & Document Storage Guide

StaySphere supports storing all uploaded images (property photos, 360° panoramas, profile pictures) and documents (KYC IDs, rental agreements, maintenance tickets) on an **Amazon EC2** instance backed by an **EBS volume**.

## Mode A: Remote EC2 Media Server (Vercel / External App -> EC2)

Use this mode if your Next.js app is deployed on Vercel (or another host) and you want all images and documents saved persistently on an Amazon EC2 instance.

### 1. Prepare the EC2 Instance (Ubuntu / Amazon Linux)

Create and mount an EBS volume (or use `/var/lib/staysphere/media`):

```bash
sudo mkdir -p /var/lib/staysphere/media
sudo chown -R $USER:$USER /var/lib/staysphere/media
```

Copy `scripts/ec2-media-server.mjs` to your EC2 instance (e.g. `/opt/staysphere/ec2-media-server.mjs`).

### 2. Run as a `systemd` Service

Generate a strong token:

```bash
openssl rand -hex 32
```

Create `/etc/systemd/system/staysphere-media.service`:

```ini
[Unit]
Description=StaySphere EC2 Media & Document Storage Server
After=network.target

[Service]
Type=simple
User=ubuntu
Environment=EC2_STORAGE_TOKEN=REPLACE_WITH_YOUR_GENERATED_HEX_TOKEN
Environment=EC2_MEDIA_DIR=/var/lib/staysphere/media
Environment=EC2_MEDIA_PORT=4000
Environment=EC2_MAX_UPLOAD_MB=25
ExecStart=/usr/bin/node /opt/staysphere/ec2-media-server.mjs
Restart=always
RestartSec=3

[Install]
WantedBy=multi-user.target
```

Enable and start the service:

```bash
sudo systemctl daemon-reload
sudo systemctl enable --now staysphere-media
curl http://127.0.0.1:4000/health
```

### 3. Expose via HTTPS (Nginx + Let's Encrypt)

Put Nginx with TLS in front of port `4000` (e.g. `https://media.yourdomain.com`) and restrict Security Group inbound rules to `443` (and `22` for SSH). Set `client_max_body_size 25M;` in your Nginx server block.

### 4. Configure Next.js `.env`

```env
EC2_STORAGE_URL="https://media.yourdomain.com"
EC2_STORAGE_TOKEN="REPLACE_WITH_YOUR_GENERATED_HEX_TOKEN"
# Optional: if Nginx serves /var/lib/staysphere/media/public directly
# EC2_STORAGE_PUBLIC_URL="https://media.yourdomain.com/objects"
```

When `EC2_STORAGE_PUBLIC_URL` is unset, public images are served automatically via `/api/media/public?key=...`, and private KYC/agreement documents are served only to authorized users via `/api/media/file/[id]` and `/api/media/secure-view`.

---

## Mode B: Next.js Hosted Directly on EC2

If you run the Next.js server itself on EC2, point `MEDIA_STORAGE_DIR` to your persistent EBS mount so uploads survive deployments:

```env
MEDIA_STORAGE_DIR="/var/lib/staysphere/media"
```
