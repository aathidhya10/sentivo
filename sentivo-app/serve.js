'use strict';

const fs = require('fs');
const path = require('path');
const http = require('http');
const os = require('os');

const PORT = Number(process.env.PORT || process.env.APP_PORT) || 4173;
const ROOT = __dirname;

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.webmanifest': 'application/manifest+json; charset=utf-8'
};

const server = http.createServer((req, res) => {
  const urlPath = decodeURIComponent((req.url || '/').split('?')[0]);
  if (urlPath === '/health') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end('{"ok":true}');
    return;
  }
  if (urlPath === '/favicon.ico') {
    res.writeHead(204);
    res.end();
    return;
  }

  let filePath = path.join(ROOT, urlPath === '/' ? 'index.html' : urlPath);
  // Prevent directory traversal outside sentivo-app
  if (!filePath.startsWith(ROOT)) {
    res.writeHead(403);
    res.end('Forbidden');
    return;
  }

  if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
    filePath = path.join(ROOT, 'index.html');
  }

  const ext = path.extname(filePath).toLowerCase();
  const contentType = urlPath === '/manifest.json'
    ? 'application/manifest+json; charset=utf-8'
    : (MIME[ext] || 'application/octet-stream');
  res.writeHead(200, {
    'Content-Type': contentType,
    'Cache-Control': ext === '.html' || urlPath === '/sw.js' || urlPath === '/manifest.json' ? 'no-cache' : 'public, max-age=3600'
  });
  fs.createReadStream(filePath).pipe(res);
});

server.listen(PORT, '0.0.0.0', () => {
  console.log('====================================================');
  console.log('  SENTIVO Standalone Multilingual App running');
  console.log(`  Local URL : http://localhost:${PORT}`);
  const nets = os.networkInterfaces();
  for (const name of Object.keys(nets)) {
    for (const iface of nets[name] || []) {
      if (iface.family === 'IPv4' && !iface.internal) {
        console.log(`  Phone URL : http://${iface.address}:${PORT}  (${name})`);
      }
    }
  }
  console.log('  Backend   : https://sentivo-dashboard-production.up.railway.app');
  console.log('====================================================');
});
