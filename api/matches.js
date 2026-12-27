// Vercel Serverless Function: /api/matches
// Configurez la variable d'environnement FOOTBALL_API_KEY sur Vercel.
export default async function handler(req, res) {
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 's-maxage=300, stale-while-revalidate=600');

  const today = req.query.date || new Date().toISOString().split('T')[0];
  const apiKey = process.env.FOOTBALL_API_KEY;

  if (!apiKey) {
    return res.status(200).json({
      source: 'demo',
      date: today,
      message: 'FOOTBALL_API_KEY non configurée sur Vercel. Données synchronisées en mode démonstration.',
      fixtures: []
    });
  }

  try {
    // Exemple d'intégration compatible API-Football (v3.football.api-sports.io)
    const response = await fetch(`https://v3.football.api-sports.io/fixtures?date=${today}`, {
      headers: { 'x-apisports-key': apiKey }
    });
    const data = await response.json();
    return res.status(200).json({
      source: 'live',
      date: today,
      fixtures: data.response || []
    });
  } catch (err) {
    return res.status(500).json({ error: 'Erreur lors de la synchronisation des matchs.' });
  }
}
