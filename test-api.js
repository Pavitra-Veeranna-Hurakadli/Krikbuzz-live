
require('dotenv').config();

async function testApi() {
  const token = process.env.SPORTMONKS_API_TOKEN;

  if (!token || token === 'MY API KEY') {
    console.log('ERROR: API token is missing from .env');
    return;
  }

  const url = new URL('https://cricket.sportmonks.com/api/v2.0/livescores');
  url.searchParams.set('api_token', token);
  url.searchParams.set('include', 'localteam,visitorteam,runs');

  try {
    const response = await fetch(url);
    const result = await response.json();

    console.log('HTTP status:', response.status);

    if (!response.ok || result.message) {
      console.log('API response:', result.message || result);
      return;
    }

    const matches = result.data || [];
    console.log('API CONNECTION SUCCESSFUL');
    console.log('Matches returned:', matches.length);

    matches.forEach((match) => {
      console.log(
        `${match.localteam?.name || 'Team A'} vs ${match.visitorteam?.name || 'Team B'} | ${match.status || 'Status unavailable'}`
      );
    });

    if (matches.length === 0) {
      console.log('Connection works, but no live matches were returned.');
    }
  } catch (error) {
    console.log('Connection error:', error.message);
  }
}

testApi();
