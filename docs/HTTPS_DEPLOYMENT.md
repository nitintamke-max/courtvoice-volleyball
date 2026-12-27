# HTTPS Deployment Guide for CourtVoice

Android Chrome **blocks** both `getUserMedia()` (microphone access) and `SpeechRecognition` on plain `http://` URLs (except `localhost` on the same machine) and `file://` URLs. Hosting CourtVoice on **HTTPS** is mandatory for voice scoring and PWA installation on Android.

Because CourtVoice is pure static HTML/CSS/JS with **no build step**, every major host deploys it for free in under 2 minutes.

---

## Option 1: Netlify Drop (Fastest — Zero Git Required)

1. Go to [https://app.netlify.com/drop](https://app.netlify.com/drop).
2. Drag and drop the `volleyball-scorekeeper/` folder onto the page.
3. Netlify instantly gives you an `https://...netlify.app` URL.
4. Open that URL in **Android Chrome**, test the mic, and tap **Install app**.

---

## Option 2: GitHub Pages (Best for Easy Updates)

1. Create a new GitHub repository (e.g., `courtvoice-volleyball`).
2. Push the contents of `volleyball-scorekeeper/` (so `index.html` is at the repository root):
   ```bash
   cd volleyball-scorekeeper
   git init
   git add .
   git commit -m "Initial CourtVoice Volleyball Scorekeeper PWA"
   git branch -M main
   git remote add origin https://github.com/<your-username>/courtvoice-volleyball.git
   git push -u origin main
   ```
3. On GitHub, open **Settings → Pages**.
4. Under **Build and deployment**, select **Deploy from a branch** → `main` → `/ (root)` → **Save**.
5. Wait ~60 seconds. Your app is live over HTTPS at:
   `https://<your-username>.github.io/courtvoice-volleyball/`

*(All paths in `index.html`, `manifest.webmanifest`, and `sw.js` use relative `./` paths, so GitHub Pages project subpaths work out of the box.)*

---

## Option 3: Cloudflare Pages

1. Sign in to [https://pages.cloudflare.com](https://pages.cloudflare.com).
2. Connect your GitHub repo **or** choose **Direct Upload** and upload `volleyball-scorekeeper/`.
3. Leave Build Command empty and Output Directory as `/` (or `.`).
4. Deploy — you get a fast HTTPS URL (`https://<project>.pages.dev`) with global CDN caching (great for India latency).

---

## Option 4: Vercel

```bash
npm i -g vercel
cd volleyball-scorekeeper
vercel --prod
```
Accept the defaults (no framework / static site). Vercel provides an instant `https://...vercel.app` URL.

---

## Option 5: Quick Temporary HTTPS Tunnel for Live Phone Testing

If you want to test directly from your laptop onto your Android phone on the court:

### Using Cloudflare Tunnel (no account needed)
```bash
cd volleyball-scorekeeper
python3 -m http.server 8080 &
cloudflared tunnel --url http://localhost:8080
```
Open the generated `https://*.trycloudflare.com` URL on your Android phone.

### Using ngrok
```bash
cd volleyball-scorekeeper
python3 -m http.server 8080 &
ngrok http 8080
```
Open the generated `https://*.ngrok-free.app` URL in Android Chrome.

---

## Verifying HTTPS After Deployment

1. Open the deployed URL in Android Chrome.
2. Tap the **Voice & Mic** tab.
3. Confirm Card **1. Secure Context (HTTPS)** shows a green dot: **Secure Context OK**.
4. Confirm you have a padlock/tune icon in Chrome's address bar.
5. Confirm offline support: load once online, enable Airplane Mode, reload — the scoreboard and manual controls still load cleanly!
