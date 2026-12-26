let token = localStorage.getItem("krikbuzz_token") || "";
let user = JSON.parse(localStorage.getItem("krikbuzz_user") || "null");
let selectedMatch = null;
let socket = null;
let reconnectTimer = null;
let signupMode = false;

const $ = id => document.getElementById(id);

async function api(url, options = {}) {
  const headers = { "Content-Type": "application/json", ...(options.headers || {}) };
  if (token) headers.Authorization = `Bearer ${token}`;
  const response = await fetch(url, { ...options, headers });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || "Something went wrong.");
  return data;
}

function updateAccount() {
  $("user-label").textContent = user ? `${user.name} · ${user.role}` : "Guest";
  $("login-open").classList.toggle("hidden", Boolean(user));
  $("logout").classList.toggle("hidden", !user);
  $("chat-note").textContent = user
    ? "Keep it respectful. Messages are limited to 5 per 10 seconds."
    : "Log in to send a message. Chat is limited to 5 messages per 10 seconds.";
}

function showFeedMessage(message) {
  $("feed").innerHTML = "";
  const p = document.createElement("p");
  p.className = "empty";
  p.textContent = message;
  $("feed").append(p);
}

function renderMatch(match) {
  if (!match) return;
  selectedMatch = match;
  $("match-title").textContent = match.competition || match.title || "Cricket match";
  $("match-status").textContent = match.status || (match.live ? "LIVE" : "MATCH");
  $("team-a-code").textContent = match.team_a_code || "TEAM A";
  $("team-a-name").textContent = match.team_a || "Team A";
  $("team-b-code").textContent = match.team_b_code || "TEAM B";
  $("team-b-name").textContent = match.team_b || "Team B";
 const score = match.score || {};
const notStarted =
  String(match.status || "").toLowerCase() === "ns";

if (notStarted) {
  $("score").innerHTML = `— <small>Not started</small>`;
  $("run-rate").textContent = "—";
} else {
  $("score").innerHTML =
    `${score.runs ?? 0}/${score.wickets ?? 0} ` +
    `<small>${score.overs ?? "0.0"} overs</small>`;

  $("run-rate").textContent =
    Number(score.run_rate || 0).toFixed(2);
}
  $("match-meta").textContent = [match.venue, match.title].filter(Boolean).join(" · ") || "Live match";
  $("updated-at").textContent = match.updated_at ? new Date(match.updated_at).toLocaleTimeString() : "just now";
  renderCommentary(match.commentary || []);
}

function renderCommentary(items) {
  const feed = $("feed");
  feed.innerHTML = "";
  if (!items.length) {
    showFeedMessage("Live score is connected. Ball-by-ball commentary is not available for this match yet.");
    return;
  }
  items.slice().reverse().forEach(item => {
    const row = document.createElement("div");
    row.className = "ball-row";
    const number = document.createElement("span");
    number.className = "ball-number";
    number.textContent = item.over || "•";
    const copy = document.createElement("span");
    copy.className = "ball-copy";
    copy.textContent = [item.batter, item.bowler, item.commentary].filter(Boolean).join(" · ") || "Delivery update";
    const result = document.createElement("b");
    result.className = "ball-result";
    result.textContent = item.wicket ? "WICKET" : `${item.runs ?? 0} RUN${Number(item.runs) === 1 ? "" : "S"}`;
    row.append(number, copy, result);
    feed.append(row);
  });
}

async function loadChat() {
  if (!selectedMatch) return;
  try {
    const data = await api(`/api/matches/${encodeURIComponent(selectedMatch.id)}/chat`);
    $("chat-messages").innerHTML = "";
    if (!data.messages.length) {
      const p = document.createElement("p"); p.className = "empty"; p.textContent = "No messages yet. Start the conversation.";
      $("chat-messages").append(p); return;
    }
    data.messages.forEach(addChat);
  } catch (error) {
    $("chat-note").textContent = error.message;
  }
}

function addChat(message) {
  const box = $("chat-messages");
  const empty = box.querySelector(".empty");
  if (empty) empty.remove();
  const line = document.createElement("div");
  line.className = "chat-line";
  const name = document.createElement("b"); name.textContent = message.name;
  const text = document.createElement("span"); text.textContent = message.text;
  line.append(name, text); box.append(line); box.scrollTop = box.scrollHeight;
}

function connectSocket(matchId) {
  if (socket) socket.close();
  clearTimeout(reconnectTimer);
  const protocol = location.protocol === "https:" ? "wss:" : "ws:";
  socket = new WebSocket(`${protocol}//${location.host}/ws?matchId=${encodeURIComponent(matchId)}`);
  socket.onopen = () => { $("connection").textContent = "● Connected"; };
  socket.onclose = () => {
    $("connection").textContent = "Reconnecting…";
    if (selectedMatch && selectedMatch.id === matchId) reconnectTimer = setTimeout(() => connectSocket(matchId), 2500);
  };
  socket.onerror = () => { $("connection").textContent = "Connection issue"; };
  socket.onmessage = event => {
    const message = JSON.parse(event.data);
    if (message.type === "live_snapshot") renderMatch(message.match);
    if (message.type === "live_error") $("connection").textContent = "Provider update delayed";
  };
}


async function selectMatch(matchId) {
  if (!matchId) return;

  $("connection").textContent = "Loading match…";
  showFeedMessage("Loading match information...");

  try {
    const data = await api(
      `/api/live/matches/${encodeURIComponent(matchId)}`
    );

    renderMatch(data.match);

    if (data.match.live) {
      connectSocket(matchId);
    } else {
      if (socket) {
        socket.close();
        socket = null;
      }

      clearTimeout(reconnectTimer);

      $("connection").textContent =
        String(data.match.status).toLowerCase() === "ns"
          ? "Upcoming fixture"
          : "Not currently live";
    }

    await loadChat();

  } catch (error) {
    $("connection").textContent = "Could not load match";
    showFeedMessage(error.message);
  }
}



    
async function loadMatchOptions() {
  const picker = $("match-picker");

  try {
    const [liveResult, upcomingResult] = await Promise.allSettled([
      api("/api/live/matches"),
      api("/api/fixtures/upcoming")
    ]);

    const liveMatches =
      liveResult.status === "fulfilled"
        ? liveResult.value.matches || []
        : [];

    const upcomingMatches =
      upcomingResult.status === "fulfilled"
        ? upcomingResult.value.matches || []
        : [];
        console.log("LIVE MATCHES:", liveMatches);
console.log("ALL UPCOMING MATCHES:", upcomingMatches);

console.log(
  "INTERNATIONAL MATCHES:",
  upcomingMatches.filter(match =>
    /India|Australia|England|New Zealand|Sri Lanka|Pakistan|Bangladesh|South Africa/i
      .test(`${match.team_a} ${match.team_b}`)
  )
);

    if (
      liveResult.status === "rejected" &&
      upcomingResult.status === "rejected"
    ) {
      throw new Error("Could not retrieve matches from Sportmonks.");
    }

    // If a fixture appears in both lists, prefer its live version.
    const matchMap = new Map();

    upcomingMatches.forEach(match => {
      matchMap.set(String(match.id), match);
    });

    liveMatches.forEach(match => {
      matchMap.set(String(match.id), match);
    });

    const upcoming = [...matchMap.values()].filter(
      match => !match.live
    );

    picker.innerHTML = "";

    function addGroup(label, matches) {
      if (!matches.length) return;

      const group = document.createElement("optgroup");
      group.label = label;

      matches.forEach(match => {
        const option = document.createElement("option");

        option.value = String(match.id);

        const date = match.starting_at
          ? new Date(match.starting_at).toLocaleString([], {
              month: "short",
              day: "numeric",
              hour: "numeric",
              minute: "2-digit"
            })
          : "";

        option.textContent = [
          `${match.team_a} vs ${match.team_b}`,
          date
        ].filter(Boolean).join(" — ");

        group.append(option);
      });

      picker.append(group);
    }

    addGroup("🔴 LIVE MATCHES", liveMatches);
    addGroup("UPCOMING MATCHES", upcoming);

    const allMatches = [...matchMap.values()];

    if (!allMatches.length) {
      const option = document.createElement("option");
      option.value = "";
      option.textContent = "No matches available";
      picker.append(option);

      $("connection").textContent = "No matches available";
      $("provider-note").textContent =
        "No live or upcoming fixtures were returned.";

      showFeedMessage("No matches are currently available.");
      return;
    }

    const currentId = selectedMatch
      ? String(selectedMatch.id)
      : "";

    const nextId = matchMap.has(currentId)
      ? currentId
      : String(liveMatches[0]?.id || upcoming[0].id);

    picker.value = nextId;

    $("provider-note").textContent =
      `${liveMatches.length} live match(es) · ` +
      `${upcoming.length} upcoming match(es). ` +
      "Data supplied by Sportmonks.";

    if (!selectedMatch || String(selectedMatch.id) !== nextId) {
      await selectMatch(nextId);
    }

  } catch (error) {
    $("connection").textContent = "Match data unavailable";
    $("provider-note").textContent = error.message;
    showFeedMessage(error.message);
  }
}


$("match-picker").addEventListener("change", event => selectMatch(event.target.value));
$("login-open").addEventListener("click", () => {
  signupMode = false; updateAuthDialog(); $("auth-dialog").showModal();
});
function updateAuthDialog() {
  $("auth-title").textContent = signupMode ? "Create account" : "Log in";
  $("auth-submit").textContent = signupMode ? "Create account" : "Log in";
  $("name-wrap").classList.toggle("hidden", !signupMode);
  $("switch-auth").textContent = signupMode ? "Already have an account? Log in" : "Create an account";
  $("password").autocomplete = signupMode ? "new-password" : "current-password";
  $("auth-error").textContent = "";
}
$("switch-auth").addEventListener("click", () => { signupMode = !signupMode; updateAuthDialog(); });
$("auth-form").addEventListener("submit", async event => {
  event.preventDefault();
  try {
    const body = { email: $("email").value, password: $("password").value };
    if (signupMode) body.name = $("name").value;
    const data = await api(`/api/auth/${signupMode ? "signup" : "login"}`, { method: "POST", body: JSON.stringify(body) });
    token = data.token; user = data.user;
    localStorage.setItem("krikbuzz_token", token); localStorage.setItem("krikbuzz_user", JSON.stringify(user));
    $("auth-dialog").close(); updateAccount(); await loadChat();
  } catch (error) { $("auth-error").textContent = error.message; }
});
$("logout").addEventListener("click", () => {
  token = ""; user = null;
  localStorage.removeItem("krikbuzz_token"); localStorage.removeItem("krikbuzz_user"); updateAccount();
});
$("chat-form").addEventListener("submit", async event => {
  event.preventDefault();
  if (!user) return alert("Please log in before sending a chat message.");
  if (!selectedMatch) return;
  const input = $("chat-input");
  try {
    const data = await api(`/api/matches/${encodeURIComponent(selectedMatch.id)}/chat`, { method: "POST", body: JSON.stringify({ text: input.value }) });
    addChat(data.message); input.value = "";
  } catch (error) { $("chat-note").textContent = error.message; }
});

updateAccount();
loadMatchOptions();
setInterval(() => loadMatchOptions(), 60000);