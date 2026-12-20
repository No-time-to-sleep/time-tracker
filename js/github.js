// Синхронизация с GitHub: data.json в публичном репозитории.
// Токен передаётся только из браузера (localStorage) и не хранится в коде.

import { normalizeData, mergeData, contentKey } from './core.js';

export const REPO = {
  owner: 'No-time-to-sleep',
  repo: 'time-tracker',
  branch: 'main',
  pagesUrl: 'https://no-time-to-sleep.github.io/time-tracker/',
  rawBase: 'https://raw.githubusercontent.com/No-time-to-sleep/time-tracker/main/'
};

export const API_BASE = 'https://api.github.com';

// Прокси для OAuth Device Flow (Cloudflare Worker): GitHub не отдаёт CORS браузеру.
export const OAUTH_PROXY = 'https://dela-api.notimetosleep.pro';
// Client ID OAuth-приложения GitHub (публичный, не секрет).
export const OAUTH_CLIENT_ID = '';

function b64EncodeUtf8(str) {
  const bytes = new TextEncoder().encode(str);
  let bin = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    bin += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
  }
  return btoa(bin);
}

function b64DecodeUtf8(b64) {
  const bin = atob(String(b64).replace(/\s+/g, ''));
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new TextDecoder().decode(bytes);
}

async function fetchJson(url, options = {}, timeoutMs = 20000) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, { ...options, signal: ctrl.signal });
    const text = await res.text();
    let body = null;
    if (text) {
      try { body = JSON.parse(text); } catch (e) { body = text; }
    }
    return { ok: res.ok, status: res.status, body };
  } catch (e) {
    if (e && e.name === 'AbortError') throw new Error('GitHub не ответил вовремя');
    throw new Error('Нет связи с GitHub');
  } finally {
    clearTimeout(timer);
  }
}

function authHeaders(token) {
  return {
    'Authorization': 'Bearer ' + token,
    'Accept': 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28'
  };
}

function ghError(prefix, res) {
  const msg = res.body && typeof res.body === 'object' && res.body.message ? ' — ' + res.body.message : '';
  return new Error(`${prefix}: ${res.status}${msg}`);
}

function httpError(res, token) {
  if (res.status === 401) return new Error('GitHub не принял токен (401). Проверь, что токен не истёк и скопирован полностью.');
  if (res.status === 403) {
    const remaining = res.body && typeof res.body === 'object' && res.body.message ? res.body.message : '';
    return new Error('GitHub отказал в доступе (403). Нужен fine-grained token с правом Contents: Read and write на репозиторий ' + REPO.owner + '/' + REPO.repo + (remaining ? ' (' + remaining + ')' : ''));
  }
  return ghError('GitHub', res);
}

// token можно не передавать: тогда data.json читается анонимно через raw (только чтение).
export async function pullRemote({ token, apiBase = API_BASE } = {}) {
  const base = String(apiBase).replace(/\/$/, '');
  if (token) {
    const url = `${base}/repos/${REPO.owner}/${REPO.repo}/contents/data.json?ref=${REPO.branch}&t=${Date.now()}`;
    const res = await fetchJson(url, { headers: authHeaders(token), cache: 'no-store' });
    if (res.status === 404) return { data: null, sha: null };
    if (!res.ok) throw httpError(res, token);
    if (!res.body || typeof res.body !== 'object' || !res.body.content) throw new Error('GitHub вернул пустой data.json');
    const parsed = JSON.parse(b64DecodeUtf8(res.body.content));
    return { data: normalizeData(parsed), sha: res.body.sha || null };
  }
  const url = `${REPO.rawBase}data.json?t=${Date.now()}`;
  const res = await fetchJson(url, { cache: 'no-store' });
  if (res.status === 404) return { data: null, sha: null };
  if (!res.ok) throw httpError(res, '');
  const parsed = typeof res.body === 'string' ? JSON.parse(res.body) : res.body;
  return { data: normalizeData(parsed), sha: null };
}

// ---------- OAuth Device Flow ----------

export async function oauthStartDevice(clientId) {
  const res = await fetchJson(OAUTH_PROXY + '/device/code', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' },
    body: JSON.stringify({ client_id: clientId })
  });
  const data = res.body && typeof res.body === 'object' ? res.body : {};
  if (!res.ok || data.error || !data.device_code) {
    const msg = data.error_description || data.error || ('Сервис входа ответил ' + res.status);
    throw new Error(msg);
  }
  return {
    device_code: data.device_code,
    user_code: data.user_code,
    verification_uri: data.verification_uri || 'https://github.com/login/device',
    expires_in: Number(data.expires_in) || 900,
    interval: Number(data.interval) || 5
  };
}

export async function oauthPollToken(clientId, deviceCode) {
  const res = await fetchJson(OAUTH_PROXY + '/device/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' },
    body: JSON.stringify({ client_id: clientId, device_code: deviceCode })
  });
  const data = res.body && typeof res.body === 'object' ? res.body : {};
  return { status: res.status, data };
}

// Читает свежий data.json, сливает с локальным и записывает, если есть изменения.
// При конфликте (файл успели изменить) повторяет попытку.
export async function pushRemote({ token, data, apiBase = API_BASE, maxRetries = 4 } = {}) {
  if (!token) throw new Error('Не указан GitHub token');
  const base = String(apiBase).replace(/\/$/, '');
  const headers = authHeaders(token);
  let local = normalizeData(data);

  for (let attempt = 0; attempt < maxRetries; attempt++) {
    const getUrl = `${base}/repos/${REPO.owner}/${REPO.repo}/contents/data.json?ref=${REPO.branch}&t=${Date.now()}`;
    const get = await fetchJson(getUrl, { headers, cache: 'no-store' });

    let remote = null;
    let sha = null;
    if (get.ok && get.body && get.body.content) {
      remote = normalizeData(JSON.parse(b64DecodeUtf8(get.body.content)));
      sha = get.body.sha || null;
    } else if (get.status !== 404) {
      throw httpError(get, token);
    }

    const merged = remote ? mergeData(remote, local) : local;
    if (remote && contentKey(merged) === contentKey(remote)) {
      return { merged, changed: false };
    }

    const outgoing = JSON.parse(JSON.stringify(merged));
    outgoing.updatedAt = Date.now();
    const putBody = {
      message: 'Update data.json',
      content: b64EncodeUtf8(JSON.stringify(outgoing, null, 2)),
      branch: REPO.branch
    };
    if (sha) putBody.sha = sha;

    const put = await fetchJson(`${base}/repos/${REPO.owner}/${REPO.repo}/contents/data.json`, {
      method: 'PUT',
      headers: { ...headers, 'Content-Type': 'application/json' },
      body: JSON.stringify(putBody)
    });

    if (put.ok) return { merged: normalizeData(outgoing), changed: true };
    if (put.status === 409 || put.status === 422) {
      local = merged;
      await new Promise((resolve) => setTimeout(resolve, 250 * (attempt + 1)));
      continue;
    }
    throw httpError(put, token);
  }
  throw new Error('Не удалось сохранить: data.json на GitHub всё время меняется. Попробую ещё раз чуть позже.');
}
