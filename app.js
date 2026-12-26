'use strict';

const SUPABASE = 'https://jevyaslstibblwsurxuf.supabase.co';
const PUBLIC_KEY = 'sb_publishable_pZjN6CBtxc6Xe15h6dpkPw_03UwHPbq';
const REPO = 'rickgrimes21347-lab/project-vanta';
const RELEASE_PAGE = 'https://github.com/' + REPO + '/releases';
const VERSION = /^v\d{1,5}\.\d{1,5}\.\d{1,5}(?:\.\d{1,5})?$/;
const byId = id => document.getElementById(id);
let session = null;
let expirationTimer = null;
let authGeneration = 0;
let loading = false;
let releases = [];
let notes = new Map();
let notesAvailable = false;

function el(tag, className, value) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (value !== undefined) node.textContent = value;
  return node;
}
function status(id, value, type = '') {
  const node = byId(id);
  node.textContent = value;
  node.className = 'form-status' + (type ? ' ' + type : '');
}
async function request(url, options = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 13000);
  try {
    const response = await fetch(url, { ...options, signal: controller.signal, credentials: 'omit', cache: 'no-store', redirect: 'error' });
    if (!response.ok) {
      const error = new Error('Request failed');
      error.status = response.status;
      throw error;
    }
    const body = await response.text();
    return body ? JSON.parse(body) : null;
  } finally { clearTimeout(timer); }
}
async function cloud(path, { method = 'GET', body, token } = {}) {
  const headers = { apikey: PUBLIC_KEY, Accept: 'application/json' };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (token) headers.Authorization = 'Bearer ' + token;
  return request(SUPABASE + path, { method, headers, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
}
function dateLabel(date) {
  const parsed = new Date(date);
  return Number.isNaN(parsed.getTime()) ? '' : new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium' }).format(parsed);
}
function releaseUrl(tag) {
  return RELEASE_PAGE + '/tag/' + encodeURIComponent(tag);
}
function signedAssetsPresent(release) {
  const names = new Set((Array.isArray(release.assets) ? release.assets : []).map(asset => asset.name));
  return ['Vanta.App.exe', 'Vanta.manifest', 'Vanta.manifest.sig'].every(name => names.has(name));
}
function cleanRelease(item) {
  return {
    tag: item.tag_name, title: typeof item.name === 'string' ? item.name.slice(0,100) : '',
    body: typeof item.body === 'string' ? item.body.slice(0,12000) : '',
    published: item.published_at, signedAssets: signedAssetsPresent(item)
  };
}
async function readNotes() {
  const result = await cloud('/rest/v1/wd_site_release_notes?select=version,title,notes&limit=1000');
  if (!Array.isArray(result)) throw new Error('Release notes unavailable');
  const map = new Map();
  for (const row of result) {
    if (VERSION.test(row.version) && typeof row.title === 'string' && typeof row.notes === 'string') {
      map.set(row.version, { title: row.title.slice(0,100), notes: row.notes.slice(0,4000) });
    }
  }
  return map;
}
function empty(text) {
  const list = byId('release-list');
  list.replaceChildren(el('div', 'empty-state', text));
}
function renderReleases() {
  const list = byId('release-list');
  list.replaceChildren();
  const button = byId('download-main');
  button.href = RELEASE_PAGE;
  if (!releases.length) {
    empty('No published stable releases found.');
    byId('latest-status').textContent = 'No public build is listed yet.';
    button.textContent = 'View downloads ↓';
    return;
  }
  // GitHub publication date is displayed, not a local version guess.
  const latest = releases[0];
  button.href = releaseUrl(latest.tag);
  button.textContent = 'View ' + latest.tag + ' ↓';
  byId('latest-status').textContent = 'Latest listed release: ' + latest.tag + (latest.published ? ' · ' + dateLabel(latest.published) : '');
  releases.slice(0, 8).forEach((release, index) => {
    const custom = notes.get(release.tag);
    const card = el('article', 'release-card');
    const top = el('div', 'release-top');
    const info = el('div', 'release-info');
    const label = el('div', 'release-label');
    label.append(el('h3', '', custom?.title || release.title || release.tag));
    label.append(el('span', 'release-tag', release.tag));
    if (index === 0) label.append(el('span', 'release-tag', 'Latest'));
    info.append(label, el('p', 'release-date', dateLabel(release.published) + (release.signedAssets ? ' · Update assets listed' : '')));
    const link = el('a', 'button secondary', 'View release ↗');
    link.href = releaseUrl(release.tag);
    link.target = '_blank'; link.rel = 'noopener noreferrer';
    top.append(info, link);
    card.append(top);
    const text = custom?.notes || release.body;
    if (text) {
      const detail = el('details', 'release-note');
      detail.append(el('summary', '', 'Release notes'), el('p', '', text));
      card.append(detail);
    }
    list.append(card);
  });
}
function updateAdminVersions(selected = '') {
  const select = byId('release-select');
  select.replaceChildren(el('option', '', 'Select a release'));
  select.options[0].value = '';
  for (const release of releases) {
    if (!release.signedAssets) continue;
    const option = el('option', '', release.tag + (notes.has(release.tag) ? ' · Notes published' : ''));
    option.value = release.tag;
    select.append(option);
  }
  select.value = [...select.options].some(option => option.value === selected) ? selected : '';
  setReleaseFields();
}
function setReleaseFields() {
  const tag = byId('release-select').value;
  const release = releases.find(r => r.tag === tag);
  const existing = notes.get(tag);
  byId('release-title').value = existing?.title || release?.title || tag;
  byId('release-notes').value = existing?.notes || '';
  byId('publish-notes').disabled = !tag || !notesAvailable || session?.role !== 'owner';
  byId('remove-notes').disabled = !existing || !notesAvailable || session?.role !== 'owner';
}
async function loadReleases() {
  if (loading) return;
  loading = true;
  byId('refresh-releases').disabled = true;
  byId('admin-refresh').disabled = true;
  const selected = byId('release-select').value;
  try {
    const [github, cloudNotes] = await Promise.allSettled([
      request('https://api.github.com/repos/' + REPO + '/releases?per_page=50', { headers: { Accept: 'application/vnd.github+json' } }),
      readNotes()
    ]);
    notesAvailable = cloudNotes.status === 'fulfilled';
    notes = notesAvailable ? cloudNotes.value : new Map();
    if (github.status === 'fulfilled' && Array.isArray(github.value)) {
      releases = github.value.filter(item => item && !item.draft && !item.prerelease && VERSION.test(item.tag_name)).map(cleanRelease)
        .sort((a,b) => (Date.parse(b.published) || 0) - (Date.parse(a.published) || 0));
      renderReleases();
    } else {
      releases = [];
      empty('Release service is unavailable. Use the GitHub Releases page or try again.');
      byId('latest-status').textContent = 'Release check unavailable.';
      byId('download-main').href = RELEASE_PAGE;
      byId('download-main').textContent = 'View downloads ↓';
    }
    updateAdminVersions(selected);
    if (session?.role === 'owner') {
      if (!notesAvailable) status('release-status','Website release database is unavailable. Run Website-Setup.sql first.','error');
      else if (!releases.some(release => release.signedAssets)) status('release-status','Publish a GitHub release with the three Vanta update assets first.');
      else status('release-status','');
    }
  } finally {
    loading = false;
    byId('refresh-releases').disabled = false;
    byId('admin-refresh').disabled = false;
  }
}
function clearSession(message = '') {
  clearTimeout(expirationTimer);
  session = null;
  authGeneration++;
  byId('account-label').textContent = 'Sign in';
  byId('login-view').hidden = false;
  byId('profile-view').hidden = true;
  byId('release-admin').hidden = true;
  byId('password').value = '';
  byId('release-form').reset();
  byId('account-dialog').setAttribute('aria-labelledby','dialog-title');
  status('login-status', message);
}
function showSession(profile, token, seconds) {
  const userName = typeof profile.username === 'string' ? profile.username.slice(0,30) : 'Cloud account';
  const suspended = profile.suspended_until && Date.parse(profile.suspended_until) > Date.now();
  if (suspended) throw new Error('This account is currently suspended.');
  const claims = JSON.parse(atob(token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')));
  session = { token, id: claims.sub, email: claims.email || '', role: profile.role, expiresAt: Date.now() + seconds * 1000 };
  byId('account-label').textContent = 'Account';
  byId('login-view').hidden = true;
  byId('profile-view').hidden = false;
  byId('profile-name').textContent = userName;
  byId('account-dialog').setAttribute('aria-labelledby','profile-name');
  byId('profile-role').textContent = profile.role === 'owner' ? 'Owner' : (profile.role === 'admin' ? 'Administrator' : 'Member');
  byId('release-admin').hidden = profile.role !== 'owner';
  status('account-status','');
  status('release-status','');
  updateAdminVersions();
  if (profile.role === 'owner') loadReleases();
  // Access tokens remain only in memory. A reload requires a new sign-in.
  expirationTimer = setTimeout(() => clearSession('Session expired. Sign in again.'), Math.max(1000, (seconds - 5) * 1000));
}
function errorText(error) {
  if (error.status === 401) return 'Session expired or sign-in rejected. Sign in again.';
  if (error.status === 403) return 'You do not have permission for this action.';
  if (error.status === 429) return 'Too many requests. Try again later.';
  return 'The service could not complete the request. Try again later.';
}
byId('account-open').addEventListener('click', () => {
  if (session && session.expiresAt <= Date.now()) clearSession('Session expired. Sign in again.');
  byId('account-dialog').showModal();
});
byId('account-close').addEventListener('click', () => byId('account-dialog').close());
byId('account-dialog').addEventListener('close', () => { byId('password').value = ''; });
byId('login-form').addEventListener('submit', async event => {
  event.preventDefault();
  const button = byId('login-submit');
  if (button.disabled) return;
  const generation = ++authGeneration;
  button.disabled = true;
  button.textContent = 'Signing in…';
  status('login-status','');
  let password = byId('password').value;
  const email = byId('email').value.trim();
  byId('password').value = '';
  try {
    const payload = await cloud('/auth/v1/token?grant_type=password', { method:'POST', body:{ email,password } });
    password = '';
    if (generation !== authGeneration) return;
    if (!payload || typeof payload.access_token !== 'string' || !/^[0-9a-f-]{36}$/i.test(payload.user?.id || '') || !Number.isFinite(payload.expires_in) || payload.expires_in <= 0) throw new Error('Invalid sign-in response');
    const rows = await cloud('/rest/v1/wd_profiles?select=username,role,suspended_until&id=eq.' + encodeURIComponent(payload.user.id) + '&limit=1', { token: payload.access_token });
    if (generation !== authGeneration) return;
    if (!Array.isArray(rows) || rows.length !== 1) {
      status('login-status','No cloud profile found. Sign into the desktop app first.','error');
      return;
    }
    const profile = rows[0];
    if (profile.suspended_until && Date.parse(profile.suspended_until) > Date.now()) {
      status('login-status','This account is currently suspended.','error');
      return;
    }
    showSession(profile, payload.access_token, Math.min(payload.expires_in, 3600));
  } catch (error) {
    if (generation === authGeneration) status('login-status',error.status === 400 || error.status === 401 ? 'Incorrect email or password, or email is not confirmed.' : errorText(error),'error');
  } finally {
    password = '';
    button.disabled = false;
    button.textContent = 'Sign in';
  }
});
byId('signout').addEventListener('click', () => {
  const token = session?.token;
  clearSession('Signed out.');
  if (token) cloud('/auth/v1/logout?scope=local',{ method:'POST',token }).catch(() => {});
});
async function changeNotes(remove = false) {
  if (!session || session.role !== 'owner' || session.expiresAt <= Date.now() || !notesAvailable) return;
  const tag = byId('release-select').value;
  if (!VERSION.test(tag) || !releases.some(r => r.tag === tag && r.signedAssets)) return;
  const current = session;
  const title = byId('release-title').value.trim();
  const text = byId('release-notes').value.trim();
  if (!remove && (!title || !text || title.length > 100 || text.length > 4000)) {
    status('release-status','Enter a title and release notes.','error'); return;
  }
  if (remove && !window.confirm('Remove website notes for ' + tag + '? The GitHub release remains available.')) return;
  byId('publish-notes').disabled = byId('remove-notes').disabled = true;
  byId('release-select').disabled = true;
  status('release-status',remove ? 'Removing…' : 'Publishing…');
  try {
    await cloud('/rest/v1/rpc/' + (remove ? 'wd_site_release_remove' : 'wd_site_release_put'), {
      method:'POST',token:current.token,
      body:remove ? { p_version:tag } : { p_version:tag,p_title:title,p_notes:text }
    });
    if (session !== current) return;
    notes = await readNotes();
    if (session !== current) return;
    renderReleases();
    updateAdminVersions(tag);
    status('release-status',remove ? 'Website notes removed.' : 'Release notes published.','success');
  } catch (error) {
    if (session !== current) return;
    if (error.status === 401) clearSession('Session expired. Sign in again.');
    else status('release-status',errorText(error),'error');
  } finally {
    byId('release-select').disabled = false;
    setReleaseFields();
  }
}
byId('release-select').addEventListener('change', () => { setReleaseFields(); status('release-status',''); });
byId('release-form').addEventListener('submit', event => { event.preventDefault(); changeNotes(); });
byId('remove-notes').addEventListener('click', () => changeNotes(true));
byId('refresh-releases').addEventListener('click', loadReleases);
byId('admin-refresh').addEventListener('click', loadReleases);
loadReleases();

// Premium: man skal være logget ind, så betalingen kan kobles til kontoen
const PAYMENT_LINK = 'https://buy.stripe.com/REPLACE_WITH_YOUR_LINK';
byId('buy-premium').addEventListener('click', event => {
  event.preventDefault();
  if (!session || session.expiresAt <= Date.now()) {
    if (session) clearSession();
    byId('account-dialog').showModal();
    status('login-status', 'Sign in first, then press Get Premium again.');
    return;
  }
  const url = new URL(PAYMENT_LINK);
  url.searchParams.set('client_reference_id', session.id);
  if (session.email) url.searchParams.set('prefilled_email', session.email);
  location.assign(url);
});
