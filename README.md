# EHS Varsity Stats

Site: https://uoschoolehs.github.io/varsity-stats/ (stats) and `plays.html` (Play Search + video).
Data lives in Firebase. Video streams straight from Hudl's servers, so nothing is hosted here.

## Setup (one time, Windows laptop)

0. Turn on the site: on GitHub, go to repo **Settings → Pages → Build and deployment**, set Source to **Deploy from a branch** and pick **main** / **(root)**, then Save.
1. Install Node.js LTS from nodejs.org.
2. Clone or download this repo, e.g. to `C:\Users\<you>\varsity-stats`.
3. Get your Hudl cookie: in Zen, open hudl.com (logged in), press F12, go to Network, reload the page, click any `www.hudl.com` request, go to Request Headers, then right-click **Cookie** and copy the value.
4. Paste it into a new file: `scraper\hudl-cookie.txt` (one line). It's git-ignored, so never commit it.
5. Test it: open PowerShell in `scraper\` and run `powershell -ExecutionPolicy Bypass -File update.ps1`. Then check that `scraper\update.log` ends with `Done: ...`.
6. To make it run in the background every time you log in, run this once in PowerShell (fix the path if yours differs):
   ```
   schtasks /Create /TN "EHS Stats Update" /SC ONLOGON /DELAY 0002:00 /RL LIMITED /TR "powershell -NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File C:\Users\<you>\varsity-stats\scraper\update.ps1"
   ```
   To remove it: `schtasks /Delete /TN "EHS Stats Update" /F`

## Every ~12 days

The Hudl cookie expires. When `update.log` shows `302/401/HTML ... cookie`, repeat steps 3 and 4.

## Optional: "Open in Hudl" button

Install Violentmonkey in Zen, then open
https://raw.githubusercontent.com/uoschoolehs/varsity-stats/main/userscript/hudl-playfinder.user.js and click Install.

## Updating the site

Edit `index.html` or `plays.html`, then commit and push. GitHub Pages redeploys in about a minute.

## Notes

- Play Search needs the scraper to have run at least once with the current version (it uploads `plays/` and `videos/`).
- Playlists are saved per browser (localStorage). Use **Copy link** to move one to another device.
- Downloads are `.ts` files. They play in VLC and the Windows Movies & TV app.
