// Official public datasets, run through pinned EvalScope. A sample limit is per subset.
export const ENGINE_REVISION="96635395ea9378739ae60cf272604c258b1696a2";
export const ACADEMIC_DATASETS=Object.freeze([
 {id:"gsm8k",name:"GSM8K",axis:"Mathematics",subsets:1,source:"openai/gsm8k",description:"Grade-school math, numeric answer verification."},
 {id:"mmlu_pro",name:"MMLU-Pro",axis:"General intelligence",subsets:14,source:"TIGER-Lab/MMLU-Pro",description:"14 disciplines, official multiple-choice scoring."},
 {id:"gpqa_diamond",name:"GPQA Diamond",axis:"Scientific reasoning",subsets:1,source:"AI-ModelScope/gpqa_diamond",description:"Graduate-level science, 198 expert-authored questions."},
 {id:"math_500",name:"MATH-500",axis:"Mathematics",subsets:5,source:"HuggingFaceH4/MATH-500",description:"Competition math, 5 difficulty levels."},
 {id:"ifeval",name:"IFEval",axis:"Instruction following",subsets:1,source:"google/IFEval",description:"Strict instruction satisfaction using official validators."},
 {id:"humaneval",name:"HumanEval",axis:"Code generation",subsets:1,source:"openai/openai_humaneval",code:true,description:"Real Python unit tests, pass@1; network-isolated Docker."},
 {id:"mbpp",name:"MBPP",axis:"Code generation",subsets:1,source:"google-research-datasets/mbpp",code:true,description:"Generated Python tested against reference assertions."},
 {id:"bfcl_v3",name:"BFCL v3 (single-turn subset)",axis:"Tool calling",subsets:4,source:"AI-ModelScope/bfcl_v3",description:"Simple, multiple, parallel, parallel-multiple native function calls."},
 {id:"needle_haystack",name:"Needle-in-a-Haystack (English)",axis:"Long context",subsets:1,source:"AI-ModelScope/Needle-in-a-Haystack-Corpus",description:"Retrieval at 4K–32K token lengths and different insertion depths.",long:true},
 {id:"longbench_v2",name:"LongBench v2 (short/medium)",axis:"Long context",subsets:2,source:"ZhipuAI/LongBench-v2",description:"Real long-document reasoning, short and medium subsets.",long:true},
 {id:"mmmu",name:"MMMU (STEM subset)",axis:"Multimodal",subsets:6,source:"MMMU/MMMU",description:"Six STEM subjects, real images and diagrams.",vision:true}
]);
export const ACADEMIC_BY_ID=Object.fromEntries(ACADEMIC_DATASETS.map(d=>[d.id,d]));
export const ACADEMIC_SEED=42;
export function academicOptions(input){
 const chosen=Array.isArray(input.modelIds)?[...new Set(input.modelIds)]:[];
 if(!chosen.length||chosen.length>40||chosen.some(id=>typeof id!=="string"||id.length>300||!id.includes("/")))throw Error("Choose 1–40 catalog models");
 const datasets=Array.isArray(input.datasets)?[...new Set(input.datasets)]:[];
 if(!datasets.length||datasets.some(d=>!ACADEMIC_BY_ID[d]))throw Error("Choose supported academic benchmarks");
 const samples=Number(input.samples),maxOutputTokens=Number(input.maxOutputTokens),maxRequests=Number(input.maxRequests),maxEstimatedUsd=Number(input.maxEstimatedUsd),concurrency=Number(input.concurrency||1);
 if(!Number.isSafeInteger(samples)||samples<1||samples>200)throw Error("Sample count per subset must be 1–200");
 if(!Number.isSafeInteger(maxOutputTokens)||maxOutputTokens<256||maxOutputTokens>16384)throw Error("Output cap must be 256–16384 tokens");
 if(!Number.isSafeInteger(maxRequests)||maxRequests<1||maxRequests>10000)throw Error("Request limit must be 1–10000");
 if(!Number.isFinite(maxEstimatedUsd)||maxEstimatedUsd<=0||maxEstimatedUsd>100)throw Error("Estimated USD ceiling must be positive and <=100");
 if(![1,2,4].includes(concurrency))throw Error("Invalid concurrency");
 const planned=chosen.length*samples*datasets.reduce((n,d)=>n+ACADEMIC_BY_ID[d].subsets,0);
 if(planned>maxRequests)throw Error("Planned samples exceed request ceiling: "+planned);
 if(input.allowPaid!==true)throw Error("Explicit inference confirmation required");
 return {modelIds:chosen,maxModels:chosen.length,datasets,samples,maxOutputTokens,maxRequests,maxEstimatedUsd,concurrency,seed:ACADEMIC_SEED,allowPaid:true,allowUnknownPrice:input.allowUnknownPrice===true,planned};
}
