import { ensureAppBootstrap } from "@/shared/services/bootstrap";
export async function GET() {
  ensureAppBootstrap();
  return new Response("Initialized", { status: 200 });
}
