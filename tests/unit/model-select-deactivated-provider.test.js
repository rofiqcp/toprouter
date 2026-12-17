import { describe, it, expect } from "vitest";
import fs from "node:fs";
import { buildModelGroups } from "@/shared/utils/selectableModels.js";
import { getDeactivatedProviderIds } from "@/shared/utils/connectionStatus.js";

describe("getDeactivatedProviderIds", () => {
  it("identifies providers with connections where all are isActive === false", () => {
    const connections = [
      { provider: "openai-compatible-chat-1", name: "Conn 1", isActive: false },
      { provider: "openai-compatible-chat-1", name: "Conn 2", isActive: false },
      { provider: "gemini", name: "Gemini 1", isActive: false },
    ];
    const deactivated = getDeactivatedProviderIds(connections);
    expect(deactivated.has("openai-compatible-chat-1")).toBe(true);
    expect(deactivated.has("gemini")).toBe(true);
    expect(deactivated.size).toBe(2);
  });

  it("does not deactivate provider if at least one connection is active", () => {
    const connections = [
      { provider: "openai-compatible-chat-1", name: "Conn 1", isActive: false },
      { provider: "openai-compatible-chat-1", name: "Conn 2", isActive: true },
      { provider: "anthropic", name: "Anthropic 1", isActive: true },
    ];
    const deactivated = getDeactivatedProviderIds(connections);
    expect(deactivated.has("openai-compatible-chat-1")).toBe(false);
    expect(deactivated.has("anthropic")).toBe(false);
    expect(deactivated.size).toBe(0);
  });

  it("does not deactivate providers with 0 connections (e.g. keyless local Ollama)", () => {
    const connections = [
      { provider: "other-provider", name: "Other", isActive: false },
    ];
    const deactivated = getDeactivatedProviderIds(connections);
    // Provider not in connections array is not considered deactivated
    expect(deactivated.has("local-ollama-node")).toBe(false);
  });

  it("handles empty or null connections list safely", () => {
    expect(getDeactivatedProviderIds([]).size).toBe(0);
    expect(getDeactivatedProviderIds(null).size).toBe(0);
    expect(getDeactivatedProviderIds(undefined).size).toBe(0);
  });
});

describe("shared picker model groups exclude deactivated providers", () => {
  it("uses the shared model-group builder in the picker", () => {
    const src = fs.readFileSync(new URL("../../src/shared/components/ModelSelectModal.js", import.meta.url),"utf8");
    expect(src).toContain("buildModelGroups(");
    expect(src).toContain("allConnections: effectiveConnections");
    expect(src).toContain('readDashboard("/api/providers"');
  });
  it("does not show a compatible node when all its connections are inactive", () => {
    const id = "openai-compatible-chat-node";
    const rows = [{provider:id,isActive:false}];
    const groups = buildModelGroups({connections:rows,allConnections:rows,providerNodes:[{id}],customModels:[{providerAlias:id,id:"m",type:"llm"}]});
    expect(groups[id]).toBeUndefined();
  });
  it("does not show paused ordinary providers", () => {
    const rows = [{provider:"gemini",isActive:false}];
    expect(buildModelGroups({connections:rows,allConnections:rows}).gemini).toBeUndefined();
  });
  it("does show an ordinary provider with an active connection", () => {
    const rows = [{provider:"gemini",isActive:false},{provider:"gemini",isActive:true}];
    expect(buildModelGroups({connections:rows,allConnections:rows}).gemini.models.length).toBeGreaterThan(0);
  });
});
