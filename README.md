# Baba's Voice Notes (আমার স্মৃতিকথা)

A one-button Bangla dictation page for writing an autobiography by voice.
Tap, talk, tap again. The words land in a Google Doc (one per day) in Google Drive,
and the original audio is kept next to it.

- `index.html`: the recording page (served by GitHub Pages)
- `apps-script/`: the Google Apps Script backend (ElevenLabs Scribe v3 transcription, Google Docs, Drive)
- `SETUP.md`: one-time setup steps

The page holds no secrets. The backend URL and password are passed in the link's `#` part and stay on the phone.
Live page: https://tajakmal.github.io/voice-notes/ (add `#demo` to try it without a backend).
