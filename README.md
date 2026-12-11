# Sovereign — Personal AI Workspace

Local-first personal assistant with encrypted browser memory, role-based local AI, offline app shell, and explicit limits on what the AI can do.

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

## Capabilities

- **Encrypted memory:** AES-GCM with a PBKDF2-derived key; the key is not stored. Add, search, delete, export, and import encrypted vaults.
- **Portable memory:** encrypted manual backups can move between devices using the same passphrase. Automatic cloud sync and recovery are not provided.
- **Multi-role AI:** planner, memory analyst, and safety reviewer work in sequence using selected local Ollama models or a per-message opt-in cloud model. Saved notes are included only as relevant context to the local service.
- **Offline shell:** service worker caches the app after the first visit. Vault and deterministic planning remain available offline; Ollama AI requires the local service and installed model.
- **Selected-file assistance:** a user-selected text file (up to 256 KB) is read only after the user clicks Analyze and is sent only to local Ollama. No directory browsing or file writes.
- **Opt-in insights:** on-demand repetition counts and cautious recurrence estimates after three or more regularly spaced copies of a saved note. Estimates use only saved timestamps; there is no background monitoring.
- **Supervised code drafts:** local model can draft a small module; drafts are stored in the encrypted vault and can be reviewed, downloaded, or deleted. Generated code is never executed, installed, or allowed to modify app policy.
- **Encrypted activity log:** recent memory, backup, file-analysis, and code-draft events remain inside the encrypted vault.

## Security and scope

The Node server binds only to `127.0.0.1`; do not expose it to a LAN or the public internet. Its API has a strict static-file allowlist, loopback-host and same-origin checks, request limits, security headers, and a fixed loopback Ollama destination. The cloud route uses a fixed provider URL and keeps its API key on the server. The AI has no shell, arbitrary URL fetch, browser automation, device-control tools, or authority to write files. Choosing a file is the only file-read capability.

This is not a security-audited password manager. Browser storage may be cleared, and a forgotten passphrase cannot be recovered. An encrypted backup is still sensitive; keep it private. Do not store credentials or highly sensitive personal data. Local model output may be wrong or unsafe—review it.

**Not implemented:** autonomous Android/PC control, app/account integrations, automatic cross-device sync, background sensing, predictive surveillance, self-modifying core rules, and generated-code execution. These require additional threat modeling, permissions, and explicit product decisions; this prototype does not silently enable them.

## Development

No runtime package dependencies or build step are needed.

```sh
npm test
```
