import {createCipheriv,createDecipheriv,createHash,randomBytes} from 'node:crypto';import {createReadStream,existsSync,statSync,renameSync,unlinkSync} from 'node:fs';import {Readable} from 'node:stream';
import {execFile} from 'node:child_process';import {promisify} from 'node:util';
import {digest,httpError} from './security.mjs';import {videoPath,removeVideo} from './storage.mjs';import {recordEvent,bump} from './domain.mjs';import {day} from '../lib/orders.mjs';
const execFileAsync=promisify(execFile);
export async function compressVideoIfNeeded(config,video,db){
 try{
  const original=videoPath(config,video.file_key);
  if(!existsSync(original))return video;
  const originalSize=statSync(original).size;
  if(originalSize<1048576)return video;
  const tmpOut=original+'.opt.mp4';
  try{
   await execFileAsync('ffmpeg',[
    '-y','-i',original,
    '-c:v','libx264','-crf','26','-preset','fast',
    '-pix_fmt','yuv420p','-c:a','aac','-b:a','64k',
    '-movflags','+faststart',tmpOut
   ],{timeout:90000});
   if(existsSync(tmpOut)){
    const newSize=statSync(tmpOut).size;
    if(newSize>1000&&newSize<originalSize*0.95){
     unlinkSync(original);
     renameSync(tmpOut,original);
     await db.query('UPDATE videos SET bytes=?,mime=? WHERE id=?',[newSize,'video/mp4',video.id]);
     return {...video,bytes:newSize,mime:'video/mp4'};
    }else{
     unlinkSync(tmpOut);
    }
   }
  }catch{
   try{if(existsSync(tmpOut))unlinkSync(tmpOut);}catch{}
  }
 }catch{}
 return video;
}
export function encryptConfig(value,secret){const key=createHash('sha256').update('shopflow-drive|'+secret).digest(),iv=randomBytes(12),cipher=createCipheriv('aes-256-gcm',key,iv),data=Buffer.concat([cipher.update(JSON.stringify(value),'utf8'),cipher.final()]);return [iv,cipher.getAuthTag(),data].map(b=>b.toString('base64url')).join('.');}
export function decryptConfig(value,secret){const [iv,tag,data]=value.split('.').map(v=>Buffer.from(v,'base64url')),key=createHash('sha256').update('shopflow-drive|'+secret).digest(),cipher=createDecipheriv('aes-256-gcm',key,iv);cipher.setAuthTag(tag);return JSON.parse(Buffer.concat([cipher.update(data),cipher.final()]).toString('utf8'));}
export function createDrive({db,config,fetchImpl=fetch}){
 function getRedirect(req){
  if(req&&typeof req.get==='function'){
   const host=req.get('x-forwarded-host')||req.get('host');
   const proto=req.get('x-forwarded-proto')||(req.secure?'https':'http');
   if(host)return `${proto}://${host}/api/drive/callback`;
  }
  return (config?.origin||'').replace(/\/+$/,'')+'/api/drive/callback';
 }
 const jsonHeaders={'Content-Type':'application/json'};
 async function google(token,url,init={}){const headers=new Headers(init.headers);headers.set('Authorization','Bearer '+token);const result=await fetchImpl(url,{...init,headers,...(init.body&&typeof init.body!=='string'&&!(init.body instanceof URLSearchParams)?{duplex:'half'}:{}),signal:AbortSignal.timeout(120000)});if(!result.ok)throw httpError(502,'Google Drive chưa hoàn tất yêu cầu ('+result.status+'). Kiểm tra kết nối và dung lượng.');return result;}
 async function connection(shop){const row=await db.first('SELECT data FROM integrations WHERE shop=?',[shop]);if(!row)throw httpError(400,'Chủ shop cần kết nối Google Drive trước.');const data=decryptConfig(row.data,config.secret);const r=await fetchImpl('https://oauth2.googleapis.com/token',{method:'POST',body:new URLSearchParams({client_id:config.googleId,client_secret:config.googleSecret,refresh_token:data.refreshToken,grant_type:'refresh_token'}),signal:AbortSignal.timeout(30000)}),j=await r.json();if(!r.ok||!j.access_token)throw httpError(400,'Kết nối Google Drive hết hiệu lực. Chủ shop hãy kết nối lại.');return {token:j.access_token,data};}
 async function info(shop){const row=await db.first('SELECT data FROM integrations WHERE shop=?',[shop]);if(!row)return null;const data=decryptConfig(row.data,config.secret);return {folder:'https://drive.google.com/drive/folders/'+data.root};}
 async function setFolder(shop,link){
  let id;try{const url=new URL(String(link));if(url.hostname!=='drive.google.com')throw Error();id=url.pathname.match(/\/folders\/([a-zA-Z0-9_-]+)/)?.[1];}catch{}
  if(!id)throw httpError(400,'Dán link thư mục Google Drive hợp lệ.');
  const {token,data}=await connection(shop),folder=await (await google(token,'https://www.googleapis.com/drive/v3/files/'+id+'?fields=id,mimeType,trashed,capabilities(canAddChildren)')).json();
  if(folder.trashed||folder.mimeType!=='application/vnd.google-apps.folder'||!folder.capabilities?.canAddChildren)throw httpError(400,'Tài khoản Google chưa có quyền ghi vào thư mục này.');
  // Existing video IDs remain accessible; only future uploads change parent.
  await db.query('UPDATE integrations SET data=? WHERE shop=?',[encryptConfig({...data,root:id},config.secret),shop]);return {ok:true,folder:'https://drive.google.com/drive/folders/'+id};
 }
 async function connect(a,req){if(!config.googleId||!config.googleSecret)throw httpError(400,'Chưa cấu hình Google OAuth cho tên miền này.');const redirect=getRedirect(req);const state=randomBytes(32).toString('base64url');await db.query('INSERT INTO oauth_states(token,shop,user_id,expires) VALUES(?,?,?,?)',[digest(state),a.shop,a.user.id,Date.now()+600000]);return 'https://accounts.google.com/o/oauth2/v2/auth?'+new URLSearchParams({client_id:config.googleId,redirect_uri:redirect,response_type:'code',scope:'https://www.googleapis.com/auth/drive.file',access_type:'offline',prompt:'consent',state});}
 async function callback(query,user,req){
  const redirect=getRedirect(req);
  const state=await db.transaction(async tx=>{const s=await tx.first('SELECT * FROM oauth_states WHERE token=? AND user_id=? AND expires>? FOR UPDATE',[digest(String(query.state||'')),user.id,Date.now()]);if(!s)throw httpError(403,'Phiên kết nối đã hết hạn hoặc đã dùng.');await tx.query('DELETE FROM oauth_states WHERE token=?',[s.token]);const member=await tx.first("SELECT role FROM members WHERE shop=? AND user_id=? AND role='owner'",[s.shop,user.id]);if(!member)throw httpError(403,'Chỉ chủ shop được kết nối Drive.');return s;});
  if(query.error)throw httpError(400,'Bạn chưa cấp quyền Google Drive.');const r=await fetchImpl('https://oauth2.googleapis.com/token',{method:'POST',body:new URLSearchParams({client_id:config.googleId,client_secret:config.googleSecret,code:String(query.code||''),grant_type:'authorization_code',redirect_uri:redirect}),signal:AbortSignal.timeout(30000)}),tokens=await r.json();if(!r.ok||!tokens.refresh_token)throw httpError(400,'Google chưa cấp quyền dài hạn. Hãy kết nối lại.');
  const profile=await (await google(tokens.access_token,'https://www.googleapis.com/drive/v3/about?fields=user(permissionId,emailAddress)')).json();if(!profile.user?.permissionId)throw httpError(400,'Chưa xác minh được tài khoản Drive.');const old=await db.first('SELECT data FROM integrations WHERE shop=?',[state.shop]);let parent;
  if(old){const before=decryptConfig(old.data,config.secret);if(before.account!==profile.user.permissionId)throw httpError(400,'Dùng tài khoản Drive cũ để giữ quyền truy cập video đã lưu.');const check=await fetchImpl('https://www.googleapis.com/drive/v3/files/'+encodeURIComponent(before.root)+'?fields=id,trashed',{headers:{Authorization:'Bearer '+tokens.access_token}});if(check.ok){const j=await check.json();if(!j.trashed)parent=j.id;}}
  if(!parent){const shop=await db.first('SELECT name FROM shops WHERE id=?',[state.shop]);const folder=await (await google(tokens.access_token,'https://www.googleapis.com/drive/v3/files?fields=id',{method:'POST',headers:jsonHeaders,body:JSON.stringify({name:'ShopFlow - '+shop.name,mimeType:'application/vnd.google-apps.folder',appProperties:{shopflowShop:state.shop}})})).json();parent=folder.id;}
  if(!parent)throw httpError(502,'Chưa tạo được thư mục Drive.');await db.transaction(async tx=>{await tx.query('INSERT INTO integrations(shop,data) VALUES(?,?) ON DUPLICATE KEY UPDATE data=VALUES(data)',[state.shop,encryptConfig({refreshToken:tokens.refresh_token,root:parent,account:profile.user.permissionId},config.secret)]);await bump(tx,state.shop);});
 }
 async function dateFolder(token,root,name,shop){if(!/^[a-zA-Z0-9_-]+$/.test(root))throw httpError(400,'Thư mục Drive không hợp lệ.');const q=`'${root}' in parents and trashed=false and mimeType='application/vnd.google-apps.folder' and name='${name}'`;const j=await (await google(token,'https://www.googleapis.com/drive/v3/files?fields=files(id)&q='+encodeURIComponent(q))).json();if(j.files?.length)return j.files[0].id;const folder=await (await google(token,'https://www.googleapis.com/drive/v3/files?fields=id',{method:'POST',headers:jsonHeaders,body:JSON.stringify({name,parents:[root],mimeType:'application/vnd.google-apps.folder',appProperties:{shopflowShop:shop}})})).json();return folder.id;}
 async function sync(shop,id){
  let v=await db.first('SELECT * FROM videos WHERE shop=? AND id=?',[shop,id]);if(!v)throw httpError(404,'Không tìm thấy video.');if(v.drive_status==='saved')return {ok:true,id:v.drive_id};if(v.drive_status==='expired')throw httpError(410,'Video đã hết hạn.');
  v=await compressVideoIfNeeded(config,v,db);
  const {token,data}=await connection(shop);
  const complete=async()=>{await db.transaction(async tx=>{await tx.query("UPDATE videos SET drive_status='saved' WHERE shop=? AND id=?",[shop,id]);await bump(tx,shop);});await removeVideo(config,v.file_key);return {ok:true,id:v.drive_id};};
  if(v.drive_id){const r=await fetchImpl('https://www.googleapis.com/drive/v3/files/'+encodeURIComponent(v.drive_id)+'?fields=id,size,trashed',{headers:{Authorization:'Bearer '+token}});if(r.ok){const saved=await r.json();if(!saved.trashed&&Number(saved.size)===Number(v.bytes))return complete();}}
  const parent=await dateFolder(token,data.root,day(v.recorded_at),shop);if(!v.drive_id){const generated=await (await google(token,'https://www.googleapis.com/drive/v3/files/generateIds?count=1&space=drive')).json();if(!generated.ids?.[0])throw httpError(502,'Chưa tạo được mã tệp Drive.');await db.query('UPDATE videos SET drive_id=? WHERE shop=? AND id=? AND drive_id IS NULL',[generated.ids[0],shop,id]);v=await db.first('SELECT * FROM videos WHERE shop=? AND id=?',[shop,id]);}
  const name=v.order_id+(v.mime==='video/mp4'?'.mp4':'.webm');let start=await fetchImpl('https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&fields=id,size',{method:'POST',headers:{Authorization:'Bearer '+token,...jsonHeaders,'X-Upload-Content-Type':v.mime,'X-Upload-Content-Length':String(v.bytes)},body:JSON.stringify({id:v.drive_id,name,parents:[parent],appProperties:{shopflowShop:shop,shopflowVideo:id}}),signal:AbortSignal.timeout(30000)});
  if(start.status===409)start=await google(token,'https://www.googleapis.com/upload/drive/v3/files/'+encodeURIComponent(v.drive_id)+'?uploadType=resumable&fields=id,size',{method:'PATCH',headers:{...jsonHeaders,'X-Upload-Content-Type':v.mime,'X-Upload-Content-Length':String(v.bytes)},body:'{}'});const location=start.headers.get('location');if(!start.ok||!location||new URL(location).origin!=='https://www.googleapis.com')throw httpError(502,'Chưa mở được phiên tải Google Drive.');
  const saved=await (await google(token,location,{method:'PUT',headers:{'Content-Type':v.mime,'Content-Length':String(v.bytes)},body:createReadStream(videoPath(config,v.file_key))})).json();if(saved.id!==v.drive_id||Number(saved.size)!==Number(v.bytes))throw httpError(502,'Drive chưa xác nhận đủ video; bản lưu tạm vẫn được giữ.');return complete();
 }
 async function stream(req,res,shop,video){const {token}=await connection(shop),headers={Authorization:'Bearer '+token};if(req.get('range'))headers.Range=req.get('range');const r=await fetchImpl('https://www.googleapis.com/drive/v3/files/'+encodeURIComponent(video.drive_id)+'?alt=media',{headers,signal:AbortSignal.timeout(120000)});if(r.status===416){res.status(416).end();return;}if(!r.ok||!r.body)throw httpError(502,'Chưa đọc được video từ Google Drive.');res.status(r.status).set({'Content-Type':video.mime,'Accept-Ranges':'bytes','Cache-Control':'private, no-store'});for(const key of ['content-length','content-range'])if(r.headers.has(key))res.set(key,r.headers.get(key));const source=Readable.fromWeb(r.body);source.on('error',()=>res.destroy());res.on('close',()=>source.destroy());source.pipe(res);}
 async function cleanup(shop,actor='Tác vụ định kỳ'){
  const rows=await db.query("SELECT * FROM videos WHERE shop=? AND recorded_at<? AND drive_status!='expired' LIMIT 50",[shop,new Date(Date.now()-30*86400000).toISOString()]);let token;if(rows.some(v=>v.drive_id))token=(await connection(shop)).token;let count=0;
  for(const v of rows){if(v.drive_id){const r=await fetchImpl('https://www.googleapis.com/drive/v3/files/'+encodeURIComponent(v.drive_id)+'?fields=id,appProperties',{headers:{Authorization:'Bearer '+token}});if(r.status!==404){if(!r.ok)throw httpError(502,'Chưa kiểm tra được tệp Drive hết hạn.');const j=await r.json();if(j.appProperties?.shopflowShop!==shop||j.appProperties?.shopflowVideo!==v.id)throw httpError(403,'Tệp Drive không khớp bản ghi ShopFlow.');await google(token,'https://www.googleapis.com/drive/v3/files/'+encodeURIComponent(v.drive_id),{method:'PATCH',headers:jsonHeaders,body:JSON.stringify({trashed:true})});}}
   await removeVideo(config,v.file_key);await db.transaction(async tx=>{await tx.query("UPDATE videos SET drive_status='expired' WHERE shop=? AND id=?",[shop,v.id]);await recordEvent(tx,shop,actor,v.order_id,'Dọn video quá 30 ngày');await bump(tx,shop);});count++;}return count;
 }
 return {connect,callback,sync,stream,cleanup,info,setFolder};
}
