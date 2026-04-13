require('dotenv').config();
const express = require('express');
const path = require('path');
const Anthropic = require('@anthropic-ai/sdk').default;

const app = express();
const client = new Anthropic();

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
//  POST /api/refonte — déclenche une refonte via emergent.sh
// ============================================================
app.post('/api/refonte', async (req, res) => {
  const { company } = req.body;

  if (!company || !company.website) {
    return res.status(400).json({ error: 'company.website requis' });
  }

  if (!process.env.EMERGENT_API_KEY) {
    // Fallback : renvoyer un lien avec prompt pré-rempli vers emergent.sh
    const prompt = encodeURIComponent(
      `Refais intégralement le site ${company.website} de l'entreprise ${company.name} (secteur ${company.sector}). ` +
      `Analyse en profondeur le site actuel, récupère le logo, les couleurs de marque et les contenus existants. ` +
      `Puis crée une refonte moderne, responsive, avec une UX irréprochable, une typographie éditoriale, ` +
      `un design sobre et haut de gamme reflétant leur ${company.founded ? `histoire depuis ${company.founded}` : 'savoir-faire'}. ` +
      `Conserve la D.A de marque mais modernise radicalement la structure, la navigation et la présentation des expertises.`
    );
    return res.json({
      mode: 'fallback',
      redirect_url: `https://app.emergent.sh/?prompt=${prompt}`,
      message: 'EMERGENT_API_KEY non configurée — redirection vers emergent.sh avec prompt pré-rempli.'
    });
  }

  try {
    const prompt =
      `Analyse et refais intégralement le site ${company.website}. ` +
      `Entreprise : ${company.name}, secteur ${company.sector}${company.founded ? `, fondée en ${company.founded}` : ''}. ` +
      `Description : ${company.description}. ` +
      `Scrape le site existant pour récupérer logo, palette de marque et contenus. ` +
      `Crée une refonte complète moderne, responsive, avec une UX de niveau agence haut de gamme. ` +
      `Conserve la D.A de la marque (logo, couleurs principales) mais modernise tout le reste : ` +
      `typographie éditoriale, grille, navigation claire, valorisation des expertises, section équipe, ` +
      `études de cas, formulaire de contact moderne, accessibilité AA minimum.`;

    const response = await fetch(`${process.env.EMERGENT_API_URL || 'https://api.emergent.sh/v1'}/projects`, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${process.env.EMERGENT_API_KEY}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        name: `refonte-${(company.name || 'site').toLowerCase().replace(/[^a-z0-9]/g, '-')}`,
        prompt,
        source_url: company.website,
        metadata: {
          source: 'trinity-prospection',
          company_name: company.name,
          sector: company.sector,
          ceo: company.ceo_name
        }
      })
    });

    const data = await response.json();

    if (!response.ok) {
      return res.status(response.status).json({ error: data.error || 'Erreur API emergent.sh', details: data });
    }

    res.json({ mode: 'api', ...data });
  } catch (err) {
    console.error('[refonte] Erreur :', err);
    res.status(500).json({ error: err.message });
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
