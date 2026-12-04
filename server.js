// NerdiQ platform: Sahyadri Heights at '/', other societies at /s/<slug>/, the owner console at /nerdiq (docs/saas-platform.md).
const { createPlatform } = require('./platform');
const demo = require('./demo');
const port = process.env.PORT || 3000;
const platform = createPlatform({ demo: demo.enabled() });
const main = platform.locals.main; // Sahyadri Heights (customer #1); NerdiQ tenant societies never get demo data
const server = platform.listen(port, () => {
  console.log(`NerdiQ housing portal on http://localhost:${port}`);
  // Synthetic demo data (demo.js, docs/demo-data.md): after listening, so the health check is not delayed.
  // demo.js replays routes over loopback at '/', which the platform hands to the Sahyadri Heights app.
  if (main.locals.demo) setImmediate(() => demo.run(main, server.address().port).catch(e => console.log('[demo] stopped: ' + (e.message || e))));
});
