import assert from 'node:assert/strict'
const orders=new Map()
globalThis.fetch=async(url,options)=>{
 assert(url.startsWith('https://api.razorpay.com/v1/orders'))
 if(options.method==='POST'){
  const data=JSON.parse(options.body)
  assert([157900,239700,79900].includes(data.amount))
  const id='order_'+orders.size
  orders.set(id,{...data,id,status:'created',amount_paid:0})
  return Response.json(orders.get(id))
 }
 if(url.endsWith('/payments')){
  const id=url.split('/').at(-2)
  return Response.json({items:[{id:'pay_1',order_id:id,method:id==='order_0'?'upi':'card',status:'captured',currency:'INR',amount:orders.get(id).amount}]})
 }
 const order=orders.get(url.split('/').pop())
 if(order.id!=='order_1')return Response.json({...order,status:'paid',amount_paid:order.amount})
 return Response.json(order)
}
