# PronoPulse-IA (PWA prête pour Vercel & PWABuilder APK)

## Nouveautés de cette version
- **Suppression** du bloc / bouton « Résultats d'hier ».
- **Aucune limitation artificielle** du nombre de matchs pronostiqués par jour (tous les matchs autorisés disposant de données réelles suffisantes sont analysés et affichés).
- **Contrôle anti-« aveuglette »** :
  - Les matchs sans forme réelle (`N/A`) ou sans classement/H2H exploitables sont marqués `dataComplete: false` dans `api/matches.js` et exclus côté `app.js`.
  - Plus de valeurs par défaut silencieuses injectées à la place des données manquantes.
- **Analyse réelle avant pronostic** dans `api/matches.js` via `FOOTBALL_API_KEY` (API-Sports) :
  - Classements (`/standings`)
  - État de forme sur les 5 derniers matchs (`/fixtures?team=...&last=5`)
  - Historique des confrontations H2H (`/fixtures/headtohead`)
  - Blessures (`/injuries`)
- **Structures conservées intactes** : Pronostic Gratuit, 3 Combinés VIP (sans doublon, alternance des options), Sélections du Jour, Abonnement VIP (codes d'activation + WhatsApp Admin).

## Déploiement sur Vercel
1. Remplacez `api/matches.js`, `app.js` et `README.md` dans votre dépôt GitHub `kamyeri7-stack/pronopulse-ia`.
2. Vérifiez vos variables d'environnement sur Vercel :
   - `FOOTBALL_API_KEY` : votre clé API-Sports (API-Football)
   - `ACTIVATION_SECRET` : votre secret de génération de codes d'activation
3. Redéployez le projet sur Vercel et vérifiez `completeCount` / `incompleteCount` dans les logs `/api/matches`.
