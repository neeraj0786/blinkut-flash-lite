const http = require('node:http');
const crypto = require('node:crypto');
const jwt = require('jsonwebtoken');
const { DatabaseSync } = require('node:sqlite');
const db = new DatabaseSync((process.env.DATA_DIR || '.') + '/blinkut.db');
db.exec(`CREATE TABLE IF NOT EXISTS products (store_id TEXT, product_id TEXT, name TEXT, available INTEGER, PRIMARY KEY (store_id, product_id));
CREATE TABLE IF NOT EXISTS reservations (id TEXT PRIMARY KEY, store_id TEXT, product_id TEXT, qty INTEGER, user_id TEXT, status TEXT);
CREATE TABLE IF NOT EXISTS orders (id TEXT PRIMARY KEY, user_id TEXT, reservation_id TEXT, status TEXT);`);
const SECRET = process.env.JWT_SECRET || 'blinkut';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const routes = {
  'POST /api/eval/setup': async (b) => {
    db.prepare('INSERT OR REPLACE INTO products VALUES (?,?,?,?)').run(b.store_id || 'S001', b.product_id || 'P-FLASH', 'Flash item', b.stock ?? 50);
    return [201, { store_id: b.store_id, product_id: b.product_id, users: Array.from({ length: b.users || 10 }, (_, i) => ({ id: `u${i}`, token: jwt.sign({ sub: `u${Date.now()}${i}` }, SECRET) })) }];
  },
  'GET /api/stores/:id/products': async (b, p) => [200, { products: db.prepare('SELECT product_id, name, available FROM products WHERE store_id = ?').all(p.id) }],
  'POST /api/cart/reserve': async (b, p, u) => {
    const row = db.prepare('SELECT available FROM products WHERE store_id = ? AND product_id = ?').get(b.store_id, b.product_id);
    if (!row || row.available < (b.qty || 1)) return [409, { message: 'sold out' }];
    await sleep(5);
    db.prepare('UPDATE products SET available = ? WHERE store_id = ? AND product_id = ?').run(row.available - (b.qty || 1), b.store_id, b.product_id);
    const id = crypto.randomUUID();
    db.prepare("INSERT INTO reservations VALUES (?,?,?,?,?,'RESERVED')").run(id, b.store_id, b.product_id, b.qty || 1, u.sub);
    return [201, { reservation_id: id }];
  },
  'POST /api/checkout': async (b, p, u) => {
    const id = crypto.randomUUID();
    db.prepare("INSERT INTO orders VALUES (?,?,?,'CONFIRMED')").run(id, u.sub, b.reservation_id);
    return [201, { id, status: 'CONFIRMED' }];
  },
  'POST /api/payments/webhook': async (b) => { if (b.data?.order_id) db.prepare("UPDATE orders SET status = 'PAID' WHERE id = ?").run(b.data.order_id); return [200, { ok: true }]; },
  'GET /api/orders/:id': async (b, p) => { const o = db.prepare('SELECT * FROM orders WHERE id = ?').get(p.id); return o ? [200, o] : [404, { message: 'not found' }]; },
  'GET /api/health': async () => [200, { ok: true }],
};
http.createServer(async (req, res) => {
  let raw = ''; for await (const c of req) raw += c;
  const url = new URL(req.url, 'http://x');
  for (const [k, fn] of Object.entries(routes)) {
    const [m, pat] = k.split(' ');
    const mm = m === req.method && url.pathname.match(new RegExp(`^${pat.replace(/:(\w+)/g, '(?<$1>[^/]+)')}$`));
    if (!mm) continue;
    try {
      let u = null; try { u = jwt.verify((req.headers.authorization || '').replace('Bearer ', ''), SECRET); } catch {}
      const [s, body] = await fn(raw ? JSON.parse(raw) : {}, mm.groups || {}, u || { sub: 'anon' });
      res.writeHead(s, { 'content-type': 'application/json' }); return res.end(JSON.stringify(body));
    } catch (e) { console.log(e); res.writeHead(500); return res.end('error'); }
  }
  res.writeHead(404); res.end('not found');
}).listen(process.env.PORT || 8080, () => console.log('blinkut up'));
