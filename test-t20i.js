require("dotenv").config();

async function testT20I() {
  const url = new URL(
    "https://cricket.sportmonks.com/api/v2.0/fixtures"
  );

  url.searchParams.set(
    "api_token",
    process.env.SPORTMONKS_API_TOKEN
  );

  url.searchParams.set("filter[league_id]", "3");
  url.searchParams.set(
    "filter[starts_between]",
    "2026-12-25,2027-03-31"
  );

  url.searchParams.set(
    "include",
    "localteam,visitorteam,league"
  );

  url.searchParams.set("sort", "starting_at");

  const response = await fetch(url);
  const result = await response.json();

  console.log("HTTP Status:", response.status);

  if (!response.ok) {
    console.log(result);
    return;
  }

  console.log("T20I FIXTURES:", result.data?.length || 0);

  for (const match of result.data || []) {
    console.log({
      id: match.id,
      home: match.localteam?.name,
      away: match.visitorteam?.name,
      date: match.starting_at,
      status: match.status
    });
  }
}

testT20I().catch(console.error);