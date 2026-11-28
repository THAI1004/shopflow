import {randomBytes,randomUUID,createHash} from 'node:crypto';
import {parse,serialize} from 'cookie';
import {OAuth2Client} from 'google-auth-library';
import {digest,httpError,issueSession,clearSession} from './security.mjs';
export function createGoogleLogin({db,config,fetchImpl=fetch,verifyToken}){
 function getRedirect(req){
  if(req&&typeof req.get==='function'){
   const host=req.get('x-forwarded-host')||req.get('host');
   const proto=req.get('x-forwarded-proto')||(req.secure?'https':'http');
   if(host)return `${proto}://${host}/api/auth/google/callback`;
  }
  return (config?.origin||'').replace(/\/+$/,'')+'/api/auth/google/callback';
 }
 const client=new OAuth2Client(config.googleId),cookieOptions={httpOnly:true,secure:new URL(config.origin).protocol==='https:',sameSite:'lax',path:'/api/auth/google/callback'};
 async function start(reqOrRes,maybeRes){
  const res=maybeRes||reqOrRes,req=maybeRes?reqOrRes:null;
  const redirect=getRedirect(req);
  if(!config.googleId||!config.googleSecret)throw httpError(400,'Chưa cấu hình Google. Thêm Client ID và Client Secret vào máy chủ trước.');
  const state=randomBytes(32).toString('base64url'),nonce=randomBytes(32).toString('base64url'),verifier=randomBytes(48).toString('base64url');
  await db.query('DELETE FROM google_login_states WHERE expires<?',[Date.now()]);
  await db.query('INSERT INTO google_login_states(token,nonce,verifier,expires) VALUES(?,?,?,?)',[digest(state),nonce,verifier,Date.now()+600000]);
  res.setHeader('Set-Cookie',serialize('packcam_google_state',state,{...cookieOptions,maxAge:600}));
  return 'https://accounts.google.com/o/oauth2/v2/auth?'+new URLSearchParams({client_id:config.googleId,redirect_uri:redirect,response_type:'code',scope:'openid email profile',state,nonce,code_challenge:createHash('sha256').update(verifier).digest('base64url'),code_challenge_method:'S256',prompt:'select_account'});
 }
 async function callback(req,res){
  const redirect=getRedirect(req);
  const state=String(req.query.state||''),cookie=parse(req.headers.cookie||'').packcam_google_state;
  if(!cookie||!state||digest(state)!==digest(cookie))throw httpError(403,'Phiên đăng nhập không khớp. Hãy bấm Đăng nhập Google lại.');
  res.setHeader('Set-Cookie',serialize('packcam_google_state','',{...cookieOptions,maxAge:0}));
  const attempt=await db.transaction(async tx=>{const row=await tx.first('SELECT * FROM google_login_states WHERE token=? AND expires>? FOR UPDATE',[digest(state),Date.now()]);if(!row)throw httpError(403,'Phiên đăng nhập đã hết hạn hoặc đã dùng.');await tx.query('DELETE FROM google_login_states WHERE token=?',[digest(state)]);return row;});
  if(req.query.error)throw httpError(400,'Bạn chưa hoàn tất đăng nhập Google.');
  const response=await fetchImpl('https://oauth2.googleapis.com/token',{method:'POST',body:new URLSearchParams({client_id:config.googleId,client_secret:config.googleSecret,redirect_uri:redirect,code:String(req.query.code||''),code_verifier:attempt.verifier,grant_type:'authorization_code'}),signal:AbortSignal.timeout(30000)}),tokens=await response.json();
  if(!response.ok||!tokens.id_token)throw httpError(401,'Google chưa xác nhận đăng nhập. Hãy thử lại.');
  let identity;try{identity=verifyToken?await verifyToken(tokens.id_token,config.googleId):(await client.verifyIdToken({idToken:tokens.id_token,audience:config.googleId})).getPayload();}catch{throw httpError(401,'Không xác minh được tài khoản Google.');}
  if(!identity?.sub||identity.nonce!==attempt.nonce||identity.email_verified!==true||!identity.email)throw httpError(401,'Google chưa xác nhận email hoặc phiên đăng nhập.');
  const email=identity.email.toLowerCase();if(email.length>190)throw httpError(400,'Email không hợp lệ.');
  const user=await db.transaction(async tx=>{
   const linked=await tx.first('SELECT u.id,u.email,u.name FROM users u JOIN google_accounts g ON g.user_id=u.id WHERE g.subject=?',[identity.sub]);if(linked)return linked;
   let existing=await tx.first('SELECT id,email,name FROM users WHERE email=? FOR UPDATE',[email]);
   // Auto-link legacy accounts only when Google is authoritative for the email.
   if(existing&&!email.endsWith('@gmail.com')&&!identity.hd)throw httpError(409,'Email này đã có tài khoản cũ. Cần xác minh chủ tài khoản trước khi liên kết Google.');
   const adminEmail=(config?.adminEmail||process.env.ADMIN_EMAIL||'thaiphph52804@gmail.com').toLowerCase();
   const isAdmin=email===adminEmail;
   if(!existing){existing={id:randomUUID(),email,name:String(identity.name||email.split('@')[0]).slice(0,100)};await tx.query('INSERT INTO users(id,email,name,password_hash,created_at,is_approved) VALUES(?,?,?,?,?,?)',[existing.id,existing.email,existing.name,'GOOGLE_ONLY',new Date().toISOString(),isAdmin?1:0]);}
   else if(isAdmin&&!existing.is_approved){await tx.query('UPDATE users SET is_approved=1 WHERE id=?',[existing.id]);}
   await tx.query('INSERT INTO google_accounts(subject,user_id) VALUES(?,?)',[identity.sub,existing.id]);return existing;
  });
  await clearSession(req,res,db,config);await issueSession(res,db,config,user);return user;
 }
 return {start,callback};
}
