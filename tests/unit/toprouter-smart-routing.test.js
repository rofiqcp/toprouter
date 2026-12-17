import {describe,it,expect} from "vitest";
import {extractPromptState,buildChoiceCriteria,orderModelsByChoice} from "../../open-sse/services/systemoneRouter.js";
describe("Smart routing candidate safety",()=>{
 const models=["a/one","b/two","c/three"];
 it("extracts only latest user text, not system or assistant messages",()=>{
  expect(extractPromptState({messages:[{role:"system",content:"private system"},{role:"user",content:"task"},{role:"assistant",content:"answer"}]})).toBe("task");
  expect(extractPromptState({messages:[{role:"assistant",content:"hidden"}]})).toBe("");
 });
 it("bounds text and accepts Responses text blocks",()=>{
  expect(extractPromptState({input:[{role:"user",content:[{type:"input_text",text:"a".repeat(3000)}]}]})).toHaveLength(2000);
 });
 it("bounds candidates and handles special object keys safely",()=>{expect(Object.keys(buildChoiceCriteria(Array.from({length:100},(_,i)=>"m"+i)))).toHaveLength(32);expect(Object.hasOwn(buildChoiceCriteria(["__proto__"]),"__proto__")).toBe(true)});
 it("orders only configured candidates",()=>expect(orderModelsByChoice(models,{answers:{route:{choice:"c/three",confidence:.9,probabilities:{"b/two":.7,"external":1}}}})).toEqual(["c/three","b/two","a/one"]));
 it.each([null,{choice:"outside",confidence:1},{choice:"b/two",confidence:.5},{choice:"b/two",confidence:2}])("preserves fallback on invalid choice %j",route=>expect(orderModelsByChoice(models,{answers:{route}})).toEqual(models));
});
