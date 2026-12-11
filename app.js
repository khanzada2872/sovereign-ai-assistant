'use strict';

const STORAGE_KEY = 'sovereign.encrypted-vault.v1';
const PBKDF2_ITERATIONS = 310000;
const encoder = new TextEncoder();
const decoder = new TextDecoder();
let vaultKey = null;
let vaultData = { memories: [], proposals: [], audit: [] };
let isNewVault = false;
let toastTimer;

const $ = (selector) => document.querySelector(selector);
const gate = $('#vault-gate');

function bytesToBase64(bytes) {
  let binary = '';
  bytes.forEach((byte) => { binary += String.fromCharCode(byte); });
  return btoa(binary);
}
function base64ToBytes(value) {
  return Uint8Array.from(atob(value), (char) => char.charCodeAt(0));
}
async function deriveKey(passphrase, salt) {
  const material = await crypto.subtle.importKey('raw', encoder.encode(passphrase), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'PBKDF2', salt, iterations: PBKDF2_ITERATIONS, hash: 'SHA-256' }, material, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}
async function encryptVault(data, key, salt) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const encrypted = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, encoder.encode(JSON.stringify(data)));
  return { version: 1, kdf: 'PBKDF2-SHA-256', iterations: PBKDF2_ITERATIONS, salt: bytesToBase64(salt), iv: bytesToBase64(iv), ciphertext: bytesToBase64(new Uint8Array(encrypted)) };
}
async function decryptVault(envelope, passphrase) {
  if (envelope.version !== 1 || envelope.kdf !== 'PBKDF2-SHA-256') throw new Error('Unsupported backup format.');
  const key = await deriveKey(passphrase, base64ToBytes(envelope.salt));
  const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: base64ToBytes(envelope.iv) }, key, base64ToBytes(envelope.ciphertext));
  const data = JSON.parse(decoder.decode(plain));
  if (!data || !Array.isArray(data.memories)) throw new Error('Vault data is invalid.');
  return { key, data: { memories: data.memories, proposals: Array.isArray(data.proposals) ? data.proposals : [], audit: Array.isArray(data.audit) ? data.audit : [] } };
}
async function persistVault() {
  if (!vaultKey) throw new Error('Unlock the vault before saving.');
  const salt = base64ToBytes(JSON.parse(localStorage.getItem(STORAGE_KEY)).salt);
  const envelope = await encryptVault(vaultData, vaultKey, salt);
  localStorage.setItem(STORAGE_KEY, JSON.stringify(envelope));
  renderMemory();
  updateCounts();
}
function showToast(message) {
  const toast = $('#toast');
  toast.textContent = message;
  toast.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.remove('show'), 2600);
}
function audit(event) {
  vaultData.audit.unshift({ event, at: new Date().toISOString() });
  vaultData.audit = vaultData.audit.slice(0, 100);
}
function updateCounts() {
  $('#memory-count').textContent = String(vaultData.memories.length);
  $('#home-memory-count').textContent = String(vaultData.memories.length);
  $('#approval-count').textContent = String(vaultData.proposals.filter((item) => item.status === 'pending').length);
  $('#vault-state').textContent = vaultKey ? 'Vault unlocked' : 'Vault locked';
}
function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
}
function renderMemory() {
  const list = $('#memory-list');
  if (!list) return;
  const query = $('#memory-search').value.trim().toLocaleLowerCase();
  const items = vaultData.memories.filter((item) => item.text.toLocaleLowerCase().includes(query));
  $('#memory-result-count').textContent = `${items.length} ${items.length === 1 ? 'note' : 'notes'}`;
  if (!items.length) {
    list.innerHTML = `<div class="empty-state">${query ? 'No matching notes.' : 'Your vault is empty. Add a note above or tell the assistant “remember that …”.'}</div>`;
    return;
  }
  list.innerHTML = items.map((item) => `<article class="memory-item"><p>${escapeHtml(item.text)}</p><time>${new Date(item.createdAt).toLocaleString()}</time><button class="delete-memory" data-delete="${escapeHtml(item.id)}" aria-label="Delete note">×</button></article>`).join('');
}
function switchView(name) {
  document.querySelectorAll('.view').forEach((view) => view.classList.toggle('active', view.id === `view-${name}`));
  document.querySelectorAll('.nav-item').forEach((button) => button.classList.toggle('active', button.dataset.view === name));
  if (name === 'memory') renderMemory();
  window.scrollTo({ top: 0, behavior: 'smooth' });
}
function localResponse(text) {
  const trimmed = text.trim();
  const remember = trimmed.match(/^(?:remember(?: that)?|yaad rakho|note:?)\s+(.+)$/i);
  if (remember) return { text: `I'll save this to your encrypted memory: “${remember[1]}”`, memory: remember[1] };
  const query = trimmed.toLocaleLowerCase();
  const matches = vaultData.memories.filter((item) => query.split(/\s+/).some((word) => word.length > 3 && item.text.toLocaleLowerCase().includes(word))).slice(0, 4);
  if (matches.length) return { text: `I found ${matches.length} relevant ${matches.length === 1 ? 'note' : 'notes'} in your local memory:\n${matches.map((item) => `• ${item.text}`).join('\n')}` };
  return { text: `Here’s a safe starting plan for “${trimmed}”:\n1. Define the outcome you want.\n2. Break it into small, verifiable steps.\n3. Review each step before taking action.\n\nThis is a local demo response, not an AI model. I can’t access external apps or run actions.` };
}
function appendChat(text, type) {
  const message = document.createElement('div');
  message.className = `chat-message ${type === 'user' ? 'user-message' : 'assistant-message'}`;
  message.textContent = text;
  $('#chat-log').append(message);
  message.scrollIntoView({ block: 'nearest' });
}
async function submitMessage(text) {
  if (!text.trim()) return;
  appendChat(text, 'user');
  const response = localResponse(text);
  if (response.memory) {
    vaultData.memories.unshift({ id: crypto.randomUUID(), text: response.memory, createdAt: new Date().toISOString() });
    audit('memory.created');
    await persistVault();
  }
  appendChat(response.text, 'assistant');
}
function setGateMode(newVault) {
  isNewVault = newVault;
  $('#gate-title').textContent = newVault ? 'Create your private vault' : 'Unlock your vault';
  $('#gate-description').textContent = newVault ? 'Choose a strong passphrase. It encrypts your notes on this device; there is no reset or recovery service.' : 'Enter your passphrase to decrypt your private notes on this device.';
  $('#vault-confirm').hidden = !newVault;
  $('#confirm-label').hidden = !newVault;
  $('#vault-confirm').required = newVault;
  $('#vault-submit').textContent = newVault ? 'Create private vault' : 'Unlock vault';
  $('#vault-password').autocomplete = newVault ? 'new-password' : 'current-password';
  gate.hidden = false;
  setTimeout(() => $('#vault-password').focus(), 0);
}
async function onVaultSubmit(event) {
  event.preventDefault();
  const error = $('#vault-error');
  error.textContent = '';
  const passphrase = $('#vault-password').value;
  try {
    if (isNewVault) {
      if (passphrase.length < 8) throw new Error('Use at least 8 characters.');
      if (passphrase !== $('#vault-confirm').value) throw new Error('Passphrases do not match.');
      const salt = crypto.getRandomValues(new Uint8Array(16));
      vaultKey = await deriveKey(passphrase, salt);
      vaultData = { memories: [], proposals: [], audit: [] };
      localStorage.setItem(STORAGE_KEY, JSON.stringify(await encryptVault(vaultData, vaultKey, salt)));
      audit('vault.created');
      await persistVault();
    } else {
      const envelope = JSON.parse(localStorage.getItem(STORAGE_KEY));
      const unlocked = await decryptVault(envelope, passphrase);
      vaultKey = unlocked.key;
      vaultData = unlocked.data;
      audit('vault.unlocked');
      await persistVault();
    }
    gate.hidden = true;
    $('#vault-form').reset();
    updateCounts();
    showToast(isNewVault ? 'Private vault created on this device.' : 'Vault unlocked.');
  } catch (errorValue) {
    error.textContent = errorValue.name === 'OperationError' ? 'That passphrase did not unlock this vault.' : errorValue.message || 'Could not open the vault.';
  }
}
function lockVault() {
  vaultKey = null;
  vaultData = { memories: [], proposals: [], audit: [] };
  updateCounts();
  $('#memory-list').innerHTML = '';
  $('#memory-input').value = '';
  $('#chat-input').value = '';
  $('#chat-log').innerHTML = '<div class="chat-message assistant-message">Unlock your vault to use local memory.</div>';
  setGateMode(false);
}
async function exportBackup() {
  const envelope = JSON.parse(localStorage.getItem(STORAGE_KEY));
  const file = new Blob([JSON.stringify(envelope, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(file);
  const link = document.createElement('a');
  link.href = url;
  link.download = `sovereign-vault-${new Date().toISOString().slice(0, 10)}.json`;
  link.click();
  URL.revokeObjectURL(url);
  audit('backup.exported');
  await persistVault();
  showToast('Encrypted backup exported. Keep it private.');
}
async function importBackup(file, passphrase) {
  const incoming = JSON.parse(await file.text());
  const unlocked = await decryptVault(incoming, passphrase);
  vaultKey = unlocked.key;
  vaultData = unlocked.data;
  localStorage.setItem(STORAGE_KEY, JSON.stringify(incoming));
  audit('backup.imported');
  await persistVault();
  updateCounts();
  renderMemory();
  showToast('Encrypted backup imported.');
}

function bindEvents() {
  document.querySelectorAll('.nav-item').forEach((button) => button.addEventListener('click', () => switchView(button.dataset.view)));
  document.querySelectorAll('[data-goto]').forEach((button) => button.addEventListener('click', () => switchView(button.dataset.goto)));
  $('#vault-form').addEventListener('submit', onVaultSubmit);
  $('#lock-button').addEventListener('click', lockVault);
  $('#settings-lock').addEventListener('click', lockVault);
  $('#chat-form').addEventListener('submit', async (event) => {
    event.preventDefault();
    const input = $('#chat-input');
    const text = input.value;
    input.value = '';
    try { await submitMessage(text); } catch (error) { showToast(`Could not save memory: ${error.message}`); }
  });
  $('#save-memory').addEventListener('click', async () => {
    const input = $('#memory-input');
    const text = input.value.trim();
    if (!text) return showToast('Write a note first.');
    vaultData.memories.unshift({ id: crypto.randomUUID(), text, createdAt: new Date().toISOString() });
    audit('memory.created');
    try { await persistVault(); input.value = ''; showToast('Note encrypted and saved.'); } catch (error) { showToast(`Could not save note: ${error.message}`); }
  });
  $('#memory-search').addEventListener('input', renderMemory);
  $('#memory-list').addEventListener('click', async (event) => {
    const button = event.target.closest('[data-delete]');
    if (!button) return;
    vaultData.memories = vaultData.memories.filter((item) => item.id !== button.dataset.delete);
    audit('memory.deleted');
    try { await persistVault(); showToast('Memory deleted.'); } catch (error) { showToast(`Could not delete memory: ${error.message}`); }
  });
  $('#export-backup').addEventListener('click', () => exportBackup().catch((error) => showToast(`Export failed: ${error.message}`)));
  $('#import-backup').addEventListener('click', () => $('#backup-file').click());
  $('#backup-file').addEventListener('change', async (event) => {
    const file = event.target.files[0];
    if (!file) return;
    if (!confirm('Replace this browser vault with the selected encrypted backup?')) { event.target.value = ''; return; }
    const passphrase = window.prompt('Enter the passphrase used to encrypt this backup:');
    if (passphrase === null) { event.target.value = ''; return; }
    try { await importBackup(file, passphrase); } catch (error) { showToast(error.name === 'OperationError' ? 'Backup passphrase is incorrect.' : `Import failed: ${error.message}`); }
    event.target.value = '';
  });
}

async function start() {
  bindEvents();
  if (!window.crypto?.subtle || !window.isSecureContext) {
    $('#gate-title').textContent = 'Secure browser required';
    $('#gate-description').textContent = 'Web Crypto is unavailable. Open this app through HTTPS or localhost to use encrypted memory.';
    $('#vault-form').hidden = true;
    gate.hidden = false;
    return;
  }
  const stored = localStorage.getItem(STORAGE_KEY);
  updateCounts();
  setGateMode(!stored);
  if ('serviceWorker' in navigator && window.isSecureContext) navigator.serviceWorker.register('./sw.js').catch(() => {});
}
start().catch((error) => {
  $('#vault-error').textContent = `Startup failed: ${error.message}`;
  gate.hidden = false;
});
