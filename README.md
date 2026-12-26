# Krikbuzz Live

## Run (Node 22.13+)
    npm install
    ADMIN_EMAIL=admin@kb.in ADMIN_PASSWORD=change-me LLM_API_KEY=... LLM_MODEL=... npm start

Open http://localhost:3000. Default LLM endpoint is Groq; set LLM_URL for another
OpenAI-compatible provider. Without a key, commentary uses templates, moderation
uses a word list and "Ask" uses keyword matching.

## Decisions
- Overs are numbered from 1 in the API (the feed shows cricket style 0.1).
- Only the next over is open for predictions.
- Innings numbers keep increasing across looped games.
- The LLM only classifies questions; answers are computed from stored balls.

## Not done
Redis scale-out, AI innings summary, push notifications, PWA, voice.
