

require('dotenv').config();

async function testCurrentFixtures() {
  const token = process.env.SPORTMONKS_API_TOKEN;

  const url = new URL(
    'https://cricket.sportmonks.com/api/v2.0/fixtures'
  );

  url.searchParams.set('api_token', token);
  url.searchParams.set(
    'filter[starts_between]',
    '2026-12-25,2027-01-31'
  );
  url.searchParams.set('include', 'localteam,visitorteam,runs');
  url.searchParams.set('sort', 'starting_at');

  try {
    const response = await fetch(url);
    const result = await response.json();

    console.log('HTTP status:', response.status);

    if (!response.ok) {
      console.log('API error:', result.message || result);
      return;
    }

    const matches = result.data || [];

    console.log('CURRENT FIXTURES FOUND:', matches.length);

    for (const match of matches) {
      console.log({
        id: match.id,
        teams: `${match.localteam?.name || 'Unknown'} vs ${match.visitorteam?.name || 'Unknown'}`,
        date: match.starting_at,
        status: match.status
      });
    }

    if (matches.length === 0) {
      console.log('No fixtures found in this date range.');
    }
  } catch (error) {
    console.log('Error:', error.message);
  }
}

testCurrentFixtures();
