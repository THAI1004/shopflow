import {test} from 'node:test';import assert from 'node:assert/strict';import {createServer} from 'node:http';import {createApp} from '../server/app.mjs';import {digest} from '../server/security.mjs';
test('personal recorder binds data to authenticated account regardless of supplied shop',async t=>{
 const a='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',b='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',tokenA='a'.repeat(43),tokenB='b'.repeat(43),members=new Set(),orders=[],queries=[],deletedVideos=[];
 const db={async first(sql,args=[]){if(sql.includes('JOIN sessions')){const id=args[0]===digest(tokenA)?a:args[0]===digest(tokenB)?b:null;return id?{id,name:id,email:id+'@example.test'}:null;}if(sql.includes('FROM members')){const shop=args[0],user=args[1]||shop;return members.has(shop+':'+user)?{shop,role:'owner'}:null;}if(sql.includes('SELECT * FROM videos'))return args[1]==='vid-123'?{id:'vid-123',shop:args[0],order_id:'SPXVN12345678',file_key:args[0]+'/SPXVN12345678/vid-123'}:null;if(sql.includes('COUNT(*) as c FROM videos'))return {c:0};if(sql.includes('integrations'))return null;return null;},async query(sql,args=[]){queries.push([sql,args]);if(sql.includes('INSERT IGNORE INTO members'))members.add(args[0]+':'+args[1]);if(sql.includes('INSERT IGNORE INTO orders'))orders.push(args);if(sql.includes('DELETE FROM videos'))deletedVideos.push(args);else if(sql.includes('FROM videos'))return [{id:args[0],order_id:'OWN-PARCEL'}];return [];},async transaction(fn){return fn(db);}};
 let handler;const server=createServer((req,res)=>handler(req,res));await new Promise(r=>server.listen(0,'127.0.0.1',r));const origin='http://127.0.0.1:'+server.address().port;handler=await createApp({db,config:{origin,secret:'s'.repeat(40),proxyHops:0,environment:'test'}});t.after(()=>{server.closeAllConnections();server.close();});
 const call=(path,token,body,method)=>fetch(origin+path,{headers:{Origin:origin,...(token?{Cookie:'shopflow_session='+token}:{}),...(body?{'Content-Type':'application/json'}:{})},method:method||(body?'POST':'GET'),...(body?{body:JSON.stringify(body)}:{})});
 for(const action of ['register','login','password'])assert.equal((await call('/api/auth',tokenA,{action,email:'old@example.test',password:'Old-password-test'})).status,403);
 assert.equal((await call('/api/recorder')).status,401);
 const own=await (await call('/api/recorder?shop='+b,tokenA)).json();assert.equal(own.shop,a);assert.equal(own.videos[0].id,a);
 await call('/api/recorder',tokenB);assert.equal((await call('/api/video?shop='+a+'&id=unknown',tokenB)).status,403);
 assert.equal((await call('/api/recorder?shop='+b,tokenA,{code:'SPXVN12345678'})).status,200);assert.equal(orders[0][0],a);assert.equal(JSON.parse(orders[0][2]).recordingOnly,true);
 assert.equal((await call('/api/recorder',tokenA,{code:'../../bad'})).status,400);

 // Test delete video via POST action: delete
 const delPostRes=await call('/api/recorder',tokenA,{action:'delete',id:'vid-123'});
 assert.equal(delPostRes.status,200);
 const delPostJson=await delPostRes.json();
 assert.equal(delPostJson.ok,true);
 assert.equal(deletedVideos.length,1);
 assert.equal(deletedVideos[0][1],'vid-123');

 // Test delete video via DELETE method
 const delHttpRes=await call('/api/recorder?id=vid-123',tokenA,undefined,'DELETE');
 assert.equal(delHttpRes.status,200);
 const delHttpJson=await delHttpRes.json();
 assert.equal(delHttpJson.ok,true);
 assert.equal(deletedVideos.length,2);
});
