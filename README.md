# Sovereign — Personal AI Workspace

Local-first personal assistant with encrypted browser memory, role-based local AI, offline app shell, optional self-hosted encrypted sync, and explicit limits on what the AI can do.

## Run it

Requirements: Node.js 20 or newer. For local AI, install [Ollama](https://ollama.com/) and at least one model supported by your hardware.

```sh
npm start
```

Open <http://127.0.0.1:8080>. Create a strong vault passphrase (minimum eight characters). To change the port, set `PORT` before `npm start`.

In another terminal, download an Ollama model, for example:

```sh
ollama pull qwen2.5:3b
```

Open **AI brain → Check local models** and choose a model for each role. Different models can be selected for planner, analyst, and reviewer. They may also use the same local model with distinct instructions. The AI brain sends local prompts only to Ollama at `127.0.0.1:11434`; if Ollama is unavailable, the assistant falls back to local rules.

Cloud AI is optional and disabled by default. To enable it, configure `OPENAI_API_KEY` in the environment of the local Node server before starting it (`OPENAI_MODEL` optionally selects a compatible chat model; default `gpt-4o-mini`). Never commit the key or enter it into the browser. The user must check **Use optional cloud AI for my next message** each time. That request and the agent's derived drafts are sent through the fixed OpenAI API endpoint; saved memory and selected file contents are excluded. The three specialist calls may incur provider charges and are subject to that provider's data policies. If no server key is configured, cloud requests fail closed.

## Encrypted multi-device sync

Sync is optional and self-hosted. The Python service stores the encrypted vault envelope only; it cannot decrypt your notes. Every device must use the same vault passphrase. Keep an encrypted manual backup before first sync, and keep the sync database private.

On the machine hosting the sync service, generate a unique bearer token and save it in a password manager. It is a credential; do not commit it:

```sh
python3 -c 'import secrets; print(secrets.token_urlsafe(48))'
```

Set that same saved token in the service environment:

```sh
export SYNC_TOKEN='paste-the-saved-token-here'
export SYNC_DB="$HOME/.local/share/sovereign/sync.sqlite3"
npm run sync-server
```

By default the service listens only on `127.0.0.1:8090`. To sync over a network, place it behind an HTTPS reverse proxy; set `SYNC_BIND=127.0.0.1` and do not expose the Python service directly. On **each device's local Node app server**, configure the same token and the HTTPS URL of the reverse proxy before starting `npm start`:

```sh
export SYNC_TOKEN='the-same-private-token-on-each-device'
export SYNC_URL='https://your-private-host.example/api/v1/vault'
npm start
```

Open **Sovereign settings → Encrypted multi-device sync**, enable **Auto sync**, and select **Sync now** when connecting another device. A separately created local vault has a different salt, even if it uses the same passphrase, so the first connection asks for the remote passphrase and confirmation. It then merges both vaults and adopts the remote vault's key; export a backup first if you need an independent copy. Devices using the same key merge notes by ID; deletions use tombstones, and revision conflicts trigger a pull/merge/retry. If sync is unavailable, changes remain saved locally and the UI reports that sync needs attention. The server is a single-vault endpoint, not a user-account or multi-tenant service.

## Optional desktop action companion

The small Python/C++ companion demonstrates a safe, explicit-per-action boundary on Linux. It can only request opening your home folder in the file manager; it cannot run shell commands, accept arbitrary paths, control Android, or execute AI-generated code.

```sh
mkdir -p .build
c++ -std=c++17 -O2 -Wall -Wextra -pedantic device_policy.cpp -o .build/device-policy
python3 desktop_companion.py --action open_home_folder
```

The companion checks the compiled C++ allowlist and asks you to type `yes` before launching the fixed `xdg-open` action. It is an opt-in example, not universal PC/app control.

## Capabilities

- **Encrypted memory:** AES-GCM with a PBKDF2-derived key; the key is not stored. Add, search, delete, export, and import encrypted vaults.
- **Portable memory:** encrypted manual backups can move between devices using the same passphrase. Optional automatic sync uses a self-hosted ciphertext-only Python service with revision conflict detection; no recovery service is provided.
- **Multi-role AI:** planner, memory analyst, and safety reviewer work in sequence using selected local Ollama models or a per-message opt-in cloud model. Saved notes are included only as relevant context to the local service.
- **Offline shell:** service worker caches the app after the first visit. Vault and deterministic planning remain available offline; Ollama AI requires the local service and installed model.
- **Selected-file assistance:** a user-selected text file (up to 256 KB) is read only after the user clicks Analyze and is sent only to local Ollama. No directory browsing or file writes.
- **Opt-in insights:** on-demand repetition counts and cautious recurrence estimates after three or more regularly spaced copies of a saved note. Estimates use only saved timestamps; there is no background monitoring.
- **Supervised code drafts:** local model can draft a small module; drafts are stored in the encrypted vault and can be reviewed, downloaded, or deleted. Generated code is never executed, installed, or allowed to modify app policy.
- **Encrypted activity log:** recent memory, backup, file-analysis, and code-draft events remain inside the encrypted vault.

## Security and scope

The Node server binds only to `127.0.0.1`; do not expose it to a LAN or the public internet. Its API has a strict static-file allowlist, loopback-host and same-origin checks, request limits, security headers, and a fixed loopback Ollama destination. The cloud route uses a fixed provider URL and keeps its API key on the server. The AI has no shell, arbitrary URL fetch, browser automation, device-control tools, or authority to write files. Choosing a file is the only file-read capability.

This is not a security-audited password manager. Browser storage may be cleared, and a forgotten passphrase cannot be recovered. An encrypted backup is still sensitive; keep it private. Do not store credentials or highly sensitive personal data. Local model output may be wrong or unsafe—review it.

**Not implemented:** universal Android/PC/app control, app/account integrations, background sensing, predictive surveillance, self-modifying core rules, and generated-code execution. The optional desktop companion only opens the home folder after explicit confirmation. These broader capabilities require additional threat modeling and permissions; this prototype does not silently enable them.

## Development

No Node runtime package dependencies or web build step are needed. Python 3 is required for the optional sync service and companion; a C++17 compiler is required to build the companion's policy gate.

```sh
npm test
```
