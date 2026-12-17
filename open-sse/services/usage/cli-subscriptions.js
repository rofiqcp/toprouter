import { getLocalQwenStatus } from "../../executors/qwen-cli.js";
import { codebuddyAccountHome } from "../../executors/codebuddy-local.js";
import { getCodebuddyCreditUsage } from "./codebuddy-cli-credits.js";

export async function getQwenCliUsage(data = {}) {
  let status;
  try { status = await getLocalQwenStatus({ accountId: data.qwenAccountId ?? null }); }
  catch { status = { ready: false, models: [] }; }
  return {
    quotas: {}, quotaSource: "unavailable",
    plan: typeof data.qwenMemberType === "string" && data.qwenMemberType ? data.qwenMemberType : null,
    accountStatus: status.ready ? "Credentials present" : "Connection needs login",
    modelCount: status.models.length,
    message: "Qwen Code does not expose remaining subscription credits through its CLI. Usage below is TopRouter activity, not the subscription balance.",
    managementUrl: "https://chat.qwen.ai/",
    checkedAt: new Date().toISOString(),
  };
}

export async function getCodebuddyCliUsage(data = {}) {
  let creditUsage = null;
  try { creditUsage = await getCodebuddyCreditUsage(codebuddyAccountHome(data.codebuddyAccountId)); }
  catch {}
  return {
    quotas: {}, quotaSource: "unavailable",
    region: data.region === "intl" ? "International" : data.region === "cn" ? "China" : null,
    creditUsage,
    message: "The CLI account API does not expose remaining package credits. Only provider-reported consumption is counted below; open the account dashboard for the actual balance.",
    managementUrl: data.region === "intl" ? "https://www.codebuddy.ai/" : "https://www.codebuddy.cn/",
    checkedAt: new Date().toISOString(),
  };
}
