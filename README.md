# Baby Tracker

A one-handed diaper, feed and nap log for your phone. It works offline, and entries stay on the phone unless you turn on two-phone sync.

- `index.html`, `style.css`: the screen
- `app.js`: what the buttons do
- `core.js`: totals, time-since and export calculations
- `schedule.js`: the older child's nap plan. Starting wake windows and nap lengths are at the top; Settings overrides them.
- `store.js`: saving on the phone
- `sync.js`, `crypto.js`: two-phone sync through Firebase, encrypted with the private code
- `firestore.rules`: who may read and write online. Paste into Firebase after changing it.
- `vendor/firebase.js`: Firebase 13.5.1, bundled with esbuild from `firebase/app`, `auth` and `firestore`
- `sw.js`: offline copy. **Change `VERSION` in it with every update**, or phones keep the old app.

Run it on a computer: `python3 -m http.server`, then open http://localhost:8000.
Run the tests: `npm test`.
