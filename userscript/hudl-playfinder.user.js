// ==UserScript==
// @name         Hudl Play Finder helper
// @namespace    ehs-stats
// @version      1.1
// @description  Turns a clip list from playfinder.html into a Hudl playlist (same call Hudl's own stat links make).
// @match        https://www.hudl.com/*
// @grant        none
// @run-at       document-start
// ==/UserScript==
(async () => {
  // Grab the clip list at document-start, before Hudl's app can redirect or rewrite the URL.
  const m = location.hash.match(/^#hudlpf=(.+)$/);
  if (!m) return;
  history.replaceState(null, '', location.pathname + location.search); // don't re-run on reload
  if (document.readyState === 'loading') await new Promise(r => document.addEventListener('DOMContentLoaded', r, { once: true }));
  const gql = (path, body) => fetch(path, {
    method: 'POST', credentials: 'include',
    headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest' },
    body: JSON.stringify(body),
  }).then(r => r.json());
  try {
    const p = JSON.parse(decodeURIComponent(m[1])); // {title, teamId, clips:[[eventId,startMs,endMs,title,desc]]}
    const me = await gql('/api/graphql/query', { query: '{ me { id } }' });
    const userId = me?.data?.me?.id;
    if (!userId) throw new Error('Not logged in to Hudl.');
    const res = await gql('/api/v3/clips/graphql/query', {
      query: 'mutation Web_Reports_CreateUnsavedPlaylist_r1($input: CreatePlaylistInput!) { createUnsavedPlaylist(input: $input) { unsavedPlaylist { id playerUrl } } }',
      variables: { input: {
        title: p.title.slice(0, 200),
        owner: { userId, teamId: String(p.teamId) },
        clips: p.clips.map(([eventId, startTimeMs, endTimeMs, title, description]) => ({
          videoId: btoa('Video' + eventId), startTimeMs, endTimeMs, title, description,
        })),
      } },
    });
    const url = res?.data?.createUnsavedPlaylist?.unsavedPlaylist?.playerUrl;
    if (!url) throw new Error(JSON.stringify(res?.errors || res).slice(0, 300));
    location.replace(url);
  } catch (e) {
    alert('Play Finder: could not build the playlist.\n' + e.message);
  }
})();
