const crypto = require('node:crypto');
const path = require('node:path');
const cheerio = require('cheerio');
const multer = require('multer');
const { OAuth } = require('oauth');
const validator = require('validator');

/**
 * GET /api
 * List of API examples.
 */
exports.getApi = (req, res) => {
  res.render('api/index', {
    title: 'API Examples',
  });
};

/**
 * GET /api/foursquare
 * Foursquare API example.
 */
exports.getFoursquare = async (req, res, next) => {
  try {
    const options = {
      method: 'GET',
      headers: {
        accept: 'application/json',
        'X-Places-Api-Version': '2025-06-17',
        authorization: `Bearer ${process.env.FOURSQUARE_APIKEY}`,
      },
    };

    const fetchJson = async (url, fetchOptions, label) => {
      const res = await fetch(url, fetchOptions);
      if (!res.ok) {
        const text = await res.text().catch(() => '<unable to read body>');
        throw new Error(`${label} failed: ${res.status} ${res.statusText} - ${text}`);
      }
      return res.json();
    };

    const [trendingVenuesRes, venueDetailRes] = await Promise.all([
      fetchJson('https://places-api.foursquare.com/places/search?ll=47.609657,-122.342148&limit=10', options, 'Foursquare search'),
      fetchJson('https://places-api.foursquare.com/places/427ea800f964a520b1211fe3', options, 'Foursquare venue detail'),
    ]);
    res.render('api/foursquare', {
      title: 'Foursquare Places API',
      trendingVenues: trendingVenuesRes.results || [],
      venueDetail: venueDetailRes,
    });
  } catch (error) {
    console.error('Foursquare API Error:', error);
    return res.status(500).render('api/foursquare', {
      title: 'Foursquare Places API',
      trendingVenues: [],
      venueDetail: null,
      error: 'Failed to fetch Foursquare data',
    });
  }
};

/**
 * GET /api/tumblr
 * Tumblr API example (Authenticated request using OAuth 1.0a).
 */
exports.getTumblr = async (req, res, next) => {
  const token = req.user.tokens.find((token) => token.kind === 'tumblr');
  if (!token) throw new Error('No Tumblr token found for user.');

  // Helper function to generate the OAuth 1.0a authHeader for Tumblr API.
  // This function is not going to making any actual calls to
  // tumblr's /request_token or /access_token endpoints.
  function getTumblrAuthHeader(url, method) {
    const oauth = new OAuth('https://www.tumblr.com/oauth/request_token', 'https://www.tumblr.com/oauth/access_token', process.env.TUMBLR_KEY, process.env.TUMBLR_SECRET, '1.0A', null, 'HMAC-SHA1');
    return oauth.authHeader(url, token.accessToken, token.tokenSecret, method);
  }

  try {
    // Get user info - requires OAuth
    const userInfoURL = 'https://api.tumblr.com/v2/user/info';
    const userInfoResponse = await fetch(userInfoURL, {
      headers: { Authorization: getTumblrAuthHeader(userInfoURL, 'GET') },
    });
    if (!userInfoResponse.ok) throw new Error('Failed to fetch user info');
    const userInfo = await userInfoResponse.json();

    // Get blog posts (public API, doesn't require OAuth)
    const blogId = 'peacecorps.tumblr.com';
    const postType = 'photo';
    const blogResponse = await fetch(`https://api.tumblr.com/v2/blog/${blogId}/posts/${postType}?api_key=${process.env.TUMBLR_KEY}`);
    if (!blogResponse.ok) throw new Error('Failed to fetch blog posts');
    const blogData = await blogResponse.json();

    res.render('api/tumblr', {
      title: 'Tumblr API',
      userInfo: userInfo.response.user,
      blog: blogData.response.blog,
      photoset: blogData.response.posts[0].photos,
    });
  } catch (error) {
    next(error);
  }
};

/**
 * GET /api/facebook
 * Facebook API example.
 */
exports.getFacebook = async (req, res, next) => {
  const token = req.user.tokens.find((token) => token.kind === 'facebook');
  const secret = process.env.FACEBOOK_SECRET;
  const appsecretProof = crypto.createHmac('sha256', secret).update(token.accessToken).digest('hex');
  try {
    const response = await fetch(`https://graph.facebook.com/${req.user.facebook}?fields=id,name,email,first_name,last_name,gender,link,locale,timezone&access_token=${token.accessToken}&appsecret_proof=${appsecretProof}`);
    if (!response.ok) {
      const error = await response.json();
      throw new Error(error.message || 'Failed to fetch Facebook data');
    }
    const profile = await response.json();
    res.render('api/facebook', {
      title: 'Facebook API',
      profile,
    });
  } catch (error) {
    next(error);
  }
};

/**
 * GET /api/scraping
 * Web scraping example using Cheerio library.
 */
exports.getScraping = async (req, res, next) => {
  try {
    const response = await fetch('https://news.ycombinator.com/');
    if (!response.ok) throw new Error('Failed to fetch Hacker News');
    const data = await response.text();
    const $ = cheerio.load(data);
    const links = [];
    $('.title a[href^="http"], a[href^="https"]')
      .slice(1)
      .each((index, element) => {
        links.push($(element));
      });
    res.render('api/scraping', {
      title: 'Web Scraping',
      links,
    });
  } catch (error) {
    next(error);
  }
};

// Calls the GitHub REST API. The token is optional for public data.
async function githubRequest(path, token) {
  const headers = { Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' };
  if (token) headers.Authorization = `Bearer ${token}`;
  const response = await fetch(`https://api.github.com${path}`, { headers });
  const data = await response.json();
  if (!response.ok) {
    throw new Error(data.message || `GitHub API error ${response.status}`);
  }
  return data;
}

/**
 * GET /api/github
 * GitHub API Example.
 */
exports.getGithub = async (req, res, next) => {
  const limit = 10;
  let authFailure = 'NotFetched';
  if (!req.user) {
    authFailure = 'NotLoggedIn';
  } else if (!req.user.tokens || !req.user.tokens.find((token) => token.kind === 'github')) {
    authFailure = 'NotGitHubAuthorized';
  }
  const githubToken = req.user && req.user.tokens && req.user.tokens.find((token) => token.kind === 'github') ? req.user.tokens.find((token) => token.kind === 'github').accessToken : null;

  let userInfo;
  let userRepos;
  let userEvents;
  if (githubToken) {
    try {
      userInfo = await githubRequest('/user', githubToken);
      userRepos = await githubRequest(`/user/repos?per_page=${limit}`, githubToken);
      userEvents = await githubRequest(`/users/${encodeURIComponent(userInfo.login)}/events?per_page=${limit}`, githubToken);
    } catch (error) {
      return next(error);
    }
  }

  // Public repo info works without a GitHub token.
  try {
    const repo = await githubRequest('/repos/sahat/hackathon-starter', githubToken);

    res.render('api/github', {
      title: 'GitHub API',
      repo,
      userInfo,
      userRepos,
      userEvents,
      limit,
      authFailure,
    });
  } catch (error) {
    next(error);
  }
};

exports.getQuickbooks = async (req, res) => {
  const token = req.user.tokens.find((token) => token.kind === 'quickbooks');
  const realmId = req.user.quickbooks;
  const quickbooksAPIMinorVersion = 75;
  const AccountingBaseUrl = 'https://sandbox-quickbooks.api.intuit.com';

  const query = 'select * from Customer';
  const url = `${AccountingBaseUrl}/v3/company/${realmId}/query?query=${query}&minorversion=${quickbooksAPIMinorVersion}`;

  // Example urls not supported by the current pug view. See Intuit's API explorer for more info.
  // const url = `${AccountingBaseUrl}/v3/company/${realmId}/companyinfo/${realmId}?minorversion=${quickbooksAPIMinorVersion}`;
  // const url = `${AccountingBaseUrl}/v3/company/${realmId}/reports/CustomerBalance?minorversion=${quickbooksAPIMinorVersion}`;

  const headers = {
    'Content-Type': 'application/json',
    Accept: 'application/json',
    Authorization: `Bearer ${token.accessToken}`,
  };

  try {
    const response = await fetch(url, {
      method: 'GET',
      headers,
    });
    if (!response.ok) {
      throw new Error(`QuickBooks API error: ${response.status} ${response.statusText}`);
    }
    const data = await response.json();
    res.render('api/quickbooks', {
      title: 'Quickbooks API',
      customers: data.QueryResponse.Customer,
    });
  } catch (err) {
    console.error('QuickBooks API Error:', err);
    res.status(500).render('api/quickbooks', {
      title: 'Quickbooks API',
      customers: [],
      error: 'Failed to fetch QuickBooks data',
    });
  }
};

/**
 * GET /api/openlibrary
 * Open Library API example.
 */
exports.getOpenLibrary = async (req, res, next) => {
  const url = 'https://openlibrary.org/subjects/young_adult_fiction.json?limit=10';
  try {
    // For frequent calls, Open Library asks for a User-Agent with your app name and contact email.
    // const response = await fetch(url, { headers: { 'User-Agent': 'YourAppName (you@example.com)' } });
    const response = await fetch(url);
    if (!response.ok) {
      const bodyText = await response.text();
      console.error(`[Open Library API] Error response: ${response.status} ${response.statusText}\n${bodyText.slice(0, 500)}`);
      throw new Error(`Open Library API - ${response.status} ${response.statusText}`);
    }
    const data = await response.json();
    if (!Array.isArray(data.works)) {
      throw new Error('Open Library API response missing "works".');
    }
    const books = data.works.map((work) => ({
      title: work.title,
      url: `https://openlibrary.org${work.key}`,
      authors: (work.authors || []).map((author) => author.name).join(', '),
      firstPublishYear: work.first_publish_year,
      editionCount: work.edition_count,
      coverUrl: work.cover_id ? `https://covers.openlibrary.org/b/id/${work.cover_id}-S.jpg` : null,
    }));
    res.render('api/openlibrary', {
      title: 'Open Library API',
      books,
    });
  } catch (error) {
    console.error('[Open Library API] Exception:', error);
    next(error);
  }
};

/**
 * GET /api/itunes
 * iTunes Search API example.
 */
exports.getItunes = async (req, res, next) => {
  const getResults = async (url) => {
    const response = await fetch(url);
    if (!response.ok) {
      const bodyText = await response.text();
      throw new Error(`iTunes Search API - ${response.status} ${response.statusText} from ${url}\n${bodyText.slice(0, 500)}`);
    }
    const data = await response.json();
    if (!Array.isArray(data.results)) {
      throw new Error(`iTunes Search API - no results list in the response from ${url}\n${JSON.stringify(data).slice(0, 500)}`);
    }
    return data.results;
  };
  // If one section fails, log the error and show that section empty.
  const getSectionResults = (url) =>
    getResults(url).catch((error) => {
      console.error('[iTunes Search API] Section failed:', error.message);
      return [];
    });
  // Artwork URLs end in a size such as 100x100bb.jpg. Changing it returns a larger image.
  const resizeArtwork = (url, size) => (url ? url.replace('100x100bb', size) : '');
  const getYear = (date) => (date ? date.slice(0, 4) : '');
  const formatDuration = (ms) => {
    if (!ms) return '';
    const totalSeconds = Math.round(ms / 1000);
    return `${Math.floor(totalSeconds / 60)}:${String(totalSeconds % 60).padStart(2, '0')}`;
  };
  try {
    const artistParams = new URLSearchParams({ term: 'Taylor Swift', entity: 'musicArtist', limit: '1' });
    const artistResults = await getResults(`https://itunes.apple.com/search?${artistParams}`);
    const artist = artistResults[0];
    if (!artist) {
      throw new Error('iTunes Search API - artist not found.');
    }
    // Lookup results for music videos have no previews, so videos come from a search.
    const videoParams = new URLSearchParams({ term: artist.artistName, entity: 'musicVideo', attribute: 'artistTerm', limit: '25' });
    const [albumResults, songResults, videoResults] = await Promise.all([
      getSectionResults(`https://itunes.apple.com/lookup?id=${artist.artistId}&entity=album&limit=6`),
      getSectionResults(`https://itunes.apple.com/lookup?id=${artist.artistId}&entity=song&limit=25`),
      getSectionResults(`https://itunes.apple.com/search?${videoParams}`),
    ]);
    const albums = albumResults
      .filter((item) => item.wrapperType === 'collection')
      .map((album) => ({
        name: album.collectionName,
        url: album.collectionViewUrl,
        artworkUrl: resizeArtwork(album.artworkUrl100, '300x300bb'),
        releaseYear: getYear(album.releaseDate),
        trackCount: album.trackCount,
        genre: album.primaryGenreName,
      }));
    // Song and video results also include items by other artists that feature this artist.
    const songs = songResults
      .filter((item) => item.wrapperType === 'track' && item.artistId === artist.artistId)
      .slice(0, 10)
      .map((song) => ({
        name: song.trackName,
        url: song.trackViewUrl,
        album: song.collectionName,
        artworkUrl: song.artworkUrl60,
        releaseYear: getYear(song.releaseDate),
        duration: formatDuration(song.trackTimeMillis),
        previewUrl: song.previewUrl,
      }));
    const videos = videoResults
      .filter((item) => item.kind === 'music-video' && item.artistId === artist.artistId && item.previewUrl)
      .slice(0, 4)
      .map((video) => ({
        name: video.trackName,
        url: video.trackViewUrl,
        posterUrl: resizeArtwork(video.artworkUrl100, '640x360bb'),
        releaseYear: getYear(video.releaseDate),
        previewUrl: video.previewUrl,
      }));
    res.render('api/itunes', {
      title: 'iTunes Search API',
      artist: {
        name: artist.artistName,
        url: artist.artistLinkUrl,
        genre: artist.primaryGenreName,
      },
      albums,
      songs,
      videos,
    });
  } catch (error) {
    console.error('[iTunes Search API] Exception:', error);
    next(error);
  }
};

/**
 * GET /api/steam
 * Steam API example.
 */
exports.getSteam = async (req, res, next) => {
  const steamId = req.user.steam;
  const params = { l: 'english', steamid: steamId, key: process.env.STEAM_KEY };

  // makes a url with search query
  const makeURL = (baseURL, params) => {
    const url = new URL(baseURL);
    const urlParams = new URLSearchParams(params);
    url.search = urlParams.toString();
    return url.toString();
  };
  // get the list of the recently played games, pick the most recent one and get its achievements
  const getPlayerAchievements = async () => {
    const recentGamesURL = makeURL('http://api.steampowered.com/IPlayerService/GetRecentlyPlayedGames/v0001/', params);
    try {
      const response = await fetch(recentGamesURL);
      if (!response.ok) {
        throw new Error(`HTTP error! status: ${response.status}`);
      }
      const responseData = await response.json();
      // handle if player owns no games
      if (Object.keys(responseData.response).length === 0) {
        return null;
      }
      // handle if there are no recently played games
      if (responseData.response.total_count === 0) {
        return null;
      }
      params.appid = responseData.response.games[0].appid;
      const achievementsURL = makeURL('http://api.steampowered.com/ISteamUserStats/GetPlayerAchievements/v0001/', params);
      const achievementsResponse = await fetch(achievementsURL);
      if (!achievementsResponse.ok) {
        // handle private profile or invalid key
        if (achievementsResponse.status === 403) {
          return null;
        }
        console.error('Steam API Status:', response.status);
        console.error('Steam API URL:', achievementsURL);
        throw new Error(`HTTP error! status: ${achievementsResponse.status}`);
      }
      const achievementsData = await achievementsResponse.json();
      // handle if there are no achievements for most recent game
      if (!achievementsData.playerstats.achievements) {
        return null;
      }
      return achievementsData.playerstats;
    } catch (err) {
      console.error('Steam API Error:', err);
      throw new Error('There was an error while getting achievements');
    }
  };
  const getPlayerSummaries = async () => {
    params.steamids = steamId;
    const url = makeURL('http://api.steampowered.com/ISteamUser/GetPlayerSummaries/v0002/', params);
    try {
      const response = await fetch(url);
      if (!response.ok) {
        console.error('Steam API Status:', response.status);
        console.error('Steam API URL:', url);
        throw new Error('There was an error while getting player summary');
      }
      const data = await response.json();
      return data;
    } catch (err) {
      console.error('Steam API Error:', err);
      throw new Error('There was an error while getting player summary');
    }
  };
  const getOwnedGames = async () => {
    params.include_appinfo = 1;
    params.include_played_free_games = 1;
    const url = makeURL('http://api.steampowered.com/IPlayerService/GetOwnedGames/v0001/', params);
    try {
      const response = await fetch(url);
      if (!response.ok) {
        console.error('Steam API Status:', response.status);
        console.error('Steam API URL:', url);
        throw new Error('There was an error while getting owned games');
      }
      const data = await response.json();
      return data;
    } catch (err) {
      console.error('Steam API Error:', err);
      throw new Error('There was an error while getting owned games');
    }
  };
  try {
    const playerstats = await getPlayerAchievements();
    const playerSummaries = await getPlayerSummaries();
    const ownedGames = await getOwnedGames();
    res.render('api/steam', {
      title: 'Steam Web API',
      ownedGames: ownedGames.response,
      playerAchievements: playerstats,
      playerSummary: playerSummaries.response.players[0],
    });
  } catch (err) {
    next(err);
  }
};

const stripeItem = { name: 'Caramel Macchiato', amount: 395, currency: 'usd' };

// Calls the Stripe REST API. Request bodies are form-encoded.
async function stripeRequest(method, path, params) {
  const response = await fetch(`https://api.stripe.com/v1/${path}`, {
    method,
    headers: { Authorization: `Bearer ${process.env.STRIPE_SKEY}` },
    body: params && new URLSearchParams(params),
  });
  const data = await response.json();
  if (!response.ok) {
    throw new Error(data.error?.message || `Stripe API error ${response.status}`);
  }
  return data;
}

/**
 * GET /api/stripe
 * Stripe Checkout example without SDK.
 * Stripe redirects back here with session_id after payment, or with canceled after a cancel.
 */
exports.getStripe = async (req, res) => {
  const { session_id: sessionId, canceled } = req.query;
  let session;
  if (canceled) {
    req.flash('info', { msg: 'Payment was canceled.' });
  } else if (sessionId) {
    // Only show the session to the browser that started it. The response has the buyer's details.
    if (sessionId !== req.session.stripeSessionId) {
      req.flash('errors', { msg: 'This Checkout Session does not belong to you.' });
      return res.redirect('/api/stripe');
    }
    try {
      session = await stripeRequest('GET', `checkout/sessions/${sessionId}`);
    } catch (err) {
      console.error(err);
      req.flash('errors', { msg: err.message });
    }
  }
  res.render('api/stripe', {
    title: 'Stripe API',
    stripeItem,
    session,
  });
};

/**
 * POST /api/stripe
 * Creates a Checkout Session and redirects to the Stripe-hosted payment page.
 */
exports.postStripe = async (req, res) => {
  try {
    const session = await stripeRequest('POST', 'checkout/sessions', {
      mode: 'payment',
      'line_items[0][price_data][currency]': stripeItem.currency,
      'line_items[0][price_data][unit_amount]': stripeItem.amount,
      'line_items[0][price_data][product_data][name]': stripeItem.name,
      'line_items[0][quantity]': 1,
      success_url: `${process.env.BASE_URL}/api/stripe?session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: `${process.env.BASE_URL}/api/stripe?canceled=true`,
    });
    req.session.stripeSessionId = session.id;
    res.redirect(303, session.url);
  } catch (err) {
    console.error(err);
    req.flash('errors', { msg: err.message });
    res.redirect('/api/stripe');
  }
};

// Twilio Sandbox numbers https://www.twilio.com/docs/iam/test-credentials
const sandboxNumbers = ['+15005550001', '+15005550002', '+15005550003', '+15005550004', '+15005550006', '+15005550007', '+15005550008', '+15005550009'];

/**
 * GET /api/twilio
 * Twilio API example.
 */
exports.getTwilio = (req, res) => {
  const fromNumber = process.env.TWILIO_FROM_NUMBER;
  const isSandbox = sandboxNumbers.includes(fromNumber);

  res.render('api/twilio', {
    title: 'Twilio API',
    fromNumber,
    isSandbox,
    sandboxInfoUrl: 'https://www.twilio.com/docs/iam/test-credentials#test-sms-numbers', // Twilio sandbox info link
  });
};

/**
 * POST /api/twilio
 * Send a text message (sandbox or live mode).
 */
exports.postTwilio = async (req, res) => {
  const validationErrors = [];
  if (!req.body.number || validator.isEmpty(req.body.number)) {
    validationErrors.push({ msg: 'Phone number is required.' });
  }
  if (!req.body.message || validator.isEmpty(req.body.message)) {
    validationErrors.push({ msg: 'Message cannot be blank.' });
  }

  if (validationErrors.length) {
    req.flash('errors', validationErrors);
    return res.redirect('/api/twilio');
  }

  const message = {
    To: req.body.number,
    From: process.env.TWILIO_FROM_NUMBER,
    Body: req.body.message,
  };
  // Spaces are sent as %20, not +, to match the recorded test fixtures.
  const formBody = Object.entries(message)
    .map(([key, value]) => `${key}=${encodeURIComponent(value)}`)
    .join('&');
  const auth = Buffer.from(`${process.env.TWILIO_SID}:${process.env.TWILIO_TOKEN}`).toString('base64');

  try {
    const response = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(process.env.TWILIO_SID)}/Messages.json`, {
      method: 'POST',
      headers: {
        Authorization: `Basic ${auth}`,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: formBody,
    });
    const data = await response.json();
    if (!response.ok) {
      const apiError = new Error(data.message || `Twilio API error ${response.status}`);
      apiError.code = data.code;
      throw apiError;
    }
    req.flash('success', {
      msg: `Text sent successfully to ${data.to}`,
    });
    return res.redirect('/api/twilio');
  } catch (error) {
    // Log the raw error to the console for developers
    console.error('Twilio API Error:', error);

    // Map known error codes to user-friendly messages
    const errorMessages = {
      21212: 'The "From" phone number is invalid.',
      21606: 'The "From" phone number is not owned by your account or is not SMS-capable.',
      21611: 'The "From" phone number has an SMS message queue that is full.',
      21211: 'The "To" phone number is invalid.',
      21612: 'We cannot route a message to this number.',
      21408: 'The "To" phone number is international, and we cannot send international messages at this time.',
      21614: 'The "To" phone number is incapable of receiving SMS messages.',
      21610: 'The "To" phone number has been unsubscribed and we can not send messages to it from your account.',
    };

    // Determine the user-friendly error message or send a generic error if not found in our list
    const friendlyMessage = error.code && errorMessages[error.code] ? errorMessages[error.code] : 'An error occurred while sending the message. Please try again later.';

    // Flash the user-friendly message
    req.flash('errors', { msg: friendlyMessage });
    return res.redirect('/api/twilio');
  }
};

/**
 * Get /api/twitch
 */
exports.getTwitch = async (req, res, next) => {
  const token = req.user.tokens.find((token) => token.kind === 'twitch');
  const twitchID = req.user.twitch;
  const twitchClientID = process.env.TWITCH_CLIENT_ID;

  const getUser = async (userID) => {
    const response = await fetch(`https://api.twitch.tv/helix/users?id=${userID}`, {
      headers: {
        Authorization: `Bearer ${token.accessToken}`,
        'Client-ID': twitchClientID,
      },
    });
    if (!response.ok) {
      throw new Error(`There was an error while getting user data: ${response.status}`);
    }
    const data = await response.json();
    return data;
  };
  const getFollowers = async (userID) => {
    const response = await fetch(`https://api.twitch.tv/helix/channels/followers?broadcaster_id=${userID}`, {
      headers: {
        Authorization: `Bearer ${token.accessToken}`,
        'Client-ID': twitchClientID,
      },
    });
    if (!response.ok) {
      throw new Error(`There was an error while getting followers: ${response.status}`);
    }
    const data = await response.json();
    return data;
  };
  const getStreams = async (gameID) => {
    const response = await fetch(`https://api.twitch.tv/helix/streams?game_id=${gameID}`, {
      headers: {
        Authorization: `Bearer ${token.accessToken}`,
        'Client-ID': twitchClientID,
      },
    });
    if (!response.ok) {
      throw new Error(`There was an error while getting streams: ${response.status}`);
    }
    const data = await response.json();
    return data;
  };

  const getUserByLogin = async (loginID) => {
    const response = await fetch(`https://api.twitch.tv/helix/users?login=${loginID}`, {
      headers: {
        Authorization: `Bearer ${token.accessToken}`,
        'Client-ID': twitchClientID,
      },
    });
    if (!response.ok) {
      throw new Error(`There was an error while getting user info by login: ${response.status}`);
    }
    const data = await response.json();
    return data;
  };

  try {
    const yourTwitchUser = await getUser(twitchID);
    const twitchFollowers = await getFollowers(twitchID);
    const streams = await getStreams('497057'); // lookup streams for Destiny 2, which is game_id 497057
    const topStream = streams.data[0];
    const topStreamerInfo = await getUserByLogin(topStream.user_login);
    res.render('api/twitch', {
      title: 'Twitch API',
      yourTwitchUserData: yourTwitchUser.data[0] || {},
      otherTwitchUserData: {},
      otherTwitchStreamStatus: streams.data[0] || {},
      otherTwitchStreamerInfo: topStreamerInfo.data[0] || {},
      twitchFollowers: twitchFollowers || {},
    });
  } catch (err) {
    next(err);
  }
};

/**
 * GET /api/chart
 * Chart example.
 */
exports.getChart = async (req, res, next) => {
  const url = `https://www.alphavantage.co/query?function=TIME_SERIES_DAILY&symbol=MSFT&outputsize=compact&apikey=${process.env.ALPHA_VANTAGE_KEY}`;
  try {
    const response = await fetch(url);
    if (!response.ok) {
      throw new Error(`HTTP error! status: ${response.status}`);
    }
    const responseData = await response.json();
    const stockdata = responseData['Time Series (Daily)'];
    let dates = [];
    let closing = []; // stock closing value
    let keys;
    let dataType;
    if (stockdata === undefined) {
      dataType = 'Unable to get live data from Alpha Vantage. Using previously downloaded data:';
      console.log(responseData);
      dates = [
        '2023-03-02',
        '2023-03-03',
        '2023-03-06',
        '2023-03-07',
        '2023-03-08',
        '2023-03-09',
        '2023-03-10',
        '2023-03-13',
        '2023-03-14',
        '2023-03-15',
        '2023-03-16',
        '2023-03-17',
        '2023-03-20',
        '2023-03-21',
        '2023-03-22',
        '2023-03-23',
        '2023-03-24',
        '2023-03-27',
        '2023-03-28',
        '2023-03-29',
        '2023-03-30',
        '2023-03-31',
        '2023-04-03',
        '2023-04-04',
        '2023-04-05',
        '2023-04-06',
        '2023-04-10',
        '2023-04-11',
        '2023-04-12',
        '2023-04-13',
        '2023-04-14',
        '2023-04-17',
        '2023-04-18',
        '2023-04-19',
        '2023-04-20',
        '2023-04-21',
        '2023-04-24',
        '2023-04-25',
        '2023-04-26',
        '2023-04-27',
        '2023-04-28',
        '2023-05-01',
        '2023-05-02',
        '2023-05-03',
        '2023-05-04',
        '2023-05-05',
        '2023-05-08',
        '2023-05-09',
        '2023-05-10',
        '2023-05-11',
        '2023-05-12',
        '2023-05-15',
        '2023-05-16',
        '2023-05-17',
        '2023-05-18',
        '2023-05-19',
        '2023-05-22',
        '2023-05-23',
        '2023-05-24',
        '2023-05-25',
        '2023-05-26',
        '2023-05-30',
        '2023-05-31',
        '2023-06-01',
        '2023-06-02',
        '2023-06-05',
        '2023-06-06',
        '2023-06-07',
        '2023-06-08',
        '2023-06-09',
        '2023-06-12',
        '2023-06-13',
        '2023-06-14',
        '2023-06-15',
        '2023-06-16',
        '2023-06-20',
        '2023-06-21',
        '2023-06-22',
        '2023-06-23',
        '2023-06-26',
        '2023-06-27',
        '2023-06-28',
        '2023-06-29',
        '2023-06-30',
        '2023-07-03',
        '2023-07-05',
        '2023-07-06',
        '2023-07-07',
        '2023-07-10',
        '2023-07-11',
        '2023-07-12',
        '2023-07-13',
        '2023-07-14',
        '2023-07-17',
        '2023-07-18',
        '2023-07-19',
        '2023-07-20',
        '2023-07-21',
        '2023-07-24',
        '2023-07-25',
      ];
      closing = [
        '251.1100',
        '255.2900',
        '256.8700',
        '254.1500',
        '253.7000',
        '252.3200',
        '248.5900',
        '253.9200',
        '260.7900',
        '265.4400',
        '276.2000',
        '279.4300',
        '272.2300',
        '273.7800',
        '272.2900',
        '277.6600',
        '280.5700',
        '276.3800',
        '275.2300',
        '280.5100',
        '284.0500',
        '288.3000',
        '287.2300',
        '287.1800',
        '284.3400',
        '291.6000',
        '289.3900',
        '282.8300',
        '283.4900',
        '289.8400',
        '286.1400',
        '288.8000',
        '288.3700',
        '288.4500',
        '286.1100',
        '285.7600',
        '281.7700',
        '275.4200',
        '295.3700',
        '304.8300',
        '307.2600',
        '305.5600',
        '305.4100',
        '304.4000',
        '305.4100',
        '310.6500',
        '308.6500',
        '307.0000',
        '312.3100',
        '310.1100',
        '308.9700',
        '309.4600',
        '311.7400',
        '314.0000',
        '318.5200',
        '318.3400',
        '321.1800',
        '315.2600',
        '313.8500',
        '325.9200',
        '332.8900',
        '331.2100',
        '328.3900',
        '332.5800',
        '335.4000',
        '335.9400',
        '333.6800',
        '323.3800',
        '325.2600',
        '326.7900',
        '331.8500',
        '334.2900',
        '337.3400',
        '348.1000',
        '342.3300',
        '338.0500',
        '333.5600',
        '339.7100',
        '335.0200',
        '328.6000',
        '334.5700',
        '335.8500',
        '335.0500',
        '340.5400',
        '337.9900',
        '338.1500',
        '341.2700',
        '337.2200',
        '331.8300',
        '332.4700',
        '337.2000',
        '342.6600',
        '345.2400',
        '345.7300',
        '359.4900',
        '355.0800',
        '346.8700',
        '343.7700',
        '345.1100',
        '350.9800',
      ];
    } else {
      dataType = 'Using data from Alpha Vantage';
      keys = Object.getOwnPropertyNames(stockdata);
      for (let i = 0; i < 100; i++) {
        dates.push(keys[i]);
        closing.push(stockdata[keys[i]]['4. close']);
      }
      // reverse so dates appear from left to right
      dates.reverse();
      closing.reverse();
    }
    dates = JSON.stringify(dates);
    closing = JSON.stringify(closing);
    res.render('api/chart', {
      dataType,
      title: 'Chart',
      dates,
      closing,
    });
  } catch (err) {
    next(err);
  }
};

// Doing this outside of the route handler to avoid blocking the page load behind oauth.
// For this example we are tring to have a pay botton that when pressed it would initiate a payment
async function getPayPalAccessToken() {
  const auth = Buffer.from(`${process.env.PAYPAL_ID}:${process.env.PAYPAL_SECRET}`).toString('base64');
  const response = await fetch('https://api.sandbox.paypal.com/v1/oauth2/token', {
    method: 'POST',
    headers: {
      Authorization: `Basic ${auth}`,
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: 'grant_type=client_credentials',
  });
  if (!response.ok) {
    throw new Error('Failed to get PayPal access token');
  }
  const data = await response.json();
  return data.access_token;
}

// Constant for purchase information
const purchaseInfo = {
  description: 'Hackathon Starter',
  amount: {
    currency_code: 'USD',
    value: '1.99',
  },
};

/**
 * GET /api/paypal
 * PayPal API example without SDK.
 */
exports.getPayPal = async (req, res, next) => {
  try {
    const accessToken = await getPayPalAccessToken();
    const paymentDetails = {
      intent: 'CAPTURE',
      purchase_units: [purchaseInfo],
      application_context: {
        brand_name: 'Hackathon Starter',
        landing_page: 'BILLING',
        user_action: 'PAY_NOW',
        return_url: `${process.env.BASE_URL}/api/paypal/success`,
        cancel_url: `${process.env.BASE_URL}/api/paypal/cancel`,
      },
    };

    const response = await fetch('https://api.sandbox.paypal.com/v2/checkout/orders', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(paymentDetails),
    });
    if (!response.ok) {
      throw new Error('Failed to create PayPal order');
    }
    const data = await response.json();
    const approvalUrl = data.links.find((link) => link.rel === 'approve').href;
    req.session.orderId = data.id;

    res.render('api/paypal', {
      approvalUrl,
      purchaseInfo,
      title: 'Paypal API',
    });
  } catch (err) {
    console.error(err);
    next(err);
  }
};

/**
 * GET /api/paypal/success
 * PayPal API example without SDK.
 */
exports.getPayPalSuccess = async (req, res) => {
  try {
    const { orderId } = req.session;
    const accessToken = await getPayPalAccessToken();
    const response = await fetch(`https://api.sandbox.paypal.com/v2/checkout/orders/${orderId}/capture`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
    });
    if (!response.ok) {
      throw new Error('Failed to capture PayPal payment');
    }

    await response.json(); // Ensure the response is consumed

    res.render('api/paypal', {
      result: true,
      success: true,
      purchaseInfo,
    });
  } catch (err) {
    console.error(err);
    res.render('api/paypal', {
      title: 'Paypal API - Success',
      result: true,
      success: false,
      purchaseInfo,
    });
  }
};

/**
 * GET /api/paypal/cancel
 * PayPal API example without SDK.
 */
exports.getPayPalCancel = (req, res) => {
  req.session.orderId = null;
  res.render('api/paypal', {
    title: 'Paypal API - Cancel',
    result: true,
    canceled: true,
    purchaseInfo,
  });
};

/**
 * GET /api/lob
 * Lob API example.
 */
exports.getLob = async (req, res, next) => {
  // Lob uses the API key as the Basic auth username with an empty password.
  const auth = Buffer.from(`${process.env.LOB_KEY}:`).toString('base64');
  const lobRequest = async (path, body) => {
    const response = await fetch(`https://api.lob.com/v1${path}`, {
      method: body ? 'POST' : 'GET',
      headers: {
        Authorization: `Basic ${auth}`,
        ...(body && { 'Content-Type': 'application/json' }),
      },
      body: body && JSON.stringify(body),
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      throw new Error(data.error?.message || `Lob API error ${response.status}`);
    }
    return data;
  };

  let recipientName;
  if (req.user) {
    recipientName = req.user.profile.name;
  } else {
    recipientName = 'John Doe';
  }
  const addressTo = {
    name: recipientName || 'Developer',
    address_line1: '123 Main Street',
    address_city: 'New York',
    address_state: 'NY',
    address_zip: '94107',
  };
  const addressFrom = {
    name: 'Hackathon Starter',
    address_line1: '305 Harrison St',
    address_city: 'Seattle',
    address_state: 'WA',
    address_zip: '98109',
    address_country: 'US',
  };

  const zipData = {
    zip_code: addressTo.address_zip,
  };

  const letterData = {
    use_type: 'operational',
    to: addressTo,
    from: addressFrom,
    // file: minified version of https://github.com/lob/lob-node/blob/master/examples/html/letter.html with slight changes as an example
    file: `<html><head><meta charset="UTF-8"><style>body{width:8.5in;height:11in;margin:0;padding:0}.page{page-break-after:always;position:relative;width:8.5in;height:11in}.page-content{position:absolute;width:8.125in;height:10.625in;left:1in;top:1in}.text{position:relative;left:20px;top:3in;width:6in;font-size:14px}</style></head>
          <body><div class="page"><div class="page-content"><div class="text">
          Hello ${addressTo.name}, <p> We would like to welcome you to the community! Thanks for being a part of the team! <p><p> Cheer,<br>${addressFrom.name}
          </div></div></div></body></html>`,
    color: false,
  };

  try {
    const zipDetails = await lobRequest('/us_zip_lookups', zipData);
    const uspsLetter = await lobRequest('/letters', letterData);
    await new Promise((resolve) => setTimeout(resolve, 3100)); // wait for the PDF letter to be generated

    // Sometimes Lob's letter URL is invalid, takes longer and we need to retry
    let attempts = 0;
    while (attempts < 3) {
      const res = await fetch(uspsLetter.url, { method: 'GET' });
      if (res.ok) break; // URL is reachable
      console.log(`Lob letter URL not valid, requesting again ... (${attempts + 1}/3)`);
      attempts += 1;
      await new Promise((resolve) => setTimeout(resolve, 5000)); //wait for 5 seconds before retry
      const fresh = await lobRequest(`/letters/${encodeURIComponent(uspsLetter.id)}`);
      Object.assign(uspsLetter, fresh);
    }

    res.render('api/lob', {
      title: 'Lob API',
      zipDetails,
      uspsLetter,
    });
  } catch (error) {
    next(error);
  }
};

/**
 * GET /api/upload
 * File Upload API example.
 */

exports.getFileUpload = (req, res) => {
  res.render('api/upload', {
    title: 'File Upload',
  });
};

exports.postFileUpload = (req, res) => {
  if (!req.file && req.multerError) {
    if (req.multerError.code === 'LIMIT_FILE_SIZE') {
      req.flash('errors', {
        msg: 'File size is too large. Maximum file size allowed is 1MB',
      });
      // Save the session to ensure flash is persisted before redirect to
      // avoid race conditions with async session stores
      return req.session.save(() => res.redirect('/api/upload'));
    }
    req.flash('errors', { msg: req.multerError.message });
    // Save the session to ensure flash is persisted before redirect
    return req.session.save(() => res.redirect('/api/upload'));
  }

  req.flash('success', { msg: 'File was uploaded successfully.' });
  // Save the session to ensure flash is persisted before redirect
  return req.session.save(() => res.redirect('/api/upload'));
};

exports.uploadMiddleware = (req, res, next) => {
  // configure Multer with a 1 MB limit
  const upload = multer({
    dest: path.join(__dirname, '../uploads'),
    limits: { fileSize: 1024 * 1024 * 1 },
  });
  upload.single('myFile')(req, res, (err) => {
    if (err) {
      req.multerError = err;
    }
    next();
  });
};

exports.getHereMaps = (req, res) => {
  res.render('api/here-maps', {
    apikey: process.env.HERE_API_KEY,
    title: 'Here Maps API',
  });
};

exports.getGoogleMaps = (req, res) => {
  res.render('api/google-maps', {
    title: 'Google Maps API',
    google_map_api_key: process.env.GOOGLE_MAP_API_KEY,
  });
};

exports.getGoogleDrive = async (req, res) => {
  const token = req.user.tokens.find((token) => token.kind === 'google');
  const errorMsgPermission = 'Missing Google Drive access permission. Please unlink and relink your Google account with sufficient permissions under your account settings.';
  const errorMsgGeneric = 'There was an error while fetching Google Drive data.';
  try {
    const response = await fetch('https://www.googleapis.com/drive/v3/files?fields=files(iconLink,webViewLink,name)', {
      headers: { Authorization: `Bearer ${token.accessToken}` },
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error?.message || `HTTP ${response.status}`);
    res.render('api/google-drive', {
      title: 'Google Drive API',
      files: data.files,
    });
  } catch (err) {
    console.error('Google Drive API Error:', err);
    const msg = err.message === 'Insufficient Permission' ? errorMsgPermission : errorMsgGeneric;
    req.flash('errors', { msg });
    res.redirect('/api');
  }
};

exports.getGoogleSheets = async (req, res) => {
  const token = req.user.tokens.find((token) => token.kind === 'google');

  const url = 'https://docs.google.com/spreadsheets/d/1BxiMVs0XRA5nFMdKvBdBZjgmUUqptlbs74OgvE2upms/edit#gid=0';
  const re = /spreadsheets\/d\/([a-zA-Z0-9-_]+)/;
  const id = url.match(re)[1];
  const range = encodeURIComponent('Class Data!A1:F');

  const errorMsgPermission = 'Missing Google sheets access permission. Please unlink and relink your Google account with sufficient permissions under your account settings.';
  const errorMsgGeneric = 'There was an error while fetching Google Sheets data.';
  try {
    const response = await fetch(`https://sheets.googleapis.com/v4/spreadsheets/${id}/values/${range}`, {
      headers: { Authorization: `Bearer ${token.accessToken}` },
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error?.message || `HTTP ${response.status}`);
    res.render('api/google-sheets', {
      title: 'Google Sheets API',
      values: data.values,
    });
  } catch (err) {
    console.error('Google Sheets API Error:', err);
    const msg = err.message === 'Insufficient Permission' ? errorMsgPermission : errorMsgGeneric;
    req.flash('errors', { msg });
    res.redirect('/api');
  }
};

/**
 * GET /api/microsoft/onedrive
 * Microsoft Graph API example - list the files at the root of the user's OneDrive.
 */
exports.getMicrosoftOneDrive = async (req, res) => {
  const token = req.user.tokens.find((token) => token.kind === 'microsoft');
  const errorMsgPermission = 'Missing Microsoft OneDrive access permission. Please unlink and relink your Microsoft account with sufficient permissions under your account settings.';
  const errorMsgGeneric = 'There was an error while fetching Microsoft OneDrive data.';
  try {
    const response = await fetch('https://graph.microsoft.com/v1.0/me/drive/root/children?$select=name,webUrl,folder,file,size,lastModifiedDateTime&$top=50', {
      headers: { Authorization: `Bearer ${token.accessToken}` },
    });
    const data = await response.json();
    if (!response.ok) {
      const err = new Error(data.error?.message || `HTTP ${response.status}`);
      err.status = response.status;
      throw err;
    }
    res.render('api/microsoft-onedrive', {
      title: 'Microsoft OneDrive API',
      files: data.value || [],
    });
  } catch (err) {
    console.error('Microsoft OneDrive API Error:', err);
    const msg = err.status === 401 || err.status === 403 ? errorMsgPermission : errorMsgGeneric;
    req.flash('errors', { msg });
    res.redirect('/api');
  }
};

/**
 * GET /api/tvmaze
 * TVmaze API example - Breaking Bad details and popular shows airing today in the US.
 */
exports.getTvmaze = async (req, res, next) => {
  const getJson = async (url) => {
    const response = await fetch(url);
    if (!response.ok) {
      const bodyText = await response.text();
      throw new Error(`TVmaze API - ${response.status} ${response.statusText} from ${url}\n${bodyText.slice(0, 500)}`);
    }
    return response.json();
  };
  // If the schedule fails, log the error and show that section empty.
  const getSchedule = (url) =>
    getJson(url).catch((error) => {
      console.error('[TVmaze API] Schedule failed:', error.message);
      return [];
    });
  // Summaries are HTML. Remove the tags and let Pug escape the text.
  const stripTags = (html) => (html ? html.replace(/<[^>]*>/g, '') : '');
  const getChannelName = (item) => (item.network || item.webChannel || {}).name || '';
  try {
    const breakingBadId = 169;
    const [show, schedule] = await Promise.all([getJson(`https://api.tvmaze.com/shows/${breakingBadId}?embed[]=cast&embed[]=seasons`), getSchedule('https://api.tvmaze.com/schedule?country=US')]);
    const cast = (show._embedded?.cast || []).slice(0, 6).map((member) => ({
      name: member.person.name,
      url: member.person.url,
      character: member.character.name,
      imageUrl: member.person.image?.medium,
    }));
    const seasons = (show._embedded?.seasons || []).map((season) => ({
      number: season.number,
      url: season.url,
      episodeCount: season.episodeOrder,
      premiereDate: season.premiereDate,
      endDate: season.endDate,
    }));
    // Each schedule item is one episode with its show. A higher show weight means a more popular show.
    const airingToday = schedule
      .filter((episode) => episode.show?.image)
      .sort((a, b) => (b.show.weight || 0) - (a.show.weight || 0))
      .filter((episode, index, list) => list.findIndex((item) => item.show.id === episode.show.id) === index)
      .slice(0, 12)
      .map((episode) => ({
        showName: episode.show.name,
        showUrl: episode.show.url,
        imageUrl: episode.show.image.medium,
        channel: getChannelName(episode.show),
        airtime: episode.airtime,
        episodeCode: episode.number ? `S${episode.season}E${episode.number}` : 'Special',
        episodeName: episode.name,
      }));
    res.render('api/tvmaze', {
      title: 'TVmaze API',
      show: {
        name: show.name,
        url: show.url,
        imageUrl: show.image?.medium,
        summary: stripTags(show.summary),
        genres: show.genres.join(', '),
        channel: getChannelName(show),
        status: show.status,
        premiered: show.premiered,
        runtime: show.runtime || show.averageRuntime,
        rating: show.rating?.average,
        officialSite: show.officialSite,
      },
      cast,
      seasons,
      airingToday,
    });
  } catch (error) {
    console.error('[TVmaze API] Exception:', error);
    next(error);
  }
};

/**
 * GET /api/pubchem
 * PubChem API example - Chemical information for Aspirin.
 */
exports.getPubChem = async (req, res, next) => {
  try {
    // Aspirin CID (Compound ID) in PubChem
    const aspirinCID = 2244;

    // Fetch comprehensive data about Aspirin from PubChem
    const [compoundData, propertiesData, synonymsData, safetyData, manufacturingData, imageData] = await Promise.all([
      // Basic compound information
      fetch(`https://pubchem.ncbi.nlm.nih.gov/rest/pug/compound/cid/${aspirinCID}/JSON`)
        .then((res) => res.json())
        .catch((err) => {
          console.error('Basic compound information API error:', err);
          return { error: 'Failed to Basic compound information' };
        }),

      // Chemical and physical properties
      fetch(`https://pubchem.ncbi.nlm.nih.gov/rest/pug/compound/cid/${aspirinCID}/property/MolecularFormula,MolecularWeight,ExactMass,TPSA,Complexity,Charge,HBondDonorCount,HBondAcceptorCount,RotatableBondCount,HeavyAtomCount,XLogP/JSON`)
        .then((res) => res.json())
        .catch((err) => {
          console.error('Chemical and physical properties API error:', err);
          return { error: 'Failed to fetch Chemical and Physical properties' };
        }),

      // Synonyms and alternative names
      fetch(`https://pubchem.ncbi.nlm.nih.gov/rest/pug/compound/cid/${aspirinCID}/synonyms/JSON`)
        .then((res) => res.json())
        .catch((err) => {
          console.error('Synonyms and Alternative Names API error:', err);
          return { error: 'Failed to fetch Synonyms and Alternative names' };
        }),

      // Safety and hazard information
      fetch(`https://pubchem.ncbi.nlm.nih.gov/rest/pug_view/data/compound/${aspirinCID}/JSON?heading=Safety%20and%20Hazards`)
        .then((res) => res.json())
        .catch((err) => {
          console.error('Safety and hazard information API error:', err);
          return { error: 'Failed to fetch Safety and Hazard information' };
        }),

      // Manufacturing and use information
      fetch(`https://pubchem.ncbi.nlm.nih.gov/rest/pug_view/data/compound/${aspirinCID}/JSON?heading=Use%20and%20Manufacturing`)
        .then((res) => res.json())
        .catch((err) => {
          console.error('Manufacturing and use information API error:', err);
          return { error: 'Failed to fetch Manufacturing and use information' };
        }),

      // 2D Structure image URL
      `https://pubchem.ncbi.nlm.nih.gov/rest/pug/compound/cid/${aspirinCID}/PNG?image_size=large`,
    ]);

    // Process and structure the data
    const compound = compoundData?.PC_Compounds?.[0] || {};
    const properties = propertiesData?.PropertyTable?.Properties?.[0] || {};

    // Handle synonyms from API data
    const synonyms = synonymsData?.InformationList?.Information?.[0]?.Synonym || [];

    // Extract safety information
    const safetyInfo = {};
    if (safetyData?.Record?.Section) {
      const safetySection = safetyData.Record.Section.find((s) => s.TOCHeading === 'Safety and Hazards');
      if (safetySection?.Section) {
        safetySection.Section.forEach((section) => {
          if (section.TOCHeading && section.Information) {
            safetyInfo[section.TOCHeading] = section.Information.map((info) => info.Value?.StringWithMarkup?.[0]?.String || info.Value?.String || '').filter(Boolean);
          }
        });
      }
    }

    // Extract manufacturing information
    const manufacturingInfo =
      manufacturingData?.Record?.Section?.find((s) => /use.*manufacturing/i.test(s.TOCHeading))?.Section?.find((sub) => /methods.*manufacturing/i.test(sub.TOCHeading))?.Information?.[0]?.Value?.StringWithMarkup?.[0]?.String ||
      manufacturingData?.Record?.Section?.find((s) => /use.*manufacturing/i.test(s.TOCHeading))?.Section?.find((sub) => /methods.*manufacturing/i.test(sub.TOCHeading))?.Information?.[0]?.Value?.String ||
      null;

    res.render('api/pubchem', {
      title: 'PubChem API - Chemical Information',
      compound,
      properties,
      synonyms: synonyms.slice(0, 10), // Limit to first 10 synonyms
      safetyInfo,
      manufacturingInfo,
      imageUrl: imageData,
      aspirinCID,
    });
  } catch (error) {
    console.error('PubChem API Error:', error);
    next(error);
  }
};

/*
 * GET /api/wikipedia
 * wikipedia.org API Example.
 * - Uses wikipedia'a API to extract text, images, data and display in the api/wikipedia page
 * - Allow users to search content and dispay its data etracted from wikipedia page
 */
exports.getWikipedia = async (req, res) => {
  const validationErrors = [];
  const query = validator.trim(req.query.q || '');

  // enforce max length
  if (query.length && !validator.isLength(query, { max: 200 })) {
    validationErrors.push({ msg: 'Search term must be less than 200 characters.' });
  }

  const allowedPunctuation = " \\-_,.()'"; // allow space and punctuation
  if (query.length && !validator.isAlphanumeric(query, 'en-US', { ignore: allowedPunctuation })) {
    validationErrors.push({ msg: 'Search term contains invalid characters.' });
  }

  if (validationErrors.length) {
    req.flash('errors', validationErrors);
    return res.redirect('/api/wikipedia');
  }

  let error = null;

  //function to search wikipedia for the term or word
  const searchWikipedia = async (term) => {
    const url = `https://en.wikipedia.org/w/api.php?action=query&format=json&origin=*&list=search&srsearch=${encodeURIComponent(term)}&srlimit=10`;
    const response = await fetch(url);
    if (!response.ok) {
      console.error(`Wikipedia search failed: ${response.status} ${response.statusText}`);
      throw new Error(`Failed to search Wikipedia: ${response.status} ${response.statusText}`);
    }
    const data = await response.json();
    if (data.query && data.query.search) {
      return data.query.search.map((result) => ({
        title: result.title,
        snippet: result.snippet.replace(/<\/?[^>]+(>|$)/g, ''), //regex to remove html tags,
      }));
    }
    return [];
  };

  //function to get page sections of the title or term page
  const getPageSections = async (title) => {
    const url = `https://en.wikipedia.org/w/api.php?action=parse&format=json&origin=*&page=${encodeURIComponent(title)}&prop=sections`;
    const response = await fetch(url);
    if (!response.ok) {
      console.error(`Wikipedia sections fetch failed for "${title}": ${response.status} ${response.statusText}`);
      throw new Error(`Failed to fetch sections: ${response.status} ${response.statusText}`);
    }
    const data = await response.json();
    if (data.parse && data.parse.sections) {
      return data.parse.sections.map((s) => s.line);
    }
    return [];
  };

  //function to get title's page 1st paragraph text i.e., <1000 words
  const getPageExtract = async (title) => {
    const url = `https://en.wikipedia.org/w/api.php?action=query&format=json&origin=*&prop=extracts&explaintext=1&titles=${encodeURIComponent(title)}&exintro=1`;
    const response = await fetch(url);
    if (!response.ok) {
      console.error(`Wikipedia extract fetch failed for "${title}": ${response.status} ${response.statusText}`);
      throw new Error(`Failed to fetch extract: ${response.status} ${response.statusText}`);
    }
    const data = await response.json();
    const pageObj = data.query && data.query.pages ? Object.values(data.query.pages)[0] : null;
    if (pageObj && pageObj.extract) {
      return pageObj.extract.length > 1000 ? `${pageObj.extract.slice(0, 1000)}...` : pageObj.extract;
    }
    return '';
  };

  //function to get image based on title page of wikipedia if available
  const getPageImage = async (title) => {
    const url = `https://en.wikipedia.org/w/api.php?action=query&format=json&origin=*&prop=pageimages|pageterms&titles=${encodeURIComponent(title)}&pithumbsize=400`;
    const resp = await fetch(url);
    if (!resp.ok) {
      console.error(`Wikipedia image fetch failed for "${title}": ${resp.status} ${resp.statusText}`);
      throw new Error(`Failed to fetch image: ${resp.status} ${resp.statusText}`);
    }
    const data = await resp.json();
    const pageObj = data.query && data.query.pages ? Object.values(data.query.pages)[0] : null;
    if (pageObj) {
      if (pageObj.thumbnail && pageObj.thumbnail.source) return pageObj.thumbnail.source;
      if (pageObj.original && pageObj.original.source) return pageObj.original.source;
    }
    return null;
  };

  // Node.js content example variables
  const pageTitle = 'Node.js';
  const wikiLink = `https://en.wikipedia.org/wiki/${encodeURIComponent(pageTitle)}`;

  let searchResults = [];
  let pageSections = [];
  let pageFirstSectionText = '';
  let pageFirstImage = null;

  try {
    if (query) {
      searchResults = await searchWikipedia(query);
    }
    pageSections = await getPageSections(pageTitle);
    pageFirstSectionText = await getPageExtract(pageTitle);
    pageFirstImage = await getPageImage(pageTitle);
  } catch (err) {
    console.error('Wikipedia Error:', err);
    error = `Error fetching data for "${query}".`;
  }
  res.render('api/wikipedia', {
    title: 'Wikipedia',
    query,
    wikiLink,
    searchResults,
    pageSections,
    pageFirstSectionText,
    pageFirstImage,
    pageTitle,
    error,
  });
};

exports.getGiphy = async (req, res, next) => {
  const limit = 20;
  const apiKey = process.env.GIPHY_API_KEY;
  const search = req.query.search || 'Happy';
  const url = `https://api.giphy.com/v1/gifs/search?api_key=${apiKey}&q=${encodeURIComponent(search)}&limit=${limit}&offset=0&rating=g&lang=en`;
  try {
    const response = await fetch(url);
    if (!response.ok) {
      try {
        const body = await response.text();
        console.error('GIPHY API error', response.status, response.statusText, body);
      } catch (e) {
        console.error('GIPHY API error and failed to read body', response.status, response.statusText, e);
      }
      throw new Error(`Failed to fetch GIPHY GIFs: ${response.status} ${response.statusText}`);
    }

    const data = await response.json();
    if (data.meta && data.meta.status !== 200) {
      throw new Error(`GIPHY API error: ${data.meta.msg}`);
    }

    const gifs = data.data.map((gif) => ({
      id: gif.id,
      title: gif.title,
      url: gif.images.fixed_width.url,
    }));

    res.render('api/giphy', {
      title: 'GIPHY API',
      search,
      gifs,
    });
  } catch (error) {
    console.error('GIPHY API Error:', error);
    next(error);
  }
};
