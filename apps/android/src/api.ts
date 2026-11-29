
export type MediaQuota = {date_utc:string;limits:{images_per_user:number;speech_characters_per_user:number;global_images:number;global_speech_characters:number};used:{images:number;speech_characters:number;global_images:number;global_speech_characters:number};remaining:{images:number;speech_characters:number};reset:string};
export type MediaAsset = {id:string;kind:string;filename:string;mime_type:string;size_bytes:number;download_url:string;created_at:string;metadata?:Record<string,unknown>};
export async function getMediaQuota(token:string){return (await request<MediaQuota>(token,"/media/quota"))!;}
export async function listMediaLibrary(token:string){const r=await request<{items:MediaAsset[]}>(token,"/media/library");return r?.items??[];}
export async function listMediaJobs(token:string){const r=await request<{items:any[]}>(token,"/media/jobs");return r?.items??[];}
export async function generateMediaImage(token:string,data:{prompt:string;style?:string;aspect_ratio?:string;source_image?:string;strength?:number}){return (await request<{job_id:string;status:string;asset:MediaAsset;quota:MediaQuota}>(token,"/media/generate/image",{method:"POST",body:JSON.stringify(data)},120000))!;}
export async function generateMediaSpeech(token:string,data:{text:string;speaker?:string}){return (await request<{job_id:string;status:string;asset:MediaAsset;quota:MediaQuota;notice:string}>(token,"/media/generate/speech",{method:"POST",body:JSON.stringify(data)},120000))!;}
export async function createUgcPlan(token:string,data:{prompt:string;format?:string}){return (await request<{job_id:string;status:string;kind:string;result:any;notice:string}>(token,"/media/ugc/plan",{method:"POST",body:JSON.stringify(data)},30000))!;}
