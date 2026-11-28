import React,{useEffect,useRef,useState} from 'react';import {createRoot} from 'react-dom/client';import {Camera,LogIn,Clock,ShieldAlert} from 'lucide-react';import RecorderApp from './RecorderApp';import {configureQueueUser} from '../lib/queue';import './styles.css';
type User={id:string;name:string;email:string;isAdmin?:boolean;isApproved?:boolean};
function App(){
 const [user,setUser]=useState<User|null|undefined>(),[configured,setConfigured]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState('');const authSequence=useRef(0);
 async function readSession(){const seq=++authSequence.current;try{const r=await fetch('/api/auth'),j=await r.json();if(!r.ok)throw Error(j.error||'Chưa kết nối được máy chủ.');if(seq!==authSequence.current)return;setConfigured(j.googleConfigured);setUser(j.user);}catch(e:any){setError(e.message);}}
 useEffect(()=>{readSession();const changed=()=>readSession();window.addEventListener('focus',changed);window.addEventListener('storage',changed);return()=>{authSequence.current++;window.removeEventListener('focus',changed);window.removeEventListener('storage',changed);};},[]);
 async function login(){setBusy(true);setError('');try{const r=await fetch('/api/auth/google/start',{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'}),j=await r.json();if(!r.ok)throw Error(j.error||'Chưa mở được đăng nhập Google.');window.location.assign(j.url);}catch(e:any){setError(e.message);setBusy(false);}}
 async function logout(){const r=await fetch('/api/auth',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'logout'})});if(!r.ok)throw Error('Chưa đăng xuất được.');setUser(null);localStorage.setItem('shopflow-auth-change',crypto.randomUUID());}
 if(user){
  if(user.isApproved===false){
   return <div className="auth-shell"><section className="auth-form card" style={{maxWidth:460,margin:'60px auto',textAlign:'center'}}>
    <div style={{marginBottom:16}}><span className="brand-icon" style={{background:'#fef3c7',color:'#d97706',padding:16,borderRadius:'50%',display:'inline-flex'}}><Clock size={36}/></span></div>
    <h2>Tài khoản đang chờ duyệt</h2>
    <p style={{color:'#475569',fontSize:15,lineHeight:1.6}}>Tài khoản Google <strong>{user.email}</strong> đã liên kết thành công nhưng hiện đang trong danh sách chờ Admin phê duyệt.</p>
    <div className="notice" style={{background:'#f8fafc',border:'1px solid #e2e8f0',borderRadius:8,padding:14,margin:'18px 0',fontSize:13,color:'#334155',textAlign:'left'}}>
     👑 <strong>Quản trị viên hệ thống:</strong> thaiphph52804@gmail.com<br/>Vui lòng liên hệ Admin để được cấp quyền mở bàn quay đóng hàng.
    </div>
    <div style={{display:'flex',flexDirection:'column',gap:10,marginTop:20}}>
     <button className="primary wide" onClick={readSession}>🔄 Kiểm tra lại trạng thái</button>
     <button className="secondary wide" onClick={logout}>Đăng xuất tài khoản khác</button>
    </div>
   </section></div>;
  }
  configureQueueUser(user.id);return <RecorderApp key={user.id} user={user} onLogout={logout}/>;
 }
 return <div className="auth-shell"><section className="auth-story"><a className="brand" href="/"><span className="brand-icon"><Camera size={25}/></span>PackCam</a><span className="eyebrow">BÀN QUAY ĐÓNG HÀNG CỦA BẠN</span><h1>Quét một mã.<br/>Lưu một video.</h1><p>Quay đóng hàng liên tục và lưu bằng chứng theo ngày vào Google Drive riêng.</p><div className="auth-points"><span>✓ Quét mã vạch và QR trực tiếp</span><span>✓ Tự chuyển video khi quét mã mới</span><span>✓ Kho video riêng cho từng tài khoản</span></div></section><section className="auth-form card"><h2>{user===undefined?'Đang kết nối…':'Đăng nhập PackCam'}</h2><p>Dùng tài khoản Google để bắt đầu. Bạn không cần tạo mật khẩu riêng.</p>{error&&<div className="notice error" role="alert">{error}</div>}{user===undefined?<button className="secondary wide" onClick={readSession}>Thử kết nối lại</button>:<><button className="primary wide" disabled={busy||!configured} onClick={login}><LogIn size={20}/>{busy?'Đang mở Google…':'Tiếp tục bằng Google'}</button>{!configured&&<p className="notice">Local chưa được cấu hình Google. Cần Client ID và Client Secret trước khi đăng nhập.</p>}<small>Quyền lưu Google Drive được cấp riêng trong mục Tài khoản sau khi đăng nhập.</small></>}</section></div>;
}
createRoot(document.getElementById('root')!).render(<App/>);
