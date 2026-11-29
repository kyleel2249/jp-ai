const test=require("node:test");
const assert=require("node:assert/strict");
const {extractDocumentText}=require("../.test-dist/document-extract.js");
function zip(entries){
 const local=[],central=[];let offset=0;
 for(const [name,value] of Object.entries(entries)){
  const n=Buffer.from(name),data=Buffer.from(value),lh=Buffer.alloc(30);
  lh.writeUInt32LE(0x04034b50,0);lh.writeUInt16LE(20,4);lh.writeUInt16LE(0,6);lh.writeUInt16LE(0,8);lh.writeUInt32LE(data.length,18);lh.writeUInt32LE(data.length,22);lh.writeUInt16LE(n.length,26);
  local.push(lh,n,data);
  const ch=Buffer.alloc(46);ch.writeUInt32LE(0x02014b50,0);ch.writeUInt16LE(20,4);ch.writeUInt16LE(20,6);ch.writeUInt16LE(0,8);ch.writeUInt16LE(0,10);ch.writeUInt32LE(data.length,20);ch.writeUInt32LE(data.length,24);ch.writeUInt16LE(n.length,28);ch.writeUInt32LE(offset,42);
  central.push(ch,n);offset+=lh.length+n.length+data.length;
 }
 const cd=Buffer.concat(central),end=Buffer.alloc(22);end.writeUInt32LE(0x06054b50,0);end.writeUInt16LE(Object.keys(entries).length,8);end.writeUInt16LE(Object.keys(entries).length,10);end.writeUInt32LE(cd.length,12);end.writeUInt32LE(offset,16);
 return new Uint8Array(Buffer.concat([...local,cd,end]));
}

function zipDeflated(entries){
 const zlib=require("node:zlib"),local=[],central=[];let offset=0;
 for(const [name,value] of Object.entries(entries)){
  const n=Buffer.from(name),raw=Buffer.from(value),data=zlib.deflateRawSync(raw),lh=Buffer.alloc(30);
  lh.writeUInt32LE(0x04034b50,0);lh.writeUInt16LE(20,4);lh.writeUInt16LE(0,6);lh.writeUInt16LE(8,8);lh.writeUInt32LE(data.length,18);lh.writeUInt32LE(raw.length,22);lh.writeUInt16LE(n.length,26);
  local.push(lh,n,data);
  const ch=Buffer.alloc(46);ch.writeUInt32LE(0x02014b50,0);ch.writeUInt16LE(20,4);ch.writeUInt16LE(20,6);ch.writeUInt16LE(0,8);ch.writeUInt16LE(8,10);ch.writeUInt32LE(data.length,20);ch.writeUInt32LE(raw.length,24);ch.writeUInt16LE(n.length,28);ch.writeUInt32LE(offset,42);
  central.push(ch,n);offset+=lh.length+n.length+data.length;
 }
 const cd=Buffer.concat(central),end=Buffer.alloc(22);end.writeUInt32LE(0x06054b50,0);end.writeUInt16LE(Object.keys(entries).length,8);end.writeUInt16LE(Object.keys(entries).length,10);end.writeUInt32LE(cd.length,12);end.writeUInt32LE(offset,16);
 return new Uint8Array(Buffer.concat([...local,cd,end]));
}
test("extracts DOCX paragraphs without executing embedded content",async()=>{
 const bytes=zip({"word/document.xml":'<w:document><w:body><w:p><w:r><w:t>Hello &amp; welcome</w:t></w:r></w:p><w:p><w:r><w:t>Second paragraph</w:t></w:r></w:p></w:body></w:document>'});
 const result=await extractDocumentText("report.docx","application/vnd.openxmlformats-officedocument.wordprocessingml.document",bytes);
 assert.equal(result.format,"docx");assert.match(result.text,/Hello & welcome/);assert.match(result.text,/Paragraph 2/);
});
test("extracts XLSX shared-string cells with row provenance",async()=>{
 const bytes=zip({"xl/sharedStrings.xml":'<sst><si><t>Revenue</t></si><si><t>125</t></si></sst>',"xl/worksheets/sheet1.xml":'<worksheet><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c></row></sheetData></worksheet>'});
 const result=await extractDocumentText("metrics.xlsx","application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",bytes);
 assert.equal(result.format,"xlsx");assert.match(result.text,/Sheet 1/);assert.match(result.text,/Revenue/);assert.match(result.text,/125/);
});
test("extracts PPTX slide text with slide provenance",async()=>{
 const bytes=zip({"ppt/slides/slide1.xml":'<p:sld><a:t>Quarterly results</a:t><a:t>Growth 12%</a:t></p:sld>'});
 const result=await extractDocumentText("deck.pptx","application/vnd.openxmlformats-officedocument.presentationml.presentation",bytes);
 assert.equal(result.format,"pptx");assert.match(result.text,/Slide 1/);assert.match(result.text,/Growth 12%/);
});
test("extracts basic uncompressed PDF text objects",async()=>{
 const bytes=new TextEncoder().encode("%PDF-1.4\n1 0 obj\n<<>>\nstream\nBT (Hello PDF) Tj ET\nendstream\nendobj");
 const result=await extractDocumentText("notes.pdf","application/pdf",bytes);
 assert.equal(result.format,"pdf");assert.match(result.text,/Hello PDF/);
});
test("rejects ZIP path traversal and encrypted archives",async()=>{
 const unsafe=zip({"../evil.txt":"do not extract"}),windowsUnsafe=zip({"..\\\\evil.txt":"do not extract"});
 await assert.rejects(()=>extractDocumentText("bad.docx","application/vnd.openxmlformats-officedocument.wordprocessingml.document",unsafe),/unsafe_archive_path/);
 await assert.rejects(()=>extractDocumentText("bad.docx","application/vnd.openxmlformats-officedocument.wordprocessingml.document",windowsUnsafe),/unsafe_archive_path/);
});

test("extracts FlateDecode-compressed PDF text streams",async()=>{
 const zlib=require("node:zlib");
 const compressed=zlib.deflateSync(Buffer.from("BT (Compressed PDF text) Tj ET"));
 const prefix=Buffer.from("%PDF-1.5\n1 0 obj\n<< /Filter /FlateDecode >>\nstream\n");
 const suffix=Buffer.from("\nendstream\nendobj");
 const bytes=new Uint8Array(Buffer.concat([prefix,compressed,suffix]));
 const result=await extractDocumentText("compressed.pdf","application/pdf",bytes);
 assert.match(result.text,/Compressed PDF text/);
});

test("extracts deflated Office ZIP entries",async()=>{
 const bytes=zipDeflated({"word/document.xml":'<w:document><w:p><w:r><w:t>Deflated Office content</w:t></w:r></w:p></w:document>'});
 const result=await extractDocumentText("compressed.docx","application/vnd.openxmlformats-officedocument.wordprocessingml.document",bytes);
 assert.match(result.text,/Deflated Office content/);
});
