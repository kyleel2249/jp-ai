import os, re, secrets, subprocess, tempfile, threading, time
from pathlib import Path
from urllib.parse import urlparse
import boto3, requests
from fastapi import FastAPI, Header, HTTPException
from pydantic import BaseModel, Field

app=FastAPI(title="Jopearl isolated FFmpeg renderer",version="1.0.0")
TOKEN=os.environ.get("RENDERER_BEARER_TOKEN","")
BUCKET=os.environ.get("R2_BUCKET","")
ENDPOINT=os.environ.get("R2_ENDPOINT","")
ACCESS=os.environ.get("R2_ACCESS_KEY_ID","")
SECRET=os.environ.get("R2_SECRET_ACCESS_KEY","")
ALLOWED=set(x.strip().lower() for x in os.environ.get("ALLOWED_SOURCE_HOSTS","").split(",") if x.strip())
MAX_BYTES=int(os.environ.get("MAX_INPUT_BYTES","104857600"))
MAX_SECONDS=int(os.environ.get("MAX_DURATION_SECONDS","120"))
slots=threading.BoundedSemaphore(1)

class RenderRequest(BaseModel):
    source_url:str=Field(min_length=12,max_length=4096)
    output_key:str=Field(pattern=r"^[a-zA-Z0-9/_-]{1,180}$")
    duration_seconds:int=Field(default=30,ge=1,le=120)
    width:int=Field(default=1280,ge=320,le=1920)
    height:int=Field(default=720,ge=240,le=1080)

def authorized(value:str):
    if not TOKEN or not secrets.compare_digest(value.removeprefix("Bearer "),TOKEN):
        raise HTTPException(401,"unauthorized")

def source_allowed(raw:str):
    u=urlparse(raw)
    host=(u.hostname or "").lower()
    if u.scheme!="https" or not host or u.username or u.password or u.port not in (None,443):
        raise HTTPException(422,"source_url_must_be_https")
    if not any(host==d or host.endswith("."+d) for d in ALLOWED):
        raise HTTPException(422,"source_host_not_allowlisted")
    return u

@app.get("/health")
def health():
    return {"status":"ok","service":"jopearl-media-renderer","ffmpeg":subprocess.run(["ffmpeg","-version"],capture_output=True,text=True,timeout=3).returncode==0}

@app.post("/v1/render")
def render(body:RenderRequest,authorization:str=Header(default="")):
    authorized(authorization)
    if not all((BUCKET,ENDPOINT,ACCESS,SECRET,ALLOWED)): raise HTTPException(503,"renderer_storage_or_allowlist_unconfigured")
    source_allowed(body.source_url)
    if not slots.acquire(blocking=False): raise HTTPException(429,"renderer_busy")
    try:
        with tempfile.TemporaryDirectory(prefix="jp-render-") as tmp:
            src=Path(tmp)/"input.media"; dst=Path(tmp)/"output.mp4"
            try:
                with requests.get(body.source_url,stream=True,timeout=(5,25),allow_redirects=False) as response:
                    if response.status_code!=200: raise HTTPException(502,"source_download_failed")
                    length=int(response.headers.get("content-length","0") or 0)
                    if length>MAX_BYTES: raise HTTPException(413,"source_too_large")
                    total=0
                    with src.open("wb") as out:
                        for chunk in response.iter_content(1024*1024):
                            if not chunk: continue
                            total+=len(chunk)
                            if total>MAX_BYTES: raise HTTPException(413,"source_too_large")
                            out.write(chunk)
            except requests.RequestException: raise HTTPException(502,"source_fetch_unavailable")
            duration=min(body.duration_seconds,MAX_SECONDS)
            cmd=["ffmpeg","-nostdin","-hide_banner","-loglevel","error","-y","-i",str(src),"-t",str(duration),"-vf",f"scale={body.width}:{body.height}:force_original_aspect_ratio=decrease,pad={body.width}:{body.height}:(ow-iw)/2:(oh-ih)/2","-c:v","libx264","-preset","veryfast","-crf","24","-pix_fmt","yuv420p","-c:a","aac","-b:a","128k","-movflags","+faststart","-f","mp4",str(dst)]
            try: subprocess.run(cmd,check=True,capture_output=True,timeout=180)
            except subprocess.TimeoutExpired: raise HTTPException(504,"render_timeout")
            except subprocess.CalledProcessError: raise HTTPException(422,"ffmpeg_rejected_media")
            size=dst.stat().st_size
            if not size or size>MAX_BYTES*2: raise HTTPException(413,"rendered_output_limit")
            s3=boto3.client("s3",endpoint_url=ENDPOINT,aws_access_key_id=ACCESS,aws_secret_access_key=SECRET,region_name="auto")
            s3.upload_file(str(dst),BUCKET,body.output_key,ExtraArgs={"ContentType":"video/mp4","CacheControl":"private, no-store"})
            return {"status":"succeeded","output_key":body.output_key,"mime_type":"video/mp4","size_bytes":size,"duration_limit_seconds":duration}
    finally: slots.release()

class OCRRequest(BaseModel):
    source_url:str=Field(min_length=12,max_length=4096)
    max_pages:int=Field(default=8,ge=1,le=12)

@app.post("/v1/ocr")
def ocr(body:OCRRequest,authorization:str=Header(default="")):
    authorized(authorization)
    if not ALLOWED: raise HTTPException(503,"ocr_source_allowlist_unconfigured")
    source_allowed(body.source_url)
    if not slots.acquire(blocking=False): raise HTTPException(429,"renderer_busy")
    try:
        with tempfile.TemporaryDirectory(prefix="jp-ocr-") as tmp:
            src=Path(tmp)/"input"
            try:
                with requests.get(body.source_url,stream=True,timeout=(5,25),allow_redirects=False) as response:
                    if response.status_code!=200: raise HTTPException(502,"source_download_failed")
                    if int(response.headers.get("content-length","0") or 0)>MAX_BYTES: raise HTTPException(413,"source_too_large")
                    total=0
                    with src.open("wb") as out:
                        for chunk in response.iter_content(1024*1024):
                            if not chunk: continue
                            total+=len(chunk)
                            if total>MAX_BYTES: raise HTTPException(413,"source_too_large")
                            out.write(chunk)
            except requests.RequestException: raise HTTPException(502,"source_fetch_unavailable")
            with src.open("rb") as sample: is_pdf=sample.read(5)==b"%PDF-"
            pages=[]
            if is_pdf:
                info=subprocess.run(["pdfinfo",str(src)],capture_output=True,text=True,timeout=10,check=True).stdout
                match=re.search(r"^Pages:\s+(\d+)",info,re.M)
                count=int(match.group(1)) if match else 0
                if count<1: raise HTTPException(422,"pdf_page_count_unavailable")
                if count>body.max_pages: raise HTTPException(413,"pdf_page_limit_exceeded")
                subprocess.run(["pdftoppm","-f","1","-l",str(body.max_pages),"-r","150","-png",str(src),str(Path(tmp)/"page")],capture_output=True,timeout=90,check=True)
                pages=sorted(Path(tmp).glob("page-*.png"))
            else: pages=[src]
            output=[]
            for index,page in enumerate(pages,1):
                try:
                    text=subprocess.run(["tesseract",str(page),"stdout","-l","eng","--psm","3"],capture_output=True,text=True,timeout=25,check=True).stdout
                except subprocess.TimeoutExpired: raise HTTPException(504,"ocr_timeout")
                output.append(f"[Page {index}]\n"+text[:12000])
            return {"status":"succeeded","pages_processed":len(pages),"text":"\n\n".join(output)[:40000],"engine":"tesseract-ocr"}
    finally: slots.release()

class ExtractAudioRequest(BaseModel):
    source_url:str=Field(min_length=12,max_length=4096)
    duration_seconds:int=Field(default=120,ge=1,le=120)

@app.post("/v1/extract-audio")
def extract_audio(body:ExtractAudioRequest,authorization:str=Header(default="")):
    authorized(authorization)
    if not ALLOWED: raise HTTPException(503,"audio_source_allowlist_unconfigured")
    source_allowed(body.source_url)
    if not slots.acquire(blocking=False): raise HTTPException(429,"renderer_busy")
    try:
        with tempfile.TemporaryDirectory(prefix="jp-audio-") as tmp:
            src=Path(tmp)/"input.media";dst=Path(tmp)/"audio.mp3"
            try:
                with requests.get(body.source_url,stream=True,timeout=(5,25),allow_redirects=False) as response:
                    if response.status_code!=200: raise HTTPException(502,"source_download_failed")
                    if int(response.headers.get("content-length","0") or 0)>MAX_BYTES: raise HTTPException(413,"source_too_large")
                    total=0
                    with src.open("wb") as out:
                        for chunk in response.iter_content(1024*1024):
                            if not chunk: continue
                            total+=len(chunk)
                            if total>MAX_BYTES: raise HTTPException(413,"source_too_large")
                            out.write(chunk)
            except requests.RequestException: raise HTTPException(502,"source_fetch_unavailable")
            try:
                subprocess.run(["ffmpeg","-nostdin","-hide_banner","-loglevel","error","-y","-i",str(src),"-vn","-t",str(body.duration_seconds),"-ac","1","-ar","16000","-b:a","48k","-f","mp3",str(dst)],capture_output=True,timeout=90,check=True)
            except subprocess.TimeoutExpired: raise HTTPException(504,"audio_extract_timeout")
            except subprocess.CalledProcessError: raise HTTPException(422,"audio_extract_failed")
            audio=dst.read_bytes()
            if not audio or len(audio)>2*1024*1024: raise HTTPException(413,"audio_extract_size_limit")
            import base64
            return {"status":"succeeded","audio_base64":base64.b64encode(audio).decode("ascii"),"mime_type":"audio/mpeg","duration_limit_seconds":body.duration_seconds,"size_bytes":len(audio)}
    finally: slots.release()

class OCRUploadRequest(BaseModel):
    filename:str=Field(min_length=1,max_length=180)
    mime_type:str=Field(min_length=3,max_length=100)
    data_base64:str=Field(min_length=16,max_length=12000000)
    max_pages:int=Field(default=8,ge=1,le=12)

@app.post("/v1/ocr/upload")
def ocr_upload(body:OCRUploadRequest,authorization:str=Header(default="")):
    authorized(authorization)
    if not slots.acquire(blocking=False): raise HTTPException(429,"renderer_busy")
    try:
        import base64
        try: raw=base64.b64decode(body.data_base64,validate=True)
        except Exception: raise HTTPException(422,"invalid_base64_document")
        if not raw or len(raw)>8*1024*1024: raise HTTPException(413,"ocr_upload_size_limit")
        is_pdf=raw[:5]==b"%PDF-"
        if not is_pdf and body.mime_type not in ("image/jpeg","image/png","image/webp"): raise HTTPException(422,"unsupported_ocr_upload_type")
        with tempfile.TemporaryDirectory(prefix="jp-ocr-upload-") as tmp:
            src=Path(tmp)/("input.pdf" if is_pdf else "input.img")
            src.write_bytes(raw)
            if is_pdf:
                info=subprocess.run(["pdfinfo",str(src)],capture_output=True,text=True,timeout=10,check=True).stdout
                match=re.search(r"^Pages:\s+(\d+)",info,re.M);count=int(match.group(1)) if match else 0
                if count<1: raise HTTPException(422,"pdf_page_count_unavailable")
                if count>body.max_pages: raise HTTPException(413,"pdf_page_limit_exceeded")
                subprocess.run(["pdftoppm","-f","1","-l",str(body.max_pages),"-r","150","-png",str(src),str(Path(tmp)/"page")],capture_output=True,timeout=90,check=True)
                pages=sorted(Path(tmp).glob("page-*.png"))
            else: pages=[src]
            output=[]
            for index,page in enumerate(pages,1):
                try: text=subprocess.run(["tesseract",str(page),"stdout","-l","eng","--psm","3"],capture_output=True,text=True,timeout=25,check=True).stdout
                except subprocess.TimeoutExpired: raise HTTPException(504,"ocr_timeout")
                output.append(f"[Page {index}]\n"+text[:12000])
            return {"status":"succeeded","pages_processed":len(pages),"text":"\n\n".join(output)[:40000],"engine":"tesseract-ocr"}
    finally: slots.release()

class ExtractAudioUploadRequest(BaseModel):
    filename:str=Field(min_length=1,max_length=180)
    mime_type:str=Field(min_length=3,max_length=100)
    data_base64:str=Field(min_length=16,max_length=12000000)
    duration_seconds:int=Field(default=120,ge=1,le=120)

@app.post("/v1/extract-audio/upload")
def extract_audio_upload(body:ExtractAudioUploadRequest,authorization:str=Header(default="")):
    authorized(authorization)
    if not slots.acquire(blocking=False): raise HTTPException(429,"renderer_busy")
    try:
        import base64
        try: raw=base64.b64decode(body.data_base64,validate=True)
        except Exception: raise HTTPException(422,"invalid_base64_media")
        if not raw or len(raw)>8*1024*1024: raise HTTPException(413,"video_upload_size_limit")
        if body.mime_type not in ("video/mp4","video/webm","video/quicktime","video/x-matroska"): raise HTTPException(422,"unsupported_video_type")
        with tempfile.TemporaryDirectory(prefix="jp-video-audio-") as tmp:
            src=Path(tmp)/"input.media";dst=Path(tmp)/"audio.mp3";src.write_bytes(raw)
            try: subprocess.run(["ffmpeg","-nostdin","-hide_banner","-loglevel","error","-y","-i",str(src),"-vn","-t",str(body.duration_seconds),"-ac","1","-ar","16000","-b:a","48k","-f","mp3",str(dst)],capture_output=True,timeout=90,check=True)
            except subprocess.TimeoutExpired: raise HTTPException(504,"audio_extract_timeout")
            except subprocess.CalledProcessError: raise HTTPException(422,"audio_extract_failed")
            audio=dst.read_bytes()
            if not audio or len(audio)>2*1024*1024: raise HTTPException(413,"audio_extract_size_limit")
            return {"status":"succeeded","audio_base64":base64.b64encode(audio).decode("ascii"),"mime_type":"audio/mpeg","duration_limit_seconds":body.duration_seconds,"size_bytes":len(audio)}
    finally: slots.release()
