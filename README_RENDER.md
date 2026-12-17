# Mismatchify on Render

This project is configured as one Render Node web service with a Render PostgreSQL database. The service builds all four Vite pages and serves them, the Spotify callback, and the `/api` endpoints from Express. Render supplies HTTPS on the service's `onrender.com` address.

## Deploy

1. Create a GitHub repository and upload the contents of this folder. Keep `render.yaml` at the repository root. Do not upload your real `.env` file or API secrets.
2. In Render, choose **New → Blueprint** and connect that repository. Apply the Blueprint. It creates a free web service and a free PostgreSQL database. Enter your Spotify Client ID when prompted; you can also add it after deployment.
3. After the first deploy, open the web service's **Settings** and copy its public URL, for example `https://mismatchify-abc1.onrender.com`.
4. In the service's **Environment** settings, set:
   - `VITE_SPOTIFY_CLIENT_ID` to your Spotify app's Client ID.
   - `VITE_SPOTIFY_REDIRECT_URI` to the exact callback URL: `https://YOUR-SERVICE.onrender.com/callback`.
5. In the Spotify Developer Dashboard, add that same callback URL under your app's **Redirect URIs**. Save the Spotify app settings.
6. Save the Render environment changes and trigger a deploy so Vite rebuilds the frontend with the correct Spotify values. Open the service URL and try Spotify sign-in.

`DATABASE_URL` is linked to the PostgreSQL database by `render.yaml`; do not replace it with a local URL. The app creates the `mismatches` table when it starts. For local development, copy `.env.example` to `.env`, create a local PostgreSQL database, and use `npm install`, `npm run dev`, and `npm run server` in separate terminals.

## Free plan notes

Render's free web service can spin down when idle, so the first request after a quiet period may take a little while. Render's free PostgreSQL database is temporary and expires after 30 days; it is intended for testing and demos. Upgrade or move the database before relying on it for long-term data. Check Render's current free-plan limits before deployment.

## Genre enrichment

When Spotify has no genres for an artist, the server searches MusicBrainz and reads that artist's genres. No MusicBrainz API key or Render environment variable is needed. MusicBrainz allows about one API request per second, so the app queues requests and saves results in PostgreSQL to avoid looking up the same artists repeatedly. Artist-name matching is exact after normalizing accents and punctuation to avoid assigning a different artist's genres. Some artists may not match or may have no MusicBrainz genres.

## Included changes

- PostgreSQL (`pg`) replaces the original MySQL dependency and SQL syntax.
- Express listens on Render's assigned port and binds to `0.0.0.0`.
- Express serves the built Vite site and `/callback` from the same HTTPS origin.
- Vite builds the home, dashboard, invite, and mismatch pages.
- `/healthz` gives Render a health-check endpoint.
- MusicBrainz replaces Last.fm for genre lookups; no Last.fm API key or Pro subscription is needed.
- `.env` secrets are intentionally excluded from the project package.
