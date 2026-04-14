const launchBtn = document.getElementById('launch');
const statusEl = document.getElementById('status');
const emptyEl = document.getElementById('empty');
const metaEl = document.getElementById('meta');
const resultsEl = document.getElementById('results');
const cardTemplate = document.getElementById('card-template');

let elapsedTimer = null;

function setStatus(text, kind) {
  statusEl.textContent = text || '';
  statusEl.className = 'status' + (kind === 'error' ? ' error' : '');
}

function startTimer() {
  const started = Date.now();
  elapsedTimer = setInterval(() => {
    const s = Math.round((Date.now() - started) / 1000);
    setStatus(`Recherche en cours… ${s}s écoulées (Claude peut mettre jusqu'à 2 min).`);
  }, 1000);
}

function stopTimer() {
  if (elapsedTimer) {
    clearInterval(elapsedTimer);
    elapsedTimer = null;
  }
}

launchBtn.addEventListener('click', async () => {
  launchBtn.disabled = true;
  launchBtn.classList.add('loading');
  launchBtn.querySelector('.btn__label').textContent = 'Recherche';
  emptyEl.hidden = true;
  metaEl.hidden = true;
  resultsEl.innerHTML = '';
  startTimer();

  try {
    const resp = await fetch('/api/search', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({})
    });

    const data = await resp.json();
    stopTimer();

    if (!resp.ok) {
      throw new Error(data.error || `Erreur ${resp.status}`);
    }

    if (!data.companies || !data.companies.length) {
      setStatus("Aucune entreprise n'a pu être extraite de la réponse.", 'error');
      emptyEl.hidden = false;
      return;
    }

    renderMeta(data);
    data.companies.forEach(renderCard);
    setStatus(`${data.companies.length} entreprises trouvées en ${data.meta.duration_seconds}s.`);
  } catch (err) {
    stopTimer();
    console.error(err);
    setStatus('Erreur : ' + err.message, 'error');
    emptyEl.hidden = false;
  } finally {
    launchBtn.disabled = false;
    launchBtn.classList.remove('loading');
    launchBtn.querySelector('.btn__label').textContent = 'Relancer la recherche';
  }
});

function renderMeta(data) {
  metaEl.hidden = false;
  document.getElementById('meta-count').textContent = data.companies.length;
  document.getElementById('meta-searches').textContent = data.meta.web_searches;
  document.getElementById('meta-duration').textContent = data.meta.duration_seconds + 's';
  document.getElementById('meta-tokens').textContent =
    `${data.meta.input_tokens}↓ / ${data.meta.output_tokens}↑`;
}

function renderCard(company) {
  const node = cardTemplate.content.cloneNode(true);
  const root = node.querySelector('.card');

  root.querySelector('.card__name').textContent = company.name || 'Sans nom';
  root.querySelector('.card__sector').textContent = company.sector || '—';
  root.querySelector('.card__badge').textContent = company.location || 'France';
  root.querySelector('.card__desc').textContent = company.description || '';

  root.querySelector('.card__location').textContent = company.location || '—';
  root.querySelector('.card__employees').textContent = company.employees || '—';
  root.querySelector('.card__revenue').textContent = company.revenue || '—';
  root.querySelector('.card__founded').textContent = company.founded || '—';

  root.querySelector('.card__ceo-title').textContent = company.ceo_title || 'Dirigeant';
  root.querySelector('.card__ceo-name').textContent = company.ceo_name || '—';
  root.querySelector('.card__ceo-email').textContent = company.ceo_email || '—';
  root.querySelector('.card__ceo-email').title = company.ceo_email || '';

  const archaicList = root.querySelector('.card__archaic-list');
  (company.archaic_points || []).forEach(p => {
    const li = document.createElement('li');
    li.textContent = p;
    archaicList.appendChild(li);
  });

  root.querySelector('.card__email-subject').textContent = company.email_subject || '';
  root.querySelector('.card__email-body').textContent = company.email_body || '';

  // Copy email
  const copyBtn = root.querySelector('.card__copy');
  copyBtn.addEventListener('click', () => {
    const body = `Objet : ${company.email_subject}\n\n${company.email_body}`;
    navigator.clipboard.writeText(body).then(() => {
      copyBtn.textContent = '✓ Copié';
      copyBtn.classList.add('copied');
      setTimeout(() => {
        copyBtn.textContent = "Copier l'email";
        copyBtn.classList.remove('copied');
      }, 2000);
    });
  });

  // Visit site
  const visitBtn = root.querySelector('.card__visit');
  if (company.website) {
    visitBtn.href = company.website;
  } else {
    visitBtn.setAttribute('aria-disabled', 'true');
    visitBtn.style.pointerEvents = 'none';
    visitBtn.style.opacity = '0.5';
  }

  // Use → spawn Claude Code pour refondre le site (SSE streaming)
  const useBtn = root.querySelector('.card__use');
  useBtn.addEventListener('click', () => {
    useBtn.disabled = true;
    const original = useBtn.textContent;
    useBtn.textContent = 'Refonte en cours…';

    runRefonte(company)
      .then(result => {
        useBtn.textContent = result.ok ? '✓ Terminé' : 'Erreur ✕';
      })
      .catch(err => {
        console.error(err);
        useBtn.textContent = 'Erreur ✕';
      })
      .finally(() => {
        setTimeout(() => {
          useBtn.textContent = original;
          useBtn.disabled = false;
        }, 3500);
      });
  });

  resultsEl.appendChild(node);
}

/* ============================================================ */
/*  Refonte — modale de progression + consommation SSE           */
/* ============================================================ */

const modal = document.getElementById('progress-modal');
const timelineEl = document.getElementById('progress-timeline');
const companyEl = modal.querySelector('.modal__company');
const elapsedEl = modal.querySelector('.modal__elapsed');
const entryTemplate = document.getElementById('timeline-entry-template');

let elapsedInterval = null;
let activeAbort = null;

modal.addEventListener('click', (e) => {
  if (e.target.dataset?.close) closeModal();
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && !modal.hidden) closeModal();
});

function openModal(company) {
  timelineEl.innerHTML = '';
  companyEl.textContent = `${company.name} — ${company.website}`;
  modal.hidden = false;
  modal.setAttribute('aria-hidden', 'false');
  document.body.style.overflow = 'hidden';

  const start = Date.now();
  elapsedEl.textContent = '0s';
  elapsedInterval = setInterval(() => {
    elapsedEl.textContent = `${Math.round((Date.now() - start) / 1000)}s`;
  }, 1000);
}

function closeModal() {
  modal.hidden = true;
  modal.setAttribute('aria-hidden', 'true');
  document.body.style.overflow = '';
  if (elapsedInterval) {
    clearInterval(elapsedInterval);
    elapsedInterval = null;
  }
  if (activeAbort) {
    activeAbort.abort();
    activeAbort = null;
  }
}

function addEntry({ icon, label, detail = '', variant = '', html = false }) {
  const node = entryTemplate.content.cloneNode(true);
  const root = node.querySelector('.tl__entry');
  if (variant) root.classList.add(`tl__entry--${variant}`);
  root.querySelector('.tl__icon').textContent = icon;
  root.querySelector('.tl__label').textContent = label;
  const detailEl = root.querySelector('.tl__detail');
  if (html && detail) {
    detailEl.innerHTML = detail;
  } else {
    detailEl.textContent = detail;
  }
  timelineEl.appendChild(node);
  timelineEl.scrollTop = timelineEl.scrollHeight;
  return root;
}

async function runRefonte(company) {
  openModal(company);
  const controller = new AbortController();
  activeAbort = controller;

  try {
    const resp = await fetch('/api/refonte', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ company }),
      signal: controller.signal
    });

    if (!resp.ok) {
      // Erreur immédiate (400/500 non-SSE)
      const errJson = await resp.json().catch(() => ({ error: `HTTP ${resp.status}` }));
      addEntry({ icon: '✕', label: 'Erreur', detail: errJson.error || 'Erreur inconnue', variant: 'error' });
      return { ok: false };
    }

    const reader = resp.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let finished = false;

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const parts = buffer.split('\n\n');
      buffer = parts.pop() || '';
      for (const part of parts) {
        const evt = parseSSE(part);
        if (!evt) continue;
        const wasFinal = handleSSEEvent(evt.event, evt.data);
        if (wasFinal) finished = true;
      }
    }

    return { ok: finished };
  } catch (err) {
    if (err.name === 'AbortError') return { ok: false };
    addEntry({ icon: '✕', label: 'Erreur réseau', detail: err.message, variant: 'error' });
    return { ok: false };
  } finally {
    if (elapsedInterval) {
      clearInterval(elapsedInterval);
      elapsedInterval = null;
    }
    activeAbort = null;
  }
}

function parseSSE(block) {
  const lines = block.split('\n');
  let event = 'message';
  let dataStr = '';
  for (const line of lines) {
    if (line.startsWith('event:')) event = line.slice(6).trim();
    else if (line.startsWith('data:')) dataStr += line.slice(5).trim();
  }
  if (!dataStr) return null;
  try {
    return { event, data: JSON.parse(dataStr) };
  } catch {
    return { event, data: { raw: dataStr } };
  }
}

function handleSSEEvent(event, data) {
  if (event === 'status') {
    const stageMap = {
      'workspace':  { icon: '📁', label: data.message || 'Workspace créé' },
      'agent-start':{ icon: '🤖', label: data.message || 'Agent démarré' },
      'agent-done': { icon: '✓',  label: data.message || 'Agent terminé', variant: 'done' },
      'done':       { icon: '✨', label: data.message || 'Refonte terminée', variant: 'done' }
    };
    const preset = stageMap[data.stage] || { icon: '•', label: data.message || data.stage };

    if (data.stage === 'done' && Array.isArray(data.files) && data.files.length) {
      const html = `<ul class="tl__files">${data.files.map(f => `<li>${escapeHtml(f)}</li>`).join('')}</ul>` +
                   `<div style="margin-top:8px;color:var(--text-mute);font-size:11px">${escapeHtml(data.local_path || '')}</div>`;
      addEntry({ ...preset, detail: html, html: true });
      return true;
    }

    addEntry(preset);
    return false;
  }

  if (event === 'tool') {
    addEntry({
      icon: '▸',
      label: data.name,
      detail: data.preview || '',
      variant: 'tool'
    });
    return false;
  }

  if (event === 'text') {
    addEntry({
      icon: '💬',
      label: 'Claude',
      detail: data.text || '',
      variant: 'text'
    });
    return false;
  }

  if (event === 'error') {
    addEntry({
      icon: '✕',
      label: 'Erreur',
      detail: data.message || 'Erreur inconnue',
      variant: 'error'
    });
    return false;
  }

  return false;
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, c => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[c]));
}
