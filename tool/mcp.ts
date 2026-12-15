import { createInterface } from "node:readline";
import { once } from "node:events";
import { tools, toolList } from "./actions";
import type { Files } from "./files";
import { record } from "../src/core/schema";
import { parseJson } from "../src/core/json";
import { name, version as packageVersion } from "../package.json";

const current = "2026-07-28", legacy = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];
const supported = [current, ...legacy], serverInfo = {name, version: packageVersion}, capabilities = {tools: {}};
const prefix = "io.modelcontextprotocol/";
const instructions = "Use list_part_types, then new_schematic. Send all operations in one edit_schematic call. Use render_schematic to inspect the drawing, then check_schematic. In the page, use Open file to open the .fluid.json file.";
const error = (id: unknown, code: number, message: string, data?: unknown) =>
  ({jsonrpc: "2.0", id, error: {code, message, ...(data === undefined ? {} : {data})}});

export async function serve(files: Files): Promise<void> {
  let phase: "new" | "initializing" | "ready" = "new";
  async function handle(line: string) {
    const parsed = parseJson(line, true);
    if (!parsed.ok) return error(null, -32700, parsed.problems.join(" "));
    const msg = parsed.value;
    if (!record(msg) || msg.jsonrpc !== "2.0" || typeof msg.method !== "string"
      || ("id" in msg && typeof msg.id !== "string" && !Number.isSafeInteger(msg.id))) {
      return error(null, -32600, "Send a JSON-RPC 2.0 request with a method and a string or integer identifier.");
    }
    if (!Object.hasOwn(msg, "id")) {
      if (msg.method === "notifications/initialized" && phase === "initializing") phase = "ready";
      return;
    }
    const {id, method} = msg, params = msg.params === undefined ? {} : msg.params;
    if (!record(params)) return error(id, -32602, "Give the request parameters as an object.");
    const meta = record(params._meta) ? params._meta : {}, version = meta[prefix + "protocolVersion"];
    const modern = version !== undefined;
    const result = (body: object) => ({jsonrpc: "2.0", id, result: modern
      ? {...body, resultType: "complete", _meta: {[prefix + "serverInfo"]: serverInfo}} : body});
    if (modern && version !== current) return error(id, -32022, "Unsupported protocol version.", {supported, requested: version});
    if (modern && !record(meta[prefix + "clientCapabilities"])) return error(id, -32602, "Supply clientCapabilities in the request metadata.");
    if (method === "server/discover" && modern) return result({supportedVersions: supported, capabilities});
    if (method === "initialize" && !modern) {
      if (typeof params.protocolVersion !== "string" || !record(params.capabilities) || !record(params.clientInfo)
        || typeof params.clientInfo.name !== "string" || typeof params.clientInfo.version !== "string")
        return error(id, -32602, "Supply protocolVersion, capabilities and clientInfo to initialize.");
      if (phase !== "new") return error(id, -32600, "This connection has already initialized.");
      phase = "initializing";
      return result({protocolVersion: legacy.includes(params.protocolVersion) ? params.protocolVersion : legacy[0], serverInfo, capabilities, instructions});
    }
    if (method === "ping") return result({});
    if (method !== "tools/list" && method !== "tools/call") return error(id, -32601, `Unknown method "${method}".`);
    if (!modern && phase === "new") return error(id, -32600, "Send initialize first, or supply the current protocol metadata.");
    if (method === "tools/list") return result({tools: toolList});
    try {
      const name = params.name;
      if (typeof name !== "string" || !Object.hasOwn(tools, name)) throw new Error("Choose a tool name returned by tools/list.");
      const output = await tools[name as keyof typeof tools].call(files, params.arguments ?? {});
      return result({content: [{type: "text", text: output.text}],
        ...(name==="describe_schematic" && output.data && {structuredContent:output.data})});
    } catch (e) {
      return result({isError: true, content: [{type: "text", text: (e as Error).message}]});
    }
  }
  const lines = createInterface({input: process.stdin, crlfDelay: Infinity, terminal: false});
  for await (const line of lines) {
    const reply = await handle(line);
    if (reply && !process.stdout.write(JSON.stringify(reply) + "\n")) await once(process.stdout, "drain");
  }
}
