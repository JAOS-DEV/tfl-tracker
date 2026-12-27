import { describe, expect, it } from "vitest";
import { formatRecentRouteLabel } from "@/lib/recentRouteLabel";

describe("formatRecentRouteLabel", () => {
  it("hides duplicate numeric, letter-prefixed, and night route names", () => {
    expect(formatRecentRouteLabel("337", "337")).toBe("337");
    expect(formatRecentRouteLabel("22A", "22A")).toBe("22A");
    expect(formatRecentRouteLabel("N22", "N22")).toBe("N22");
  });

  it("treats trimmed and case-insensitive matches as duplicates", () => {
    expect(formatRecentRouteLabel(" n22 ", "N22")).toBe("n22");
    expect(formatRecentRouteLabel("22a", " 22A ")).toBe("22a");
  });

  it("keeps a genuinely different secondary label", () => {
    expect(formatRecentRouteLabel("14", "14 to Putney Heath")).toBe(
      "14 · 14 to Putney Heath",
    );
  });
});
