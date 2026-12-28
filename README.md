# PronoPulse-IA (PWA prête pour Vercel & PWABuilder APK)

## Contenu de l'archive
- `index.html`, `styles.css`, `app.js` : Interface complète (Bleu, Blanc, Orange).
- `manifest.json`, `sw.js`, `icons/` : Configuration PWA complète avec icônes `192x192`, `512x512` et `maskable-512`.
- `api/matches.js` : Fonction Serverless Vercel pour récupérer les matchs du jour via `FOOTBALL_API_KEY`.
- `vercel.json` : Configuration de routage et cache du Service Worker.

## Déploiement sur Vercel
1. Créez un projet sur [Vercel](https://vercel.com) et importez ce dossier.
2. Dans **Settings > Environment Variables**, ajoutez :
   - `FOOTBALL_API_KEY` : votre clé API football (ex. API-Football).
3. Déployez le projet.

## Génération de l'APK Android via PWABuilder
1. Rendez-vous sur [PWABuilder](https://www.pwabuilder.com/).
2. Saisissez l'URL HTTPS de votre application déployée sur Vercel.
3. Cliquez sur **Package for Stores > Android** et téléchargez votre APK / AAB.
