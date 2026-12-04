const { createApp } = require('./app');
const demo = require('./demo');
const port = process.env.PORT || 3000;
const app = createApp({ demo: demo.enabled() });
const server = app.listen(port, () => {
  console.log(`Housing portal on http://localhost:${port}`);
  // Synthetic demo data (demo.js, docs/demo-data.md): after listening, so the health check is not delayed.
  if (app.locals.demo) setImmediate(() => demo.run(app, server.address().port).catch(e => console.log('[demo] stopped: ' + (e.message || e))));
});
