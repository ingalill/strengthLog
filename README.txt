TrainLog - offline training log (PWA)

HOSTING (needed once; a PWA must be served over https):
  Easiest: drag this whole folder onto https://app.netlify.com/drop
  Or: put the files in a GitHub repo and enable GitHub Pages.
Then open the link on your phone and choose "Add to Home Screen" / "Install app".

Your data is stored on the phone (IndexedDB) and works offline.
Move to a new phone: Data tab -> Export backup (.json), then Data -> Import on the new phone.
If you edit the files later, bump CACHE in sw.js (trainlog-v1 -> v2) so phones update.
