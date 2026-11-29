import React,{useState} from "react";
import {ActivityIndicator,Image,Pressable,ScrollView,StyleSheet,Text,TextInput,View} from "react-native";
import {approveBrowserAction,browserSessionAction,closeBrowserSession,createBrowserSession,inspectBrowserSession,requestBrowserHandoff,type BrowserSessionView} from "./api";
type Props={getToken:()=>Promise<string>;onClose:()=>void};
export default function BrowserSession({getToken,onClose}:Props){
 const [url,setUrl]=useState("https://example.com"),[selector,setSelector]=useState(""),[textValue,setTextValue]=useState(""),[session,setSession]=useState<BrowserSessionView|null>(null),[approvalId,setApprovalId]=useState(""),[busy,setBusy]=useState(false),[error,setError]=useState("");
 const run=async(fn:()=>Promise<BrowserSessionView>)=>{setBusy(true);setError("");try{const next=await fn();setSession(next);if(next.approval_id)setApprovalId(next.approval_id);}catch(e){setError(e instanceof Error?e.message:"Browser request failed. Check the OCI browser worker and host allowlist.");}finally{setBusy(false);}};
 const token=()=>getToken();
 const create=()=>void run(async()=>{const r=await createBrowserSession(await token(),url);setApprovalId("");return r;});
 const navigate=()=>session&&void run(()=>browserSessionActionWithToken("navigate",{url}));
 const type=()=>session&&void run(()=>browserSessionActionWithToken("type",{selector,text:textValue}));
 const screenshot=()=>session&&void run(()=>inspectBrowserSessionWithToken());
 const handoff=()=>session&&void run(async()=>{const r=await requestBrowserHandoff(await token(),session.session_id);setApprovalId(r.approval_id);return r;});
 const approve=()=>session&&approvalId&&void run(async()=>{const r=await approveBrowserAction(await token(),session.session_id,{approval_id:approvalId,action:"click",selector});setApprovalId("");return r;});
 const browserSessionActionWithToken=async(action:"navigate"|"type"|"screenshot",data:any)=>browserSessionAction(await token(),session!.session_id,{action,...data});
 const inspectBrowserSessionWithToken=async()=>inspectBrowserSession(await token(),session!.session_id);
 const close=async()=>{if(session){try{await closeBrowserSession(await token(),session.session_id)}catch{}}setSession(null);setApprovalId("");onClose();};
 return <View style={s.root}>
  <View style={s.header}><View style={{flex:1}}><Text style={s.title}>Interactive browser</Text><Text style={s.sub}>Short-lived isolated session · human approval required for clicks</Text></View><Pressable onPress={()=>void close()}><Text style={s.close}>CLOSE</Text></Pressable></View>
  <ScrollView contentContainerStyle={s.body} keyboardShouldPersistTaps="handled">
   <Text style={s.label}>HTTPS WEBSITE</Text><TextInput value={url} onChangeText={setUrl} autoCapitalize="none" keyboardType="url" placeholder="https://example.com" placeholderTextColor="#7F86A5" style={s.input}/>
   {!session?<Pressable disabled={busy||!url.startsWith("https://")} style={[s.button,(busy||!url.startsWith("https://"))&&s.disabled]} onPress={create}>{busy?<ActivityIndicator color="#fff"/>:<Text style={s.buttonText}>Create browser session</Text>}</Pressable>:<>
    <Text style={s.meta}>Session {session.session_id.slice(0,12)}… · {session.status} · {session.expires_in_seconds}s remaining</Text>
    <Pressable disabled={busy} style={s.secondary} onPress={navigate}><Text style={s.buttonText}>Navigate to URL above</Text></Pressable>
    <Text style={s.label}>ELEMENT SELECTOR</Text><TextInput value={selector} onChangeText={setSelector} placeholder="CSS selector, e.g. input[name='q']" placeholderTextColor="#7F86A5" style={s.input}/>
    <Text style={s.label}>TEXT TO ENTER</Text><TextInput value={textValue} onChangeText={setTextValue} placeholder="Text to type into the selected field" placeholderTextColor="#7F86A5" style={s.input}/>
    <Pressable disabled={busy||!selector||!textValue} style={[s.secondary,(busy||!selector||!textValue)&&s.disabled]} onPress={type}><Text style={s.buttonText}>Type into selected field</Text></Pressable>
    <Pressable disabled={busy||!selector} style={[s.secondary,(busy||!selector)&&s.disabled]} onPress={handoff}><Text style={s.buttonText}>Request human approval to click</Text></Pressable>
    {!!approvalId&&<View style={s.approval}><Text style={s.warning}>Review the screenshot and selector. Approving will click the selected element.</Text><Pressable disabled={busy||!selector} style={[s.button,(busy||!selector)&&s.disabled]} onPress={approve}><Text style={s.buttonText}>I reviewed this — approve click</Text></Pressable></View>}
    <Pressable disabled={busy} style={s.secondary} onPress={screenshot}><Text style={s.buttonText}>Refresh screenshot</Text></Pressable>
    <Text selectable style={s.url}>{session.url}</Text>
    {!!session.screenshot_base64&&<Image source={{uri:"data:image/jpeg;base64,"+session.screenshot_base64}} style={s.preview} resizeMode="contain"/>}
   </>}
   <Text style={s.warning}>Safety: only visit allowlisted websites. Do not use this browser for payments, trading, banking, passwords, one-time codes or other high-impact actions. Sessions are lost if the browser service restarts.</Text>
   {!!error&&<Text style={s.error}>{error}</Text>}
  </ScrollView>
 </View>;
}
const s=StyleSheet.create({root:{flex:1,backgroundColor:"#090B18"},header:{padding:18,paddingTop:24,flexDirection:"row",alignItems:"center",borderBottomWidth:1,borderColor:"#282E4D"},title:{fontSize:20,fontWeight:"800",color:"#F5F6FF"},sub:{fontSize:10,color:"#9CA3C2",marginTop:4},close:{color:"#B7AEFF",fontSize:11,fontWeight:"800"},body:{padding:16,paddingBottom:48},label:{fontSize:10,fontWeight:"800",letterSpacing:1.2,color:"#AFA4FF",marginTop:14,marginBottom:7},input:{padding:12,backgroundColor:"#15192D",borderWidth:1,borderColor:"#343A59",borderRadius:12,color:"#fff"},button:{padding:14,backgroundColor:"#705BEE",borderRadius:12,alignItems:"center",marginTop:12},secondary:{padding:12,backgroundColor:"#30295F",borderRadius:12,alignItems:"center",marginTop:10},buttonText:{color:"#fff",fontSize:12,fontWeight:"800"},disabled:{opacity:.4},meta:{color:"#A6ACCA",fontSize:11,marginTop:12},url:{color:"#C9C4F6",fontSize:10,marginTop:12},preview:{width:"100%",height:330,marginTop:12,backgroundColor:"#15192D",borderRadius:12},approval:{marginTop:12,padding:12,backgroundColor:"#382D1D",borderRadius:12},warning:{color:"#E9C58B",fontSize:11,lineHeight:17,marginTop:16},error:{color:"#FF8EAA",fontSize:12,marginTop:12}});
