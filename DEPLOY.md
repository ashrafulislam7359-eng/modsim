# ModSim app (PWA): how to publish it for free

This folder is the complete installable web app. Everything works offline once opened one time.

## 1. Put it online (GitHub Pages, free)
1. Create a free account on github.com and a new **public** repository, e.g. `modsim`.
2. Upload **everything in this folder** (index.html, script.js, style.css, manifest.json, service-worker.js, and the `fonts` and `icons` folders). Keep the folder structure.
3. Repository -> Settings -> Pages -> Source: "Deploy from a branch" -> branch `main` / root -> Save.
4. After about a minute your app is at `https://YOUR-USERNAME.github.io/modsim/`.
   (Netlify Drop, netlify.com/drop, also works: drag this folder onto the page.)

## 2. Install it
- **Android (Chrome):** open the link, menu -> "Install app" / "Add to Home screen".
- **iPhone (Safari):** Share -> "Add to Home Screen".
- **Windows / Mac (Chrome or Edge):** open the link, click the install icon in the address bar.

## 3. Android APK (optional, free)
Open pwabuilder.com, paste your GitHub Pages link, choose Android, download the package.
(Publishing on Google Play costs a one-time $25.)

## 4. When you change any file
Edit `CACHE_VERSION` in `service-worker.js` (e.g. `modsim-v2`) before uploading, otherwise phones keep showing the old version.

## Notes
- The microphone (voice input) needs the https link or the installed app; it can be blocked when you double-click index.html.
- Accounts are stored on each device (local storage). They do not sync between phones.
- Fonts are bundled, so no internet is needed.
