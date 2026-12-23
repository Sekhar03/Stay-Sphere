# Security Policy

## Supported Versions

Security updates and patches are actively maintained for the current `main` branch of **StaySphere** (`v1.x`).

| Version | Supported          |
| ------- | ------------------ |
| 1.x     | :white_check_mark: |
| < 1.0   | :x:                |

## Built-in Security Controls

- **Authentication & RBAC**: HTTP-only signed JWT sessions with role-based access control (`CUSTOMER_TENANT`, `PG_OWNER`, `PG_STAFF`, `SUPER_ADMIN`) and property ownership verification.
- **Input & URL Validation**: Strict Zod schema validation on all API routes, including protocol checks blocking `javascript:`, `data:`, and protocol-relative URLs.
- **Payment Integrity**: Server-side HMAC-SHA256 signature verification for payment callbacks and webhooks, plus transactional bed-hold isolation to prevent double-booking.
- **Sensitive Data Handling**: KYC documents and private media are served via authenticated `secure-view` routes rather than unauthenticated public URLs.

## Reporting a Vulnerability

If you discover a security vulnerability in StaySphere:

1. **Do not** open a public GitHub issue with exploit details.
2. Email **security@staysphere.in** (or use GitHub Private Vulnerability Reporting) with:
   - Affected endpoint, component, or file path
   - Reproduction steps or proof-of-concept
   - Potential impact assessment
3. We aim to acknowledge reports within **48 hours** and provide a remediation timeline within **7 business days**.
