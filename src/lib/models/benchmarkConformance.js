// Provider-neutral protocol fixture contract checks. No external inference,
// provider credentials or arbitrary code execution; results only validate our
// parsers/expected shapes, not live upstream support.
export const CONTRACT_SUITE_VERSION="p2-contract-v1";
export const PROTOCOLS=Object.freeze(["openai-chat","openai-responses","anthropic-messages","gemini-content","openai-tools","openai-stream"]);
export function checkContract(protocol,payload){
 const object=payload&&typeof payload==="object"?payload:{};
 if(object.error)return {ok:false,category:"protocol-error"};
 const isText=x=>typeof x==="string"&&x.trim().length>0;
 let ok=false,kind="text";
 switch(protocol){
  case "openai-chat":
   ok=isText(object.choices?.[0]?.message?.content);break;
  case "openai-responses":
   ok=Array.isArray(object.output)&&object.output.some(x=>x.type==="message"&&x.content?.some(c=>isText(c.text)));break;
  case "anthropic-messages":
   ok=object.type==="message"&&Array.isArray(object.content)&&object.content.some(x=>x.type==="text"&&isText(x.text));break;
  case "gemini-content":
   ok=Array.isArray(object.candidates)&&object.candidates.some(x=>x.content?.parts?.some(p=>isText(p.text)));break;
  case "openai-tools":
   kind="tool";
   ok=Array.isArray(object.choices?.[0]?.message?.tool_calls)&&
    object.choices[0].message.tool_calls.some(c=>{
     if(c.type!=="function"||!isText(c.function?.name))return false;
     try{return typeof JSON.parse(c.function?.arguments)==="object"}catch{return false}
    });break;
  case "openai-stream":
   kind="stream";
   if(typeof payload!=="string")break;
   {
    const frames=payload.split(/\r?\n\r?\n/),done=frames.some(f=>f.trim()==="data: [DONE]");
    const deltas=frames.filter(f=>f.startsWith("data: ")&&f.trim()!=="data: [DONE]");
    ok=done&&deltas.some(f=>{try{return isText(JSON.parse(f.slice(6)).choices?.[0]?.delta?.content)}catch{return false}});
   }
   break;
  default:return {ok:false,category:"unsupported-contract"};
 }
 return {ok,category:ok?kind:"invalid-"+kind};
}
export const CONTRACT_FIXTURES=Object.freeze([
 ["openai-chat",{choices:[{message:{role:"assistant",content:"ready"}}]}],
 ["openai-responses",{output:[{type:"message",content:[{type:"output_text",text:"ready"}]}]}],
 ["anthropic-messages",{type:"message",content:[{type:"text",text:"ready"}]}],
 ["gemini-content",{candidates:[{content:{parts:[{text:"ready"}]}}]}],
 ["openai-tools",{choices:[{message:{tool_calls:[{type:"function",function:{name:"clock",arguments:'{"now":true}'}}]}}]}],
 ["openai-stream",'data: {"choices":[{"delta":{"content":"ready"}}]}\n\ndata: [DONE]\n\n']
]);
export function runContractFixtures(){
 const results=CONTRACT_FIXTURES.map(([protocol,fixture])=>({
  protocol,...checkContract(protocol,fixture),source:"synthetic-fixture"
 }));
 return {version:CONTRACT_SUITE_VERSION,results,passed:results.filter(x=>x.ok).length,
  total:results.length,liveProviderVerified:false,
  note:"These tests verify local protocol contract validators against synthetic fixtures, not upstream model conformance."};
}
