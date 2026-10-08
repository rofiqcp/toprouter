import { DefaultExecutor } from "./default.js";
import { proxyAwareFetch } from "../utils/proxyFetch.js";

const REGION_BASES = {
  "us-south": "https://us-south.ml.cloud.ibm.com",
  "eu-de": "https://eu-de.ml.cloud.ibm.com",
  "eu-gb": "https://eu-gb.ml.cloud.ibm.com",
  "jp-tok": "https://jp-tok.ml.cloud.ibm.com",
  "au-syd": "https://au-syd.ml.cloud.ibm.com",
  "ca-tor": "https://ca-tor.ml.cloud.ibm.com",
  "ap-south-1": "https://ap-south-1.aws.wxai.ibm.com",
};

const TOKEN_CACHE = new Map();

export function resolveWatsonxBase(region = "us-south") {
  return REGION_BASES[region] || REGION_BASES["us-south"];
}

export async function exchangeIbmCloudApiKey(apiKey, proxyOptions = null) {
  if (!apiKey) throw new Error("IBM Cloud API key is required");
  const cached = TOKEN_CACHE.get(apiKey);
  if (cached && cached.expiresAt > Date.now() + 60_000) return cached.token;

  const response = await proxyAwareFetch(
    "https://iam.cloud.ibm.com/identity/token",
    {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        Accept: "application/json",
      },
      body: new URLSearchParams({
        grant_type: "urn:ibm:params:oauth:grant-type:apikey",
        apikey: apiKey,
      }),
    },
    proxyOptions,
  );

  if (!response.ok) {
    const text = await response.text();
    throw new Error(`IBM IAM authentication failed (${response.status}): ${text.slice(0, 300)}`);
  }

  const data = await response.json();
  if (!data?.access_token) throw new Error("IBM IAM returned no access_token");
  const expiresIn = Number(data.expires_in || 3600);
  TOKEN_CACHE.set(apiKey, {
    token: data.access_token,
    expiresAt: Date.now() + expiresIn * 1000,
  });
  return data.access_token;
}

export class IbmWatsonxExecutor extends DefaultExecutor {
  constructor() {
    super("ibm-watsonx");
  }

  buildUrl(model, stream, urlIndex = 0, credentials = null) {
    const region = credentials?.providerSpecificData?.region || "us-south";
    return `${resolveWatsonxBase(region)}/ml/v1/chat/completions?version=2025-10-25`;
  }

  transformRequest(model, body, stream, credentials) {
    const transformed = super.transformRequest(model, body, stream, credentials);
    const projectId = credentials?.providerSpecificData?.projectId;
    if (!projectId) throw new Error("IBM watsonx.ai requires providerSpecificData.projectId");
    return {
      ...transformed,
      model,
      project_id: projectId,
    };
  }

  async execute(args) {
    const token = await exchangeIbmCloudApiKey(args.credentials?.apiKey, args.proxyOptions);
    return super.execute({
      ...args,
      credentials: {
        ...args.credentials,
        apiKey: null,
        accessToken: token,
      },
    });
  }
}

export default IbmWatsonxExecutor;
