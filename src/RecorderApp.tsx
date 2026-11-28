import React,{useEffect,useMemo,useRef,useState} from 'react';
import {Camera,Video,Settings,CheckCircle2,Square,LogOut,CloudUpload,Folder,FolderOpen,ArrowLeft,ChevronRight,Search,Play,Download,Sparkles,ShieldCheck,RefreshCw,Trash2} from 'lucide-react';
import {scanVideo} from '../lib/decoder';
import {createParcelFeedback} from '../lib/parcel-feedback.mjs';
import {parcelCode,recordingDay} from '../lib/parcel.mjs';
import {queuePut,queueList,queueDelete,chunkPut,recoverClips,type Clip} from '../lib/queue';
import './recorder.css';

type Saved={id:string;order_id:string;recorded_at:string;duration:number;bytes:number;mime:string;drive_status:string};

async function api(url:string,body?:unknown,method?:string){
 const r=await fetch(url,body?{method:method||'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:method?{method}:undefined);
 const text=await r.text();
 let j:any={};
 try{j=text?JSON.parse(text):{};}catch{throw Error(r.status===504||r.status===502?'Máy chủ phản hồi quá thời gian (Timeout). Hãy thử lại.':`Lỗi phản hồi máy chủ (${r.status}).`);}
 if(!r.ok)throw Error(j.error||'Chưa kết nối được máy chủ.');
 return j;
}

function formatDayDisplay(dayStr:string){
 const parts=dayStr.split('-');
 if(parts.length!==3)return dayStr;
 const [y,m,d]=parts;
 const formatted=`${d}/${m}/${y}`;
 const todayStr=recordingDay(new Date().toISOString());
 const yest=new Date();
 yest.setDate(yest.getDate()-1);
 const yestStr=recordingDay(yest.toISOString());
 if(dayStr===todayStr)return `${formatted} · Hôm nay`;
 if(dayStr===yestStr)return `${formatted} · Hôm qua`;
 return formatted;
}

export default function RecorderApp({user,onLogout}:{user:{id:string;name:string;email:string;isAdmin?:boolean;isApproved?:boolean};onLogout:()=>Promise<void>}){
 const [tab,setTab]=useState('camera');
 const [ready,setReady]=useState(false);
 const [active,setActive]=useState('');
 const [seconds,setSeconds]=useState(0);
 const [message,setMessage]=useState('');
 const [error,setError]=useState('');
 const [quality,setQuality]=useState(()=>localStorage.getItem('packcam-quality')||'720');
 const [mic,setMic]=useState(true);
 const [saved,setSaved]=useState<Saved[]>([]);
 const [pending,setPending]=useState<Clip[]>([]);
 const [drive,setDrive]=useState<{folder:string}|null>(null);
 const [folder,setFolder]=useState('');
 const [configured,setConfigured]=useState(false);
 const [selectedFolder,setSelectedFolder]=useState<string|null>(null);
 const [dateFilter,setDateFilter]=useState('');
 const [search,setSearch]=useState('');
 const [preview,setPreview]=useState('');
 const [sending,setSending]=useState(false);
 const [adminUsers,setAdminUsers]=useState<any[]>([]);
 const [adminStats,setAdminStats]=useState<any>(null);
 const [adminLoading,setAdminLoading]=useState(false);
 const [adminSearch,setAdminSearch]=useState('');
 const [adminMsg,setAdminMsg]=useState('');

 async function loadAdminData(){
  if(!user.isAdmin)return;
  setAdminLoading(true);
  try{
   const res=await api('/api/admin/users');
   setAdminUsers(res.users||[]);
   setAdminStats(res.stats||null);
  }catch(e:any){setAdminMsg(e.message||'Chưa tải được danh sách người dùng.');}
  finally{setAdminLoading(false);}
 }

 async function handleUserAction(id:string,action:'approve'|'revoke'|'delete'){
  if(action==='delete'&&!window.confirm('Bạn có chắc muốn xóa người dùng này?'))return;
  try{
   await api('/api/admin/users',{action,id});
   setAdminMsg(action==='approve'?'Đã duyệt quyền thành công!':action==='revoke'?'Đã khóa quyền thành công!':'Đã xóa người dùng thành công!');
   await loadAdminData();
  }catch(e:any){setAdminMsg(e.message||'Thao tác thất bại.');}
 }

 useEffect(()=>{if(tab==='admin')loadAdminData();},[tab]);

 const player=useRef<HTMLVideoElement>(null);
 const stream=useRef<MediaStream|null>(null);
 const scanner=useRef<{stop:()=>void}|null>(null);
 const recorder=useRef<MediaRecorder|null>(null);
 const session=useRef<Clip|null>(null);
 const armed=useRef(false);
 const switching=useRef(false);
 const uploading=useRef(false);
 const candidateRef=useRef<{code:string;at:number}|null>(null);
 const stopping=useRef<Promise<void>|null>(null);
 const wake=useRef<any>(null);
 const alive=useRef(true);

 const feedback=useRef(createParcelFeedback(window,(s:string)=>{if(s)setMessage(s);}));
 const post=(body:unknown)=>api('/api/drive?shop='+user.id,body);

 async function refresh(){
  const data=await api('/api/recorder');
  if(!alive.current)return;
  setSaved(data.videos);
  setDrive(data.drive);
  setFolder(data.drive?.folder||'');
  setConfigured(data.driveConfigured);
  setPending(await queueList(user.id));
 }

 async function upload(){
  if(uploading.current)return;
  uploading.current=true;
  setSending(true);
  try{
   const clips=await queueList(user.id);
   for(const clip of clips){
    if(clip.interrupted||!clip.blob.size)continue;
    if(clip.blob.size>128*1048576){
     setError('Video '+clip.order+' vượt 128 MB. Hãy tải bản dự phòng về thiết bị.');
     continue;
    }
    try{
     if(alive.current)setMessage(`Đang tải Drive đơn ${clip.order} (${(clip.blob.size/1048576).toFixed(1)} MB)...`);
     await api('/api/recorder',{code:clip.order});
     const query=new URLSearchParams({shop:user.id,order:clip.order,upload:clip.id,duration:String(Math.round(clip.duration)),recordedAt:clip.at,audio:clip.audio?'1':'0'});
     const r=await fetch('/api/video?'+query,{method:'POST',headers:{'Content-Type':clip.mime},body:clip.blob});
     const text=await r.text();
     let receipt:any={};
     try{receipt=text?JSON.parse(text):{};}catch{throw Error(r.status===504?'Máy chủ timeout khi tải video. Hãy thử lại.':`Lỗi tải video (${r.status})`);}
     if(!r.ok||receipt.id!==clip.id||!receipt.ok)throw Error(receipt.error||'Máy chủ chưa xác nhận video.');
     if(alive.current)setMessage(`Đang lưu Google Drive đơn ${clip.order}...`);
     await post({action:'sync',id:clip.id});
     await queueDelete(clip.id,user.id);
     if(alive.current)setMessage(`✓ Đã lưu Google Drive: ${clip.order}`);
    }catch(e:any){
     if(alive.current)setError('Video '+clip.order+' vẫn được giữ trên thiết bị. '+e.message);
     break;
    }
   }
   await refresh();
  }catch(e:any){
   if(alive.current)setError(e.message);
  }finally{
   uploading.current=false;
   if(alive.current)setSending(false);
  }
 }

 useEffect(()=>{
  alive.current=true;
  recoverClips(user.id).then(()=>refresh()).then(()=>upload()).catch(e=>setError(e.message));
  const online=()=>upload();
  window.addEventListener('online',online);
  const timer=setInterval(()=>{if(!document.hidden)upload();},45000);
  const before=(e:BeforeUnloadEvent)=>{if(armed.current||session.current){e.preventDefault();e.returnValue='';}};
  window.addEventListener('beforeunload',before);
  return()=>{
   alive.current=false;
   armed.current=false;
   scanner.current?.stop();
   if(recorder.current?.state==='recording')recorder.current.stop();
   stream.current?.getTracks().forEach(t=>t.stop());
   wake.current?.release();
   feedback.current.close();
   clearInterval(timer);
   window.removeEventListener('online',online);
   window.removeEventListener('beforeunload',before);
  };
 },[]);

 useEffect(()=>{
  const t=setInterval(()=>{
   if(session.current)setSeconds(Math.floor((Date.now()-Date.parse(session.current.at))/1000));
  },1000);
  return()=>clearInterval(t);
 },[]);

 async function finish(){
  if(stopping.current)return stopping.current;
  const r=recorder.current;
  if(!r||r.state==='inactive')return;
  stopping.current=new Promise<void>((resolve,reject)=>{
   r.addEventListener('stop',async()=>{try{await (r as any).saved;resolve();}catch(e){reject(e);}},{once:true});
   r.stop();
  });
  try{await stopping.current;}finally{stopping.current=null;}
 }

 async function begin(code:string){
  if(!stream.current)throw Error('Camera chưa sẵn sàng.');
  const types=['video/mp4','video/webm;codecs=vp8,opus','video/webm'];
  const mimeType=types.find(t=>MediaRecorder.isTypeSupported(t));
  if(!mimeType)throw Error('Trình duyệt chưa hỗ trợ ghi video.');
  const clip:Clip={id:crypto.randomUUID(),user:user.id,shop:user.id,order:code,blob:new Blob(),mime:mimeType.split(';')[0],duration:0,at:new Date().toISOString(),audio:mic,interrupted:true};
  await queuePut(clip);
  const parts:Blob[]=[];
  let writes=Promise.resolve(),chunk=0,failed:unknown;
  const bitrate=quality==='1080'?1000000:quality==='720'?600000:300000;
  const audioBitrate=quality==='480'?24000:32000;
  const r=new MediaRecorder(stream.current,{mimeType,videoBitsPerSecond:bitrate,audioBitsPerSecond:audioBitrate});
  let resolveSave:()=>void,rejectSave:(e:unknown)=>void;
  (r as any).saved=new Promise<void>((res,rej)=>{resolveSave=res;rejectSave=rej;});
  (r as any).saved.catch(()=>{});
  r.ondataavailable=e=>{
   if(e.data.size){
    parts.push(e.data);
    writes=writes.then(()=>chunkPut(clip.id,chunk++,e.data,user.id)).catch(err=>{failed=err;armed.current=false;setError('Thiết bị hết chỗ lưu hoặc không ghi được bản dự phòng. Hãy dừng để tải video xuống.');});
   }
  };
  r.onstop=async()=>{
   try{
    await writes;
    clip.blob=new Blob(parts,{type:clip.mime});
    clip.duration=(Date.now()-Date.parse(clip.at))/1000;
    clip.interrupted=false;
    await queuePut(clip);
    session.current=null;
    setActive('');
    setPending(await queueList(user.id));
    feedback.current.success();
    feedback.current.speak('Kết thúc quay.');
    setMessage('✓ Đã lưu đơn '+code+' · Đang tự động tải Drive...');
    resolveSave!();
    if(!failed)void upload();
   }catch(e){
    rejectSave!(e);
    setError('Chưa lưu được video. Giữ trang mở và tải bản dự phòng.');
   }
  };
  r.onerror=()=>{armed.current=false;setError('Camera bị gián đoạn. Kiểm tra video chờ tải lên.');};
  recorder.current=r;
  session.current=clip;
  r.start(1000);
  setActive(code);
  setSeconds(0);
  feedback.current.success();
  feedback.current.speak('Bắt đầu quay.');
  setMessage('✓ Đang quay: '+code);
 }

 async function scanned(codes:string[]){
  if(!armed.current||switching.current)return;
  let code='';
  for(const raw of codes){try{code=parcelCode(raw);break;}catch{}}
  if(!code||code===session.current?.order)return;
  const now=Date.now(),candidate=candidateRef.current;
  if(!candidate||candidate.code!==code||now-candidate.at>4000){candidateRef.current={code,at:now};return;}
  if(now-candidate.at<200)return;
  switching.current=true;
  try{
   if(session.current){await finish();await new Promise(r=>setTimeout(r,1200));}
   if(armed.current)await begin(code);
  }catch(e:any){
   armed.current=false;setError(e.message);
  }finally{
   switching.current=false;
  }
 }

 const scanHandler=useRef(scanned);
 scanHandler.current=scanned;

 async function start(){
  setError('');
  await feedback.current.prime();
  try{
   if(!navigator.mediaDevices?.getUserMedia||!window.MediaRecorder)throw Error('Cần mở bằng HTTPS trên trình duyệt hỗ trợ camera.');
   const idealWidth=quality==='1080'?1920:quality==='720'?1280:854;
   const idealHeight=quality==='1080'?1080:quality==='720'?720:480;
   const idealFps=quality==='480'?20:24;
   const media=await navigator.mediaDevices.getUserMedia({
    video:{facingMode:{ideal:'environment'},width:{ideal:idealWidth},height:{ideal:idealHeight},frameRate:{ideal:idealFps,max:30}},
    audio:mic?{echoCancellation:true,noiseSuppression:true,channelCount:1}:false
   });
   stream.current=media;
   if(player.current){player.current.srcObject=media;await player.current.play();}
   const track=media.getVideoTracks()[0];
   try{
    const caps=(track as any).getCapabilities?.();
    if(caps?.focusMode?.includes('continuous')){
     await track.applyConstraints({advanced:[{focusMode:'continuous'} as any]});
    }
   }catch{}
   armed.current=true;
   setReady(true);
   scanner.current=scanVideo(player.current!,codes=>scanHandler.current(codes),e=>{setError('Bộ quét tạm dừng. '+String(e));});
   try{wake.current=await (navigator as any).wakeLock?.request('screen');}catch{}
   feedback.current.success();
  }catch(e:any){
   stream.current?.getTracks().forEach(t=>t.stop());
   stream.current=null;
   setError(e.message);
  }
 }

 async function stop(){
  armed.current=false;
  scanner.current?.stop();
  try{await finish();}catch(e:any){setError(e.message);}
  finally{
   stream.current?.getTracks().forEach(t=>t.stop());
   stream.current=null;
   setReady(false);
   wake.current?.release();
  }
 }


 async function finishCurrent(){
  if(!session.current)return;
  const code=session.current.order;
  setMessage('Đang lưu đơn '+code+' & đồng bộ Drive...');
  await finish();
 }

 async function cancelCurrent(){
  if(!session.current)return;
  const code=session.current.order;
  if(!window.confirm(`Hủy quay đơn ${code}? Video đang quay sẽ bị hủy và không lưu lên Drive.`))return;
  const r=recorder.current,clip=session.current;
  session.current=null;
  setActive('');
  setSeconds(0);
  if(r&&r.state==='recording'){
   r.ondataavailable=null;
   r.onstop=null;
   r.stop();
  }
  if(clip){
   await queueDelete(clip.id,user.id);
  }
  setPending(await queueList(user.id));
  setMessage('Đã hủy đoạn quay của đơn '+code);
  feedback.current.speak('Đã hủy quay đơn.');
 }

 async function deleteLocal(c:Clip){
  if(!window.confirm(`Xóa video của đơn ${c.order}? Video quay nhầm này sẽ được xóa khỏi thiết bị.`))return;
  setPending(prev=>prev.filter(item=>item.id!==c.id));
  try{
   await queueDelete(c.id,user.id);
   setMessage('✓ Đã xóa video quay nhầm '+c.order);
  }catch(e:any){
   setPending(await queueList(user.id));
   throw e;
  }
 }

 async function deleteSaved(v:Saved){
  if(!window.confirm(`Xóa video đơn ${v.order_id}? Video sẽ bị xóa vĩnh viễn khỏi hệ thống và Google Drive.`))return;
  setSaved(prev=>prev.filter(item=>item.id!==v.id));
  try{
   await api('/api/recorder',{action:'delete',id:v.id});
   setMessage('✓ Đã xóa video '+v.order_id);
  }catch(e:any){
   await refresh();
   throw e;
  }
 }

 async function action(fn:()=>Promise<unknown>){setError('');try{await fn();}catch(e:any){setError(e.message);}}

 function playLocal(c:Clip){
  if(preview.startsWith('blob:'))URL.revokeObjectURL(preview);
  setPreview(URL.createObjectURL(c.blob));
 }

 // Group all videos into Date Folders
 const folders=useMemo(()=>{
  const map=new Map<string,{day:string;savedVideos:Saved[];localClips:Clip[];totalBytes:number;pendingCount:number}>();
  for(const v of saved){
   const day=recordingDay(v.recorded_at);
   if(!map.has(day))map.set(day,{day,savedVideos:[],localClips:[],totalBytes:0,pendingCount:0});
   const f=map.get(day)!;
   f.savedVideos.push(v);
   f.totalBytes+=Number(v.bytes||0);
   if(v.drive_status!=='saved')f.pendingCount++;
  }
  for(const c of pending){
   if(saved.some(v=>v.id===c.id))continue;
   const day=recordingDay(c.at);
   if(!map.has(day))map.set(day,{day,savedVideos:[],localClips:[],totalBytes:0,pendingCount:0});
   const f=map.get(day)!;
   f.localClips.push(c);
   f.totalBytes+=Number(c.blob.size||0);
   f.pendingCount++;
  }
  const today=recordingDay(new Date().toISOString());
  if(!map.has(today))map.set(today,{day:today,savedVideos:[],localClips:[],totalBytes:0,pendingCount:0});
  return Array.from(map.values()).sort((a,b)=>b.day.localeCompare(a.day));
 },[saved,pending]);

 // Filter folders or videos by search and dateFilter
 const searchUpper=search.trim().toUpperCase();
 const filteredFolders=useMemo(()=>{
  return folders.filter(f=>{
   if(dateFilter&&f.day!==dateFilter)return false;
   if(!searchUpper)return true;
   const hasInSaved=f.savedVideos.some(v=>v.order_id.includes(searchUpper));
   const hasInLocal=f.localClips.some(c=>c.order.includes(searchUpper));
   return hasInSaved||hasInLocal;
  });
 },[folders,dateFilter,searchUpper]);

 // Videos for currently selected folder
 const currentFolderData=useMemo(()=>{
  if(!selectedFolder)return null;
  const f=folders.find(x=>x.day===selectedFolder);
  const local=(f?.localClips||[]).filter(c=>!searchUpper||c.order.includes(searchUpper));
  const list=(f?.savedVideos||[]).filter(v=>!searchUpper||v.order_id.includes(searchUpper));
  const totalCount=local.length+list.length;
  const totalBytes=(f?.totalBytes||0);
  return {day:selectedFolder,local,list,totalCount,totalBytes};
 },[selectedFolder,folders,searchUpper]);

 return (
  <div className="rec-app">
   <header>
    <a className="rec-brand" href="/">◉ PackCam <small>Video đóng hàng</small></a>
    <span>{user.name}</span>
   </header>
   <main>
    {error&&<div className="rec-alert" role="alert">{error}<button onClick={()=>setError('')}>×</button></div>}

    {tab==='camera'&&<>
     <div className="rec-heading">
      <h1>Quét mã · Đóng hàng · Tự lưu</h1>
      <p>Mỗi mã vận đơn 1 video riêng biệt · Tự động nén và tải lên Google Drive</p>
     </div>
     <div className="rec-layout">
      <section className="rec-camera">
       <video ref={player} playsInline muted autoPlay/>
       {!ready&&<div className="rec-placeholder">
        <Camera size={38}/>
        <h2>Bàn quay đóng hàng</h2>
        <p>Đặt camera thấy rõ sản phẩm và toàn bộ thao tác đóng kiện.</p>
        <button onClick={()=>action(start)}>Bắt đầu phiên quay</button>
       </div>}
       {ready&&<div className="rec-code">
        <span className={active?'rec-dot':''}/>
        {active||'Đưa mã vạch / QR vào camera'}
        {active&&<b>{Math.floor(seconds/60)}:{String(seconds%60).padStart(2,'0')}</b>}
       </div>}
       {ready&&(
        <div className="rec-camera-actions">
         {active?(
          <>
           <button className="rec-finish-btn" onClick={()=>action(finishCurrent)} title="Hoàn tất đơn này, tự lưu và đồng bộ ngay lên Google Drive">
            <CheckCircle2 size={18}/> Hoàn tất đơn & Tải Drive
           </button>
           <button className="rec-cancel-btn" onClick={()=>action(cancelCurrent)} title="Hủy đoạn quay này">
            <Trash2 size={15}/> Hủy
           </button>
           <button className="rec-close-cam-btn" onClick={()=>action(stop)} title="Tắt camera">
            <Square size={15}/> Đóng
           </button>
          </>
         ):(
          <button className="rec-stop" onClick={()=>action(stop)}>
           <Square size={16}/> Đóng camera
          </button>
         )}
        </div>
       )}
      </section>
      <aside className="rec-panel">
       <h2>{active?'Đang quay đơn hàng':'Sẵn sàng cho kiện tiếp theo'}</h2>
       <strong className="rec-current">{active||'— — —'}</strong>
       {active&&<div style={{fontSize:15,fontWeight:700,color:'var(--rec-primary)',background:'#eff6ff',padding:'6px 12px',borderRadius:8,display:'inline-block'}}>
        Thời gian: {Math.floor(seconds/60)}:{String(seconds%60).padStart(2,'0')} · Nén tối ưu ~4 MB/phút
       </div>}
       <p role="status">{message||'Quét mã vận đơn để tự bắt đầu ghi hình.'}</p>
       {active&&(
        <div style={{display:'flex',gap:8,margin:'4px 0',flexWrap:'wrap'}}>
         <button className="rec-finish-btn" onClick={()=>action(finishCurrent)} style={{flex:'2 1 180px'}}>
          <CheckCircle2 size={18}/> Hoàn tất đơn & Tải Drive
         </button>
         <button className="rec-cancel-btn" onClick={()=>action(cancelCurrent)} style={{flex:'1 1 80px'}}>
          <Trash2 size={15}/> Hủy quay
         </button>
        </div>
       )}
       <div className="rec-success"><CheckCircle2 size={22}/><span>Giơ mã mới: tự lưu đơn cũ và bắt đầu đơn mới.</span></div>
       <label>
         Chất lượng video
         <select value={quality} disabled={ready} onChange={e=>{
          const q=e.target.value;
          setQuality(q);
          localStorage.setItem('packcam-quality',q);
         }}>
          <option value="720">720p · HD Rõ nét (Khuyên dùng · ~4 MB/phút · Tải siêu nhanh)</option>
          <option value="480">480p · Tiết kiệm (Dung lượng nhẹ · ~2 MB/phút)</option>
          <option value="1080">1080p · Full HD (Chi tiết cao · ~7 MB/phút)</option>
         </select>
        </label>
        <label className="rec-checkbox">
         <input type="checkbox" checked={mic} disabled={ready} onChange={e=>setMic(e.target.checked)}/> Thu âm micro
        </label>
        <div className="rec-quality-note">
         <Sparkles size={16} style={{display:'inline',verticalAlign:'text-bottom',marginRight:6}}/>
         Tự động lấy nét liên tục và nén video H.264 trước khi tải lên Drive.
        </div>
        <p className="rec-note">Giữ trang mở khi quay. Mã đang quay không tạo video mới khi quét lại.</p>
        <button className="rec-secondary" onClick={()=>{feedback.current.prime().then(()=>{feedback.current.success();feedback.current.speak('Bắt đầu quay.');});}}>
         Nghe thử âm báo
        </button>
        <button className="rec-secondary" onClick={()=>setTab('videos')}>
         <CloudUpload size={18}/> {pending.length} video trên máy {sending?'· Đang tải':''}
        </button>
       </aside>
     </div>
    </>}

    {tab==='videos'&&<>
     {/* FOLDER VIEW OR FOLDER DETAIL VIEW */}
     {!selectedFolder?(
      <>
       <div className="rec-heading">
        <h1>Kho video theo ngày</h1>
        <p>{drive?'Mỗi ngày là 1 thư mục riêng. Đã kết nối và tự động lưu Google Drive.':'Mỗi ngày là 1 thư mục riêng. Kết nối Drive trong mục Tài khoản để tự động sao lưu.'}</p>
       </div>

       <div className="rec-filters">
        <input aria-label="Lọc theo ngày" type="date" value={dateFilter} onChange={e=>{
         setDateFilter(e.target.value);
         if(e.target.value)setSelectedFolder(e.target.value);
        }}/>
        <input placeholder="Tìm mã vận đơn..." value={search} onChange={e=>setSearch(e.target.value)}/>
        {search&&<button className="rec-secondary" onClick={()=>setSearch('')}>Xóa tìm kiếm</button>}
        <button onClick={()=>action(upload)} disabled={sending}>{sending?'Đang đồng bộ…':'Đồng bộ lại'}</button>
       </div>

       <div className="rec-folder-grid">
        {filteredFolders.map(f=>{
         const totalCount=f.savedVideos.length+f.localClips.length;
         const matchCount=searchUpper?(f.savedVideos.filter(v=>v.order_id.includes(searchUpper)).length+f.localClips.filter(c=>c.order.includes(searchUpper)).length):0;
         return (
          <div key={f.day} className="rec-folder-card" onClick={()=>setSelectedFolder(f.day)} role="button" tabIndex={0}>
           <div className="rec-folder-icon-wrap">
            <Folder size={38}/>
            {f.pendingCount>0&&<span className="rec-folder-pending-dot" title="Có video chờ đồng bộ"/>}
           </div>
           <div className="rec-folder-info">
            <strong className="rec-folder-title">{formatDayDisplay(f.day)}</strong>
            <span className="rec-folder-stats">
             {totalCount} video · {(f.totalBytes/1048576).toFixed(1)} MB
             {searchUpper&&matchCount>0&&<b style={{color:'var(--green)',marginLeft:6}}>({matchCount} đơn khớp)</b>}
            </span>
            <div className="rec-folder-badge">
             {totalCount===0?(
              <span className="rec-badge-empty">Thư mục trống</span>
             ):f.pendingCount>0?(
              <span className="rec-badge-pending">⏳ Chờ tải {f.pendingCount} video</span>
             ):(
              <span className="rec-badge-saved">✓ Đã lưu Drive</span>
             )}
            </div>
           </div>
           <ChevronRight className="rec-folder-arrow" size={20}/>
          </div>
         );
        })}
       </div>

       {!filteredFolders.length&&(
        <div className="rec-empty">
         {search?`Không tìm thấy thư mục nào chứa mã "${search}".`:'Chưa có thư mục video nào.'}
        </div>
       )}
      </>
     ):(
      /* INSIDE A SPECIFIC DATE FOLDER */
      currentFolderData&&(
       <div>
        <div className="rec-folder-view-header">
         <button className="rec-secondary rec-back-btn" onClick={()=>{setSelectedFolder(null);setSearch('');setDateFilter('');}}>
          <ArrowLeft size={18}/> Tất cả thư mục ngày
         </button>
         <div>
          <h2><FolderOpen size={28}/> Thư mục ngày {formatDayDisplay(currentFolderData.day)}</h2>
          <p>{currentFolderData.totalCount} video · {(currentFolderData.totalBytes/1048576).toFixed(1)} MB {drive?'· Đồng bộ Google Drive':''}</p>
         </div>
        </div>

        <div className="rec-filters">
         <input placeholder="Tìm mã vận đơn trong ngày này…" value={search} onChange={e=>setSearch(e.target.value)}/>
         {search&&<button className="rec-secondary" onClick={()=>setSearch('')}>Xóa lọc</button>}
         <button onClick={()=>action(upload)} disabled={sending}>{sending?'Đang đồng bộ…':'Đồng bộ lại'}</button>
        </div>

        <div className="rec-videos">
         {currentFolderData.local.map(c=>(
          <article key={c.id}>
           <Video/>
           <strong>{c.order}</strong>
           <span>{c.interrupted?'Video bị gián đoạn · kiểm tra trước khi gửi':'Chờ tải Drive'} · {(c.blob.size/1048576).toFixed(1)} MB</span>
           <div className="rec-video-actions">
            <button onClick={()=>playLocal(c)}>Xem video</button>
            <a className="rec-download-btn" href={URL.createObjectURL(c.blob)} download={c.order+(c.mime==='video/mp4'?'.mp4':'.webm')}>
             <Download size={15}/> Tải
            </a>
            <button className="rec-delete-btn" onClick={()=>action(()=>deleteLocal(c))} title="Xóa video quay nhầm">
             <Trash2 size={15}/> Xóa
            </button>
           </div>
           {c.interrupted&&<button onClick={()=>action(async()=>{await queuePut({...c,interrupted:false});await upload();})}>Giữ đoạn này & tải lên</button>}
          </article>
         ))}

         {currentFolderData.list.map(v=>(
          <article key={v.id}>
           <Video/>
           <strong>{v.order_id}</strong>
           <span>{new Date(v.recorded_at).toLocaleTimeString('vi-VN')} · {v.duration}s · {(v.bytes/1048576).toFixed(1)} MB</span>
           <span className="rec-status">{v.drive_status==='saved'?'✓ Đã lưu Drive':v.drive_status==='expired'?'Đã hết hạn':'Chờ đồng bộ Drive'}</span>
           <div className="rec-video-actions">
            <button onClick={()=>setPreview('/api/video?'+new URLSearchParams({shop:user.id,id:v.id}))}>
             <Play size={15}/> Xem video
            </button>
            <a className="rec-download-btn" href={'/api/video?'+new URLSearchParams({shop:user.id,id:v.id})} download={v.order_id+(v.mime==='video/mp4'?'.mp4':'.webm')}>
             <Download size={15}/> Tải
            </a>
            <button className="rec-delete-btn" onClick={()=>action(()=>deleteSaved(v))} title="Xóa video này">
             <Trash2 size={15}/> Xóa
            </button>
           </div>
          </article>
         ))}
        </div>

        {!currentFolderData.local.length&&!currentFolderData.list.length&&(
         <div className="rec-empty">
          {search?`Không tìm thấy video khớp mã "${search}" trong ngày này.`:`Chưa có video nào trong ngày ${formatDayDisplay(currentFolderData.day)}.`}
         </div>
        )}
       </div>
      )
     )}
    </>}

    {tab==='admin'&&user.isAdmin&&<section className="rec-settings rec-panel" style={{maxWidth:960,margin:'0 auto'}}>
     <div style={{display:'flex',justifyContent:'space-between',alignItems:'center',marginBottom:16,flexWrap:'wrap',gap:10}}>
      <div>
       <h1 style={{display:'flex',alignItems:'center',gap:8,margin:0,fontSize:22}}><ShieldCheck size={26} color="#2563eb"/> Quản trị duyệt thành viên</h1>
       <p style={{margin:'4px 0 0',color:'#64748b',fontSize:14}}>Admin: <strong>{user.email}</strong> · Phê duyệt và cấp quyền sử dụng bàn quay PackCam</p>
      </div>
      <button className="rec-folder-btn" onClick={loadAdminData} disabled={adminLoading} style={{display:'inline-flex',alignItems:'center',gap:6}}>
       <RefreshCw size={15}/> Làm mới
      </button>
     </div>

     {adminMsg&&<div className="rec-folder-btn" style={{background:'#eff6ff',borderColor:'#bfdbfe',color:'#1e40af',width:'100%',textAlign:'left',marginBottom:16}}>{adminMsg}</div>}

     {adminStats&&<div className="rec-admin-stats" style={{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(140px,1fr))',gap:10,marginBottom:20}}>
      <div style={{background:'#f8fafc',padding:14,borderRadius:10,border:'1px solid #e2e8f0'}}>
       <div style={{fontSize:12,color:'#64748b'}}>Tổng thành viên</div>
       <div style={{fontSize:22,fontWeight:700,color:'#0f172a'}}>{adminStats.totalUsers}</div>
      </div>
      <div style={{background:adminStats.pendingUsers>0?'#fffbeb':'#f8fafc',padding:14,borderRadius:10,border:adminStats.pendingUsers>0?'1px solid #fde68a':'1px solid #e2e8f0'}}>
       <div style={{fontSize:12,color:adminStats.pendingUsers>0?'#b45309':'#64748b'}}>Chờ duyệt</div>
       <div style={{fontSize:22,fontWeight:700,color:adminStats.pendingUsers>0?'#d97706':'#0f172a'}}>{adminStats.pendingUsers}</div>
      </div>
      <div style={{background:'#f8fafc',padding:14,borderRadius:10,border:'1px solid #e2e8f0'}}>
       <div style={{fontSize:12,color:'#64748b'}}>Đã cấp quyền</div>
       <div style={{fontSize:22,fontWeight:700,color:'#16a34a'}}>{adminStats.approvedUsers}</div>
      </div>
      <div style={{background:'#f8fafc',padding:14,borderRadius:10,border:'1px solid #e2e8f0'}}>
       <div style={{fontSize:12,color:'#64748b'}}>Tổng video đã lưu</div>
       <div style={{fontSize:22,fontWeight:700,color:'#2563eb'}}>{adminStats.totalVideos}</div>
      </div>
     </div>}

     <div style={{marginBottom:16}}>
      <input type="search" placeholder="Tìm thành viên theo tên hoặc email..." value={adminSearch} onChange={e=>setAdminSearch(e.target.value)} style={{width:'100%',padding:'10px 14px',borderRadius:8,border:'1px solid #cbd5e1',fontSize:14}}/>
     </div>

     <div className="rec-admin-table-wrap" style={{overflowX:'auto',border:'1px solid #e2e8f0',borderRadius:10}}>
      <table className="rec-admin-table" style={{width:'100%',borderCollapse:'collapse',textAlign:'left',fontSize:14}}>
       <thead>
        <tr style={{background:'#f8fafc',borderBottom:'1px solid #e2e8f0',color:'#475569'}}>
         <th style={{padding:'12px 14px'}}>Thành viên</th>
         <th style={{padding:'12px 14px'}}>Ngày tham gia</th>
         <th style={{padding:'12px 14px'}}>Video</th>
         <th style={{padding:'12px 14px'}}>Trạng thái</th>
         <th style={{padding:'12px 14px',textAlign:'right'}}>Thao tác</th>
        </tr>
       </thead>
       <tbody>
        {adminUsers.filter(u=>!adminSearch||u.email.toLowerCase().includes(adminSearch.toLowerCase())||(u.name||'').toLowerCase().includes(adminSearch.toLowerCase())).map(u=>(
         <tr key={u.id} style={{borderBottom:'1px solid #f1f5f9'}}>
          <td style={{padding:'12px 14px'}}>
           <div style={{fontWeight:600,color:'#0f172a'}}>{u.name||'Người dùng'}</div>
           <div style={{fontSize:12,color:'#64748b'}}>{u.email}</div>
          </td>
          <td style={{padding:'12px 14px',color:'#64748b',fontSize:13}}>{new Date(u.created_at).toLocaleDateString('vi-VN')}</td>
          <td style={{padding:'12px 14px',fontWeight:600}}>{u.video_count||0}</td>
          <td style={{padding:'12px 14px'}}>
           {u.isAdmin?(
            <span style={{padding:'3px 8px',borderRadius:6,fontSize:12,fontWeight:600,background:'#ede9fe',color:'#7c3aed'}}>👑 Admin</span>
           ):u.is_approved?(
            <span style={{padding:'3px 8px',borderRadius:6,fontSize:12,fontWeight:600,background:'#dcfce7',color:'#15803d'}}>✓ Đã duyệt</span>
           ):(
            <span style={{padding:'3px 8px',borderRadius:6,fontSize:12,fontWeight:600,background:'#fef3c7',color:'#b45309'}}>⏳ Chờ duyệt</span>
           )}
          </td>
          <td style={{padding:'12px 14px',textAlign:'right'}}>
           {u.isAdmin?(
            <span style={{fontSize:12,color:'#94a3b8'}}>Toàn quyền</span>
           ):(
            <div style={{display:'inline-flex',gap:6}}>
             {!u.is_approved?(
              <button onClick={()=>handleUserAction(u.id,'approve')} style={{background:'#2563eb',color:'#fff',border:'none',padding:'6px 12px',borderRadius:6,fontSize:13,fontWeight:600,cursor:'pointer'}}>Duyệt quyền</button>
             ):(
              <button onClick={()=>handleUserAction(u.id,'revoke')} style={{background:'#f1f5f9',color:'#475569',border:'1px solid #cbd5e1',padding:'6px 10px',borderRadius:6,fontSize:13,cursor:'pointer'}}>Khóa quyền</button>
             )}
             <button onClick={()=>handleUserAction(u.id,'delete')} style={{background:'#fee2e2',color:'#dc2626',border:'none',padding:'6px 10px',borderRadius:6,fontSize:13,cursor:'pointer'}}>Xóa</button>
            </div>
           )}
          </td>
         </tr>
        ))}
        {!adminUsers.length&&!adminLoading&&(
         <tr><td colSpan={5} style={{padding:24,textAlign:'center',color:'#64748b'}}>Chưa có người dùng nào.</td></tr>
        )}
       </tbody>
      </table>
     </div>
    </section>}

    {tab==='settings'&&<section className="rec-settings rec-panel">
     <h1>Tài khoản & Google Drive</h1>
     <p>{user.email}</p>
     <h2>{drive?'✓ Đã kết nối Drive riêng':'Kết nối Google Drive'}</h2>
     <p>Ứng dụng tạo thư mục riêng; bên trong chia ngày YYYY-MM-DD. Tên video là mã vận đơn.</p>
     <button disabled={!configured||ready} onClick={()=>action(async()=>{const j=await post({action:'connect'});location.href=j.url;})}>
      {drive?'Kết nối lại Google':'Kết nối tài khoản Google'}
     </button>
     {!configured&&<p>Local chưa có cấu hình Google. Cần thêm GOOGLE_CLIENT_ID và GOOGLE_CLIENT_SECRET vào file .env, sau đó khởi động lại máy chủ.</p>}
     {drive&&<>
      <label>Link thư mục Drive<input value={folder} onChange={e=>setFolder(e.target.value)}/></label>
      <button disabled={ready} onClick={()=>action(async()=>{const j=await post({action:'folder',link:folder});setDrive({folder:j.folder});setMessage('Đã lưu thư mục Drive.');})}>Lưu thư mục</button>
      <p className="rec-note">Thư mục cần được tài khoản Google cấp quyền cho ứng dụng. Nếu không truy cập được, dùng thư mục ứng dụng tự tạo khi kết nối.</p>
      <a href={drive.folder} target="_blank" rel="noreferrer">Mở thư mục Google Drive ↗</a>
     </>}
     <p className="rec-note">Video chờ tải được giữ trên thiết bị. Chỉ xóa bản chờ khi Drive đã xác nhận lưu. Video quá 30 ngày áp dụng chính sách lưu trữ của máy chủ.</p>
     <button className="rec-secondary" disabled={ready||pending.length>0} onClick={()=>action(onLogout)}>
      <LogOut size={17}/> Đăng xuất {pending.length>0?'· Hãy đồng bộ video trước':''}
     </button>
    </section>}
   </main>

   <nav className="rec-nav">
    {[
     ['camera','Quay đóng hàng',Camera],
     ['videos','Kho video',Video],
     ...(user.isAdmin?[['admin','Quản trị',ShieldCheck]]:[]),
     ['settings','Tài khoản',Settings]
    ].map(([id,label,Icon]:any)=>(
     <button key={id} className={tab===id?'selected':''} disabled={ready&&id!=='camera'} onClick={()=>setTab(id)}>
      <Icon size={22}/>{label}
      {id==='admin'&&adminStats?.pendingUsers>0&&<span style={{background:'#ef4444',color:'#fff',fontSize:10,fontWeight:700,borderRadius:10,padding:'1px 5px',marginLeft:4}}>{adminStats.pendingUsers}</span>}
     </button>
    ))}
   </nav>

   {preview&&<div className="rec-modal" role="dialog" aria-modal="true">
    <button onClick={()=>{if(preview.startsWith('blob:'))URL.revokeObjectURL(preview);setPreview('');}}>Đóng ×</button>
    <video src={preview} controls playsInline autoPlay/>
   </div>}
  </div>
 );
}
