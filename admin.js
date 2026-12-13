import html from './admin.html';
const issuer = 'https://baralfam.cloudflareaccess.com';
const audience = '5501555c22dc890ef4b5109178cf8d9d83ee60c860d05c78b97c8ab01abc533a';
const origin = 'https://pebble.urnab.com';
const decode = s => Uint8Array.from(atob(s.replace(/-/g,'+').replace(/_/g,'/')), c=>c.charCodeAt(0));
const parse = s => JSON.parse(new TextDecoder().decode(decode(s)));

async function authorized(request) {
  try {
    const token = request.headers.get('Cf-Access-Jwt-Assertion') ||
      request.headers.get('Cookie')?.match(/(?:^|;\s*)CF_Authorization=([^;]+)/)?.[1];
    if (!token || token.split('.').length !== 3) return false;
    const [header, body, signature] = token.split('.');
    const h = parse(header), claims = parse(body), now = Date.now()/1000;
    if (h.alg !== 'RS256' || claims.iss !== issuer || !claims.email ||
        ![claims.aud].flat().includes(audience) || !(claims.exp > now) || claims.nbf > now) return false;
    const certs = await fetch(issuer+'/cdn-cgi/access/certs',{redirect:'error'});
    const jwk = (await certs.json()).keys.find(k=>k.kid===h.kid);
    const key = await crypto.subtle.importKey('jwk',jwk,{name:'RSASSA-PKCS1-v1_5',hash:'SHA-256'},false,['verify']);
    return await crypto.subtle.verify('RSASSA-PKCS1-v1_5',key,decode(signature),new TextEncoder().encode(header+'.'+body));
  } catch { return false; }
}

const rank = new Map(['Unknown','Waiting','Confirmed','Shipped','Delivered'].map((s,i)=>[s,i]));
function valid(row) {
  return row && typeof row.author==='string' && row.author.length>0 && typeof row.device==='string' &&
    typeof row.body==='string' && Number.isFinite(Date.parse(row.created)) && rank.has(row.status) &&
    /^https:\/\/www\.reddit\.com\/r\/pebble\/comments\/1sjk3c7\/shipping_mega_thread\/[a-z0-9]+\/$/.test(row.permalink) &&
    Object.entries(row).every(([k,v])=>/^[a-zA-Z]+$/.test(k) && (v===null || typeof v==='number' ||
      (typeof v==='string' && v.length<=12000 && (k==='body'||!/[<>"']/.test(v)))));
}
export function merge(old, incoming) {
  const rows = old.slice(), links=new Map(), authors=new Map();
  function index(row,i) {
    links.set(row.permalink,i);
    const name=row.author.toLowerCase();
    if(!authors.has(name))authors.set(name,new Set());
    authors.get(name).add(i);
  }
  rows.forEach(index);
  let update=0;
  for(const row of incoming){
    const same=[...(authors.get(row.author.toLowerCase())||[])];
    let i=links.get(row.permalink) ?? same.find(j=>rows[j].device===row.device);
    if(i===undefined && same.length===1 && (row.device==='Unknown'||rows[same[0]].device==='Unknown'))i=same[0];
    if(i===undefined){index(row,rows.length);rows.push(row);continue}
    const prev=rows[i];
    if(prev.author.toLowerCase()!==row.author.toLowerCase())continue;
    if(rank.get(row.status)<rank.get(prev.status))continue;
    if(rank.get(row.status)===rank.get(prev.status) && (row.created<prev.created ||
       (row.permalink===prev.permalink && row.body===prev.body)))continue;
    links.delete(prev.permalink);
    rows[i]=row; index(row,i);update++;
  }
  return {rows,add:rows.length-old.length,update,total:rows.length};
}

const headers={'Cache-Control':'private, no-store','X-Frame-Options':'DENY','X-Content-Type-Options':'nosniff'};
export async function admin(request,env,ctx) {
  if(new URL(request.url).origin!==origin)return new Response('Invalid admin host',{status:403,headers});
  const access = ctx?.access;
  const allowed = access ? access.aud === audience : await authorized(request);
  if(!allowed) return new Response(access ?
    'Access session is for another application (A1). Sign in again at /admin.' :
    'No verified Access session (A2). Sign in again at /admin.',{status:403,headers});
  if(request.method==='GET')return new Response(html,{headers:{...headers,'Content-Type':'text/html; charset=utf-8',
    'Content-Security-Policy':"default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'"}});
  if(request.method!=='POST'||request.headers.get('Origin')!==origin||request.headers.get('Content-Type')!=='application/json')
    return new Response('Forbidden',{status:403,headers});
  const bad=()=>new Response('Invalid import',{status:400,headers});
  if(Number(request.headers.get('Content-Length'))>8000000)return bad();
  const input=await request.json().catch(()=>null);
  if(!input || !['preview','publish'].includes(input.action)||!Array.isArray(input.entries)||
     !input.entries.length||input.entries.length>5000||!input.entries.every(valid))return bad();
  const kv=env.REPORTS_CACHE, key='reports:v1';
  const current=await kv.get(key,'json');
  if(!current?.payload?.entries?.length)return new Response('Cache unavailable',{status:503,headers});
  const {rows,...stats}=merge(current.payload.entries,input.entries);
  if(input.action==='publish'){
    if(current.cachedAt!==input.version)return new Response('Preview expired',{status:409,headers});
    if(stats.add||stats.update){
      const now=new Date().toISOString();
      const payload={...current.payload,entries:rows,generatedAt:now,partial:true,backup:true,importType:'manual-merge'};
      await kv.put('reports:before-import',JSON.stringify(current),{expirationTtl:86400});
      await kv.put(key,JSON.stringify({payload,cachedAt:now}));
    }
  }
  return Response.json({...stats,version:current.cachedAt},{headers});
}
