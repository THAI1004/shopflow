import React,{useEffect,useMemo,useRef,useState} from 'react';
import {Camera,Video,Settings,CheckCircle2,Square,LogOut,CloudUpload,Folder,FolderOpen,ArrowLeft,ChevronRight,Search,Play,Download,Sparkles} from 'lucide-react';
import {scanVideo} from '../lib/decoder';
import {createParcelFeedback} from '../lib/parcel-feedback.mjs';
import {parcelCode,recordingDay} from '../lib/parcel.mjs';
import {queuePut,queueList,queueDelete,chunkPut,recoverClips,type Clip} from '../lib/queue';
import './recorder.css';

type Saved={id:string;order_id:string;recorded_at:string;duration:number;bytes:number;mime:string;drive_status:string};

async function api(url:string,body?:unknown){
 const r=await fetch(url,body?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:undefined);
 const j=await r.json();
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

export default function RecorderApp({user,onLogout}:{user:{id:string;name:string;email:string};onLogout:()=>Promise<void>}){
 const [tab,setTab]=useState('camera');
 const [ready,setReady]=useState(false);
 const [active,setActive]=useState('');
 const [seconds,setSeconds]=useState(0);
 const [message,setMessage]=useState('');
 const [error,setError]=useState('');
 const [quality,setQuality]=useState(()=>localStorage.getItem('packcam-quality')||'1080');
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
     await api('/api/recorder',{code:clip.order});
     const query=new URLSearchParams({shop:user.id,order:clip.order,upload:clip.id,duration:String(Math.round(clip.duration)),recordedAt:clip.at,audio:clip.audio?'1':'0'});
     const r=await fetch('/api/video?'+query,{method:'POST',headers:{'Content-Type':clip.mime},body:clip.blob});
     const receipt=await r.json();
     if(!r.ok||receipt.id!==clip.id||!receipt.ok)throw Error(receipt.error||'Máy chủ chưa xác nhận video.');
     await post({action:'sync',id:clip.id});
     await queueDelete(clip.id,user.id);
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
  const bitrate=quality==='1080'?2800000:quality==='720'?1800000:800000;
  const r=new MediaRecorder(stream.current,{mimeType,videoBitsPerSecond:bitrate,audioBitsPerSecond:64000});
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
    setMessage('Đã lưu trên thiết bị: '+code);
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
   const media=await navigator.mediaDevices.getUserMedia({
    video:{facingMode:{ideal:'environment'},width:{ideal:idealWidth},height:{ideal:idealHeight},frameRate:{ideal:24,max:30}},
    audio:mic?{echoCancellation:true,noiseSuppression:true}:false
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
       {ready&&<button className="rec-stop" onClick={()=>action(stop)}><Square size={17}/> Kết thúc phiên & lưu</button>}
      </section>
      <aside className="rec-panel">
       <h2>{active?'Đang quay đơn hàng':'Sẵn sàng cho kiện tiếp theo'}</h2>
       <strong className="rec-current">{active||'— — —'}</strong>
       <p role="status">{message||'Quét mã vận đơn để tự bắt đầu ghi hình.'}</p>
       <div className="rec-success"><CheckCircle2 size={22}/><span>Giơ mã mới: lưu đơn cũ và bắt đầu đơn mới.</span></div>
       <label>
        Chất lượng video
        <select value={quality} disabled={ready} onChange={e=>{
         const q=e.target.value;
         setQuality(q);
         localStorage.setItem('packcam-quality',q);
        }}>
         <option value="1080">1080p · Full HD Siêu nét (Đọc rõ mã & chi tiết nhỏ)</option>
         <option value="720">720p · HD Rõ nét (Nén cân bằng dung lượng)</option>
         <option value="480">480p · Tiết kiệm (Dung lượng thấp)</option>
        </select>
       </label>
       <div className="rec-quality-note">
        <Sparkles size={16} style={{display:'inline',verticalAlign:'text-bottom',marginRight:6}}/>
        Hệ thống tự động kích hoạt lấy nét liên tục và nén video H.264 trước khi tải lên Drive để giữ độ nét mà không tốn dung lượng.
       </div>
       <label className="rec-checkbox">
        <input type="checkbox" checked={mic} disabled={ready} onChange={e=>setMic(e.target.checked)}/> Thu âm micro
       </label>
       <p className="rec-note">Giữ trang mở khi quay. Mã đang quay không tạo video mới khi quét lại. Tiếng thông báo tùy âm lượng thiết bị.</p>
       <button className="rec-secondary" onClick={()=>{feedback.current.prime().then(()=>{feedback.current.success();feedback.current.speak('Bắt đầu quay.');});}}>
        Nghe thử thông báo
       </button>
       <button className="rec-secondary" onClick={()=>setTab('videos')}>
        <CloudUpload size={18}/> {pending.length} video trên thiết bị {sending?'· Đang tải':''}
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
    {[['camera','Quay đóng hàng',Camera],['videos','Kho video',Video],['settings','Tài khoản',Settings]].map(([id,label,Icon]:any)=>(
     <button key={id} className={tab===id?'selected':''} disabled={ready&&id!=='camera'} onClick={()=>setTab(id)}>
      <Icon size={22}/>{label}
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
