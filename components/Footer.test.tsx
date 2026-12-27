import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { Footer } from "@/components/Footer";
import packageJson from "../package.json";

describe("Footer", () => {
  afterEach(() => {
    cleanup();
  });

  it("shows the package version and a build identifier", () => {
    render(<Footer />);

    expect(
      screen.getByText(`Where's My Bus? · v${packageJson.version}`),
    ).toBeInTheDocument();
    expect(screen.getByText(/^Build /)).toBeInTheDocument();
    expect(screen.getByText(/Powered by TfL Open Data/i)).toBeInTheDocument();
  });
});
