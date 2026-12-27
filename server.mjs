import {createServer} from 'node:http'
import {DatabaseSync} from 'node:sqlite'
import {randomBytes,scrypt,timingSafeEqual,createHmac} from 'node:crypto'
import {promisify} from 'node:util'
import {readFileSync} from 'node:fs'
import nodemailer from 'nodemailer'
const env=process.env, port=env.PORT||3000, origin=env.PUBLIC_URL||'http://localhost:'+port
const production=env.NODE_ENV==='production'
if(production){
 if(!origin.startsWith('https://')||new URL(origin).origin!==origin)throw Error('Set PUBLIC_URL to the HTTPS origin without a trailing slash')
 if(!env.DB_PATH||env.DB_PATH===':memory:'||!env.ADMIN_EMAIL?.trim()||!env.ADMIN_PASSWORD)throw Error('Configure persistent DB_PATH and admin credentials')
 if(env.RAZORPAY_KEY_ID||env.RAZORPAY_KEY_SECRET)throw Error('Sandbox keys are for local testing only.')
}
const db=new DatabaseSync(env.DB_PATH||'shop.sqlite')
const run=(q,...v)=>db.prepare(q).run(...v), one=(q,...v)=>db.prepare(q).get(...v), all=q=>db.prepare(q).all()
db.exec(`PRAGMA busy_timeout=5000;
CREATE TABLE IF NOT EXISTS users(id INTEGER PRIMARY KEY,email TEXT UNIQUE,hash TEXT,admin INTEGER);
CREATE TABLE IF NOT EXISTS sessions(token TEXT PRIMARY KEY,uid INTEGER,expiry INTEGER);
CREATE TABLE IF NOT EXISTS receipts(oid TEXT PRIMARY KEY,payment TEXT,state TEXT,attempts INTEGER DEFAULT 0,due INTEGER DEFAULT 0);
CREATE TABLE IF NOT EXISTS products(id INTEGER PRIMARY KEY,data TEXT,stock INTEGER);
CREATE TABLE IF NOT EXISTS orders(id TEXT PRIMARY KEY,uid INTEGER,nonce TEXT UNIQUE,data TEXT,status TEXT,tracking TEXT,sid TEXT);
CREATE TABLE IF NOT EXISTS reviews(uid INTEGER,pid INTEGER,rating INTEGER,body TEXT,PRIMARY KEY(uid,pid));`)
function insert(p){run('INSERT INTO products(data,stock) VALUES(?,?)',JSON.stringify(p),p.s)}
if(!one('SELECT id FROM products')) JSON.parse(readFileSync('products.json')).forEach(insert)
const catalog=()=>all('SELECT * FROM products').map(r=>({...JSON.parse(r.data),id:r.id,s:r.stock}))
const token=()=>randomBytes(24).toString('hex')
const hash=async(p,s=token())=>s+':'+(await promisify(scrypt)(p,s,64)).toString('hex')
if(env.ADMIN_EMAIL&&env.ADMIN_PASSWORD){
 if(env.ADMIN_PASSWORD.length<12)throw Error('Use at least 12 characters for admin')
 const email=env.ADMIN_EMAIL.trim().toLowerCase()
 const existing=one('SELECT * FROM users WHERE email=?',email)
 if(!existing)run('INSERT INTO users(email,hash,admin) VALUES(?,?,1)',email,await hash(env.ADMIN_PASSWORD))
 else if(!existing.admin)throw Error('Admin email belongs to a customer. Choose another login.')
 else if(existing.hash!==await hash(env.ADMIN_PASSWORD,existing.hash.split(':')[0])){
  const next=await hash(env.ADMIN_PASSWORD)
  transaction(()=>{
   run('DELETE FROM sessions WHERE uid=?',existing.id)
   run('UPDATE users SET hash=? WHERE id=?',next,existing.id)
  })
 }
}
const deliveryFee=env.FREE_DELIVERY==='1'?0:80
const html=readFileSync('nyxen.html','utf8').replace('__FEE__',String(deliveryFee)).replaceAll('__OFFER__',deliveryFee?'Free delivery above ₹2,000.':'Free delivery on all orders.')
const esc=x=>String(x).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;')
const stages=['Order received','Confirmed','Packed','Shipped','Out for delivery','Delivered']
function check(ok,msg='Check the form and try again.',status=400){if(!ok)throw Object.assign(Error(msg),{status})}
const opts=(list,selected)=>list.map(x=>`<option ${x===selected?'selected':''}>${esc(x)}</option>`).join('')
const page=(title,body,u)=>`<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title} • NYXEN</title>
<style>*{box-sizing:border-box}body{margin:auto;padding:24px;max-width:1050px;background:#080808;color:#eee;font:16px/1.55 Arial,sans-serif;overflow-wrap:anywhere}nav,section{display:flex;align-items:center;gap:20px;flex-wrap:wrap}nav{border-bottom:1px solid #333;padding-bottom:20px}a{color:inherit;text-underline-offset:5px}b.logo,h1{font:900 clamp(36px,6vw,68px)/1 Impact,sans-serif;letter-spacing:-.05em;text-transform:uppercase}b.logo{font-size:30px;margin-right:auto}article,main{border:1px solid #383838;padding:22px;background:#101010;margin:16px 0}main{max-width:440px;margin:9vh auto}form{display:grid;gap:12px}input,textarea,select,button{padding:14px;background:#191919;color:white;border:1px solid #444;font:inherit;width:100%;min-width:0}button{cursor:pointer;background:#eee;color:black;font-weight:bold;text-transform:uppercase;letter-spacing:.08em}button:hover{background:#bbb}nav button{padding:6px;font-size:12px}small{color:#bbb}img{width:85px;height:85px;object-fit:cover}section form{display:flex;flex:1;min-width:210px}section button{width:auto}h2{line-height:1.2}</style>
<nav><b class="logo">NYXEN</b>${u?`<a href="/">Shop</a><a href="/orders">My orders</a><a href="/reviews">Reviews</a>${u.admin?'<a href="/admin">Admin</a>':''}<form method="post" action="/logout"><button>Log out</button></form>`:''}</nav>${body}</html>`
const razorLabel='Razorpay (test only)'
const keyId=env.RAZORPAY_KEY_ID, secret=env.RAZORPAY_KEY_SECRET
const razorEnabled=!production&&/^rzp_test_[a-zA-Z0-9]+$/.test(keyId||'')&&Boolean(secret)
async function razor(route,body){
 check(razorEnabled,'Razorpay test keys are missing.',503)
 const response=await fetch('https://api.razorpay.com/v1/'+route,{
  method:body?'POST':'GET',signal:AbortSignal.timeout(12000),
  headers:{Authorization:'Basic '+Buffer.from(keyId+':'+secret).toString('base64'),'Content-Type':'application/json'},
  body:JSON.stringify(body)
 })
 check(response.ok,'Razorpay test service unavailable. Try again later.',502)
 return response.json()
}
function transaction(fn){
 db.exec('BEGIN IMMEDIATE')
 try{fn();db.exec('COMMIT')}catch(e){db.exec('ROLLBACK');throw e}
}
const sender=env.GMAIL_USER
const mail=env.NODE_ENV==='test'?nodemailer.createTransport({jsonTransport:true}):
 sender&&env.GMAIL_APP_PASSWORD?nodemailer.createTransport({
  service:'gmail',auth:{user:sender,pass:env.GMAIL_APP_PASSWORD.replaceAll(' ','')},
  connectionTimeout:12000,socketTimeout:30000,disableFileAccess:true,disableUrlAccess:true
 }):null
function receipt(o){
 const {items,f,email,date,discount,delivery,total}=JSON.parse(o.data)
 const subtotal=items.reduce((sum,i)=>sum+i.p*i.q,0)
 const text=[
  'NYXEN • Test order confirmation','No money was charged. This test order will not ship.',
  '', 'Order '+o.id, 'Placed '+new Date(date).toLocaleString('en-IN',{timeZone:'Asia/Kolkata'})+' IST',
  'Payment • UPI (test) • Captured', 'Payment reference '+o.payment,
  '', 'Items', ...items.map(i=>i.q+' × '+i.n+' at ₹'+i.p+' each = ₹'+i.q*i.p),
  '', 'Subtotal ₹'+subtotal, 'Discount'+(discount?' ('+f.code+')':'')+' ₹'+discount,
  'Delivery ₹'+delivery,'Total ₹'+total,
  '', 'NYXEN account', 'Customer ID '+o.uid, 'Sign-in email '+email,
  '', 'Delivery details', f.n,f.ph,...(f.em&&f.em!==email?[f.em]:[]),
  f.ad,[f.ci,f.st,f.pn].join(', '),...(f.no?['Order notes • '+f.no]:[]),
  '', 'View order after signing in',origin+'/orders?id='+o.id,
  '', 'Questions? Reply to this email.'
 ].join('\n')
 return {from:{name:'NYXEN',address:sender},to:{address:email},subject:'NYXEN • Test order confirmed • '+o.id,text}
}
let sending=false
async function sendReceipts(){
 if(!mail||sending)return
 sending=true
 try{
  const jobs=db.prepare("SELECT orders.*,payment,attempts FROM receipts JOIN orders ON orders.id=oid WHERE state='Queued' AND due<=? LIMIT 10").all(Date.now())
  for(const job of jobs){
   try{
    const result=await mail.sendMail(receipt(job))
    if(env.NODE_ENV==='test')process.send?.(JSON.parse(result.message))
    run("UPDATE receipts SET state='Sent' WHERE oid=?",job.id)
   }catch{
    run('UPDATE receipts SET state=?,attempts=attempts+1,due=? WHERE oid=?',job.attempts>=5?'Failed':'Queued',Date.now()+60000*2**job.attempts,job.id)
   }
  }
 }finally{sending=false}
}
if(mail)setInterval(()=>sendReceipts().catch(()=>console.error('Receipt queue unavailable')),30000).unref()
async function refresh(o){
 if(JSON.parse(o.data).f.py===razorLabel){
  if(!o.sid||!razorEnabled)return
  const s=await razor('orders/'+o.sid)
  if(s.id===o.sid&&s.receipt===o.id&&s.status==='paid'&&s.currency==='INR'&&s.amount_paid===JSON.parse(o.data).total*100){
   const payments=await razor('orders/'+o.sid+'/payments')
   const payment=payments.items?.find(p=>p.order_id===o.sid&&p.method==='upi'&&p.status==='captured'&&p.currency==='INR'&&p.amount===s.amount_paid)
   if(!payment?.id)return
   transaction(()=>{
    if(run("UPDATE orders SET status='Test paid' WHERE id=? AND status='Awaiting payment'",o.id).changes)
     run('INSERT INTO receipts(oid,payment,state) VALUES(?,?,?)',o.id,payment.id,mail?'Queued':'Email not configured')
   })
   void sendReceipts().catch(()=>console.error('Receipt queue unavailable'))
   return
  }
  return '/pay?id='+o.id
 }
}
const attempts=new Map()
createServer(async(req,res)=>{
 res.setHeader('Content-Type','text/html; charset=utf-8')
 res.setHeader('Cache-Control','no-store')
 res.setHeader('X-Frame-Options','DENY')
 const redirect=url=>{res.writeHead(303,{Location:url});res.end()}
 let u
 try{
 const url=new URL(req.url,origin),path=url.pathname,post=req.method==='POST'
 let raw=''
 if(post){
 check(req.headers.origin===origin,'Invalid site origin. Open '+origin,403)
 req.setEncoding('utf8')
 for await(const chunk of req){raw+=chunk;check(raw.length<30000)}
 }else check(req.method==='GET')
 const f=Object.fromEntries(new URLSearchParams(raw))
 const cookie=req.headers.cookie?.match(/(?:^|; *)nx=([a-f0-9]+)/)?.[1]||''
 u=one('SELECT id,email,admin FROM users JOIN sessions ON uid=id WHERE token=? AND expiry>?',cookie,Date.now())
 const show=(title,body)=>res.end(page(title,body,u))
 if(path==='/login'||path==='/signup'){
 const signup=path==='/signup',label=signup?'Sign up':'Log in'
 if(!post)return show(label,`<main><small>NYXEN / MEMBER ACCESS</small><h1>${label}</h1><form method="post"><label>Email<input required type="email" name="email" autocomplete="email"></label><label>Password<input required type="password" name="password" minlength="10" placeholder="10+ characters" autocomplete="${signup?'new':'current'}-password"></label><button>${label}</button></form><p>${signup?'<a href="/login">Already registered? Log in</a>':'New here? <a href="/signup">Create an account</a>'}</p></main>`)
 const email=f.email?.trim().toLowerCase()
 check(email&&/^\S+@\S+\.\S+$/.test(email)&&email.length<=254&&f.password?.length>=10&&f.password.length<=256)
 const k=req.socket.remoteAddress
 if((attempts.get(k)?.until||0)<Date.now())attempts.set(k,{count:0,until:Date.now()+60000})
 check(++attempts.get(k).count<=30,'Try again in a minute.',429)
 let user=one('SELECT * FROM users WHERE email=?',email)
 if(signup){
 check(run('INSERT OR IGNORE INTO users(email,hash,admin) VALUES(?,?,0)',email,await hash(f.password)).changes,'Email already registered. Log in instead.')
 user=one('SELECT * FROM users WHERE email=?',email)
 }else{
 const candidate=await hash(f.password,user?.hash.split(':')[0])
 check(user&&timingSafeEqual(Buffer.from(candidate),Buffer.from(user.hash)),'Incorrect email or password.',401)
 }
 const t=token()
 run('DELETE FROM sessions WHERE expiry<? OR token=?',Date.now(),cookie)
 run('INSERT INTO sessions VALUES(?,?,?)',t,user.id,Date.now()+604800000)
 res.setHeader('Set-Cookie','nx='+t+'; HttpOnly; Path=/; SameSite=Lax; Max-Age=604800'+(origin.startsWith('https:')?'; Secure':''))
 return redirect(user.admin?'/admin':'/')
 }
 if(!u)return redirect('/login')
 if(post&&path==='/logout'){run('DELETE FROM sessions WHERE token=?',cookie);return redirect('/login')}
 const products=catalog()
 if(path==='/'||path==='/nyxen.html'){
 const methods=razorEnabled?[razorLabel]:[]
 return res.end(html.replaceAll('__UID__',String(u.id)).replace('__ADMIN__',u.admin?'<a href="/admin">Admin</a>':'').replace('__PAY__',JSON.stringify(methods)).replace('__PRODUCTS__',()=>JSON.stringify(products).replaceAll('<','\\u003c')))
 }
 if(path==='/checkout'&&post){
 check(['n','ph','ad','ci','st','pn','key'].every(k=>f[k]?.trim())&&/^[0-9]{6}$/.test(f.pn)&&/^\d{10,13}$/.test(f.ph.replace(/[ +]/g,'')))
 check(f.py===razorLabel,'Only UPI is accepted.')
 check(razorEnabled,'UPI checkout is unavailable.',503)
 if(one('SELECT id FROM orders WHERE nonce=?',f.key))return redirect('/orders')
 let cart
 try{cart=JSON.parse(f.cart)}catch{}
 check(cart&&Object.keys(cart).length)
 const items=Object.entries(cart).map(([k,q])=>{
 const p=products.find(x=>String(x.id)===k)
 check(p&&Number.isSafeInteger(q)&&q>0&&q<=p.s,'Stock changed. Return to the shop and refresh your cart.')
 return {id:p.id,n:p.n,p:p.p,q}
 })
 const sub=items.reduce((a,i)=>a+i.p*i.q,0)
 check(!f.code||(['NEW','CHROME'].includes(f.code)&&sub>=800),'Coupon unavailable.')
 const delivery=sub>2000?0:deliveryFee,discount=f.code?99:0,total=sub+delivery-discount
 check(total===+f.total,'Total changed. Refresh your cart.')
 const id='NX-'+token().slice(0,12).toUpperCase()
 const data=JSON.stringify({items,total,delivery,discount,f,email:u.email,date:new Date().toISOString()})
  // Sandbox payments must never reserve inventory or enter fulfillment.
  const s=await razor('orders',{amount:total*100,currency:'INR',receipt:id})
  check(/^order_[a-zA-Z0-9]+$/.test(s.id)&&s.amount===total*100&&s.currency==='INR','Invalid gateway response.',502)
  run('INSERT INTO orders VALUES(?,?,?,?,?,?,?)',id,u.id,f.key,data,'Awaiting payment','',s.id)
  return redirect('/pay?id='+id)
 }
 if(path==='/pay'){
  const o=one('SELECT * FROM orders WHERE uid=? AND id=?',u.id,url.searchParams.get('id')||'')
  check(razorEnabled&&o&&JSON.parse(o.data).f.py===razorLabel,'Test checkout unavailable.',404)
  const back='/orders?id='+o.id
  if(o.status!=='Awaiting payment')return redirect(back)
  if(post){
   if(f.cancel){
    run("UPDATE orders SET status='Cancelled' WHERE id=? AND status='Awaiting payment'",o.id)
    return redirect(back)
   }
   check(o.sid===f.razorpay_order_id&&/^pay_[a-zA-Z0-9]+$/.test(f.razorpay_payment_id)&&/^[a-f0-9]{64}$/.test(f.razorpay_signature),'Invalid payment response.')
   const digest=createHmac('sha256',secret).update(o.sid+'|'+f.razorpay_payment_id).digest()
   check(timingSafeEqual(digest,Buffer.from(f.razorpay_signature,'hex')),'Invalid payment signature.',403)
   await refresh(o)
   return redirect(back)
  }
  const total=JSON.parse(o.data).total
  const options={config:{display:{blocks:{upionly:{name:"Pay with UPI",instruments:[{method:"upi"}]}},sequence:["block.upionly"],preferences:{show_default_blocks:false}}},key:keyId,amount:total*100,currency:'INR',name:'NYXEN',order_id:o.sid,description:'Test only • '+o.id}
  return show('Test checkout',`<main><small>NYXEN / ${o.id}</small><h1>Test checkout</h1>
   <p>₹${total} · No real charge or shipment. Your cart stays saved.</p>
   <p>For UPI tests, enter <b>success@razorpay</b> in the UPI ID field. Skip QR scanning and real payment apps.</p>
   <form method="post" id="result"><button type="button" id="start">Pay with UPI</button>
   <button name="cancel" value="1">Cancel test</button></form><p id="notice" role="status"></p></main>
   <script src="https://checkout.razorpay.com/v1/checkout.js"></script>
   <script>
   const note=document.querySelector('#notice'),form=document.querySelector('#result')
   document.querySelector('#start').onclick=()=>{
    if(!window.Razorpay){note.textContent='Could not load Razorpay. Refresh to retry.';return}
    note.textContent=''
    const checkout=new Razorpay({...${JSON.stringify(options)},handler(response){
     for(const name of ['razorpay_order_id','razorpay_payment_id','razorpay_signature']){
      const field=document.createElement('input')
      field.type='hidden';field.name=name;field.value=response[name];form.append(field)
     }
     form.submit()
    },modal:{ondismiss(){if(!note.textContent)note.textContent='Checkout closed. Retry or cancel this test.'}}})
    checkout.on('payment.failed',response=>{
     note.textContent=response.error?.description||'Payment failed. Please retry.'
    })
    checkout.open()
   }
   </script>`,u)
 }
 const admin=path==='/admin'
 if(admin||path==='/orders'){
 check(!admin||u.admin,'Admin access required.',403)
 const cats=['Chrome Eyewear','Necklaces','Rings','Bracelets','Accessories','Wallets','Miscellaneous']
 if(post){
 check(admin,'Admin access required.',403)
 if(f.action==='update'){
 check(stages.includes(f.status)&&(!f.tracking||/^https:\/\/[^\s]+$/i.test(f.tracking)))
 check(run("UPDATE orders SET status=?,tracking=? WHERE id=? AND status NOT IN ('Awaiting payment','Cancelled','Test paid')",f.status,f.tracking,f.id).changes)
 }else{
 const s=Number(f.stock)
 check(f.stock&&Number.isInteger(s)&&s>=0&&s<=100000)
 if(f.action==='stock')check(run('UPDATE products SET stock=? WHERE id=?',s,f.id).changes)
 else{
 check(f.action==='add'&&cats.includes(f.category)&&f.name?.trim()&&Number.isInteger(+f.price)&&+f.price>0&&+f.price<=1000000&&(!f.image||/^https:\/\/[^\s]+$/i.test(f.image)))
 insert({n:esc(f.name),p:+f.price,s,c:f.category,d:esc(f.description||''),tag:'NEW',img:f.image?[esc(f.image)]:[]})
 }
 }
 return redirect('/admin')
 }
 const id=url.searchParams.get('id')?.trim().toUpperCase()
 const rows=db.prepare('SELECT * FROM orders WHERE (uid=? OR ?=1) AND (?="" OR id=?) ORDER BY rowid DESC'.replace('""',"''")).all(u.id,Number(admin),id||'',id||'')
 let body=admin?`<h1>Store admin</h1><a href="#inventory">Manage inventory ↓</a><h2>Orders</h2>`:'<h1>My orders</h1>'
 if(!rows.length)body+='<p>No matching orders.</p>'
 for(let o of rows){
 let pay
 if(o.status==='Awaiting payment'){
 pay=await refresh(o).catch(()=>null)
 o=one('SELECT * FROM orders WHERE id=?',o.id)
 }
 const {items,f,total,delivery,discount,date,email}=JSON.parse(o.data)
 const active=stages.includes(o.status)
 const emailStatus=one('SELECT state FROM receipts WHERE oid=?',o.id)?.state
 if(!admin&&active&&id===o.id&&url.searchParams.has('placed'))body+=`<script>if(localStorage.getItem('nx_c${u.id}')===JSON.stringify(${JSON.stringify(Object.fromEntries(items.map(i=>[i.id,i.q])))}))localStorage.removeItem('nx_c${u.id}');history.replaceState(null,'','/orders?id=${id}')</script>`
 body+=`<article><small>${o.id} · ${date.slice(0,10)}</small><h2>${o.status}</h2>
 ${items.map(i=>esc(i.q+' × '+i.n+' · ₹'+i.p*i.q)).join('<br>')}
 <p>Delivery ₹${delivery} · Savings ₹${discount} · <b>₹${total} / ${f.py===razorLabel?'UPI (test)':esc(f.py)}</b></p>
 ${emailStatus?'<small>Confirmation email · '+esc(emailStatus)+'</small>':''}
 <p>${[f.n,f.ph,email,f.em,f.ad,f.ci,f.st,f.pn,f.no].filter(Boolean).map(esc).join(' · ')}</p>
 ${o.tracking?`<p><a href="${esc(o.tracking)}" rel="noreferrer">Track with carrier ↗</a></p>`:''}
 ${!admin&&pay?`<a href="${esc(pay)}">Resume payment</a>`:''}
 ${f.py===razorLabel?'<strong>Test only · Do not ship</strong>':''}
 ${admin&&active?`<form method="post"><input type="hidden" name="id" value="${o.id}"><select name="status">${opts(stages,o.status)}</select><input name="tracking" type="url" placeholder="Carrier tracking URL (https)" value="${esc(o.tracking)}"><button name="action" value="update">Update delivery</button></form>`:''}</article>`
 }
 if(admin)body+=`<h2 id="inventory">Inventory</h2><article><form method="post"><input required name="name" placeholder="Product name"><select name="category">${opts(cats)}</select><input name="price" required type="number" min="1" placeholder="Price in ₹"><input name="stock" required type="number" min="0" placeholder="Units available"><input type="url" name="image" placeholder="Photo URL (https)"><textarea name="description" placeholder="Description"></textarea><button name="action" value="add">Add product</button></form></article><p>Set available units to 0 to mark a product sold out.</p>`+products.map(p=>`<article><section>${p.img[0]?`<img src="${p.img[0]}" alt="">`:''}<b>${p.n} · ₹${p.p}</b><form method="post"><input type="hidden" name="id" value="${p.id}"><input aria-label="Stock" type="number" required min="0" name="stock" value="${p.s}"><button name="action" value="stock">Save stock</button></form></section></article>`).join('')
 return show(admin?'Admin':'Orders',body)
 }
 if(path==='/reviews'){
 if(post){
 check(products.some(p=>p.id===+f.pid)&&/^[1-5]$/.test(f.rating)&&f.body?.trim()&&f.body.length<=1000)
 run('INSERT OR REPLACE INTO reviews VALUES(?,?,?,?)',u.id,+f.pid,+f.rating,f.body.trim())
 return redirect('/reviews')
 }
 const reviews=all('SELECT * FROM reviews ORDER BY rowid DESC')
 return show('Reviews',`<h1>Reviews</h1><article><form method="post"><select name="pid">${products.map(p=>`<option value="${p.id}">${p.n}</option>`).join('')}</select><select name="rating">${opts([5,4,3,2,1])}</select><textarea required name="body" maxlength="1000" placeholder="How was it? Rate from 1 to 5 and share your experience."></textarea><button>Save my review</button></form></article>`+(reviews.map(r=>`<article><small>${products.find(p=>p.id===r.pid).n}</small><h2>${'★'.repeat(r.rating)}</h2>${esc(r.body)}</article>`).join('')||'Be the first to review a product.'))
 }
 check(false,'Page not found.',404)
 }catch(e){
 if(!e.status)console.error(e)
 res.statusCode=e.status||500
 res.end(page('Error',`<main>${esc(e.status?e.message:'Something went wrong.')}<p><a href="/">Return to NYXEN</a></p></main>`,u))
 }
}).listen(+port,env.HOST||'127.0.0.1',()=>console.log(origin))
