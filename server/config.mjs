import dotenv from 'dotenv';import path from 'node:path';import {fileURLToPath} from 'node:url';import {readdirSync,readFileSync} from 'node:fs';
export const root=path.dirname(path.dirname(fileURLToPath(import.meta.url)));
dotenv.config({path:path.join(root,'.env')});
function findGoogleCredentials(){
 try{
  for(const dir of [root,path.dirname(root)]){
   const secretFile=readdirSync(dir).find(f=>f.startsWith('client_secret_')&&f.endsWith('.json'));
   if(secretFile){
    const parsed=JSON.parse(readFileSync(path.join(dir,secretFile),'utf8'));
    const c=parsed.web||parsed.installed;
    if(c?.client_id&&c?.client_secret)return {googleId:c.client_id,googleSecret:c.client_secret};
   }
  }
 }catch{}
 return {googleId:'',googleSecret:''};
}
export function makeConfig(overrides={}){
 const fallbackCreds=(!process.env.GOOGLE_CLIENT_ID||!process.env.GOOGLE_CLIENT_SECRET)?findGoogleCredentials():{};
 let origin=process.env.APP_ORIGIN;
 if(process.env.RENDER_EXTERNAL_URL&&(!origin||origin.includes('127.0.0.1')||origin.includes('localhost')||origin.includes('.onrender.com'))){
  origin=process.env.RENDER_EXTERNAL_URL;
 }
 origin=(origin||'http://127.0.0.1:4174').trim().replace(/\/+$/,'');
 const c={environment:process.env.NODE_ENV||'development',origin,port:Number(process.env.PORT||4174),host:process.env.HOST||(process.env.NODE_ENV==='production'||process.env.RENDER||process.env.PORT?'0.0.0.0':'127.0.0.1'),secret:process.env.APP_SECRET||'',requireDrive:process.env.REQUIRE_DRIVE_BEFORE_ACK==='true',registration:process.env.ALLOW_REGISTRATION!=='false',storage:path.resolve(root,process.env.STORAGE_DIR||'storage'),adminEmail:(process.env.ADMIN_EMAIL||'thaiphph52804@gmail.com').trim().toLowerCase(),db:{host:process.env.DB_HOST||'127.0.0.1',port:Number(process.env.DB_PORT||3306),database:process.env.DB_NAME||'shopflow',user:process.env.DB_USER||'shopflow',password:process.env.DB_PASSWORD||''},googleId:process.env.GOOGLE_CLIENT_ID||fallbackCreds.googleId||'',googleSecret:process.env.GOOGLE_CLIENT_SECRET||fallbackCreds.googleSecret||'',proxyHops:Number(process.env.TRUST_PROXY_HOPS||1),...overrides};
 if(process.env.DB_SSL==='true'){const reject=process.env.DB_SSL_REJECT_UNAUTHORIZED==='true';c.db={...c.db,ssl:{rejectUnauthorized:reject,minVersion:'TLSv1.2',...(process.env.DB_SSL_CA?{ca:process.env.DB_SSL_CA.replace(/\\n/g,'\n')}:{})}};}
 const u=new URL(c.origin);if(u.origin!==c.origin||u.username||u.password)throw Error('APP_ORIGIN must be the exact origin without a path.');
 if(c.environment==='production'&&(u.protocol!=='https:'||c.secret.length<32))throw Error('Production requires HTTPS APP_ORIGIN and APP_SECRET of at least 32 characters.');
 if(c.environment==='production'&&(!c.db.password||c.db.user==='root'))throw Error('Production requires a dedicated database user and password.');
 if(c.secret.length<32)throw Error('Set APP_SECRET to a random value of at least 32 characters.');
 return c;
}
