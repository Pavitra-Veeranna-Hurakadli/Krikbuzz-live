require("dotenv").config();

async function testLeagues() {
  const token = process.env.SPORTMONKS_API_TOKEN;

  if (!token) {
    console.log("API token not found in .env");
    return;
  }

  const url = new URL(
    "https://cricket.sportmonks.com/api/v2.0/leagues"
  );

  url.searchParams.set("api_token", token);
  url.searchParams.set("include", "country");

  const response = await fetch(url);
  const result = await response.json();

  console.log("HTTP Status:", response.status);

  if (!response.ok) {
    console.log("API error:", result.message || result);
    return;
  }

  const leagues = result.data || [];

  console.log("TOTAL ACCESSIBLE LEAGUES:", leagues.length);

  for (const league of leagues) {
    console.log({
      id: league.id,
      name: league.name,
      code: league.code,
      country:
        league.country?.data?.name ||
        league.country?.name ||
        "Unknown"
    });
  }
}

testLeagues().catch(console.error);