import crypto from "node:crypto";
import { DefaultExecutor } from "./default.js";
import {getModelMeta,getModelTargetFormat,getModelSupportedFormats} from "../config/providerModels.js";
import {resolveTransport} from "../services/provider.js";
import { isOpencodeFreeTierModel } from "../providers/models/helpers.js";
export const OPENCODE_SESSION_RE = /^ses_[0-9a-f]{12}[0-9A-Za-z]{14}$/;
const BASE62_CHARS = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";
function unstableRandom() {
  const bytes = crypto.randomBytes(14);
  let randomPart = "";
  for (let i = 0; i < 14; i++) {
    randomPart += BASE62_CHARS[bytes[i] % 62];
  }
  return randomPart;
}

// Session prefix = 12 hex of ~(timeMs * 0x1000 + counter), low 48 bits, like the CLI.
// Upstream decodes it and rejects a non-small counter with 403 FreeTierError
// (live probes: counter 0–16 pass, >=100 fail), so the counter must stay real.
const SESSION_PREFIX_MASK = (1n << 48n) - 1n;
const SESSION_TIME_MASK = (1n << 36n) - 1n;

function descendingTimeHex(time, counterValue) {
  return (~(BigInt(time) * 0x1000n + BigInt(counterValue)) & SESSION_PREFIX_MASK)
    .toString(16)
    .padStart(12, "0");
}

export function generateSessionId(timestamp = Date.now()) {
  return `ses_${descendingTimeHex(timestamp, 1)}${unstableRandom()}`;
}

export function generateRequestId(timestamp = Date.now()) {
  const current = BigInt(timestamp) * 0x1000n + 1n;
  const value = current;
  const time = Array.from({ length: 6 }, (_, index) =>
    Number((value >> BigInt(40 - 8 * index)) & 0xffn)
      .toString(16)
      .padStart(2, "0")
  ).join("");
  return `msg_${time}${unstableRandom()}`;
}

export function translateSessionId(sessionId, clientTool = "") {
  if (typeof sessionId === "string" && OPENCODE_SESSION_RE.test(sessionId.trim())) {
    return sessionId.trim();
  }
  const digest = crypto
    .createHash("sha256")
    .update(`opencode\0${clientTool || "generic"}\0${sessionId || ""}`)
    .digest();
  // Deterministic time field from the digest, counter pinned to 1 (what the CLI sends).
  const time = BigInt(`0x${digest.subarray(0, 5).toString("hex")}`) & SESSION_TIME_MASK;
  const timeHex = descendingTimeHex(time, 1);
  let randomPart = "";
  for (let i = 6; i < 20; i++) {
    randomPart += BASE62_CHARS[digest[i] % 62];
  }
  return `ses_${timeHex}${randomPart}`;
}

export class OpenCodeZenExecutor extends DefaultExecutor {
  constructor() { super("opencode-zen"); }

  transportFor(model, credentials) {
    const format = credentials?.runtimeTransport?.format;
    const supported = getModelSupportedFormats("opencode-zen",model);
    return resolveTransport("opencode-zen",supported?.includes(format) ? format : getModelTargetFormat("opencode-zen",model));
  }

  buildUrl(model, stream, urlIndex = 0, credentials = null) {
    return this.transportFor(model,credentials)?.baseUrl || this.config.baseUrl;
  }

  prepareRequestCredentials({credentials} = {}) { return {...credentials}; }

  buildHeaders(credentials, stream = true, url, model) {
    const token = credentials?.apiKey || credentials?.accessToken;
    return {"Content-Type":"application/json", ...(token && token !== "public" ? {Authorization:"Bearer "+token} : {}),
      Accept:stream ? "text/event-stream" : "application/json"};
  }

  transformRequest(model, body, stream, credentials) {
    const out = super.transformRequest(model,{...body},stream,credentials);
    if (this.transportFor(model,credentials)?.format === "openai-responses") {
      if (out.max_output_tokens === undefined) out.max_output_tokens = out.max_completion_tokens ?? out.max_tokens;
      delete out.max_tokens;
      delete out.max_completion_tokens;
      if (out.reasoning_effort !== undefined && out.reasoning === undefined) out.reasoning = {effort:out.reasoning_effort};
      delete out.reasoning_effort;
    }
    out.stream = stream === true;
    return out;
  }

  async execute(args) {
    const fail = (status,message) => ({response:Response.json({error:{message}},{status}),
      url:null,headers:{},transformedBody:null});
    const meta = getModelMeta("opencode-zen",args.model);
    if (!meta || (meta.kind || meta.type || "llm") !== "llm" || isOpencodeFreeTierModel(args.model))
      return fail(400,"Model is not part of the official OpenCode Console chat catalog");
    const key = args.credentials?.apiKey || args.credentials?.accessToken;
    if (!key || key === "public") return fail(401,"OpenCode Console API key required");
    const runtimeTransport = this.transportFor(args.model,args.credentials);
    return super.execute({...args,credentials:{...args.credentials,runtimeTransport}});
  }
}
