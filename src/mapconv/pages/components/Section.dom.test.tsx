// @vitest-environment happy-dom
import { cleanup, render, screen } from "@testing-library/react";
import { Mountain } from "lucide-react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Section } from "./Section";

vi.mock("../../imageCache", () => ({
  getImageInfo: (path: string) =>
    Promise.resolve({ width: 1024, height: 1024, thumb: `thumb:${path}` }),
}));

afterEach(cleanup);

const section = (open: boolean, count = 0) =>
  render(
    <Section
      title="Source maps"
      icon={Mountain}
      count={count}
      images={["/maps/height.png", undefined, "", "/maps/metal.png"]}
      open={open}
      onOpenChange={() => {}}
    >
      <p>fields</p>
    </Section>,
  );

const thumbs = () =>
  [...document.querySelectorAll("img")].map((i) => i.getAttribute("src"));

describe("Section", () => {
  it("shows a thumbnail of each chosen image while shut", async () => {
    section(false);
    await screen.findAllByTitle(/maps/);
    expect(thumbs()).toEqual([
      "thumb:/maps/height.png",
      "thumb:/maps/metal.png",
    ]);
  });

  it("drops the thumbnails once open", async () => {
    section(true);
    await screen.findByText("fields");
    expect(thumbs()).toEqual([]);
  });

  it("says how many fields are set", () => {
    section(false, 2);
    expect(screen.getByText("2 fields set")).toBeTruthy();
  });
});
