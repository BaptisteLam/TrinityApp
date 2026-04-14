require('dotenv').config();
const express = require('express');
const path = require('path');
const fs = require('fs');
const fsp = require('fs').promises;
const Anthropic = require('@anthropic-ai/sdk').default;

const app = express();
const client = new Anthropic();

const WORKSPACES_DIR = path.join(__dirname, 'workspaces');

app.use(express.json({ limit: '2mb' }));
app.use(express.static(path.join(__dirname, 'public')));

// ============================================================
//  Prompt système Trinity Studio
// ============================================================
const SYSTEM_PROMPT = `Tu es un expert en prospection commerciale B2B pour Trinity Studio, une agence web française spécialisée dans la refonte digitale des PME et ETI.

Ton rôle : identifier des entreprises françaises établies (100-500 salariés) qui ont un site web archaïque — design années 2005-2010, UX catastrophique — et qui sont des cibles parfaites pour une refonte.

Tu utilises la recherche web intensivement pour :
- Trouver des entreprises réelles, vérifiables
- Inspecter leurs sites web actuels
- Identifier les dirigeants (PDG, CEO, Président, Directeur Général)
- Déduire les emails selon les patterns standards (prenom.nom@entreprise.fr, p.nom@entreprise.fr, contact@…)

Tu renvoies TOUJOURS un JSON strict dans un bloc \`\`\`json\`\`\`, sans aucun texte avant ou après.`;

// ============================================================
//  Prompt utilisateur
// ============================================================
const USER_PROMPT = `MISSION : Trouve 15 PME françaises (100-500 salariés) avec les sites web les plus archaïques possibles.

CRITÈRES DE CIBLAGE :
- Design années 2005-2010 : couleurs criardes, typos lourdes, tableaux HTML, pas de responsive, images pixelisées, menus déroulants Flash ou JS d'époque
- UX catastrophique : navigation confuse, pas mobile-friendly, formulaires horribles, chargement lent
- Entreprise établie, 100-500 salariés, avec des moyens financiers (CA > 20M€ idéalement)
- Secteurs à privilégier (choisir des secteurs variés parmi) : assurance, courtage, BTP, industrie, négoce, distribution, transport, logistique, métallurgie, chimie, agroalimentaire, cabinet conseil, services B2B, immobilier pro
- Privilégier les groupes familiaux historiques qui ont peu investi dans le digital

POUR CHAQUE ENTREPRISE, recherche sur le web et renseigne :
- name : nom légal de l'entreprise
- website : URL complète du site archaïque (vérifiée)
- sector : secteur précis
- description : 1 phrase sur leur activité
- employees : nombre de salariés (ou fourchette)
- revenue : CA approximatif si disponible (sinon "Non communiqué")
- location : ville du siège
- founded : année de création
- ceo_name : prénom + nom complet du dirigeant (PDG / CEO / Président / DG)
- ceo_title : titre exact (PDG, Président, CEO, Directeur Général…)
- ceo_email : email professionnel déduit (format le plus probable selon les patterns de l'entreprise — ex : prenom.nom@domaine.fr). Si tu ne trouves pas le pattern, propose "prenom.nom@domaine-du-site.fr"
- archaic_points : tableau de 3 à 5 critères précis qui rendent le site archaïque
- email_subject : objet du mail de prospection
- email_body : corps du mail de prospection complet en français, 180-250 mots, formaté avec sauts de ligne et puces "•", dans le style exact suivant :

---STYLE DU MAIL (à adapter précisément à chaque entreprise)---

[Civilité] [Nom],

J'espère que ce message vous trouve bien. Je suis Baptiste Lamidey, fondateur de Trinity Studio, une agence web spécialisée dans la refonte et la modernisation des présences digitales pour les ETI et PME du secteur [secteur précis].

En analysant votre présence digitale, j'ai observé une opportunité stratégique : votre site actuel, bien que fonctionnel, ne reflète pas la solidité et l'expertise que représente [entreprise] depuis [année de fondation].

J'ai créé une vision de ce que pourrait être votre présence en ligne — une refonte complète de [domaine-site.fr], accessible ici : [domaine-site].trinitystudio.fr

Cette proposition se base sur :
• Une architecture moderne et responsive
• Une meilleure valorisation de vos expertises
• Une expérience utilisateur renforcée pour vos prospects et clients
• [1 point spécifique à l'entreprise, ex: scalabilité multi-filiales, valorisation d'un savoir-faire technique, etc.]

Trinity Studio a accompagné 50+ clients (PME et ETI) sur des projets similaires, avec des résultats mesurables en termes d'image de marque et de conversion.

Seriez-vous ouvert(e) à un brief d'une quinzaine de minutes pour explorer comment cela pourrait s'intégrer à votre feuille de route digitale ?

Cordialement,
Baptiste Lamidey
Fondateur, Trinity Studio

---FIN STYLE---

FORMAT DE SORTIE OBLIGATOIRE :
Retourne UNIQUEMENT un bloc JSON valide, sans aucun texte avant ou après :

\`\`\`json
{
  "companies": [
    {
      "name": "...",
      "website": "https://...",
      "sector": "...",
      "description": "...",
      "employees": "...",
      "revenue": "...",
      "location": "...",
      "founded": "...",
      "ceo_name": "...",
      "ceo_title": "...",
      "ceo_email": "...",
      "archaic_points": ["...", "...", "..."],
      "email_subject": "...",
      "email_body": "..."
    }
  ]
}
\`\`\`

IMPORTANT : 15 entreprises exactement, toutes différentes, toutes françaises, toutes avec un site vraiment archaïque.`;

// ============================================================
//  Extraction JSON robuste
// ============================================================
function extractJSON(text) {
  const jsonMatch = text.match(/```json\s*([\s\S]*?)```/);
  if (jsonMatch) return JSON.parse(jsonMatch[1]);
  const firstBrace = text.indexOf('{');
  const lastBrace = text.lastIndexOf('}');
  if (firstBrace !== -1 && lastBrace !== -1) {
    return JSON.parse(text.slice(firstBrace, lastBrace + 1));
  }
  throw new Error('Aucun JSON valide trouvé dans la réponse Claude');
}

// ============================================================
//  POST /api/search — lance la recherche web Claude
// ============================================================
app.post('/api/search', async (req, res) => {
  if (!process.env.ANTHROPIC_API_KEY) {
    return res.status(500).json({
      error: 'ANTHROPIC_API_KEY manquante. Configure le fichier .env (voir .env.example).'
    });
  }

  const startedAt = Date.now();
  console.log('[search] Lancement recherche Claude Haiku 4.5…');

  try {
    // Streaming obligatoire pour max_tokens élevé + web search longue
    const stream = client.messages.stream({
      model: 'claude-haiku-4-5',
      max_tokens: 16000,
      system: SYSTEM_PROMPT,
      tools: [
        {
          type: 'web_search_20260209',
          name: 'web_search',
          max_uses: 30,
          user_location: { type: 'approximate', country: 'FR' }
        }
      ],
      messages: [{ role: 'user', content: USER_PROMPT }]
    });

    const finalMessage = await stream.finalMessage();

    const textContent = finalMessage.content
      .filter(b => b.type === 'text')
      .map(b => b.text)
      .join('\n');

    const webSearches = finalMessage.content.filter(
      b => b.type === 'server_tool_use' && b.name === 'web_search'
    ).length;

    const data = extractJSON(textContent);

    const durationSec = Math.round((Date.now() - startedAt) / 1000);
    console.log(
      `[search] OK — ${data.companies?.length || 0} entreprises, ` +
      `${webSearches} recherches web, ${durationSec}s, ` +
      `${finalMessage.usage.input_tokens} tok in / ${finalMessage.usage.output_tokens} tok out`
    );

    res.json({
      ...data,
      meta: {
        duration_seconds: durationSec,
        web_searches: webSearches,
        input_tokens: finalMessage.usage.input_tokens,
        output_tokens: finalMessage.usage.output_tokens
      }
    });
  } catch (err) {
    console.error('[search] Erreur :', err);
    res.status(500).json({
      error: err.message || 'Erreur inconnue',
      details: err.stack
    });
  }
});

// ============================================================
//  Helpers refonte
// ============================================================
function slugify(str) {
  return (str || 'site')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40) || 'site';
}

function buildRefontePrompt(company) {
  return `Tu es directeur artistique chez Trinity Studio, agence web haut de gamme.
Mission : produire un site statique **complètement refait** pour l'entreprise ${company.name} (${company.sector}).

## Site actuel à analyser
URL : ${company.website}
${company.description ? `Activité : ${company.description}` : ''}
${company.founded ? `Fondée en ${company.founded}.` : ''}
${company.location ? `Siège : ${company.location}.` : ''}

## Étapes obligatoires

1. **Analyse le site actuel** via l'outil WebFetch. Identifie :
   - Le logo (URL directe, à télécharger ensuite via \`curl -sL -o assets/logo.png "URL"\` ou l'extension adaptée).
   - La palette de couleurs principale (à conserver en version raffinée).
   - Les contenus clés : expertises/services, chiffres, histoire, valeurs, clients, contact.
   - Le ton éditorial.

2. **Crée le dossier \`assets/\`** et télécharge le logo dedans si tu le trouves.

3. **Génère un site statique moderne** directement dans le dossier courant :
   - \`index.html\` — landing complète, HTML5 sémantique
   - \`styles.css\` — typographie éditoriale haut de gamme (Google Fonts Fraunces + Inter), grille propre, beaucoup d'air, responsive mobile-first, palette conservée mais raffinée
   - \`app.js\` — interactions minimales (scroll fluide, menu mobile si besoin)
   - Sections attendues : Hero, Expertises/Services, Histoire, Preuves/Chiffres, Équipe ou Valeurs, Contact
   - Accessibilité AA (contrastes, aria-labels, focus visibles)
   - AUCUNE dépendance build : pas de npm, pas de bundler, juste HTML/CSS/JS déployable en static

4. **Conserve la D.A.** (logo + couleurs principales) mais **modernise radicalement** tout le reste : typographie, grille, hiérarchie, navigation, micro-interactions.

5. **Signature discrète** en footer : "Refonte par Trinity Studio — trinitystudio.fr".

Commence par un WebFetch de ${company.website}, puis avance méthodiquement. Écris les fichiers au fur et à mesure.`;
}

function summarizeToolInput(name, input) {
  if (!input) return '';
  if (name === 'Bash') return (input.command || '').slice(0, 140);
  if (name === 'Write' || name === 'Edit' || name === 'Read') return input.file_path || '';
  if (name === 'WebFetch') return input.url || '';
  if (name === 'Glob') return input.pattern || '';
  if (name === 'Grep') return input.pattern || '';
  try { return JSON.stringify(input).slice(0, 140); } catch { return ''; }
}

async function listGeneratedFiles(root) {
  const results = [];
  async function walk(dir, rel = '') {
    let entries;
    try { entries = await fsp.readdir(dir, { withFileTypes: true }); }
    catch { return; }
    for (const e of entries) {
      if (e.name.startsWith('.')) continue;
      const full = path.join(dir, e.name);
      const r = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) await walk(full, r);
      else results.push(r);
    }
  }
  await walk(root);
  return results.sort();
}

// ============================================================
//  POST /api/refonte — Claude Agent SDK + SSE
// ============================================================
app.post('/api/refonte', async (req, res) => {
  const { company } = req.body || {};

  if (!company || !company.website || !company.name) {
    return res.status(400).json({ error: 'company.website et company.name requis' });
  }
  if (!process.env.ANTHROPIC_API_KEY) {
    return res.status(500).json({ error: 'ANTHROPIC_API_KEY manquante' });
  }

  // Headers SSE
  res.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache, no-transform',
    'Connection': 'keep-alive',
    'X-Accel-Buffering': 'no'
  });
  const send = (event, data) => {
    res.write(`event: ${event}\n`);
    res.write(`data: ${JSON.stringify(data)}\n\n`);
  };

  const startedAt = Date.now();
  const slug = slugify(company.name);
  const ts = Date.now().toString(36);
  const workspaceName = `refonte-${slug}-${ts}`;
  const workspacePath = path.join(WORKSPACES_DIR, workspaceName);

  try {
    await fsp.mkdir(workspacePath, { recursive: true });
    send('status', { stage: 'workspace', message: `Workspace : ${workspaceName}`, workspace: workspaceName });

    const prompt = buildRefontePrompt(company);
    send('status', { stage: 'agent-start', message: 'Claude Sonnet 4.6 démarre la refonte…' });

    // Import dynamique (SDK ESM depuis CJS)
    const { query } = await import('@anthropic-ai/claude-agent-sdk');

    let turns = 0;
    const iter = query({
      prompt,
      options: {
        model: 'claude-sonnet-4-6',
        cwd: workspacePath,
        permissionMode: 'bypassPermissions',
        allowDangerouslySkipPermissions: true,
        allowedTools: ['Bash', 'Read', 'Write', 'Edit', 'Glob', 'Grep', 'WebFetch'],
        maxTurns: 40,
        persistSession: false
      }
    });

    for await (const msg of iter) {
      if (msg.type === 'assistant') {
        turns++;
        for (const block of (msg.message?.content || [])) {
          if (block.type === 'text' && block.text?.trim()) {
            send('text', { text: block.text });
          } else if (block.type === 'tool_use') {
            send('tool', {
              name: block.name,
              preview: summarizeToolInput(block.name, block.input)
            });
          }
        }
      } else if (msg.type === 'result') {
        send('status', {
          stage: 'agent-done',
          message: `Agent terminé (${turns} tours, ${Math.round((msg.duration_ms || 0) / 1000)}s)`,
          turns,
          duration_ms: msg.duration_ms,
          usage: msg.usage || null
        });
      }
    }

    const files = await listGeneratedFiles(workspacePath);
    const durationSec = Math.round((Date.now() - startedAt) / 1000);
    console.log(`[refonte] OK — ${files.length} fichiers, ${durationSec}s → ${workspaceName}`);

    send('status', {
      stage: 'done',
      message: `${files.length} fichiers générés en ${durationSec}s`,
      workspace: workspaceName,
      local_path: workspacePath,
      files,
      duration_seconds: durationSec
    });
    res.end();
  } catch (err) {
    console.error('[refonte] Erreur :', err);
    send('error', {
      message: err.message || 'Erreur inconnue',
      stack: (err.stack || '').split('\n').slice(0, 3).join('\n')
    });
    res.end();
  }
});

// ============================================================
//  Démarrage
// ============================================================
const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
  console.log(`\n🎯 Trinity Studio Prospection`);
  console.log(`   → http://localhost:${PORT}\n`);
  if (!process.env.ANTHROPIC_API_KEY) {
    console.warn('⚠️  ANTHROPIC_API_KEY manquante dans .env\n');
  }
});
