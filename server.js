import http from 'node:http';
import { DatabaseSync } from 'node:sqlite';
import { readFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { timingSafeEqual, randomBytes, scryptSync, createHash } from 'node:crypto';
import { menu, categories, deliveryFee } from './menu.js';

const root = path.dirname(fileURLToPath(import.meta.url));
const publicDir = path.join(root, 'public');
const dataDir = process.env.DATA_DIR || path.join(root, 'data');
await mkdir(dataDir, { recursive: true });
const db = new DatabaseSync(path.join(dataDir, 'terra.sqlite'));
db.exec('PRAGMA journal_mode=WAL; CREATE TABLE IF NOT EXISTS requests (id INTEGER PRIMARY KEY AUTOINCREMENT, kind TEXT NOT NULL, payload TEXT NOT NULL, status TEXT NOT NULL DEFAULT \'new\', created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)');
db.exec('CREATE TABLE IF NOT EXISTS users (id INTEGER PRIMARY KEY AUTOINCREMENT, email TEXT NOT NULL UNIQUE, name TEXT NOT NULL, phone TEXT NOT NULL DEFAULT \'\', password_salt TEXT NOT NULL, password_hash TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP); CREATE TABLE IF NOT EXISTS sessions (token_hash TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, expires_at INTEGER NOT NULL)');
const insert = db.prepare('INSERT INTO requests (kind,payload) VALUES (?,?)');
const sessionDays = 30;
const sessionCookie = 'terra_session';
const hashToken = token => createHash('sha256').update(token).digest('hex');
function cookieValue(req,name) {
  const part=(req.headers.cookie||'').split(';').map(v=>v.trim()).find(v=>v.startsWith(name+'='));
  if (!part) return '';
  try { return decodeURIComponent(part.slice(name.length+1)); } catch { return ''; }
}
function userFor(req) {
  const token=cookieValue(req,sessionCookie);
  if (!/^[a-f0-9]{64}$/.test(token)) return null;
  const row=db.prepare('SELECT u.id,u.email,u.name,u.phone,s.expires_at FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token_hash=?').get(hashToken(token));
  if (!row) return null;
  if (row.expires_at<=Date.now()) { db.prepare('DELETE FROM sessions WHERE token_hash=?').run(hashToken(token)); return null; }
  return {id:row.id,email:row.email,name:row.name,phone:row.phone};
}
function setSession(res,userId) {
  const token=randomBytes(32).toString('hex'), expires=Date.now()+sessionDays*24*60*60*1000;
  db.prepare('INSERT INTO sessions(token_hash,user_id,expires_at) VALUES(?,?,?)').run(hashToken(token),userId,expires);
  const secure=process.env.NODE_ENV==='production'?' Secure;':'';
  res.setHeader('Set-Cookie',sessionCookie+'='+encodeURIComponent(token)+'; Path=/; HttpOnly; SameSite=Lax; Max-Age='+(sessionDays*24*60*60)+';'+secure);
}
function clearSession(res) { res.setHeader('Set-Cookie',sessionCookie+'=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0'); }
const zone = process.env.RESTAURANT_TZ || 'Asia/Bishkek';
const localParts = () => {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: zone, year:'numeric', month:'2-digit', day:'2-digit', hour:'2-digit', minute:'2-digit', hourCycle:'h23' }).formatToParts(new Date());
  return Object.fromEntries(parts.map(p => [p.type,p.value]));
};
const localNow = () => { const p = localParts(); return p.year+'-'+p.month+'-'+p.day+'T'+p.hour+':'+p.minute; };
const clean = (v, max=200) => typeof v === 'string' ? v.trim().slice(0,max) : '';
const phoneOk = v => /^[+\d\s()\-]{7,25}$/.test(v) && v.replace(/\D/g,'').length >= 7;
const fail = (message, status=400) => { throw Object.assign(new Error(message), { status }); };
function contact(b) {
  const name = clean(b.name,80), phone = clean(b.phone,25);
  if (name.length < 2 || !phoneOk(phone)) fail('Enter your name and a valid phone number.');
  return { name, phone };
}
function save(kind, payload) {
  const result = insert.run(kind, JSON.stringify(payload));
  return { id: Number(result.lastInsertRowid), ...payload };
}
function authorized(req) {
  const secret = process.env.ADMIN_TOKEN;
  const supplied = (req.headers.authorization || '').replace(/^Bearer /,'');
  if (!secret || Buffer.byteLength(supplied) !== Buffer.byteLength(secret)) return false;
  return timingSafeEqual(Buffer.from(supplied), Buffer.from(secret));
}
async function body(req) {
  let size=0, chunks=[];
  for await (const chunk of req) { size += chunk.length; if (size > 20000) fail('Request is too large.',413); chunks.push(chunk); }
  try { const b=JSON.parse(Buffer.concat(chunks).toString()); if (!b || typeof b !== 'object' || Array.isArray(b)) fail('Invalid request.'); return b; }
  catch { fail('Invalid request.'); }
}
const limits = new Map();
function rate(req) {
  const key=req.socket.remoteAddress, now=Date.now(), entry=limits.get(key);
  if (!entry || now-entry.start > 60000) { limits.set(key,{start:now,count:1}); return; }
  if (++entry.count > 30) fail('Too many requests. Please try again in a minute.',429);
}
function json(res, status, value) {
  res.writeHead(status, {'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});
  res.end(JSON.stringify(value));
}
async function api(req,res,url) {
  if (req.method === 'GET' && url.pathname === '/api/menu') return json(res,200,{menu,categories,deliveryFee,timezone:zone,now:localNow()});
  if (url.pathname === '/api/auth/me' && req.method === 'GET') return json(res,200,{user:userFor(req)});
  if (url.pathname === '/api/auth/register' && req.method === 'POST') {
    rate(req); const b=await body(req), email=clean(b.email,254).toLowerCase(), name=clean(b.name,80), phone=clean(b.phone,25), password=typeof b.password==='string'?b.password:'';
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) fail('Enter a valid email address.');
    if (name.length<2) fail('Name must be at least 2 characters long.');
    if (phone && !phoneOk(phone)) fail('Enter a valid phone number.');
    if (password.length<10 || password.length>128) fail('Password must be 10 to 128 characters long.');
    if (db.prepare('SELECT id FROM users WHERE email=?').get(email)) fail('An account with this email already exists.',409);
    const salt=randomBytes(16).toString('hex'), passwordHash=scryptSync(password,salt,64).toString('hex');
    const result=db.prepare('INSERT INTO users(email,name,phone,password_salt,password_hash) VALUES(?,?,?,?,?)').run(email,name,phone,salt,passwordHash);
    const user={id:Number(result.lastInsertRowid),email,name,phone}; setSession(res,user.id); return json(res,201,{user});
  }
  if (url.pathname === '/api/auth/login' && req.method === 'POST') {
    rate(req); const b=await body(req), email=clean(b.email,254).toLowerCase(), password=typeof b.password==='string'?b.password:'';
    const row=db.prepare('SELECT id,email,name,phone,password_salt,password_hash FROM users WHERE email=?').get(email);
    const actual=row?scryptSync(password,row.password_salt,64):Buffer.alloc(64), expected=row?Buffer.from(row.password_hash,'hex'):Buffer.alloc(64);
    if (!row || password.length>128 || !timingSafeEqual(actual,expected)) fail('Incorrect email or password.',401);
    const user={id:row.id,email:row.email,name:row.name,phone:row.phone}; setSession(res,user.id); return json(res,200,{user});
  }
  if (url.pathname === '/api/auth/logout' && req.method === 'POST') {
    const token=cookieValue(req,sessionCookie); if (/^[a-f0-9]{64}$/.test(token)) db.prepare('DELETE FROM sessions WHERE token_hash=?').run(hashToken(token));
    clearSession(res); return json(res,200,{ok:true});
  }
  if (url.pathname.startsWith('/api/admin/')) {
    if (!authorized(req)) fail('Access denied.',401);
    if (req.method === 'GET' && url.pathname === '/api/admin/requests') {
      const rows=db.prepare('SELECT * FROM requests ORDER BY id DESC LIMIT 500').all();
      return json(res,200,rows.map(r=>({...r,payload:JSON.parse(r.payload)})));
    }
    if (req.method === 'PATCH' && /^\/api\/admin\/requests\/\d+$/.test(url.pathname)) {
      const b=await body(req);
      if (!['new','confirmed','completed','cancelled'].includes(b.status)) fail('Invalid status.');
      const result=db.prepare('UPDATE requests SET status=? WHERE id=?').run(b.status,Number(url.pathname.split('/').pop()));
      if (!result.changes) fail('Request not found.',404);
      return json(res,200,{ok:true});
    }
    fail('Not found.',404);
  }
  if (req.method !== 'POST') fail('Not found.',404);
  rate(req);
  const b=await body(req);
  if (url.pathname === '/api/orders') {
    const person=contact(b);
    if (!['delivery','pickup'].includes(b.method)) fail('Choose a fulfilment method.');
    const address=clean(b.address,250);
    if (b.method === 'delivery' && address.length < 8) fail('Enter the full delivery address.');
    if (!Array.isArray(b.items) || !b.items.length || b.items.length > 30) fail('Your cart is empty or invalid.');
    const quantities=new Map();
    for (const item of b.items) {
      if (!item || !menu.some(m=>m.id===item.id) || !Number.isInteger(item.quantity) || item.quantity < 1 || item.quantity > 20) fail('Invalid order items.');
      quantities.set(item.id,(quantities.get(item.id)||0)+item.quantity);
    }
    const items=[...quantities].map(([id,quantity])=>{
      if (quantity>20) fail('Too many of the same item.');
      const dish=menu.find(m=>m.id===id); return {id,name:dish.name,price:dish.price,quantity};
    });
    const subtotal=Math.round(items.reduce((s,i)=>s+i.price*i.quantity,0)*100)/100, fee=b.method==='delivery'?deliveryFee:0;
    return json(res,201,save('order',{...person,method:b.method,address:b.method==='delivery'?address:'',items,subtotal,fee,total:Math.round((subtotal+fee)*100)/100,currency:'USD',comment:clean(b.comment,500)}));
  }
  if (url.pathname === '/api/reservations') {
    const person=contact(b), date=clean(b.date,10), time=clean(b.time,5), guests=Number(b.guests);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^\d{2}:\d{2}$/.test(time)) fail('Choose a date and time.');
    const dt=new Date(date+'T12:00:00Z');
    if (Number.isNaN(dt.getTime()) || dt.toISOString().slice(0,10)!==date) fail('Invalid date.');
    const minutes=Number(time.slice(0,2))*60+Number(time.slice(3));
    if (minutes<600 || minutes>1290 || Number(time.slice(3))>=60 || minutes%30!==0) fail('Choose a time between 10:00 am and 9:30 pm in 30-minute intervals.');
    const now=localNow();
    const last=new Date(now.slice(0,10)+'T12:00:00Z'); last.setUTCDate(last.getUTCDate()+60);
    if (date+'T'+time <= now || date>last.toISOString().slice(0,10)) fail('Choose a future date within the next 60 days.');
    if (!Number.isInteger(guests) || guests<1 || guests>12) fail('Guest count must be between 1 and 12.');
    const existing=db.prepare("SELECT payload FROM requests WHERE kind='reservation' AND status IN ('new','confirmed')").all();
    const occupied=existing.map(r=>JSON.parse(r.payload)).filter(r=>r.date===date && r.time===time).reduce((s,r)=>s+r.guests,0);
    if (occupied+guests>24) fail('There is not enough availability at that time. Please choose another time.',409);
    return json(res,201,save('reservation',{...person,date,time,guests,comment:clean(b.comment,500)}));
  }
  if (url.pathname === '/api/inquiries') {
    const person=contact(b), message=clean(b.message,2000);
    if (message.length<5) fail('Message must be at least 5 characters long.');
    return json(res,201,save('inquiry',{...person,message}));
  }
  fail('Not found.',404);
}
const mime={'.html':'text/html; charset=utf-8','.css':'text/css; charset=utf-8','.js':'text/javascript; charset=utf-8','.jpg':'image/jpeg','.svg':'image/svg+xml','.ttf':'font/ttf','.ico':'image/x-icon'};
const server=http.createServer(async(req,res)=>{
  try {
    const url=new URL(req.url,'http://localhost');
    if (url.pathname.startsWith('/api/')) return await api(req,res,url);
    if (!['GET','HEAD'].includes(req.method)) fail('Method not supported.',405);
    const pathname=decodeURIComponent(url.pathname==='/'?'/index.html':url.pathname);
    const file=path.resolve(publicDir,'.'+pathname);
    if (!file.startsWith(publicDir+path.sep)) fail('Access denied.',403);
    let content; try { content=await readFile(file); } catch { fail('Page not found.',404); }
    res.writeHead(200,{'Content-Type':mime[path.extname(file)]||'application/octet-stream','X-Content-Type-Options':'nosniff','Cache-Control':pathname.endsWith('.html')?'no-cache':'public, max-age=3600'});
    res.end(req.method==='HEAD'?undefined:content);
  } catch(e) { if (!e.status) console.error(e); json(res,e.status||500,{error:e.status?e.message:'Something went wrong. Please try again later.'}); }
});
server.listen(Number(process.env.PORT||3000), process.env.HOST||'127.0.0.1',()=>console.log('Terra: http://localhost:'+server.address().port));
