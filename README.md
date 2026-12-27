# Baby Tracker

A one-handed diaper, feed and nap log for your phone. It works offline, and entries stay on the phone.

- `index.html`, `style.css`: the screen
- `app.js`: what the buttons do
- `core.js`: totals, time-since and export calculations
- `store.js`: saving (the place to add two-phone sync later)
- `sw.js`: offline copy. **Change `VERSION` in it with every update**, or phones keep the old app.

Run it on a computer: `python3 -m http.server`, then open http://localhost:8000.
Run the tests: `npm test`.
