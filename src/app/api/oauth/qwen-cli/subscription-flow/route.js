import { NextResponse } from "next/server";
import { createProviderConnection, getProviderConnections, updateProviderConnection } from "@/models";
import {
  startQwenAuthorization, getQwenAuthorization, finishQwenAuthorization, cancelQwenAuthorization,
} from "@/lib/oauth/qwenSubscriptionDaemon";

export const dynamic = "force-dynamic";
const HEADERS = { "Cache-Control": "no-store" };

function reply(body, status = 200) {
  return NextResponse.json(body, { status, headers: HEADERS });
}

function errorResponse(error) {
  console.error("[qwen-cli] OAuth:", error?.message);
  return reply(
    { error: error?.message || "Qwen authorization failed." },
    Number.isInteger(error?.status) && error.status >= 400 && error.status < 600 ? error.status : 502,
  );
}

async function registerAccount(verified) {
  const { accountId, identity } = verified;
  const existing = await getProviderConnections({ provider: "qwen-cli" });
  const sameAccount = identity.sub
    ? existing.find((connection) => connection.providerSpecificData?.qwenSubject === identity.sub)
    : null;

  const label = identity.email || identity.name || "Qwen CLI Account " + (existing.length + 1);
  const providerSpecificData = {
    ...(sameAccount?.providerSpecificData || {}),
    authMethod: "qwen-subscription",
    qwenAccountId: accountId,
    ...(identity.memberType ? { qwenMemberType: identity.memberType } : {}),
    ...(identity.sub ? { qwenSubject: identity.sub, username: identity.sub } : {}),
  };

  const connection = sameAccount
    ? await updateProviderConnection(sameAccount.id, {
      isActive: true,
      testStatus: "active",
      lastError: null,
      lastErrorAt: null,
      providerSpecificData,
    })
    : await createProviderConnection({
      provider: "qwen-cli",
      authType: "oauth",
      name: label,
      displayName: label,
      ...(identity.email ? { email: identity.email } : {}),
      accessToken: "qwen-cli-managed",
      isActive: true,
      testStatus: "active",
      providerSpecificData,
    });

  if (!connection) throw new Error("Qwen CLI authorization succeeded but could not be saved.");
  return { id: connection.id, name: connection.name };
}

export async function POST(request) {
  try {
    const body = await request.json().catch(() => ({}));
    if (body.action === "start") {
      return reply(await startQwenAuthorization(), 201);
    }
    if (body.action === "complete") {
      const verified = await finishQwenAuthorization(body.id);
      const connection = await registerAccount(verified);
      await cancelQwenAuthorization(body.id);
      return reply({ success: true, connection, models: verified.models });
    }
    return reply({ error: "Unsupported Qwen OAuth operation." }, 400);
  } catch (error) {
    return errorResponse(error);
  }
}

export async function GET(request) {
  try {
    const id = new URL(request.url).searchParams.get("id");
    return reply(await getQwenAuthorization(id));
  } catch (error) {
    return errorResponse(error);
  }
}

export async function DELETE(request) {
  try {
    const id = new URL(request.url).searchParams.get("id");
    await cancelQwenAuthorization(id);
    return reply({ success: true });
  } catch (error) {
    return errorResponse(error);
  }
}
