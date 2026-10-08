// Pure same-origin write policy, reusable by Node tests and Next routes.
export function modelMutationAllowed(request) {
 const site=request.headers.get("sec-fetch-site");
 if(site==="cross-site")return false;
 const origin=request.headers.get("origin");
 if(!origin)return true;
 try {
  const source=new URL(origin),requestUrl=new URL(request.url);
  const forwarded=request.headers.get("x-forwarded-host");
  const host=request.headers.get("host");
  const names=new Set([requestUrl.host,host,forwarded].filter(Boolean));
  return ["http:","https:"].includes(source.protocol)&&names.has(source.host);
 }catch{return false}
}
