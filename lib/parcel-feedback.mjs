export function createParcelFeedback(env=globalThis,onIssue=()=>{}){
 const AudioType=env.AudioContext||env.webkitAudioContext;let context,tail=Promise.resolve();
 const clips=env.Audio?{start:new env.Audio('/audio/start.mp3'),end:new env.Audio('/audio/end.mp3')}:{};
 for(const audio of Object.values(clips)){audio.preload='auto';audio.load();}
 async function prime(){try{if(!context&&AudioType)context=new AudioType();await context?.resume();await Promise.all(Object.values(clips).map(async audio=>{audio.muted=true;try{await audio.play();audio.pause();audio.currentTime=0;}catch{}finally{audio.muted=false;}}));}catch{}}
 function success(){try{env.navigator?.vibrate?.(80);if(!context)return;const tone=context.createOscillator(),gain=context.createGain(),at=context.currentTime;tone.frequency.value=1100;gain.gain.setValueAtTime(.12,at);gain.gain.exponentialRampToValueAtTime(.001,at+.13);tone.connect(gain);gain.connect(context.destination);tone.start(at);tone.stop(at+.15);}catch{}}
 function speak(text){const key=text.startsWith('Bắt đầu')?'start':text.startsWith('Kết thúc')?'end':null;if(!key)return false;
  tail=tail.then(()=>new Promise(resolve=>{const audio=clips[key];if(!audio){onIssue('Trình duyệt chưa hỗ trợ phát âm thanh.');resolve();return;}let timer;const done=()=>{env.clearTimeout(timer);audio.onended=null;audio.onerror=null;resolve();};timer=env.setTimeout(done,5000);audio.currentTime=0;audio.onended=done;audio.onerror=()=>{onIssue('Chạm Nghe thử để bật tiếng thông báo.');done();};audio.play().catch(()=>{onIssue('Chạm Nghe thử để bật tiếng thông báo.');done();});}));return true;
 }
 function close(){for(const a of Object.values(clips))a.pause();context?.close()?.catch(()=>{});}
 return {prime,success,speak,close};
}
