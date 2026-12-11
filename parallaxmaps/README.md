# Parallax Maps

Static landing page in English and French. The home page uses the browser’s first supported language preference and falls back to English. The language link in the header lets visitors choose either version.

## Local preview

From the repository root, run `python3 -m http.server 8765 --bind 127.0.0.1 --directory parallaxmaps` and open `http://127.0.0.1:8765/`.

## Deployment

Publish the contents of `parallaxmaps/` with any static host. The entry point is `index.html`. The site requires no build, dependencies or environment variables.

The screenshots come from `netlify-deploy/assets/shots/` and the app icon comes from `assets/AppIcon.icon/Assets/`.
