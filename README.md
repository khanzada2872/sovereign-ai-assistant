# Sovereign — Personal AI Workspace

A small local-first prototype based on the product vision: independent planning, specialist roles, portable memory, offline availability, and owner-controlled permissions.

## Run locally

Serve this directory over `localhost` (Web Crypto and service workers require a secure context):

```sh
python3 -m http.server 8080
```

Open <http://localhost:8080>. On first use, create a passphrase of at least eight characters. Notes are encrypted in the browser with AES-GCM; the encryption key is derived with PBKDF2 and is not stored. Export an encrypted JSON backup from **Sovereign settings** to move the vault to another device. During import, enter the passphrase that encrypted that backup; the imported vault then uses that passphrase.

## What works in this MVP

- Responsive, installable-style dashboard and offline app shell.
- Browser-local encrypted notes, search, delete, and encrypted backup import/export.
- Local demo planner and memory lookup; the app makes no network requests.
- Permission status, owner-only policy boundary, and agent-role overview.

## Deliberate limits

This is a prototype, not an autonomous agent or a security-audited password manager. The “agents” are UI-level roles and the planner is deterministic demo logic, not an LLM. No Android/PC control, file access, third-party integrations, predictive monitoring, generated-code execution, cloud sync, or cross-device key recovery is implemented. Browser storage may be cleared; keep encrypted backups safe. Use a unique strong passphrase and do not store credentials or highly sensitive data here.

## Implementation

Static HTML/CSS/JavaScript, no build step, external fonts, or runtime dependencies. The service worker caches the application shell for offline reopening after the first successful load.
