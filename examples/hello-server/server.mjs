// A minimal local service for trying a "process" launcher.
import http from 'node:http';

const host = process.env.HOST ?? '127.0.0.1';
const port = Number(process.env.PORT ?? 4810);
const page = `<!doctype html><meta charset="utf-8"><title>Hello Server</title>
<body style="font: 18px system-ui; margin: 4rem auto; max-width: 34rem">
<h1>Hello from a Dock launcher</h1>
<p>This page is served by <code>examples/hello-server/server.mjs</code> on port ${port}.</p>
<p>The launcher stays in the Dock while this service runs. Click its icon again to come back here, or quit it to stop the service.</p>`;

http.createServer((_request, response) => {
  response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
  response.end(page);
}).listen(port, host, () => console.log(`Hello Server listening on http://${host}:${port}/`));
