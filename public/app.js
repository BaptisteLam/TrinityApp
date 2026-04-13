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

  // Use → trigger refonte via emergent.sh
  const useBtn = root.querySelector('.card__use');
  useBtn.addEventListener('click', async () => {
    useBtn.disabled = true;
    const original = useBtn.textContent;
    useBtn.textContent = 'Envoi…';

    try {
      const resp = await fetch('/api/refonte', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ company })
      });
      const data = await resp.json();
      if (!resp.ok) throw new Error(data.error || 'Erreur refonte');

      const url = data.redirect_url || data.project_url || data.url;
      if (url) {
        window.open(url, '_blank', 'noopener');
        useBtn.textContent = '✓ Ouvert';
      } else {
        useBtn.textContent = '✓ Envoyé';
      }
      setTimeout(() => {
        useBtn.textContent = original;
        useBtn.disabled = false;
      }, 2500);
    } catch (err) {
      console.error(err);
      useBtn.textContent = 'Erreur ✕';
      setTimeout(() => {
        useBtn.textContent = original;
        useBtn.disabled = false;
      }, 2500);
    }
  });

  resultsEl.appendChild(node);
}
