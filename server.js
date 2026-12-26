require("dotenv").config();

const express = require("express");
const http = require("http");
const cors = require("cors");
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const Database = require("better-sqlite3");
const WebSocket = require("ws");
const path = require("path");

const app = express();
const server = http.createServer(app);
const wss = new WebSocket.Server({ server, path: "/ws" });
const db = new Database(process.env.DB_PATH || "krikbuzz.db");
const PORT = process.env.PORT || 3000;
const JWT_SECRET = process.env.JWT_SECRET || "development-secret-change-me";

app.use(cors());
app.use(express.json());
app.use(express.static(path.join(__dirname, "public")));

db.pragma("journal_mode = WAL");
db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    email TEXT UNIQUE NOT NULL,
    password_hash TEXT NOT NULL,
    name TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT 'fan',
    created_at TEXT DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS matches (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    team_a TEXT NOT NULL,
    team_b TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'live',
    created_at TEXT DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS balls (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    match_id TEXT NOT NULL,
    seq INTEGER NOT NULL,
    innings INTEGER NOT NULL,
    over_number INTEGER NOT NULL,
    ball_number INTEGER NOT NULL,
    batter TEXT NOT NULL,
    bowler TEXT NOT NULL,
    runs INTEGER NOT NULL,
    extra_runs INTEGER NOT NULL DEFAULT 0,
    is_wicket INTEGER NOT NULL DEFAULT 0,
    is_legal INTEGER NOT NULL DEFAULT 1,
    commentary TEXT DEFAULT '',
    created_at TEXT DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(match_id, seq)
  );

  CREATE TABLE IF NOT EXISTS predictions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    match_id TEXT NOT NULL,
    user_id INTEGER NOT NULL,
    innings INTEGER NOT NULL,
    over_number INTEGER NOT NULL,
    bucket TEXT NOT NULL,
    points INTEGER DEFAULT 0,
    scored INTEGER DEFAULT 0,
    UNIQUE(match_id, user_id, innings, over_number)
  );

  CREATE TABLE IF NOT EXISTS chat (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    match_id TEXT NOT NULL,
    user_id INTEGER NOT NULL,
    name TEXT NOT NULL,
    text TEXT NOT NULL,
    created_at TEXT DEFAULT CURRENT_TIMESTAMP
  );
`);


const statements = {
  latestBall: db.prepare("SELECT * FROM balls WHERE match_id = ? ORDER BY seq DESC LIMIT 1"),
  ballsAfter: db.prepare("SELECT * FROM balls WHERE match_id = ? AND seq > ? ORDER BY seq ASC"),
  nextSeq: db.prepare("SELECT COALESCE(MAX(seq), 0) + 1 AS seq FROM balls WHERE match_id = ?"),
  insertBall: db.prepare(`
    INSERT INTO balls
    (match_id, seq, innings, over_number, ball_number, batter, bowler, runs, extra_runs, is_wicket, is_legal, commentary)
    VALUES (@match_id, @seq, @innings, @over_number, @ball_number, @batter, @bowler, @runs, @extra_runs, @is_wicket, @is_legal, @commentary)
  `)
};

function makeToken(user) {
  return jwt.sign(
    { id: user.id, email: user.email, role: user.role, name: user.name },
    JWT_SECRET,
    { expiresIn: "7d" }
  );
}

function auth(req, res, next) {
  const header = req.headers.authorization || "";
  const token = header.startsWith("Bearer ") ? header.slice(7) : "";
  try {
    req.user = jwt.verify(token, JWT_SECRET);
    next();
  } catch {
    res.status(401).json({ error: "Please log in to continue." });
  }
}

function adminOnly(req, res, next) {
  if (req.user.role !== "admin") {
    return res.status(403).json({ error: "Admin access is required." });
  }
  next();
}

function currentScore(matchId) {
  const rows = db.prepare(`
    SELECT
      COALESCE(SUM(runs + extra_runs), 0) AS total_runs,
      COALESCE(SUM(is_wicket), 0) AS wickets,
      COALESCE(SUM(is_legal), 0) AS legal_balls,
      COALESCE(SUM(runs + extra_runs), 0) AS run_total
    FROM balls WHERE match_id = ? AND innings = 1
  `).get(matchId);

  const overs = Math.floor(rows.legal_balls / 6);
  const balls = rows.legal_balls % 6;
  const runRate = rows.legal_balls
    ? Number((rows.run_total / (rows.legal_balls / 6)).toFixed(2))
    : 0;

  return {
    runs: rows.total_runs,
    wickets: rows.wickets,
    legal_balls: rows.legal_balls,
    overs: `${overs}.${balls}`,
    run_rate: runRate
  };
}

function ballPayload(ball) {
  return {
    type: "ball",
    seq: ball.seq,
    match_id: ball.match_id,
    innings: ball.innings,
    over: ball.over_number,
    ball: ball.ball_number,
    batter: ball.batter,
    bowler: ball.bowler,
    runs: ball.runs,
    extra_runs: ball.extra_runs,
    total_runs: ball.runs + ball.extra_runs,
    wicket: Boolean(ball.is_wicket),
    legal: Boolean(ball.is_legal),
    commentary: ball.commentary,
    score: currentScore(ball.match_id)
  };
}

function send(ws, data) {
  if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(data));
}

function broadcast(matchId, data) {
  for (const client of wss.clients) {
    if (client.readyState === WebSocket.OPEN && client.matchId === matchId) {
      if (client.replaying) client.pending.push(data);
      else send(client, data);
    }
  }
}

const liveSubscriptions = new Map();

function relationData(value) {
  if (!value) return [];
  const data = value.data ?? value;
  return Array.isArray(data) ? data : [data];
}

function numeric(value, fallback = 0) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function oversToBalls(value) {
  if (typeof value === "number") {
    const whole = Math.floor(value);
    const fraction = Math.round((value - whole) * 10);
    return whole * 6 + Math.min(5, fraction);
  }
  const [overs = "0", balls = "0"] = String(value || "0.0").split(".");
  return numeric(overs) * 6 + Math.min(5, numeric(balls));
}

function normalizeFixture(fixture) {
  const local = relationData(fixture.localteam)[0] || {};
  const visitor = relationData(fixture.visitorteam)[0] || {};
  const innings = relationData(fixture.runs).sort((a, b) =>
    numeric(a.inning ?? a.innings ?? a.id) - numeric(b.inning ?? b.innings ?? b.id)
  );
  const current = innings[innings.length - 1] || {};
  const runs = numeric(current.score ?? current.total ?? fixture.score);
  const wickets = numeric(current.wickets ?? current.wicket);
  const overs = String(current.overs ?? current.over ?? "0.0");
  const balls = oversToBalls(overs);
  const runRate = numeric(current.run_rate ?? current.runrate,
    balls ? Number((runs / (balls / 6)).toFixed(2)) : 0);
  const ballRows = relationData(fixture.balls).slice(-24).reverse().map((ball, index) => {
    const score = ball.score || {};
    const outcome = ball.commentary || ball.note || ball.description || ball.result || "";
    const batter = ball.batsman?.data?.fullname || ball.batsman?.fullname || ball.batsman_name || "";
    const bowler = ball.bowler?.data?.fullname || ball.bowler?.fullname || ball.bowler_name || "";
    return {
      id: ball.id || `${fixture.id}-${index}`,
      over: ball.ball || ball.over || ball.over_number || "",
      batter,
      bowler,
      commentary: String(outcome),
      runs: numeric(score.runs ?? ball.score ?? ball.runs),
      wicket: Boolean(score.is_wicket ?? ball.wicket ?? ball.is_wicket)
    };
  });

  return {
    id: String(fixture.id),
    title: fixture.name || `${local.name || "Team 1"} vs ${visitor.name || "Team 2"}`,
    team_a: local.name || fixture.localteam_name || "Team 1",
    team_b: visitor.name || fixture.visitorteam_name || "Team 2",
    team_a_code: local.code || local.short_code || "A",
    team_b_code: visitor.code || visitor.short_code || "B",
    competition: fixture.league?.data?.name || fixture.league_name || "Cricket",
    venue: fixture.venue?.data?.name || fixture.venue_name || "",
   status: fixture.status || "NS",
live: ["LIVE", "1ST INNINGS", "2ND INNINGS", "INNINGS BREAK", "3RD INNINGS", "4TH INNINGS", "STUMPS"].includes(
  String(fixture.status || "").trim().toUpperCase()
),
    starting_at: fixture.starting_at || null,
    score: { runs, wickets, overs, run_rate: runRate, legal_balls: balls },
    commentary: ballRows,
    updated_at: new Date().toISOString(),
    source: "Sportmonks Cricket API"
  };
}


async function sportmonksRequest(
  endpoint,
  include = "localteam,visitorteam,league,runs,venue",
  extraParams = {}
) {
  const token = process.env.SPORTMONKS_API_TOKEN;

  if (!token) {
    throw new Error("Add SPORTMONKS_API_TOKEN to your .env file.");
  }

  const url = new URL(
    `https://cricket.sportmonks.com/api/v2.0/${endpoint}`
  );

  url.searchParams.set("api_token", token);

  if (include) {
    url.searchParams.set("include", include);
  }

  for (const [key, value] of Object.entries(extraParams)) {
    url.searchParams.set(key, value);
  }

  const response = await fetch(url, {
    headers: { Accept: "application/json" }
  });

  const payload = await response.json().catch(() => ({}));

  if (!response.ok) {
    const message =
      payload.message ||
      payload.error ||
      `Cricket data provider returned HTTP ${response.status}`;

    throw new Error(String(message));
  }

  return payload.data ?? payload;
}


async function fetchLiveMatchesFromProvider() {
  const data = await sportmonksRequest(
    "livescores",
    "localteam,visitorteam,league,runs,venue"
  );

  return relationData(data).map(normalizeFixture);
}

// Live match list cache: 30 seconds.
const LIVE_CACHE_TTL = 90 * 1000;

let liveMatchesCache = null;
let liveMatchesCacheExpiresAt = 0;
let liveMatchesRequest = null;

async function fetchLiveMatches() {
  const now = Date.now();

  if (
    liveMatchesCache !== null &&
    now < liveMatchesCacheExpiresAt
  ) {
    console.log("Live matches: served from cache");
    return liveMatchesCache;
  }

  if (liveMatchesRequest) {
    console.log("Live matches: reusing existing request");
    return liveMatchesRequest;
  }

  liveMatchesRequest = (async () => {
    try {
      const matches = await fetchLiveMatchesFromProvider();

      liveMatchesCache = matches;
      liveMatchesCacheExpiresAt =
        Date.now() + LIVE_CACHE_TTL;

      console.log("Live matches: cache refreshed");

      return matches;
    } catch (error) {
      if (liveMatchesCache !== null) {
        console.error(
          "Serving cached live matches:",
          error.message
        );

        return liveMatchesCache;
      }

      throw error;
    } finally {
      liveMatchesRequest = null;
    }
  })();

  return liveMatchesRequest;
}

async function fetchLiveFixture(matchId) {
  const data = await sportmonksRequest(
    `fixtures/${encodeURIComponent(matchId)}`,
    "localteam,visitorteam,league,runs,batting,bowling,balls,venue"
  );
  const fixture = Array.isArray(data) ? data[0] : data;
  if (!fixture || !fixture.id) throw new Error("Match not found in the cricket data provider.");
  return normalizeFixture(fixture);
}



async function fetchUpcomingMatches() {
  const startDate = new Date().toISOString().slice(0, 10);

  const end = new Date();
  end.setUTCDate(end.getUTCDate() + 120);

  const endDate = end.toISOString().slice(0, 10);

  // Accessible leagues: T20I, BBL and CSA T20 Challenge.
  const leagueIds = [3, 5, 10];

  // One failed league must not cancel successful requests.
  const results = await Promise.allSettled(
    leagueIds.map(async (leagueId) => {
      const data = await sportmonksRequest(
        "fixtures",
        "localteam,visitorteam,league,runs,venue",
        {
          "filter[league_id]": String(leagueId),
          "filter[starts_between]": `${startDate},${endDate}`,
          sort: "starting_at"
        }
      );

      return relationData(data);
    })
  );

  const uniqueFixtures = new Map();
  let successfulLeagues = 0;
  const errors = [];

  results.forEach((result, index) => {
    if (result.status === "fulfilled") {
      successfulLeagues++;

      for (const fixture of result.value) {
        uniqueFixtures.set(String(fixture.id), fixture);
      }
    } else {
      const reason = result.reason;
      const message =
        reason?.message ||
        (typeof reason === "string"
          ? reason
          : JSON.stringify(reason));

      errors.push(`League ${leagueIds[index]}: ${message}`);
      console.error(errors[errors.length - 1]);
    }
  });

  if (successfulLeagues === 0) {
    throw new Error(
      `All league requests failed. ${errors.join(" | ")}`
    );
  }

  console.log(
    `Upcoming fixtures loaded: ${uniqueFixtures.size}. ` +
    `Successful leagues: ${successfulLeagues}/3`
  );

  return [...uniqueFixtures.values()]
    .map(normalizeFixture)
    .sort((a, b) =>
      new Date(a.starting_at) - new Date(b.starting_at)
    );
}


  

  
  


async function broadcastLiveSnapshot(matchId) {
  const subscription = liveSubscriptions.get(matchId);
  if (!subscription || subscription.clients.size === 0) return;
  try {
    const match = await fetchLiveFixture(matchId);
    const message = JSON.stringify({ type: "live_snapshot", match });
    for (const client of subscription.clients) {
      if (client.readyState === WebSocket.OPEN) client.send(message);
    }
  } catch (error) {
    const message = JSON.stringify({ type: "live_error", error: error.message });
    for (const client of subscription.clients) {
      if (client.readyState === WebSocket.OPEN) client.send(message);
    }
  }
}

wss.on("connection", (ws, req) => {
  const params = new URL(req.url, "http://localhost").searchParams;
  const matchId = params.get("matchId");
  if (!matchId || matchId === "demo") {
    send(ws, { type: "error", error: "Choose a real match from the live match list." });
    ws.close();
    return;
  }

  let subscription = liveSubscriptions.get(matchId);
  if (!subscription) {
    subscription = { clients: new Set(), timer: null, busy: false };
    liveSubscriptions.set(matchId, subscription);
  }
  subscription.clients.add(ws);
  send(ws, { type: "connected", match_id: matchId });
  if (!subscription.busy) {
    subscription.busy = true;
    broadcastLiveSnapshot(matchId).finally(() => { subscription.busy = false; });
  }
  if (!subscription.timer) {
    subscription.timer = setInterval(() => {
      if (subscription.busy) return;
      subscription.busy = true;
      broadcastLiveSnapshot(matchId).finally(() => { subscription.busy = false; });
    }, 60000);
  }

  ws.on("close", () => {
    const current = liveSubscriptions.get(matchId);
    if (!current) return;
    current.clients.delete(ws);
    if (current.clients.size === 0) {
      clearInterval(current.timer);
      liveSubscriptions.delete(matchId);
    }
  });
});

app.get("/api/health", (req, res) => {
  res.json({ status: "ok" });
});

app.get("/api/live/matches", async (req, res) => {
  try {
    const matches = await fetchLiveMatches();
    res.set("Cache-Control", "no-store");
    res.json({ matches, source: "Sportmonks Cricket API", refreshed_at: new Date().toISOString() });
  } catch (error) {
    res.status(503).json({ error: error.message, matches: [] });
  }
});

app.get("/api/fixtures/upcoming", async (req, res) => {
  try {
    const matches = await fetchUpcomingMatches();

    res.set("Cache-Control", "no-store");

    res.json({
      matches,
      source: "Sportmonks Cricket API",
      refreshed_at: new Date().toISOString()
    });
  } catch (error) {
    res.status(503).json({
      error: error.message,
      matches: []
    });
  }
});


app.get("/api/live/matches/:id", async (req, res) => {
  try {
    const match = await fetchLiveFixture(req.params.id);
    res.set("Cache-Control", "no-store");
    res.json({ match });
  } catch (error) {
    res.status(502).json({ error: error.message });
  }
});

app.post("/api/auth/signup", async (req, res) => {
  const { email, password, name } = req.body || {};
  if (!email || !password || !name || String(password).length < 6) {
    return res.status(400).json({ error: "Name, email and a password of at least 6 characters are required." });
  }

  const cleanEmail = String(email).trim().toLowerCase();
  const isAdminAccount =
    cleanEmail === String(process.env.ADMIN_EMAIL || "").toLowerCase() &&
    String(password) === String(process.env.ADMIN_PASSWORD || "");
  const role = isAdminAccount ? "admin" : "fan";

  try {
    const passwordHash = await bcrypt.hash(String(password), 10);
    const result = db.prepare(`
      INSERT INTO users (email, password_hash, name, role) VALUES (?, ?, ?, ?)
    `).run(cleanEmail, passwordHash, String(name).trim(), role);

    const user = { id: result.lastInsertRowid, email: cleanEmail, name: String(name).trim(), role };
    res.status(201).json({ token: makeToken(user), user });
  } catch {
    res.status(409).json({ error: "An account with this email already exists." });
  }
});

app.post("/api/auth/login", async (req, res) => {
  const { email, password } = req.body || {};
  const user = db.prepare("SELECT * FROM users WHERE email = ?").get(String(email || "").trim().toLowerCase());

  if (!user || !(await bcrypt.compare(String(password || ""), user.password_hash))) {
    return res.status(401).json({ error: "Incorrect email or password." });
  }

  const publicUser = { id: user.id, email: user.email, name: user.name, role: user.role };
  res.json({ token: makeToken(publicUser), user: publicUser });
});

app.get("/api/matches", (req, res) => {
  const matches = db.prepare("SELECT * FROM matches ORDER BY created_at DESC").all();
  res.json({
    matches: matches.map(match => ({
      ...match,
      score: currentScore(match.id),
      latest_ball: statements.latestBall.get(match.id) || null
    }))
  });
});

app.get("/api/matches/:id/balls", (req, res) => {
  const since = Math.max(0, Number(req.query.since || 0));
  const balls = statements.ballsAfter.all(req.params.id, since).map(ball => ballPayload(ball));
  res.json({ balls });
});

const allowedBuckets = ["0-5", "6-10", "11+"];

app.post("/api/matches/:id/predictions", auth, (req, res) => {
  const { innings = 1, over, bucket } = req.body || {};
  if (!Number.isInteger(Number(over)) || Number(over) < 1 || !allowedBuckets.includes(bucket)) {
    return res.status(400).json({ error: "Choose an over and a valid bucket: 0-5, 6-10 or 11+." });
  }

  const last = statements.latestBall.get(req.params.id);
  const legalBalls = last
    ? db.prepare("SELECT COUNT(*) AS count FROM balls WHERE match_id = ? AND innings = ? AND is_legal = 1")
        .get(req.params.id, innings).count
    : 0;
  let nextOver = Math.floor(legalBalls / 6) + 1;
  if (legalBalls % 6 !== 0) nextOver += 1;

  if (Number(over) !== nextOver) {
    return res.status(409).json({ error: "Predictions are only open for the next over." });
  }

  try {
    db.prepare(`
      INSERT INTO predictions (match_id, user_id, innings, over_number, bucket)
      VALUES (?, ?, ?, ?, ?)
    `).run(req.params.id, req.user.id, innings, Number(over), bucket);
    res.status(201).json({ message: "Prediction saved. It is locked when the over begins." });
  } catch {
    res.status(409).json({ error: "You have already predicted this over." });
  }
});

function bucketFor(runs) {
  if (runs <= 5) return "0-5";
  if (runs <= 10) return "6-10";
  return "11+";
}

function scoreCompletedOver(matchId, innings, overNumber) {
  const overBalls = db.prepare(`
    SELECT COALESCE(SUM(runs + extra_runs), 0) AS runs
    FROM balls
    WHERE match_id = ? AND innings = ? AND over_number = ?
  `).get(matchId, innings, overNumber);

  const actual = bucketFor(overBalls.runs);
  const predictions = db.prepare(`
    SELECT id, bucket FROM predictions
    WHERE match_id = ? AND innings = ? AND over_number = ? AND scored = 0
  `).all(matchId, innings, overNumber);

  const bucketOrder = ["0-5", "6-10", "11+"];
  const actualIndex = bucketOrder.indexOf(actual);

  const update = db.prepare("UPDATE predictions SET points = ?, scored = 1 WHERE id = ?");
  for (const prediction of predictions) {
    const distance = Math.abs(bucketOrder.indexOf(prediction.bucket) - actualIndex);
    update.run(distance === 0 ? 10 : distance === 1 ? 3 : 0, prediction.id);
  }
}

app.get("/api/matches/:id/leaderboard", (req, res) => {
  const leaderboard = db.prepare(`
    SELECT u.id, u.name, COALESCE(SUM(p.points), 0) AS points,
           COUNT(p.id) AS predictions
    FROM users u
    LEFT JOIN predictions p ON p.user_id = u.id AND p.match_id = ?
    GROUP BY u.id
    ORDER BY points DESC, predictions DESC, u.name ASC
    LIMIT 50
  `).all(req.params.id);
  res.json({ leaderboard });
});

function isAbusive(text) {
  const blockedWords = ["idiot", "moron", "stupid", "abuseword1", "abuseword2"];
  const normalized = text.toLowerCase();
  return blockedWords.some(word => normalized.includes(word));
}

const chatTimes = new Map();

app.post("/api/matches/:id/chat", auth, (req, res) => {
  const text = String((req.body || {}).text || "").trim();
  if (!text || text.length > 300) {
    return res.status(400).json({ error: "Message must contain 1 to 300 characters." });
  }

  // Five messages in any rolling ten-second window.
  const now = Date.now();
  const recent = (chatTimes.get(req.user.id) || []).filter(time => now - time < 10000);
  if (recent.length >= 5) {
    return res.status(429).json({ error: "Slow down. You can send 5 messages every 10 seconds." });
  }
  recent.push(now);
  chatTimes.set(req.user.id, recent);

  // Replace this starter moderation rule with an AI moderation provider for production.
  if (isAbusive(text)) {
    return res.status(422).json({ error: "Your message was blocked by chat moderation." });
  }

  const result = db.prepare(`
    INSERT INTO chat (match_id, user_id, name, text) VALUES (?, ?, ?, ?)
  `).run(req.params.id, req.user.id, req.user.name, text);

  const message = {
    id: result.lastInsertRowid,
    name: req.user.name,
    text,
    created_at: new Date().toISOString()
  };
  broadcast(req.params.id, { type: "chat", message });
  res.status(201).json({ message });
});

app.get("/api/matches/:id/chat", (req, res) => {
  const messages = db.prepare(`
    SELECT id, name, text, created_at FROM chat
    WHERE match_id = ? ORDER BY id DESC LIMIT 30
  `).all(req.params.id).reverse();
  res.json({ messages });
});

app.post("/api/matches/:id/ask", async (req, res) => {
  const question = String((req.body || {}).question || "").trim().toLowerCase();
  if (!question) return res.status(400).json({ error: "Please enter a question." });

  const batting = db.prepare(`
    SELECT batter, SUM(runs) AS runs
    FROM balls WHERE match_id = ? AND innings = 1
    GROUP BY batter ORDER BY runs DESC LIMIT 1
  `).get(req.params.id);

  const score = currentScore(req.params.id);
  let answer = "I can't answer that from the match data currently stored.";

  if (question.includes("top scorer") || question.includes("most runs")) {
    answer = batting
      ? `${batting.batter} is the top scorer with ${batting.runs} runs.`
      : "No batting data has been recorded yet.";
  } else if (question.includes("score") || question.includes("runs")) {
    answer = `The current score is ${score.runs}/${score.wickets} in ${score.overs} overs.`;
  } else if (question.includes("run rate")) {
    answer = `The current run rate is ${score.run_rate}.`;
  } else if (question.includes("wicket")) {
    answer = `The batting side has lost ${score.wickets} wickets.`;
  } else if (question.includes("over")) {
    answer = `The innings has completed ${score.overs} overs.`;
  }

  res.json({ answer });
});

server.listen(PORT, "0.0.0.0", () => {
  console.log(`Krikbuzz Live is running at http://localhost:${PORT}`);
});
