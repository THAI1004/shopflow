import {randomBytes,createHash,scrypt as scryptCb,timingSafeEqual,createHmac} from 'node:crypto';import {promisify} from 'node:util';import {parse,serialize} from 'cookie';
const scrypt=promisify(scryptCb);export const digest=s=>createHash('sha256').update(s).digest('hex');
export function httpError(status,message){const e=new Error(message);e.status=status;return e;}
export async function hashPassword(password){const salt=randomBytes(16).toString('hex'),hash=await scrypt(password,salt,64,{N:32768,r:8,p:1,maxmem:64*1024*1024});return 'scrypt$'+salt+'$'+hash.toString('hex');}
export async function verifyPassword(password,encoded){try{const [kind,salt,hex]=encoded.split('$');if(kind!=='scrypt'||hex.length!==128)return false;const hash=await scrypt(password,salt,64,{N:32768,r:8,p:1,maxmem:64*1024*1024});return timingSafeEqual(hash,Buffer.from(hex,'hex'));}catch{return false;}}
export function requireOrigin(req,config){
 const origin=req.get('origin');if(!origin)return;
 const normalize=s=>(s||'').trim().replace(/\/+$/,'');
 if(config?.origin&&normalize(origin)===normalize(config.origin))return;
 try{
  const originHost=new URL(origin).host,reqHost=req.get('x-forwarded-host')||req.get('host');
  if(originHost&&reqHost&&originHost===reqHost)return;
 }catch{}
 throw httpError(403,'Nguồn gửi không hợp lệ.');
}
export async function currentUser(req,db,config){
 const token=parse(req.headers.cookie||'').shopflow_session;
 if(!token||!/^[A-Za-z0-9_-]{43}$/.test(token))return null;
 const user=await db.first('SELECT u.id,u.email,u.name,u.is_approved FROM users u JOIN sessions s ON s.user_id=u.id WHERE s.token=? AND s.expires>?',[digest(token),Date.now()]);
 if(!user)return null;
 const adminEmail=(config?.adminEmail||process.env.ADMIN_EMAIL||'thaiphph52804@gmail.com').toLowerCase();
 const isAdmin=user.email.toLowerCase()===adminEmail;
 const isApproved=isAdmin||(user.is_approved!==undefined?Boolean(user.is_approved):(config?.environment==='test'||!('is_approved' in user)));
 return {id:user.id,email:user.email,name:user.name,isAdmin,isApproved};
}
export async function issueSession(res,db,config,user){const token=randomBytes(32).toString('base64url'),maxAge=7*86400;await db.query('INSERT INTO sessions(token,user_id,expires) VALUES(?,?,?)',[digest(token),user.id,Date.now()+maxAge*1000]);res.setHeader('Set-Cookie',serialize('shopflow_session',token,{httpOnly:true,secure:new URL(config.origin).protocol==='https:',sameSite:'lax',path:'/',maxAge}));}
export async function clearSession(req,res,db,config){const token=parse(req.headers.cookie||'').shopflow_session;if(token)await db.query('DELETE FROM sessions WHERE token=?',[digest(token)]);res.setHeader('Set-Cookie',serialize('shopflow_session','',{httpOnly:true,secure:new URL(config.origin).protocol==='https:',sameSite:'lax',path:'/',maxAge:0}));}
export async function requireUser(req,db,config,{allowPending=false}={}){
 const user=await currentUser(req,db,config);
 if(!user)throw httpError(401,'Vui lòng đăng nhập.');
 if(!allowPending&&!user.isApproved){
  const adminEmail=(config?.adminEmail||process.env.ADMIN_EMAIL||'thaiphph52804@gmail.com').toLowerCase();
  throw httpError(403,`Tài khoản đang chờ quản trị viên (${adminEmail}) phê duyệt.`);
 }
 return user;
}
export async function requireAdmin(req,db,config){
 const user=await requireUser(req,db,config,{allowPending:true});
 if(!user.isAdmin)throw httpError(403,'Bạn không có quyền quản trị viên.');
 return user;
}
export async function shopAccess(req,db,ownerOnly=false,config){
 const user=await requireUser(req,db,config),shop=String(req.query.shop||'');
 if(!shop)throw httpError(400,'Vui lòng chọn shop.');
 const member=await db.first('SELECT role FROM members WHERE shop=? AND user_id=?',[shop,user.id]);
 if(!member||(ownerOnly&&member.role!=='owner'))throw httpError(403,'Bạn không có quyền truy cập shop này.');
 return {user,shop,role:member.role};
}
export async function rateLimit(db,config,key,max,windowMs){const bucket=Math.floor(Date.now()/windowMs),id=createHmac('sha256',config.secret).update(key+'|'+bucket).digest('hex');await db.query('INSERT INTO rate_limits(id,hits,expires) VALUES(?,1,?) ON DUPLICATE KEY UPDATE hits=hits+1',[id,(bucket+1)*windowMs]);const row=await db.first('SELECT hits FROM rate_limits WHERE id=?',[id]);if(row.hits>max)throw httpError(429,'Bạn thao tác quá nhiều lần. Vui lòng thử lại sau.');}
