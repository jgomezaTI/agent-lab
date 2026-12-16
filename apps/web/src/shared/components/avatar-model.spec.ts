import { describe, expect, it } from "vitest";
import { AVATAR_BUCKETS, avatarBucket, initials, isOpaqueActor } from "./avatar-model";

const BANCO = "Banco Internacional";
const UUID_VALUE = "5f0c9a52-1111-4111-8111-111111111111";

describe("021 AC-09 avatar model", () => {
  it.each([
    ["Enaex", "EN"],
    [BANCO, "BI"],
    ["ana.rojas", "AR"],
    ["javier.gomez", "JG"],
    ["cliente-7", "C7"],
  ])("021 AC-09 initials of %s are %s", (name, expected) => {
    expect(initials(name)).toBe(expected);
  });

  it.each(["", "   ", UUID_VALUE, "anonymous", "Anonymous"])("021 AC-09 %j is an opaque actor and gets the neutral avatar", (value) => {
    expect(isOpaqueActor(value)).toBe(true);
  });

  it.each(["Enaex", "ana.rojas"])("021 AC-09 %s is a readable name", (value) => {
    expect(isOpaqueActor(value)).toBe(false);
  });

  it("021 AC-09 the bucket is stable over 100 repeats and ignores case and surrounding spaces", () => {
    const first = avatarBucket(BANCO);
    for (let repeat = 0; repeat < 100; repeat += 1) expect(avatarBucket(BANCO)).toBe(first);
    expect(avatarBucket("  banco   internacional ")).toBe(first);
    expect(first).toBeGreaterThanOrEqual(0);
    expect(first).toBeLessThan(AVATAR_BUCKETS);
  });

  it("021 AC-09 1 000 generated names use all eight buckets and none holds more than 25 %", () => {
    const names = Array.from({ length: 1000 }, (_, index) => {
      const kind = index % 3;
      if (kind === 0) return "cliente-" + String(index);
      return kind === 1 ? "user." + String(index) : "Empresa " + String(index);
    });
    const counts = Array.from({ length: AVATAR_BUCKETS }, () => 0);
    for (const name of names) counts[avatarBucket(name)] = (counts[avatarBucket(name)] ?? 0) + 1;
    expect(counts.every((count) => count > 0)).toBe(true);
    expect(Math.max(...counts)).toBeLessThanOrEqual(250);
  });
});

