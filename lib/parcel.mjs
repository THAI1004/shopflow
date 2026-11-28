export function parcelCode(input){
 const text=String(input||'').trim().toUpperCase();
 if(/^[A-Z0-9][A-Z0-9_-]{3,49}$/.test(text))return text;
 try{const value=JSON.parse(input);for(const key of ['tracking_number','tracking_no','tracking','waybill'])if(typeof value[key]==='string')return parcelCode(value[key]);}catch{}
 try{const url=new URL(input);for(const key of ['tracking_number','tracking_no','tracking','waybill'])if(url.searchParams.has(key))return parcelCode(url.searchParams.get(key));}catch{}
 throw Error('Mã QR chưa chứa mã vận đơn rõ ràng. Hãy đưa mã vạch vận đơn vào camera.');
}
export function recordingDay(at){return new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Ho_Chi_Minh',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(at));}
