import assert from 'node:assert/strict'
import {spawn} from 'node:child_process'
import {once} from 'node:events'
const origin='http://127.0.0.1:3189'
const admin={email:'admin@example.com',password:'test-password-123'}
const live=process.argv.includes('--live-mock')
const child=spawn(process.execPath,['--import','./mock-razorpay.mjs','server.mjs'],{env:{...process.env,HOST:'127.0.0.1',PUBLIC_URL:origin,PORT:'3189',NODE_ENV:'test',GMAIL_USER:'store@example.com',FREE_DELIVERY:'0',DATABASE_URL:'',ADMIN_EMAIL:admin.email,ADMIN_PASSWORD:admin.password,STRIPE_SECRET_KEY:'',MOCK_LIVE:live?'1':'0',RAZORPAY_KEY_ID:live?'rzp_live_sample':'rzp_test_sample',RAZORPAY_KEY_SECRET:'mocksecret'},stdio:['ignore','pipe','inherit','ipc']})
try{
await Promise.race([once(child.stdout,'data'),once(child,'exit').then(()=>{throw Error('startup failed')})])
let cookie=''
async function request(path,data,status=data?303:200){
 const r=await fetch(origin+path,{method:data?'POST':'GET',headers:{origin,cookie},body:data&&new URLSearchParams(data),redirect:'manual'})
 request.location=r.headers.get("location")
 const text=await r.text()
 assert.equal(r.status,status,path+' '+text.slice(-230))
 cookie=r.headers.get('set-cookie')?.split(';')[0]||cookie
 return text
}
await request('/',null,303)
await request('/signup',{...admin,email:'customer@example.com'})
const customer=cookie
await request('/signup',{...admin,email:'customer@example.com'},400)
const sent=[]
child.on('message',msg=>sent.push(msg))
const shop=await request('/')
new Function(shop.split('<script>')[1].split('</script>')[0])
assert(!shop.includes('__PRODUCTS__'))
await request('/admin',null,403)
await request('/admin',{action:'delete',id:1},403)
await request('/reviews',{pid:1,rating:4,body:'<good>'})
assert((await request('/reviews')).includes('&lt;good&gt;'))
await request('/reviews',{pid:1,rating:5,body:'Replacement review'})
assert(!(await request('/reviews')).includes('&lt;good&gt;'))
const order={n:'Buyer',ph:'1234567890',ad:'Street',ci:'City',st:'State',pn:'500001',key:'test',cart:'{"1":2}',code:'NEW',total:1579,py:'Cash on Delivery'}
const sandbox={...order,py:live?'Razorpay UPI':'Razorpay (test only)',key:'testpay'}
await request('/checkout',sandbox)
const path=request.location
const pay=await request(path)
assert(pay.includes('checkout.razorpay.com')&&!pay.includes('mocksecret'))
new Function(pay.split('<script>')[1].split('</script>')[0])
const callback={razorpay_order_id:'order_0',razorpay_payment_id:'pay_1',razorpay_signature:'0'.repeat(64)}
await request(path,callback,403)
assert.equal(sent.length,0)
callback.razorpay_signature=(await import('node:crypto')).createHmac('sha256','mocksecret').update('order_0|pay_1').digest('hex')
await request(path,callback)
if(live){
 assert(!pay.includes('success@razorpay')&&pay.includes('real payment'))
 assert((await request(request.location)).includes('Order received'))
 await request(path,callback)
 await request('/login',admin)
 await request('/admin',{action:'update',id:path.split('=')[1],status:'Shipped',tracking:''})
 assert((await request('/admin')).includes('Shipped'))
 assert.equal(sent.length,1)
 assert(sent[0].text.includes('Payment received')&&!sent[0].text.includes('Test order'))
}else{
 assert((await request(request.location)).includes('Test paid'))
await request('/checkout',{...sandbox,key:'cancel'})
const second=request.location
assert((await request(second.replace('/pay','/orders'))).includes('Resume payment'))
await request(second,{cancel:1})
assert((await request(request.location)).includes('Cancelled'))
assert(pay.includes('"method":"upi"')&&pay.includes('"show_default_blocks":false'))
assert(!shop.includes('Cash on Delivery')&&shop.includes('Continue to UPI'))
await request('/checkout',order,400)
await request('/checkout',{...order,py:'Stripe'},400)
await request('/checkout',{...sandbox,key:'wrong',total:1},400)
const orders=await request(path.replace('/pay','/orders'))
assert(orders.includes('Delivery ₹80'))
await request('/checkout',{...sandbox,key:'free',cart:'{"2":3}',code:'',total:2397})
const free=await request(request.location.replace('/pay','/orders'))
assert(free.includes('Delivery ₹0')&&!free.includes('Test paid'))
const id=orders.match(/NX-[A-F0-9]+/)[0]
cookie=''
await request('/signup',{...admin,email:'other@example.com'})
assert(!(await request('/orders?id='+id)).includes('Buyer'))
await request('/login',admin)
assert((await request('/admin')).includes('Buyer'))
await request('/admin',{action:'update',id:path.split('=')[1],status:'Shipped',tracking:''},400)
await request('/admin',{action:'add',name:'Chain',category:'Necklaces',price:600,stock:1})
const adminCookie=cookie
cookie=customer
const promo={...sandbox,key:'ship',cart:'{"1":1}',code:'sasaank2011',total:799}
await request('/checkout',{...promo,total:700},400)
await request('/checkout',{...promo,code:'INVALID'},400)
await request('/checkout',promo)
const shippingOrder=await request(request.location.replace('/pay','/orders'))
assert(shippingOrder.includes('Delivery ₹0')&&shippingOrder.includes('Savings ₹0')&&shippingOrder.includes('₹799'))
cookie=adminCookie
await request('/admin',{action:'stock',id:1,stock:0})
const inventory=await request('/admin')
assert(inventory.includes('Delete product')&&inventory.includes('return confirm('))
await request('/admin',{action:'delete',id:1})
assert.equal(request.location,'/admin#inventory')
await request('/admin',{action:'delete',id:1},404)
await request('/admin',{action:'stock',id:1,stock:2},400)
assert(!(await request('/')).includes('NYXEN Special Edition Rimless Glasses'))
assert(!(await request('/reviews')).includes('Replacement review'))

cookie=customer
const savedOrder=await request('/orders?id='+id)
assert(savedOrder.includes('Test paid')&&savedOrder.includes('NYXEN Special Edition Rimless Glasses'))
assert((await request('/')).includes('Chain'))
await request('/checkout',{...sandbox,key:'new'},400)
await request('/logout',{})
await request('/orders',null,303)
assert.equal(sent.length,1)
assert.equal(sent[0].to[0].address,'customer@example.com')
for(const value of [id,'Customer ID','customer@example.com','₹1579','₹80','NEW','Street','500001','pay_1','Test order'])assert(sent[0].text.includes(value),value)
assert(!sent[0].text.includes(admin.password))
assert((await request('/login')).includes('Log in'))
console.log('Store and receipt integration tests passed')
}
}finally{child.kill()}
