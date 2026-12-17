// Versioned, deterministic local screening suite. Not an official published benchmark.
export const SUITE_VERSION="toprouter-screening-v1";
const exact=(id,prompt,answer)=>({id,prompt:prompt+" Reply only with the final answer.",check:out=>String(out).trim().toLowerCase()===String(answer).toLowerCase()});
const json=(id,prompt,expected)=>({id,prompt:prompt+" Return only valid JSON.",check:out=>{try{const v=JSON.parse(out);return JSON.stringify(v)===JSON.stringify(expected)}catch{return false}}});
const tasks=[
 exact("math-01","What is 17 times 24 minus 13?",395),
 exact("math-02","A tank is 3/8 full. Adding 45 liters makes it 3/4 full. What is the capacity in liters?",120),
 exact("math-03","Find the smallest positive integer divisible by 12 and 18.",36),
 exact("math-04","A price of 240 is increased by 25 percent then decreased by 20 percent. What is the final price?",240),
 exact("reasoning-01","Ada is older than Ben. Ben is older than Cora. Who is youngest?","Cora"),
 exact("reasoning-02","All glims are flarns. No flarns are pliks. Can any glim be a plik? Answer yes or no.","no"),
 exact("reasoning-03","Five machines produce five parts in five minutes. How many minutes do 20 identical machines need to produce 20 parts?",5),
 exact("reasoning-04","A drawer has 4 red and 5 blue socks. What minimum number must be drawn blind to guarantee two of the same color?",3),
 exact("coding-01","Python 3: what does sum(i*i for i in range(4)) return?",14),
 exact("coding-02","Python 3: what does len(set([1,1,2,3,3])) return?",3),
 exact("coding-03","JavaScript: what is the numeric result of [1,2,3].reduce((a,b)=>a*2+b,0)?",11),
 exact("coding-04","SQL: a table contains rows (1),(NULL),(2) in column x. What does SELECT COUNT(x) return?",2),
 json("instruction-01","Create an object with exactly the key ready and boolean value true.",{ready:true}),
 json("instruction-02","Return an array of integers 4, 2, 9, sorted ascending.",[2,4,9]),
 exact("instruction-03","Output exactly the lowercase word amber with no punctuation.","amber"),
 exact("instruction-04","Translate 'good morning' into Indonesian, two words only.","selamat pagi"),
 ...Array.from({length:4},(_,i)=>{
  const key="ZX-"+(7351+i*107),pos=[11,35,64,90][i];
  const lines=Array.from({length:100},(_,n)=>"Record "+n+": "+(n===pos?"target="+key:"reference="+(10000+n*73))+"; status=archived; group=inventory").join("\n");
  return exact("retrieval-0"+(i+1),"Read these records and return the value of target (not reference):\n"+lines,key);
 })
];
export const SUITE_TASKS=Object.freeze(tasks);
export function suiteTask(index){if(!Number.isInteger(index)||index<0||index>=tasks.length)throw Error("Invalid screening case");return tasks[index]}
