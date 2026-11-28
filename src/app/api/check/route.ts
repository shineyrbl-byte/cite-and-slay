import { runCheck, LIMITS } from "@/lib/pipeline";
import type { StreamEvent } from "@/lib/types";

export const runtime = "nodejs";
export const maxDuration = 60;

export async function POST(req: Request) {
  let text = "";
  try {
    text = String((await req.json())?.text ?? "");
  } catch {
    return Response.json({ error: "Send JSON: { text }" }, { status: 400 });
  }
  if (text.trim().length < 20) return Response.json({ error: "Paste some text with references first." }, { status: 400 });
  if (text.length > LIMITS.chars) return Response.json({ error: `Please keep it under ${LIMITS.chars.toLocaleString()} characters.` }, { status: 413 });

  const enc = new TextEncoder();
  const stream = new ReadableStream({
    async start(controller) {
      const emit = (e: StreamEvent) => controller.enqueue(enc.encode(JSON.stringify(e) + "\n"));
      try {
        await runCheck(text, emit);
      } catch (e) {
        emit({ type: "error", message: e instanceof Error ? e.message : "Something went wrong." });
      } finally {
        controller.close();
      }
    },
  });
  return new Response(stream, { headers: { "Content-Type": "application/x-ndjson; charset=utf-8", "Cache-Control": "no-store" } });
}
