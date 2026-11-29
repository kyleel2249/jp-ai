const MAX_ARCHIVE_ENTRIES=200;
const MAX_ENTRY_BYTES=8*1024*1024;
const MAX_TOTAL_BYTES=20*1024*1024;
const decoder=new TextDecoder("utf-8");
function xmlText(value:string){return value.replace(/<[^>]+>/g," ").replace(/&lt;/g,"<").replace(/&gt;/g,">").replace(/&amp;/g,"&").replace(/&quot;/g,'"').replace(/&apos;/g,"'").replace(/&#(\d+);/g,(_,n)=>String.fromCodePoint(Number(n))).replace(/&#x([0-9a-f]+);/gi,(_,n)=>String.fromCodePoint(parseInt(n,16))).replace(/\s+/g," ").trim();}
function textTags(xml:string,tag:string){const out:string[]=[];const re=new RegExp("<"+tag+"(?:\\s[^>]*)?>([\\s\\S]*?)<\\/"+tag+">","gi");let m;while((m=re.exec(xml)))out.push(xmlText(m[1]));return out.filter(Boolean);}
async function inflateRaw(data:Uint8Array):Promise<Uint8Array>{
 const buffer=data.buffer.slice(data.byteOffset,data.byteOffset+data.byteLength) as ArrayBuffer;
 const stream=new Blob([buffer]).stream().pipeThrough(new DecompressionStream("deflate-raw" as any));
 const result=new Uint8Array(await new Response(stream).arrayBuffer());
 if(result.byteLength>MAX_ENTRY_BYTES)throw new Error("document_uncompressed_limit");
 return result;
}
async function unzip(bytes:Uint8Array):Promise<Map<string,Uint8Array>>{
 if(bytes.byteLength<22)throw new Error("invalid_office_archive");
 const view=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
 let eocd=-1;for(let i=Math.max(0,bytes.length-65557);i<=bytes.length-22;i++){if(view.getUint32(i,true)===0x06054b50)eocd=i;}
 if(eocd<0)throw new Error("invalid_office_archive");
 const count=view.getUint16(eocd+10,true),centralOffset=view.getUint32(eocd+16,true);
 if(count>MAX_ARCHIVE_ENTRIES||centralOffset>=bytes.length)throw new Error("document_archive_limit");
 const entries=new Map<string,Uint8Array>();let offset=centralOffset,total=0;
 for(let n=0;n<count;n++){
  if(offset+46>bytes.length||view.getUint32(offset,true)!==0x02014b50)throw new Error("invalid_office_archive");
  const flags=view.getUint16(offset+8,true),method=view.getUint16(offset+10,true),compressed=view.getUint32(offset+20,true),uncompressed=view.getUint32(offset+24,true);
  const nameLength=view.getUint16(offset+28,true),extraLength=view.getUint16(offset+30,true),commentLength=view.getUint16(offset+32,true),localOffset=view.getUint32(offset+42,true);
  if(flags&1)throw new Error("encrypted_office_archive");
  if(uncompressed>MAX_ENTRY_BYTES||compressed>bytes.length||total+uncompressed>MAX_TOTAL_BYTES)throw new Error("document_archive_limit");
  const name=decoder.decode(bytes.slice(offset+46,offset+46+nameLength));
  const normalizedName=name.replace(/\\/g,"/");if(normalizedName.startsWith("/")||/^[a-z]:/i.test(normalizedName)||normalizedName.split("/").includes(".."))throw new Error("unsafe_archive_path");
  if(localOffset+30>bytes.length||view.getUint32(localOffset,true)!==0x04034b50)throw new Error("invalid_office_archive");
  const localName=view.getUint16(localOffset+26,true),localExtra=view.getUint16(localOffset+28,true),dataStart=localOffset+30+localName+localExtra,dataEnd=dataStart+compressed;
  if(dataEnd>bytes.length)throw new Error("invalid_office_archive");
  if(!name.endsWith("/")){
   const packed=bytes.slice(dataStart,dataEnd);let content:Uint8Array;
   if(method===0)content=packed;else if(method===8)content=await inflateRaw(packed);else throw new Error("unsupported_office_compression");
   if(content.byteLength!==uncompressed)throw new Error("invalid_office_entry_size");
   total+=content.byteLength;entries.set(name,content);
  }
  offset+=46+nameLength+extraLength+commentLength;
 }
 return entries;
}
async function inflateZlib(data:Uint8Array):Promise<Uint8Array>{
 const buffer=data.buffer.slice(data.byteOffset,data.byteOffset+data.byteLength) as ArrayBuffer;
 const stream=new Blob([buffer]).stream().pipeThrough(new DecompressionStream("deflate" as any));
 const result=new Uint8Array(await new Response(stream).arrayBuffer());
 if(result.byteLength>MAX_ENTRY_BYTES)throw new Error("document_uncompressed_limit");
 return result;
}
function officeText(entries:Map<string,Uint8Array>,kind:"docx"|"xlsx"|"pptx"){
 const read=(name:string)=>{const data=entries.get(name);return data?decoder.decode(data):""};
 if(kind==="docx"){
  const xml=read("word/document.xml");if(!xml)return "";
  const paragraphs:string[]=[];const re=/<w:p(?:\s[^>]*)?>([\s\S]*?)<\/w:p>/gi;let m,index=0;
  while((m=re.exec(xml))){const parts=textTags(m[1],"w:t");if(parts.length)paragraphs.push("[Paragraph "+(++index)+"] "+parts.join(""))}
  return paragraphs.join("\n");
 }
 if(kind==="pptx"){
  const names=[...entries.keys()].filter(x=>/^ppt\/slides\/slide\d+\.xml$/.test(x)).sort((a,b)=>Number(a.match(/slide(\d+)/)?.[1])-Number(b.match(/slide(\d+)/)?.[1]));
  return names.map((name,i)=>{const xml=read(name);const lines=textTags(xml,"a:t");return lines.length?"[Slide "+(i+1)+"] "+lines.join(" "):""}).filter(Boolean).join("\n\n");
 }
 const shared=textTags(read("xl/sharedStrings.xml"),"si").map(x=>x);
 const sheets=[...entries.keys()].filter(x=>/^xl\/worksheets\/sheet\d+\.xml$/.test(x)).sort((a,b)=>Number(a.match(/sheet(\d+)/)?.[1])-Number(b.match(/sheet(\d+)/)?.[1]));
 const output:string[]=[];
 for(let i=0;i<sheets.length;i++){
  const xml=read(sheets[i]);const rowRe=/<row(?:\s[^>]*)?>([\s\S]*?)<\/row>/gi;let rowMatch,rowNum=0;const rows:string[]=[];
  while((rowMatch=rowRe.exec(xml))){rowNum++;const cellRe=/<c\b([^>]*)>([\s\S]*?)<\/c>/gi;let cell,values:string[]=[];
   while((cell=cellRe.exec(rowMatch[1]))){const ref=cell[1].match(/\br="([^"]+)"/)?.[1]||"",type=cell[1].match(/\bt="([^"]+)"/)?.[1]||"",v=cell[2].match(/<v>([\s\S]*?)<\/v>/i)?.[1]||"",inline=textTags(cell[2],"t").join(" ");let value=type==="s"?shared[Number(v)]||"":type==="inlineStr"?inline:xmlText(v);if(value)values.push((ref?ref+": ":"")+value);}
   if(values.length)rows.push("Row "+rowNum+": "+values.join(" | "));
  }
  if(rows.length)output.push("[Sheet "+(i+1)+"]\n"+rows.join("\n"));
 }
 return output.join("\n\n");
}
function pdfLiteral(source:string,start:number):{value:string;next:number}|null{
 let depth=1,i=start+1,out="";
 while(i<source.length&&depth>0){const ch=source[i++];if(ch==="\\"){const n=source[i++];if(n==="n")out+="\n";else if(n==="r")out+="\n";else if(n==="t")out+="\t";else if(n==="b"||n==="f"){}else if(/[0-7]/.test(n||"")){let oct=n;for(let k=0;k<2&&/[0-7]/.test(source[i]||"");k++)oct+=source[i++];out+=String.fromCharCode(parseInt(oct,8))}else if(n)out+=n;}else if(ch==="("){depth++;out+=ch}else if(ch===")"){depth--;if(depth)out+=ch}else out+=ch;}
 return depth===0?{value:out,next:i}:null;
}
function pdfHex(hex:string){const clean=hex.replace(/\s/g,"");if(clean.length%2)return "";const bytes=new Uint8Array(clean.length/2);for(let i=0;i<bytes.length;i++)bytes[i]=parseInt(clean.slice(i*2,i*2+2),16);if(bytes[0]===0xfe&&bytes[1]===0xff){let out="";for(let i=2;i+1<bytes.length;i+=2)out+=String.fromCharCode((bytes[i]<<8)|bytes[i+1]);return out;}return new TextDecoder("windows-1252").decode(bytes);}
function extractPdfStrings(source:string){const blocks:string[]=[];const re=/BT([\s\S]*?)ET/g;let m;while((m=re.exec(source))){const block=m[1];let i=0,parts:string[]=[];while(i<block.length){if(block[i]==="("){const item=pdfLiteral(block,i);if(item){parts.push(item.value);i=item.next;continue;}}else if(block[i]==="<"&&block[i+1]!=="<"){const end=block.indexOf(">",i+1);if(end>i){parts.push(pdfHex(block.slice(i+1,end)));i=end+1;continue;}}i++;}const text=parts.join(" ").replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g," ").replace(/\s+/g," ").trim();if(text)blocks.push(text);}return blocks;}
async function pdfText(bytes:Uint8Array){
 const raw=new TextDecoder("windows-1252").decode(bytes),sources=[raw];let pos=0;
 while((pos=raw.indexOf("stream",pos))>=0){let start=pos+6;if(raw[start]==="\r"&&raw[start+1]==="\n")start+=2;else if(raw[start]==="\n"||raw[start]==="\r")start++;const end=raw.indexOf("endstream",start);if(end<0)break;const dict=raw.slice(Math.max(0,raw.lastIndexOf("obj",pos-1)),pos);if(/FlateDecode/.test(dict)){try{let compressed=bytes.slice(start,end);while(compressed.length&&(compressed[compressed.length-1]===10||compressed[compressed.length-1]===13))compressed=compressed.slice(0,-1);sources.push(new TextDecoder("windows-1252").decode(await inflateZlib(compressed)))}catch{/* skip unsupported or invalid compressed stream */}}else sources.push(raw.slice(start,end));pos=end+9;}
 const blocks=sources.flatMap(extractPdfStrings);return [...new Set(blocks)].join("\n");
}
export async function extractDocumentText(filename:string,mime:string,bytes:Uint8Array):Promise<{text:string;format:string;extractor:string}>{
 const lower=filename.toLowerCase();
 if(lower.endsWith(".pdf")||mime==="application/pdf")return {text:await pdfText(bytes),format:"pdf",extractor:"bounded-pdf-text"};
 const kind=lower.endsWith(".docx")||mime.includes("wordprocessingml")?"docx":lower.endsWith(".xlsx")||mime.includes("spreadsheetml")?"xlsx":lower.endsWith(".pptx")||mime.includes("presentationml")?"pptx":null;
 if(!kind)return {text:"",format:"unsupported",extractor:"none"};
 const entries=await unzip(bytes);return {text:officeText(entries,kind),format:kind,extractor:"bounded-office-xml"};
}
