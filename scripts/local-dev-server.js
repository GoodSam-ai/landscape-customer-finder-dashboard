const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const port = Number(process.env.PORT || 3000);

const contentTypes = {
  '.css': 'text/css; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
};

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on('data', (chunk) => chunks.push(chunk));
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

function sendFile(res, relativePath) {
  const absolutePath = path.join(root, relativePath);

  if (!absolutePath.startsWith(root) || !fs.existsSync(absolutePath)) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Not found');
    return;
  }

  const ext = path.extname(absolutePath);
  res.writeHead(200, {
    'Content-Type': contentTypes[ext] || 'application/octet-stream',
  });
  fs.createReadStream(absolutePath).pipe(res);
}

function createVercelResponse(res) {
  return {
    statusCode: 200,
    setHeader(name, value) {
      res.setHeader(name, value);
    },
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(body) {
      if (!res.hasHeader('Content-Type')) {
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
      }
      res.writeHead(this.statusCode);
      res.end(JSON.stringify(body));
      return this;
    },
    end(body) {
      res.writeHead(this.statusCode);
      res.end(body);
      return this;
    },
  };
}

async function handleApi(req, res, pathname) {
  const route = pathname.replace(/^\/api\//, '');
  const handlerPath = path.join(root, 'api', `${route}.js`);

  if (!handlerPath.startsWith(path.join(root, 'api')) || !fs.existsSync(handlerPath)) {
    res.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ error: 'API route not found' }));
    return;
  }

  try {
    const body = await readBody(req);
    req.body = body.length ? body.toString('utf8') : undefined;
    req.url = req.url || pathname;

    await require(handlerPath)(req, createVercelResponse(res));
  } catch (error) {
    console.error(error);
    if (!res.headersSent) {
      res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' });
    }
    res.end(JSON.stringify({ error: 'Internal server error' }));
  }
}

function resolveStaticPath(pathname) {
  if (pathname === '/' || pathname === '') {
    return 'app.html';
  }

  if (pathname === '/blog' || pathname === '/blog/') {
    return 'blog/index.html';
  }

  if (pathname === '/blog/styles.css') {
    return 'blog/styles.css';
  }

  const blogMatch = pathname.match(/^\/blog\/([^/.]+)$/);
  if (blogMatch) {
    return `blog/${blogMatch[1]}.html`;
  }

  if (pathname === '/sitemap.xml' || pathname === '/sitemap-blog.xml') {
    return 'sitemap-blog.xml';
  }

  if (pathname === '/robots.txt') {
    return 'robots.txt';
  }

  const directPath = pathname.replace(/^\//, '');
  if (directPath && fs.existsSync(path.join(root, directPath))) {
    return directPath;
  }

  return 'app.html';
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || `localhost:${port}`}`);

  if (url.pathname.startsWith('/api/')) {
    await handleApi(req, res, url.pathname);
    return;
  }

  sendFile(res, resolveStaticPath(url.pathname));
});

server.listen(port, () => {
  console.log(`MyWorkBids local dev server running at http://localhost:${port}`);
});
