# Quokka meadow trial

Run `npm run quokkas` and open http://127.0.0.1:4320.

The same scene is embedded under **Design trial · A little quokka time** in the existing dashboard. The disclosure keeps the experiment optional while reviewing evidence. The sandboxed frame isolates styles and scripts from the dashboard.

Original ASCII quokka portraits and layered canvas grass washes use a pale cream palette. The scene starts wandering automatically with no visible buttons. Click the meadow to gather the quokkas. Animation also stops when hidden or outside the viewport.

The canvas lifecycle (resize, visibility, animation scheduling and reduced motion) is adapted from [stackedlol/ascii-sharks](https://github.com/stackedlol/ascii-sharks). Its MIT notice is retained in ASCII-SHARKS-LICENSE. No shark artwork or external runtime dependencies are used.

The dashboard server serves Peanut at `/` and the evidence dashboard at `/dashboard`. Existing authentication is preserved.
