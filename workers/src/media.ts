type User={sub:string;email?:string};
type AIService={run(model:string,input:Record<string,unknown>):Promise<any>};
type Bucket={put(key:string,value:ArrayBuffer|Uint8Array,options?:any):Promise<any>;get(key:string):Promise<any>};
type Env={DB:D1Database;AI?:AIService;MEDIA_BUCKET?:Bucket;MEDIA_VIDEO_ENABLED?:string;AI_AUDIO_TRANSCRIPTION_ENABLED?:string;MEDIA_RENDER_PRIMARY_URL?:string;MEDIA_RENDER_SECONDARY_URL?:string;MEDIA_RENDER_TOKEN?:string;REPLICATE_API_TOKEN?:string;REPLICATE_VIDEO_MODEL_VERSION?:string};
const json=(data:unknown,status:number,h:Headers)=>new Response(JSON.stringify(data),{status,headers:{"content-type":"application/json; charset=utf-8","cache-control":"no-store",...Object.fromEntries(h)}});
const stamp=()=>new Date().toISOString(),day=()=>stamp().slice(0,10),uid=()=>crypto.randomUUID();
const text=(v:unknown,n:number)=>typeof v==="string"?v.trim().slice(0,n):"";
const decode=(s:string)=>{if(!/^[A-Za-z0-9+/]*={0,2}$/.test(s)||s.length>6*1024*1024)throw new Error("invalid_image");const r=atob(s);return Uint8Array.from(r,c=>c.charCodeAt(0));};
async function outputBytes(out:any):Promise<Uint8Array|null>{if(out instanceof Uint8Array)return out;if(out instanceof ArrayBuffer)return new Uint8Array(out);if(out instanceof ReadableStream)return new Uint8Array(await new Response(out).arrayBuffer());if(out?.image instanceof Uint8Array)return out.image;if(typeof out?.image==="string")return decode(out.image);return null;}
async function reserve(env:Env,user:string,kind:"images"|"speech_chars",amount:number){
 const d=day(),t=stamp();
 await env.DB.prepare("INSERT INTO media_usage_daily(user_id,usage_date,"+kind+",updated_at) VALUES(?,?,?,?) ON CONFLICT(user_id,usage_date) DO UPDATE SET "+kind+"="+kind+"+excluded."+kind+",updated_at=excluded.updated_at").bind(user,d,amount,t).run();
 await env.DB.prepare("INSERT INTO media_global_usage_daily(usage_date,"+kind+",updated_at) VALUES(?,?,?) ON CONFLICT(usage_date) DO UPDATE SET "+kind+"="+kind+"+excluded."+kind+",updated_at=excluded.updated_at").bind(d,amount,t).run();
}
async function reserveVideo(env:Env,user:string){
 const d=day(),t=stamp(),u=await env.DB.prepare("INSERT INTO media_usage_daily(user_id,usage_date,videos,updated_at) VALUES(?,?,1,?) ON CONFLICT(user_id,usage_date) DO UPDATE SET videos=videos+1,updated_at=excluded.updated_at RETURNING videos").bind(user,d,t).first<any>();
 if(Number(u?.videos||0)>1){await env.DB.prepare("UPDATE media_usage_daily SET videos=MAX(0,videos-1),updated_at=? WHERE user_id=? AND usage_date=?").bind(t,user,d).run();throw Object.assign(new Error("user_video_daily_limit"),{status:429});}
 const g=await env.DB.prepare("INSERT INTO media_global_usage_daily(usage_date,videos,updated_at) VALUES(?,1,?) ON CONFLICT(usage_date) DO UPDATE SET videos=videos+1,updated_at=excluded.updated_at RETURNING videos").bind(d,t).first<any>();
 if(Number(g?.videos||0)>3){await env.DB.prepare("UPDATE media_global_usage_daily SET videos=MAX(0,videos-1),updated_at=? WHERE usage_date=?").bind(t,d).run();await env.DB.prepare("UPDATE media_usage_daily SET videos=MAX(0,videos-1),updated_at=? WHERE user_id=? AND usage_date=?").bind(t,user,d).run();throw Object.assign(new Error("global_video_daily_limit"),{status:429});}
}
async function releaseVideo(env:Env,user:string){const d=day(),t=stamp();await env.DB.prepare("UPDATE media_usage_daily SET videos=MAX(0,videos-1),updated_at=? WHERE user_id=? AND usage_date=?").bind(t,user,d).run();await env.DB.prepare("UPDATE media_global_usage_daily SET videos=MAX(0,videos-1),updated_at=? WHERE usage_date=?").bind(t,d).run();}
async function save(env:Env,user:string,job:string,kind:"image"|"audio"|"video",bytes:Uint8Array,mime:string,filename:string,prompt:string,model:string,meta:any){
 if(!env.MEDIA_BUCKET)throw Object.assign(new Error("media_storage_unavailable"),{status:503});
 const key="users/"+user+"/media/"+job+"/"+filename,asset=uid(),t=stamp();
 await env.MEDIA_BUCKET.put(key,bytes,{httpMetadata:{contentType:mime,cacheControl:"private, no-store"}});
 await env.DB.prepare("INSERT INTO media_assets(id,user_id,job_id,kind,filename,mime_type,size_bytes,storage_key,prompt,model,width,height,metadata_json,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)").bind(asset,user,job,kind,filename,mime,bytes.length,key,prompt,model,meta.width||null,meta.height||null,JSON.stringify(meta),t).run();
 await env.DB.prepare("UPDATE media_jobs SET status='succeeded',output_storage_key=?,updated_at=? WHERE id=? AND user_id=?").bind(key,t,job,user).run();
 return {id:asset,kind,filename,mime_type:mime,size_bytes:bytes.length,download_url:"/api/v1/media/assets/"+asset,created_at:t,metadata:meta};
}
async function job(env:Env,user:string,type:string,prompt:string,model:string,meta:any={},provider="cloudflare"){
 const id=uid(),t=stamp();await env.DB.prepare("INSERT INTO media_jobs(id,user_id,media_type,provider,model,prompt,status,result_json,created_at,updated_at) VALUES(?,?,?,?,?,?,'running',?,?,?)").bind(id,user,type,provider,model,prompt,JSON.stringify(meta),t,t).run();return id;
}

async function createReplicateVideo(env:Env,user:string,prompt:string,duration:number,aspect:string){
 if(!env.REPLICATE_API_TOKEN||!env.REPLICATE_VIDEO_MODEL_VERSION||!/^[a-f0-9]{64}$/i.test(env.REPLICATE_VIDEO_MODEL_VERSION))throw Object.assign(new Error("replicate_video_provider_not_configured"),{status:503});
 if(!env.MEDIA_BUCKET)throw Object.assign(new Error("media_storage_unavailable"),{status:503});
 await reserveVideo(env,user);
 const model=env.REPLICATE_VIDEO_MODEL_VERSION;let j="";
 try{
  j=await job(env,user,"video",prompt,model,{duration_seconds:duration,aspect_ratio:aspect},"replicate");
  const response=await fetch("https://api.replicate.com/v1/predictions",{method:"POST",headers:{"authorization":"Bearer "+env.REPLICATE_API_TOKEN,"content-type":"application/json","accept":"application/json"},body:JSON.stringify({version:model,input:{prompt,duration,aspect_ratio:aspect}}),redirect:"manual",signal:AbortSignal.timeout(15000)});
  const raw=await response.text();if(!response.ok||raw.length>20000)throw new Error("replicate_video_create_failed");const data:any=JSON.parse(raw);if(typeof data.id!=="string")throw new Error("replicate_prediction_id_missing");
  await env.DB.prepare("UPDATE media_jobs SET result_json=?,updated_at=? WHERE id=? AND user_id=?").bind(JSON.stringify({prediction_id:data.id,status:data.status||"starting",duration_seconds:duration}),stamp(),j,user).run();
  return {job_id:j,status:"running",provider:"replicate",prediction_id:data.id,quota:{user_daily_limit:1,global_daily_limit:3},notice:"Video generation uses an external paid provider and consumes provider credits."};
 }catch(e){if(j)await env.DB.prepare("UPDATE media_jobs SET status='failed',error_code=?,updated_at=? WHERE id=? AND user_id=?").bind(e instanceof Error?e.message.slice(0,80):"replicate_create_failed",stamp(),j,user).run();await releaseVideo(env,user);throw e}
}
async function refreshReplicateVideo(env:Env,user:string,row:any){
 if(!env.REPLICATE_API_TOKEN||!row.result_json)return null;let meta:any;try{meta=JSON.parse(row.result_json)}catch{return null}if(!meta.prediction_id)return null;
 const response=await fetch("https://api.replicate.com/v1/predictions/"+encodeURIComponent(meta.prediction_id),{headers:{authorization:"Bearer "+env.REPLICATE_API_TOKEN,accept:"application/json"},redirect:"manual",signal:AbortSignal.timeout(12000)});
 if(!response.ok)return {status:"running",detail:"Provider status temporarily unavailable"};
 const raw=await response.text();if(raw.length>30000)throw new Error("replicate_status_too_large");const data:any=JSON.parse(raw);
 if(data.status==="failed"||data.status==="canceled"){await env.DB.prepare("UPDATE media_jobs SET status='failed',error_code=?,result_json=?,updated_at=? WHERE id=? AND user_id=?").bind(String(data.error||data.status).slice(0,100),JSON.stringify({prediction_id:meta.prediction_id,status:data.status}),stamp(),row.id,user).run();return {status:"failed",error_code:String(data.error||data.status).slice(0,100)}}
 if(data.status!=="succeeded")return {status:"running",provider_status:data.status||"processing"};
 const output=Array.isArray(data.output)?data.output[0]:data.output;if(typeof output!=="string")throw new Error("replicate_video_output_missing");
 const u=new URL(output);if(u.protocol!=="https:"||!(u.hostname==="replicate.delivery"||u.hostname.endsWith(".replicate.delivery")))throw new Error("replicate_output_host_rejected");
 const file=await fetch(u,{redirect:"manual",signal:AbortSignal.timeout(30000)});if(!file.ok)throw new Error("replicate_video_download_failed");
 const mime=(file.headers.get("content-type")||"video/mp4").split(";")[0];if(!["video/mp4","video/webm","video/quicktime"].includes(mime))throw new Error("replicate_output_not_video");
 const declared=Number(file.headers.get("content-length")||0);if(declared>50*1024*1024)throw new Error("replicate_video_size_limit");const reader=file.body?.getReader();if(!reader)throw new Error("replicate_video_body_missing");const chunks:Uint8Array[]=[];let total=0;while(true){const part=await reader.read();if(part.done)break;total+=part.value.length;if(total>50*1024*1024){await reader.cancel();throw new Error("replicate_video_size_limit")}chunks.push(part.value)}const bytes=new Uint8Array(total);let offset=0;for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.length}if(!bytes.length)throw new Error("replicate_video_empty");
 const ext=mime==="video/webm"?"webm":mime==="video/quicktime"?"mov":"mp4",metaInput=JSON.parse(row.result_json||"{}");
 const asset=await save(env,user,row.id,"video",bytes,mime,"jopearl-video-"+row.id.slice(0,8)+"."+ext,row.prompt,row.model,{provider:"replicate",prediction_id:meta.prediction_id,duration_seconds:metaInput.duration_seconds||null});
 await env.DB.prepare("UPDATE media_jobs SET result_json=?,updated_at=? WHERE id=? AND user_id=?").bind(JSON.stringify({asset,provider:"replicate",prediction_id:meta.prediction_id}),stamp(),row.id,user).run();
 return {status:"succeeded",asset,provider:"replicate"};
}
function makePlan(prompt:string,format:string){
 const scenes=[{scene:1,seconds:3,role:"hook",visual:"Creator faces camera and introduces the problem",voiceover:"Stop scrolling if you want to know about "+prompt+".",caption:"Here's something worth knowing"},{scene:2,seconds:5,role:"demonstration",visual:"Close-up product demonstration with natural handheld movement",voiceover:"Let me show you what makes this product interesting and how it can help.",caption:"A closer look"},{scene:3,seconds:5,role:"benefit",visual:"Show a practical benefit in a realistic everyday setting",voiceover:"The best part is how simple it is to use in everyday life.",caption:"Made for everyday use"},{scene:4,seconds:4,role:"call_to_action",visual:"Creator returns to camera with a friendly invitation",voiceover:"Would you try it? Tell me what you think.",caption:"What do you think?"}];
 const script=scenes.map(s=>s.voiceover).join(" "),lines=script.split(/\s+/),chunks=[];for(let i=0;i<lines.length;i+=8)chunks.push(lines.slice(i,i+8).join(" "));
 let seconds=0;const srt=chunks.map((line,i)=>{const start=seconds;seconds+=Math.max(1.5,line.split(" ").length/2.6);const f=(n:number)=>{const h=Math.floor(n/3600),m=Math.floor(n%3600/60),s=Math.floor(n%60),ms=Math.round(n%1*1000);return [h,m,s].map(x=>String(x).padStart(2,"0")).join(":")+","+String(ms).padStart(3,"0")};return (i+1)+"\n"+f(start)+" --> "+f(seconds)+"\n"+line+"\n"}).join("\n");
 return {title:"UGC concept: "+prompt.slice(0,70),format,aspect_ratio:"9:16",platforms:["TikTok","Instagram Reels","YouTube Shorts"],estimated_duration_seconds:17,script,scenes,subtitles_srt:srt,production_notes:["Use genuine product footage or label AI-generated visuals.","Keep captions inside safe margins.","Disclose sponsorships and avoid fabricated personal testimonials."]};
}
async function usage(env:Env,user:string){
 const d=day(),r=await env.DB.prepare("SELECT images,speech_chars,videos FROM media_usage_daily WHERE user_id=? AND usage_date=?").bind(user,d).first<any>();
 const g=await env.DB.prepare("SELECT images,speech_chars,videos FROM media_global_usage_daily WHERE usage_date=?").bind(d).first<any>();
 return {date_utc:d,limits:{images_per_user:"unlimited",speech_characters_per_user:"unlimited",global_images:"unlimited",global_speech_characters:"unlimited",videos_per_user:1,global_videos:3},used:{images:r?.images||0,speech_characters:r?.speech_chars||0,videos:r?.videos||0,global_images:g?.images||0,global_speech_characters:g?.speech_chars||0,global_videos:g?.videos||0},remaining:null,reset:"00:00 UTC"};
}
async function generatePlan(env:Env,prompt:string,format:string){
 const fallback=makePlan(prompt,format);
 if(!env.AI)return fallback;
 try{
  const out=await env.AI.run("@cf/meta/llama-3.1-8b-instruct-fast",{messages:[
   {role:"system",content:"You are a UGC creative director. Produce a truthful short-form vertical video plan. Never invent product specifications, clinical results, guarantees, customer testimonials or first-person experiences. Return ONLY valid JSON with keys title,script,scenes. scenes must be exactly four objects with scene,seconds,role,visual,voiceover,caption."},
   {role:"user",content:"Create a "+format+" UGC video concept for this product or brief: "+prompt+". Use a strong hook, practical demonstration, benefits only when supported by the brief, and a clear call to action. Target 20-30 seconds. Output JSON only."}
  ],max_tokens:1200});
  const raw=String(out?.response||"").trim().replace(/^\u0060\u0060\u0060(?:json)?/i,"").replace(/\u0060\u0060\u0060$/,"");
  const data=JSON.parse(raw),scenes=Array.isArray(data.scenes)?data.scenes.slice(0,4):[];
  if(!data.script||scenes.length!==4||scenes.some((x:any)=>!x.visual||!x.voiceover))return fallback;
  const script=String(data.script).slice(0,5000),words=script.split(/\s+/),captions:string[]=[];
  for(let i=0;i<words.length;i+=8)captions.push(words.slice(i,i+8).join(" "));
  let seconds=0;const time=(n:number)=>{const h=Math.floor(n/3600),m=Math.floor(n%3600/60),s=Math.floor(n%60),ms=Math.round(n%1*1000);return [h,m,s].map(v=>String(v).padStart(2,"0")).join(":")+","+String(ms).padStart(3,"0")};
  const subtitles=captions.map((line,i)=>{const start=seconds;seconds+=Math.max(1.5,line.split(" ").length/2.6);return (i+1)+"\n"+time(start)+" --> "+time(seconds)+"\n"+line+"\n"}).join("\n");
  return {...fallback,title:String(data.title||fallback.title).slice(0,120),script,scenes:scenes.map((x:any,i:number)=>({scene:i+1,seconds:Math.max(2,Math.min(12,Number(x.seconds)||5)),role:String(x.role||["hook","demonstration","benefit","call_to_action"][i]).slice(0,40),visual:String(x.visual).slice(0,500),voiceover:String(x.voiceover).slice(0,500),caption:String(x.caption||"").slice(0,160)})),estimated_duration_seconds:scenes.reduce((n:number,x:any)=>n+Math.max(2,Math.min(12,Number(x.seconds)||5)),0),subtitles_srt:subtitles};
 }catch{return fallback}
}

export async function handleMediaApi(req:Request,env:Env,user:User,h:Headers):Promise<Response>{
 const path=new URL(req.url).pathname.replace(/^\/api\/v1\/media\/?/,"");
 await env.DB.prepare("INSERT INTO user_profiles(id,email,created_at) VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET email=excluded.email").bind(user.sub,user.email??null,stamp()).run();
 if(req.method==="GET"&&path==="renderer/status"){
  const check=async(base?:string)=>{if(!base)return {configured:false,healthy:false};try{const u=new URL(base);if(u.protocol!=="https:"||u.username||u.password)throw new Error("unsafe");const r=await fetch(new URL("/health",u),{signal:AbortSignal.timeout(3500)});return {configured:true,healthy:r.ok,status:r.status};}catch{return {configured:true,healthy:false};}};
  const [primary,secondary]=await Promise.all([check(env.MEDIA_RENDER_PRIMARY_URL),check(env.MEDIA_RENDER_SECONDARY_URL)]);
  return json({primary,secondary,failover_ready:secondary.configured&&secondary.healthy,automatic_failover:"on_render_transport_or_server_failure"},200,h);
 }
 if(req.method==="GET"&&path==="quota")return json(await usage(env,user.sub),200,h);

 const singleJob=path.match(/^jobs\/([0-9a-f-]{36})$/i);if(req.method==="GET"&&singleJob){const row=await env.DB.prepare("SELECT id,media_type,provider,model,prompt,status,error_code,result_json,created_at,updated_at FROM media_jobs WHERE id=? AND user_id=?").bind(singleJob[1],user.sub).first<any>();if(!row)return json({detail:"Media job not found"},404,h);let result=row.result_json?JSON.parse(row.result_json):null;if(row.provider==="replicate"&&row.status==="running"){try{const refreshed=await refreshReplicateVideo(env,user.sub,row);if(refreshed){result=refreshed;const fresh=await env.DB.prepare("SELECT status,error_code,updated_at FROM media_jobs WHERE id=? AND user_id=?").bind(row.id,user.sub).first<any>();row.status=fresh?.status||row.status;row.error_code=fresh?.error_code||null;row.updated_at=fresh?.updated_at||row.updated_at;}}catch(e){return json({detail:e instanceof Error?e.message:"Video provider polling failed"},502,h)}}return json({...row,result},200,h);}
 if(req.method==="GET"&&path==="jobs"){const r=await env.DB.prepare("SELECT id,media_type,provider,model,prompt,status,error_code,result_json,created_at,updated_at FROM media_jobs WHERE user_id=? ORDER BY created_at DESC").bind(user.sub).all<any>();return json({items:(r.results||[]).map((x:any)=>({...x,result:x.result_json?JSON.parse(x.result_json):null}))},200,h);}
 if(req.method==="GET"&&path==="library"){const r=await env.DB.prepare("SELECT id,job_id,kind,filename,mime_type,size_bytes,prompt,model,width,height,metadata_json,created_at FROM media_assets WHERE user_id=? ORDER BY created_at DESC").bind(user.sub).all<any>();return json({items:(r.results||[]).map((x:any)=>({...x,metadata:JSON.parse(x.metadata_json),download_url:"/api/v1/media/assets/"+x.id}))},200,h);}
 const match=/^assets\/([0-9a-f-]{36})$/.exec(path);
 if(req.method==="GET"&&match){const a=await env.DB.prepare("SELECT storage_key,mime_type,filename FROM media_assets WHERE id=? AND user_id=?").bind(match[1],user.sub).first<any>();if(!a)return json({detail:"Media asset not found"},404,h);if(!env.MEDIA_BUCKET)return json({detail:"Media storage is not configured"},503,h);const obj=await env.MEDIA_BUCKET.get(a.storage_key);if(!obj)return json({detail:"Media object missing"},404,h);const headers=new Headers(h);headers.set("content-type",a.mime_type);headers.set("content-disposition",'attachment; filename="'+a.filename.replace(/[^a-zA-Z0-9._-]/g,"_")+'"');return new Response(obj.body,{headers});}
 if(req.method!=="POST")return json({detail:"Method not allowed"},405,h);
 let b:any;try{if(Number(req.headers.get("content-length")||0)>7*1024*1024)return json({detail:"Request too large"},413,h);b=await req.json();}catch{return json({detail:"Invalid JSON"},400,h);}
 if(path==="ocr"||path==="renderer/ocr"){
  if(!env.MEDIA_RENDER_TOKEN||(!env.MEDIA_RENDER_PRIMARY_URL&&!env.MEDIA_RENDER_SECONDARY_URL))return json({detail:"No authenticated OCR service is configured."},503,h);
  const source=text(b.source_url,4096),u=(()=>{try{return new URL(source)}catch{return null}})();if(!u||u.protocol!=="https:"||u.username||u.password||u.port&&u.port!=="443")return json({detail:"source_url must be an HTTPS signed document URL."},422,h);
  const targets=[env.MEDIA_RENDER_PRIMARY_URL,env.MEDIA_RENDER_SECONDARY_URL].filter(Boolean) as string[];let result:any=null,lastError="ocr_unavailable",selected="";
  for(let i=0;i<targets.length;i++){try{const endpoint=new URL("/v1/ocr",targets[i]!);if(endpoint.protocol!=="https:"||endpoint.username||endpoint.password)throw Error("unsafe_renderer_url");const response=await fetch(endpoint,{method:"POST",headers:{"authorization":"Bearer "+env.MEDIA_RENDER_TOKEN,"content-type":"application/json"},body:JSON.stringify({source_url:source,max_pages:Math.max(1,Math.min(12,Number(b.max_pages)||8))}),signal:AbortSignal.timeout(150000)});const raw=await response.text();let data:any;try{data=JSON.parse(raw)}catch{data={detail:"invalid_ocr_response"}}if(response.ok&&data.status==="succeeded"){result=data;selected=i===0?"primary":"secondary";break;}lastError=String(data.detail||"ocr_http_"+response.status).slice(0,100);if(response.status<500)break;}catch(e){lastError=e instanceof Error?e.message:"ocr_transport_error";}}
  if(!result)return json({detail:"OCR service unavailable.",error_code:lastError},503,h);
  return json({status:"succeeded",text:text(result.text,40000),pages_processed:Number(result.pages_processed)||0,engine:"tesseract-ocr",renderer:selected},200,h);
 }
 if(path==="transcribe-video"){
  if(env.AI_AUDIO_TRANSCRIPTION_ENABLED!=="true"||!env.AI)return json({detail:"Video transcription is disabled or Workers AI is unavailable."},503,h);
  if(!env.MEDIA_RENDER_TOKEN||(!env.MEDIA_RENDER_PRIMARY_URL&&!env.MEDIA_RENDER_SECONDARY_URL))return json({detail:"No authenticated media extraction worker is configured."},503,h);
  const source=text(b.source_url,4096),u=(()=>{try{return new URL(source)}catch{return null}})();if(!u||u.protocol!=="https:"||u.username||u.password||u.port&&u.port!=="443")return json({detail:"source_url must be an HTTPS signed media URL."},422,h);
  const duration=Math.max(1,Math.min(120,Number(b.duration_seconds)||120)),targets=[env.MEDIA_RENDER_PRIMARY_URL,env.MEDIA_RENDER_SECONDARY_URL].filter(Boolean) as string[];let audio="",lastError="audio_extract_unavailable",renderer="";
  for(let i=0;i<targets.length;i++){try{const endpoint=new URL("/v1/extract-audio",targets[i]!);if(endpoint.protocol!=="https:"||endpoint.username||endpoint.password)throw Error("unsafe_renderer_url");const response=await fetch(endpoint,{method:"POST",headers:{"authorization":"Bearer "+env.MEDIA_RENDER_TOKEN,"content-type":"application/json"},body:JSON.stringify({source_url:source,duration_seconds:duration}),signal:AbortSignal.timeout(120000)});const raw=await response.text();if(raw.length>3*1024*1024)throw Error("audio_extract_response_too_large");let data:any;try{data=JSON.parse(raw)}catch{data={detail:"invalid_audio_extract_response"}}if(response.ok&&data.status==="succeeded"&&typeof data.audio_base64==="string"){audio=data.audio_base64;renderer=i===0?"primary":"secondary";break;}lastError=String(data.detail||"audio_extract_http_"+response.status).slice(0,100);if(response.status<500)break;}catch(e){lastError=e instanceof Error?e.message:"audio_extract_transport_error";}}
  if(!audio)return json({detail:"Unable to extract audio from the supplied video.",error_code:lastError},503,h);
  const model="@cf/openai/whisper-large-v3-turbo",jobId=await job(env,user.sub,"audio","Video audio transcription",model,{duration_seconds:duration,renderer});
  try{const out=await env.AI.run(model,{audio,task:"transcribe",vad_filter:true}),transcript=text(out?.text,30000);if(!transcript)throw Error("transcription_empty_response");const result={text:transcript,language:out?.transcription_info?.language||null,word_count:Number(out?.word_count)||transcript.split(/\s+/).length,model,renderer,duration_limit_seconds:duration};await env.DB.prepare("UPDATE media_jobs SET status='succeeded',result_json=?,updated_at=? WHERE id=? AND user_id=?").bind(JSON.stringify(result),stamp(),jobId,user.sub).run();return json({status:"succeeded",job_id:jobId,...result},200,h);}catch(e){const message=e instanceof Error?e.message:"video_transcription_failed";await env.DB.prepare("UPDATE media_jobs SET status='failed',error_code=?,updated_at=? WHERE id=? AND user_id=?").bind(message.slice(0,80),stamp(),jobId,user.sub).run();return json({detail:message,job_id:jobId},502,h);}
 }
 if(path==="render"||path==="renderer/render"){
  if(env.MEDIA_VIDEO_ENABLED!=="true")return json({detail:"FFmpeg rendering is disabled by configuration."},403,h);
  if(!env.MEDIA_RENDER_TOKEN||(!env.MEDIA_RENDER_PRIMARY_URL&&!env.MEDIA_RENDER_SECONDARY_URL))return json({detail:"No authenticated render service is configured."},503,h);
  const source=text(b.source_url,4096),u=(()=>{try{return new URL(source)}catch{return null}})();
  if(!u||u.protocol!=="https:"||u.username||u.password||u.port&&u.port!=="443")return json({detail:"source_url must be an HTTPS signed media URL."},422,h);
  const duration=Math.max(1,Math.min(120,Number(b.duration_seconds)||30)),width=Math.max(320,Math.min(1920,Number(b.width)||1280)),height=Math.max(240,Math.min(1080,Number(b.height)||720));
  const jobId=await job(env,user.sub,"video","FFmpeg transcode","jopearl-ffmpeg-renderer");
  const outputKey="users/"+user.sub.replace(/[^a-zA-Z0-9_-]/g,"_")+"/renders/"+jobId+".mp4";
  const payload={source_url:source,output_key:outputKey,duration_seconds:duration,width,height};
  const targets=[env.MEDIA_RENDER_PRIMARY_URL,env.MEDIA_RENDER_SECONDARY_URL].filter(Boolean) as string[];
  let result:any=null,selected="",lastError="renderer_unavailable";
  for(let i=0;i<targets.length;i++){
   const base=targets[i]!;
   try{
    const endpoint=new URL("/v1/render",base);
    if(endpoint.protocol!=="https:"||endpoint.username||endpoint.password)throw new Error("unsafe_renderer_url");
    const response=await fetch(endpoint,{method:"POST",headers:{"authorization":"Bearer "+env.MEDIA_RENDER_TOKEN,"content-type":"application/json"},body:JSON.stringify(payload),signal:AbortSignal.timeout(210000)});
    const raw=await response.text();let data:any;try{data=JSON.parse(raw)}catch{data={detail:"invalid_renderer_response"}}
    if(response.ok&&data.status==="succeeded"){result=data;selected=i===0?"primary":"secondary";break;}
    lastError=String(data.detail||"renderer_http_"+response.status).slice(0,100);
    if(response.status<500)break;
   }catch(e){lastError=e instanceof Error?e.message:"renderer_transport_error";}
  }
  if(!result){await env.DB.prepare("UPDATE media_jobs SET status='failed',error_code=?,updated_at=? WHERE id=? AND user_id=?").bind(lastError.slice(0,80),stamp(),jobId,user.sub).run();return json({detail:"Both configured render attempts failed or the request was rejected.",job_id:jobId,error_code:lastError},503,h);}
  const assetId=uid(),filename="jopearl-render-"+jobId.slice(0,8)+".mp4";
  await env.DB.prepare("INSERT INTO media_assets(id,user_id,job_id,kind,filename,mime_type,size_bytes,storage_key,prompt,model,width,height,metadata_json,created_at) VALUES(?,?,?,'video',?,'video/mp4',?,?,?,?,?,?,?,?)").bind(assetId,user.sub,jobId,filename,Number(result.size_bytes)||0,outputKey,"FFmpeg render","jopearl-ffmpeg-renderer",width,height,JSON.stringify({renderer:selected,duration_seconds:duration}),stamp()).run();
  const asset={id:assetId,job_id:jobId,kind:"video",filename,mime_type:"video/mp4",size_bytes:Number(result.size_bytes)||0,download_url:"/api/v1/media/assets/"+assetId};
  await env.DB.prepare("UPDATE media_jobs SET status='succeeded',result_json=?,updated_at=? WHERE id=? AND user_id=?").bind(JSON.stringify({asset,renderer:selected,output_key:outputKey}),stamp(),jobId,user.sub).run();
  return json({status:"succeeded",job_id:jobId,asset,renderer:selected,failover_used:selected==="secondary"},201,h);
 }
 if(path==="ugc/plan"){const p=text(b.prompt,5000);if(p.length<8)return json({detail:"Describe the product or idea in at least 8 characters."},422,h);const result=await generatePlan(env,p,["review","testimonial","unboxing","how_to","product_demo","ad"].includes(b.format)?b.format:"product_demo"),j=await job(env,user.sub,"video",p,"jp-alpha-ugc-storyboard");await env.DB.prepare("UPDATE media_jobs SET status='succeeded',result_json=?,updated_at=? WHERE id=?").bind(JSON.stringify(result),stamp(),j).run();return json({job_id:j,status:"succeeded",kind:"storyboard",result,notice:"Storyboard and subtitle package only; no MP4 has been rendered."},201,h);}
 if(path==="generate/image"){
 const p=text(b.prompt,8000);if(p.length<8)return json({detail:"Image prompt must contain at least 8 characters."},422,h);if(!env.AI)return json({detail:"Cloudflare AI binding is not configured."},503,h);
 const source=text(b.source_image,5_500_000);if(source&&!source.startsWith("data:image/"))return json({detail:"Source image must be a data:image attachment."},422,h);
 const ratios:any={"1:1":[1024,1024],"4:5":[832,1040],"9:16":[576,1024],"16:9":[1024,576],"3:2":[1024,682]},ratio=text(b.aspect_ratio,8)||"1:1",size=ratios[ratio]||ratios["1:1"];
 const model=source||ratio!=="1:1"?"@cf/black-forest-labs/flux-2-klein-4b":"@cf/black-forest-labs/flux-1-schnell",j=await job(env,user.sub,"image",p,model,{style:text(b.style,500),edited:!!source,aspect_ratio:ratio});
 try{
  await reserve(env,user.sub,"images",1);
  const prompt=p+(b.style?", visual style: "+text(b.style,500):"")+". Professional high-quality composition.";
  let out:any;
  if(model.includes("flux-2-klein")){
   const form=new FormData();form.set("prompt",prompt);form.set("width",String(size[0]));form.set("height",String(size[1]));
   if(source){const encoded=source.slice(source.indexOf(",")+1),bytes=decode(encoded),mime=source.slice(5,source.indexOf(";"))||"image/jpeg";if(bytes.length>4*1024*1024)throw new Error("source_image_too_large");form.set("input_image_0",new Blob([bytes as any],{type:mime}),"source-image");}
   const serialized=new Response(form),contentType=serialized.headers.get("content-type");if(!serialized.body||!contentType)throw new Error("multipart_unavailable");
   out=await env.AI.run(model,{multipart:{body:serialized.body,contentType}});
  }else out=await env.AI.run(model,{prompt,width:size[0],height:size[1],num_steps:4});
  const bytes=await outputBytes(out);if(!bytes||bytes.length<100)throw new Error("empty_image_result");
  const asset=await save(env,user.sub,j,"image",bytes,"image/png","jopearl-"+j.slice(0,8)+".png",p,model,{width:size[0],height:size[1],aspect_ratio:ratio,style:text(b.style,500),edited:!!source});
  return json({job_id:j,status:"succeeded",asset,quota:await usage(env,user.sub)},201,h);
 }catch(e){await env.DB.prepare("UPDATE media_jobs SET status='failed',error_code=?,updated_at=? WHERE id=?").bind(e instanceof Error?e.message.slice(0,80):"failed",stamp(),j).run();throw e;}
 }
 if(path==="generate/speech"){const p=text(b.text,2000);if(p.length<2)return json({detail:"Narration text is required."},422,h);if(!env.AI)return json({detail:"Cloudflare AI binding is not configured."},503,h);const model="@cf/deepgram/aura-2-en",j=await job(env,user.sub,"speech",p,model);try{await reserve(env,user.sub,"speech_chars",p.length);const out=await env.AI.run(model,{text:p,speaker:text(b.speaker,40)||"luna",encoding:"mp3"});const raw=out?.audio||out,bytes=raw instanceof Uint8Array?raw:typeof raw==="string"?decode(raw):raw instanceof ArrayBuffer?new Uint8Array(raw):null;if(!bytes||bytes.length<100)throw new Error("empty_speech_result");const asset=await save(env,user.sub,j,"audio",bytes,"audio/mpeg","jopearl-narration-"+j.slice(0,8)+".mp3",p,model,{characters:p.length});return json({job_id:j,status:"succeeded",asset,quota:await usage(env,user.sub),notice:"Speech synthesis is metered by Cloudflare; No app-imposed daily character quota; Cloudflare account allocation and model limits still apply."},201,h);}catch(e){await env.DB.prepare("UPDATE media_jobs SET status='failed',error_code=?,updated_at=? WHERE id=?").bind(e instanceof Error?e.message.slice(0,80):"failed",stamp(),j).run();throw e;}}
 if(path==="generate/video"){if(env.MEDIA_VIDEO_ENABLED!=="true")return json({detail:"Video generation is disabled. Enable only after reviewing provider costs."},403,h);const p=text(b.prompt,5000);if(p.length<8)return json({detail:"Video prompt must contain at least 8 characters."},422,h);const aspect=["16:9","9:16","1:1"].includes(text(b.aspect_ratio,8))?text(b.aspect_ratio,8):"16:9",duration=Math.max(3,Math.min(10,Number(b.duration_seconds)||5));try{return json(await createReplicateVideo(env,user.sub,p,duration,aspect),202,h)}catch(e){const message=e instanceof Error?e.message:"Video generation failed";const status=e&&typeof e==="object"&&"status"in e?Number((e as any).status):502;return json({detail:message},[429,503].includes(status)?status:502,h)}}
 return json({detail:"Not found"},404,h);
}
