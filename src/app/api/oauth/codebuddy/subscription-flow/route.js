import { NextResponse } from "next/server";
import { createProviderConnection, getProviderConnections } from "@/models";
import {
  startCodebuddyAuthorization, getCodebuddyAuthorization, finishCodebuddyAuthorization, cancelCodebuddyAuthorization,
} from "@/lib/oauth/codebuddySubscriptionDaemon";

export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "no-store" };
const reply = (body, status = 200) => NextResponse.json(body, { status, headers });
const completionState = globalThis.__toprouterCodebuddyCompletion ??= { queue: Promise.resolve() };
const fail = error => reply({ error: error.message || "CodeBuddy authorization failed." }, Number.isInteger(error.status) && error.status >= 400 && error.status < 600 ? error.status : 502);

export async function POST(request) {
  try {
    const body = await request.json().catch(() => ({}));
    if (body.action === "start") return reply(await startCodebuddyAuthorization(body.region), 201);
    if (body.action !== "complete") return reply({ error: "Unsupported CodeBuddy operation." }, 400);
    const complete = async () => {
      const existing = await getProviderConnections({ provider: "codebuddy" });
      const persisted = existing.find(c => c.providerSpecificData?.codebuddyAccountId === body.id);
      if (persisted) {
        await cancelCodebuddyAuthorization(body.id, true);
        return reply({ success: true, connection: { id: persisted.id, name: persisted.name } });
      }
      const verified = await finishCodebuddyAuthorization(body.id);
      const previous = existing.find(c => c.providerSpecificData?.codebuddyAccountId === verified.accountId);
      if (previous) {
        await cancelCodebuddyAuthorization(body.id, true);
        return reply({ success: true, connection: { id: previous.id, name: previous.name } });
      }
      const duplicate = existing.find(c =>
        c.providerSpecificData?.region === verified.region &&
        String(c.providerSpecificData?.codebuddySubject ?? "").trim() === verified.subject
      );
      if (duplicate) {
        await cancelCodebuddyAuthorization(body.id);
        return reply({ error: "This CodeBuddy account is already connected. Close all private browser windows, start a new private window and sign in with a different account." }, 409);
      }
      const brand = verified.region === "cn" ? "China" : "International";
      const name = verified.label || "CodeBuddy " + brand + " Account " + (existing.length + 1);
      const connection = await createProviderConnection({
        provider: "codebuddy", authType: "oauth", name, displayName: name,
        accessToken: "codebuddy-cli-managed", isActive: true, testStatus: "untested",
        providerSpecificData: {
          authMethod: "codebuddy-cli", codebuddyAccountId: verified.accountId,
          region: verified.region, codebuddySubject: verified.subject,
        },
      });
      if (!connection) throw new Error("CodeBuddy CLI verified but connection storage failed.");
      await cancelCodebuddyAuthorization(body.id, true);
      return reply({ success: true, connection: { id: connection.id, name: connection.name } });
    };
    const pending = completionState.queue.then(complete, complete);
    completionState.queue = pending.catch(() => {});
    return await pending;
  } catch (error) { return fail(error); }
}

export async function GET(request) {
  try { return reply(await getCodebuddyAuthorization(new URL(request.url).searchParams.get("id"))); }
  catch (error) { return fail(error); }
}
export async function DELETE(request) {
  try {
    const id = new URL(request.url).searchParams.get("id");
    const cancel = async () => {
      const existing = await getProviderConnections({ provider: "codebuddy" });
      await cancelCodebuddyAuthorization(id, existing.some(c => c.providerSpecificData?.codebuddyAccountId === id));
      return reply({ success: true });
    };
    const pending = completionState.queue.then(cancel, cancel);
    completionState.queue = pending.catch(() => {});
    return await pending;
  } catch (error) { return fail(error); }
}
