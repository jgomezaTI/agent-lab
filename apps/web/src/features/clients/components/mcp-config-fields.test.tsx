// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { useForm } from "react-hook-form";
import { afterEach, describe, expect, it } from "vitest";
import "../../../i18n";
import { McpConfigFields, nullableText, type McpConfigFieldsShape } from "./mcp-config-fields";

function Harness() {
  const form = useForm<McpConfigFieldsShape>({
    defaultValues: { mcpGithubOwner: null, mcpTemplateRepo: null, mcpProductionBranch: "master", mcpIntegrationBranch: "testing" },
  });
  return <McpConfigFields register={form.register} errors={form.formState.errors} />;
}

afterEach(() => {
  cleanup();
});

describe("024 AC-01 AC-10 McpConfigFields", () => {
  it("024 AC-01 normalizes blank strings to null via nullableText", () => {
    expect(nullableText("  ")).toBeNull();
    expect(nullableText(" mas-org ")).toBe("mas-org");
    expect(nullableText(42)).toBeNull();
  });

  it("024 AC-10 renders all four organization MCP inputs with accessible labels", () => {
    render(<Harness />);
    expect(screen.getByLabelText("Organización o dueño en GitHub")).toBeTruthy();
    expect(screen.getByLabelText("Repositorio plantilla MCP (owner/repo, opcional)")).toBeTruthy();
    expect(screen.getByLabelText("Rama de producción MCP por defecto")).toBeTruthy();
    expect(screen.getByLabelText("Rama de integración MCP por defecto")).toBeTruthy();
  });
});
