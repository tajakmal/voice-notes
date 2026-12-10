# Baba's Voice Notes: one-time setup

About 10 minutes. You only do this once. (Or ask Claude to do steps 2 to 4 for you in your browser.)

## What you end up with

- A page on Baba's phone with one big button. He taps, talks in Bangla, taps again.
- In the Google Drive folder **AUTOBIOGRAPHY** (already set in the code), one Google Doc per day (for example `2026-12-10 স্মৃতিকথা`). Each recording is added with a time heading, plus a small link to the original audio.
- The original voice recordings are kept in the **Audio recordings** subfolder.

## 1. Get an ElevenLabs API key

1. Sign in at elevenlabs.io.
2. Go to **Developers > API Keys > Create API key**.
3. Give it **Speech to Text** access (and "User: read" if offered). Copy the key.

Cost: about $0.20 per hour of audio. The free plan includes some hours each month.

## 2. Create the Google Apps Script

Sign in to the Google account that owns the AUTOBIOGRAPHY folder. To let Baba edit his notes on his own account, share that folder with him as an Editor.

1. Open script.google.com and click **New project**. Name it `Baba Voice Notes`.
2. Delete what is in `Code.gs` and paste in the whole `apps-script/Code.gs` file.
3. Click the gear (**Project Settings**), tick **Show "appsscript.json" manifest file in editor**. Back in the editor, open `appsscript.json` and replace it with the file from `apps-script/appsscript.json`.
4. In **Project Settings > Script properties**, add:
   - `ELEVENLABS_API_KEY` = the key from step 1
   - (optional) `KEYTERMS` = family names, village names, unusual words, separated by commas. Helps spelling, costs 20% more.

## 3. Run setup once

1. In the editor, pick the function **setup** from the dropdown and click **Run**.
2. Google will ask for permission. Click **Review permissions**, choose the account, then **Advanced > Go to Baba Voice Notes (unsafe)** > **Allow**. This warning appears because it is your own private script, not a published app.
3. Open **Execution log**. Copy the line `APP_SECRET: ...`. That is the password the phone uses.

## 4. Publish it as a web app

1. **Deploy > New deployment**. Click the gear next to "Select type" and choose **Web app**.
2. Execute as: **Me**. Who has access: **Anyone**.
3. Click **Deploy** and copy the **Web app URL** (it ends in `/exec`).

"Anyone" is needed so the phone can reach it without a Google sign in. It only accepts requests that carry the APP_SECRET.

## 5. Set up Baba's phone

1. On his phone, open this link (fill in your values):

   `https://tajakmal.github.io/voice-notes/#u=WEB_APP_URL&k=APP_SECRET`

2. Tap the green button once and allow the microphone.
3. Add it to the home screen so it opens like an app:
   - iPhone (Safari): Share button > **Add to Home Screen**.
   - Android (Chrome): menu ⋮ > **Add to Home screen**.
4. Do a 20 second test and check the doc appears in Drive.

## Tips

- If the internet drops, recordings wait safely on the phone and are sent automatically later. Keep the app open until it says **✓ সব লেখা সংরক্ষিত**.
- Long talks are cut into parts of about 4 to 6 minutes at a pause and joined in the same doc.
- To try the screens without any setup, open https://tajakmal.github.io/voice-notes/#demo.
- If you change `Code.gs` later: **Deploy > Manage deployments > Edit (pencil) > Version: New version > Deploy**. The URL stays the same.
