# Krikbuzz Live — System Architecture

## 1. Project Overview

Krikbuzz Live is a web-based cricket match centre. It provides a browser interface for cricket match information, live score updates, ball-by-ball commentary when supplied by the data provider, user accounts, match chat, and match-related prediction/leaderboard features.

**Live deployment:** https://krikbuzz-live-1-451t.onrender.com  
**Source repository:** https://github.com/Pavitra-Veeranna-Hurakadli/Krikbuzz-live

## 2. Technology Stack

| Layer | Technology | Responsibility |
|---|---|---|
| Frontend | HTML, CSS, vanilla JavaScript | User interface and browser interactions |
| Backend | Node.js, Express | HTTP API and application logic |
| Real-time communication | WebSocket (`ws`) | Pushes live match snapshots and chat events |
| Database | SQLite (`better-sqlite3`) | Users, matches, ball records, predictions, and chat |
| Authentication | bcryptjs, JSON Web Tokens | Password hashing and authenticated requests |
| Cricket data | Sportmonks Cricket API | External live scores, fixtures, teams, and match information |
| Hosting | Render Web Service | Public deployment and Node.js runtime |

## 3. High-Level Architecture

```text
                  ┌─────────────────────────────┐
                  │        User's Browser       │
                  │   HTML + CSS + app.js       │
                  └──────────────┬──────────────┘
                                 │
                    HTTP / REST │ WebSocket (/ws)
                                 │
                  ┌──────────────▼──────────────┐
                  │       Node.js Server        │
                  │       Express + ws          │
                  ├─────────────────────────────┤
                  │  Authentication             │
                  │  Match API                  │
                  │  Chat and prediction logic  │
                  │  Live-data integration      │
                  └───────┬───────────┬─────────┘
                          │           │
                 SQL read/write       │ HTTPS API requests
                          │           │
              ┌───────────▼───┐   ┌───▼─────────────────┐
              │ SQLite        │   │ Sportmonks Cricket  │
              │ krikbuzz.db   │   │ API                 │
              └───────────────┘   └─────────────────────┘

                  Hosted as a Render Web Service
```

## 4. Main Application Components

### 4.1 Frontend

The static frontend is served from the `public/` directory by Express.

- `index.html` defines the page structure.
- `style.css` provides the visual presentation.
- `app.js` manages browser-side application behaviour.

The frontend calls backend endpoints using `fetch()`. It stores the login token and basic user information in browser `localStorage`, updates the account interface, loads match information, displays score/commentary data, and manages the WebSocket connection.

### 4.2 Backend Server

`server.js` creates an Express application and an HTTP server. The WebSocket server shares the same HTTP server and listens on the `/ws` path.

The backend is responsible for:

- Serving frontend static files.
- Handling API requests and JSON responses.
- Validating user authentication and admin roles.
- Reading and writing application data in SQLite.
- Requesting cricket data from Sportmonks.
- Sending live match snapshots and chat updates to connected clients.

### 4.3 Cricket Data Integration

The backend calls the Sportmonks Cricket API using the `SPORTMONKS_API_TOKEN` environment variable.

The integration includes functions that:

1. Send authenticated requests to the provider.
2. Retrieve live match lists and individual fixture details.
3. Normalize provider responses into a consistent application match structure.
4. Extract teams, competition, venue, status, score, run rate, and available ball commentary.

The API token is kept on the server and must not be exposed in frontend JavaScript or committed to the source repository.

### 4.4 Real-Time Match Updates

The browser connects to:

```text
/ws?matchId=<match-id>
```

When a client subscribes to a match, the server creates or reuses a subscription for that match. It fetches a fresh fixture snapshot and broadcasts it to connected clients approximately every 15 seconds while subscribers remain connected.

The browser handles incoming `live_snapshot` messages and refreshes the displayed match. It attempts to reconnect if the WebSocket connection closes.

### 4.5 Authentication and Authorization

- New users register with a name, email, and password.
- Passwords are hashed with `bcryptjs` before being stored.
- Successful login or registration returns a signed JWT.
- The frontend sends the JWT in the `Authorization: Bearer <token>` header for protected operations.
- The backend `auth` middleware verifies the token.
- The `adminOnly` middleware checks whether the authenticated user's role is `admin`.

The configured admin account is determined by server-side `ADMIN_EMAIL` and `ADMIN_PASSWORD` environment variables during registration.

## 5. Database Design

SQLite stores application-managed information in `krikbuzz.db`.

| Table | Purpose | Main data |
|---|---|---|
| `users` | User accounts | Email, password hash, display name, role |
| `matches` | Locally managed match records | Match ID, title, teams, status |
| `balls` | Ball-by-ball records | Innings, over, ball, batter, bowler, runs, extras, wicket, commentary |
| `predictions` | User over predictions | Match, user, innings, over, prediction bucket, points |
| `chat` | Match discussion messages | Match, user, display name, message, timestamp |

Important relationships:

- A user can create multiple chat messages and predictions.
- A match can have multiple ball records, predictions, and chat messages.
- `predictions` prevents a user from submitting more than one prediction for the same match, innings, and over.
- `balls` uses a unique `(match_id, seq)` constraint to keep each recorded delivery sequence unique.

## 6. Main API Routes

The following routes are implemented in the backend source.

| Method | Endpoint | Purpose |
|---|---|---|
| GET | `/api/health` | Health check |
| GET | `/api/live/matches` | Retrieve current live matches from Sportmonks |
| GET | `/api/live/matches/:id` | Retrieve details for one provider fixture |
| POST | `/api/auth/signup` | Register a user |
| POST | `/api/auth/login` | Authenticate a user |
| GET | `/api/matches` | List locally stored matches and score summaries |
| GET | `/api/matches/:id/balls` | Retrieve ball records after a sequence number |
| POST | `/api/matches/:id/predictions` | Submit an authenticated user's over prediction |
| GET | `/api/matches/:id/leaderboard` | Retrieve the match prediction leaderboard |
| POST | `/api/matches/:id/chat` | Submit an authenticated chat message |
| GET | `/api/matches/:id/chat` | Retrieve recent match chat messages |
| POST | `/api/matches/:id/ask` | Answer supported questions using locally stored match data |

The WebSocket endpoint is `/ws`, with the selected match supplied through the `matchId` query parameter.

## 7. Prediction and Leaderboard Flow

1. An authenticated user selects a match and predicts the run range for the next eligible over.
2. The backend validates the over number and prediction bucket.
3. The prediction is stored in SQLite.
4. When the over's ball data is available, the backend calculates the actual run bucket.
5. Points are assigned according to the prediction result.
6. The leaderboard aggregates each user's points for that match.

The supported prediction buckets are `0-5`, `6-10`, and `11+` runs.

## 8. Chat Flow

1. A user logs in and selects a match.
2. The browser loads recent messages through the chat API.
3. The user submits a message to the backend.
4. The backend checks message length, rate limits, and its starter moderation rule.
5. The message is stored in SQLite.
6. The server broadcasts the new chat event to connected WebSocket clients for that match.

## 9. Deployment and Configuration

The application is deployed as a Node.js Web Service on Render and is connected to the GitHub repository.

Typical deployment commands:

```bash
npm install
npm start
```

The server uses the hosting platform's `PORT` environment variable when available.

Required server-side environment variables:

| Variable | Purpose |
|---|---|
| `NODE_VERSION` | Pins the Node.js runtime used by Render |
| `JWT_SECRET` | Secret used to sign and verify JWTs |
| `ADMIN_EMAIL` | Configured administrator email |
| `ADMIN_PASSWORD` | Configured administrator password |
| `SPORTMONKS_API_TOKEN` | Credential for the Sportmonks Cricket API |

Do not put actual secret values in this document, source control, screenshots, or public issue reports.

## 10. Operational Notes and Limitations

- The current deployment uses Render's free service tier. The service may spin down after inactivity and take time to wake.
- The SQLite database is stored on the service filesystem. On a free Render instance without a persistent disk, local database data can be lost when the instance is replaced or restarted. This deployment should therefore be treated as a demonstration/MVP, not as durable production storage.
- Live score availability depends on the Sportmonks API, its coverage, account limits, and network availability.
- WebSocket score snapshots are requested approximately every 15 seconds while a match has connected subscribers; this is not a guarantee that the provider changes data at that exact frequency.
- The chat moderation logic is a basic starter rule and is not a complete production moderation system.
- The `/api/matches/:id/ask` endpoint answers a limited set of questions from locally stored match data; it is not a general-purpose AI assistant.

