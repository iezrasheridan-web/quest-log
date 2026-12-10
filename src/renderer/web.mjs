// Entry point of the web app (phone or browser): set up the browser bridge first, then start the page.
import './platform-web.mjs';
await import('./app.mjs');
