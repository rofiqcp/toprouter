import { NextResponse } from "next/server";
import { createProviderConnection, getProviderConnections, updateProviderConnection } from "@/models";
import { getLocalQwenStatus, runQwenCli } from "open-sse/executors/qwen-cli.js";

export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "no-store" };

async function getLocalConnection() {
  const all = await getProviderConnections({ provider: "qwen-cli" });
  return all.find((item) => item.provider === "qwen-cli" && item.authType === "oauth") || null;
}

// Never expose local subscription credentials to the browser.
export async function GET() {
  try {
    const [status, connection] = await Promise.all([getLocalQwenStatus(), getLocalConnection()]);
    return NextResponse.json({
      ready: status.ready,
      models: status.models,
      connected: Boolean(connection?.isActive),
      connectionId: connection?.id || null,
    }, { headers });
  } catch {
    return NextResponse.json({ error: "Unable to check Qwen CLI connection." }, { status: 500, headers });
  }
}

export async function POST() {
  try {
    const status = await getLocalQwenStatus();
    if (!status.ready) {
      return NextResponse.json({
        error: "Qwen CLI on Sirobo is not signed in. Run qwen, then /auth, and choose Qwen Account with Subscription.",
      }, { status: 409, headers });
    }

    // A connection record is not proof that the subscription still works.
    // Verify an actual Qwen CLI inference before reusing or creating it.
    const model = status.models.includes("qwen3.8-flash") ? "qwen3.8-flash" : status.models[0];
    const result = await runQwenCli({
      model, body: { messages: [{ role: "user", content: "Reply exactly OK." }] },
    });
    if (!result.text || typeof result.text !== "string") {
      throw new Error("Qwen CLI inference returned no answer.");
    }

    const existing = await getLocalConnection();
    if (existing?.isActive) {
      const connection = existing.name === "Qwen CLI"
        ? existing
        : await updateProviderConnection(existing.id, { name: "Qwen CLI" });
      return NextResponse.json({
        success: true, alreadyConnected: true,
        connection: { id: connection.id, name: connection.name },
      }, { headers });
    }

    const connection = existing
      ? await updateProviderConnection(existing.id, {
          name: "Qwen CLI", isActive: true, testStatus: "active",
          lastError: null, lastErrorAt: null,
        })
      : await createProviderConnection({
          provider: "qwen-cli",
          authType: "oauth",
          name: "Qwen CLI",
          displayName: "Qwen CLI",
          accessToken: "local-cli-managed",
          isActive: true,
          testStatus: "active",
          providerSpecificData: { authMethod: "local-qwen-subscription" },
        });

    return NextResponse.json({
      success: true, alreadyConnected: false,
      connection: { id: connection.id, name: connection.name },
    }, { headers });
  } catch (error) {
    console.error("[qwen-cli] Connection failed:", error?.message);
    return NextResponse.json({
      error: "Cannot verify the Qwen subscription. Check the Qwen CLI login, connection, and quota on Sirobo.",
    }, { status: 502, headers });
  }
}
