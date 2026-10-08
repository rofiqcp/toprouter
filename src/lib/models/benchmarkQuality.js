// Small, deterministic functional-conformance dataset. These checks are NOT an IQ ranking.
export const QUALITY_SUITE_VERSION="p2-objective-tasks-v1";
export const QUALITY_TASKS=Object.freeze([
 {id:"json-boolean",category:"json",prompt:'Return only the JSON object {"ready":true}, with no Markdown.',
  check:x=>{try{return JSON.parse(x).ready===true}catch{return false}}},
 {id:"arithmetic",category:"reasoning",prompt:"Compute 6 × 7. Reply only with the number, without explanation.",
  check:x=>x.trim()==="42"},
 {id:"fact-capital",category:"factual",prompt:"What is the capital of Japan? Reply with only the city name in English.",
  check:x=>x.trim().toLowerCase()==="tokyo"},
 {id:"json-number",category:"json",prompt:'Reply only with valid JSON containing exactly a numeric "answer" property equal to 25.',
  check:x=>{try{const v=JSON.parse(x);return v.answer===25&&Object.keys(v).length===1}catch{return false}}},
 {id:"string-reverse",category:"reasoning",prompt:'Reverse the 5 letters in "robot". Reply only with the reversed word.',
  check:x=>x.trim().toLowerCase()==="tobor"}
]);
export function qualityTask(index){
 const n=Number(index);
 if(!Number.isInteger(n)||n<0||n>=QUALITY_TASKS.length)throw Error("Invalid benchmark case");
 return QUALITY_TASKS[n];
}
export function evaluateQuality(text,index){
 return qualityTask(index).check(String(text||""));
}
