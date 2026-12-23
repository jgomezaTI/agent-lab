// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import "../../i18n";
import { TotpQrCode } from "./totp-qr-code";

afterEach(cleanup);

describe("TotpQrCode (026 AC-01)", () => {
  it("026 AC-01 renders a 176x176 accessible SVG QR with zero inline style attributes", () => {
    const { container } = render(
      <TotpQrCode uri="otpauth://totp/AgentLab:admin@mas.cl?secret=JBSWY3DPEHPK3PXP&issuer=AgentLab" />,
    );
    const svg = screen.getByRole("img", { name: "Código QR para configurar la app autenticadora" });
    expect(svg.getAttribute("width")).toBe("176");
    expect(svg.getAttribute("height")).toBe("176");
    expect(container.querySelector("[style]")).toBeNull();
  });

  it("026 AC-01 returns null gracefully when URI exceeds QR capacity", () => {
    const { container } = render(<TotpQrCode uri={"x".repeat(300)} />);
    expect(container.firstChild).toBeNull();
  });
});
