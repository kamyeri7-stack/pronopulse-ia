# PronoPulse-IA (PWA prête pour Vercel & PWABuilder APK)

## Nouveautés de cette version
- **Suppression** du bloc / bouton « Résultats d'hier ».
- **Aucune limitation** du nombre de matchs pronostiqués par jour (tous les matchs disponibles ce jour-là sont analysés et affichés).
- **Analyse réelle avant pronostic** dans `api/matches.js` via `FOOTBALL_API_KEY` (API-Sports) :
  - Classements (`/standings`)
  - État de forme sur les 5 derniers matchs (`/fixtures?team=...&last=5`)
  - Historique des confrontations H2H (`/fixtures/headtohead`)
  - Blessures (`/injuries`)
  - Contexte / actualité internationale et calcul d'expected goals (xG).
- **Structures conservées intactes** : Pronostic Gratuit, 3 Combinés VIP (sans doublon), Sélections du Jour, Abonnement VIP (codes d'activation).

## Déploiement sur Vercel
1. Remplacez les fichiers de votre dépôt GitHub `kamyeri7-stack/pronopulse-ia` par ceux de cette archive.
2. Vérifiez vos variables d'environnement sur Vercel :
   - `FOOTBALL_API_KEY` : votre clé API-Sports (API-Football)
   - `ACTIVATION_SECRET` : votre secret de génération de codes d'activation 
3. Redéployez le projet sur Vercel. 
